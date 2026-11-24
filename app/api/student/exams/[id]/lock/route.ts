// app/api/student/exams/[id]/lock/route.ts
// The exam is paused (the student left fullscreen in a Full serious exam).
//   GET                → the current pause: { id, status: 'waiting_reason' | 'pending' | 'approved' | 'denied', reason }
//   POST { reason }    → the student explains what happened; the teacher then decides
//                        (practice exam: approved automatically, there is no teacher)
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { hashToken, logEvent, sessionCookie } from '@/utils/attempt';
import { enforceRejoinLimit } from '@/utils/rejoin';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function loadAttempt(conn: any, req: NextRequest, examId: string, studentId: string) {
  const [r]: any = await conn.execute(
    `SELECT a.id, a.status, a.session_token, e.is_practice
       FROM exam_attempts a JOIN exams e ON e.id = a.exam_id
      WHERE a.exam_id = ? AND a.student_id = ?`, [examId, studentId]);
  const a = r[0];
  if (!a) return null;
  const token = req.cookies.get(sessionCookie(examId))?.value;
  if (!token || hashToken(token) !== a.session_token) return null;
  return a;
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const { id } = await params;
  const conn = await getConnection();
  try {
    const a = await loadAttempt(conn, req, id, user.id);
    if (!a) return bad('Not in this exam', 403);
    const lim = await enforceRejoinLimit(conn, a);
    const [l]: any = await conn.execute(
      'SELECT id, status, reason FROM attempt_locks WHERE attempt_id = ? ORDER BY id DESC LIMIT 1', [a.id]);
    return NextResponse.json({ lock: l[0] ?? null, attemptStatus: lim.banned ? 'banned' : a.status, rejoinCount: lim.count, rejoinMax: lim.max });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const { id } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const reason = String(body.reason ?? '').trim();
  if (reason.length < 5) return bad('Please describe what happened (at least a few words)');
  if (reason.length > 1000) return bad('Please keep it under 1000 characters');

  const conn = await getConnection();
  try {
    const a = await loadAttempt(conn, req, id, user.id);
    if (!a || a.status !== 'in_progress') return bad('Not in this exam', 403);
    const lim = await enforceRejoinLimit(conn, a);
    if (lim.banned) return NextResponse.json({ error: `You left the exam more than ${lim.max} times, so you cannot rejoin. Your teacher has been told.`, banned: true }, { status: 403 });
    const [l]: any = await conn.execute(
      `SELECT id FROM attempt_locks WHERE attempt_id = ? AND status IN ('waiting_reason', 'pending') ORDER BY id DESC LIMIT 1`, [a.id]);
    if (l.length === 0) return bad('Your exam is not paused', 409);

    const practice = Boolean(a.is_practice);
    const now = new Date();
    await conn.execute(
      `UPDATE attempt_locks SET reason = ?, reason_at = ?, status = ?, decided_at = ? WHERE id = ?`,
      [reason, now, practice ? 'approved' : 'pending', practice ? now : null, l[0].id]);
    await logEvent(conn, a.id, 'pause_reason_given', 'note', { reason: reason.slice(0, 200) });
    if (practice) await logEvent(conn, a.id, 'pause_approved', 'note', { auto: 1 });
    return NextResponse.json({ status: practice ? 'approved' : 'pending' });
  } finally {
    await conn.end();
  }
}