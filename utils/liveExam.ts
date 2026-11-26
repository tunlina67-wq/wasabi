// utils/liveExam.ts
// What the live page shows, and what can be done there. Used by the teacher's live view and by proctor links
// (helpers in the exam room, no account, see app/api/proctor/[token]/route.ts).
import { NextResponse } from 'next/server';
import { examTimes, getExamCode, logEvent, newCode, LATE_CODE_MIN, MAX_CODE_FAILS } from '@/utils/attempt';
import { finalizeAttempt } from '@/utils/grading';
import { enforceRejoinLimit, rejoinLimitFor } from '@/utils/rejoin';
import { knownNameSql } from '@/utils/knownName';
import { labelOf } from '@/utils/violationReport';

// what a student's warnings / serious events were, by kind: shown when the teacher or a proctor taps the count
export type LiveAlert = { type: string; label: string; level: 'warning' | 'serious'; count: number; times: string[] };
const NEVER_SERIOUS = new Set(['select_blocked', 'focus_lost']); // stored as serious by older versions: now warnings

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const ONLINE_SECONDS = 45; // seen within this long = online (the student page checks in every 15 s)

export type LiveExam = {
  id: string; title: string; status: string; start_time: unknown; end_time: unknown; duration_minutes: number;
  course_id: string | null; batch_id: string | null; rules?: unknown; mode?: string;
};
// who did it: a teacher (their account) or a proctor link (the teacher who made it, and the helper's name)
export type Actor = { userId: string; proctor?: { linkId: number; label: string } };

export const LIVE_EXAM_COLUMNS = 'id, title, status, start_time, end_time, duration_minutes, course_id, batch_id, section_id, rules, mode';

