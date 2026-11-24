// utils/plans.ts   — NEW file
// Who may teach, and what their plan allows.
//
//   Personal course / exam  → the teacher must be VERIFIED (card + optional certificate, approved by a platform admin)
//                             and their own plan applies: Free (Light test only, 1 course, 3 exams) or an active Pro package.
//   School course / exam    → the teacher must be an active teacher member of an active school with an active plan;
//                             the school's plan applies (no personal verification needed: the school vouches for them).
//   Platform admin          → everything, no limits.
import { DEFAULT_RULES, type ExamMode, type Rules } from '@/utils/examRules';

export type Plan = {
  code: string; name: string; audience: 'teacher' | 'school';
  duration_months: number | null; max_courses: number | null; max_exams: number | null; max_students: number | null;
  modes: ExamMode[]; advanced_rules: boolean; price_label: string;
};

// switches that use the camera, microphone or screen capture: paid plans only
export const ADVANCED_RULES: (keyof Rules)[] = [
  'requireCamera', 'faceDetection', 'phoneDetection', 'cameraSnapshots', 'voiceDetection', 'screenSnapshots', 'identityPhotos',
];

const UNLIMITED: Plan = {
  code: 'admin', name: 'Platform admin', audience: 'teacher', duration_months: null,
  max_courses: null, max_exams: null, max_students: null,
  modes: ['light', 'open_book', 'notes', 'full'], advanced_rules: true, price_label: '',
};

// PROTOTYPE_MODE=1 (demo build): no card verification and no plan limits for teachers, so every exam mode
// (camera, face, phone, voice checks) works straight after sign-up. Schools and payments are hidden (next.config.ts).
export const PROTOTYPE = process.env.PROTOTYPE_MODE === '1';
const PROTOTYPE_PLAN: Plan = { ...UNLIMITED, code: 'prototype', name: 'Prototype (everything on)' };

export function toPlan(r: any): Plan {
  let modes = r.modes;
  if (typeof modes === 'string') { try { modes = JSON.parse(modes); } catch { modes = []; } }
  const n = (v: any) => (v === null || v === undefined ? null : Number(v));
  return {
    code: r.code ?? r.plan_code, name: r.name, audience: r.audience,
    duration_months: n(r.duration_months), max_courses: n(r.max_courses), max_exams: n(r.max_exams), max_students: n(r.max_students),
    modes: Array.isArray(modes) ? modes : [], advanced_rules: !!Number(r.advanced_rules), price_label: r.price_label ?? '',
  };
}

export async function listPlans(conn: any, audience?: 'teacher' | 'school'): Promise<Plan[]> {
  const [rows]: any = await conn.execute(
    `SELECT * FROM plans ${audience ? 'WHERE audience = ?' : ''} ORDER BY sort_order`, audience ? [audience] : []);
  return rows.map(toPlan);
}

export async function getPlan(conn: any, code: string): Promise<Plan | null> {
  const [rows]: any = await conn.execute(`SELECT * FROM plans WHERE code = ?`, [code]);
  return rows[0] ? toPlan(rows[0]) : null;
}

// The active subscription of a teacher or a school (the one that lasts longest), or null.
export async function activeSubscription(conn: any, ownerType: 'user' | 'org', ownerId: string) {
  const [rows]: any = await conn.execute(
    `SELECT s.id, s.starts_at, s.ends_at, p.*
       FROM subscriptions s JOIN plans p ON p.code = s.plan_code
      WHERE s.owner_type = ? AND s.owner_id = ? AND s.status = 'active'
        AND (s.starts_at IS NULL OR s.starts_at <= NOW())          -- a renewal waiting for the current plan to end does not count yet
        AND (s.ends_at IS NULL OR s.ends_at > NOW())
      ORDER BY s.ends_at IS NULL DESC, s.ends_at DESC LIMIT 1`, [ownerType, ownerId]);
  const r = rows[0];
  return r ? { id: Number(r.id), starts_at: r.starts_at, ends_at: r.ends_at, plan: toPlan(r) } : null;
}

// After a school's plan ends there are GRACE_DAYS in which exams that were already set up still run,
// but nothing new can be created or changed and nobody new can join. After that, school exams cannot be started.
// Nothing is ever deleted: renewing brings everything back.
export const GRACE_DAYS = 14;

