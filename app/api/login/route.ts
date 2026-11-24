// app/api/login/route.ts
// POST { email, password }   (header X-Tab-Id required: the session belongs to that tab only)
//   → 200 { success, role } + session cookie   for exempt old accounts (two_step_exempt = 1, email verified)
//   → 200 { twoStep, email, notice }           otherwise: a 6-digit code is emailed, then POST /api/verify-email
//   → 401 wrong email / password, 423 locked after too many wrong passwords, 403 account not active
import { NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import bcrypt from 'bcryptjs';
import { normalizeEmail } from '@/utils/email';
import { getTabId } from '@/utils/auth';
import { findUserByEmail, setSessionCookie, setChallengeCookie, statusBlock } from '@/utils/session';
import { issueVerificationCode } from '@/utils/emailVerification';
import { isTrustedDevice } from '@/utils/trustedDevice';

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
const INVALID = () => NextResponse.json({ error: 'Invalid email or password' }, { status: 401 });
// compared against when the email is unknown, so a wrong email takes as long as a wrong password
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);
const lockedMsg = (seconds: number) =>
  NextResponse.json({ error: `Too many wrong passwords. Try again in ${Math.max(1, Math.ceil(seconds / 60))} minute(s).` }, { status: 423 });

export async function POST(request: Request) {
  const tab = getTabId(request);
  if (!tab) return NextResponse.json({ error: 'Please reload the page and try again.' }, { status: 400 });

  let body: any;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }); }

  const rawEmail = typeof body.email === 'string' ? body.email.trim() : '';
  const email = normalizeEmail(rawEmail);
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || !password) return NextResponse.json({ error: 'Missing email or password' }, { status: 400 });
  // basic shape only: existing (dummy) accounts may use addresses that a stricter sign-up check would reject
  if (!/^[^\s@]+@[^\s@]+$/.test(email) || password.length > 200) return INVALID();

  const connection = await getConnection();
  try {
    const user = await findUserByEmail(connection, email, rawEmail);
    // admins' test accounts are only reachable through "View as", never with a password
    if (user?.sandbox_owner_id) {
      await bcrypt.compare(password, DUMMY_HASH);
      return INVALID();
    }
    if (!user) {
      await bcrypt.compare(password, DUMMY_HASH);
      return INVALID();
    }
    if (Number(user.locked)) return lockedMsg(Number(user.locked_for));

    if (!(await bcrypt.compare(password, user.password_hash))) {
      // locked_until is set from the OLD counter value, then the counter moves on (resets once the lock starts)
      await connection.execute(
        `UPDATE users SET locked_until = IF(failed_logins + 1 >= ?, NOW() + INTERVAL ${LOCK_MINUTES} MINUTE, locked_until),
                          failed_logins = IF(failed_logins + 1 >= ?, 0, failed_logins + 1)
          WHERE id = ?`, [MAX_FAILS, MAX_FAILS, user.id]);
      if (Number(user.failed_logins) + 1 >= MAX_FAILS) return lockedMsg(LOCK_MINUTES * 60);
      return INVALID();
    }
    if (Number(user.failed_logins) || user.locked_for !== null) {
      await connection.execute(`UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?`, [user.id]);
    }

    // a waiting admin request may still verify its email (code step below), but never gets a session before approval
    const blocked = statusBlock(user.status);
    if (blocked && !(user.status === 'pending' && !user.email_verified_at)) {
      return NextResponse.json({ error: blocked }, { status: 403 });
    }

    // old dummy accounts (exempt + verified) keep the one-step login; so does a browser this person told to remember
    // (after an emailed code, for 30 days). Everyone else gets an emailed code.
    if (user.email_verified_at && (Number(user.two_step_exempt) || await isTrustedDevice(connection, request, user.id))) {
      return setSessionCookie(request, NextResponse.json({ success: true, role: user.role }), user, tab);
    }

    const what = user.email_verified_at ? 'your login code' : 'a code to verify your email';
    let notice = `We sent ${what} to ${user.email}.`;
    try {
      const r = await issueVerificationCode(connection, { id: user.id, email: user.email, name: user.name });
      if (!r.sent) notice = `Enter the code we just sent to ${user.email}. (A new one can be sent in ${r.retryAfter}s.)`;
    } catch (e) {
      console.error('login: could not send the code email', e);
      notice = 'We could not send the email right now. Press "Send a new code" in a moment.';
    }
    return setChallengeCookie(NextResponse.json({ twoStep: true, email: user.email, notice }), user.id, tab);
  } catch (error) {
    console.error('login failed', error);
    return NextResponse.json({ error: 'Could not log in. Please try again.' }, { status: 500 });
  } finally {
    await connection.end();
  }
}
