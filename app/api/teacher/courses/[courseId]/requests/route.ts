// app/api/teacher/courses/[courseId]/requests/route.ts
//   GET                                       → pending join requests for my course
//   POST { requestId, action: 'accept' | 'reject' }
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';

import { courseAccess, isStaff } from '@/utils/access';
import { checkRoster } from '@/utils/rosterMatch';
import { notify } from '@/utils/notify';
import { acceptJoinRequest, studentIdTaken } from '@/utils/courseJoin';
type Ctx = { params: Promise<{ courseId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function ownCourse(conn: any, courseId: string, user: { id: string; role: string }, want: 'read' | 'write' = 'read') {
  const acc = await courseAccess(conn, user, courseId, want);
  return 'error' in acc ? null : acc.course;
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;

  const conn = await getConnection();
  try {
    if (!(await ownCourse(conn, courseId, user))) return bad('Course not found', 404);
    const [rows]: any = await conn.execute(
      `SELECT r.id, r.student_id, r.student_no, r.given_name, r.created_at, r.batch_id, r.section_id, u.name AS account_name, COALESCE(NULLIF(r.given_name, ''), u.name) AS name, u.email, sec.name AS section_name, b.name AS batch_name
         FROM course_join_requests r JOIN users u ON u.id = r.student_id
         LEFT JOIN course_sections sec ON sec.id = r.section_id
         LEFT JOIN course_batches b ON b.id = r.batch_id
        WHERE r.course_id = ? AND r.status = 'pending'
        ORDER BY r.created_at`, [courseId]);
    // compare each request with the course's student list (email → that row; then name and ID)
    const [list]: any = await conn.execute(
      `SELECT l.email, l.name, l.student_no, l.batch_id, l.section_id, s.name AS section_name
         FROM course_roster l LEFT JOIN course_sections s ON s.id = l.section_id WHERE l.course_id = ?`, [courseId]);
    // the list row for that email in the term the request is for
    const rowFor = (r: any) => list.find((l: any) => String(l.email).toLowerCase() === String(r.email).toLowerCase()
      && (!l.batch_id || !r.batch_id || l.batch_id === r.batch_id)) ?? null;
    // only a note for the teacher: other students of this course with the same student ID (allowed: IDs are per school)
    const [same]: any = await conn.execute(
      `SELECT r.student_no, r.batch_id, COALESCE(NULLIF(r.given_name, ''), u.name) AS name, r.student_id FROM course_join_requests r JOIN users u ON u.id = r.student_id
        WHERE r.course_id = ? AND r.student_no <> '' AND r.status IN ('pending', 'accepted')`, [courseId]);
    const idKey = (s: string) => String(s).normalize('NFKC').toLowerCase().replace(/[\s\-_.]/g, '');
    // older requests from before the check: someone else in the same term with this ID (only one of them can be accepted)
    const sharedWith = (r: any) => (r.student_no ? same.filter((x: any) => idKey(x.student_no) === idKey(r.student_no)
      && (x.batch_id ?? null) === (r.batch_id ?? null) && x.student_id !== r.student_id).map((x: any) => x.name) : []);
    return NextResponse.json({
      requests: rows.map((r: any) => ({ ...r, sameIdAs: sharedWith(r).slice(0, 3),
        check: checkRoster(rowFor(r), { name: r.name, studentNo: r.student_no, sectionId: r.section_id }) })),
      hasList: list.length > 0,
    });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const action = body.action;
  if (action !== 'accept' && action !== 'reject') return bad('Unknown action');

  const conn = await getConnection();
  try {
    const course = await ownCourse(conn, courseId, user, 'write');
    if (!course) return bad('Course not found', 404);
    const [r]: any = await conn.execute(
      `SELECT id, student_id, student_no, batch_id, section_id FROM course_join_requests WHERE id = ? AND course_id = ? AND status = 'pending'`,
      [Number(body.requestId), courseId]);
    const request = r[0];
    if (!request) return bad('Request not found or already decided', 404);

    if (action === 'accept' && course.org_id) {
      const [mem]: any = await conn.execute(
        `SELECT 1 FROM org_members WHERE org_id = ? AND user_id = ? AND is_student = 1 AND status = 'active'`, [course.org_id, request.student_id]);
      if (mem.length === 0) return bad('This student is not a student of the school that owns this course', 403);
    }

    // one student ID per student in a course and term (another term / course may reuse it)
    if (action === 'accept' && request.student_no) {
      const other = await studentIdTaken(conn, courseId, request.batch_id ?? null, request.student_no, request.student_id);
      if (other) return bad(`Student ID ${request.student_no} already belongs to ${other} in this term. Reject this request, or fix the ID first.`, 409);
    }

    if (action === 'accept') {
      // into the section of your list when they are on it (your section wins), else the one they asked for
      const r = await acceptJoinRequest(conn, course, request, user.id);
      return NextResponse.json({ ok: true, message: r.moved ? `Accepted into section ${r.section} (your list). They were told why.` : 'Accepted.' });
    }

    // rejected: tell the student WHY (what did not match your list), and note it on the list row
    const [[info]]: any = await conn.execute(
      `SELECT LOWER(u.email) AS email, COALESCE(NULLIF(j.given_name, ''), u.name) AS name, s.name AS section_name
         FROM course_join_requests j JOIN users u ON u.id = j.student_id LEFT JOIN course_sections s ON s.id = j.section_id WHERE j.id = ?`, [request.id]);
    const [[row]]: any = await conn.execute(
      `SELECT r.id, r.name, r.student_no, r.section_id, s.name AS section_name FROM course_roster r LEFT JOIN course_sections s ON s.id = r.section_id
        WHERE r.course_id = ? AND r.email = ? AND (r.batch_id <=> ? OR r.batch_id IS NULL) LIMIT 1`, [courseId, info?.email ?? '', request.batch_id]);
    const chk = row ? checkRoster(row, { name: info?.name ?? '', studentNo: request.student_no, sectionId: request.section_id }) : null;
    const given = typeof body.reason === 'string' ? body.reason.trim().slice(0, 200) : '';
    // for the student: only WHICH detail was wrong, never what your list says (someone else could use it to get in)
    const wrong = chk ? [!chk.nameOk && 'name', !chk.idOk && 'student ID', !chk.sectionOk && 'section'].filter(Boolean) as string[] : [];
    const why = given || (wrong.length ? `wrong ${wrong.join(', wrong ')}` : '');
    // for you (the list row): the full detail
    const forTeacher = chk ? [
      !chk.nameOk && `name "${info?.name ?? '?'}" (list: "${chk.listName}")`,
      !chk.idOk && `student ID ${request.student_no || 'none'} (list: ${chk.listNo ?? '?'})`,
      !chk.sectionOk && `section ${info?.section_name ?? '?'} (list: ${chk.listSection ?? '?'})`,
    ].filter(Boolean).join('; ') : '';
    await conn.execute(`UPDATE course_join_requests SET status = 'rejected', decided_at = ?, decided_by = ? WHERE id = ?`, [new Date(), user.id, request.id]);
    if (row) await conn.execute(`UPDATE course_roster SET note = ? WHERE id = ?`, [`Request rejected${forTeacher ? `: they gave ${forTeacher}` : given ? `: ${given}` : ''}`.slice(0, 255), row.id]);
    await notify(conn, request.student_id, {
      type: 'course_rejected',
      title: `Your request to join ${course.code} was not accepted`,
      body: `${course.code} – ${course.name}. ${why ? `Reason: ${why}. ` : ''}Fix it and ask again, or talk to your teacher.`,
      link: '/student/dashboard',
    });
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}