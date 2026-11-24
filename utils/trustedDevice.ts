// utils/trustedDevice.ts   — NEW file
// "Remember this device" (like Google): after a successful emailed code, the browser gets a long-lived, httpOnly cookie.
// While it is valid, logging in on that browser needs only the password. The cookie holds a random secret; the database
// keeps only its SHA-256 hash, per person, for TRUST_DAYS. Forgetting devices deletes the rows (the cookies stop working).
import crypto from 'crypto';
import type { NextResponse } from 'next/server';

export const TRUST_DAYS = 30;
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
// one cookie per person, so two people sharing a browser each keep their own
const cookieName = (userId: string) => `td_${sha(userId).slice(0, 16)}`;

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export async function rememberDevice(conn: any, req: Request, res: NextResponse, userId: string) {
  const token = crypto.randomBytes(32).toString('base64url');
  const ua = (req.headers.get('user-agent') ?? '').slice(0, 255) || null;
  await conn.execute(
    `INSERT INTO trusted_devices (token_hash, user_id, user_agent, expires_at) VALUES (?, ?, ?, NOW() + INTERVAL ${TRUST_DAYS} DAY)`,
    [sha(token), userId, ua]);
  res.cookies.set(cookieName(userId), token, {
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: TRUST_DAYS * 86400,
  });
}

export async function isTrustedDevice(conn: any, req: Request, userId: string): Promise<boolean> {
  const token = readCookie(req, cookieName(userId));
  if (!token || !/^[A-Za-z0-9_-]{40,64}$/.test(token)) return false;
  const [r]: any = await conn.execute(
    `UPDATE trusted_devices SET last_used_at = NOW() WHERE token_hash = ? AND user_id = ? AND expires_at > NOW()`, [sha(token), userId]);
  return Number(r.affectedRows) === 1;
}

// "Forget remembered devices": every browser will need the emailed code again
export async function forgetDevices(conn: any, userId: string, res?: NextResponse) {
  await conn.execute(`DELETE FROM trusted_devices WHERE user_id = ?`, [userId]);
  res?.cookies.delete(cookieName(userId));
}
