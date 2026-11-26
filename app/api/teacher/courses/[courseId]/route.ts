// app/api/teacher/courses/[courseId]/route.ts
//   GET    → the course with its batches, sections, students (with batch / section), invite links and list size
//   PATCH  { code, name, semester, description }   → edit the course
//          { action: 'request_delete', reason }   → a big course (utils/courseSize.ts): ask a platform admin to delete it
//          { action: 'cancel_delete' }            → take that request back
//   DELETE (?force=1)                               → delete the course. A big course: only a platform admin, who
//                                                     confirms (force=1) when students took its exams; a teacher asks instead.
// Who may: the course's teacher, a platform admin (utils/access.ts).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { courseAccess, isStaff } from '@/utils/access';
import { audit } from '@/utils/audit';
import { teachingAccess } from '@/utils/plans';
import { closeOverdueAttempts } from '@/utils/overdue';
import { courseSize } from '@/utils/courseSize';
import { notifyMany } from '@/utils/notify';

const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });
type Ctx = { params: Promise<{ courseId: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;

  const conn = await getConnection();
  try {
    const acc = await courseAccess(conn, user, courseId, 'read');
    if ('error' in acc) return acc.error;
    const c = acc.course;
    // an ended term's student list is deleted 1 day after its record (list + grades) was downloaded
    await conn.execute(
      `DELETE r FROM course_roster r JOIN course_batches b ON b.id = r.batch_id
        WHERE b.course_id = ? AND b.status = 'ended' AND b.record_downloaded_at IS NOT NULL AND b.record_downloaded_at < ?`,
      [courseId, new Date(Date.now() - 24 * 3600_000)]).catch(() => {});
    const [[meta]]: any = await conn.execute(
      `SELECT u.name AS teacher_name FROM users u WHERE u.id = ?`, [c.teacher_id]);
    const [batches]: any = await conn.execute(
      `SELECT b.id, b.name, b.starts_on, b.ends_on, b.status, b.created_at, b.record_downloaded_at,
              (SELECT COUNT(*) FROM course_roster r WHERE r.batch_id = b.id) AS listed,
              (SELECT COUNT(*) FROM course_students cs WHERE cs.batch_id = b.id AND cs.course_id = b.course_id) AS students,
              (SELECT COUNT(*) FROM exams e WHERE e.batch_id = b.id) AS exams
         FROM course_batches b WHERE b.course_id = ? ORDER BY b.created_at DESC`, [courseId]);
    const [sections]: any = await conn.execute(
      `SELECT s.id, s.batch_id, s.name, s.teacher_id, (SELECT u.name FROM users u WHERE u.id = s.teacher_id) AS teacher_name,
              (SELECT COUNT(*) FROM course_students cs WHERE cs.section_id = s.id) AS students
         FROM course_sections s JOIN course_batches b ON b.id = s.batch_id WHERE b.course_id = ? ORDER BY s.name`, [courseId]);
    const [students]: any = await conn.execute(
      `SELECT u.id, COALESCE(NULLIF((SELECT r.given_name FROM course_join_requests r WHERE r.course_id = cs.course_id AND r.student_id = u.id LIMIT 1), ''), u.name) AS name,
              u.name AS account_name, u.email, cs.added_at, cs.batch_id, cs.section_id,
              (SELECT r.student_no FROM course_join_requests r WHERE r.course_id = cs.course_id AND r.student_id = u.id LIMIT 1) AS student_no
         FROM course_students cs JOIN users u ON u.id = cs.student_id
        WHERE cs.course_id = ? ORDER BY u.name`, [courseId]);
    const [invites]: any = await conn.execute(
      `SELECT id, code, batch_id, section_id, auto_approve, active, expires_at, uses, created_at
         FROM course_invites WHERE course_id = ? ORDER BY created_at DESC`, [courseId]);
    await closeOverdueAttempts(conn, { courseId }); // finished exams: nobody is left "in progress"
    const [exams]: any = await conn.execute(
      `SELECT e.id, e.title, e.status, e.mode, e.start_time, e.end_time, e.duration_minutes, e.batch_id, e.created_at,
              (SELECT GROUP_CONCAT(xs.section_id SEPARATOR ',') FROM exam_sections xs WHERE xs.exam_id = e.id) AS section_ids,
              (SELECT COUNT(*) FROM exam_attempts a WHERE a.exam_id = e.id) AS attempts,
              (SELECT COUNT(*) FROM questions q WHERE q.exam_id = e.id) AS questions
         FROM exams e WHERE e.course_id = ? ORDER BY e.start_time IS NULL, e.start_time DESC, e.created_at DESC`, [courseId]);
    // may the course's teacher add exams (approved by an admin)? Every exam type is allowed then.
    const plan = await teachingAccess(conn, { id: c.teacher_id, role: 'teacher' });
    const schoolTeachers: { id: string; name: string }[] = [];
    const [[pend]]: any = await conn.execute(
      `SELECT COUNT(*) AS n FROM course_join_requests WHERE course_id = ? AND status = 'pending'`, [courseId]);
    const [[roster]]: any = await conn.execute(
      `SELECT COUNT(*) AS n, SUM(claimed_by IS NOT NULL) AS joined FROM course_roster WHERE course_id = ?`, [courseId]);
    const [[del]]: any = await conn.execute(`SELECT delete_requested_at, delete_reason FROM courses WHERE id = ?`, [courseId]);
    const size = await courseSize(conn, courseId);

    return NextResponse.json({
      id: c.id, code: c.code, name: c.name, semester: c.semester, description: c.description,
      orgId: null, orgName: null, teacherId: c.teacher_id, teacherName: meta?.teacher_name ?? '',
      access: acc.level,
      batches: batches.map((b: any) => ({ ...b, students: Number(b.students), exams: Number(b.exams) })),
      sections: sections.map((s: any) => ({ ...s, students: Number(s.students) })),
      students, invites,
      exams: exams.map((e: any) => ({ ...e, section_ids: e.section_ids ? String(e.section_ids).split(',') : [], attempts: Number(e.attempts), questions: Number(e.questions) })),
      allowedModes: plan.ok ? plan.plan.modes : [], canTeach: plan.ok, planNote: plan.ok ? null : plan.error,
      roster: { listed: Number(roster.n), joined: Number(roster.joined ?? 0) },
      pendingRequests: Number(pend.n),
      size, deleteRequest: del?.delete_requested_at ? { at: del.delete_requested_at, reason: del.delete_reason } : null,
      schoolTeachers, meId: user.id,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  if (body.action === 'request_delete' || body.action === 'cancel_delete') return deleteRequest(user, courseId, body);

  const code = String(body.code ?? '').trim().toUpperCase();
  const name = String(body.name ?? '').trim();
  const semester = String(body.semester ?? '').trim();
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 1000) || null : null;
  if (!code || code.length > 20) return bad('Course code is required (max 20 characters)');
  if (!name || name.length > 255) return bad('Course name is required (max 255 characters)');
  if (semester.length > 20) return bad('Term is too long (max 20 characters)');

  const conn = await getConnection();
  try {
    const acc = await courseAccess(conn, user, courseId, 'write');
    if ('error' in acc) return acc.error;
    try {
      await conn.execute(`UPDATE courses SET code = ?, name = ?, semester = ?, description = ? WHERE id = ?`,
        [code, name, semester, description, courseId]);
    } catch (e: any) {
      if (e?.code === 'ER_DUP_ENTRY') return bad(`There is already a course ${code} for that term`, 409);
      throw e;
    }
    if (acc.level !== 'owner') {
      await audit(conn, { id: user.id, role: acc.level }, 'course_edited', { type: 'course', id: courseId },
        { from: { code: acc.course.code, name: acc.course.name }, to: { code, name } });
    }
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;
  const force = req.nextUrl.searchParams.get('force') === '1';

  const conn = await getConnection();
  try {
    const acc = await courseAccess(conn, user, courseId, 'write');
    if ('error' in acc) return acc.error;
    const size = await courseSize(conn, courseId);
    const a = { n: size.attempts };
    if (size.big && acc.level !== 'platform_admin') {
      return NextResponse.json({
        error: `This course has ${size.students} student${size.students === 1 ? '' : 's'} and ${size.attempts} exam attempt${size.attempts === 1 ? '' : 's'}. Ask a platform admin to delete it.`,
        needsApproval: true,
      }, { status: 409 });
    }
    if (size.attempts > 0 && !force) {
      return bad(`Students took exams in this course (${a.n} attempts). Deleting it also deletes their answers, grades and evidence. Confirm to delete anyway.`, 409);
    }
    await conn.beginTransaction();
    try {
      await conn.execute(`DELETE FROM exams WHERE course_id = ?`, [courseId]);          // questions, attempts, codes … go with them
      await conn.execute(`DELETE FROM course_students WHERE course_id = ?`, [courseId]);
      await conn.execute(`DELETE FROM courses WHERE id = ?`, [courseId]);                // batches, sections, invites, list, requests go too
      await audit(conn, { id: user.id, role: acc.level === 'owner' ? 'teacher' : acc.level }, 'course_deleted', { type: 'course', id: courseId },
        { code: acc.course.code, name: acc.course.name, teacher: acc.course.teacher_id, attempts: Number(a.n) });
      await conn.commit();
    } catch (e) {
      await conn.rollback().catch(() => {});
      throw e;
    }
    // a platform admin deleted someone else's course (their request, approved): the teacher is told
    if (acc.level === 'platform_admin' && acc.course.teacher_id !== user.id) {
      await notifyMany(conn, [acc.course.teacher_id], {
        type: 'course_deleted', title: `Course ${acc.course.code} was deleted`,
        body: `${acc.course.name} was deleted by a platform admin.`, link: '/teacher/dashboard',
      }).catch(() => {});
    }
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}

// a big course: the teacher asks a platform admin to delete it (or takes the request back). The admins are told on their bell.
async function deleteRequest(user: any, courseId: string, body: any) {
  const conn = await getConnection();
  try {
    const acc = await courseAccess(conn, user, courseId, 'write');
    if ('error' in acc) return acc.error;
    if (body.action === 'cancel_delete') {
      await conn.execute(`UPDATE courses SET delete_requested_at = NULL, delete_reason = NULL WHERE id = ?`, [courseId]);
      return NextResponse.json({ ok: true, message: 'Request taken back. The course stays.' });
    }
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 255) : '';
    if (!reason) return bad('Write why the course should be deleted');
    await conn.execute(`UPDATE courses SET delete_requested_at = NOW(), delete_reason = ? WHERE id = ?`, [reason, courseId]);
    const [admins]: any = await conn.execute(`SELECT id FROM users WHERE role = 'admin' AND status = 'active' AND id <> ?`, [user.id]);
    await notifyMany(conn, admins.map((x: any) => x.id), {
      type: 'course_delete_request', title: `Delete course ${acc.course.code}?`,
      body: `${acc.course.name}: “${reason}” · check it on the Approvals page.`, link: '/admin/approvals?show=courses',
    }, { email: false }).catch(() => {});
    await audit(conn, { id: user.id, role: acc.level === 'owner' ? 'teacher' : acc.level }, 'course_delete_requested', { type: 'course', id: courseId },
      { code: acc.course.code, name: acc.course.name, reason });
    return NextResponse.json({ ok: true, message: 'Sent to a platform admin. The course stays as it is until then.' });
  } finally {
    await conn.end();
  }
}