export type PlanState =
  | { state: 'active'; plan: Plan; endsAt: Date | null; daysLeft: number | null; renewalStarts: Date | null }
  | { state: 'grace'; plan: Plan; endedAt: Date; graceEnds: Date; daysLeft: number }
  | { state: 'ended'; endedAt: Date | null }
  | { state: 'none' };

export async function planState(conn: any, ownerType: 'user' | 'org', ownerId: string): Promise<PlanState> {
  const now = Date.now();
  const day = 86_400_000;
  const current = await activeSubscription(conn, ownerType, ownerId);
  const [later]: any = await conn.execute(
    `SELECT MIN(starts_at) AS s FROM subscriptions WHERE owner_type = ? AND owner_id = ? AND status = 'active' AND starts_at > NOW()`,
    [ownerType, ownerId]);
  const renewalStarts = later[0]?.s ? new Date(later[0].s) : null;
  if (current) {
    const endsAt = current.ends_at ? new Date(current.ends_at) : null;
    return { state: 'active', plan: current.plan, endsAt, renewalStarts,
      daysLeft: endsAt ? Math.max(0, Math.ceil((endsAt.getTime() - now) / day)) : null };
  }
  const [rows]: any = await conn.execute(
    `SELECT s.ends_at, p.* FROM subscriptions s JOIN plans p ON p.code = s.plan_code
      WHERE s.owner_type = ? AND s.owner_id = ? AND s.status = 'active' AND s.ends_at <= NOW()
      ORDER BY s.ends_at DESC LIMIT 1`, [ownerType, ownerId]);
  if (!rows[0]) return { state: 'none' };
  const endedAt = new Date(rows[0].ends_at);
  const graceEnds = new Date(endedAt.getTime() + GRACE_DAYS * day);
  if (graceEnds.getTime() > now) {
    return { state: 'grace', plan: toPlan(rows[0]), endedAt, graceEnds, daysLeft: Math.ceil((graceEnds.getTime() - now) / day) };
  }
  return { state: 'ended', endedAt };
}

// Starts an approved plan. "after": it begins when the owner's current plan ends (a renewal never loses paid time).
// "now": it begins today and the current plan is closed (an upgrade / change agreed with the customer).
export async function activateSubscription(conn: any, subId: number, adminId: string, startMode: 'now' | 'after' = 'after') {
  const [[s]]: any = await conn.execute(
    `SELECT s.owner_type, s.owner_id, p.duration_months FROM subscriptions s JOIN plans p ON p.code = s.plan_code WHERE s.id = ?`, [subId]);
  let startSql = 'NOW()';
  const args: any[] = [];
  if (startMode === 'after') {
    const [[r]]: any = await conn.execute(
      `SELECT MAX(ends_at) AS e FROM subscriptions
        WHERE owner_type = ? AND owner_id = ? AND status = 'active' AND id <> ? AND ends_at > NOW()`, [s.owner_type, s.owner_id, subId]);
    if (r?.e) { startSql = '?'; args.push(r.e); }
  } else {
    await conn.execute(
      `UPDATE subscriptions SET status = 'cancelled', ends_at = NOW(), note = CONCAT(COALESCE(note, ''), ' · replaced by #', ?)
        WHERE owner_type = ? AND owner_id = ? AND status = 'active' AND id <> ? AND (ends_at IS NULL OR ends_at > NOW())`,
      [subId, s.owner_type, s.owner_id, subId]);
  }
  const months = s.duration_months ? Number(s.duration_months) : null;
  await conn.execute(
    `UPDATE subscriptions SET status = 'active', decided_by = ?, decided_at = NOW(), starts_at = ${startSql},
            ends_at = ${months ? `${startSql} + INTERVAL ${months} MONTH` : 'NULL'}
      WHERE id = ?`, [adminId, ...args, ...(months && args.length ? args : []), subId]);
}

export async function personalPlan(conn: any, userId: string) {
  if (PROTOTYPE) return { plan: PROTOTYPE_PLAN, ends_at: null };
  const sub = await activeSubscription(conn, 'user', userId);
  if (sub) return { plan: sub.plan, ends_at: sub.ends_at };
  return { plan: (await getPlan(conn, 'teacher_free'))!, ends_at: null };
}

