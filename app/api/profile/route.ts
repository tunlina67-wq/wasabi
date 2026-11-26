// app/api/profile/route.ts — my own profile (every role)
//   GET                                  → { id, name, email, role, studentNo, bio, createdAt, requests }
//   PATCH { name, studentNo?, bio? }     → change my name; students: student ID (required); teachers: short bio
//   POST  — requests a platform admin approves (kept on my own row until then: pending_email, pending_password_hash,
//           change_requested_at, delete_requested_at):
//     { action: 'request_email', email, current }    → a new login email (must be free); my password confirms it's me
//     { action: 'request_password', current, next }  → a new password (stored only as a hash until approved)
//     { action: 'request_delete', current }          → delete my account
//     { action: 'cancel', what: 'email' | 'password' | 'delete' } → take a waiting request back
// Only ever the signed-in person's own row. A "View as" test session can't do any of this.
import bcrypt from 'bcryptjs';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { cleanStudentNo } from '@/utils/studentNo';
import { isValidEmail, normalizeEmail } from '@/utils/email';
import { notifyMany } from '@/utils/notify';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const conn = await getConnection();
  try {
    const [[u]]: any = await conn.execute(
      `SELECT id, name, email, role, student_no, bio, created_at, pending_email, pending_password_hash IS NOT NULL AS pw_waiting,
              change_requested_at, delete_requested_at FROM users WHERE id = ?`, [user.id]);
    if (!u) return bad('Not logged in', 401);
    return NextResponse.json({
      id: u.id, name: u.name, email: u.email, role: u.role, studentNo: u.student_no ?? null,
      bio: u.role === 'teacher' ? u.bio ?? '' : null, createdAt: u.created_at,
      testAccount: Boolean(user.actorId), // an admin's "View as" session: no password of its own
      // requests waiting for an admin
      requests: {
        email: u.pending_email ?? null, password: Boolean(Number(u.pw_waiting)), since: u.change_requested_at ?? null,
        delete: u.delete_requested_at ?? null,
      },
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
  if (user.actorId) return bad('A test account cannot do this', 403);
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const current = typeof body.current === 'string' ? body.current : '';

  const conn = await getConnection();
  try {
    const [[u]]: any = await conn.execute(`SELECT id, name, email, role, password_hash FROM users WHERE id = ?`, [user.id]);
    if (!u) return bad('Not logged in', 401);
    // tell the platform admins (their bell; no email)
    const tellAdmins = async (what: string) => {
      const [admins]: any = await conn.execute(`SELECT id FROM users WHERE role = 'admin' AND status = 'active' AND id <> ?`, [user.id]);
      await notifyMany(conn, admins.map((a: any) => a.id), {
        type: 'account_request', title: `${u.name} asks to ${what}`, body: `${u.email} · check it on the Approvals page.`, link: '/admin/approvals?show=changes',
      }, { email: false }).catch(() => {});
    };

    if (body.action === 'cancel') {
      const col = body.what === 'email' ? 'pending_email = NULL' : body.what === 'password' ? 'pending_password_hash = NULL' : body.what === 'delete' ? 'delete_requested_at = NULL' : null;
      if (!col) return bad('Unknown request');
      await conn.execute(`UPDATE users SET ${col} WHERE id = ?`, [user.id]);
      await conn.execute(`UPDATE users SET change_requested_at = NULL WHERE id = ? AND pending_email IS NULL AND pending_password_hash IS NULL`, [user.id]);
      return NextResponse.json({ ok: true });
    }

    // every request: the current password proves it is really me
    if (!current || !(await bcrypt.compare(current, u.password_hash))) return bad('Your current password is not right', 403);

    if (body.action === 'request_email') {
      const email = normalizeEmail(body.email);
      if (!isValidEmail(email)) return bad('Enter a valid email address');
      if (email === String(u.email).toLowerCase()) return bad('That is already your email');
      const [taken]: any = await conn.execute(`SELECT 1 FROM users WHERE LOWER(email) = ? AND id <> ? LIMIT 1`, [email, user.id]);
      if (taken.length) return bad('Another account already uses this email', 409);
      await conn.execute(`UPDATE users SET pending_email = ?, change_requested_at = NOW() WHERE id = ?`, [email, user.id]);
      await tellAdmins(`change their email to ${email}`);
      return NextResponse.json({ ok: true });
    }
    if (body.action === 'request_password') {
      const next = typeof body.next === 'string' ? body.next : '';
      if (next.length < 8 || Buffer.byteLength(next) > 72) return bad('The new password needs 8 to 72 characters');
      if (next === current) return bad('The new password must be different');
      await conn.execute(`UPDATE users SET pending_password_hash = ?, change_requested_at = NOW() WHERE id = ?`, [await bcrypt.hash(next, 10), user.id]);
      await tellAdmins('change their password');
      return NextResponse.json({ ok: true });
    }
    if (body.action === 'request_delete') {
      if (u.role === 'admin') return bad('An admin account is removed by another admin', 403);
      await conn.execute(`UPDATE users SET delete_requested_at = NOW() WHERE id = ?`, [user.id]);
      await tellAdmins('delete their account');
      return NextResponse.json({ ok: true });
    }
    return bad('Unknown action');
  } finally {
    await conn.end();
  }
}
