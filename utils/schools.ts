// utils/schools.ts   — NEW file
// School (organization) helpers shared by the school, sign-up, verify-email and admin routes.
import crypto from 'crypto';
import { activeSubscription } from '@/utils/plans';

// 8 characters without look-alikes (0/O, 1/I/L)
export function newJoinCode(): string {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.randomBytes(8), (b) => abc[b % abc.length]).join('');
}

export function normalizeDomain(v: unknown): string | null {
  const d = typeof v === 'string' ? v.trim().toLowerCase().replace(/^@/, '') : '';
  if (!d) return null;
  return /^(?=.{3,255}$)([a-z0-9-]+\.)+[a-z]{2,}$/.test(d) ? d : 'invalid';
}

// A school can have SEVERAL email domains (e.g. a new one and the old one, students' and staff's), stored as
// "a.edu, b.edu". Public mail providers are refused: anyone could sign up there and walk into the school.
// (Students who use a personal Gmail etc. are let in by the school's uploaded list instead.)
const PUBLIC_MAIL = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'ymail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
  'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'gmx.net', 'mail.com', 'yandex.com', 'yandex.ru',
  'zoho.com', 'qq.com', '163.com', '126.com', 'naver.com', 'daum.net', 'hanmail.net', 'mail.ru', 'web.de', 'tutanota.com', 'fastmail.com']);
export const MAX_DOMAINS = 10;
export function normalizeDomains(v: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  const parts = (Array.isArray(v) ? v.map(String) : String(v ?? '').split(/[\s,;]+/)).map((x) => x.trim()).filter(Boolean);
  const out: string[] = [];
  for (const p of parts) {
    const d = normalizeDomain(p);
    if (!d) continue;
    if (d === 'invalid') return { ok: false, error: `"${p}" is not a domain. Write it like school.edu` };
    if (PUBLIC_MAIL.has(d)) return { ok: false, error: `${d} is a public mail service: anyone can get an address there. Add only your school's own domain(s); put students with personal emails on the school's list instead.` };
    if (!out.includes(d)) out.push(d);
  }
  if (out.length > MAX_DOMAINS) return { ok: false, error: `At most ${MAX_DOMAINS} domains` };
  const value = out.join(', ');
  if (value.length > 255) return { ok: false, error: 'Too many / too long domains' };
  return { ok: true, value: value || null };
}
export const domainsOf = (stored: string | null | undefined) => String(stored ?? '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
// is this email on one of the school's domains? (exactly that domain, not a look-alike such as evil-school.edu)
export const emailOnDomains = (email: string, stored: string | null | undefined) =>
  domainsOf(stored).some((d) => email.toLowerCase().endsWith(`@${d}`));

// What a user may do in a school. null = not an active member.
export async function membershipOf(conn: any, orgId: string, userId: string) {
  const [rows]: any = await conn.execute(
    `SELECT m.*, o.status AS org_status FROM org_members m JOIN organizations o ON o.id = m.org_id
      WHERE m.org_id = ? AND m.user_id = ?`, [orgId, userId]);
  const m = rows[0];
  if (!m) return null;
  return {
    status: m.status as string, orgStatus: m.org_status as string,
    isAdmin: !!Number(m.is_admin), isTeacher: !!Number(m.is_teacher), isStudent: !!Number(m.is_student),
  };
}

// Student seats: how many are used and how many the school's plan gives (null = no plan / no limit).
export async function seatsOf(conn: any, orgId: string) {
  const [[{ n }]]: any = await conn.execute(
    `SELECT COUNT(*) AS n FROM org_members WHERE org_id = ? AND is_student = 1 AND status = 'active'`, [orgId]);
  const sub = await activeSubscription(conn, 'org', orgId);
  return { used: Number(n), max: sub ? sub.plan.max_students : 0, plan: sub };
}

export async function hasSeat(conn: any, orgId: string): Promise<boolean> {
  const s = await seatsOf(conn, orgId);
  return s.max === null || s.used < s.max;
}

// Adds (or re-activates) a membership. Roles are merged with any existing ones.
import { claimCourseEnrolments } from '@/utils/schoolEnrol';

export async function addMember(conn: any, orgId: string, userId: string, m: {
  isAdmin?: boolean; isTeacher?: boolean; isStudent?: boolean; status: 'active' | 'pending' | 'invited';
  studentNo?: string | null; via: 'founder' | 'roster' | 'domain' | 'request' | 'added'; decidedBy?: string | null;
}) {
  await conn.execute(
    `INSERT INTO org_members (org_id, user_id, is_admin, is_teacher, is_student, status, student_no, joined_via, decided_by, decided_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, IF(? = 'active', NOW(), NULL))
     ON DUPLICATE KEY UPDATE
       is_admin = GREATEST(is_admin, VALUES(is_admin)), is_teacher = GREATEST(is_teacher, VALUES(is_teacher)),
       is_student = GREATEST(is_student, VALUES(is_student)), status = VALUES(status),
       student_no = COALESCE(VALUES(student_no), student_no), joined_via = VALUES(joined_via),
       decided_by = VALUES(decided_by), decided_at = VALUES(decided_at)`,
    [orgId, userId, m.isAdmin ? 1 : 0, m.isTeacher ? 1 : 0, m.isStudent ? 1 : 0, m.status, m.studentNo ?? null, m.via,
     m.decidedBy ?? null, m.status]);
}

// After someone proves their email: join every active school whose roster lists that email.
export async function claimRoster(conn: any, user: { id: string; email: string; role: string }) {
  const [rows]: any = await conn.execute(
    `SELECT r.id, r.org_id, r.member_role, r.student_no FROM org_roster r JOIN organizations o ON o.id = r.org_id
      WHERE r.email = ? AND r.claimed_by IS NULL AND o.status = 'active'`, [user.email.toLowerCase()]);
  let joined = 0;
  for (const r of rows) {
    const asStudent = r.member_role === 'student';
    if (asStudent !== (user.role === 'student')) continue; // a student row only fits a student account, and so on
    if (asStudent && !(await hasSeat(conn, r.org_id))) continue;
    await addMember(conn, r.org_id, user.id, {
      isStudent: asStudent,
      isTeacher: r.member_role === 'teacher' || r.member_role === 'admin_teacher',
      isAdmin: r.member_role === 'admin' || r.member_role === 'admin_teacher',
      status: 'active', studentNo: asStudent ? r.student_no : null, via: 'roster',
    });
    await conn.execute(`UPDATE org_roster SET claimed_by = ?, claimed_at = NOW() WHERE id = ?`, [user.id, r.id]);
    joined++;
  }
  // into the school's courses a school admin listed them for
  if (joined && user.role === 'student') await claimCourseEnrolments(conn, user.id);
  return joined;
}

// A school admin of THIS school (or a platform admin). write = changes need the school's plan to be running
// (in the grace period or without a plan, everything can be seen but nothing changed).
export async function schoolAdminCheck(conn: any, user: { id: string; role: string }, orgId: string, write = false): Promise<string | null> {
  if (user.role !== 'admin') {
    const m = await membershipOf(conn, orgId, user.id);
    if (!(m?.status === 'active' && m.isAdmin)) return 'School admins only';
  }
  if (write) {
    const { planState } = await import('@/utils/plans');
    const st = await planState(conn, 'org', orgId);
    if (st.state !== 'active') return "The school's plan is not running: renew it to make changes";
  }
  return null;
}
