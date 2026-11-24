// utils/sandbox.ts   — NEW file
// "View as" for platform admins. Every admin gets their OWN test accounts inside the internal school "WASABI Company":
//   • test teacher  — verified, Pro plan, teacher AND school admin of WASABI Company (also has an individual part)
//   • test student  — student of WASABI Company
// They are made on first use and reused afterwards. They have no usable password and a non-deliverable email,
// so the only way in is "View as" from the owning admin's session.
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { addMember, newJoinCode } from '@/utils/schools';

export const COMPANY_NAME = 'WASABI Company';
export type View = 'teacher' | 'school_admin' | 'student';

async function ensureCompany(conn: any, adminId: string): Promise<string> {
  const [rows]: any = await conn.execute(`SELECT id FROM organizations WHERE is_internal = 1 ORDER BY created_at LIMIT 1`);
  if (rows[0]) return rows[0].id;
  const id = crypto.randomUUID();
  await conn.execute(
    `INSERT INTO organizations (id, name, email_domain, join_code, status, created_by, decided_by, decided_at, is_internal)
     VALUES (?, ?, NULL, ?, 'active', ?, ?, NOW(), 1)`, [id, COMPANY_NAME, newJoinCode(), adminId, adminId]);
  // the internal school never runs out: the largest school plan with no end date
  await conn.execute(
    `INSERT INTO subscriptions (owner_type, owner_id, plan_code, status, requested_by, decided_by, decided_at, starts_at, ends_at, note)
     VALUES ('org', ?, 'school_3y', 'active', ?, ?, NOW(), NOW(), NULL, 'internal: WASABI Company')`, [id, adminId, adminId]);
  return id;
}

async function ensureAccount(conn: any, admin: { id: string; name: string }, role: 'teacher' | 'student'): Promise<string> {
  // the two default "View as" accounts are found by their fixed email (extra master-key test accounts have other emails)
  const [rows]: any = await conn.execute(
    `SELECT id FROM users WHERE sandbox_owner_id = ? AND role = ? AND email = ? LIMIT 1`,
    [admin.id, role, `test-${role}.${admin.id.slice(0, 8)}@wasabi-sandbox.invalid`]);
  if (rows[0]) {
    await conn.execute(`UPDATE users SET status = 'active' WHERE id = ?`, [rows[0].id]);
    return rows[0].id;
  }
  const id = crypto.randomUUID();
  const unusable = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
  // .invalid is a reserved domain: no email can ever be delivered there
  const email = `test-${role}.${admin.id.slice(0, 8)}@wasabi-sandbox.invalid`;
  await conn.execute(
    `INSERT INTO users (id, name, email, password_hash, role, status, email_verified_at, two_step_exempt, sandbox_owner_id)
     VALUES (?, ?, ?, ?, ?, 'active', NOW(), 1, ?)`,
    [id, role === 'teacher' ? 'Demo Teacher' : 'Demo Student', email, unusable, role, admin.id]); // plain names: pages look real
  if (role === 'teacher') {
    await conn.execute(
      `INSERT INTO teacher_verifications (user_id, status, card_holder, card_brand, card_last4, card_exp, note, decided_at, decided_by)
       VALUES (?, 'approved', ?, 'none', '0000', '--/--', 'Platform admin test account', NOW(), ?)`, [id, admin.name, admin.id]);
    await conn.execute(
      `INSERT INTO subscriptions (owner_type, owner_id, plan_code, status, requested_by, decided_by, decided_at, starts_at, ends_at, note)
       VALUES ('user', ?, 'teacher_pro_12m', 'active', ?, ?, NOW(), NOW(), NULL, 'platform admin test account')`, [id, admin.id, admin.id]);
  }
  return id;
}

