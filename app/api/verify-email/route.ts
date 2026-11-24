// app/api/verify-email/route.ts
// POST { code }   — the second step of login / sign-up.
// Works only in the tab whose password step succeeded (pre_<tab> cookie), so the code alone never logs anyone in.
// On success: the email is marked verified and this tab gets its session.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getTabId, verifyTabToken, challengeCookieName } from '@/utils/auth';
import { findUserById, setSessionCookie, statusBlock } from '@/utils/session';
import { checkVerificationCode, VERIFY_MESSAGES } from '@/utils/emailVerification';
import { claimRoster } from '@/utils/schools';
import { rememberDevice } from '@/utils/trustedDevice';

const bad = (error: string, status = 400, extra: object = {}) => NextResponse.json({ error, ...extra }, { status });
const EXPIRED = () => bad('This login step has expired. Please log in again.', 400, { restart: true });

export async function POST(request: NextRequest) {
  const tab = getTabId(request);
  const challenge = verifyTabToken(request, '2step');
  if (!tab || !challenge) return EXPIRED();

  let body: any;
  try { body = await request.json(); } catch { return bad('Invalid request'); }
  const code = typeof body.code === 'string' ? body.code.replace(/\s/g, '') : '';
  if (!/^\d{6}$/.test(code)) return bad('Enter the 6-digit code from the email');

  const connection = await getConnection();
  try {
    const user = await findUserById(connection, String(challenge.sub));
    if (!user) return EXPIRED();
    const blocked = statusBlock(user.status);
    if (blocked && user.status !== 'pending') return bad(blocked, 403);

    const result = await checkVerificationCode(connection, user.id, code);
    if (result !== 'ok') return bad(VERIFY_MESSAGES[result], result === 'too_many' ? 429 : 400);

    // the email is proven now: join every school whose uploaded list has it (never blocks the login)
    await claimRoster(connection, user).catch((e) => console.error('verify-email: roster claim failed', e));

    if (user.status === 'pending') {
      // the email is verified now, but an admin request is not a login: wait for approval
      const res = NextResponse.json({
        pendingApproval: true,
        message: 'Your email is verified. An admin must approve your account before you can log in. You will get an email when that happens.',
      });
      res.cookies.delete(challengeCookieName(tab));
      return res;
    }

    const res = setSessionCookie(request, NextResponse.json({ success: true, role: user.role }), user, tab);
    // "Remember this device": next time on this browser the password is enough (30 days)
    if (body.remember === true) await rememberDevice(connection, request, res, user.id);
    return res;
  } catch (error) {
    console.error('verify-email failed', error);
    return bad('Could not verify. Please try again.', 500);
  } finally {
    await connection.end();
  }
}
