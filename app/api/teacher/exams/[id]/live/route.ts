//   GET                                          → everything the live page shows (polled every few seconds)
//   POST { action: 'allow_late', studentId }     → personal one-time late code
//   POST { action: 'reconnect_code', studentId } → personal one-time reconnect code
//   POST { action: 'ban', studentId, reason }    → remove from the exam
//   POST { action: 'warn', studentId, message }  → a warning shown on the student's screen (and recorded)
//   POST { action: 'unban', studentId }          → undo a ban
//   POST { action: 'unlock', studentId, approve }→ a paused student: let back in, or end their exam
//   POST { action: 'reset_fails', studentId }    → unlock a student who typed too many wrong codes
// The list and the actions live in utils/liveExam.ts (shared with proctor links).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { liveAction, liveState, LIVE_EXAM_COLUMNS } from '@/utils/liveExam';

import { isStaff, manageScope } from '@/utils/access';
type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function loadOwnExam(conn: any, examId: string, user: { id: string; role: string }) {
  const scope = manageScope(user);
  const [r]: any = await conn.execute(
    `SELECT ${LIVE_EXAM_COLUMNS} FROM exams WHERE id = ? AND ${scope.sql}`, [examId, ...scope.args]);
  return r[0] ?? null;
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id } = await params;

  const conn = await getConnection();
  try {
    const exam = await loadOwnExam(conn, id, user);
    if (!exam) return bad('Exam not found', 404);
    return NextResponse.json(await liveState(conn, exam, new Date()));
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const studentId = String(body.studentId ?? '');
  if (!studentId) return bad('Missing studentId');

  const conn = await getConnection();
  try {
    const exam = await loadOwnExam(conn, id, user);
    if (!exam) return bad('Exam not found', 404);
    return await liveAction(conn, exam, studentId, body, { userId: user.id },
      ['allow_late', 'reconnect_code', 'ban', 'unban', 'unlock', 'reset_fails', 'warn']);
  } finally {
    await conn.end();
  }
}
