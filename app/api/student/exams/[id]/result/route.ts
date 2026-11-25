// app/api/student/exams/[id]/result/route.ts   — REPLACES the old file
// Practice (DEMO) exam only: the tester sees their own full report — score, answers, timeline, every violation with its
// evidence, the reason they gave for leaving, and every photo and screenshot. All of it is deleted when the tester
// starts the practice again ("practice_restart" in the ready-room route).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { parseOrder, pickedOptions } from '@/utils/grading';
import { isMode, resolveRules, MODE_LABEL } from '@/utils/examRules';
import { buildReport } from '@/utils/violationReport';
import { rejoinLimitFor } from '@/utils/rejoin';
import { gradeShown } from '@/utils/gradeRelease';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);
  const { id } = await params;

  const conn = await getConnection();
  try {
    const [r]: any = await conn.execute(
      `SELECT a.*, e.title, e.mode, e.rules, e.is_practice, c.code AS course_code, c.name AS course_name
         FROM exam_attempts a JOIN exams e ON e.id = a.exam_id LEFT JOIN courses c ON c.id = e.course_id
        WHERE a.exam_id = ? AND a.student_id = ?`, [id, user.id]);
    const a = r[0];
    if (!a) return bad('No result found', 404);
    // await: otherwise `finally` closes the connection while realExamResult is still querying
    if (!a.is_practice) return await realExamResult(conn, a, user.id);
    // a tester who was removed (rejoin limit) must be able to see what was recorded too
    if (a.status !== 'submitted' && a.status !== 'banned') return bad('Finish the practice exam first', 409);

    const ids = parseOrder(a.question_order)?.questions ?? [];
    const marks = ids.map(() => '?').join(',');
    const [qs]: any = ids.length ? await conn.execute(
      `SELECT id, type, question_text, points FROM questions WHERE id IN (${marks})`, ids) : [[]];
    const [ans]: any = await conn.execute(
      'SELECT question_id, answer_text, option_id, auto_score, score FROM attempt_answers WHERE attempt_id = ?', [a.id]);
    const [events]: any = await conn.execute(
      'SELECT id, type, level, details, created_at FROM exam_events WHERE attempt_id = ? ORDER BY created_at, id', [a.id]);
    const [snaps]: any = await conn.execute(
      'SELECT id, kind, reason, taken_at FROM snapshots WHERE attempt_id = ? ORDER BY taken_at', [a.id]);
    const [locks]: any = await conn.execute(
      `SELECT id, locked_at, reason, reason_at, status, decided_at, decided_by
         FROM attempt_locks WHERE attempt_id = ? ORDER BY locked_at`, [a.id]);
    const [me]: any = await conn.execute('SELECT name, email FROM users WHERE id = ?', [user.id]);

    const mode = isMode(a.mode) ? a.mode : 'light';
    const rules = resolveRules(mode, a.rules) as unknown as Record<string, boolean | number>;
    const report = buildReport({
      exam: { id, title: a.title, mode: MODE_LABEL[mode as keyof typeof MODE_LABEL], isPractice: true, rules },
      attempt: { id: a.id, set: a.question_set, startedAt: a.started_at, submittedAt: a.submitted_at,
                 status: a.status, rejoinCount: a.rejoin_count, banReason: a.ban_reason },
      student: { name: me[0]?.name ?? 'Tester', email: me[0]?.email ?? null },
      events, snapshots: snaps, locks,
    });

    const qById = new Map<string, any>(qs.map((q: any) => [q.id, q]));
    const ansById = new Map<string, any>(ans.map((x: any) => [x.question_id, x]));
    const parse = (v: any) => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return v; } };

    return NextResponse.json({
      title: a.title, startedAt: a.started_at, submittedAt: a.submitted_at,
      status: a.status, banReason: a.ban_reason, rejoinCount: Number(a.rejoin_count ?? 0), maxRejoins: rejoinLimitFor(a.mode),
      questions: ids.filter((q) => qById.has(q)).map((q) => {
        const x = ansById.get(q);
        const question = qById.get(q);
        return {
          text: question.question_text, type: question.type, points: Number(question.points),
          score: x?.score != null ? Number(x.score) : x?.auto_score != null ? Number(x.auto_score) : null,
          answered: Boolean(x?.option_id || x?.answer_text?.trim()),
        };
      }),
      events: events.map((e: any) => ({ id: e.id, type: e.type, level: e.level, details: parse(e.details), at: e.created_at })),
      snapshots: snaps.map((s: any) => ({ id: s.id, kind: s.kind, reason: s.reason, at: s.taken_at })),
      report,
    });
  } finally {
    await conn.end();
  }
}

