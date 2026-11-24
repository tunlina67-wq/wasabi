// utils/invites.ts   — NEW file
// One-time "set your password" links for school admins created by the WASABI team.
// The link holds a random secret; only its SHA-256 hash is stored. Valid for INVITE_DAYS, works once.
import crypto from 'crypto';

export const INVITE_DAYS = 7;

export const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

export async function createInvite(conn: any, i: { userId: string; orgId: string | null; createdBy: string }): Promise<string> {
  // an older unused link for the same person stops working
  await conn.execute(`UPDATE invite_tokens SET used_at = NOW() WHERE user_id = ? AND used_at IS NULL`, [i.userId]);
  const token = crypto.randomBytes(32).toString('base64url');
  await conn.execute(
    `INSERT INTO invite_tokens (token_hash, user_id, org_id, created_by, expires_at)
     VALUES (?, ?, ?, ?, NOW() + INTERVAL ${INVITE_DAYS} DAY)`,
    [hashToken(token), i.userId, i.orgId, i.createdBy]);
  return token;
}

// The site address used in emailed links. Set APP_URL in production (e.g. https://exam.example.com):
// the request's own Host header could be forged, and a link in an email must never point somewhere else.
export function appUrl(req: Request): string {
  const fromEnv = process.env.APP_URL?.replace(/\/+$/, '');
  if (fromEnv) return fromEnv;
  if (process.env.NODE_ENV === 'production') throw new Error('APP_URL is not set');
  return new URL(req.url).origin; // development only
}
