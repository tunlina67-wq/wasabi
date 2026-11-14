import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';

const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });

// All student accounts, for the "Add students" picker
export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);

  const conn = await getConnection();
  try {
    const [rows] = await conn.execute(
      "SELECT id, name, email FROM users WHERE role = 'student' ORDER BY name");
    return NextResponse.json(rows);
  } finally {
    await conn.end();
  }
}