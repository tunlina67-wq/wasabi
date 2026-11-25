// app/api/profile/route.ts — my own profile (every role)
//   GET                                  → { id, name, email, role, studentNo, bio, createdAt }
//   PATCH { name, studentNo?, bio? }     → change my name; students: student ID (required); teachers: short bio
//   POST  { action: 'password', current, next } → change my password (the current one is checked first)
// Only ever the signed-in person's own row. A "View as" test session can't change the admin's password.
import bcrypt from 'bcryptjs';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { cleanStudentNo } from '@/utils/studentNo';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const conn = await getConnection();
  try {
    const [[u]]: any = await conn.execute(
      `SELECT id, name, email, role, student_no, bio, created_at FROM users WHERE id = ?`, [user.id]);
    if (!u) return bad('Not logged in', 401);
    return NextResponse.json({
      id: u.id, name: u.name, email: u.email, role: u.role, studentNo: u.student_no ?? null,
      bio: u.role === 'teacher' ? u.bio ?? '' : null, createdAt: u.created_at,
      testAccount: Boolean(user.actorId), // an admin's "View as" session: no password of its own
    }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

export async function PATCH(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }

  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
  if (!name) return bad('Enter your name');
  if (name.length > 255) return bad('The name is too long');

  const conn = await getConnection();
  try {
    const [[u]]: any = await conn.execute(`SELECT role FROM users WHERE id = ?`, [user.id]);
    if (!u) return bad('Not logged in', 401);
    const sets = ['name = ?'];
    const args: (string | null)[] = [name];
    if (u.role === 'student') {
      const no = cleanStudentNo(body.studentNo);
      if (!no.ok) return bad(no.error);
      sets.push('student_no = ?'); args.push(no.value);
    }
    if (u.role === 'teacher' && body.bio !== undefined) {
      const bio = typeof body.bio === 'string' ? body.bio.trim().slice(0, 1000) : '';
      sets.push('bio = ?'); args.push(bio || null);
    }
    await conn.execute(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...args, user.id]);
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.actorId) return bad('A test account has no password of its own', 403);
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  if (body.action !== 'password') return bad('Unknown action');

  const current = typeof body.current === 'string' ? body.current : '';
  const next = typeof body.next === 'string' ? body.next : '';
  if (next.length < 8 || Buffer.byteLength(next) > 72) return bad('The new password needs 8 to 72 characters');
  if (next === current) return bad('The new password must be different');

  const conn = await getConnection();
  try {
    const [[u]]: any = await conn.execute(`SELECT password_hash FROM users WHERE id = ?`, [user.id]);
    if (!u || !(await bcrypt.compare(current, u.password_hash))) return bad('Your current password is not right', 403);
    await conn.execute(`UPDATE users SET password_hash = ? WHERE id = ?`, [await bcrypt.hash(next, 10), user.id]);
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}