// A real exam: the student's own score.
//   Once the teacher sends the grades to the dashboard it is always shown. Before that, the "show score" setting:
//   immediate → right after submitting (the auto-marked part; paragraphs show "being marked")
//   release / never → not yet
// No monitoring report here: that stays with the teacher.
async function realExamResult(conn: any, a: any, userId: string) {
  if (a.status !== 'submitted') return bad('Your exam has not been submitted', 409);
  const mode = isMode(a.mode) ? a.mode : 'light';
  const rules = resolveRules(mode, a.rules);
  if (!(await gradeShown(conn, userId, a.exam_id)) && rules.showScore !== 'immediate') {
    return bad(rules.showScore === 'never'
      ? 'Your teacher does not show results for this exam on WASABI.'
      : 'Your result is not out yet. Your teacher will send it when marking is done.', 409);
  }

  const ids = parseOrder(a.question_order)?.questions ?? [];
  const marks = ids.map(() => '?').join(',');
  const [qs]: any = ids.length ? await conn.execute(
    `SELECT id, type, question_text, points, accepted_answers FROM questions WHERE id IN (${marks})`, ids) : [[]];
  const [opts]: any = ids.length ? await conn.execute(
    `SELECT id, question_id, option_text, is_correct FROM question_options WHERE question_id IN (${marks})`, ids) : [[]];
  const [ans]: any = await conn.execute(
    'SELECT question_id, answer_text, option_id, option_ids, auto_score, score FROM attempt_answers WHERE attempt_id = ?', [a.id]);
  const order = parseOrder(a.question_order)!;
  const qById = new Map<string, any>(qs.map((q: any) => [q.id, q]));
  const ansById = new Map<string, any>(ans.map((x: any) => [x.question_id, x]));
  const optById = new Map<string, any>(opts.map((o: any) => [o.id, o]));
  const showCorrect = !rules.hideCorrectAnswers;
  const letter = (qid: string, oid: string) => {
    const j = (order.options[qid] ?? []).indexOf(oid);
    return j < 0 ? '' : `${String.fromCharCode(65 + j)}. `;
  };
  const accepted = (raw: unknown) => {
    if (Array.isArray(raw)) return raw.map(String);
    if (typeof raw === 'string') { try { const v = JSON.parse(raw); if (Array.isArray(v)) return v.map(String); } catch { /* text */ } return raw.split(','); }
    return [];
  };

  return NextResponse.json({
    kind: 'exam',
    title: a.title, course: a.course_code ? `${a.course_code} – ${a.course_name}` : null,
    submittedAt: a.submitted_at, showCorrect,
    adjust: a.mark_adjust == null ? 0 : Number(a.mark_adjust), // the teacher's plus / minus points
    questions: ids.filter((q) => qById.has(q)).map((qid) => {
      const q = qById.get(qid);
      const x = ansById.get(qid);
      const picked = q.type === 'mcq' ? (x?.option_id ? [x.option_id] : []) : q.type === 'mcq_multi' ? pickedOptions(x?.option_ids) : [];
      const score = x?.score != null ? Number(x.score) : x?.auto_score != null ? Number(x.auto_score) : null;
      const right = (order.options[qid] ?? []).filter((oid) => optById.get(oid)?.is_correct);
      return {
        text: q.question_text, type: q.type, points: Number(q.points),
        // a written answer the teacher has not marked yet
        score: q.type === 'paragraph' && x?.score == null && x?.answer_text?.trim() ? null : score ?? 0,
        answer: picked.length ? picked.map((oid) => letter(qid, oid) + (optById.get(oid)?.option_text ?? '')).join(' · ') : (x?.answer_text ?? ''),
        correct: !showCorrect || q.type === 'paragraph' ? null
          : q.type === 'fill_blank' ? accepted(q.accepted_answers).join(', ')
          : right.map((oid) => letter(qid, oid) + optById.get(oid).option_text).join(' · '),
      };
    }),
  });
}
