// app/api/admin/approvals/route.ts   (platform admins only)
// Teacher accounts to approve, and account changes people asked for.
//   GET   → teacher requests (waiting, and decided in the last 60 days) and the account changes waiting
//   PATCH { id: userId, action: 'approve' | 'reject', reason? } → decide a teacher (a rejection needs a reason)
//         { id: userId, what: 'email' | 'password' | 'delete', action: 'approve' | 'reject', reason? } → an account change.
//         (Approving a deletion is DELETE /api/admin/users/[id]: it checks what the account still owns.)
//         { courseId, action: 'reject', reason? } → keep a course its teacher asked to delete. (Approving it is DELETE
//         /api/teacher/courses/[id]?force=1, which deletes it and tells the teacher.)
// The teacher is told on their bell and by email. The CV / certificate: GET /api/admin/verifications/[userId]/certificate.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { requireAdmin } from '@/utils/roles';
import { audit } from '@/utils/audit';
import { notify } from '@/utils/notify';
import { revokeUserSessions } from '@/utils/auth';
import { sendMail, runInBackground } from '@/utils/mailer';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  const session = getUserFromRequest(req);
  if (!session) return bad('Not logged in', 401);
  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;
    const [verifications]: any = await conn.execute(
      `SELECT v.user_id, u.name, u.email, u.created_at AS joined_at, v.status, v.note, v.submitted_at, v.decided_at, v.reason,
              v.cert_name, v.cert_file IS NOT NULL AS has_cert, v.cv_name, v.cv_file IS NOT NULL AS has_cv,
              d.name AS decided_by_name
         FROM teacher_verifications v JOIN users u ON u.id = v.user_id
         LEFT JOIN users d ON d.id = v.decided_by
        WHERE u.sandbox_owner_id IS NULL AND (v.status = 'pending' OR v.decided_at > NOW() - INTERVAL 60 DAY)
        ORDER BY v.status = 'pending' DESC, v.submitted_at DESC LIMIT 200`);
    // teachers who signed up but never sent a request (so the admin knows they exist)
    const [notSent]: any = await conn.execute(
      `SELECT u.id, u.name, u.email, u.created_at FROM users u
        WHERE u.role = 'teacher' AND u.sandbox_owner_id IS NULL AND u.status = 'active'
          AND NOT EXISTS (SELECT 1 FROM teacher_verifications v WHERE v.user_id = u.id)
        ORDER BY u.created_at DESC LIMIT 100`);
    // people asking to change their email or password, or to delete their account
    const [changes]: any = await conn.execute(
      `SELECT id, name, email, role, pending_email, pending_password_hash IS NOT NULL AS pw, change_requested_at, delete_requested_at,
              (SELECT COUNT(*) FROM courses c WHERE c.teacher_id = users.id) AS courses,
              (SELECT COUNT(*) FROM exam_attempts a WHERE a.student_id = users.id) AS attempts
         FROM users WHERE pending_email IS NOT NULL OR pending_password_hash IS NOT NULL OR delete_requested_at IS NOT NULL
        ORDER BY COALESCE(delete_requested_at, change_requested_at) LIMIT 200`);
    // teachers asking to delete a big course
    const [courseDeletes]: any = await conn.execute(
      `SELECT c.id, c.code, c.name, c.semester, c.delete_requested_at, c.delete_reason, u.name AS teacher_name, u.email AS teacher_email,
              (SELECT COUNT(*) FROM course_students cs WHERE cs.course_id = c.id) AS students,
              (SELECT COUNT(*) FROM exams e WHERE e.course_id = c.id) AS exams,
              (SELECT COUNT(*) FROM exam_attempts a JOIN exams e ON e.id = a.exam_id WHERE e.course_id = c.id) AS attempts
         FROM courses c JOIN users u ON u.id = c.teacher_id
        WHERE c.delete_requested_at IS NOT NULL ORDER BY c.delete_requested_at LIMIT 200`);
    return NextResponse.json({
      verifications: verifications.map((v: any) => ({ ...v, has_cert: !!Number(v.has_cert), has_cv: !!Number(v.has_cv) })),
      notSent,
      courseDeletes: courseDeletes.map((c: any) => ({ ...c, students: Number(c.students), exams: Number(c.exams), attempts: Number(c.attempts) })),
      changes: changes.map((c: any) => ({ ...c, pw: !!Number(c.pw), courses: Number(c.courses), attempts: Number(c.attempts) })),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

export async function PATCH(req: NextRequest) {
  const session = getUserFromRequest(req);
  if (!session) return bad('Not logged in', 401);
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 255) || null : null;
  const id = String(body.id ?? '');
  if (body.action !== 'approve' && body.action !== 'reject') return bad('Unknown action');
  if (body.what) return accountChange(session, id, body.what, body.action, reason);
  if (body.courseId) return courseDelete(session, String(body.courseId), body.action, reason);
  if (body.action === 'reject' && !reason) return bad('Write a reason, so the teacher knows what to fix');

  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;
    const admin = auth.user;
    const [rows]: any = await conn.execute(
      `SELECT v.status, u.email, u.name FROM teacher_verifications v JOIN users u ON u.id = v.user_id WHERE v.user_id = ?`, [id]);
    const v = rows[0];
    if (!v) return bad('Request not found', 404);
    if (body.action === 'approve') {
      await conn.execute(`UPDATE teacher_verifications SET status = 'approved', decided_by = ?, decided_at = NOW(), reason = NULL WHERE user_id = ?`, [admin.id, id]);
      await notify(conn, id, {
        type: 'teacher_approved', title: 'Your teacher account is approved',
        body: 'You can now create courses and exams. Welcome to WASABI!', link: '/teacher/dashboard',
      }).catch(() => {});
    } else {
      await conn.execute(`UPDATE teacher_verifications SET status = 'rejected', decided_by = ?, decided_at = NOW(), reason = ? WHERE user_id = ?`, [admin.id, reason, id]);
      await notify(conn, id, {
        type: 'teacher_rejected', title: 'Your teacher account was not approved yet',
        body: `${reason} You can send your request again from the verification page.`, link: '/teacher/account',
      }).catch(() => {});
    }
    await audit(conn, { id: admin.id, role: 'admin' }, `teacher_verification_${body.action}`, { type: 'user', id }, { email: v.email, reason });
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}

// an email / password change, or a deletion request: approve (email, password) or reject (any; the person is told why)
async function accountChange(session: { id: string; role: string }, id: string, what: string, action: string, reason: string | null) {
  if (!['email', 'password', 'delete'].includes(what)) return bad('Unknown request');
  if (what === 'delete' && action === 'approve') return bad('Approve a deletion with Delete on the account', 400);
  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;
    const admin = auth.user;
    const [[u]]: any = await conn.execute(
      `SELECT id, name, email, pending_email, pending_password_hash, delete_requested_at FROM users WHERE id = ?`, [id]);
    if (!u) return bad('Not found', 404);
    const waiting = what === 'email' ? u.pending_email : what === 'password' ? u.pending_password_hash : u.delete_requested_at;
    if (!waiting) return bad('There is no such request waiting', 409);
    const mails: { to: string; subject: string; text: string }[] = [];
    const label = what === 'email' ? 'email change' : what === 'password' ? 'password change' : 'account deletion';

    if (action === 'approve' && what === 'email') {
      const [taken]: any = await conn.execute(`SELECT 1 FROM users WHERE LOWER(email) = ? AND id <> ? LIMIT 1`, [u.pending_email, id]);
      if (taken.length) return bad('Another account now uses that email: reject this request', 409);
      await conn.execute(`UPDATE users SET email = ?, email_verified_at = NOW(), pending_email = NULL WHERE id = ?`, [u.pending_email, id]);
      const text = `Hi ${u.name},

Your WASABI login email is now ${u.pending_email} (it was ${u.email}). Log in with the new address.

If you did not ask for this, reply to this email.`;
      mails.push({ to: u.email, subject: 'Your WASABI email was changed', text }, { to: u.pending_email, subject: 'Your WASABI email was changed', text });
    } else if (action === 'approve' && what === 'password') {
      await conn.execute(`UPDATE users SET password_hash = pending_password_hash, pending_password_hash = NULL WHERE id = ?`, [id]);
      mails.push({ to: u.email, subject: 'Your WASABI password was changed', text: `Hi ${u.name},

Your new password is active now. Use it next time you log in.` });
    } else {
      // reject: the request goes, the person is told why
      const col = what === 'email' ? 'pending_email' : what === 'password' ? 'pending_password_hash' : 'delete_requested_at';
      await conn.execute(`UPDATE users SET ${col} = NULL WHERE id = ?`, [id]);
    }
    await conn.execute(`UPDATE users SET change_requested_at = NULL WHERE id = ? AND pending_email IS NULL AND pending_password_hash IS NULL`, [id]);
    await notify(conn, id, action === 'approve'
      ? { type: 'account_change_ok', title: `Your ${label} is approved`, body: what === 'email' ? `Log in with ${u.pending_email} from now on.` : 'Use your new password next time you log in.', link: '/profile' }
      : { type: 'account_change_no', title: `Your ${label} was not approved`, body: reason ? `The admin wrote: ${reason}` : 'You can ask again on your profile.', link: '/profile' },
      { email: action !== 'approve' }).catch(() => {});
    await audit(conn, { id: admin.id, role: 'admin' }, `account_${what}_${action}`, { type: 'user', id }, { email: u.email, to: what === 'email' ? u.pending_email : undefined, reason });
    if (action === 'approve') revokeUserSessions(id); // they log in again with the new email / password
    for (const m of mails) runInBackground(() => sendMail(m), 'approvals: change email failed');
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}

// a teacher asked to delete a big course: rejecting keeps it (the teacher is told why). Approving is the course's DELETE.
async function courseDelete(session: { id: string; role: string }, courseId: string, action: string, reason: string | null) {
  if (action !== 'reject') return bad('Approve a course deletion with Delete course', 400);
  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;
    const [[c]]: any = await conn.execute(`SELECT id, code, name, teacher_id, delete_requested_at FROM courses WHERE id = ?`, [courseId]);
    if (!c) return bad('Course not found', 404);
    if (!c.delete_requested_at) return bad('There is no such request waiting', 409);
    await conn.execute(`UPDATE courses SET delete_requested_at = NULL, delete_reason = NULL WHERE id = ?`, [courseId]);
    await notify(conn, c.teacher_id, {
      type: 'course_delete_no', title: `Course ${c.code} was not deleted`,
      body: reason ? `The admin wrote: ${reason}` : 'A platform admin kept the course. You can ask again from Edit course.', link: `/teacher/courses/${courseId}?tab=settings`,
    }).catch(() => {});
    await audit(conn, { id: auth.user.id, role: 'admin' }, 'course_delete_rejected', { type: 'course', id: courseId }, { code: c.code, name: c.name, reason });
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}
