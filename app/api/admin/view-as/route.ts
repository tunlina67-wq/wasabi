// app/api/admin/view-as/route.ts   — NEW file   (platform admins only)
// POST { view: 'teacher' | 'school_admin' | 'student' } → THIS browser tab switches into the admin's own test account
// (inside the internal school "WASABI Company"), so every page can be tried exactly as that kind of user.
// Other tabs keep the admin session. "Back to admin" is POST /api/view-as/return. Every switch is in the audit log.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getTabId, getUserFromRequest } from '@/utils/auth';
import { requireAdmin } from '@/utils/roles';
import { setSessionCookie } from '@/utils/session';
import { isMasterKey, landingFor, prepareView, type View } from '@/utils/sandbox';
import { audit } from '@/utils/audit';

const VIEWS: View[] = ['teacher', 'school_admin', 'student'];

export async function POST(req: NextRequest) {
  const session = getUserFromRequest(req);
  if (!session) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  // switching from one test view to another starts from the admin behind it
  const adminId = session.actorId ?? session.id;
  const tab = getTabId(req);
  if (!tab) return NextResponse.json({ error: 'Please reload the page' }, { status: 400 });
  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }); }
  const view = body.view as View;
  const userId = typeof body.userId === 'string' ? body.userId : null;
  if (!userId && !VIEWS.includes(view)) return NextResponse.json({ error: 'Choose teacher, school admin or student' }, { status: 400 });

  const conn = await getConnection();
  try {
    const auth = await requireAdmin({ id: adminId }, conn);
    if ('error' in auth) return auth.error;

    // master key: "Sign in as" one of MY test accounts (never a real person's account)
    if (userId) {
      if (!(await isMasterKey(conn, adminId))) return NextResponse.json({ error: 'Only the master-key account can do this' }, { status: 403 });
      const [[t]]: any = await conn.execute(
        `SELECT id, role FROM users WHERE id = ? AND sandbox_owner_id = ? AND status = 'active'`, [userId, adminId]);
      if (!t) return NextResponse.json({ error: 'That is not one of your test accounts' }, { status: 404 });
      await audit(conn, { id: adminId, role: 'admin' }, 'admin_sign_in_as_test', { type: 'user', id: t.id });
      const go = await landingFor(conn, t.id, t.role);
      return setSessionCookie(req, NextResponse.json({ ok: true, go }), { id: t.id, role: t.role }, tab, adminId);
    }
    const [[admin]]: any = await conn.execute(`SELECT id, name FROM users WHERE id = ?`, [adminId]);

    await conn.beginTransaction();
    let target;
    try {
      target = await prepareView(conn, admin, view);
      await audit(conn, { id: adminId, role: 'admin' }, 'admin_view_as', { type: 'user', id: target.userId }, { view });
      await conn.commit();
    } catch (e) {
      await conn.rollback().catch(() => {});
      throw e;
    }
    return setSessionCookie(req, NextResponse.json({ ok: true, go: target.go }), { id: target.userId, role: target.role }, tab, adminId);
  } finally {
    await conn.end();
  }
}
