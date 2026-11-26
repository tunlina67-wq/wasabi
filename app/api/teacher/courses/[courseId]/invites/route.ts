// app/api/teacher/courses/[courseId]/invites/route.ts   — NEW file
//   POST   { batchId?, sectionId?, autoApprove: 'none' | 'list' | 'members', expiresInDays? } → a new invite link
//   PATCH  { id, active }                                                                     → turn a link off / on
//   DELETE { id }
// The link is /join/<code>. Anyone with it can SEE the course page; joining still follows the rules in utils/courseJoin.ts.
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { courseAccess, isStaff } from '@/utils/access';

type Ctx = { params: Promise<{ courseId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const MODES = ['none', 'list', 'members'];

function newCode() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(crypto.randomBytes(10), (b) => abc[b % abc.length]).join('');
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const mode = MODES.includes(body.autoApprove) ? body.autoApprove : 'list';
  const days = Number(body.expiresInDays);

  const conn = await getConnection();
  try {
    const acc = await courseAccess(conn, user, courseId, 'write');
    if ('error' in acc) return acc.error;
    if (mode === 'members') return bad('Choose who joins at once: everyone with the link, or only students on your list');

    let batchId: string | null = body.batchId ? String(body.batchId) : null;
    const sectionId: string | null = body.sectionId ? String(body.sectionId) : null;
    if (sectionId) {
      const [s]: any = await conn.execute(
        `SELECT s.batch_id FROM course_sections s JOIN course_batches b ON b.id = s.batch_id WHERE s.id = ? AND b.course_id = ?`, [sectionId, courseId]);
      if (!s[0]) return bad('Section not found');
      batchId = s[0].batch_id;
    }
    if (batchId) {
      const [b]: any = await conn.execute(`SELECT status FROM course_batches WHERE id = ? AND course_id = ?`, [batchId, courseId]);
      if (!b[0]) return bad('Batch not found');
      if (b[0].status === 'ended') return bad('That batch has ended');
    }
    const code = newCode();
    await conn.execute(
      `INSERT INTO course_invites (course_id, batch_id, section_id, code, auto_approve, expires_at, created_by)
       VALUES (?, ?, ?, ?, ?, ${Number.isFinite(days) && days > 0 && days <= 365 ? `NOW() + INTERVAL ${Math.floor(days)} DAY` : 'NULL'}, ?)`,
      [courseId, batchId, sectionId, code, mode, user.id]);
    return NextResponse.json({ ok: true, code }, { status: 201 });
  } finally {
    await conn.end();
  }
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const conn = await getConnection();
  try {
    const acc = await courseAccess(conn, user, courseId, 'write');
    if ('error' in acc) return acc.error;
    const [r]: any = await conn.execute(`UPDATE course_invites SET active = ? WHERE id = ? AND course_id = ?`,
      [body.active ? 1 : 0, Number(body.id), courseId]);
    if (!r.affectedRows) return bad('Link not found', 404);
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const conn = await getConnection();
  try {
    const acc = await courseAccess(conn, user, courseId, 'write');
    if ('error' in acc) return acc.error;
    await conn.execute(`DELETE FROM course_invites WHERE id = ? AND course_id = ?`, [Number(body.id), courseId]);
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}
