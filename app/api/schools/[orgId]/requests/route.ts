// app/api/schools/[orgId]/requests/route.ts   — NEW file
// POST { type: 'renew' | 'change' | 'seats', planCode, message? } — a school admin asks the WASABI team for a renewal,
// a different plan, or more student seats. It appears on Admin · Approvals; approving it counts as paid (demo).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { getPlan } from '@/utils/plans';
import { membershipOf } from '@/utils/schools';
import { sendMail } from '@/utils/mailer';

type Ctx = { params: Promise<{ orgId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const TYPES = ['renew', 'change', 'seats'];

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const { orgId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const type = String(body.type ?? '');
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 500) || null : null;
  if (!TYPES.includes(type)) return bad('Choose what you need');

  const conn = await getConnection();
  try {
    const m = await membershipOf(conn, orgId, user.id);
    if (!(m?.status === 'active' && m.isAdmin)) return bad('School admins only', 403);
    if (m.orgStatus !== 'active') return bad('The school is not active', 409);
    const plan = await getPlan(conn, String(body.planCode ?? ''));
    if (plan?.audience !== 'school') return bad('Choose a school plan');

    const [open]: any = await conn.execute(
      `SELECT id FROM subscriptions WHERE owner_type = 'org' AND owner_id = ? AND status = 'requested'`, [orgId]);
    if (open.length) return bad('A request is already waiting for the WASABI team', 409);

    await conn.execute(
      `INSERT INTO subscriptions (owner_type, owner_id, plan_code, status, requested_by, request_type, message)
       VALUES ('org', ?, ?, 'requested', ?, ?, ?)`, [orgId, plan.code, user.id, type, message]);

    const [[o]]: any = await conn.execute(`SELECT name FROM organizations WHERE id = ?`, [orgId]);
    const [admins]: any = await conn.execute(`SELECT email FROM users WHERE role = 'admin' AND status = 'active'`);
    for (const a of admins) {
      sendMail({ to: a.email, subject: `${o.name} asks: ${type} (${plan.name})`,
        text: `${o.name} sent a plan request: ${type}, ${plan.name}.${message ? `\n\n"${message}"` : ''}\n\nOpen Admin · Approvals to handle it.` })
        .catch((e) => console.error('school request email failed', e));
    }
    return NextResponse.json({ ok: true }, { status: 201 });
  } finally {
    await conn.end();
  }
}
