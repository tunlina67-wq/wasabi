// app/api/teacher/snapshots/[snapshotId]/route.ts
// Shows one snapshot, only to the teacher who owns that exam. Use it as <img src="/api/teacher/snapshots/123">.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';

type Ctx = { params: Promise<{ snapshotId: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  if (user.role !== 'teacher') return NextResponse.json({ error: 'Teachers only' }, { status: 403 });
  const { snapshotId } = await params;

  const conn = await getConnection();
  try {
    const [r]: any = await conn.execute(
      `SELECT s.image FROM snapshots s
         JOIN exam_attempts a ON a.id = s.attempt_id
         JOIN exams e         ON e.id = a.exam_id
        WHERE s.id = ? AND e.teacher_id = ?`, [snapshotId, user.id]);
    if (r.length === 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return new NextResponse(new Uint8Array(r[0].image), {
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, max-age=3600', // the browser may keep it; shared caches may not
      },
    });
  } finally {
    await conn.end();
  }
}
