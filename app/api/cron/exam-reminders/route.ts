// app/api/cron/exam-reminders/route.ts
// Sends exam reminders (dashboard + email) to every student. Call every 10–15 minutes from a scheduler with the secret:
//   curl -H "Authorization: Bearer $CRON_SECRET" https://your-site/api/cron/exam-reminders
// Without a scheduler, students still get them when they open their dashboard.
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { sendExamReminders } from '@/utils/examReminders';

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
    return NextResponse.json({ ok: true, reminders: await sendExamReminders(conn) });
  } finally {
    await conn.end();
  }
}
