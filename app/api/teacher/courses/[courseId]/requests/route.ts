// app/api/teacher/courses/[courseId]/requests/route.ts
//   GET                                       → pending join requests for my course
//   POST { requestId, action: 'accept' | 'reject' }
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';

type Ctx = { params: Promise<{ courseId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function ownCourse(conn: any, courseId: string, teacherId: string) {
  const [c]: any = await conn.execute(
    'SELECT id, code, name, semester FROM courses WHERE id = ? AND teacher_id = ?', [courseId, teacherId]);
  return c[0] ?? null;
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);
  const { courseId } = await params;

  const conn = await getConnection();
  try {
    if (!(await ownCourse(conn, courseId, user.id))) return bad('Course not found', 404);
    const [rows]: any = await conn.execute(
      `SELECT r.id, r.student_no, r.created_at, u.name, u.email
         FROM course_join_requests r JOIN users u ON u.id = r.student_id
        WHERE r.course_id = ? AND r.status = 'pending'
        ORDER BY r.created_at`, [courseId]);
    return NextResponse.json({ requests: rows });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);
  const { courseId } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const action = body.action;
  if (action !== 'accept' && action !== 'reject') return bad('Unknown action');

  const conn = await getConnection();
  try {
    const course = await ownCourse(conn, courseId, user.id);
    if (!course) return bad('Course not found', 404);
    const [r]: any = await conn.execute(
      `SELECT id, student_id, student_no FROM course_join_requests WHERE id = ? AND course_id = ? AND status = 'pending'`,
      [Number(body.requestId), courseId]);
    const request = r[0];
    if (!request) return bad('Request not found or already decided', 404);

    if (action === 'accept') {
        const [dup]: any = await conn.execute(
          `SELECT 1 FROM course_join_requests
            WHERE course_id = ? AND student_no = ? AND status = 'accepted' AND id <> ? LIMIT 1`,
          [courseId, request.student_no, request.id]);
        if (dup.length > 0) return bad(`Student ID ${request.student_no} is already in this course`, 409);
      }

    await conn.beginTransaction();
    try {
      await conn.execute(
        `UPDATE course_join_requests SET status = ?, decided_at = ?, decided_by = ? WHERE id = ?`,
        [action === 'accept' ? 'accepted' : 'rejected', new Date(), user.id, request.id]);
      if (action === 'accept') {
        await conn.execute(
          'INSERT IGNORE INTO course_students (course_id, student_id) VALUES (?, ?)', [courseId, request.student_id]);
      }
      // tell the student either way
      await conn.execute(
        `INSERT INTO notifications (user_id, exam_id, type, title, body, link) VALUES (?, NULL, ?, ?, ?, ?)`,
        [request.student_id, action === 'accept' ? 'course_accepted' : 'course_rejected',
         action === 'accept' ? `You joined ${course.code}` : `Your request to join ${course.code} was not accepted`,
         `${course.code} – ${course.name} (${course.semester})`, '/student/dashboard']);
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    }
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}