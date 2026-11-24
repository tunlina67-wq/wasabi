// app/api/verify-email/resend/route.ts
// POST — emails a new code for the login / sign-up in progress in this tab (at most once per minute).
// Needs the pre_<tab> cookie from a correct password, so it cannot be used to send mail to arbitrary addresses.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { verifyTabToken } from '@/utils/auth';
import { findUserById } from '@/utils/session';
import { issueVerificationCode } from '@/utils/emailVerification';

export async function POST(request: NextRequest) {
  const challenge = verifyTabToken(request, '2step');
  if (!challenge) {
    return NextResponse.json({ error: 'This login step has expired. Please log in again.', restart: true }, { status: 400 });
  }

  const connection = await getConnection();
  try {
    const user = await findUserById(connection, String(challenge.sub));
    if (!user) return NextResponse.json({ error: 'Please log in again.', restart: true }, { status: 400 });

    const r = await issueVerificationCode(connection, { id: user.id, email: user.email, name: user.name });
    if (!r.sent) {
      return NextResponse.json({ error: `Please wait ${r.retryAfter}s before asking for another code.`, retryAfter: r.retryAfter }, { status: 429 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('verify-email/resend failed', error);
    return NextResponse.json({ error: 'Could not send the email. Please try again shortly.' }, { status: 500 });
  } finally {
    await connection.end();
  }
}
