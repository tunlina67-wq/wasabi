import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';

const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });
type Ctx = { params: Promise<{ courseId: string }> };

async function ownsCourse(conn: any, courseId: string, teacherId: string) {
  const [r]: any = await conn.execute('SELECT id FROM courses WHERE id = ? AND teacher_id = ?', [courseId, teacherId]);
  return r.length > 0;
}

function idsFrom(body: any): string[] {
  return Array.isArray(body?.studentIds) ? body.studentIds.map(String).slice(0, 500) : [];
}

// Add students: { studentIds: [...] }
export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);
  const { courseId } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const ids = idsFrom(body);
  if (ids.length === 0) return bad('Choose at least one student');

  const conn = await getConnection();
  try {
    if (!(await ownsCourse(conn, courseId, user.id))) return bad('Course not found', 404);
    let added = 0;
    for (const sid of ids) {
      const [r]: any = await conn.execute(
        `INSERT IGNORE INTO course_students (course_id, student_id)
         SELECT ?, id FROM users WHERE id = ? AND role = 'student'`, [courseId, sid]);
      added += r.affectedRows;
    }
    return NextResponse.json({ added }, { status: 201 });
  } finally {
    await conn.end();
  }
}

// Remove students: { studentIds: [...] }
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);
  const { courseId } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const ids = idsFrom(body);
  if (ids.length === 0) return bad('Choose at least one student');

  const conn = await getConnection();
  try {
    if (!(await ownsCourse(conn, courseId, user.id))) return bad('Course not found', 404);
    let removed = 0;
    for (const sid of ids) {
      const [r]: any = await conn.execute(
        'DELETE FROM course_students WHERE course_id = ? AND student_id = ?', [courseId, sid]);
      removed += r.affectedRows;
    }
    return NextResponse.json({ removed });
  } finally {
    await conn.end();
  }
}