import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';

import { courseAccess, isStaff } from '@/utils/access';
const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });

// Students for the "Add students" picker.
//   ?courseId=… of a SCHOOL course → only that school's active students (a school course is closed to everyone else)
//   personal course / no courseId  → all student accounts (as before)
export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const courseId = req.nextUrl.searchParams.get('courseId');

  const conn = await getConnection();
  try {
    if (courseId) {
      const acc = await courseAccess(conn, user, courseId, 'read');
      if ('error' in acc) return acc.error;
      const c = [acc.course];
      if (c[0].org_id) {
        const [rows] = await conn.execute(
          `SELECT u.id, u.name, u.email, m.student_no FROM org_members m JOIN users u ON u.id = m.user_id
            WHERE m.org_id = ? AND m.is_student = 1 AND m.status = 'active' ORDER BY u.name`, [c[0].org_id]);
        return NextResponse.json(rows);
      }
    }
    const [rows] = await conn.execute(
      "SELECT id, name, email FROM users WHERE role = 'student' ORDER BY name");
    return NextResponse.json(rows);
  } finally {
    await conn.end();
  }
}