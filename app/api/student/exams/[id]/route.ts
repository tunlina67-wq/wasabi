// app/api/student/exams/[id]/route.ts   (the ready room)  
//   GET                                → the ready-room state (also counts as "I'm still here")
//   POST { action: 'join' }            → join the waiting room (from 30 min before until the start)
//   POST { action: 'request_late' }    → after the start: ask the teacher to let me in
//   POST { action: 'enter', code }     → enter with the exam code or a personal late/reconnect code
//   POST { action: 'resume' }          → already in the exam: continue
//   POST { action: 'start' }           → Light test only: no waiting room and no code, start any time between start and end
//   POST { action: 'master_enter' }    → MASTER TOKEN: a test student of the master-key admin enters right away
//                                        (no waiting room, no code, no waiting for the start time). Testing only.
//   POST { action: 'practice_start' }  → practice only: end the waiting time now
//   POST { action: 'practice_restart' }→ practice only: delete my practice attempt and start again
//
// ONE DEVICE PER STUDENT: the first browser that joins the waiting room (or asks to enter late, or starts) gets this
// exam's device key (a cookie; its hash is exam_attempts.session_token). Another device of the same account is
// refused while the first is still there (seen in the last DEVICE_GONE_SECONDS), and the teacher sees a SERIOUS
// "second_device" event. If the first device has gone quiet (laptop died), the new one may take over: a
// "device_changed" warning (or, when the exam asks for it, a reconnect code from the teacher).
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { MODE_LABEL, isMode, resolveRules } from '@/utils/examRules';
import {
  examTimes, getExamCode, logEvent, looksLikePhone, rulesSummary,
  newToken, hashToken, sessionCookie, MAX_CODE_FAILS,
} from '@/utils/attempt';
import { applyPractice } from '@/utils/practice';
import { closeOverdueAttempts } from '@/utils/overdue';
import { cheatingList } from '@/utils/cheating';

import { EXAM_AUDIENCE_SQL } from '@/utils/access';
type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

// The exam, if it is published AND (the student is in its course OR it is the practice exam)
async function loadExam(conn: any, examId: string, studentId: string) {
  const [r]: any = await conn.execute(
    `SELECT e.id, e.title, e.description, e.duration_minutes, e.start_time, e.end_time, e.mode, e.rules, e.is_practice,
            c.code AS course_code, c.name AS course_name
       FROM exams e
       LEFT JOIN courses c          ON c.id = e.course_id
       LEFT JOIN course_students cs ON cs.course_id = e.course_id AND cs.student_id = ?
      WHERE e.id = ? AND e.status = 'published'
        AND (e.is_practice = TRUE OR (cs.student_id IS NOT NULL AND ${EXAM_AUDIENCE_SQL}))`,
    [studentId, examId]);
  if (r.length === 0) return null;
  const mode = isMode(r[0].mode) ? r[0].mode : 'light';
  return {
    ...r[0], mode, is_practice: Boolean(r[0].is_practice),
    rules: resolveRules(mode, r[0].rules) as Record<string, any>,
  };
}

async function loadAttempt(conn: any, examId: string, studentId: string) {
  const [r]: any = await conn.execute(
    'SELECT * FROM exam_attempts WHERE exam_id = ? AND student_id = ?', [examId, studentId]);
  return r[0] ?? null;
}

// a test student whose owner is the master-key admin (the owner's own testing): may use the master token
async function hasMasterToken(conn: any, studentId: string) {
  const [r]: any = await conn.execute(
    `SELECT 1 FROM users s JOIN users a ON a.id = s.sandbox_owner_id
      WHERE s.id = ? AND s.role = 'student' AND a.role = 'admin' AND a.status = 'active' AND a.master_key = 1`, [studentId]);
  return r.length > 0;
}

async function idPhotos(conn: any, attemptId: string) {
  const [r]: any = await conn.execute(
    `SELECT DISTINCT reason FROM snapshots WHERE attempt_id = ? AND reason IN ('id_join', 'id_entry')`, [attemptId]);
  const got = r.map((x: any) => x.reason);
  return { join: got.includes('id_join'), entry: got.includes('id_entry') };
}

