// app/api/student/courses/route.ts
//   GET                     → my courses and my join requests
//   GET ?q=CS10             → search courses by code or name (to join)
//   POST { courseId, studentNo } → send (or re-send) a join request
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

// for each course: am I a member, did I ask, was I rejected?
const STATE = `CASE WHEN cs.student_id IS NOT NULL THEN 'member' ELSE r.status END AS state`;

export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);

  const q = (req.nextUrl.searchParams.get('q') ?? '').trim();
  const conn = await getConnection();
  try {
    const select = `
      SELECT c.id, c.code, c.name, c.semester, t.name AS teacher_name, ${STATE}, r.status AS request_status
        FROM courses c
        JOIN users t ON t.id = c.teacher_id
        LEFT JOIN course_students cs       ON cs.course_id = c.id AND cs.student_id = ?
        LEFT JOIN course_join_requests r   ON r.course_id = c.id AND r.student_id = ?`;

    if (!q) {
      // my courses + courses I asked to join
      const [rows]: any = await conn.execute(
        `${select} WHERE cs.student_id IS NOT NULL OR r.id IS NOT NULL ORDER BY c.code`, [user.id, user.id]);
      return NextResponse.json({ courses: rows });
    }

    if (q.length < 2) return NextResponse.json({ courses: [] });
    const like = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`; // a typed % or _ is searched literally
    const [rows]: any = await conn.execute(
      `${select} WHERE c.code LIKE ? OR c.name LIKE ? ORDER BY c.code, c.created_at DESC LIMIT 20`,
      [user.id, user.id, like, like]);
    return NextResponse.json({ courses: rows });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const courseId = String(body.courseId ?? '');
  const studentNo = String(body.studentNo ?? '').trim();
  if (!courseId) return bad('Choose a course');
  if (!studentNo || studentNo.length > 30) return bad('Enter your student ID');

  const conn = await getConnection();
  try {
    const [c]: any = await conn.execute('SELECT id FROM courses WHERE id = ?', [courseId]);
    if (c.length === 0) return bad('Course not found', 404);
    const [m]: any = await conn.execute(
      'SELECT 1 FROM course_students WHERE course_id = ? AND student_id = ?', [courseId, user.id]);
    if (m.length > 0) return bad('You are already in this course', 409);
    
    // the same student ID can't be used by two accounts in one course
    const [dup]: any = await conn.execute(
      `SELECT 1 FROM course_join_requests
        WHERE course_id = ? AND student_no = ? AND student_id <> ? AND status IN ('pending', 'accepted') LIMIT 1`,
      [courseId, studentNo, user.id]);
    if (dup.length > 0)
      return bad('This student ID is already used in this course. If it is yours, please tell your teacher.', 409);

    // one request per student per course; asking again after a rejection re-opens it
    await conn.execute(
      `INSERT INTO course_join_requests (course_id, student_id, student_no, status)
       VALUES (?, ?, ?, 'pending')
       ON DUPLICATE KEY UPDATE student_no = VALUES(student_no), status = 'pending',
                               created_at = CURRENT_TIMESTAMP, decided_at = NULL, decided_by = NULL`,
      [courseId, user.id, studentNo]);
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}