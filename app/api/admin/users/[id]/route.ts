// app/api/admin/users/[id]/route.ts   — NEW file
//   PATCH { action: 'approve' }                       → let a waiting (or rejected) account in, e.g. an admin sign-up request.
//                                                        Admin requests need a verified email first. The person is emailed.
//         { action: 'reject',  reason }               → turn a waiting teacher down
//         { action: 'disable', reason }               → stop an account from logging in (data is kept)
//         { action: 'enable' }                        → switch a disabled account back on
//         { action: 'set_role', role }                → student | teacher | admin
//         { action: 'edit', name?, email?, studentNo? } → correct a person's details (email: must be free; they are told
//                                                        at the old and the new address)
//         { action: 'set_password', password }        → give them a new password (8+); they are emailed that it changed
//   DELETE                                            → remove an account that has no exam data at all
// Every change and its log entry are saved in ONE transaction. Refusals that matter are logged too.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest, revokeUserSessions } from '@/utils/auth';
import { requireAdmin, isRole } from '@/utils/roles';
import { audit, AUDIT } from '@/utils/audit';
import { sendMail, runInBackground } from '@/utils/mailer';
import bcrypt from 'bcryptjs';
import { isValidEmail, normalizeEmail } from '@/utils/email';
import { cleanStudentNo } from '@/utils/studentNo';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

// a refusal: roll back, say why, and (for the sensitive ones) write it in the audit log
class Refusal extends Error {
  status: number;
  logAs?: string;
  constructor(message: string, status = 400, logAs?: string) { super(message); this.status = status; this.logAs = logAs; }
}

const needReason = (v: unknown): string => {
  const reason = typeof v === 'string' ? v.trim() : '';
  if (reason.length < 3 || reason.length > 255) throw new Refusal('Write a short reason (3 to 255 characters)');
  return reason;
};

// all active admins are locked first, so two admins cannot remove each other at the same moment
async function otherActiveAdmins(conn: any, exceptId: string): Promise<number> {
  const [rows]: any = await conn.execute(`SELECT id FROM users WHERE role = 'admin' AND status = 'active' FOR UPDATE`);
  return rows.filter((r: any) => r.id !== exceptId).length;
}

