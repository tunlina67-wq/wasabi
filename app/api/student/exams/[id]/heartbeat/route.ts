// app/api/student/exams/[id]/heartbeat/route.ts   — NEW FILE
//   GET           → "are you there?" Answers at once. No database work, so it only tests the connection.
//   GET ?seen=1   → the same, and also remembers the time (exam_attempts.last_seen_at)
//   POST { action: 'outage', start, end, duration_s, reason } → writes ONE connection_lost event
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { hashToken, logEvent, sessionCookie } from '@/utils/attempt';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);
  const now = new Date();

  if (req.nextUrl.searchParams.get('seen') === '1') {
    const { id } = await params;
    const token = req.cookies.get(sessionCookie(id))?.value;
    // only the device holding this exam's key counts (a second device of the same account must not look "online")
    if (token) try {
      const conn = await getConnection();
      try {
        await conn.execute(
          `UPDATE exam_attempts SET last_seen_at = ? WHERE exam_id = ? AND student_id = ? AND status = 'in_progress' AND session_token = ?`,
          [now, id, user.id, hashToken(token)]);
      } finally { await conn.end(); }
    } catch { /* a database hiccup is not a lost connection: the ping still answers */ }
  }
  return NextResponse.json({ ok: true, now: now.toISOString() }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);
  const { id } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  if (body.action !== 'outage') return bad('Unknown action');

  const start = new Date(String(body.start));
  const end = new Date(String(body.end));
  const now = new Date();
  const claimed = Number(body.duration_s);
  const reason = body.reason === 'offline' ? 'offline' : 'heartbeat';
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return bad('Invalid time');
  if (end < start || end.getTime() > now.getTime() + 60_000 || now.getTime() - start.getTime() > 24 * 3600_000) return bad('Time out of range');
  const seconds = (end.getTime() - start.getTime()) / 1000;
  if (!isFinite(claimed) || Math.abs(claimed - seconds) > 2 || seconds < 5) return bad('Duration does not match');

  const conn = await getConnection();
  try {
    const [a]: any = await conn.execute(
      'SELECT id, session_token FROM exam_attempts WHERE exam_id = ? AND student_id = ?', [id, user.id]);
    const attempt = a[0];
    if (!attempt) return bad('You have not entered this exam', 404);
    const token = req.cookies.get(sessionCookie(id))?.value;
    if (!token || hashToken(token) !== attempt.session_token) return bad('This is not the browser that entered the exam', 403);

    // the browser may send the same outage twice (the answer got lost): write it once
    const startIso = start.toISOString();
    const [dup]: any = await conn.execute(
      `SELECT id FROM exam_events
        WHERE attempt_id = ? AND type = 'connection_lost' AND JSON_UNQUOTE(JSON_EXTRACT(details, '$.start')) = ? LIMIT 1`,
      [attempt.id, startIso]);
    if (dup.length === 0) {
      await logEvent(conn, attempt.id, 'connection_lost', 'note', {
        start: startIso, end: end.toISOString(), duration_s: Math.round(seconds), reason,
        reported_after_s: Math.max(0, Math.round((now.getTime() - end.getTime()) / 1000)), // when the server heard of it
      });
    }
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}