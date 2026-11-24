// app/api/schools/[orgId]/staff/route.ts   — NEW file
// POST { name, email, isAdmin, isTeacher } — a school admin adds ONE staff member to THIS school.
//   new email        → a staff account + a one-time "set your password" invitation email
//   existing staff   → joins this school with these roles (their own courses / plan / other schools are untouched)
//   student account  → refused
// The new person's powers exist only inside this school (org_members row for this org).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { isValidEmail, normalizeEmail } from '@/utils/email';
import { membershipOf } from '@/utils/schools';
import { addStaff } from '@/utils/staff';
import { appUrl } from '@/utils/invites';
import { sendMail, runInBackground } from '@/utils/mailer';
import { audit } from '@/utils/audit';

type Ctx = { params: Promise<{ orgId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const { orgId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }

  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 255) : '';
  const email = normalizeEmail(body.email);
  const isAdmin = !!body.isAdmin;
  const isTeacher = !!body.isTeacher;
  if (name.length < 2) return bad('Enter the name');
  if (!isValidEmail(email)) return bad('Enter a valid email');
  if (!isAdmin && !isTeacher) return bad('Choose school admin and/or teacher');

  const conn = await getConnection();
  try {
    const [orgs]: any = await conn.execute(`SELECT id, name, status FROM organizations WHERE id = ?`, [orgId]);
    const org = orgs[0];
    if (!org) return bad('School not found', 404);
    const m = await membershipOf(conn, orgId, user.id);
    const allowed = user.role === 'admin' || (m?.status === 'active' && m.isAdmin);
    if (!allowed) return bad('School admins only', 403);
    if (org.status !== 'active') return bad('The school is not active', 409);

    const [already]: any = await conn.execute(
      `SELECT m.status FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND LOWER(u.email) = ?`, [orgId, email]);
    if (already[0]?.status === 'active') return bad('This person is already a member. Change their roles in the list below.', 409);

    await conn.beginTransaction();
    let r;
    try {
      r = await addStaff(conn, { orgId, orgName: org.name, name, email, isAdmin, isTeacher, actorId: user.id, site: appUrl(req) });
      if (!r.ok) { await conn.rollback(); return bad(r.error, 409); }
      await audit(conn, { id: user.id, role: user.role === 'admin' ? 'admin' : 'school_admin' }, 'school_staff_added',
        { type: 'org_member', id: `${orgId}:${r.userId}` }, { email, admin: isAdmin, teacher: isTeacher, newAccount: r.isNew });
      await conn.commit();
    } catch (e) {
      await conn.rollback().catch(() => {});
      throw e;
    }
    runInBackground(() => sendMail(r.mail), 'staff invite email failed');
    return NextResponse.json({
      ok: true, isNew: r.isNew,
      message: r.isNew ? `Invitation sent to ${email}.` : r.invited ? `${email} already has an account: they were invited and join when they accept.` : `${email}'s roles were updated.`,
    }, { status: 201 });
  } finally {
    await conn.end();
  }
}
