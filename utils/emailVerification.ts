// utils/emailVerification.ts   — NEW file
// 6-digit email codes. One live code per user (table email_verifications), stored only as an HMAC.
// All times are compared inside the database (NOW()), so server / database clock differences do not matter.
import crypto from 'crypto';
import { sendMail } from '@/utils/mailer';

export const CODE_TTL_MINUTES = 15;
export const RESEND_COOLDOWN_SECONDS = 60;
export const MAX_ATTEMPTS = 5;

const hashCode = (userId: string, code: string) =>
  crypto.createHmac('sha256', process.env.JWT_SECRET!).update(`email-verify:${userId}:${code}`).digest('hex');

export type IssueResult = { sent: true } | { sent: false; retryAfter: number };

// Creates a new code and emails it, unless one was sent less than RESEND_COOLDOWN_SECONDS ago.
// Throws if the email could not be sent (the code is removed again, so the user can retry at once).
export async function issueVerificationCode(conn: any, user: { id: string; email: string; name?: string }): Promise<IssueResult> {
  const [rows]: any = await conn.execute(
    `SELECT TIMESTAMPDIFF(SECOND, sent_at, NOW()) AS age FROM email_verifications WHERE user_id = ?`, [user.id]);
  if (rows[0] && Number(rows[0].age) < RESEND_COOLDOWN_SECONDS) {
    return { sent: false, retryAfter: RESEND_COOLDOWN_SECONDS - Math.max(0, Number(rows[0].age)) };
  }

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await conn.execute(
    `REPLACE INTO email_verifications (user_id, code_hash, expires_at, attempts, sent_at)
     VALUES (?, ?, NOW() + INTERVAL ${CODE_TTL_MINUTES} MINUTE, 0, NOW())`,
    [user.id, hashCode(user.id, code)]);

  const hello = user.name ? `Hi ${user.name},\n\n` : '';
  try {
    await sendMail({
      to: user.email,
      subject: `Your verification code: ${code}`,
      text: `${hello}Your Wasabi Exam verification code is ${code}\n\nIt expires in ${CODE_TTL_MINUTES} minutes. If you did not try to sign up or log in, you can ignore this email.`,
      html: `<p>${user.name ? `Hi ${escapeHtml(user.name)},` : 'Hello,'}</p>
             <p>Your Wasabi Exam verification code is</p>
             <p style="font-size:28px;font-weight:bold;letter-spacing:6px">${code}</p>
             <p>It expires in ${CODE_TTL_MINUTES} minutes. If you did not try to sign up or log in, you can ignore this email.</p>`,
    });
  } catch (e) {
    await conn.execute(`DELETE FROM email_verifications WHERE user_id = ?`, [user.id]).catch(() => {});
    throw e;
  }
  return { sent: true };
}

export type VerifyResult = 'ok' | 'invalid' | 'expired' | 'too_many';

// Checks a code. On success marks the email verified and removes the code.
export async function checkVerificationCode(conn: any, userId: string, code: string): Promise<VerifyResult> {
  // use up one attempt first (atomically), so parallel guesses cannot get past MAX_ATTEMPTS
  const [upd]: any = await conn.execute(
    `UPDATE email_verifications SET attempts = attempts + 1 WHERE user_id = ? AND attempts < ? AND expires_at > NOW()`,
    [userId, MAX_ATTEMPTS]);
  if (upd.affectedRows === 0) {
    const [rows]: any = await conn.execute(
      `SELECT attempts, expires_at > NOW() AS live FROM email_verifications WHERE user_id = ?`, [userId]);
    const r = rows[0];
    if (!r || !Number(r.live)) return 'expired';
    return 'too_many';
  }

  const [rows]: any = await conn.execute(`SELECT code_hash, attempts FROM email_verifications WHERE user_id = ?`, [userId]);
  const r = rows[0];
  if (!r) return 'expired';
  const a = Buffer.from(String(r.code_hash), 'hex');
  const b = Buffer.from(hashCode(userId, code), 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return Number(r.attempts) >= MAX_ATTEMPTS ? 'too_many' : 'invalid';
  }

  await conn.execute(`UPDATE users SET email_verified_at = NOW() WHERE id = ? AND email_verified_at IS NULL`, [userId]);
  await conn.execute(`DELETE FROM email_verifications WHERE user_id = ?`, [userId]);
  return 'ok';
}

export const VERIFY_MESSAGES: Record<Exclude<VerifyResult, 'ok'>, string> = {
  invalid: 'That code is not right. Check the email and try again.',
  expired: 'That code has expired. Press "Send a new code".',
  too_many: 'Too many wrong tries. Press "Send a new code".',
};

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
