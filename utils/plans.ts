// utils/plans.ts
// Who may teach. There are no plans, packages, subscriptions or schools in WASABI: a teacher sends a request with their
// teaching certificate or credential, a platform admin checks it and approves the account, and from then on
// the teacher can use everything (every exam type, every check, no limits). Until then the teacher only sees the
// verification page (components/AuthGate.tsx). Platform admins can do everything.
// (The names below stay as they were so the routes that call them did not have to change.)
import type { ExamMode, Rules } from '@/utils/examRules';

export type Plan = { code: string; name: string; modes: ExamMode[]; advanced_rules: boolean; max_courses: null; max_exams: null };
const EVERYTHING: Plan = { code: 'verified', name: 'Verified teacher', modes: ['light', 'open_book', 'full'], advanced_rules: true, max_courses: null, max_exams: null };

// demo flag kept for the few pages that still mention it (no effect on who may teach any more)
export const PROTOTYPE = process.env.PROTOTYPE_MODE === '1';

export type Verification = {
  status: 'pending' | 'approved' | 'rejected'; cert_name: string | null; cv_name: string | null; note: string | null;
  submitted_at: string | Date; decided_at: string | Date | null; reason: string | null;
} | null;

// the teacher's verification request (null = never sent)
export async function verificationOf(conn: any, userId: string): Promise<Verification> {
  const [rows]: any = await conn.execute(
    `SELECT status, cert_name, cv_name, note, submitted_at, decided_at, reason FROM teacher_verifications WHERE user_id = ?`, [userId]);
  return rows[0] ?? null;
}
export async function isApprovedTeacher(conn: any, userId: string): Promise<boolean> {
  return (await verificationOf(conn, userId))?.status === 'approved';
}

type Allowed = { ok: true; plan: Plan; scope: 'personal'; orgId: null };
type Refused = { ok: false; error: string; status: number };

// May this user create / change courses and exams? (an approved teacher, or a platform admin)
export async function teachingAccess(conn: any, user: { id: string; role: string }, _orgId?: string | null): Promise<Allowed | Refused> {
  void _orgId;
  if (user.role === 'admin') return { ok: true, plan: EVERYTHING, scope: 'personal', orgId: null };
  if (user.role !== 'teacher') return { ok: false, error: 'Teachers only', status: 403 };
  const v = await verificationOf(conn, user.id);
  if (v?.status !== 'approved') {
    return { ok: false, status: 403, error: v?.status === 'pending'
      ? 'Your teacher account is waiting for approval by an admin.'
      : 'Send your teacher verification (with your teaching certificate) first. An admin approves your account.' };
  }
  return { ok: true, plan: EVERYTHING, scope: 'personal', orgId: null };
}

// no plans: every exam type and every check is allowed (null = allowed)
export function checkModeAndRules(_plan: Plan, _mode: ExamMode, _rules?: Rules): string | null {
  void _plan; void _mode; void _rules;
  return null;
}
// no limits on how many courses or exams
export async function checkPersonalLimit(_conn: unknown, _userId: string, _plan: Plan, _what: 'course' | 'exam'): Promise<string | null> {
  void _conn; void _userId; void _plan; void _what;
  return null;
}
