// app/api/schools/[orgId]/courses/[courseId]/route.ts   — NEW file   (school admins of THIS school, and platform admins)
//   PATCH { action: 'transfer', teacherId }               → another teacher of the school takes over the course and all its exams
//         { action: 'edit', code, name, semester }         → fix a mistaken code / name / term
//   DELETE                                                 → delete a course made by mistake. Refused once any student has taken
//                                                            one of its exams (exam evidence is never deleted this way).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { membershipOf } from '@/utils/schools';
import { isActiveSchoolTeacher, transferCourses } from '@/utils/schoolCourses';
import { audit } from '@/utils/audit';

type Ctx = { params: Promise<{ orgId: string; courseId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function guard(conn: any, user: { id: string; role: string }, orgId: string, courseId: string) {
  const m = await membershipOf(conn, orgId, user.id);
  if (!(user.role === 'admin' || (m?.status === 'active' && m.isAdmin))) return { error: bad('School admins only', 403) };
  const [rows]: any = await conn.execute(`SELECT * FROM courses WHERE id = ? AND org_id = ?`, [courseId, orgId]);
  if (!rows[0]) return { error: bad('Course not found in this school', 404) };
  return { course: rows[0], actor: { id: user.id, role: user.role === 'admin' ? 'admin' : 'school_admin' } };
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const { orgId, courseId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }

  const conn = await getConnection();
  try {
    const g = await guard(conn, user, orgId, courseId);
    if ('error' in g) return g.error;
    const { course, actor } = g;

    if (body.action === 'transfer') {
      const to = String(body.teacherId ?? '');
      if (to === course.teacher_id) return bad('That teacher already has this course', 409);
      if (!(await isActiveSchoolTeacher(conn, orgId, to))) return bad('Choose an active teacher of this school');
      await conn.beginTransaction();
      try {
        await transferCourses(conn, orgId, [courseId], to);
        await audit(conn, actor, 'school_course_transfer', { type: 'course', id: courseId }, { code: course.code, from: course.teacher_id, to });
        await conn.commit();
      } catch (e: any) {
        await conn.rollback().catch(() => {});
        const m = /^(\d{3}):(.*)$/.exec(String(e?.message ?? ''));
        if (m) return bad(m[2], Number(m[1]));
        throw e;
      }
      return NextResponse.json({ ok: true });
    }

    if (body.action === 'edit') {
      const code = String(body.code ?? '').trim().toUpperCase();
      const name = String(body.name ?? '').trim();
      const semester = String(body.semester ?? course.semester ?? '').trim();
      if (!code || code.length > 20) return bad('Course code is required (max 20 characters)');
      if (!name || name.length > 255) return bad('Course name is required (max 255 characters)');
      if (semester.length > 20) return bad('Term is too long (max 20 characters)');
      try {
        await conn.execute(`UPDATE courses SET code = ?, name = ?, semester = ? WHERE id = ?`, [code, name, semester, courseId]);
      } catch (e: any) {
        if (e?.code === 'ER_DUP_ENTRY') return bad(`The teacher already has a course ${code} for that term`, 409);
        throw e;
      }
      await audit(conn, actor, 'school_course_edit', { type: 'course', id: courseId },
        { from: { code: course.code, name: course.name, semester: course.semester }, to: { code, name, semester } });
      return NextResponse.json({ ok: true });
    }

    return bad('Unknown action');
  } finally {
    await conn.end();
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const { orgId, courseId } = await params;
  const conn = await getConnection();
  try {
    const g = await guard(conn, user, orgId, courseId);
    if ('error' in g) return g.error;
    const { course, actor } = g;

    const [[a]]: any = await conn.execute(
      `SELECT COUNT(*) AS n FROM exam_attempts x JOIN exams e ON e.id = x.exam_id WHERE e.course_id = ?`, [courseId]);
    if (Number(a.n) > 0) {
      return bad('Students have already taken exams in this course, so it cannot be deleted (their results and evidence are kept). Change its teacher or edit it instead.', 409);
    }
    await conn.beginTransaction();
    try {
      // exams without any attempt go with it (their questions, codes and notifications are removed by the database)
      await conn.execute(`DELETE FROM exams WHERE course_id = ?`, [courseId]);
      await conn.execute(`DELETE FROM courses WHERE id = ?`, [courseId]);
      await audit(conn, actor, 'school_course_delete', { type: 'course', id: courseId }, { code: course.code, name: course.name, teacher: course.teacher_id });
      await conn.commit();
    } catch (e) {
      await conn.rollback().catch(() => {});
      throw e;
    }
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}