// Makes sure the company and this admin's test accounts exist; returns the account to switch into and where to go.
export async function prepareView(conn: any, admin: { id: string; name: string }, view: View) {
  const orgId = await ensureCompany(conn, admin.id);
  if (view === 'student') {
    const id = await ensureAccount(conn, admin, 'student');
    await addMember(conn, orgId, id, { isStudent: true, status: 'active', studentNo: 'TEST-001', via: 'added', decidedBy: admin.id });
    return { userId: id, role: 'student', go: '/student/dashboard', orgId };
  }
  const id = await ensureAccount(conn, admin, 'teacher');
  await addMember(conn, orgId, id, { isAdmin: true, isTeacher: true, status: 'active', via: 'added', decidedBy: admin.id });
  return {
    userId: id, role: 'teacher', orgId,
    go: view === 'school_admin' ? `/teacher/school/${orgId}` : `/teacher/dashboard?space=${orgId}`,
  };
}

// ------------------------------------------------------------------ master key (one owner account only)

// Is this the owner's admin account with the master key? Checked in the database every time (no page or API sets the flag).
export async function isMasterKey(conn: any, userId: string): Promise<boolean> {
  const [r]: any = await conn.execute(
    `SELECT 1 FROM users WHERE id = ? AND role = 'admin' AND status = 'active' AND master_key = 1`, [userId]);
  return r.length > 0;
}

export type NewTestAccount = {
  role: 'teacher' | 'student'; name: string;
  orgId?: string | null; schoolAdmin?: boolean; schoolTeacher?: boolean; studentNo?: string | null;
  verified?: boolean; pro?: boolean;
};

// An extra test account of the master-key admin: no password, a non-deliverable email, reachable only by "Sign in as".
export async function createTestAccount(conn: any, admin: { id: string; name: string }, a: NewTestAccount) {
  const id = crypto.randomUUID();
  const unusable = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
  const slug = a.name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '').slice(0, 30) || a.role;
  const email = `${slug}.${id.slice(0, 6)}@wasabi-sandbox.invalid`;
  await conn.execute(
    `INSERT INTO users (id, name, email, password_hash, role, status, email_verified_at, two_step_exempt, sandbox_owner_id)
     VALUES (?, ?, ?, ?, ?, 'active', NOW(), 1, ?)`, [id, a.name.slice(0, 255), email, unusable, a.role, admin.id]);
  if (a.role === 'teacher' && a.verified !== false) {
    await conn.execute(
      `INSERT INTO teacher_verifications (user_id, status, card_holder, card_brand, card_last4, card_exp, note, decided_at, decided_by)
       VALUES (?, 'approved', ?, 'none', '0000', '--/--', 'Master-key test account', NOW(), ?)`, [id, a.name, admin.id]);
    if (a.pro) {
      await conn.execute(
        `INSERT INTO subscriptions (owner_type, owner_id, plan_code, status, requested_by, decided_by, decided_at, starts_at, ends_at, note)
         VALUES ('user', ?, 'teacher_pro_12m', 'active', ?, ?, NOW(), NOW(), NULL, 'master-key test account')`, [id, admin.id, admin.id]);
    }
  }
  if (a.orgId) {
    if (a.role === 'student') {
      await addMember(conn, a.orgId, id, { isStudent: true, status: 'active', studentNo: a.studentNo || null, via: 'added', decidedBy: admin.id });
    } else if (a.schoolAdmin || a.schoolTeacher) {
      await addMember(conn, a.orgId, id, { isAdmin: !!a.schoolAdmin, isTeacher: !!a.schoolTeacher, status: 'active', via: 'added', decidedBy: admin.id });
    }
  }
  return { id, email };
}

// where a test account lands after "Sign in as"
export async function landingFor(conn: any, userId: string, role: string): Promise<string> {
  if (role === 'student') return '/student/dashboard';
  const [r]: any = await conn.execute(
    `SELECT org_id, is_admin, is_teacher FROM org_members WHERE user_id = ? AND status = 'active' ORDER BY is_admin DESC LIMIT 1`, [userId]);
  if (r[0]?.is_admin && !r[0]?.is_teacher) return `/teacher/school/${r[0].org_id}`;
  if (r[0]) return `/teacher/dashboard?space=${r[0].org_id}`;
  return '/teacher/dashboard';
}
