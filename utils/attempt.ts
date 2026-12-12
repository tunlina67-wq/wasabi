import crypto from 'crypto';
import type { NextRequest } from 'next/server';
import { RULE_GROUPS, isMode, resolveRules, type Rules } from '@/utils/examRules';

export const READY_ROOM_MIN = 30; // ready room opens this long before the start
export const EXAM_CODE_MIN = 10;  // the shared exam code works this long after the start
export const LATE_CODE_MIN = 15;  // a personal late / reconnect code expires after this
export const MAX_CODE_FAILS = 5;  // wrong codes before the student must ask the teacher

const MIN = 60000;

type Timed = { start_time: Date | string | null; end_time: Date | string | null; duration_minutes: number; rules?: unknown };

// the exam's own code window (rules.codeMinutes), or the default
function codeMinutesOf(rules: unknown): number {
  let r: any = rules;
  if (typeof r === 'string') { try { r = JSON.parse(r); } catch { r = null; } }
  const n = Number(r?.codeMinutes);
  return Number.isInteger(n) && n >= 1 && n <= 60 ? n : EXAM_CODE_MIN;
}

// All the important moments of an exam. null = no start time set.
export function examTimes(e: Timed) {
  if (!e.start_time) return null;
  const start = new Date(e.start_time);
  const byDuration = new Date(start.getTime() + Number(e.duration_minutes) * MIN);
  const end = e.end_time ? new Date(e.end_time) : byDuration;
  return {
    readyOpens: new Date(start.getTime() - READY_ROOM_MIN * MIN),
    start,
    codeCloses: new Date(Math.min(start.getTime() + codeMinutesOf(e.rules) * MIN, end.getTime())),
    // Everyone stops here, late or not: late students get no extra time.
    deadline: byDuration < end ? byDuration : end,
    end,
  };
}

// "Allow submitting after time is up": the student keeps writing after the deadline, the hand-in is marked late, and
// the attempt stays open until the student submits or the teacher closes the exam (closing hands in every open paper).
// Never for the practice exam (its own timing).
export function lateSubmitOn(e: { mode?: unknown; rules?: unknown; is_practice?: unknown }) {
  if (e.is_practice === true || Number(e.is_practice) === 1) return false;
  return Boolean(resolveRules(isMode(e.mode) ? e.mode : 'light', e.rules).allowLateSubmit);
}
// the end of the late hand-in period (deadline + rules.lateSubmitMinutes); null when late hand-ins are off
export function lateUntil(e: Timed & { mode?: unknown; is_practice?: unknown }): Date | null {
  const t = examTimes(e);
  if (!t || !lateSubmitOn(e)) return null;
  const mins = resolveRules(isMode(e.mode) ? e.mode : 'light', e.rules).lateSubmitMinutes;
  return new Date(t.deadline.getTime() + mins * MIN);
}

// handed in after the deadline (a time-up hand-in is stamped at the deadline itself, so it is not late)
export const LATE_SQL = (deadlineExpr: string) => `a.submitted_at > DATE_ADD(${deadlineExpr}, INTERVAL 1 SECOND)`;

export const newCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
export const newToken = () => crypto.randomBytes(32).toString('hex');
export const hashToken = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
export const sessionCookie = (examId: string) => `exam_${examId}`;

// Simple phone check from the browser's user-agent. A student can fake this
// ("desktop site" mode), so it stops honest mistakes, not determined cheaters.
export function looksLikePhone(req: NextRequest) {
  return /Mobi|Android|iPhone|iPod|iPad/i.test(req.headers.get('user-agent') ?? '');
}

// Labels of the rules that are switched on (phone is shown separately)
export function rulesSummary(rules: Rules) {
  return RULE_GROUPS.flatMap((g) => g.rules)
    .filter((r) => r.key !== 'allowPhone' && Boolean((rules as any)[r.key]))
    .map((r) => r.label);
}

// Add one line to a student's timeline
export async function logEvent(
  conn: any, attemptId: string, type: string,
  level: 'note' | 'warning' | 'serious' = 'note', details?: Record<string, unknown>,
) {
  await conn.execute(
    'INSERT INTO exam_events (attempt_id, type, level, details) VALUES (?, ?, ?, ?)',
    [attemptId, type, level, details ? JSON.stringify(details) : null]);
}

// The shared exam code. It is created the first time anyone asks for it at or after
// the start time (the teacher's live page, or a student entering), so no timer job is needed.
export async function getExamCode(conn: any, exam: { id: string } & Timed, now = new Date(), studentId: string | null = null) {
  const t = examTimes(exam);
  if (!t || now < t.start) return null;
  const find = async () => {
    const [r]: any = await conn.execute(
      `SELECT id, code, expires_at FROM entry_codes WHERE exam_id = ? AND kind = 'exam' AND student_id <=> ? ORDER BY id LIMIT 1`,
      [exam.id, studentId]);
    return r[0] ?? null;
  };
  let row = await find();
  // a code whose window ended before this start was made for an earlier start time (the exam was moved since):
  // throw it away and make a fresh one
  if (row && new Date(row.expires_at).getTime() <= t.start.getTime()) {
    await conn.execute(`DELETE FROM entry_codes WHERE exam_id = ? AND kind = 'exam' AND student_id <=> ?`, [exam.id, studentId]);
    row = null;
  }
  // the window always follows the exam as it is now (start + rules.codeMinutes, never past the end), so the
  // teacher's countdown matches what the server accepts even if the code minutes were changed after it was made
  if (row && new Date(row.expires_at).getTime() !== t.codeCloses.getTime()) {
    await conn.execute('UPDATE entry_codes SET expires_at = ? WHERE id = ?', [t.codeCloses, row.id]);
    row.expires_at = t.codeCloses;
  }
  if (!row) {
    await conn.execute(
      `INSERT INTO entry_codes (exam_id, student_id, kind, code, expires_at) VALUES (?, ?, 'exam', ?, ?)`,
      [exam.id, studentId, newCode(), t.codeCloses]);
    row = await find();
  }
  return { code: String(row.code), expiresAt: new Date(row.expires_at) };
}