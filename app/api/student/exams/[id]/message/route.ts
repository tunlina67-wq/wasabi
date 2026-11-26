// app/api/student/exams/[id]/message/route.ts
// A warning from the teacher or a proctor (sent from the live view), shown on the student's exam screen.
//   GET             → { warning: { id, message, at } | null }: the latest one the student has not read yet
//   POST { id }     → "I understand": recorded, and the teacher sees "seen ✓"
// Only the device holding this exam's key (one device per student) gets it.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { hashToken, logEvent, sessionCookie } from '@/utils/attempt';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function myAttempt(conn: any, req: NextRequest, examId: string, studentId: string) {
  const token = req.cookies.get(sessionCookie(examId))?.value;
  if (!token) return null;
  const [r]: any = await conn.execute(
    'SELECT id FROM exam_attempts WHERE exam_id = ? AND student_id = ? AND session_token = ?', [examId, studentId, hashToken(token)]);
  return r[0] ?? null;
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const { id } = await params;
  const conn = await getConnection();
  try {
    const a = await myAttempt(conn, req, id, user.id);
    if (!a) return NextResponse.json({ warning: null });
    const [r]: any = await conn.execute(
      `SELECT ev.id, ev.details, ev.created_at FROM exam_events ev
        WHERE ev.attempt_id = ? AND ev.type = 'teacher_warning'
          AND NOT EXISTS (SELECT 1 FROM exam_events s WHERE s.attempt_id = ev.attempt_id AND s.type = 'teacher_warning_seen' AND s.id > ev.id)
        ORDER BY ev.id DESC LIMIT 1`, [a.id]);
    const w = r[0];
    if (!w) return NextResponse.json({ warning: null }, { headers: { 'Cache-Control': 'no-store' } });
    let d: any = w.details; if (typeof d === 'string') { try { d = JSON.parse(d); } catch { d = {}; } }
    return NextResponse.json({ warning: { id: Number(w.id), message: String(d?.message ?? ''), at: w.created_at } }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const { id } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const conn = await getConnection();
  try {
    const a = await myAttempt(conn, req, id, user.id);
    if (!a) return bad('Not in this exam', 403);
    await logEvent(conn, a.id, 'teacher_warning_seen', 'note', { warning: Number(body.id) || null });
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}
