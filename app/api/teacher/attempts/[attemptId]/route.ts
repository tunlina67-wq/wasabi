// app/api/teacher/attempts/[attemptId]/route.ts
//   GET   → one student's full report: answers (with correct ones), marks, adjustment, final mark, violations,
//           suggested rating, timeline, snapshots (utils/attemptReport.ts)
//   PATCH { scores: { [questionId]: number | null } }        → teacher marks (null = back to the automatic mark)
//   PATCH { review: { status, note } }                        → the teacher's violation decision
//   PATCH { adjust: { points: number | null, reason } }       → plus / minus points on the whole exam
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { logEvent } from '@/utils/attempt';
import { parseOrder } from '@/utils/grading';
import { attemptReport, loadOwnAttempt } from '@/utils/attemptReport';
import { purgeDownloadedPhotos } from '@/utils/photoRetention';
import { isStaff } from '@/utils/access';

type Ctx = { params: Promise<{ attemptId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const REVIEW = ['pending', 'clear', 'flagged', 'cheating'];

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { attemptId } = await params;

  const conn = await getConnection();
  try {
    const a = await loadOwnAttempt(conn, attemptId, user);
    if (!a) return bad('Report not found', 404);
    await purgeDownloadedPhotos(conn);
    // the next / previous student of this exam, for moving through the class while marking
    const [sib]: any = await conn.execute(
      `SELECT a.id, u.name FROM exam_attempts a JOIN users u ON u.id = a.student_id
        WHERE a.exam_id = ? AND a.started_at IS NOT NULL ORDER BY u.name, a.id`, [a.exam_id]);
    const i = sib.findIndex((s: any) => s.id === a.id);
    return NextResponse.json({
      ...(await attemptReport(conn, a)),
      prev: i > 0 ? { id: sib[i - 1].id, name: sib[i - 1].name } : null,
      next: i >= 0 && i < sib.length - 1 ? { id: sib[i + 1].id, name: sib[i + 1].name } : null,
    });
  } finally {
    await conn.end();
  }
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { attemptId } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }

  const conn = await getConnection();
  try {
    const a = await loadOwnAttempt(conn, attemptId, user);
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

    // ---- plus / minus points on the whole exam ----
    if (body.adjust) {
      const raw = body.adjust.points;
      let points: number | null = null;
      if (raw !== null && raw !== '' && raw !== undefined) {
        points = Math.round(Number(raw) * 100) / 100;
        if (!Number.isFinite(points) || points < -1000 || points > 1000) return bad('The adjustment must be between −1000 and +1000');
        if (points === 0) points = null;
      }
      const reason = String(body.adjust.reason ?? '').trim().slice(0, 500) || null;
      if (points !== null && !reason) return bad('Write why you add or take away points');
      await conn.execute('UPDATE exam_attempts SET mark_adjust = ?, adjust_reason = ? WHERE id = ?', [points, points === null ? null : reason, attemptId]);
      await logEvent(conn, attemptId, 'mark_adjusted', 'note', { points: points ?? 0, teacherId: user.id });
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
