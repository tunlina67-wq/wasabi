// app/api/admin/test-accounts/route.ts   — NEW file   (ONLY the master-key admin account)
//   GET                → my test accounts (with their schools and roles) and the organizations they can be put into
//   POST { role, name, orgId?, schoolAdmin?, schoolTeacher?, studentNo?, verified?, pro? } → a new test account
//   DELETE { id }      → delete one of my test accounts (a teacher who still owns courses: delete those first)
// "Sign in as" one of them: POST /api/admin/view-as { userId }.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { createTestAccount, isMasterKey } from '@/utils/sandbox';
import { audit } from '@/utils/audit';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function master(req: NextRequest, conn: any) {
  const s = getUserFromRequest(req);
  if (!s) return { error: bad('Not logged in', 401) };
  if (s.actorId) return { error: bad('Go back to your admin account first', 400) };
  if (!(await isMasterKey(conn, s.id))) return { error: bad('Only the master-key account can do this', 403) };
  const [[a]]: any = await conn.execute(`SELECT id, name FROM users WHERE id = ?`, [s.id]);
  return { admin: a as { id: string; name: string } };
}

export async function GET(req: NextRequest) {
  const conn = await getConnection();
  try {
    const m = await master(req, conn);
    if ('error' in m) return m.error;
    const [accounts]: any = await conn.execute(
      `SELECT u.id, u.name, u.email, u.role, u.status, u.created_at,
              (SELECT COUNT(*) FROM courses c WHERE c.teacher_id = u.id) AS courses,
              (SELECT COUNT(*) FROM course_students cs WHERE cs.student_id = u.id) AS enrolled
         FROM users u WHERE u.sandbox_owner_id = ? ORDER BY u.role, u.created_at`, [m.admin.id]);
    const ids = accounts.map((a: any) => a.id);
    let memberships: any[] = [];
    if (ids.length) {
      const [rows]: any = await conn.execute(
        `SELECT m.user_id, o.id AS org_id, o.name, m.is_admin, m.is_teacher, m.is_student, m.student_no
           FROM org_members m JOIN organizations o ON o.id = m.org_id
          WHERE m.status = 'active' AND m.user_id IN (${ids.map(() => '?').join(',')})`, ids);
      memberships = rows;
    }
    const [orgs]: any = await conn.execute(
      `SELECT id, name, is_internal FROM organizations WHERE status = 'active' ORDER BY is_internal DESC, name`);
    return NextResponse.json({
      accounts: accounts.map((a: any) => ({
        ...a, courses: Number(a.courses), enrolled: Number(a.enrolled),
        schools: memberships.filter((x) => x.user_id === a.id).map((x) => ({
          id: x.org_id, name: x.name, studentNo: x.student_no,
          roles: [x.is_admin && 'school admin', x.is_teacher && 'teacher', x.is_student && 'student'].filter(Boolean),
        })),
      })),
      orgs: orgs.map((o: any) => ({ id: o.id, name: o.name, internal: !!Number(o.is_internal) })),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest) {
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const role = body.role === 'teacher' ? 'teacher' : body.role === 'student' ? 'student' : null;
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
  if (!role) return bad('Choose student or teacher');
  if (name.length < 2) return bad('Give the test account a name, e.g. "Student Aye"');
  const orgId = body.orgId ? String(body.orgId) : null;
  if (role === 'teacher' && orgId && !body.schoolAdmin && !body.schoolTeacher) return bad('Choose school admin and/or teacher for the school');

  const conn = await getConnection();
  try {
    const m = await master(req, conn);
    if ('error' in m) return m.error;
    if (orgId) {
      const [o]: any = await conn.execute(`SELECT id FROM organizations WHERE id = ? AND status = 'active'`, [orgId]);
      if (!o[0]) return bad('That organization is not active');
    }
    await conn.beginTransaction();
    try {
      const made = await createTestAccount(conn, m.admin, {
        role, name, orgId, schoolAdmin: !!body.schoolAdmin, schoolTeacher: !!body.schoolTeacher,
        studentNo: typeof body.studentNo === 'string' ? body.studentNo.trim().slice(0, 30) : null,
        verified: body.verified !== false, pro: !!body.pro,
      });
      await audit(conn, { id: m.admin.id, role: 'admin' }, 'test_account_created', { type: 'user', id: made.id }, { role, name, orgId });
      await conn.commit();
      return NextResponse.json({ ok: true, ...made }, { status: 201 });
    } catch (e) {
      await conn.rollback().catch(() => {});
      throw e;
    }
  } finally {
    await conn.end();
  }
}

export async function DELETE(req: NextRequest) {
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const conn = await getConnection();
  try {
    const m = await master(req, conn);
    if ('error' in m) return m.error;
    const [[u]]: any = await conn.execute(`SELECT id, role, name FROM users WHERE id = ? AND sandbox_owner_id = ?`, [String(body.id ?? ''), m.admin.id]);
    if (!u) return bad('Test account not found', 404);
    const [[c]]: any = await conn.execute(`SELECT COUNT(*) AS n FROM courses WHERE teacher_id = ?`, [u.id]);
    if (Number(c.n)) return bad(`This test teacher still owns ${c.n} course(s). Delete or move them first (open the course → Settings).`, 409);
    await conn.beginTransaction();
    try {
      await conn.execute(`DELETE FROM exams WHERE teacher_id = ? AND course_id IS NULL`, [u.id]); // their practice exam
      await conn.execute(`DELETE FROM course_students WHERE student_id = ?`, [u.id]);
      await conn.execute(`DELETE FROM users WHERE id = ?`, [u.id]); // answers, memberships, notes … go with it
      await audit(conn, { id: m.admin.id, role: 'admin' }, 'test_account_deleted', { type: 'user', id: u.id }, { role: u.role, name: u.name });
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
