// app/api/signup/route.ts
// POST { name, email, password, role, studentNo }   (header X-Tab-Id required; studentNo is required for students)
// Creates an UNVERIFIED account, emails a 6-digit code and starts the code step for this tab (same as login).
// No session here: the user is logged in only after /api/verify-email accepts the code.
// role 'admin' is a REQUEST: the account starts as 'pending' and an active admin must approve it on /admin/users.
// Schools do NOT sign up here: they send an enquiry (/contact, /api/contact) and the WASABI team creates the school.
import { NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import { normalizeEmail, isValidEmail, domainAcceptsMail } from '@/utils/email';
import { issueVerificationCode } from '@/utils/emailVerification';
import { getTabId } from '@/utils/auth';
import { setChallengeCookie } from '@/utils/session';
import { PROTOTYPE } from '@/utils/plans';
import { cleanStudentNo } from '@/utils/studentNo';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
// prototype: no admin requests from sign-up (the admin comes from scripts/seed.js)
const SIGNUP_ROLES = PROTOTYPE ? ['student', 'teacher'] : ['student', 'teacher', 'admin'];

export async function POST(request: Request) {
  const tab = getTabId(request);
  if (!tab) return bad('Please reload the page and try again.');

  let body: any;
  try { body = await request.json(); } catch { return bad('Invalid request'); }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = normalizeEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';
  const role = body.role;

  if (!name || !email || !password || !role) return bad('Missing required fields');
  if (name.length > 255) return bad('Name is too long');
  if (!isValidEmail(email)) return bad('Enter a valid email address');
  if (password.length < 8 || Buffer.byteLength(password) > 72) return bad('The password needs 8 to 72 characters');
  if (role === 'organization') return bad('Schools are set up by our team. Please use "Contact us for your school".');
  if (!SIGNUP_ROLES.includes(role)) return bad('Choose student or teacher');
  // students: the student ID is required
  let studentNo: string | null = null;
  if (role === 'student') {
    const no = cleanStudentNo(body.studentNo);
    if (!no.ok) return bad(no.error);
    studentNo = no.value;
  }
  if (!(await domainAcceptsMail(email))) return bad('That email domain cannot receive mail. Check the address for typos.');

  const connection = await getConnection();
  try {
    const [existing]: any = await connection.execute(
      'SELECT id, email_verified_at FROM users WHERE LOWER(email) = ?', [email]);
    if (existing.length > 0) {
      return bad(existing[0].email_verified_at
        ? 'Email already registered'
        : 'This email is registered but not verified yet. Log in to get a new code.', 409);
    }

    const id = randomUUID();
    const passwordHash = await bcrypt.hash(password, 10);
    try {
      await connection.execute(
        `INSERT INTO users (id, name, email, password_hash, role, status, email_verified_at, two_step_exempt, student_no)
         VALUES (?, ?, ?, ?, ?, ?, NULL, 0, ?)`,
        [id, name, email, passwordHash, role, role === 'admin' ? 'pending' : 'active', studentNo]);
    } catch (e: any) {
      if (e?.code === 'ER_DUP_ENTRY') return bad('Email already registered', 409);
      throw e;
    }

    let notice = `We sent a 6-digit code to ${email}.`;
    try {
      await issueVerificationCode(connection, { id, email, name });
    } catch (e) {
      console.error('signup: could not send the verification email', e);
      notice = 'Your account was created, but the email could not be sent. Press "Send a new code".';
    }

    return setChallengeCookie(NextResponse.json({ twoStep: true, email, notice }, { status: 201 }), id, tab);
  } catch (error) {
    console.error('signup failed', error);
    return bad('Could not sign up. Please try again.', 500);
  } finally {
    await connection.end();
  }
}
