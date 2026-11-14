import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function PATCH(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);

  let body: any = {};
  try { body = await req.json(); } catch { /* empty body = mark all */ }

  const ids: number[] = Array.isArray(body.ids)
    ? body.ids.map(Number).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 100)
    : [];

  // "user_id = ?" means a student can only ever mark their OWN notifications
  let sql = 'UPDATE notifications SET read_at = UTC_TIMESTAMP() WHERE user_id = ? AND read_at IS NULL';
  if (ids.length > 0) sql += ` AND id IN (${ids.map(() => '?').join(',')})`;

  const conn = await getConnection();
  try {
    const [r]: any = await conn.execute(sql, [user.id, ...ids]);
    return NextResponse.json({ updated: r.affectedRows });
  } finally {
    await conn.end();
  }
}