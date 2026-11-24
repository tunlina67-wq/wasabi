// utils/auth.ts
// Login sessions are bound to ONE browser tab and to ONE run of the server:
//
//  • Tab:    every tab makes a random id (sessionStorage, see utils/tabSession.ts) and sends it in the X-Tab-Id header.
//            The login cookie is named after that id (sid_<tab>) and the token inside repeats it. A link pasted into a
//            new tab / window / browser has a new (or no) tab id, so there is no session there: the user must log in.
//  • Server: every token carries the id of the server run that issued it (bootId). When the server stops and starts
//            again a new id is made, so every earlier token stops working and everyone must log in again.
//            (This assumes ONE long-running server process, e.g. `next start`. On serverless / several instances
//             each instance has its own id, so users would be logged out at random.)
//  • Time:   tokens expire after SESSION_HOURS, and the cookies have no max-age, so closing the browser removes them.
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { NextRequest } from 'next/server';

export type Role = 'student' | 'teacher' | 'admin';
// actorId: set when a platform admin is using "View as" (this session is their test account; actorId is the admin)
export interface SessionUser { id: string; role: Role; actorId?: string }

export const TAB_HEADER = 'x-tab-id';
export const SESSION_HOURS = 8;
const TAB_RE = /^[A-Za-z0-9_-]{16,64}$/;

export const sessionCookieName = (tab: string) => `sid_${tab}`;
export const challengeCookieName = (tab: string) => `pre_${tab}`;

// kept on globalThis so a dev hot-reload does not log everyone out; a real restart makes a new one.
// On Vercel (many short-lived instances) the deployment id is used instead: the same for every instance of one
// deployment, so a new deploy logs everyone out (like a restart) but instances don't log each other's users out.
export function bootId(): string {
  const g = globalThis as any;
  if (!g.__wasabiBootId) {
    g.__wasabiBootId = process.env.BOOT_ID || process.env.VERCEL_DEPLOYMENT_ID || crypto.randomBytes(16).toString('hex');
  }
  return g.__wasabiBootId;
}

export function getTabId(req: NextRequest | Request): string | null {
  const tab = req.headers.get(TAB_HEADER);
  return tab && TAB_RE.test(tab) ? tab : null;
}

function readCookie(req: NextRequest | Request, name: string): string | undefined {
  if ('cookies' in req && typeof (req as NextRequest).cookies?.get === 'function') {
    return (req as NextRequest).cookies.get(name)?.value;
  }
  const raw = req.headers.get('cookie') ?? '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

// Verifies a token of the given kind ('session' or '2step') for this tab and this server run.
export function verifyTabToken(req: NextRequest | Request, kind: 'session' | '2step'): jwt.JwtPayload | null {
  const tab = getTabId(req);
  if (!tab) return null;
  const token = readCookie(req, kind === 'session' ? sessionCookieName(tab) : challengeCookieName(tab));
  if (!token) return null;
  try {
    const p = jwt.verify(token, process.env.JWT_SECRET!, { algorithms: ['HS256'], audience: kind }) as jwt.JwtPayload;
    if (p.tab !== tab || p.boot !== bootId() || !p.sub) return null;
    return p;
  } catch {
    return null; // expired, from an earlier server run, or tampered with
  }
}

// "Log this person out everywhere, now": sessions issued before this moment stop working at once (not after 8 hours).
// Used when an account is closed, disabled, deleted, or its role changes. Kept in memory like bootId (one server process);
// a restart logs everyone out anyway.
function revoked(): Map<string, number> {
  const g = globalThis as any;
  if (!g.__wasabiRevoked) g.__wasabiRevoked = new Map<string, number>();
  return g.__wasabiRevoked;
}
export function revokeUserSessions(userId: string) {
  revoked().set(String(userId), Math.floor(Date.now() / 1000));
}

export function getUserFromRequest(req: NextRequest): SessionUser | null {
  const p = verifyTabToken(req, 'session');
  if (!p || !p.role) return null;
  const cut = revoked().get(String(p.sub));
  if (cut !== undefined && Number(p.iat ?? 0) <= cut) return null;
  // a "View as" session dies with the admin's: disabling or logging out the admin ends it too
  if (p.act) {
    const actCut = revoked().get(String(p.act));
    if (actCut !== undefined && Number(p.iat ?? 0) <= actCut) return null;
  }
  return { id: String(p.sub), role: p.role as Role, ...(p.act ? { actorId: String(p.act) } : {}) };
}
