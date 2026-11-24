// app/api/teacher/plan-requests/route.ts   — NEW file
// POST { planCode } → ask for a Pro package. A platform admin approves it (= "paid", demo: no real payment yet).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { getPlan, verificationOf } from '@/utils/plans';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }

  const conn = await getConnection();
  try {
    const plan = await getPlan(conn, String(body.planCode ?? ''));
    if (!plan || plan.audience !== 'teacher' || plan.code === 'teacher_free') return bad('Choose a package');

    const v = await verificationOf(conn, user.id);
    if (v?.status !== 'approved') return bad('Verify your teacher account before requesting a package', 403);

    const [open]: any = await conn.execute(
      `SELECT id FROM subscriptions WHERE owner_type = 'user' AND owner_id = ? AND status = 'requested'`, [user.id]);
    if (open.length) return bad('You already have a package request waiting for approval', 409);

    await conn.execute(
      `INSERT INTO subscriptions (owner_type, owner_id, plan_code, status, requested_by) VALUES ('user', ?, ?, 'requested', ?)`,
      [user.id, plan.code, user.id]);
    return NextResponse.json({ ok: true }, { status: 201 });
  } finally {
    await conn.end();
  }
}