// onlySections: a proctor link for some sections sees those sections' students only (null / empty = every section)
export async function liveState(conn: any, exam: LiveExam, now: Date, onlySections: string[] | null = null) {
  const limit = onlySections?.length ? onlySections : null;
  const t = examTimes(exam as any);
  // creates the shared code the first time this runs at or after the start
  const examCode = exam.status === 'published' ? await getExamCode(conn, exam as any, now) : null;

  // every student who sits it, with their attempt if they have one
  const [rows]: any = await conn.execute(
    `SELECT u.id, ${knownNameSql('cs.course_id')} AS name, u.email, cs.section_id,
            a.status, a.joined_ready_at, a.late_requested_at, a.started_at, a.submitted_at,
            a.last_seen_at, a.code_fails, a.ban_reason,
            (SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.level = 'warning') AS warnings,
            (SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.level = 'serious') AS serious,
            -- lost the connection / opened another browser and must get a reconnect code
            (SELECT MAX(ev.created_at) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.type = 'reconnect_needed') AS reconnect_asked,
            (SELECT MAX(ev.created_at) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.type IN ('reconnected', 'resumed_other_browser', 'device_changed')) AS reconnect_done,
            -- one device per student: another device of this account tried to open it / took over
            (SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.type = 'second_device') AS second_device,
            (SELECT MAX(ev.created_at) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.type = 'second_device') AS second_device_at,
            (SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.type = 'device_changed') AS device_changed
       FROM course_students cs
       JOIN users u ON u.id = cs.student_id
       LEFT JOIN exam_attempts a ON a.exam_id = ? AND a.student_id = u.id
      WHERE cs.course_id = ?
        AND (((? IS NULL OR cs.batch_id = ?) AND (NOT EXISTS (SELECT 1 FROM exam_sections xs WHERE xs.exam_id = ?) OR cs.section_id IN (SELECT xs.section_id FROM exam_sections xs WHERE xs.exam_id = ?))) OR a.id IS NOT NULL)
        ${limit ? `AND cs.section_id IN (${limit.map(() => '?').join(',')})` : ''}
      ORDER BY u.name`,
    [exam.id, exam.course_id, exam.batch_id, exam.batch_id, exam.id, exam.id, ...(limit ?? [])]);

  // personal codes that are still usable, so they can be read out again
  const [codes]: any = await conn.execute(
    `SELECT student_id, kind, code, expires_at FROM entry_codes
      WHERE exam_id = ? AND student_id IS NOT NULL AND used_at IS NULL AND expires_at > ?
      ORDER BY id`, [exam.id, now]);
  const codeOf = new Map<string, any>();
  for (const c of codes) codeOf.set(c.student_id, { kind: c.kind, code: c.code, expiresAt: c.expires_at });

  // paused students (left fullscreen), with the screen picture taken at that moment
  const [locks]: any = await conn.execute(
    `SELECT l.id, a.student_id, l.status, l.reason, l.locked_at,
            (SELECT s.id FROM snapshots s WHERE s.attempt_id = l.attempt_id AND s.reason = 'fullscreen_exit'
                AND ABS(TIMESTAMPDIFF(SECOND, s.taken_at, l.locked_at)) <= 15 ORDER BY s.id LIMIT 1) AS snapshot_id,
            (SELECT COUNT(*) FROM attempt_locks x WHERE x.attempt_id = l.attempt_id AND x.cause <> 'forgiven') AS exits
       FROM attempt_locks l JOIN exam_attempts a ON a.id = l.attempt_id
      WHERE a.exam_id = ? AND l.status IN ('waiting_reason', 'pending')`, [exam.id]);
  const lockOf = new Map<string, any>(locks.map((l: any) => [l.student_id,
    { id: l.id, status: l.status, reason: l.reason, lockedAt: l.locked_at, snapshotId: l.snapshot_id, rejoin: Number(l.exits), maxRejoins: rejoinLimitFor(exam.mode) }]));

  // every warning and serious event of this exam, grouped per student and kind (newest first)
  const [evs]: any = await conn.execute(
    `SELECT a.student_id, ev.type, ev.level, ev.created_at FROM exam_events ev JOIN exam_attempts a ON a.id = ev.attempt_id
      WHERE a.exam_id = ? AND ev.level IN ('warning', 'serious') ORDER BY ev.id DESC`, [exam.id]);
  const alertsOf = new Map<string, Map<string, LiveAlert>>();
  for (const e of evs) {
    const level: 'warning' | 'serious' = e.level === 'serious' && !NEVER_SERIOUS.has(e.type) ? 'serious' : 'warning';
    const per = alertsOf.get(e.student_id) ?? new Map<string, LiveAlert>();
    alertsOf.set(e.student_id, per);
    const key = `${level}:${e.type}`;
    const a: LiveAlert = per.get(key) ?? { type: e.type, label: labelOf(e.type), level, count: 0, times: [] };
    a.count++;
    if (a.times.length < 5) a.times.push(new Date(e.created_at).toISOString());
    per.set(key, a);
  }
  // the latest warning sent by the teacher / a proctor, and whether the student has read it
  const [tw]: any = await conn.execute(
    `SELECT a.student_id, ev.details, ev.created_at,
            EXISTS (SELECT 1 FROM exam_events s WHERE s.attempt_id = ev.attempt_id AND s.type = 'teacher_warning_seen' AND s.id > ev.id) AS seen
       FROM exam_events ev JOIN exam_attempts a ON a.id = ev.attempt_id
      WHERE a.exam_id = ? AND ev.type = 'teacher_warning' ORDER BY ev.id DESC`, [exam.id]);
  const warnedOf = new Map<string, { message: string; at: string; seen: boolean }>();
  for (const w of tw) {
    if (warnedOf.has(w.student_id)) continue;
    let d: any = w.details; if (typeof d === 'string') { try { d = JSON.parse(d); } catch { d = {}; } }
    warnedOf.set(w.student_id, { message: String(d?.message ?? ''), at: new Date(w.created_at).toISOString(), seen: !!Number(w.seen) });
  }
  // serious first, then the most recent
  const alerts = (id: string) => [...(alertsOf.get(id)?.values() ?? [])]
    .sort((x, y) => Number(y.level === 'serious') - Number(x.level === 'serious') || y.times[0].localeCompare(x.times[0]));

  return {
    now: now.toISOString(),
    exam: { id: exam.id, title: exam.title, status: exam.status, mode: exam.mode },
    times: t,
    examCode: examCode && { ...examCode, active: now < examCode.expiresAt },
    students: rows.map((s: any) => ({
      id: s.id, name: s.name, email: s.email, sectionId: s.section_id,
      status: s.status ?? 'not_joined',
      joinedReadyAt: s.joined_ready_at, lateRequestedAt: s.late_requested_at,
      startedAt: s.started_at, submittedAt: s.submitted_at,
      online: Boolean(s.last_seen_at && now.getTime() - new Date(s.last_seen_at).getTime() < ONLINE_SECONDS * 1000),
      lockedOut: Number(s.code_fails ?? 0) >= MAX_CODE_FAILS,
      // counted the same way as the list below (old "serious" text selection / focus loss count as warnings)
      warnings: alerts(s.id).filter((a) => a.level === 'warning').reduce((n, a) => n + a.count, 0),
      serious: alerts(s.id).filter((a) => a.level === 'serious').reduce((n, a) => n + a.count, 0),
      alerts: alerts(s.id),
      lastWarning: warnedOf.get(s.id) ?? null,
      banReason: s.ban_reason,
      secondDevice: Number(s.second_device ?? 0), secondDeviceAt: s.second_device_at ?? null,
      deviceChanged: Number(s.device_changed ?? 0),
      code: codeOf.get(s.id) ?? null,
      lock: lockOf.get(s.id) ?? null,
      // asked for a reconnect code (lost connection / another browser) and has not come back yet
      needsReconnect: s.status === 'in_progress' && !!s.reconnect_asked
        && (!s.reconnect_done || new Date(s.reconnect_asked) > new Date(s.reconnect_done)),
    })),
  };
}

