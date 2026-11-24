// app/api/account/devices/route.ts   — NEW file   (any logged-in person, for their own account)
//   GET    → how many browsers are remembered (skip the emailed code)
//   DELETE → forget all of them: every browser, this one too, needs the emailed code at the next login
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { forgetDevices } from '@/utils/trustedDevice';

export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  const conn = await getConnection();
  try {
    const [[r]]: any = await conn.execute(
      `SELECT COUNT(*) AS n FROM trusted_devices WHERE user_id = ? AND expires_at > NOW()`, [user.id]);
    return NextResponse.json({ remembered: Number(r.n) }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

export async function DELETE(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  if (user.actorId) return NextResponse.json({ error: 'Not in a test view' }, { status: 400 });
  const conn = await getConnection();
  try {
    const res = NextResponse.json({ ok: true });
    await forgetDevices(conn, user.id, res);
    return res;
  } finally {
    await conn.end();
  }
}
