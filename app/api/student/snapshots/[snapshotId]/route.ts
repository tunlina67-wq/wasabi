// app/api/student/snapshots/[snapshotId]/route.ts
// A student can see pictures of THEIR OWN attempts (used by the practice result page).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';

type Ctx = { params: Promise<{ snapshotId: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  const { snapshotId } = await params;

  const conn = await getConnection();
  try {
    const [r]: any = await conn.execute(
      `SELECT s.image FROM snapshots s JOIN exam_attempts a ON a.id = s.attempt_id
        WHERE s.id = ? AND a.student_id = ?`, [snapshotId, user.id]);
    if (r.length === 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (!r[0].image?.length) return NextResponse.json({ error: 'This photo was removed' }, { status: 410 }); // removed after the teacher downloaded it
    return new NextResponse(new Uint8Array(r[0].image), {
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' },
    });
  } finally {
    await conn.end();
  }
}