export async function verificationOf(conn: any, userId: string) {
  if (PROTOTYPE) return { status: 'approved' };   // card check skipped in the prototype
  const [rows]: any = await conn.execute(
    `SELECT status, card_holder, card_brand, card_last4, card_exp, cert_name, cv_name, submitted_at, decided_at, reason, card_check
       FROM teacher_verifications WHERE user_id = ?`, [userId]);
  const v = rows[0] ?? null;
  // live card checks are on: an approval made in test mode no longer counts; the teacher verifies again
  if (v && process.env.CARD_CHECK === 'live' && v.card_check !== 'live' && v.status === 'approved') {
    return { ...v, status: 'rejected', reason: 'Card checks are now real. Your card was checked in test mode: please verify again' };
  }
  return v;
}

type Allowed = { ok: true; plan: Plan; scope: 'personal' | 'school'; orgId: string | null };
type Refused = { ok: false; error: string; status: number };

// May this user create / change a course or exam in this place (orgId null = personal)?
export async function teachingAccess(conn: any, user: { id: string; role: string }, orgId: string | null): Promise<Allowed | Refused> {
  if (user.role === 'admin') return { ok: true, plan: UNLIMITED, scope: orgId ? 'school' : 'personal', orgId };
  if (user.role !== 'teacher') return { ok: false, error: 'Teachers only', status: 403 };

  if (orgId) {
    const [rows]: any = await conn.execute(
      `SELECT m.is_teacher, m.is_admin, o.status AS org_status FROM org_members m JOIN organizations o ON o.id = m.org_id
        WHERE m.org_id = ? AND m.user_id = ? AND m.status = 'active'`, [orgId, user.id]);
    const m = rows[0];
    if (!m || !Number(m.is_teacher)) return { ok: false, error: 'You are not a teacher in this school', status: 403 };
    if (m.org_status !== 'active') return { ok: false, error: 'This school is not active', status: 403 };
    const sub = await activeSubscription(conn, 'org', orgId);
    if (!sub) {
      const st = await planState(conn, 'org', orgId);
      return { ok: false, status: 402, error: st.state === 'grace'
        ? `The school's plan has ended. Until ${st.graceEnds.toDateString()} exams that are already set up still run, but nothing can be created or changed. A school admin must renew the plan.`
        : "The school's plan has ended. A school admin must renew it. Your courses, exams and results are kept." };
    }
    return { ok: true, plan: sub.plan, scope: 'school', orgId };
  }

  const v = await verificationOf(conn, user.id);
  if (!v || v.status !== 'approved') {
    return { ok: false, status: 403,
      error: v?.status === 'pending'
        ? 'Your teacher verification is waiting for approval.'
        : 'Verify your teacher account first (Account & plan page).' };
  }
  return { ok: true, plan: (await personalPlan(conn, user.id)).plan, scope: 'personal', orgId: null };
}

// null = allowed, otherwise the reason
export function checkModeAndRules(plan: Plan, mode: ExamMode, rules?: Rules): string | null {
  if (!plan.modes.includes(mode)) return `"${mode.replace('_', ' ')}" exams need a Pro package. Your plan (${plan.name}) allows: ${plan.modes.join(', ')}.`;
  if (!plan.advanced_rules) {
    const r = rules ?? DEFAULT_RULES[mode];
    const used = ADVANCED_RULES.filter((k) => r[k] === true);
    if (used.length) return `Camera, microphone and snapshot checks need a Pro package (${used.join(', ')}).`;
  }
  return null;
}

// Personal-course / personal-exam limits of the plan. null = fine.
export async function checkPersonalLimit(conn: any, userId: string, plan: Plan, what: 'course' | 'exam'): Promise<string | null> {
  if (what === 'course' && plan.max_courses !== null) {
    const [[{ n }]]: any = await conn.execute(`SELECT COUNT(*) AS n FROM courses WHERE teacher_id = ? AND org_id IS NULL`, [userId]);
    if (Number(n) >= plan.max_courses) return `Your plan (${plan.name}) allows ${plan.max_courses} course(s). Request a Pro package for more.`;
  }
  if (what === 'exam' && plan.max_exams !== null) {
    const [[{ n }]]: any = await conn.execute(
      `SELECT COUNT(*) AS n FROM exams e LEFT JOIN courses c ON c.id = e.course_id
        WHERE e.teacher_id = ? AND e.is_practice = 0 AND (c.org_id IS NULL)`, [userId]);
    if (Number(n) >= plan.max_exams) return `Your plan (${plan.name}) allows ${plan.max_exams} exam(s). Request a Pro package for more.`;
  }
  return null;
}
