// app/api/schools/[orgId]/invitation/route.ts — a teacher answers a school's invitation
//   POST { action: 'accept' | 'decline' } → accept: they become staff of the school with the roles the admin chose;
//                                           decline: nothing changes for them. The school admins are told either way.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { notifyMany } from '@/utils/notify';

type Ctx = { params: Promise<{ orgId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const { orgId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const action = body.action === 'accept' ? 'accept' : body.action === 'decline' ? 'decline' : null;
  if (!action) return bad('Unknown action');

  const conn = await getConnection();
  try {
    const [[m]]: any = await conn.execute(
      `SELECT m.status, m.is_admin, m.is_teacher, o.name, o.status AS org_status FROM org_members m JOIN organizations o ON o.id = m.org_id
        WHERE m.org_id = ? AND m.user_id = ?`, [orgId, user.id]);
    if (!m || m.status !== 'invited') return bad('There is no open invitation from this school', 404);
    if (action === 'accept' && m.org_status !== 'active') return bad('This school is not active right now', 409);
    await conn.execute(`UPDATE org_members SET status = ?, decided_at = NOW() WHERE org_id = ? AND user_id = ?`,
      [action === 'accept' ? 'active' : 'rejected', orgId, user.id]);

    const [[me]]: any = await conn.execute(`SELECT name FROM users WHERE id = ?`, [user.id]);
    const [admins]: any = await conn.execute(
      `SELECT user_id FROM org_members WHERE org_id = ? AND is_admin = 1 AND status = 'active' AND user_id <> ?`, [orgId, user.id]);
    const roles = [Number(m.is_admin) && 'school admin', Number(m.is_teacher) && 'teacher'].filter(Boolean).join(' and ');
    await notifyMany(conn, admins.map((a: any) => a.user_id), {
      type: action === 'accept' ? 'school_invite_yes' : 'school_invite_no',
      title: action === 'accept' ? `${me?.name ?? 'A teacher'} joined ${m.name}` : `${me?.name ?? 'A teacher'} declined to join ${m.name}`,
      body: action === 'accept' ? `They accepted your invitation as ${roles}.` : 'They declined your invitation. You can invite them again later.',
      link: `/teacher/school/${orgId}?tab=staff`,
    }, { email: false }).catch(() => {});
    return NextResponse.json({ ok: true, message: action === 'accept' ? `You joined ${m.name} as ${roles}.` : `You declined ${m.name}'s invitation.` });
  } finally {
    await conn.end();
  }
}
