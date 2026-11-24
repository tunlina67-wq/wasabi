// utils/staff.ts   — NEW file
// Adds one STAFF person (school admin and/or teacher) to ONE school. Used by:
//   • the WASABI team when creating a school (its first admins)
//   • a school admin's "Add staff" form and the staff rows of an uploaded list
// The person's powers come only from their row in org_members for THIS school: nothing about their account,
// their own courses, or other schools changes.
//   email unknown       → a new staff account is created with no usable password + a one-time "set your password" link
//   staff account found → INVITED: they are asked (bell + email) and join only when they accept
//                         (already active in this school → only the roles change)
//   student account     → refused: a student account cannot be school staff
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { addMember } from '@/utils/schools';
import { createInvite, INVITE_DAYS } from '@/utils/invites';
import { notify } from '@/utils/notify';

export type StaffResult =
  | { ok: true; userId: string; isNew: boolean; invited?: boolean; mail: { to: string; subject: string; text: string } }
  | { ok: false; error: string };

export async function addStaff(conn: any, s: {
  orgId: string; orgName: string; name: string; email: string; isAdmin: boolean; isTeacher: boolean;
  actorId: string; site: string; via?: 'added' | 'roster';
}): Promise<StaffResult> {
  if (!s.isAdmin && !s.isTeacher) return { ok: false, error: 'Choose school admin and/or teacher' };
  const [found]: any = await conn.execute(`SELECT id, role, name, status, status_reason FROM users WHERE LOWER(email) = ?`, [s.email]);
  const roleText = [s.isAdmin && 'school admin', s.isTeacher && 'teacher'].filter(Boolean).join(' and ');

  if (found[0]) {
    if (found[0].role === 'student') return { ok: false, error: `${s.email} is a student account and cannot be school staff` };
    if (found[0].status !== 'active') {
      // an account closed only because a school removed this person is opened again; any other block stays (platform admin decides)
      if (found[0].status === 'disabled' && String(found[0].status_reason ?? '').startsWith('Removed from ')) {
        await conn.execute(
          `UPDATE users SET status = 'active', status_reason = NULL, status_changed_at = NOW(), status_changed_by = ? WHERE id = ?`,
          [s.actorId, found[0].id]);
      } else {
        return { ok: false, error: `${s.email} cannot be added: that account is ${found[0].status}. Contact the WASABI team.` };
      }
    }
    const [[mem]]: any = await conn.execute(`SELECT status FROM org_members WHERE org_id = ? AND user_id = ?`, [s.orgId, found[0].id]);
    const already = mem?.status === 'active';
    await addMember(conn, s.orgId, found[0].id, {
      isAdmin: s.isAdmin, isTeacher: s.isTeacher, status: already ? 'active' : 'invited', via: s.via ?? 'added', decidedBy: s.actorId,
    });
    if (!already) {
      // the bell (the email below says the same)
      await notify(conn, found[0].id, {
        type: 'school_invite', title: `${s.orgName} invites you as ${roleText}`,
        body: 'Accept or decline on your dashboard. Your own courses and plan are not affected.', link: '/teacher/dashboard',
      }, { email: false }).catch(() => {});
    }
    return {
      ok: true, userId: found[0].id, isNew: false, invited: !already,
      mail: { to: s.email, subject: already ? `Your roles in ${s.orgName} changed` : `${s.orgName} invites you on WASABI`,
        text: already
          ? `Hi ${found[0].name},\n\nYou are now ${roleText} in ${s.orgName}.\n`
          : `Hi ${found[0].name},\n\n${s.orgName} invites you to join as ${roleText}. Log in at ${s.site}/login and accept or decline it on your dashboard.\n`
            + `Your own courses and plan are not affected: the school appears as a separate part of your account.` },
    };
  }

  const userId = crypto.randomUUID();
  const unusable = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10); // nobody knows it: they set their own
  await conn.execute(
    `INSERT INTO users (id, name, email, password_hash, role, status, email_verified_at, two_step_exempt)
     VALUES (?, ?, ?, ?, 'teacher', 'active', NULL, 0)`, [userId, s.name, s.email, unusable]);
  await addMember(conn, s.orgId, userId, { isAdmin: s.isAdmin, isTeacher: s.isTeacher, status: 'active', via: s.via ?? 'added', decidedBy: s.actorId });
  const token = await createInvite(conn, { userId, orgId: s.orgId, createdBy: s.actorId });
  return {
    ok: true, userId, isNew: true,
    mail: { to: s.email, subject: `You are invited to ${s.orgName} on WASABI`,
      text: `Hi ${s.name},\n\nYou were added to ${s.orgName} as ${roleText}. Set your password with this link:\n\n${s.site}/invite/${token}\n\n`
        + `The link works once and expires in ${INVITE_DAYS} days. After that, log in with your email, your password and the code we email you.` },
  };
}
