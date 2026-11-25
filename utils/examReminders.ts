// utils/examReminders.ts
// Reminders before an exam, on the dashboard and by email, once each:
//   exam_reminder_day   when it starts within 24 hours
//   exam_reminder_soon  1 hour before it starts (the waiting room opens 30 minutes before; a Light test just starts)
// Runs for one student when they open their dashboard, and for everyone from /api/cron/exam-reminders (a scheduler).
import { EXAM_AUDIENCE_SQL } from '@/utils/access';
import { notify } from '@/utils/notify';
import { appTime } from '@/utils/appTime';

const DAY_MS = 24 * 3600_000;
const SOON_MS = 60 * 60_000; // the "1 hour before" email

export async function sendExamReminders(conn: any, studentId: string | null = null) {
  const now = Date.now();
  const [rows]: any = await conn.execute(
    `SELECT e.id, e.title, e.start_time, e.mode, c.code, c.name AS course_name, cs.student_id
       FROM exams e
       JOIN courses c          ON c.id = e.course_id
       JOIN course_students cs ON cs.course_id = e.course_id
      WHERE e.status = 'published' AND e.is_practice = 0 AND e.start_time > ? AND e.start_time <= ?
        ${studentId ? 'AND cs.student_id = ?' : ''} AND ${EXAM_AUDIENCE_SQL}
      LIMIT 2000`,
    studentId ? [new Date(now), new Date(now + DAY_MS), studentId] : [new Date(now), new Date(now + DAY_MS)]);
  let sent = 0;
  for (const r of rows) {
    const start = new Date(r.start_time);
    const soon = start.getTime() - now <= SOON_MS;
    const minsLeft = Math.max(1, Math.round((start.getTime() - now) / 60000));
    const light = r.mode === 'light';
    const at = appTime(start);
    const ok = await notify(conn, r.student_id, soon
      ? { type: 'exam_reminder_soon', examId: r.id, title: `${minsLeft >= 50 ? "In 1 hour" : `In ${minsLeft} min`}: ${r.title}`,
          body: light ? `${r.code} – ${r.course_name}. Starts ${at}. Open it and press Start when it begins.`
                      : `${r.code} – ${r.course_name}. Starts ${at}. The waiting room is open from 30 minutes before: join it, then enter the exam code.`,
          link: `/student/exams/${r.id}` }
      : { type: 'exam_reminder_day', examId: r.id, title: `Exam tomorrow or today: ${r.title}`,
          body: `${r.code} – ${r.course_name}. Starts ${at}.${light ? '' : ' Join the waiting room up to 30 minutes before.'}`,
          link: `/student/exams/${r.id}` });
    if (ok) sent++;
  }
  return sent;
}
