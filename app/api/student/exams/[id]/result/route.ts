// app/api/student/exams/[id]/result/route.ts
// Practice exam only: the tester sees their own report (score, answers, timeline, photos).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { parseOrder } from '@/utils/grading';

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
      `SELECT a.*, e.title FROM exam_attempts a JOIN exams e ON e.id = a.exam_id
        WHERE a.exam_id = ? AND a.student_id = ? AND e.is_practice = TRUE`, [id, user.id]);
    const a = r[0];
    if (!a) return bad('No practice result found', 404);
    if (a.status !== 'submitted') return bad('Finish the practice exam first', 409);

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

    const qById = new Map<string, any>(qs.map((q: any) => [q.id, q]));
    const ansById = new Map<string, any>(ans.map((x: any) => [x.question_id, x]));
    const parse = (v: any) => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return v; } };

    return NextResponse.json({
      title: a.title, startedAt: a.started_at, submittedAt: a.submitted_at,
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
    });
  } finally {
    await conn.end();
  }
}