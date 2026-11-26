// utils/overdue.ts
// When an exam's time is over, every attempt still "in progress" is handed in with what the student saved, at the
// deadline (the same as the exam page does when its timer runs out). This catches students who closed the browser or
// lost the connection, so nobody can come back later and keep writing, and the exam shows as handed in everywhere.
// Runs from the 5-minute server timer / the cron route (all exams), and when a student or teacher opens a page
// (only their exams). Practice exams have their own timing and are left alone.
// With "Allow submitting after time is up" an open paper stays open for the late hand-in period the teacher chose
// (rules.lateSubmitMinutes): students can still hand in (marked late). When the period is over, the exam closes by
// itself and every paper still open is handed in, stamped at the end of the period. The teacher can also close it earlier.
import { examTimes, lateUntil } from '@/utils/attempt';
import { finalizeAttempt } from '@/utils/grading';
import { purgeOpenBookFiles } from '@/utils/examNotes';

export const SUBMIT_GRACE_MS = 15000; // the student's own auto-submit gets this long to arrive first

// published exams whose late hand-in period is over → closed (and so no longer open for anyone)
async function closeEndedLateExams(conn: any, only: { examIds?: string[]; courseId?: string }) {
  const now = Date.now();
  const where = [`status = 'published'`, 'is_practice = 0', 'start_time IS NOT NULL',
    'COALESCE(end_time, DATE_ADD(start_time, INTERVAL duration_minutes MINUTE)) < ?'];
  const args: unknown[] = [new Date(now)];
  if (only.courseId) { where.push('course_id = ?'); args.push(only.courseId); }
  if (only.examIds) { where.push(`id IN (${only.examIds.map(() => '?').join(',')})`); args.push(...only.examIds); }
  const [rows]: any = await conn.execute(
    `SELECT id, start_time, end_time, duration_minutes, rules, mode, is_practice FROM exams
      WHERE ${where.join(' AND ')} ORDER BY start_time DESC LIMIT 300`, args);
  for (const e of rows) {
    const until = lateUntil(e);
    if (until && now >= until.getTime() + SUBMIT_GRACE_MS) {
      await conn.execute(`UPDATE exams SET status = 'closed' WHERE id = ? AND status = 'published'`, [e.id]);
    }
  }
}

export async function closeOverdueAttempts(
  conn: any, only: { studentId?: string; examIds?: string[]; courseId?: string } = {},
): Promise<number> {
  if (only.examIds && only.examIds.length === 0) return 0;
  await closeEndedLateExams(conn, only);
  // the open-book files of exams that are over (closed, or past their writing / late hand-in time)
  await purgeOpenBookFiles(conn, only.examIds).catch((e) => console.warn('[open-book files]', e));

  const where = ['a.status = \'in_progress\'', 'e.is_practice = 0', 'e.start_time IS NOT NULL', 'e.start_time < ?'];
  const args: unknown[] = [new Date()];
  if (only.studentId) { where.push('a.student_id = ?'); args.push(only.studentId); }
  if (only.courseId) { where.push('e.course_id = ?'); args.push(only.courseId); }
  if (only.examIds) { where.push(`a.exam_id IN (${only.examIds.map(() => '?').join(',')})`); args.push(...only.examIds); }
  const [rows]: any = await conn.execute(
    `SELECT a.id, a.question_order, e.start_time, e.end_time, e.duration_minutes, e.rules, e.mode, e.status, e.is_practice
       FROM exam_attempts a JOIN exams e ON e.id = a.exam_id WHERE ${where.join(' AND ')}`, args);

  let closed = 0;
  for (const r of rows) {
    const t = examTimes(r);
    if (!t || Date.now() < t.deadline.getTime() + SUBMIT_GRACE_MS) continue;
    const until = lateUntil(r);
    if (until) {
      // late hand-ins: open until the period ends, or until the teacher closes the exam (then: now, or the period's end)
      const periodOver = Date.now() >= until.getTime() + SUBMIT_GRACE_MS;
      if (r.status !== 'closed' && !periodOver) continue;
      await finalizeAttempt(conn, r, new Date(Math.min(Date.now(), until.getTime())), true);
    } else await finalizeAttempt(conn, r, t.deadline, true);
    closed++;
  }
  return closed;
}