export type LiveAction = 'allow_late' | 'reconnect_code' | 'ban' | 'unban' | 'unlock' | 'reset_fails' | 'warn';
export const PROCTOR_ACTIONS: LiveAction[] = ['allow_late', 'reconnect_code', 'unlock', 'reset_fails', 'warn'];

export async function liveAction(conn: any, exam: LiveExam, studentId: string, body: any, actor: Actor, allowed: LiveAction[]) {
  if (!allowed.includes(body.action)) return bad('Unknown action');
  if (exam.status !== 'published') return bad('This exam is not running', 409);
  const now = new Date();
  const t = examTimes(exam as any);
  if (!t) return bad('This exam has no start time', 409);

  const [a]: any = await conn.execute(
    'SELECT id, status, started_at, question_order FROM exam_attempts WHERE exam_id = ? AND student_id = ?', [exam.id, studentId]);
  const attempt = a[0];
  if (!attempt) return bad('This student has not joined or asked to enter yet', 404);
  // recorded on the student's timeline: the teacher, or which proctor
  const by = actor.proctor ? { teacherId: actor.userId, proctor: actor.proctor.label } : { teacherId: actor.userId };

  // a new personal code; any older unused code of the same kind stops working
  async function giveCode(kind: 'late' | 'reconnect') {
    if (now < t!.start) return bad('The exam has not started yet', 409);
    if (now >= t!.deadline) return bad('The exam has ended', 409);
    await conn.execute(
      `UPDATE entry_codes SET expires_at = ? WHERE exam_id = ? AND student_id = ? AND kind = ? AND used_at IS NULL`,
      [now, exam.id, studentId, kind]);
    const code = newCode();
    const expiresAt = new Date(Math.min(now.getTime() + LATE_CODE_MIN * 60000, t!.deadline.getTime()));
    await conn.execute(
      `INSERT INTO entry_codes (exam_id, student_id, kind, code, expires_at, created_by) VALUES (?, ?, ?, ?, ?, ?)`,
      [exam.id, studentId, kind, code, expiresAt, actor.userId]);
    await conn.execute('UPDATE exam_attempts SET code_fails = 0 WHERE id = ?', [attempt.id]);
    await logEvent(conn, attempt.id, kind === 'late' ? 'late_allowed' : 'reconnect_code_given', 'note', by);
    return NextResponse.json({ code, expiresAt });
  }

  switch (body.action as LiveAction) {
    case 'allow_late':
      if (!['late_waiting', 'ready'].includes(attempt.status))
        return bad(`Cannot allow late entry: the student is ${attempt.status}`, 409);
      return await giveCode('late');

    case 'reconnect_code':
      if (attempt.status !== 'in_progress') return bad('Only a student already in the exam can reconnect', 409);
      return await giveCode('reconnect');

    case 'ban': {
      if (attempt.status === 'submitted') return bad('This student has already submitted', 409);
      const reason = String(body.reason ?? '').trim().slice(0, 255) || null;
      // clearing session_token also cuts off the browser they are using right now
      await conn.execute(
        `UPDATE exam_attempts SET status = 'banned', ban_reason = ?, session_token = NULL WHERE id = ?`,
        [reason, attempt.id]);
      await conn.execute(
        `UPDATE entry_codes SET expires_at = ? WHERE exam_id = ? AND student_id = ? AND used_at IS NULL`,
        [now, exam.id, studentId]);
      await logEvent(conn, attempt.id, 'banned', 'serious', { ...by, reason });
      return NextResponse.json({ ok: true });
    }

    case 'unban':
      if (attempt.status !== 'banned') return bad('This student is not banned', 409);
      // back to where they were: waiting if they never started, otherwise in the exam (they'll need a code to come back)
      await conn.execute(
        `UPDATE exam_attempts SET status = IF(started_at IS NULL, 'late_waiting', 'in_progress'),
                ban_reason = NULL, code_fails = 0 WHERE id = ?`, [attempt.id]);
      await conn.execute(`UPDATE attempt_locks SET cause = 'forgiven' WHERE attempt_id = ?`, [attempt.id]);
      await logEvent(conn, attempt.id, 'unbanned', 'note', by);
      return NextResponse.json({ ok: true });

    case 'unlock': {
      const [l]: any = await conn.execute(
        `SELECT id FROM attempt_locks WHERE attempt_id = ? AND status IN ('waiting_reason', 'pending') ORDER BY id DESC LIMIT 1`,
        [attempt.id]);
      if (l.length === 0) return bad('This student is not paused', 409);
      if (body.approve === true) {
        const lim = await enforceRejoinLimit(conn, attempt);
        if (lim.banned) return bad(`This student asked to rejoin more than ${lim.max} times, so the attempt is now banned.`, 409);
      }
      const approve = body.approve === true;
      await conn.execute('UPDATE attempt_locks SET status = ?, decided_at = ?, decided_by = ? WHERE id = ?',
        [approve ? 'approved' : 'denied', now, actor.userId, l[0].id]);
      await logEvent(conn, attempt.id, approve ? 'pause_approved' : 'pause_denied', approve ? 'note' : 'serious', by);
      if (!approve) await finalizeAttempt(conn, attempt, now, true); // denied: the exam ends with what was saved
      return NextResponse.json({ ok: true });
    }

    // a warning the teacher / proctor is sure about: shown on the student's screen, recorded as a warning
    case 'warn': {
      if (!['ready', 'late_waiting', 'in_progress'].includes(attempt.status)) return bad('This student is not in the exam', 409);
      const message = String(body.message ?? '').trim().slice(0, 300);
      if (!message) return bad('Write the warning');
      await logEvent(conn, attempt.id, 'teacher_warning', 'warning', { ...by, message });
      return NextResponse.json({ ok: true });
    }

    case 'reset_fails':
      await conn.execute('UPDATE exam_attempts SET code_fails = 0 WHERE id = ?', [attempt.id]);
      await logEvent(conn, attempt.id, 'code_tries_reset', 'note', by);
      return NextResponse.json({ ok: true });

    default:
      return bad('Unknown action');
  }
}
