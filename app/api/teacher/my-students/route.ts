// app/api/teacher/my-students/route.ts
//   GET → every student in my courses (and, for a school admin, the school's courses), one row per course:
//         course, term, section, name, email, student ID. For the "students" table opened from the dashboard.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { isStaff, manageScope } from '@/utils/access';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const conn = await getConnection();
  try {
    const scope = manageScope(user, 'c.teacher_id', 'c.id');
    const [rows]: any = await conn.execute(
      `SELECT c.id AS course_id, c.code, c.name AS course_name, c.org_id, (SELECT o.name FROM organizations o WHERE o.id = c.org_id) AS school,
              b.name AS term, b.status AS term_status, s.name AS section,
              u.id AS student_id, u.name, u.email,
              (SELECT r.student_no FROM course_join_requests r WHERE r.course_id = c.id AND r.student_id = u.id) AS student_no,
              (SELECT r.given_name FROM course_join_requests r WHERE r.course_id = c.id AND r.student_id = u.id) AS given_name
         FROM course_students cs
         JOIN courses c ON c.id = cs.course_id
         JOIN users u   ON u.id = cs.student_id
         LEFT JOIN course_batches b  ON b.id = cs.batch_id
         LEFT JOIN course_sections s ON s.id = cs.section_id
        WHERE ${scope.sql}
        ORDER BY c.code, b.created_at DESC, s.name, u.name
        LIMIT 5000`, scope.args);
    return NextResponse.json({
      students: rows.map((r: any) => ({
        courseId: r.course_id, code: r.code, courseName: r.course_name, school: r.school, orgId: r.org_id,
        term: r.term, termStatus: r.term_status, section: r.section,
        studentId: r.student_id, name: r.given_name || r.name, accountName: r.name, email: r.email, studentNo: r.student_no || null,
      })),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}
