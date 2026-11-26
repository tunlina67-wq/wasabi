// app/api/teacher/verification/route.ts
//   GET                              → my verification request (status, file names, the admin's reason)
//   POST { certificate, note? } → send it (again) to the platform admins. certificate = { name, dataUrl }:
//   the teaching certificate or credential (requests from before kept their CV in cv_*; new ones leave it empty).
// A teacher can use WASABI only once an admin has approved the request (utils/plans.ts, components/AuthGate.tsx).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { parseCertificate } from '@/utils/verificationFiles';
import { verificationOf } from '@/utils/plans';
import { notifyMany } from '@/utils/notify';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);
  const conn = await getConnection();
  try {
    return NextResponse.json({ verification: await verificationOf(conn, user.id) }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }

  const cert = parseCertificate(body.certificate);
  if (!cert.ok) return bad(cert.error);
  if (!cert.file) return bad('Attach your teaching certificate or credential');
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) || null : null;

  const conn = await getConnection();
  try {
    const mine = await verificationOf(conn, user.id);
    if (mine?.status === 'approved') return bad('Your account is already approved', 409);
    await conn.execute(
      `INSERT INTO teacher_verifications (user_id, status, cert_name, cert_mime, cert_file, cv_name, cv_mime, cv_file, note, submitted_at, decided_at, decided_by, reason)
       VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, ?, NOW(), NULL, NULL, NULL)
       ON DUPLICATE KEY UPDATE status = 'pending', cert_name = VALUES(cert_name), cert_mime = VALUES(cert_mime), cert_file = VALUES(cert_file),
         cv_name = VALUES(cv_name), cv_mime = VALUES(cv_mime), cv_file = VALUES(cv_file), note = VALUES(note),
         submitted_at = NOW(), decided_at = NULL, decided_by = NULL, reason = NULL`,
      [user.id, cert.file.name, cert.file.mime, cert.file.data, null, null, null, note]);
    // tell the platform admins (their bell; no email)
    const [[me]]: any = await conn.execute(`SELECT name, email FROM users WHERE id = ?`, [user.id]);
    const [admins]: any = await conn.execute(`SELECT id FROM users WHERE role = 'admin' AND status = 'active'`);
    await notifyMany(conn, admins.map((a: any) => a.id), {
      type: 'teacher_verify', title: `Teacher to approve: ${me?.name ?? 'a teacher'}`,
      body: `${me?.email ?? ''} sent a teaching certificate. Check it, then approve or reject the account.`, link: '/admin/approvals',
    }, { email: false }).catch(() => {});
    return NextResponse.json({ ok: true, verification: await verificationOf(conn, user.id) });
  } finally {
    await conn.end();
  }
}
