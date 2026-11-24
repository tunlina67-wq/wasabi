// app/api/schools/route.ts   — NEW file
//   GET                                   → the schools I belong to or asked to join
//   GET ?q=code or name                   → find active schools by the school's code (exact) or by name, to apply
//   POST { code | orgId, studentNo? }     → join a school with its join code, or ask to join one found by name
//        approved at once when my email is on the school's uploaded list, or (students) my email is on the school's domain;
//        otherwise the request waits for a school admin.
import { NextRequest, NextResponse } from 'next/server';
import { claimCourseEnrolments } from '@/utils/schoolEnrol';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { addMember, emailOnDomains, hasSeat } from '@/utils/schools';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim();
  const conn = await getConnection();
  try {
    if (q) {
      if (q.length < 2) return NextResponse.json({ results: [] });
      // a typed % or _ is searched literally
      const like = `%${q.toLowerCase().replace(/[!%_]/g, (c) => '!' + c)}%`; // '!' is the LIKE escape character
      // the school's code finds exactly that school; otherwise the name is searched
      const code = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const [found]: any = await conn.execute(
        `SELECT id, name, join_code = ? AS by_code FROM organizations
          WHERE status = 'active' AND (join_code = ? OR LOWER(name) LIKE ? ESCAPE '!') ORDER BY by_code DESC, name LIMIT 20`, [code, code, like]);
      const [mine]: any = await conn.execute(`SELECT org_id, status FROM org_members WHERE user_id = ? AND status IN ('active', 'pending')`, [user.id]);
      return NextResponse.json({ results: found.map((o: any) => ({
        id: o.id, name: o.name, byCode: !!Number(o.by_code), myStatus: mine.find((m: any) => m.org_id === o.id)?.status ?? null,
      })) });
    }
    const [rows]: any = await conn.execute(
      `SELECT o.id, o.name, o.status AS org_status, m.status, m.is_admin, m.is_teacher, m.is_student, m.student_no
         FROM org_members m JOIN organizations o ON o.id = m.org_id
        WHERE m.user_id = ? AND m.status <> 'removed' ORDER BY o.name`, [user.id]);
    return NextResponse.json({ schools: rows.map((r: any) => ({
      id: r.id, name: r.name, orgStatus: r.org_status, status: r.status, studentNo: r.student_no,
      isAdmin: !!Number(r.is_admin), isTeacher: !!Number(r.is_teacher), isStudent: !!Number(r.is_student),
    })) });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student' && user.role !== 'teacher') return bad('Only students and teachers can join a school', 403);

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const code = String(body.code ?? '').trim().toUpperCase();
  const orgIdAsked = body.orgId ? String(body.orgId) : '';
  const studentNo = String(body.studentNo ?? '').trim().slice(0, 30) || null;
  const givenName = String(body.name ?? '').trim().slice(0, 255) || null; // the name the school knows (students)
  if (!orgIdAsked && !/^[A-Z0-9]{6,12}$/.test(code)) return bad('Enter the school join code, or find the school by name');
  const asStudent = user.role === 'student';
  if (asStudent && !studentNo) return bad('Enter your student ID');
  if (asStudent && !givenName) return bad('Enter your name as your school knows it');

  const conn = await getConnection();
  try {
    // found by name: same checks (list / domain) decide; without them a school admin approves
    const [orgs]: any = orgIdAsked
      ? await conn.execute(`SELECT id, name, email_domain, status FROM organizations WHERE id = ?`, [orgIdAsked])
      : await conn.execute(`SELECT id, name, email_domain, status FROM organizations WHERE join_code = ?`, [code]);
    const org = orgs[0];
    if (!org || org.status !== 'active') return bad(orgIdAsked ? 'School not found' : 'No active school has that code', 404);

    const [mine]: any = await conn.execute(
      `SELECT status FROM org_members WHERE org_id = ? AND user_id = ?`, [org.id, user.id]);
    if (mine[0]?.status === 'active') return bad('You are already in this school', 409);
    if (mine[0]?.status === 'pending') return bad('Your request is already waiting for a school admin', 409);

    const [[me]]: any = await conn.execute(`SELECT email, email_verified_at FROM users WHERE id = ?`, [user.id]);
    const email = String(me.email).toLowerCase();
    const [roster]: any = await conn.execute(
      `SELECT id, member_role, student_no FROM org_roster WHERE org_id = ? AND email = ?`, [org.id, email]);
    const onList = roster[0] && (roster[0].member_role === 'student') === asStudent ? roster[0] : null;
    const listAdmin = !!onList && (onList.member_role === 'admin' || onList.member_role === 'admin_teacher');
    const listTeacher = !onList || onList.member_role === 'teacher' || onList.member_role === 'admin_teacher';
    const domainOk = asStudent && !!me.email_verified_at && emailOnDomains(email, org.email_domain);

    let status: 'active' | 'pending' = onList || domainOk ? 'active' : 'pending';
    if (status === 'active' && asStudent && !(await hasSeat(conn, org.id))) status = 'pending'; // full: an admin decides

    await addMember(conn, org.id, user.id, {
      isStudent: asStudent, isTeacher: !asStudent && listTeacher, isAdmin: !asStudent && listAdmin, status,
      studentNo: studentNo ?? onList?.student_no ?? null,
      via: onList ? 'roster' : domainOk ? 'domain' : 'request',
    });
    if (givenName) await conn.execute(`UPDATE org_members SET given_name = ? WHERE org_id = ? AND user_id = ?`, [givenName, org.id, user.id]);
    if (status === 'active' && asStudent) await claimCourseEnrolments(conn, user.id); // courses a school admin listed them for
    if (onList && status === 'active') {
      await conn.execute(`UPDATE org_roster SET claimed_by = ?, claimed_at = NOW() WHERE id = ?`, [user.id, onList.id]);
    }

    return NextResponse.json({
      ok: true, status, school: org.name,
      message: status === 'active' ? `You joined ${org.name}.` : `Your request to join ${org.name} was sent to the school admins.`,
    });
  } finally {
    await conn.end();
  }
}
