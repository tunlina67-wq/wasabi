// utils/session.ts
// Issues / clears the per-tab cookies described in utils/auth.ts.
//   sid_<tab>  the login session (after password AND, when required, the emailed code)
//   pre_<tab>  "password was right, waiting for the emailed code" — 15 minutes, cannot be used for anything else
import jwt from 'jsonwebtoken';
import { NextRequest, NextResponse } from 'next/server';
import { bootId, sessionCookieName, challengeCookieName, SESSION_HOURS } from '@/utils/auth';

const CHALLENGE_MINUTES = 15;
const MAX_TAB_SESSIONS = 8; // per browser; the oldest are dropped so the Cookie header cannot grow without limit

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict' as const,
  path: '/',
  // no maxAge: the cookie disappears when the browser is closed
};

const sign = (payload: object, audience: string, expiresIn: string) =>
  jwt.sign(payload, process.env.JWT_SECRET!, { algorithm: 'HS256', audience, expiresIn: expiresIn as any });

// actorId: only for "View as" — the platform admin who switched this tab into one of their test accounts
export function setSessionCookie(req: NextRequest | Request, response: NextResponse, user: { id: string; role: string }, tab: string, actorId?: string) {
  pruneTabCookies(req, response, tab);
  const token = sign({ sub: user.id, role: user.role, tab, boot: bootId(), ...(actorId ? { act: actorId } : {}) }, 'session', `${SESSION_HOURS}h`);
  response.cookies.set(sessionCookieName(tab), token, cookieOptions);
  response.cookies.delete(challengeCookieName(tab));
  return response;
}

export function setChallengeCookie(response: NextResponse, userId: string, tab: string) {
  const token = sign({ sub: userId, tab, boot: bootId() }, '2step', `${CHALLENGE_MINUTES}m`);
  response.cookies.set(challengeCookieName(tab), token, cookieOptions);
  return response;
}

export function clearTabCookies(response: NextResponse, tab: string | null) {
  if (tab) {
    response.cookies.delete(sessionCookieName(tab));
    response.cookies.delete(challengeCookieName(tab));
  }
  response.cookies.delete('token'); // the old whole-browser cookie from before per-tab sessions
  return response;
}

// Removes cookies of other tabs that can no longer work (expired / earlier server run / tampered),
// and the oldest ones if there are still too many.
function pruneTabCookies(req: NextRequest | Request, response: NextResponse, keepTab: string) {
  const raw = req.headers.get('cookie') ?? '';
  const live: { name: string; iat: number }[] = [];
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const name = part.slice(0, i).trim();
    if (!/^(sid|pre)_/.test(name) || name.endsWith(`_${keepTab}`)) continue;
    try {
      const p = jwt.verify(decodeURIComponent(part.slice(i + 1).trim()), process.env.JWT_SECRET!, { algorithms: ['HS256'] }) as jwt.JwtPayload;
      if (p.boot !== bootId()) throw new Error('old run');
      if (name.startsWith('sid_')) live.push({ name, iat: Number(p.iat) || 0 });
    } catch {
      response.cookies.delete(name);
    }
  }
  live.sort((a, b) => a.iat - b.iat);
  for (const c of live.slice(0, Math.max(0, live.length - (MAX_TAB_SESSIONS - 1)))) response.cookies.delete(c.name);
  response.cookies.delete('token');
}

// Looks a user up by email ignoring case. Old accounts may have mixed-case emails; an exact match wins if both exist.
export async function findUserByEmail(conn: any, email: string, rawEmail?: string) {
  const [rows]: any = await conn.execute(
    `SELECT id, name, email, role, status, password_hash, email_verified_at, two_step_exempt, failed_logins, sandbox_owner_id,
            locked_until > NOW() AS locked, GREATEST(0, TIMESTAMPDIFF(SECOND, NOW(), locked_until)) AS locked_for
       FROM users WHERE LOWER(email) = ? ORDER BY (email = ?) DESC LIMIT 1`,
    [email, rawEmail ?? email]);
  return rows[0] ?? null;
}

export async function findUserById(conn: any, id: string) {
  const [rows]: any = await conn.execute(
    `SELECT id, name, email, role, status, email_verified_at FROM users WHERE id = ?`, [id]);
  return rows[0] ?? null;
}

// The account status set by admins (migration 002). Returns a message when the account may not log in.
export function statusBlock(status: string | null | undefined): string | null {
  switch (status) {
    case 'pending': return 'Your account is waiting for an admin to approve it.';
    case 'rejected': return 'This account request was not approved.';
    case 'disabled': return 'This account has been disabled. Contact an admin.';
    default: return null;
  }
}
