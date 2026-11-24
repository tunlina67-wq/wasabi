// app/api/schools/[orgId]/roster/route.ts   — NEW file
// POST { csv } — a school admin (any rows) or a school teacher (student rows only) uploads a list.
// Columns (header row required): name, email, student_no, role, password (optional)
//   role: student (default) | teacher | admin (school admin only) | admin+teacher      — staff roles: school admins only
//   • email already has an account          → joins the school now (if the account type fits the role)
//   • no account, password given            → an account is created with that password and joins now
//                                              (the person still verifies their email with a code at first login)
//   • no account, no password, STAFF row    → a staff account is created and a one-time "set your password" link is emailed
//   • no account, no password, STUDENT row  → the email is pre-approved: signing up with it later joins the school automatically
// Everything added here exists only inside THIS school.
import bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { parseCsv } from '@/utils/csv';
import { isValidEmail, normalizeEmail } from '@/utils/email';
import { addMember, membershipOf, seatsOf } from '@/utils/schools';
import { audit } from '@/utils/audit';
import { addStaff } from '@/utils/staff';
import { appUrl } from '@/utils/invites';
import { sendMail, runInBackground } from '@/utils/mailer';

// what a "role" cell may say → [role stored on the list, school admin?, teacher?]
const ROLE_CELL: Record<string, ['student' | 'teacher' | 'admin' | 'admin_teacher', boolean, boolean]> = {
  student: ['student', false, false], teacher: ['teacher', false, true],
  admin: ['admin', true, false], school_admin: ['admin', true, false],
  'admin+teacher': ['admin_teacher', true, true], admin_teacher: ['admin_teacher', true, true], 'teacher+admin': ['admin_teacher', true, true],
};

