// utils/examPhaseNotes.ts
// "The exam has started" and "The exam has ended" in the bell (web only, no email: the reminders before already email).
//   teachers  exam_started  → its Live view (a Light test: its Results)   exam_ended → its Results, with how many handed in
//   students  exam_started  → open it (only while they have not handed in) exam_ended → handed in, or missed
// Once each (notifications are unique per user, exam and type). Runs when the bell refreshes (every 30 s while a page is
// open) and from /api/cron/exam-reminders. Only recent exams: someone away for a week does not get a pile of old news.
import { EXAM_AUDIENCE_SQL, SECTION_TEACHER_COURSES } from '@/utils/access';
import { notify } from '@/utils/notify';
import { lateSubmitOn } from '@/utils/attempt';

const RECENT_MS = 12 * 3600_000;
const END_SQL = 'COALESCE(e.end_time, DATE_ADD(e.start_time, INTERVAL e.duration_minutes MINUTE))';

export async function sendExamPhaseNotes(conn: any, user: { id: string; role: string } | null = null) {
  const now = new Date();
  const since = new Date(now.getTime() - RECENT_MS);
  let sent = 0;
  const base = `e.status IN ('published', 'closed') AND e.is_practice = 0 AND e.start_time IS NOT NULL`;

  // ---------- teachers ----------
  if (!user || user.role === 'teacher') {
    const mine = user ? `AND (c.teacher_id = ? OR e.teacher_id = ? OR e.course_id IN ${SECTION_TEACHER_COURSES})` : '';
    const args = user ? [user.id, user.id, user.id] : [];
    const [rows]: any = await conn.execute(
      `SELECT e.id, e.title, e.mode, c.code, c.teacher_id AS course_teacher, e.teacher_id AS exam_teacher,
              e.start_time <= ? AND e.start_time > ? AND ${END_SQL} > ? AS started,
              ${END_SQL} <= ? AND ${END_SQL} > ? AS ended,
              (SELECT COUNT(*) FROM exam_attempts a WHERE a.exam_id = e.id AND a.status = 'submitted') AS handed_in,
              (SELECT COUNT(*) FROM exam_attempts a WHERE a.exam_id = e.id AND a.status = 'in_progress') AS writing,
              e.rules, e.is_practice,
              (SELECT COUNT(*) FROM course_students cs WHERE cs.course_id = e.course_id AND ${EXAM_AUDIENCE_SQL}) AS students
         FROM exams e JOIN courses c ON c.id = e.course_id
        WHERE ${base} AND e.start_time <= ? AND ${END_SQL} > ? ${mine}
        LIMIT 500`,
      [now, since, now, now, since, now, since, ...args]);
    for (const r of rows) {
      const to = user ? [user.id] : [...new Set([r.course_teacher, r.exam_teacher].filter(Boolean))] as string[];
      for (const t of to) {
        if (Number(r.started)) {
          if (await notify(conn, t, {
            type: 'exam_started', examId: r.id, title: `Started: ${r.title}`,
            body: `${r.code}. ${r.mode === 'light' ? 'Students can open it now.' : 'Students in the waiting room can enter with the exam code now.'}`,
            link: r.mode === 'light' ? `/teacher/exams/${r.id}/results` : `/teacher/exams/${r.id}/live`,
          }, { email: false })) sent++;
        }
        if (Number(r.ended)) {
          if (await notify(conn, t, {
            type: 'exam_ended', examId: r.id, title: `Ended: ${r.title}`,
            body: lateSubmitOn(r) && Number(r.writing)
              ? `${r.code}. ${Number(r.handed_in)} of ${Number(r.students)} handed in; ${Number(r.writing)} still writing (late hand-in allowed). Close the exam from Results when you want their papers.`
              : `${r.code}. ${Number(r.handed_in) + Number(r.writing)} of ${Number(r.students)} students handed in. Mark and send the grades from Results.`,
            link: `/teacher/exams/${r.id}/results`,
          }, { email: false })) sent++;
        }
      }
    }
  }

  // ---------- students ----------
  if (!user || user.role === 'student') {
    const [rows]: any = await conn.execute(
      `SELECT e.id, e.title, e.mode, e.rules, e.is_practice, c.code, cs.student_id,
              e.start_time <= ? AND e.start_time > ? AND ${END_SQL} > ? AS started,
              ${END_SQL} <= ? AND ${END_SQL} > ? AS ended,
              (SELECT a.status FROM exam_attempts a WHERE a.exam_id = e.id AND a.student_id = cs.student_id) AS my_status
         FROM course_students cs JOIN exams e ON e.course_id = cs.course_id JOIN courses c ON c.id = e.course_id
        WHERE ${base} AND e.start_time <= ? AND ${END_SQL} > ? AND ${EXAM_AUDIENCE_SQL} ${user ? 'AND cs.student_id = ?' : ''}
        LIMIT 2000`,
      [now, since, now, now, since, now, since, ...(user ? [user.id] : [])]);
    for (const r of rows) {
      // an attempt still open at the end is handed in by itself (utils/overdue.ts), unless late hand-ins are allowed
      const writingLate = r.my_status === 'in_progress' && lateSubmitOn(r);
      const handedIn = r.my_status === 'submitted' || (r.my_status === 'in_progress' && !writingLate);
      if (Number(r.started) && r.my_status !== 'submitted' && r.my_status !== 'banned') {
        if (await notify(conn, r.student_id, {
          type: 'exam_started', examId: r.id, title: `Started: ${r.title}`,
          body: `${r.code}. ${r.mode === 'light' ? 'Open it and press Start.' : 'Join the waiting room and enter the exam code from your teacher.'}`,
          link: `/student/exams/${r.id}`,
        }, { email: false })) sent++;
      }
      if (Number(r.ended)) {
        if (await notify(conn, r.student_id, {
          type: 'exam_ended', examId: r.id, title: `Ended: ${r.title}`,
          body: `${r.code}. ${writingLate ? 'Time is up and you have not handed in: submit now. It is marked late, and when your teacher closes the exam your answers are handed in as they are.'
            : handedIn ? 'Your answers were handed in. Your grade appears on your dashboard when your teacher sends it.'
            : r.my_status === 'banned' ? 'You were removed from this exam.' : 'You did not take this exam. Talk to your teacher if this is a mistake.'}`,
          link: writingLate ? `/student/exams/${r.id}` : '/student/dashboard',
        }, { email: false })) sent++;
      }
    }
  }
  return sent;
}
