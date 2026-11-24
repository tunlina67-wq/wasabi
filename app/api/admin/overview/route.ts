// app/api/admin/overview/route.ts   — NEW file   (platform admins only)
// GET → numbers for the admin home page: accounts, schools, courses, exams, and everything waiting for an admin.
// Admins' own test accounts and the internal WASABI Company are not counted as customers.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { requireAdmin } from '@/utils/roles';

export async function GET(req: NextRequest) {
  const session = getUserFromRequest(req);
  if (!session) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;
    const [[n]]: any = await conn.execute(`
      SELECT
        (SELECT COUNT(*) FROM users WHERE role = 'student' AND sandbox_owner_id IS NULL) AS students,
        (SELECT COUNT(*) FROM users WHERE role = 'teacher' AND sandbox_owner_id IS NULL) AS teachers,
        (SELECT COUNT(*) FROM users WHERE role = 'admin' AND status = 'active') AS admins,
        (SELECT COUNT(*) FROM organizations WHERE status = 'active' AND is_internal = 0) AS schools,
        (SELECT COUNT(*) FROM courses c LEFT JOIN organizations o ON o.id = c.org_id WHERE COALESCE(o.is_internal, 0) = 0) AS courses,
        (SELECT COUNT(*) FROM exams WHERE is_practice = 0) AS exams,
        (SELECT COUNT(*) FROM exams WHERE is_practice = 0 AND status = 'published'
            AND start_time <= NOW() AND COALESCE(end_time, start_time + INTERVAL duration_minutes MINUTE) > NOW()) AS live_exams,
        (SELECT COUNT(*) FROM exam_attempts a JOIN exams e ON e.id = a.exam_id WHERE e.is_practice = 0 AND a.started_at > NOW() - INTERVAL 7 DAY) AS attempts_week,
        (SELECT COUNT(*) FROM teacher_verifications WHERE status = 'pending') AS pending_verifications,
        (SELECT COUNT(*) FROM subscriptions WHERE status = 'requested' AND owner_type = 'user') AS pending_packages,
        (SELECT COUNT(*) FROM subscriptions s JOIN organizations o ON o.id = s.owner_id
            WHERE s.status = 'requested' AND s.owner_type = 'org' AND o.status = 'active') AS pending_school_plans,
        (SELECT COUNT(*) FROM org_inquiries WHERE status IN ('new', 'contacted')) AS open_enquiries,
        (SELECT COUNT(*) FROM users WHERE role = 'admin' AND status = 'pending') AS pending_admins`);
    const num = (v: unknown) => Number(v ?? 0);
    return NextResponse.json(Object.fromEntries(Object.entries(n).map(([k, v]) => [k, num(v)])), { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}
