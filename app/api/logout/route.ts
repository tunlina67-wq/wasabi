// app/api/logout/route.ts
// Ends the session of THIS tab (other tabs have their own sessions).
import { NextRequest, NextResponse } from 'next/server';
import { getTabId } from '@/utils/auth';
import { clearTabCookies } from '@/utils/session';

export async function POST(req: NextRequest) {
  return clearTabCookies(NextResponse.json({ success: true }), getTabId(req));
}
