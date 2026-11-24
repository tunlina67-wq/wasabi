// app/api/student/teachers/route.ts
//   GET ?code=T-7K3Q9M → that teacher (name, verified) and their courses that are open now (a running term),
//                        each with my state (joined / waiting / not accepted). Join with POST /api/student/courses.
// Knowing the teacher ID is like having their link: it works whatever their profile setting is.
// School courses only show for students of that school (as everywhere else).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { normalizeTeacherCode } from '@/utils/teacherCode';
import { PROTOTYPE } from '@/utils/plans';
import { teacherCoursesForStudent } from '@/utils/courseJoin';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);
  const code = normalizeTeacherCode(req.nextUrl.searchParams.get('code') ?? '');
  if (!code) return bad('A teacher ID looks like T-7K3Q9M');

  const conn = await getConnection();
  try {
    const [t]: any = await conn.execute(
      `SELECT u.id, u.name, u.public_code, v.status AS verification
         FROM users u LEFT JOIN teacher_verifications v ON v.user_id = u.id
        WHERE u.public_code = ? AND u.role = 'teacher' AND u.status = 'active'`, [code]);
    if (!t[0]) return bad('No teacher has this ID. Check it with your teacher.', 404);
    const courses = await teacherCoursesForStudent(conn, { id: t[0].id, name: t[0].name }, user.id);
    return NextResponse.json({
      teacher: { name: t[0].name, code: t[0].public_code, verified: PROTOTYPE || t[0].verification === 'approved' }, // no internal id
      courses,
    });
  } finally {
    await conn.end();
  }
}
