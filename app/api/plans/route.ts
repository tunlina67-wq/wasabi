// app/api/plans/route.ts   — NEW file
// GET ?audience=school|teacher → the plans on offer (public: the sign-up page shows them before anyone logs in)
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { listPlans } from '@/utils/plans';

export async function GET(req: NextRequest) {
  const a = req.nextUrl.searchParams.get('audience');
  const conn = await getConnection();
  try {
    const plans = await listPlans(conn, a === 'school' || a === 'teacher' ? a : undefined);
    return NextResponse.json({ plans });
  } finally {
    await conn.end();
  }
}
