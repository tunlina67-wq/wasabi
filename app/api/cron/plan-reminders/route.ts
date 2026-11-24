// app/api/cron/plan-reminders/route.ts   — NEW file
// Sends due "plan ends soon / has ended" emails. Call once a day from a scheduler with the secret:
//   curl -H "Authorization: Bearer $CRON_SECRET" https://your-site/api/cron/plan-reminders
// (Vercel Cron, a server crontab, or Windows Task Scheduler). Set CRON_SECRET in the environment.
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { runPlanReminders } from '@/utils/planReminders';

function authorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(req.headers.get('authorization') ?? '');
  const want = Buffer.from(`Bearer ${secret}`);
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'Not allowed' }, { status: 401 });
  const conn = await getConnection();
  try {
    return NextResponse.json({ ok: true, emails: await runPlanReminders(conn) });
  } finally {
    await conn.end();
  }
}
