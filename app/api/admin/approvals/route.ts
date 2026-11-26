// app/api/admin/approvals/route.ts   (platform admins only)
// Teacher accounts to approve. A teacher can use WASABI only after a platform admin approves their request (CV attached).
//   GET   → requests waiting, and the ones decided in the last 60 days
//   PATCH { id: userId, action: 'approve' | 'reject', reason? } → decide (a rejection needs a reason, the teacher sees it)
// The teacher is told on their bell and by email. The CV / certificate: GET /api/admin/verifications/[userId]/certificate.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { requireAdmin } from '@/utils/roles';
import { audit } from '@/utils/audit';
import { notify } from '@/utils/notify';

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
    return NextResponse.json({
      verifications: verifications.map((v: any) => ({ ...v, has_cert: !!Number(v.has_cert), has_cv: !!Number(v.has_cv) })),
      notSent,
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
