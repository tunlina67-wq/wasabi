// app/api/student/exams/[id]/events/route.ts
// The browser REPORTS what happened; the server DECIDES what it means (note / warning / serious).
//   POST { events: [{ type, details? }, ...] }
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { isMode, isQuietMode, resolveRules } from '@/utils/examRules';
import { hashToken, logEvent, sessionCookie } from '@/utils/attempt';
import { judgeEvent } from '@/utils/eventRules';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const MAX_BATCH = 30;

// What each event is worth: see utils/eventRules.ts (shared with the teacher's test run).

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
    const quiet = isQuietMode(attempt.mode); // Light test: recorded, never shown to the student

    const [[{ n }]]: any = await conn.execute(
      `SELECT COUNT(*) AS n FROM exam_events WHERE attempt_id = ? AND level IN ('warning', 'serious')
          AND type <> 'warnings_limit'`, [attempt.id]);
    let warnings = Number(n);
    const messages: string[] = [];
    const recorded: string[] = [];
    let anySerious = false;   // something in this batch was stored as serious: the student is told so

    for (const ev of events) {
      // unknown, or that check is switched off for this exam → not recorded
      const j = judgeEvent(String(ev?.type), rules, warnings, quiet, isMode(attempt.mode) ? attempt.mode : 'light');
      if (!j) continue;
      const { level, counts } = j;
      if (counts) {
        warnings++;
        if (level === 'serious') anySerious = true;
        if (j.message && !quiet) messages.push(j.message);
      }
      await logEvent(conn, attempt.id, ev.type, level, cleanDetails(ev.details));
      recorded.push(ev.type);
      if (counts && !quiet && warnings === limit) {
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
    return NextResponse.json(quiet
      ? { warnings: 0, limit: null, messages: [], recorded, locked, serious: false }
      : { warnings, limit, messages, recorded, locked, serious: anySerious });
  } finally {
    await conn.end();
  }
}