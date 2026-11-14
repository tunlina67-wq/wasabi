// app/api/student/exams/[id]/events/route.ts
// The browser REPORTS what happened; the server DECIDES what it means (note / warning / serious).
//   POST { events: [{ type, details? }, ...] }
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { isMode, resolveRules } from '@/utils/examRules';
import { hashToken, logEvent, sessionCookie } from '@/utils/attempt';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const MAX_BATCH = 30;

// Which switch must be on to record it, and when it counts as a warning.
// Anything not listed here is ignored, so a student can't invent event types.
const KNOWN: Record<string, { rule: string; warn?: true; warnRule?: string; serious?: true; message?: string }> = {
  tab_hidden:          { rule: 'trackFocus', warnRule: 'warnOnFocusLoss', message: 'You left the exam tab.' },
  focus_lost:          { rule: 'trackFocus', warnRule: 'warnOnFocusLoss', message: 'The exam window lost focus.' },
  returned:            { rule: 'trackFocus' },
  print_screen:        { rule: 'trackFocus' },
  fullscreen_exit:     { rule: 'requireFullscreen', warn: true, message: 'You left fullscreen.' },
  copy:                { rule: 'detectPaste' },
  cut:                 { rule: 'detectPaste' },
  paste:               { rule: 'detectPaste' },
  copy_blocked:        { rule: 'blockCopyPaste' },
  cut_blocked:         { rule: 'blockCopyPaste' },
  paste_blocked:       { rule: 'blockCopyPaste' },
  right_click_blocked: { rule: 'blockCopyPaste' },
  camera_off:          { rule: 'requireCamera', warn: true, message: 'Your camera is off.' },
  camera_on:           { rule: 'requireCamera' },
  camera_denied:       { rule: 'requireCamera' },
  mic_off:             { rule: 'voiceDetection', warn: true, message: 'Your microphone is off.' },
  no_face:              { rule: 'faceDetection', warn: true, message: 'Your face is not visible to the camera.' },
  face_back:            { rule: 'faceDetection' },
  multiple_faces:       { rule: 'faceDetection', serious: true, message: 'More than one person is visible to the camera.' },
  phone_seen:           { rule: 'phoneDetection', warn: true, message: 'A phone is visible to the camera.' },
  camera_covered:       { rule: 'requireCamera', warn: true, message: 'Your camera looks covered or too dark.' },
  camera_uncovered:     { rule: 'requireCamera' },
  detector_unavailable: { rule: 'requireCamera' },
  voice_detected:       { rule: 'voiceDetection', warn: true, message: 'Talking was detected by your microphone.' },
  voice_stopped:        { rule: 'voiceDetection' },
  screen_share_started: { rule: 'screenSnapshots' },
  screen_share_stopped: { rule: 'screenSnapshots', warn: true, message: 'You stopped sharing your screen.' },
  screen_share_wrong:   { rule: 'screenSnapshots' },
  multiple_screens:     { rule: 'screenSnapshots' },
};

// keep only small, harmless details
function cleanDetails(raw: unknown) {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, number | string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 5)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k.slice(0, 20)] = v;
    else if (typeof v === 'string') out[k.slice(0, 20)] = v.slice(0, 100);
  }
  return Object.keys(out).length ? out : undefined;
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);
  const { id } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const events: any[] = Array.isArray(body.events) ? body.events.slice(0, MAX_BATCH) : [];

  const conn = await getConnection();
  try {
    const [r]: any = await conn.execute(
      `SELECT a.id, a.status, a.session_token, e.mode, e.rules
         FROM exam_attempts a JOIN exams e ON e.id = a.exam_id
        WHERE a.exam_id = ? AND a.student_id = ?`, [id, user.id]);
    const attempt = r[0];
    if (!attempt || attempt.status !== 'in_progress') return bad('Not in this exam', 409);
    const token = req.cookies.get(sessionCookie(id))?.value;
    if (!token || hashToken(token) !== attempt.session_token) return bad('Not in this exam', 403);

    const rules: Record<string, any> = resolveRules(isMode(attempt.mode) ? attempt.mode : 'light', attempt.rules);
    const limit = Number(rules.warningsBeforeSerious ?? 3);

    const [[{ n }]]: any = await conn.execute(
      `SELECT COUNT(*) AS n FROM exam_events WHERE attempt_id = ? AND level IN ('warning', 'serious')
          AND type <> 'warnings_limit'`, [attempt.id]);
    let warnings = Number(n);
    const messages: string[] = [];
    const recorded: string[] = [];

    for (const ev of events) {
      const spec = KNOWN[String(ev?.type)];
      if (!spec || !rules[spec.rule]) continue; // unknown, or that check is switched off for this exam

      const isWarning = spec.warn || (spec.warnRule ? Boolean(rules[spec.warnRule]) : false);
      let level: 'note' | 'warning' | 'serious' = 'note';
      if (isWarning) {
        warnings++;
        level = warnings > limit ? 'serious' : 'warning'; // past the limit, every new one is serious
        if (spec.message) messages.push(spec.message);
        if (spec.serious) { level = 'serious'; if (spec.message) messages.push(spec.message); }
      }
      await logEvent(conn, attempt.id, ev.type, level, cleanDetails(ev.details));
      recorded.push(ev.type);
      if (isWarning && warnings === limit) {
        await logEvent(conn, attempt.id, 'warnings_limit', 'serious', { warnings, limit });
      }
    }

        // Full serious: leaving fullscreen pauses the exam until the teacher approves
    let locked = false;
    if (rules.lockOnFullscreenExit && recorded.includes('fullscreen_exit')) {
      const [open]: any = await conn.execute(
        `SELECT id FROM attempt_locks WHERE attempt_id = ? AND status IN ('waiting_reason', 'pending') LIMIT 1`, [attempt.id]);
      if (open.length === 0) {
        await conn.execute(`INSERT INTO attempt_locks (attempt_id, cause) VALUES (?, 'fullscreen_exit')`, [attempt.id]);
        await logEvent(conn, attempt.id, 'exam_paused', 'note', { cause: 'fullscreen_exit' });
      }
      locked = true;
    }
    return NextResponse.json({ warnings, limit, messages, recorded, locked });
  } finally {
    await conn.end();
  }
}