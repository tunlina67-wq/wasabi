// app/api/student/courses/route.ts
//   GET                     → my courses and my join requests
//   GET ?q=CS10             → search courses by code or name (to join)
//   DELETE { courseId }       → cancel my waiting request (or clear a "not accepted" one)
//   POST { courseId, studentNo, sectionId? } → join (approved at once if on this term's list for that section) or send a join request
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { joinCourse, openSections } from '@/utils/courseJoin';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

// a school course is only visible to active students of that school (personal courses: everyone)
const VISIBLE = `(c.org_id IS NULL OR EXISTS (SELECT 1 FROM org_members om
                   WHERE om.org_id = c.org_id AND om.user_id = ? AND om.is_student = 1 AND om.status = 'active'))`;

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
      SELECT c.id, c.code, c.name, c.semester, c.org_id, t.name AS teacher_name, ${STATE}, r.status AS request_status,
             (SELECT b.name FROM course_batches b WHERE b.id = cs.batch_id) AS term,
             (SELECT s.name FROM course_sections s WHERE s.id = cs.section_id) AS section,
             r.created_at AS requested_at, r.decided_at, (SELECT s.name FROM course_sections s WHERE s.id = r.section_id) AS request_section,
             (SELECT o.name FROM organizations o WHERE o.id = c.org_id) AS school_name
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
    const like = `%${q.replace(/[!%_]/g, (m) => '!' + m)}%`; // a typed % or _ is searched literally ('!' is the escape, as elsewhere)
    const [rows]: any = await conn.execute(
      `${select} WHERE (c.code LIKE ? ESCAPE '!' OR c.name LIKE ? ESCAPE '!') AND ${VISIBLE} ORDER BY c.code, c.created_at DESC LIMIT 20`,
      [user.id, user.id, like, like, user.id]);
    const secs = await openSections(conn, rows.map((r: any) => r.id));
    return NextResponse.json({ courses: rows.map((r: any) => ({ ...r, sections: secs.get(r.id) ?? [] })) });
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
  const sectionId = body.sectionId ? String(body.sectionId) : null;
  const givenName = String(body.name ?? '').trim();
  if (givenName.length > 255) return bad('The name is too long');
  if (!courseId) return bad('Choose a course');
  if (studentNo.length > 30) return bad('Student ID is too long');

  const conn = await getConnection();
  try {
    const [c]: any = await conn.execute(`SELECT c.id FROM courses c WHERE c.id = ? AND ${VISIBLE}`, [courseId, user.id]);
    if (c.length === 0) return bad('Course not found', 404); // also when it belongs to a school you are not a student of
    // found by searching: approved at once only if the teacher's student list has this email; otherwise the teacher decides
    // more than one section in the running term: the student must say which one
    const secs = (await openSections(conn, [courseId])).get(courseId) ?? [];
    if (secs.length > 1 && !sectionId) return bad('Choose your section');
    if (sectionId && !secs.some((s) => s.id === sectionId)) return bad('That section is not open in this course');
    const r = await joinCourse(conn, user, { courseId, studentNo, sectionId, givenName, autoApprove: 'list' });
    if (!r.ok) return bad(r.error, r.status);
    return NextResponse.json({ ok: true, status: r.status, message: r.message });
  } finally {
    await conn.end();
  }
}

// DELETE { courseId } → take back my request that is still waiting for the teacher
export async function DELETE(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const conn = await getConnection();
  try {
    const [r]: any = await conn.execute(
      `DELETE FROM course_join_requests WHERE course_id = ? AND student_id = ? AND status IN ('pending', 'rejected')`, [String(body.courseId ?? ''), user.id]);
    if (r.affectedRows === 0) return bad('No waiting request for this course', 404);
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}
