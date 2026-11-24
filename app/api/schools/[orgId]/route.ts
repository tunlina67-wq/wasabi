// app/api/schools/[orgId]/route.ts   — NEW file
//   GET    → school admins (and platform admins): the school, its plan, seats, members, join requests and the uploaded list.
//            Other members: the school name, plan and their own roles.
//   PATCH  (school admins only)
//     { action: 'approve' | 'reject', userId }
//     { action: 'remove', userId, successorId? }   a teacher who owns school courses needs a successor: their courses and
//                                                   exams move to that teacher. A staff account that only existed for this
//                                                   school is closed (disabled); one with its own teacher life keeps that part.
//     { action: 'roles', userId, isAdmin, isTeacher, isStudent }      staff accounts: admin and/or teacher; student accounts: student
//     { action: 'settings', emailDomain }                             '' clears it
//     { action: 'new_code' }                                          a new join code (the old one stops working)
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { membershipOf, seatsOf, hasSeat, newJoinCode, normalizeDomains } from '@/utils/schools';
import { audit } from '@/utils/audit';
import { notify } from '@/utils/notify';
import { claimCourseEnrolments } from '@/utils/schoolEnrol';
import { planState, GRACE_DAYS } from '@/utils/plans';
import { closeIfSchoolOnly, isActiveSchoolTeacher, ownedSchoolCourses, removeStudentFromSchoolCourses, transferCourses } from '@/utils/schoolCourses';

