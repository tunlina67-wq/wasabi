//   GET                                          → everything the live page shows (polled every few seconds)
//   POST { action: 'allow_late', studentId }     → personal one-time late code
//   POST { action: 'reconnect_code', studentId } → personal one-time reconnect code
//   POST { action: 'ban', studentId, reason }    → remove from the exam
//   POST { action: 'unban', studentId }          → undo a ban
//   POST { action: 'reset_fails', studentId }    → unlock a student who typed too many wrong codes
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { examTimes, getExamCode, logEvent, newCode, LATE_CODE_MIN, MAX_CODE_FAILS } from '@/utils/attempt';
import { finalizeAttempt } from '@/utils/grading';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const ONLINE_SECONDS = 45; // seen within this long = online (the student page checks in every 15 s)

async function loadOwnExam(conn: any, examId: string, teacherId: string) {
  const [r]: any = await conn.execute(
    `SELECT id, title, status, start_time, end_time, duration_minutes, course_id
       FROM exams WHERE id = ? AND teacher_id = ?`, [examId, teacherId]);
  return r[0] ?? null;
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);
  const { id } = await params;

  const conn = await getConnection();
  try {
    const exam = await loadOwnExam(conn, id, user.id);
    if (!exam) return bad('Exam not found', 404);
    const now = new Date();
    const t = examTimes(exam);

    // creates the shared code the first time this runs at or after the start
    const examCode = exam.status === 'published' ? await getExamCode(conn, exam, now) : null;

    // every student of the course, with their attempt if they have one
    const [rows]: any = await conn.execute(
      `SELECT u.id, u.name, u.email,
              a.status, a.joined_ready_at, a.late_requested_at, a.started_at, a.submitted_at,
              a.last_seen_at, a.code_fails, a.ban_reason,
              (SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.level = 'warning') AS warnings,
              (SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.level = 'serious') AS serious
         FROM course_students cs
         JOIN users u ON u.id = cs.student_id
         LEFT JOIN exam_attempts a ON a.exam_id = ? AND a.student_id = u.id
        WHERE cs.course_id = ?
        ORDER BY u.name`,
      [id, exam.course_id]);

    // personal codes that are still usable, so the teacher can read them out again
    const [codes]: any = await conn.execute(
      `SELECT student_id, kind, code, expires_at FROM entry_codes
        WHERE exam_id = ? AND student_id IS NOT NULL AND used_at IS NULL AND expires_at > ?
        ORDER BY id`, [id, now]);
    const codeOf = new Map<string, any>();
    for (const c of codes) codeOf.set(c.student_id, { kind: c.kind, code: c.code, expiresAt: c.expires_at });

    // paused students (left fullscreen), with the screen picture taken at that moment
      const [locks]: any = await conn.execute(
        `SELECT l.id, a.student_id, l.status, l.reason, l.locked_at,
                (SELECT s.id FROM snapshots s WHERE s.attempt_id = l.attempt_id AND s.reason = 'fullscreen_exit'
                    AND ABS(TIMESTAMPDIFF(SECOND, s.taken_at, l.locked_at)) <= 15 ORDER BY s.id LIMIT 1) AS snapshot_id
           FROM attempt_locks l JOIN exam_attempts a ON a.id = l.attempt_id
          WHERE a.exam_id = ? AND l.status IN ('waiting_reason', 'pending')`, [id]);
      const lockOf = new Map<string, any>(locks.map((l: any) => [l.student_id,
        { id: l.id, status: l.status, reason: l.reason, lockedAt: l.locked_at, snapshotId: l.snapshot_id }]));

    return NextResponse.json({
      now: now.toISOString(),
      exam: { id: exam.id, title: exam.title, status: exam.status },
      times: t,
      examCode: examCode && { ...examCode, active: now < examCode.expiresAt },
      students: rows.map((s: any) => ({
        id: s.id, name: s.name, email: s.email,
        status: s.status ?? 'not_joined',
        joinedReadyAt: s.joined_ready_at, lateRequestedAt: s.late_requested_at,
        startedAt: s.started_at, submittedAt: s.submitted_at,
        online: Boolean(s.last_seen_at && now.getTime() - new Date(s.last_seen_at).getTime() < ONLINE_SECONDS * 1000),
        lockedOut: Number(s.code_fails ?? 0) >= MAX_CODE_FAILS,
        warnings: Number(s.warnings ?? 0), serious: Number(s.serious ?? 0),
        banReason: s.ban_reason,
        code: codeOf.get(s.id) ?? null,
        lock: lockOf.get(s.id) ?? null,
      })),
    });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);
  const { id } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const studentId = String(body.studentId ?? '');
  if (!studentId) return bad('Missing studentId');

  const conn = await getConnection();
  try {
    const exam = await loadOwnExam(conn, id, user.id);
    if (!exam) return bad('Exam not found', 404);
    if (exam.status !== 'published') return bad('This exam is not running', 409);
    const now = new Date();
    const t = examTimes(exam);
    if (!t) return bad('This exam has no start time', 409);

    const [a]: any = await conn.execute(
      'SELECT id, status, started_at, question_order FROM exam_attempts WHERE exam_id = ? AND student_id = ?', [id, studentId]);
    const attempt = a[0];
    if (!attempt) return bad('This student has not joined or asked to enter yet', 404);
    const by = { teacherId: user.id };

    // a new personal code; any older unused code of the same kind stops working
    async function giveCode(kind: 'late' | 'reconnect') {
      if (now < t!.start) return bad('The exam has not started yet', 409);
      if (now >= t!.deadline) return bad('The exam has ended', 409);
      await conn.execute(
        `UPDATE entry_codes SET expires_at = ? WHERE exam_id = ? AND student_id = ? AND kind = ? AND used_at IS NULL`,
        [now, id, studentId, kind]);
      const code = newCode();
      const expiresAt = new Date(Math.min(now.getTime() + LATE_CODE_MIN * 60000, t!.deadline.getTime()));
      await conn.execute(
        `INSERT INTO entry_codes (exam_id, student_id, kind, code, expires_at, created_by) VALUES (?, ?, ?, ?, ?, ?)`,
        [id, studentId, kind, code, expiresAt, user!.id]);
      await conn.execute('UPDATE exam_attempts SET code_fails = 0 WHERE id = ?', [attempt.id]);
      await logEvent(conn, attempt.id, kind === 'late' ? 'late_allowed' : 'reconnect_code_given', 'note', by);
      return NextResponse.json({ code, expiresAt });
    }

    switch (body.action) {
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
          [now, id, studentId]);
        await logEvent(conn, attempt.id, 'banned', 'serious', { ...by, reason });
        return NextResponse.json({ ok: true });
      }

      case 'unban':
        if (attempt.status !== 'banned') return bad('This student is not banned', 409);
        // back to where they were: waiting if they never started, otherwise in the exam (they'll need a code to come back)
        await conn.execute(
          `UPDATE exam_attempts SET status = IF(started_at IS NULL, 'late_waiting', 'in_progress'),
                  ban_reason = NULL, code_fails = 0 WHERE id = ?`, [attempt.id]);
        await logEvent(conn, attempt.id, 'unbanned', 'note', by);
        return NextResponse.json({ ok: true });

        case 'unlock': {
        const [l]: any = await conn.execute(
          `SELECT id FROM attempt_locks WHERE attempt_id = ? AND status IN ('waiting_reason', 'pending') ORDER BY id DESC LIMIT 1`,
          [attempt.id]);
        if (l.length === 0) return bad('This student is not paused', 409);
        const approve = body.approve === true;
        await conn.execute('UPDATE attempt_locks SET status = ?, decided_at = ?, decided_by = ? WHERE id = ?',
          [approve ? 'approved' : 'denied', now, user.id, l[0].id]);
        await logEvent(conn, attempt.id, approve ? 'pause_approved' : 'pause_denied', approve ? 'note' : 'serious', by);
        if (!approve) await finalizeAttempt(conn, attempt, now, true); // denied: the exam ends with what was saved
        return NextResponse.json({ ok: true });
      }

      case 'reset_fails':
        await conn.execute('UPDATE exam_attempts SET code_fails = 0 WHERE id = ?', [attempt.id]);
        await logEvent(conn, attempt.id, 'code_tries_reset', 'note', by);
        return NextResponse.json({ ok: true });

      default:
        return bad('Unknown action');
    }
  } finally {
    await conn.end();
  }
}