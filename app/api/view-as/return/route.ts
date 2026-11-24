// app/api/view-as/return/route.ts   — NEW file
// POST → "Back to admin": this tab leaves the test account and gets the platform admin's session again.
// Only works from a "View as" session, and only while that admin is still an active admin.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getTabId, getUserFromRequest } from '@/utils/auth';
import { requireAdmin } from '@/utils/roles';
import { setSessionCookie } from '@/utils/session';

export async function POST(req: NextRequest) {
  const session = getUserFromRequest(req);
  const tab = getTabId(req);
  if (!session?.actorId || !tab) return NextResponse.json({ error: 'Not in a test view' }, { status: 400 });
  const conn = await getConnection();
  try {
    const auth = await requireAdmin({ id: session.actorId }, conn);
    if ('error' in auth) return auth.error;
    return setSessionCookie(req, NextResponse.json({ ok: true, go: '/admin' }), { id: session.actorId, role: 'admin' }, tab);
  } finally {
    await conn.end();
  }
}