async function ownsData(conn: any, id: string): Promise<boolean> {
  const [[c]]: any = await conn.execute(`SELECT COUNT(*) AS n FROM courses WHERE teacher_id = ?`, [id]);
  const [[e]]: any = await conn.execute(`SELECT COUNT(*) AS n FROM exams WHERE teacher_id = ?`, [id]);
  return Number(c.n) > 0 || Number(e.n) > 0;
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const session = getUserFromRequest(req);
  if (!session) return bad('Not logged in', 401);
  if (!req.headers.get('content-type')?.includes('application/json')) return bad('JSON only', 415);
  const { id } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }

  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;
    const actor = { id: auth.user.id, role: 'admin' };
    const target = { type: 'user', id };

    try {
      await conn.beginTransaction();
      const [found]: any = await conn.execute(`SELECT id, name, email, role, status, email_verified_at FROM users WHERE id = ? FOR UPDATE`, [id]);
      const u = found[0];
      if (!u) throw new Refusal('User not found', 404);
      let approved: { email: string; name: string; role: string } | null = null;
      const mails: { to: string; subject: string; text: string }[] = []; // sent after saving
      let signOut = false; // their open sessions end (new email or password)
      const self = u.id === auth.user.id;
      const stamp = `status_changed_at = NOW(), status_changed_by = ?`;

      switch (body.action) {
        case 'approve': {
          if (u.status !== 'pending' && u.status !== 'rejected') throw new Refusal('Only a waiting or rejected account can be approved', 409);
          if (u.role === 'admin' && !u.email_verified_at) {
            throw new Refusal('This person has not verified their email yet. Approve after they enter their code.', 409);
          }
          await conn.execute(`UPDATE users SET status = 'active', status_reason = NULL, ${stamp} WHERE id = ?`, [auth.user.id, id]);
          const action = u.role === 'admin' ? AUDIT.ADMIN_APPROVED : u.role === 'teacher' ? AUDIT.TEACHER_APPROVED : AUDIT.USER_ENABLED;
          await audit(conn, actor, action, target, { email: u.email, name: u.name, role: u.role, from: u.status });
          approved = { email: u.email, name: u.name, role: u.role };
          break;
        }
        case 'reject': {
          const reason = needReason(body.reason);
          if (u.status !== 'pending') throw new Refusal('Only a waiting account can be rejected', 409);
          await conn.execute(`UPDATE users SET status = 'rejected', status_reason = ?, ${stamp} WHERE id = ?`, [reason, auth.user.id, id]);
          await audit(conn, actor, u.role === 'admin' ? AUDIT.ADMIN_REJECTED : AUDIT.TEACHER_REJECTED, target, { email: u.email, name: u.name, role: u.role, reason });
          break;
        }
        case 'disable': {
          const reason = needReason(body.reason);
          if (self) throw new Refusal('You cannot disable your own account', 400, 'disable_self');
          if (u.status !== 'active') throw new Refusal('Only an active account can be disabled', 409);
          if (u.role === 'admin' && (await otherActiveAdmins(conn, u.id)) < 1) throw new Refusal('This is the last active admin', 409, 'disable_last_admin');
          await conn.execute(`UPDATE users SET status = 'disabled', status_reason = ?, ${stamp} WHERE id = ?`, [reason, auth.user.id, id]);
          await audit(conn, actor, AUDIT.USER_DISABLED, target, { email: u.email, role: u.role, reason });
          break;
        }
        case 'enable': {
          if (u.status !== 'disabled') throw new Refusal('Only a disabled account can be switched back on', 409);
          await conn.execute(`UPDATE users SET status = 'active', status_reason = NULL, ${stamp} WHERE id = ?`, [auth.user.id, id]);
          await audit(conn, actor, AUDIT.USER_ENABLED, target, { email: u.email, role: u.role });
          break;
        }
        case 'set_role': {
          if (!isRole(body.role)) throw new Refusal('Choose a role: student, teacher or admin');
          if (body.role === u.role) throw new Refusal('That is already their role', 409);
          if (self) throw new Refusal('You cannot change your own role', 400, 'role_self');
          if (u.status !== 'active') throw new Refusal('Approve or switch on the account before changing its role', 409);
          if (u.role === 'admin' && (await otherActiveAdmins(conn, u.id)) < 1) throw new Refusal('This is the last active admin', 409, 'role_last_admin');
          if (body.role === 'student' && u.role !== 'student' && (await ownsData(conn, u.id))) {
            throw new Refusal('They own courses or exams. Move or delete those first, or keep them as a teacher', 409);
          }
          await conn.execute(`UPDATE users SET role = ? WHERE id = ?`, [body.role, id]);
          await audit(conn, actor, AUDIT.ROLE_CHANGED, target, { email: u.email, from: u.role, to: body.role });
          break;
        }
        case 'edit': {
          const sets: string[] = []; const args: (string | null)[] = []; const changed: Record<string, unknown> = {};
          if (typeof body.name === 'string') {
            const name = body.name.trim().slice(0, 255);
            if (name.length < 2) throw new Refusal('Enter their name');
            if (name !== u.name) { sets.push('name = ?'); args.push(name); changed.name = { from: u.name, to: name }; }
          }
          if (typeof body.email === 'string') {
            const email = normalizeEmail(body.email);
            if (!isValidEmail(email)) throw new Refusal('Enter a valid email address');
            if (email !== String(u.email).toLowerCase()) {
              const [taken]: any = await conn.execute(`SELECT 1 FROM users WHERE LOWER(email) = ? AND id <> ? LIMIT 1`, [email, id]);
              if (taken.length) throw new Refusal('Another account already uses this email', 409);
              // the new address is taken as checked by the admin: they log in with it from now on
              sets.push('email = ?', 'email_verified_at = NOW()'); args.push(email);
              changed.email = { from: u.email, to: email };
              signOut = true;
              const text = `Hi ${u.name},

A WASABI admin changed the email of your account from ${u.email} to ${email}. Log in with the new address from now on.

If you did not ask for this, reply to this email.`;
              mails.push({ to: u.email, subject: 'Your WASABI email was changed', text }, { to: email, subject: 'Your WASABI email was changed', text });
            }
          }
          if (body.studentNo !== undefined && u.role === 'student') {
            const c = cleanStudentNo(body.studentNo);
            if (!c.ok) throw new Refusal(c.error);
            sets.push('student_no = ?'); args.push(c.value); changed.studentNo = c.value;
          }
          if (!sets.length) throw new Refusal('Nothing to change', 409);
          await conn.execute(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...args, id]);
          await audit(conn, actor, 'user_details_changed', target, { email: u.email, changed });
          break;
        }
        case 'set_password': {
          const pw = typeof body.password === 'string' ? body.password : '';
          if (pw.length < 8 || pw.length > 200) throw new Refusal('The new password needs at least 8 characters');
          if (self) throw new Refusal('Change your own password on your profile page', 400);
          await conn.execute(`UPDATE users SET password_hash = ? WHERE id = ?`, [await bcrypt.hash(pw, 10), id]);
          await audit(conn, actor, 'password_set_by_admin', target, { email: u.email });
          signOut = true;
          mails.push({ to: u.email, subject: 'Your WASABI password was changed',
            text: `Hi ${u.name},

A WASABI admin set a new password for your account. Use the password they gave you to log in.

If you did not ask for this, reply to this email.` });
          break;
        }
        default:
          throw new Refusal('Unknown action');
      }

      await conn.commit();
      if (body.action === 'disable' || body.action === 'set_role' || signOut) revokeUserSessions(id); // takes effect now, not at the next login
      for (const m of mails) runInBackground(() => sendMail(m), 'admin: change email failed');
      if (approved) {
        // best effort: the approval is saved even if the email cannot be sent
        const a = approved;
        runInBackground(() => sendMail({
          to: a.email,
          subject: 'Your Wasabi Exam account was approved',
          text: `Hi ${a.name},\n\nYour ${a.role} account has been approved. You can log in now.`,
        }), 'admin: approval email failed');
      }
      const [after]: any = await conn.execute(
        `SELECT id, name, email, role, status, status_reason, status_changed_at, created_at, email_verified_at IS NOT NULL AS email_verified, student_no
           FROM users WHERE id = ?`, [id]);
      return NextResponse.json({ ok: true, user: after[0] });
    } catch (e: any) {
      await conn.rollback().catch(() => {});
      if (e instanceof Refusal) {
        if (e.logAs) {
          // the refusal itself is evidence: who tried to demote themselves or remove the last admin
          await audit(conn, actor, AUDIT.ADMIN_DENIED, target, { attempted: body?.action, why: e.logAs }).catch(() => {});
        }
        return bad(e.message, e.status);
      }
      console.error('admin: could not change the user', e);
      return bad('Could not save. Nothing was changed.', 500);
    }
  } finally {
    await conn.end();
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const session = getUserFromRequest(req);
  if (!session) return bad('Not logged in', 401);
  const { id } = await params;

  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;
    const actor = { id: auth.user.id, role: 'admin' };
    const target = { type: 'user', id };

    try {
      await conn.beginTransaction();
      const [found]: any = await conn.execute(`SELECT id, name, email, role, status FROM users WHERE id = ? FOR UPDATE`, [id]);
      const u = found[0];
      if (!u) throw new Refusal('User not found', 404);
      if (u.id === auth.user.id) throw new Refusal('You cannot delete your own account', 400, 'delete_self');
      if (u.role === 'admin') throw new Refusal('Change this admin to another role first', 409, 'delete_admin');

      // an account with data: normally disable it (the data is kept). A platform admin may delete a STUDENT anyway
      // with ?force=1: their course places, answers, grades and evidence are deleted with them.
      // A teacher who still owns courses or exams cannot be deleted: move or delete those first (Admin · Courses).
      const force = req.nextUrl.searchParams.get('force') === '1';
      const [[a]]: any = await conn.execute(`SELECT COUNT(*) AS n FROM exam_attempts WHERE student_id = ?`, [id]);
      const [[cs]]: any = await conn.execute(`SELECT COUNT(*) AS n FROM course_students WHERE student_id = ?`, [id]);
      if (await ownsData(conn, id)) {
        throw new Refusal('This teacher still owns courses or exams. Move or delete them first (Admin · Courses), or disable the account.', 409);
      }
      if ((Number(a.n) > 0 || Number(cs.n) > 0) && !force) {
        return NextResponse.json({
          error: `This student has ${a.n} exam attempt(s) in ${cs.n} course(s). Deleting removes their answers, grades and evidence for good. Confirm to delete anyway, or disable the account instead.`,
          needsForce: true,
        }, { status: 409 });
      }

      await conn.execute(`DELETE FROM course_students WHERE student_id = ?`, [id]); // the only link without automatic delete
      await conn.execute(`DELETE FROM users WHERE id = ?`, [id]);
      await audit(conn, actor, AUDIT.USER_DELETED, target,
        { email: u.email, name: u.name, role: u.role, status: u.status, attemptsDeleted: Number(a.n), forced: force || undefined });
      await conn.commit();
      revokeUserSessions(id); // a deleted account is logged out everywhere at once
      return NextResponse.json({ ok: true });
    } catch (e: any) {
      await conn.rollback().catch(() => {});
      if (e instanceof Refusal) {
        if (e.logAs) await audit(conn, actor, AUDIT.ADMIN_DENIED, target, { attempted: 'delete', why: e.logAs }).catch(() => {});
        return bad(e.message, e.status);
      }
      // something else in the database still points at this user: nothing was deleted
      if (e?.code === 'ER_ROW_IS_REFERENCED_2' || e?.errno === 1451) return bad('Other records still use this account. Disable it instead', 409);
      console.error('admin: could not delete the user', e);
      return bad('Could not delete. Nothing was changed.', 500);
    }
  } finally {
    await conn.end();
  }
}