type Ctx = { params: Promise<{ orgId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const MAX_ROWS = 500;
const MAX_CSV_BYTES = 1024 * 1024;

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const { orgId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const csv = typeof body.csv === 'string' ? body.csv : '';
  if (!csv.trim()) return bad('The file is empty');
  if (Buffer.byteLength(csv) > MAX_CSV_BYTES) return bad('The file is larger than 1 MB');

  const { headers, rows } = parseCsv(csv);
  if (!headers.includes('email') || !headers.includes('name')) return bad('The first row must name the columns: name, email, student_no, role, password');
  if (rows.length === 0) return bad('No rows found under the header');
  if (rows.length > MAX_ROWS) return bad(`At most ${MAX_ROWS} rows per upload`);

  const conn = await getConnection();
  try {
    const [orgs]: any = await conn.execute(`SELECT id, name, status FROM organizations WHERE id = ?`, [orgId]);
    if (!orgs[0]) return bad('School not found', 404);
    if (orgs[0].status !== 'active') return bad('The school is not active yet', 409);
    const m = await membershipOf(conn, orgId, user.id);
    const isAdmin = user.role === 'admin' || (m?.status === 'active' && m.isAdmin);
    const isTeacher = m?.status === 'active' && m.isTeacher;
    if (!isAdmin && !isTeacher) return bad('Only school admins and teachers can upload a list', 403);

    const seats = await seatsOf(conn, orgId);
    let freeSeats = seats.max === null ? Infinity : Math.max(0, seats.max - seats.used);
    const result = { joined: 0, created: 0, invited: 0, preApproved: 0, skipped: [] as { row: number; email: string; reason: string }[] };
    const mails: { to: string; subject: string; text: string }[] = [];
    const site = appUrl(req);
    const seen = new Set<string>();

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const line = i + 2; // +1 for the header, +1 because people count from 1
      const email = normalizeEmail(r.email);
      const name = (r.name ?? '').slice(0, 255);
      const studentNo = (r.student_no ?? r.student_id ?? '').slice(0, 30) || null;
      const cell = ROLE_CELL[(r.role || 'student').toLowerCase().replace(/\s+/g, '')];
      const password = r.password ?? '';
      const skip = (reason: string) => result.skipped.push({ row: line, email: r.email ?? '', reason });

      if (!isValidEmail(email)) { skip('not a valid email'); continue; }
      if (seen.has(email)) { skip('listed twice'); continue; }
      seen.add(email);
      if (!name) { skip('name is missing'); continue; }
      if (!cell) { skip('role must be student, teacher, admin or admin+teacher'); continue; }
      const [role, rowAdmin, rowTeacher] = cell;
      const staff = role !== 'student';
      if (staff && !isAdmin) { skip('only school admins can add staff'); continue; }
      if (password && (password.length < 8 || Buffer.byteLength(password) > 72)) { skip('password must be 8 to 72 characters'); continue; }

      await conn.execute(
        `INSERT INTO org_roster (org_id, email, name, student_no, member_role, uploaded_by) VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE name = VALUES(name), student_no = VALUES(student_no), member_role = VALUES(member_role),
                                 uploaded_by = VALUES(uploaded_by)`,
        [orgId, email, name, studentNo, role, user.id]);

      const [existing]: any = await conn.execute(`SELECT id, role FROM users WHERE LOWER(email) = ?`, [email]);
      let accountId: string | null = existing[0]?.id ?? null;

      // staff: same path as the "Add staff" form (existing account joins; new person gets an invitation)
      if (staff && !password) {
        const res = await addStaff(conn, { orgId, orgName: orgs[0].name, name, email, isAdmin: rowAdmin, isTeacher: rowTeacher, actorId: user.id, site, via: 'roster' });
        if (!res.ok) { skip(res.error); continue; }
        await conn.execute(`UPDATE org_roster SET claimed_by = ?, claimed_at = NOW() WHERE org_id = ? AND email = ?`, [res.userId, orgId, email]);
        mails.push(res.mail);
        if (res.isNew || res.invited) result.invited++; else result.joined++; // an existing teacher joins only when they accept
        continue;
      }

      if (accountId) {
        const fits = role === 'student' ? existing[0].role === 'student' : existing[0].role !== 'student';
        if (!fits) { skip(`an existing ${existing[0].role} account uses this email`); continue; }
        const [mem]: any = await conn.execute(`SELECT status FROM org_members WHERE org_id = ? AND user_id = ?`, [orgId, accountId]);
        if (mem[0]?.status === 'active') { skip('already a member'); continue; }
      } else if (password) {
        accountId = randomUUID();
        await conn.execute(
          `INSERT INTO users (id, name, email, password_hash, role, status, email_verified_at, two_step_exempt)
           VALUES (?, ?, ?, ?, ?, 'active', NULL, 0)`,
          [accountId, name, email, await bcrypt.hash(password, 10), staff ? 'teacher' : 'student']);
        result.created++;
      } else {
        result.preApproved++;
        continue;
      }

      if (role === 'student') {
        if (freeSeats <= 0) { skip('no student seats left in the plan (kept on the list)'); continue; }
        freeSeats--;
      }
      await addMember(conn, orgId, accountId, {
        isStudent: !staff, isTeacher: rowTeacher, isAdmin: rowAdmin, status: 'active', studentNo: staff ? null : studentNo, via: 'roster', decidedBy: user.id,
      });
      await conn.execute(`UPDATE org_roster SET claimed_by = ?, claimed_at = NOW() WHERE org_id = ? AND email = ?`, [accountId, orgId, email]);
      result.joined++;
    }

    await audit(conn, { id: user.id, role: isAdmin ? 'school_admin' : 'teacher' }, 'school_roster_upload', { type: 'org', id: orgId },
      { rows: rows.length, joined: result.joined, created: result.created, invited: result.invited, preApproved: result.preApproved, skipped: result.skipped.length });
    for (const m of mails) runInBackground(() => sendMail(m), 'roster invite email failed');
    return NextResponse.json({ ok: true, ...result });
  } finally {
    await conn.end();
  }
}
