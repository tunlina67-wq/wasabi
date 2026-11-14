// app/api/teacher/attempts/[attemptId]/route.ts
//   GET   → one student's full report: answers (with correct ones), timeline, snapshots
//   PATCH { scores: { [questionId]: number | null } }   → teacher marks (null = back to the automatic mark)
//   PATCH { review: { status, note } }                   → the teacher's decision
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { logEvent } from '@/utils/attempt';
import { parseOrder } from '@/utils/grading';

type Ctx = { params: Promise<{ attemptId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const REVIEW = ['pending', 'clear', 'flagged', 'cheating'];

// the attempt, only if it belongs to one of this teacher's exams
async function loadOwn(conn: any, attemptId: string, teacherId: string) {
  const [r]: any = await conn.execute(
    `SELECT a.*, e.title AS exam_title, e.id AS exam_id, c.code AS course_code, c.name AS course_name,
            c.semester, u.name AS student_name, u.email AS student_email
       FROM exam_attempts a
       JOIN exams e   ON e.id = a.exam_id
       JOIN courses c ON c.id = e.course_id
       JOIN users u   ON u.id = a.student_id
      WHERE a.id = ? AND e.teacher_id = ?`, [attemptId, teacherId]);
  return r[0] ?? null;
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);
  const { attemptId } = await params;

  const conn = await getConnection();
  try {
    const a = await loadOwn(conn, attemptId, user.id);
    if (!a) return bad('Report not found', 404);
    const order = parseOrder(a.question_order);
    const ids = order?.questions ?? [];
    const marks = ids.map(() => '?').join(',');

    const [qs]: any = ids.length ? await conn.execute(
      `SELECT id, type, question_text, points, accepted_answers FROM questions WHERE id IN (${marks})`, ids) : [[]];
    const [opts]: any = ids.length ? await conn.execute(
      `SELECT id, question_id, option_text, is_correct FROM question_options WHERE question_id IN (${marks})`, ids) : [[]];
    const [ans]: any = await conn.execute(
      'SELECT question_id, option_id, answer_text, auto_score, score, updated_at FROM attempt_answers WHERE attempt_id = ?', [attemptId]);
    const [events]: any = await conn.execute(
      'SELECT id, type, level, details, created_at FROM exam_events WHERE attempt_id = ? ORDER BY created_at, id', [attemptId]);
    const [snaps]: any = await conn.execute(
      'SELECT id, kind, reason, taken_at FROM snapshots WHERE attempt_id = ? ORDER BY taken_at', [attemptId]);

    const qById = new Map<string, any>(qs.map((q: any) => [q.id, q]));
    const optById = new Map<string, any>(opts.map((o: any) => [o.id, o]));
    const ansById = new Map<string, any>(ans.map((x: any) => [x.question_id, x]));
    const parse = (v: any) => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return v; } };

    return NextResponse.json({
      attempt: {
        id: a.id, status: a.status, set: a.question_set, joinedReadyAt: a.joined_ready_at,
        lateRequestedAt: a.late_requested_at, startedAt: a.started_at, submittedAt: a.submitted_at,
        banReason: a.ban_reason, review: a.review_status, reviewNote: a.review_note, reviewedAt: a.reviewed_at,
        trapWord: order?.trap ?? null,
      },
      student: { name: a.student_name, email: a.student_email },
      exam: { id: a.exam_id, title: a.exam_title, course: `${a.course_code} – ${a.course_name}`, semester: a.semester },
      questions: ids.filter((id) => qById.has(id)).map((id) => {
        const q = qById.get(id);
        const x = ansById.get(id);
        return {
          id, type: q.type, text: q.question_text, points: Number(q.points),
          // options in the order THIS student saw them
          options: (order!.options[id] ?? []).filter((o) => optById.has(o)).map((o) => ({
            id: o, text: optById.get(o).option_text, correct: Boolean(optById.get(o).is_correct),
          })),
          accepted: q.type === 'fill_blank' ? parse(q.accepted_answers) : null,
          answer: x ? { optionId: x.option_id, text: x.answer_text, updatedAt: x.updated_at } : null,
          autoScore: x?.auto_score == null ? null : Number(x.auto_score),
          score: x?.score == null ? null : Number(x.score),
        };
      }),
      events: events.map((e: any) => ({ id: e.id, type: e.type, level: e.level, details: parse(e.details), at: e.created_at })),
      snapshots: snaps.map((s: any) => ({ id: s.id, kind: s.kind, reason: s.reason, at: s.taken_at })),
    });
  } finally {
    await conn.end();
  }
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);
  const { attemptId } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }

  const conn = await getConnection();
  try {
    const a = await loadOwn(conn, attemptId, user.id);
    if (!a) return bad('Report not found', 404);
    if (!['submitted', 'banned'].includes(a.status)) return bad('Wait until the student has finished', 409);

    // ---- marks ----
    if (body.scores && typeof body.scores === 'object') {
      const ids = parseOrder(a.question_order)?.questions ?? [];
      const entries = Object.entries(body.scores as Record<string, unknown>).filter(([qid]) => ids.includes(qid));
      if (entries.length === 0) return bad('No valid questions');
      const [qs]: any = await conn.execute(
        `SELECT id, points FROM questions WHERE id IN (${entries.map(() => '?').join(',')})`, entries.map(([q]) => q));
      const pointsOf = new Map<string, number>(qs.map((q: any) => [q.id, Number(q.points)]));

      await conn.beginTransaction();
      try {
        for (const [qid, raw] of entries) {
          let score: number | null = null;
          if (raw !== null && raw !== '') {
            score = Math.round(Number(raw) * 100) / 100;
            const max = pointsOf.get(qid) ?? 0;
            if (!Number.isFinite(score) || score < 0 || score > max) {
              await conn.rollback();
              return bad(`A mark must be between 0 and ${max}`);
            }
          }
          await conn.execute(
            `INSERT INTO attempt_answers (attempt_id, question_id, score) VALUES (?, ?, ?)
             ON DUPLICATE KEY UPDATE score = VALUES(score)`, [attemptId, qid, score]);
        }
        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw err;
      }
    }

    // ---- decision ----
    if (body.review) {
      const status = String(body.review.status ?? '');
      if (!REVIEW.includes(status)) return bad('Unknown decision');
      const note = String(body.review.note ?? '').trim().slice(0, 2000) || null;
      await conn.execute(
        `UPDATE exam_attempts SET review_status = ?, review_note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?`,
        [status, note, new Date(), user.id, attemptId]);
      await logEvent(conn, attemptId, 'reviewed', 'note', { status, teacherId: user.id });
    }

    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}