function setDeviceCookie(res: NextResponse, examId: string, token: string) {
  res.cookies.set(sessionCookie(examId), token, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 12,
  });
  return res;
}

// Gives this browser a fresh secret. Only the browser holding it can continue the attempt.
async function startSession(conn: any, attemptId: string, examId: string, now: Date, body: object) {
  const token = newToken();
  await conn.execute(
    `UPDATE exam_attempts SET status = 'in_progress', started_at = COALESCE(started_at, ?),
            session_token = ?, code_fails = 0, last_seen_at = ? WHERE id = ?`,
    [now, hashToken(token), now, attemptId]);
  return setDeviceCookie(NextResponse.json(body), examId, token);
}

// ---- one device per student ----
const DEVICE_GONE_SECONDS = 90; // the device with the key checks in every 10-15 s (a hidden tab ~1 a minute); quiet this long = gone
type DeviceState = 'same' | 'free' | 'gone' | 'busy';
// same: this browser has the key · free: nobody has it yet · gone: another device has it but went quiet · busy: another device is here now
function deviceState(attempt: any, req: NextRequest, examId: string, now: Date): DeviceState {
  if (!attempt?.session_token) return 'free';
  const token = req.cookies.get(sessionCookie(examId))?.value;
  if (token && hashToken(token) === attempt.session_token) return 'same';
  const seen = attempt.last_seen_at ? new Date(attempt.last_seen_at).getTime() : 0;
  return now.getTime() - seen > DEVICE_GONE_SECONDS * 1000 ? 'gone' : 'busy';
}
const deviceKind = (req: NextRequest) => (looksLikePhone(req) ? 'phone or tablet' : 'computer');
// this browser gets the key (the status stays as it is); a device that took over from a quiet one is a warning
async function bindDevice(conn: any, attemptId: string, examId: string, now: Date, res: NextResponse, req: NextRequest, changed: boolean) {
  const token = newToken();
  await conn.execute('UPDATE exam_attempts SET session_token = ?, last_seen_at = ? WHERE id = ?', [hashToken(token), now, attemptId]);
  if (changed) await logEvent(conn, attemptId, 'device_changed', 'warning', { device: deviceKind(req) });
  return setDeviceCookie(res, examId, token);
}
// another device of this account while the first one is still here: refused, and the teacher sees it (at most once a minute)
async function refuseSecondDevice(conn: any, attemptId: string, req: NextRequest, action: string) {
  const [recent]: any = await conn.execute(
    `SELECT 1 FROM exam_events WHERE attempt_id = ? AND type = 'second_device' AND created_at > ? LIMIT 1`,
    [attemptId, new Date(Date.now() - 60_000)]);
  if (!recent.length) await logEvent(conn, attemptId, 'second_device', 'serious', { device: deviceKind(req), action });
  return NextResponse.json({
    error: 'This exam is already open on another device with your account. Only one device can take it: close this one. If your other device stopped working, wait 2 minutes and try again, or ask your teacher.',
    otherDevice: true,
  }, { status: 409 });
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);
  const { id } = await params;

  const conn = await getConnection();
  try {
    const found = await loadExam(conn, id, user.id);
    if (!found) return bad('Exam not found', 404);
    const now = new Date();
    await closeOverdueAttempts(conn, { studentId: user.id, examIds: [id] }); // time is up: hand it in, no way back in
    const attempt = await loadAttempt(conn, id, user.id);
    const exam = applyPractice(found, attempt, now);
    const t = examTimes(exam);

    // one device per student: only the device with the key counts as "still here"
    const device = deviceState(attempt, req, id, now);
    if (attempt && device === 'busy' && attempt.status !== 'submitted' && attempt.status !== 'banned') {
      await refuseSecondDevice(conn, attempt.id, req, 'open');
    }
    if (attempt && (device === 'same' || device === 'free')) await conn.execute('UPDATE exam_attempts SET last_seen_at = ? WHERE id = ?', [now, attempt.id]);
    const sameBrowser = device === 'same';
    // joined before keys existed (no key yet): the first device that looks gets it
    const bindHere = attempt && device === 'free' && (attempt.status === 'ready' || attempt.status === 'late_waiting');

    // the teacher gave this student a personal late code (asked to enter, or joined the ready room too late)
    let lateAllowed = false;
    if (attempt?.status === 'late_waiting' || attempt?.status === 'ready') {
      const [c]: any = await conn.execute(
        `SELECT 1 FROM entry_codes WHERE exam_id = ? AND student_id = ? AND kind = 'late'
            AND used_at IS NULL AND expires_at > ? LIMIT 1`, [id, user.id, now]);
      lateAllowed = c.length > 0;
    }

    // practice: show the code a teacher would share, so the tester can type it like in a real exam
    let practiceCode: string | null = null;
    if (exam.is_practice && t && attempt?.status === 'ready' && now >= t.start && now < t.codeCloses) {
      practiceCode = (await getExamCode(conn, exam, now, user.id))?.code ?? null;
    }

    const r = exam.rules;
    const res = NextResponse.json({
      now: now.toISOString(),
      exam: {
        id: exam.id, title: exam.title, description: exam.description,
        course: exam.course_code ? { code: exam.course_code, name: exam.course_name } : { code: 'PRACTICE', name: 'Practice exam' },
        isPractice: exam.is_practice,
        modeLabel: MODE_LABEL[exam.mode as keyof typeof MODE_LABEL],
        durationMinutes: Number(exam.duration_minutes),
        phoneAllowed: Boolean(r.allowPhone),
        allowLateEntry: Boolean(r.allowLateEntry),
        allowLateSubmit: Boolean(r.allowLateSubmit) && !exam.is_practice,
        reconnectCode: Boolean(r.reconnectCode),
        rulesOn: rulesSummary(r as any),
        // what counts as cheating here, and the teacher's own words (read before starting)
        cheating: cheatingList(r), cheatingNote: String(r.cheatingNote ?? ''),
        camera: Boolean(r.requireCamera || r.identityPhotos),
        microphone: Boolean(r.voiceDetection),
        snapshots: Boolean(r.cameraSnapshots || r.screenSnapshots),
        identityPhotos: Boolean(r.identityPhotos),
        honestyPledge: Boolean(r.honestyPledge),
        requireFullscreen: Boolean(r.requireFullscreen),
        screenShare: Boolean(r.screenSnapshots), // the exam asks to share the screen first (then fullscreen)
        // a Light test has no waiting room and no exam code: students start it themselves once it has started
        light: exam.mode === 'light' && !exam.is_practice,
        forwardOnly: Boolean(r.forwardOnly),
        minMinutesBeforeSubmit: Number(r.minMinutesBeforeSubmit ?? 0),
        codeMinutes: Number(r.codeMinutes ?? 10),
      },
      times: t,
      attempt: attempt && {
        status: attempt.status,
        joinedReadyAt: attempt.joined_ready_at,
        startedAt: attempt.started_at,
        banReason: attempt.ban_reason,
        triesLeft: Math.max(0, MAX_CODE_FAILS - Number(attempt.code_fails)),
        // joining is only allowed before the start; a join in the very last second is saved rounded up to the start itself
        onTime: Boolean(t && attempt.joined_ready_at && new Date(attempt.joined_ready_at) <= t.start),
      },
      idPhotos: attempt ? await idPhotos(conn, attempt.id) : { join: false, entry: false },
      sameBrowser,
      otherDevice: device === 'busy' && attempt?.status !== 'submitted' && attempt?.status !== 'banned',
      lateAllowed,
      masterToken: await hasMasterToken(conn, user.id), // the owner's test student: may enter at once
      practiceCode,
    });
    return bindHere ? await bindDevice(conn, attempt.id, id, now, res, req, false) : res;
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);
  const { id } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }

  const conn = await getConnection();
  try {
    const found = await loadExam(conn, id, user.id);
    if (!found) return bad('Exam not found', 404);
    const now = new Date();
    const attempt = await loadAttempt(conn, id, user.id);
    const exam = applyPractice(found, attempt, now);
    const t = examTimes(exam);

    // ---- practice: start over (the old practice attempt and everything recorded with it is deleted) ----
    if (body.action === 'practice_restart') {
      if (!exam.is_practice) return bad('Only the practice exam can be restarted', 403);
      if (attempt) await conn.execute('DELETE FROM exam_attempts WHERE id = ?', [attempt.id]);
      await conn.execute('DELETE FROM entry_codes WHERE exam_id = ? AND student_id = ?', [id, user.id]);
      const res = NextResponse.json({ ok: true });
      res.cookies.delete(sessionCookie(id));
      return res;
    }

    if (!t) return bad('This exam has no start time yet', 409);
    // after the deadline only a student already writing may go back in, and only with late hand-ins allowed
    const lateEnd = exam.rules.allowLateSubmit && !exam.is_practice ? t.deadline.getTime() + Number(exam.rules.lateSubmitMinutes ?? 30) * 60000 : 0;
    if (now >= t.deadline && !(attempt?.status === 'in_progress' && now.getTime() < lateEnd)) return bad('This exam has ended', 409);

    if (attempt?.status === 'banned')
      return bad(`You have been removed from this exam${attempt.ban_reason ? `: ${attempt.ban_reason}` : ''}`, 403);
    if (attempt?.status === 'submitted') return bad('You have already submitted this exam', 409);

    // one device per student: another device is here now → refused (a reconnect code from the teacher may still move it)
    const device = deviceState(attempt, req, id, now);
    const reconnecting = body.action === 'enter' && attempt?.status === 'in_progress';
    if (attempt && device === 'busy' && !reconnecting && body.action !== 'practice_restart') {
      return await refuseSecondDevice(conn, attempt.id, req, String(body.action ?? ''));
    }
    const moved = device === 'gone'; // took over from a device that went quiet

    // ---- MASTER TOKEN: the owner's test student enters now (testing the real exam without waiting or a code) ----
    if (body.action === 'master_enter') {
      if (!(await hasMasterToken(conn, user.id))) return bad('Not allowed', 403);
      if (attempt?.status === 'in_progress' && device === 'same') return NextResponse.json({ ok: true });
      if (moved && attempt) await logEvent(conn, attempt.id, 'device_changed', 'warning', { device: deviceKind(req) });
      let attemptId = attempt?.id;
      if (!attemptId) {
        attemptId = crypto.randomUUID();
        await conn.execute(
          `INSERT INTO exam_attempts (id, exam_id, student_id, status, joined_ready_at, last_seen_at) VALUES (?, ?, ?, 'ready', ?, ?)`,
          [attemptId, id, user.id, now, now]);
      }
      await logEvent(conn, attemptId, 'master_token', 'note', { before_start_min: Math.max(0, Math.round((t.start.getTime() - now.getTime()) / 60000)) });
      await logEvent(conn, attemptId, 'entered', 'note', { via: 'master_token' });
      return await startSession(conn, attemptId, id, now, { ok: true });
    }

    if (!exam.rules.allowPhone && looksLikePhone(req)) {
      if (attempt) await logEvent(conn, attempt.id, 'phone_blocked', 'note');
      return bad('This exam must be taken on a computer, not a phone', 403);
    }

    // ---- Light test: start directly (no waiting room, no code) ----
    if (body.action === 'start') {
      if (exam.mode !== 'light' || exam.is_practice) return bad('This exam starts from the waiting room with the exam code', 409);
      if (now < t.start) return bad('The exam has not started yet', 409);
      if (attempt?.status === 'in_progress' && device === 'same') return NextResponse.json({ ok: true });
      if (attempt?.status === 'in_progress') {
        // another (quiet) device had it: take over, the teacher sees a warning (or needs to give a reconnect code)
        if (exam.rules.reconnectCode) {
          await logEvent(conn, attempt.id, 'reconnect_needed', 'note');
          return bad('You opened the exam on a different device. Ask your teacher for a reconnect code.', 403);
        }
        await logEvent(conn, attempt.id, 'device_changed', 'warning', { device: deviceKind(req) });
        return await startSession(conn, attempt.id, id, now, { ok: true });
      }
      if (exam.rules.honestyPledge && body.pledge !== true) return bad('Tick the honesty statement first');
      let attemptId = attempt?.id;
      if (!attemptId) {
        attemptId = crypto.randomUUID();
        await conn.execute(
          `INSERT INTO exam_attempts (id, exam_id, student_id, status, joined_ready_at, last_seen_at) VALUES (?, ?, ?, 'ready', ?, ?)`,
          [attemptId, id, user.id, now, now]);
      }
      if (exam.rules.honestyPledge) await logEvent(conn, attemptId, 'honesty_pledge', 'note');
      if (moved) await logEvent(conn, attemptId, 'device_changed', 'warning', { device: deviceKind(req) });
      await logEvent(conn, attemptId, 'entered', 'note', { via: 'light_start' });
      return await startSession(conn, attemptId, id, now, { ok: true });
    }

    // ---- join the waiting room ----
    if (body.action === 'join') {
      if (now < t.readyOpens) return bad('The waiting room opens 30 minutes before the start', 409);
      if (now >= t.start) return bad('The exam has already started. Use "Ask to enter" instead.', 409);
      if (attempt) {
        if (device === 'same') return NextResponse.json({ ok: true });
        return await bindDevice(conn, attempt.id, id, now, NextResponse.json({ ok: true }), req, moved);
      }
      const attemptId = crypto.randomUUID();
      await conn.execute(
        `INSERT INTO exam_attempts (id, exam_id, student_id, status, joined_ready_at, last_seen_at)
         VALUES (?, ?, ?, 'ready', ?, ?)`, [attemptId, id, user.id, now, now]);
      await logEvent(conn, attemptId, 'joined_ready');
      return await bindDevice(conn, attemptId, id, now, NextResponse.json({ ok: true }), req, false);
    }

    // ---- practice: end the waiting time now ----
    if (body.action === 'practice_start') {
      if (!exam.is_practice) return bad('Only in the practice exam', 403);
      if (attempt?.status !== 'ready') return bad('Join the waiting room first', 409);
      if (!attempt.practice_start) {
        await conn.execute('UPDATE exam_attempts SET practice_start = ? WHERE id = ?', [now, attempt.id]);
        await logEvent(conn, attempt.id, 'practice_wait_skipped');
      }
      return NextResponse.json({ ok: true });
    }

    // ---- late: ask the teacher ----
    if (body.action === 'request_late') {
      if (now < t.start) return bad('The exam has not started yet. Join the waiting room instead.', 409);
      if (!exam.rules.allowLateEntry) return bad('Late entry is not allowed for this exam. Please contact your teacher.', 403);
      if (attempt?.status === 'in_progress') return bad('You are already in the exam', 409);
      if (attempt?.status === 'late_waiting') {
        if (device === 'same') return NextResponse.json({ ok: true });
        return await bindDevice(conn, attempt.id, id, now, NextResponse.json({ ok: true }), req, moved);
      }
      let attemptId = attempt?.id;
      if (!attemptId) {
        attemptId = crypto.randomUUID();
        await conn.execute(
          `INSERT INTO exam_attempts (id, exam_id, student_id, status, late_requested_at, last_seen_at)
           VALUES (?, ?, ?, 'late_waiting', ?, ?)`, [attemptId, id, user.id, now, now]);
      } else {
        await conn.execute(
          `UPDATE exam_attempts SET status = 'late_waiting', late_requested_at = ? WHERE id = ?`, [now, attemptId]);
      }
      await logEvent(conn, attemptId, 'late_requested');
      return await bindDevice(conn, attemptId, id, now, NextResponse.json({ ok: true }), req, moved);
    }

    // ---- enter with a code ----
    if (body.action === 'enter') {
      const code = String(body.code ?? '').trim();
      if (!/^\d{6}$/.test(code)) return bad('Enter the 6-digit code');
      if (now < t.start) return bad('The exam has not started yet');
      if (!attempt) return bad('Join the waiting room first, or ask to enter if you are late', 409);
      if (Number(attempt.code_fails) >= MAX_CODE_FAILS)
        return bad('Too many wrong codes. Please ask your teacher for help.', 429);

      const needsConsent = exam.rules.requireCamera || exam.rules.voiceDetection || exam.rules.identityPhotos;
      if (needsConsent && body.consent !== true)
        return bad('Please test your camera and agree to the monitoring first');
      if (exam.rules.identityPhotos && !(await idPhotos(conn, attempt.id)).join)
        return bad('Take your identity photo first');
      // honesty statement: needed to start (not to reconnect)
      const pledge = exam.rules.honestyPledge && attempt.status !== 'in_progress';
      if (pledge && body.pledge !== true) return bad('Tick the honesty statement first');

      let via: string | null = null;

      // 1) the exam code: only for students who joined the waiting room BEFORE the start, within 10 minutes.
      //    (practice: each tester has their own code)
      const onTime = attempt.joined_ready_at && new Date(attempt.joined_ready_at) <= t.start;
      if (attempt.status === 'ready' && onTime && now < t.codeCloses) {
        const ec = await getExamCode(conn, exam, now, exam.is_practice ? user.id : null);
        if (ec && ec.code === code) via = 'exam_code';
      }

      // 2) a personal one-time code: 'late' to get in, 'reconnect' to come back
      if (!via) {
        const kind = attempt.status === 'in_progress' ? 'reconnect' : 'late';
        const [r]: any = await conn.execute(
          `UPDATE entry_codes SET used_at = ?
            WHERE exam_id = ? AND student_id = ? AND kind = ? AND code = ? AND used_at IS NULL AND expires_at > ?`,
          [now, id, user.id, kind, code, now]);
        if (r.affectedRows > 0) via = `${kind}_code`;
      }

      if (!via) {
        await conn.execute('UPDATE exam_attempts SET code_fails = code_fails + 1 WHERE id = ?', [attempt.id]);
        const left = MAX_CODE_FAILS - Number(attempt.code_fails) - 1;
        await logEvent(conn, attempt.id, 'wrong_code', left <= 0 ? 'warning' : 'note', { triesLeft: left });
        return bad(left > 0 ? `Wrong or expired code. ${left} tries left.` : 'Too many wrong codes. Please ask your teacher for help.');
      }

      if (pledge) await logEvent(conn, attempt.id, 'honesty_pledge', 'note');
      // a device other than the one in the waiting room (the first went quiet)
      if (moved && attempt.status !== 'in_progress') await logEvent(conn, attempt.id, 'device_changed', 'warning', { device: deviceKind(req) });
      await logEvent(conn, attempt.id, attempt.status === 'in_progress' ? 'reconnected' : 'entered', 'note', { via });
      if (needsConsent) await logEvent(conn, attempt.id, 'consent_given', 'note',
        { camera: Boolean(exam.rules.requireCamera), microphone: Boolean(exam.rules.voiceDetection) });
      return await startSession(conn, attempt.id, id, now, { ok: true, via });
    }

    // ---- continue an exam already started ----
    if (body.action === 'resume') {
      if (attempt?.status !== 'in_progress') return bad('You have not entered this exam yet', 409);
      const token = req.cookies.get(sessionCookie(id))?.value;
      if (token && hashToken(token) === attempt.session_token) return NextResponse.json({ ok: true });
      // (another device still here: refused above.) The first device went quiet:
      if (exam.rules.reconnectCode) {
        await logEvent(conn, attempt.id, 'reconnect_needed', 'note');
        return bad('You opened the exam in a different browser. Ask your teacher for a reconnect code.', 403);
      }
      await logEvent(conn, attempt.id, 'device_changed', 'warning', { device: deviceKind(req) });
      return await startSession(conn, attempt.id, id, now, { ok: true });
    }

    return bad('Unknown action');
  } finally {
    await conn.end();
  }
}