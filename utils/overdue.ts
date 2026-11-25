// utils/overdue.ts
// When an exam's time is over, every attempt still "in progress" is handed in with what the student saved, at the
// deadline (the same as the exam page does when its timer runs out). This catches students who closed the browser or
// lost the connection, so nobody can come back later and keep writing, and the exam shows as handed in everywhere.
// Runs from the 5-minute server timer / the cron route (all exams), and when a student or teacher opens a page
// (only their exams). Practice exams have their own timing and are left alone.
// With "Allow submitting after time is up" an open paper is left open (the student may still hand it in, late) until
// the teacher closes the exam: then it is handed in, at the moment of closing.
import { examTimes, lateSubmitOn } from '@/utils/attempt';
import { finalizeAttempt } from '@/utils/grading';

export const SUBMIT_GRACE_MS = 15000; // the student's own auto-submit gets this long to arrive first

export async function closeOverdueAttempts(
  conn: any, only: { studentId?: string; examIds?: string[]; courseId?: string } = {},
): Promise<number> {
  if (only.examIds && only.examIds.length === 0) return 0;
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
    if (lateSubmitOn(r)) {
      if (r.status !== 'closed') continue;              // still allowed to hand in late
      await finalizeAttempt(conn, r, new Date(), true); // the teacher closed the exam: handed in now (late)
    } else await finalizeAttempt(conn, r, t.deadline, true);
    closed++;
  }
  return closed;
}
