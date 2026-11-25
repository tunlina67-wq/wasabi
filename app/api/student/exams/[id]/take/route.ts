// app/api/student/exams/[id]/take/route.ts  
//   GET                                   → the student's paper, saved answers and deadline (also the heartbeat)
//   PUT  { questionId, optionId?, text? } → autosave one answer
//   POST { action: 'submit' }             → hand in
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { MODE_LABEL, isMode, resolveRules } from '@/utils/examRules';
import { examTimes, hashToken, lateUntil, logEvent, sessionCookie } from '@/utils/attempt';
import { assignPaper, finalizeAttempt, parseOrder, trapSentence, containsTrap, pickedOptions } from '@/utils/grading';
import { applyPractice } from '@/utils/practice';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400, extra: object = {}) => NextResponse.json({ error, ...extra }, { status });
const GRACE_MS = 15000;
const MAX_TEXT = 20000;

// Exam + attempt, but only for the browser that entered with a code
async function loadSession(conn: any, req: NextRequest, examId: string, studentId: string) {
  const [e]: any = await conn.execute(
    `SELECT e.id, e.title, e.status, e.duration_minutes, e.start_time, e.end_time, e.mode, e.rules, e.is_practice,
            e.set_count, e.shuffle_questions, e.shuffle_options, e.course_id, c.code AS course_code, c.name AS course_name
       FROM exams e
       LEFT JOIN courses c          ON c.id = e.course_id
       LEFT JOIN course_students cs ON cs.course_id = e.course_id AND cs.student_id = ?
      WHERE e.id = ? AND e.status IN ('published', 'closed') AND (e.is_practice = TRUE OR cs.student_id IS NOT NULL)`,
    [studentId, examId]);
  if (e.length === 0) return { error: bad('Exam not found', 404) };

  const [a]: any = await conn.execute('SELECT * FROM exam_attempts WHERE exam_id = ? AND student_id = ?', [examId, studentId]);
  const attempt = a[0];
  if (!attempt) return { error: bad('You have not entered this exam', 403, { goTo: 'ready' }) };
  if (attempt.status === 'submitted') return { error: bad('You have already submitted this exam', 409, { goTo: 'done' }) };
  if (attempt.status !== 'in_progress') return { error: bad('You are not in this exam', 403, { goTo: 'ready' }) };

  const token = req.cookies.get(sessionCookie(examId))?.value;
  if (!token || hashToken(token) !== attempt.session_token)
    return { error: bad('This exam is open in another browser, or you need to enter again', 403, { goTo: 'ready' }) };

  const exam = applyPractice({ ...e[0], is_practice: Boolean(e[0].is_practice) }, attempt);
  // the teacher closed the exam: a paper still open is handed in now (a late hand-in)
  if (exam.status === 'closed') {
    await finalizeAttempt(conn, attempt, new Date(), true);
    return { error: bad('Your teacher closed the exam. Your answers were handed in.', 409, { goTo: 'done' }) };
  }
  // "Allow submitting after time is up": no cut-off at the deadline but at the end of the late period; marked late
  const until = lateUntil(exam);
  if (until && Date.now() >= until.getTime() + GRACE_MS) {
    await finalizeAttempt(conn, attempt, until, true);
    return { error: bad('The late hand-in time is over. Your answers were handed in.', 409, { goTo: 'done' }) };
  }
  return { exam, attempt, times: examTimes(exam)!, late: Boolean(until), lateUntil: until };
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);
  const { id } = await params;

  const conn = await getConnection();
  try {
    const s = await loadSession(conn, req, id, user.id);
    if (s.error) return s.error;
    const { exam, attempt, times } = s;
    const now = new Date();

    if (!s.late && now.getTime() >= times.deadline.getTime() + GRACE_MS) {
      await finalizeAttempt(conn, attempt, times.deadline, true);
      return bad('Time is up. Your answers were submitted.', 409, { goTo: 'done', practice: exam.is_practice });
    }

    await conn.execute('UPDATE exam_attempts SET last_seen_at = ? WHERE id = ?', [now, attempt.id]);

    let set: string = attempt.question_set;
    let order = parseOrder(attempt.question_order);
    if (!set || !order) ({ set, order } = await assignPaper(conn, exam, attempt.id));

    const ids = order.questions;
    const marks = ids.map(() => '?').join(',') || 'NULL';
    const [qs]: any = ids.length ? await conn.execute(
      `SELECT id, type, question_text, points FROM questions WHERE id IN (${marks})`, ids) : [[]];
    const [opts]: any = ids.length ? await conn.execute(
      `SELECT id, question_id, option_text FROM question_options WHERE question_id IN (${marks})`, ids) : [[]];
    const [ans]: any = await conn.execute(
      'SELECT question_id, option_id, option_ids, answer_text FROM attempt_answers WHERE attempt_id = ?', [attempt.id]);
    const [me]: any = await conn.execute('SELECT name, email FROM users WHERE id = ?', [user.id]);
    const [idp]: any = await conn.execute(
      `SELECT 1 FROM snapshots WHERE attempt_id = ? AND reason = 'id_entry' LIMIT 1`, [attempt.id]);
      const [lk]: any = await conn.execute(
        `SELECT id, status, reason FROM attempt_locks WHERE attempt_id = ? AND status IN ('waiting_reason', 'pending')
          ORDER BY id DESC LIMIT 1`, [attempt.id]);

    const qById = new Map<string, any>(qs.map((q: any) => [q.id, q]));
    const optById = new Map<string, any>(opts.map((o: any) => [o.id, o]));
    const mode = isMode(exam.mode) ? exam.mode : 'light';
    const rules = resolveRules(mode, exam.rules);
    // no submitting before this moment (rules.minMinutesBeforeSubmit); null = any time
    const submitOpensAt = rules.minMinutesBeforeSubmit > 0 && attempt.started_at
      ? new Date(new Date(attempt.started_at).getTime() + rules.minMinutesBeforeSubmit * 60000).toISOString() : null;

    return NextResponse.json({
      now: now.toISOString(),
      deadline: times.deadline.toISOString(),
      lateSubmit: Boolean(s.late), // time up → keep writing, the hand-in is marked late
      lateUntil: s.lateUntil ? s.lateUntil.toISOString() : null, // …until then (then it is handed in by itself)
      exam: {
        id: exam.id, title: exam.title,
        course: exam.course_code ? { code: exam.course_code, name: exam.course_name } : { code: 'PRACTICE', name: 'Practice exam' },
        modeLabel: MODE_LABEL[mode as keyof typeof MODE_LABEL], rules,
      },
      pos: rules.forwardOnly ? Math.min(order.pos ?? 0, Math.max(0, ids.length - 1)) : null, // forward only: the question shown
      submitOpensAt,
      isPractice: exam.is_practice,
      student: me[0],
      set,
      questions: ids.filter((qid) => qById.has(qid)).map((qid) => {
        const q = qById.get(qid);
        return {
          id: q.id, type: q.type, text: q.question_text, points: Number(q.points),
          options: (order!.options[qid] ?? []).filter((oid) => optById.has(oid))
            .map((oid) => ({ id: oid, text: optById.get(oid).option_text })),
        };
      }),
      answers: Object.fromEntries(ans.map((a: any) => [a.question_id, { optionId: a.option_id, optionIds: pickedOptions(a.option_ids), text: a.answer_text }])),
      trap: order.trap ? trapSentence(order.trap) : null,
      trapWord: exam.is_practice ? order.trap ?? null : null, // only the practice exam reveals it, for testing
      idEntryDone: idp.length > 0,
      startedAt: attempt.started_at,
      lock: lk[0] ?? null,
    });
  } finally {
    await conn.end();
  }
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);
  const { id } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }

  const conn = await getConnection();
  try {
    const s = await loadSession(conn, req, id, user.id);
    if (s.error) return s.error;
    const { attempt, times } = s;
    const now = new Date();
    if (!s.late && now.getTime() > times.deadline.getTime() + GRACE_MS) return bad('Time is up', 409, { goTo: 'done' });
      const [lk]: any = await conn.execute(
        `SELECT 1 FROM attempt_locks WHERE attempt_id = ? AND status IN ('waiting_reason', 'pending') LIMIT 1`, [attempt.id]);
      if (lk.length > 0) return bad('Your exam is paused until your teacher approves', 423, { goTo: 'locked' });

    const order = parseOrder(attempt.question_order);
    const questionId = String(body.questionId ?? '');
    if (!order?.questions.includes(questionId)) return bad('That question is not on your paper');
    const rules = resolveRules(isMode(s.exam.mode) ? s.exam.mode : 'light', s.exam.rules);
    if (rules.forwardOnly && order.questions.indexOf(questionId) !== (order.pos ?? 0))
      return bad('This exam goes forward only: earlier questions can no longer be changed');

    let optionId: string | null = null;
    let text: string | null = null;
    if (body.optionId !== undefined && body.optionId !== null) {
      optionId = String(body.optionId);
      if (!(order.options[questionId] ?? []).includes(optionId)) return bad('That option does not belong to this question');
    }
    // multiple answers: the ticked options (only options of this question)
    let optionIds: string[] | null = null;
    if (Array.isArray(body.optionIds)) {
      optionIds = [...new Set(body.optionIds.map(String))] as string[];
      const mine = order.options[questionId] ?? [];
      if (optionIds.some((o) => !mine.includes(o))) return bad('That option does not belong to this question');
    }
    if (typeof body.text === 'string') {
      if (body.text.length > MAX_TEXT) return bad(`Answers can be at most ${MAX_TEXT} characters`);
      text = body.text;
    }

    // AI trap: the hidden word appears in the answer for the first time → serious
    if (containsTrap(text, order.trap)) {
      const [prev]: any = await conn.execute(
        'SELECT answer_text FROM attempt_answers WHERE attempt_id = ? AND question_id = ?', [attempt.id, questionId]);
      if (!containsTrap(prev[0]?.answer_text ?? null, order.trap)) {
        await logEvent(conn, attempt.id, 'trap_word_found', 'serious', { questionId, word: order.trap! });
      }
    }

    await conn.execute(
      `INSERT INTO attempt_answers (attempt_id, question_id, option_id, option_ids, answer_text) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE option_id = VALUES(option_id), option_ids = VALUES(option_ids), answer_text = VALUES(answer_text)`,
      [attempt.id, questionId, optionId, optionIds ? JSON.stringify(optionIds) : null, text]);
    await conn.execute('UPDATE exam_attempts SET last_seen_at = ? WHERE id = ?', [now, attempt.id]);
    return NextResponse.json({ ok: true, savedAt: now.toISOString() });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);
  const { id } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  if (body.action !== 'submit' && body.action !== 'next') return bad('Unknown action');

  const conn = await getConnection();
  try {
    const s = await loadSession(conn, req, id, user.id);
    if (s.error) return s.error;
    const now = new Date();
    const rules = resolveRules(isMode(s.exam.mode) ? s.exam.mode : 'light', s.exam.rules);

    // forward only: move on to the next question (the one left behind is locked)
    if (body.action === 'next') {
      if (!rules.forwardOnly) return bad('This exam is not forward only');
      const order = parseOrder(s.attempt.question_order);
      if (!order) return bad('No paper yet', 409);
      const at = order.pos ?? 0;
      if (Number(body.from) !== at) return NextResponse.json({ ok: true, pos: at }); // a double click: already moved
      const pos = Math.min(at + 1, order.questions.length - 1);
      await conn.execute('UPDATE exam_attempts SET question_order = ? WHERE id = ?', [JSON.stringify({ ...order, pos }), s.attempt.id]);
      return NextResponse.json({ ok: true, pos });
    }

    const late = now > s.times.deadline;
    // no submitting in the first N minutes (time running out always submits)
    if (!late && rules.minMinutesBeforeSubmit > 0 && s.attempt.started_at) {
      const opens = new Date(s.attempt.started_at).getTime() + rules.minMinutesBeforeSubmit * 60000;
      if (now.getTime() < opens) {
        await logEvent(conn, s.attempt.id, 'submit_too_early', 'note');
        const left = Math.ceil((opens - now.getTime()) / 60000);
        return bad(`You can submit in ${left} minute${left === 1 ? '' : 's'}. Keep checking your answers.`, 409);
      }
    }
    // time up without late hand-ins: stamped at the deadline (on time); with them: the real time, so it shows as late
    await finalizeAttempt(conn, s.attempt, late && !s.late ? s.times.deadline : s.lateUntil && now > s.lateUntil ? s.lateUntil : now, late && !s.late);
    return NextResponse.json({ ok: true, late: late && s.late, practice: s.exam.is_practice, result: !s.exam.is_practice && rules.showScore === 'immediate' });
  } finally {
    await conn.end();
  }
}