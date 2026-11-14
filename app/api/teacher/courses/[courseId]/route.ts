import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';

const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });
type Ctx = { params: Promise<{ courseId: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);
  const { courseId } = await params;

  const conn = await getConnection();
  try {
    const [rows]: any = await conn.execute(
      'SELECT id, code, name FROM courses WHERE id = ? AND teacher_id = ?', [courseId, user.id]);
    if (rows.length === 0) return bad('Course not found', 404);
    const [students] = await conn.execute(
      `SELECT u.id, u.name, u.email, cs.added_at
         FROM course_students cs JOIN users u ON u.id = cs.student_id
        WHERE cs.course_id = ? ORDER BY u.name`, [courseId]);
    return NextResponse.json({ ...rows[0], students });
  } finally {
    await conn.end();
  }
}