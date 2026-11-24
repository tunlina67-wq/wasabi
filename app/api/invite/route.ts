// app/api/invite/route.ts   — NEW file   (public: the person is not logged in yet)
//   GET  ?token=…                → is the link still valid? { name, email, school }
//   POST { token, password }     → sets the password, marks the email verified (the link was emailed to it),
//                                  and uses the link up. The person then logs in normally (password + emailed code).
import bcrypt from 'bcryptjs';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { hashToken } from '@/utils/invites';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const INVALID = () => bad('This invitation link is not valid or has expired. Ask the WASABI team for a new one.', 410);

async function findInvite(conn: any, token: string) {
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) return null;
  const [rows]: any = await conn.execute(
    `SELECT t.token_hash, t.user_id, u.name, u.email, o.name AS school
       FROM invite_tokens t JOIN users u ON u.id = t.user_id LEFT JOIN organizations o ON o.id = t.org_id
      WHERE t.token_hash = ? AND t.used_at IS NULL AND t.expires_at > NOW()`, [hashToken(token)]);
  return rows[0] ?? null;
}

export async function GET(req: NextRequest) {
  const conn = await getConnection();
  try {
    const inv = await findInvite(conn, req.nextUrl.searchParams.get('token') ?? '');
    if (!inv) return INVALID();
    return NextResponse.json({ name: inv.name, email: inv.email, school: inv.school }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest) {
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < 8 || Buffer.byteLength(password) > 72) return bad('The password needs 8 to 72 characters');

  const conn = await getConnection();
  try {
    const inv = await findInvite(conn, String(body.token ?? ''));
    if (!inv) return INVALID();
    // use the link up first, so two clicks at the same moment cannot both set a password
    const [used]: any = await conn.execute(
      `UPDATE invite_tokens SET used_at = NOW() WHERE token_hash = ? AND used_at IS NULL`, [inv.token_hash]);
    if (used.affectedRows !== 1) return INVALID();
    await conn.execute(
      `UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, NOW()), failed_logins = 0, locked_until = NULL
        WHERE id = ?`, [await bcrypt.hash(password, 10), inv.user_id]);
    return NextResponse.json({ ok: true, email: inv.email });
  } finally {
    await conn.end();
  }
}