type Ctx = { params: Promise<{ orgId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function access(conn: any, orgId: string, user: { id: string; role: string }) {
  const m = await membershipOf(conn, orgId, user.id);
  const platformAdmin = user.role === 'admin';
  const isAdmin = platformAdmin || (m?.status === 'active' && m.isAdmin);
  return { m, isAdmin, isMember: platformAdmin || m?.status === 'active' };
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const { orgId } = await params;
  const conn = await getConnection();
  try {
    const [orgs]: any = await conn.execute(
      `SELECT id, name, email_domain, join_code, status, reason, created_at FROM organizations WHERE id = ?`, [orgId]);
    const org = orgs[0];
    if (!org) return bad('School not found', 404);
    const a = await access(conn, orgId, user);
    // the founder (an admin member) can see a school that is still waiting for approval
    if (!a.isMember && !(a.m?.isAdmin && a.m.status === 'active')) return bad('You are not a member of this school', 403);

    const seats = await seatsOf(conn, orgId);
    const plan = seats.plan ? { ...seats.plan.plan, starts_at: seats.plan.starts_at, ends_at: seats.plan.ends_at } : null;
    const me = { isAdmin: a.isAdmin, isTeacher: !!a.m?.isTeacher, isStudent: !!a.m?.isStudent };
    const state = await planState(conn, 'org', orgId);
    const lifecycle = { ...state, graceDays: GRACE_DAYS };

    if (!a.isAdmin) {
      return NextResponse.json({ school: { id: org.id, name: org.name, status: org.status }, plan, me, lifecycle });
    }

    const [members]: any = await conn.execute(
      `SELECT u.id, u.name, u.email, u.role AS account_role, m.is_admin, m.is_teacher, m.is_student, m.status, m.student_no, m.given_name,
              m.joined_via, m.created_at,
              (SELECT COUNT(*) FROM courses c WHERE c.org_id = m.org_id AND c.teacher_id = u.id) AS owned_courses
         FROM org_members m JOIN users u ON u.id = m.user_id
        WHERE m.org_id = ? AND m.status IN ('active', 'pending', 'invited')
        ORDER BY m.status = 'pending' DESC, m.is_admin DESC, m.is_teacher DESC, u.name LIMIT 1000`, [orgId]);
    const [roster]: any = await conn.execute(
      `SELECT r.id, r.email, r.name, r.student_no, r.member_role, r.created_at, r.claimed_at
         FROM org_roster r WHERE r.org_id = ? ORDER BY r.claimed_at IS NULL DESC, r.created_at DESC LIMIT 500`, [orgId]);
    const [requests]: any = await conn.execute(
      `SELECT s.id, s.plan_code, p.name AS plan_name, s.status, s.requested_at, s.request_type, s.starts_at, s.ends_at
         FROM subscriptions s JOIN plans p ON p.code = s.plan_code
        WHERE s.owner_type = 'org' AND s.owner_id = ? ORDER BY s.requested_at DESC LIMIT 5`, [orgId]);

    return NextResponse.json({
      school: org, plan, seats: { used: seats.used, max: seats.max }, me, planRequests: requests, lifecycle,
      members: members.map((r: any) => ({
        id: r.id, name: r.name, givenName: r.given_name ?? null, email: r.email, accountRole: r.account_role, status: r.status, studentNo: r.student_no,
        joinedVia: r.joined_via, createdAt: r.created_at, ownedCourses: Number(r.owned_courses),
        isAdmin: !!Number(r.is_admin), isTeacher: !!Number(r.is_teacher), isStudent: !!Number(r.is_student),
      })),
      roster,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const { orgId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }

  const conn = await getConnection();
  try {
    const [orgs]: any = await conn.execute(`SELECT id, name, status FROM organizations WHERE id = ?`, [orgId]);
    if (!orgs[0]) return bad('School not found', 404);
    const a = await access(conn, orgId, user);
    if (!a.isAdmin) return bad('School admins only', 403);
    let accountClosed = false;
    let moved = 0;
    let leftCourses = 0;
    if (orgs[0].status !== 'active' && user.role !== 'admin') return bad('The school is not active yet', 409);
    const actor = { id: user.id, role: user.role === 'admin' ? 'admin' : 'school_admin' };
    const target = { type: 'org_member', id: `${orgId}:${body.userId ?? ''}` };

    if (body.action === 'settings') {
      const nd = normalizeDomains(body.emailDomains ?? body.emailDomain);
      if (!nd.ok) return bad(nd.error);
      const d = nd.value;
      await conn.execute(`UPDATE organizations SET email_domain = ? WHERE id = ?`, [d, orgId]);
      await audit(conn, actor, 'school_settings', { type: 'org', id: orgId }, { emailDomain: d });
      return NextResponse.json({ ok: true });
    }
    if (body.action === 'new_code') {
      const code = newJoinCode();
      await conn.execute(`UPDATE organizations SET join_code = ? WHERE id = ?`, [code, orgId]);
      await audit(conn, actor, 'school_new_code', { type: 'org', id: orgId });
      return NextResponse.json({ ok: true, joinCode: code });
    }

    const userId = String(body.userId ?? '');
    const [rows]: any = await conn.execute(
      `SELECT m.*, u.role AS account_role, u.email FROM org_members m JOIN users u ON u.id = m.user_id
        WHERE m.org_id = ? AND m.user_id = ?`, [orgId, userId]);
    const m = rows[0];
    if (!m) return bad('Member not found', 404);

    const otherActiveAdmins = async () => {
      const [[{ n }]]: any = await conn.execute(
        `SELECT COUNT(*) AS n FROM org_members WHERE org_id = ? AND is_admin = 1 AND status = 'active' AND user_id <> ?`, [orgId, userId]);
      return Number(n);
    };

    switch (body.action) {
      case 'approve': {
        if (m.status !== 'pending') return bad('Only a waiting request can be approved', 409);
        if (Number(m.is_student) && !(await hasSeat(conn, orgId))) return bad('All student seats of the plan are used', 409);
        await conn.execute(`UPDATE org_members SET status = 'active', decided_by = ?, decided_at = NOW() WHERE org_id = ? AND user_id = ?`,
          [user.id, orgId, userId]);
        if (Number(m.is_student)) await claimCourseEnrolments(conn, userId); // courses a school admin listed them for
        break;
      }
      case 'reject': {
        if (m.status !== 'pending') return bad('Only a waiting request can be rejected', 409);
        await conn.execute(`UPDATE org_members SET status = 'rejected', decided_by = ?, decided_at = NOW() WHERE org_id = ? AND user_id = ?`,
          [user.id, orgId, userId]);
        break;
      }
      case 'remove': {
        if (userId === user.id) return bad('You cannot remove yourself', 400);
        if (m.status === 'invited') { // not joined yet: just withdraw the invitation
          await conn.execute(`UPDATE org_members SET status = 'removed', is_admin = 0, is_teacher = 0, decided_by = ?, decided_at = NOW() WHERE org_id = ? AND user_id = ?`,
            [user.id, orgId, userId]);
          break;
        }
        if (Number(m.is_admin) && (await otherActiveAdmins()) < 1) return bad('This is the last school admin', 409);
        const owned = await ownedSchoolCourses(conn, orgId, userId);
        const successor = body.successorId ? String(body.successorId) : '';
        if (owned.length && !successor) {
          return NextResponse.json({ error: `${m.email} teaches ${owned.length} school course(s). Choose who takes them over.`, needsSuccessor: owned.length }, { status: 409 });
        }
        if (owned.length && (successor === userId || !(await isActiveSchoolTeacher(conn, orgId, successor)))) {
          return bad('Choose another active teacher of this school to take over the courses');
        }
        await conn.beginTransaction();
        try {
          moved = await transferCourses(conn, orgId, owned.map((c) => c.id), successor);
          await conn.execute(
            `UPDATE org_members SET status = 'removed', is_admin = 0, is_teacher = 0, decided_by = ?, decided_at = NOW() WHERE org_id = ? AND user_id = ?`,
            [user.id, orgId, userId]);
          // a student leaves every course of this school too (their results are kept)
          if (Number(m.is_student)) leftCourses = await removeStudentFromSchoolCourses(conn, orgId, userId);
          accountClosed = await closeIfSchoolOnly(conn, userId, orgs[0].name, user.id);
          await conn.commit();
        } catch (e: any) {
          await conn.rollback().catch(() => {});
          const mm = /^(\d{3}):(.*)$/.exec(String(e?.message ?? ''));
          if (mm) return bad(mm[2], Number(mm[1]));
          throw e;
        }
        break;
      }
      case 'roles': {
        const isAdmin = !!body.isAdmin, isTeacher = !!body.isTeacher, isStudent = !!body.isStudent;
        const staff = m.account_role === 'teacher' || m.account_role === 'admin';
        if (staff && isStudent) return bad('A staff account cannot be a student. Students use their own student account.');
        if (!staff && (isAdmin || isTeacher)) return bad('A student account cannot be a school admin or teacher.');
        if (!isAdmin && !isTeacher && !isStudent) return bad('Choose at least one role, or remove the member');
        if (Number(m.is_admin) && !isAdmin) {
          if (userId === user.id) return bad('You cannot remove your own admin role', 400);
          if ((await otherActiveAdmins()) < 1) return bad('This is the last school admin', 409);
        }
        if (Number(m.is_teacher) && !isTeacher) {
          const owned = await ownedSchoolCourses(conn, orgId, userId);
          if (owned.length) return bad(`They still teach ${owned.length} school course(s). Give those courses to another teacher first (Courses section).`, 409);
        }
        await conn.execute(`UPDATE org_members SET is_admin = ?, is_teacher = ?, is_student = ? WHERE org_id = ? AND user_id = ?`,
          [isAdmin ? 1 : 0, isTeacher ? 1 : 0, isStudent ? 1 : 0, orgId, userId]);
        break;
      }
      default:
        return bad('Unknown action');
    }
    // tell the person (dashboard + email)
    const schoolName = orgs[0].name;
    if (body.action === 'approve') await notify(conn, userId, { type: 'school_accepted', title: `You joined ${schoolName}`, body: `${schoolName} accepted your request. Its courses can now take you in.`, link: '/student/dashboard' });
    if (body.action === 'reject') await notify(conn, userId, { type: 'school_rejected', title: `${schoolName} did not accept your request`, body: 'Check your name and student ID with your school, then ask again.', link: '/student/dashboard' });
    if (body.action === 'remove') await notify(conn, userId, { type: 'school_removed', title: `You were removed from ${schoolName}`,
      body: leftCourses ? `You also left ${leftCourses} of its course(s). Results of exams you took are kept.` : 'Results of exams you took are kept.', link: '/student/dashboard' });
    await audit(conn, actor, `school_member_${body.action}`, target, {
      email: m.email,
      roles: body.action === 'roles' ? { admin: !!body.isAdmin, teacher: !!body.isTeacher, student: !!body.isStudent } : undefined,
      coursesMoved: moved || undefined, successor: moved ? body.successorId : undefined, accountClosed: accountClosed || undefined,
      leftCourses: leftCourses || undefined,
    });
    return NextResponse.json({ ok: true, coursesMoved: moved, accountClosed, leftCourses });
  } finally {
    await conn.end();
  }
}
