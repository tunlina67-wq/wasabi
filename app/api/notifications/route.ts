// app/api/notifications/route.ts — the bell in the top bar
//   GET   → my newest notifications, and (students) the exams ahead for the countdowns; also sends due reminders
//           and the "exam started" / "exam ended" notes
//   PATCH { ids? } → mark mine read (all when no ids)
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { EXAM_AUDIENCE_SQL } from '@/utils/access';
import { sendExamReminders } from '@/utils/examReminders';
import { sendExamPhaseNotes } from '@/utils/examPhaseNotes';
import { VISIBLE_NOTE_SQL } from '@/utils/gradeRelease';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const conn = await getConnection();
  try {
    // "Started" / "Ended" for my exams (once each)
    if (user.role === 'teacher' || user.role === 'student') await sendExamPhaseNotes(conn, user).catch((e) => console.warn('[phase notes]', e));
    let ahead: any[] = [];
    if (user.role === 'student') {
      await sendExamReminders(conn, user.id).catch(() => {}); // 24 h and 1 h before (web + email, once each)
      const [rows]: any = await conn.execute(
        `SELECT e.id, e.title, e.start_time, e.end_time, e.duration_minutes, e.mode, c.code,
                (SELECT o.name FROM organizations o WHERE o.id = c.org_id) AS school,
                (SELECT a.status FROM exam_attempts a WHERE a.exam_id = e.id AND a.student_id = cs.student_id) AS my_status
           FROM course_students cs JOIN exams e ON e.course_id = cs.course_id JOIN courses c ON c.id = e.course_id
          WHERE cs.student_id = ? AND e.status = 'published' AND e.is_practice = 0 AND e.start_time IS NOT NULL
            AND COALESCE(e.end_time, DATE_ADD(e.start_time, INTERVAL e.duration_minutes MINUTE)) > ?
            AND ${EXAM_AUDIENCE_SQL}
          ORDER BY e.start_time LIMIT 20`, [user.id, new Date()]);
      ahead = rows.filter((r: any) => r.my_status !== 'submitted' && r.my_status !== 'banned').map((r: any) => ({
        id: r.id, title: r.title, code: r.code, school: r.school, startTime: r.start_time, endTime: r.end_time,
        durationMinutes: Number(r.duration_minutes), light: r.mode === 'light',
      }));
    }
    const [notes]: any = await conn.execute(
      `SELECT n.id, n.type, n.title, n.body, n.link, n.read_at, n.created_at
         FROM notifications n LEFT JOIN exams e ON e.id = n.exam_id
        WHERE n.user_id = ? AND (n.exam_id IS NULL OR e.status <> 'draft') AND ${VISIBLE_NOTE_SQL}
        ORDER BY n.created_at DESC, n.id DESC LIMIT 40`, [user.id]);
    return NextResponse.json({ notifications: notes, ahead, unread: notes.filter((n: any) => !n.read_at).length },
      { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

export async function PATCH(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);

  let body: any = {};
  try { body = await req.json(); } catch { /* empty body = mark all */ }

  const ids: number[] = Array.isArray(body.ids)
    ? body.ids.map(Number).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 100)
    : [];

  // "user_id = ?" means a student can only ever mark their OWN notifications
  let sql = 'UPDATE notifications SET read_at = UTC_TIMESTAMP() WHERE user_id = ? AND read_at IS NULL';
  if (ids.length > 0) sql += ` AND id IN (${ids.map(() => '?').join(',')})`;

  const conn = await getConnection();
  try {
    const [r]: any = await conn.execute(sql, [user.id, ...ids]);
    return NextResponse.json({ updated: r.affectedRows });
  } finally {
    await conn.end();
  }
}