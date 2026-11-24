// app/api/teacher/code/route.ts
//   GET → my teacher ID (for example T-7K3Q9M), made the first time. Students type it to find me and ask to join my courses.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { teacherCode } from '@/utils/teacherCode';

export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  if (user.role !== 'teacher') return NextResponse.json({ error: 'Teachers only' }, { status: 403 });
  const conn = await getConnection();
  try {
    return NextResponse.json({ code: await teacherCode(conn, user.id) });
  } finally {
    await conn.end();
  }
}
