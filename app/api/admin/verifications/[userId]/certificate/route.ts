// app/api/admin/verifications/[userId]/certificate/route.ts   — NEW file
// GET → the teaching certificate a teacher uploaded; GET ?file=cv → their CV (platform admins only). Sent as a download, never rendered inline.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { requireAdmin } from '@/utils/roles';

type Ctx = { params: Promise<{ userId: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  const session = getUserFromRequest(req);
  if (!session) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  const { userId } = await params;
  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;
    const cv = req.nextUrl.searchParams.get('file') === 'cv';
    const [rows]: any = await conn.execute(
      cv ? `SELECT cv_name AS cert_name, cv_mime AS cert_mime, cv_file AS cert_file FROM teacher_verifications WHERE user_id = ?`
         : `SELECT cert_name, cert_mime, cert_file FROM teacher_verifications WHERE user_id = ?`, [userId]);
    const r = rows[0];
    if (!r?.cert_file) return NextResponse.json({ error: cv ? 'No CV' : 'No certificate' }, { status: 404 });
    return new NextResponse(new Uint8Array(r.cert_file), {
      headers: {
        'Content-Type': r.cert_mime,
        'Content-Disposition': `attachment; filename="${String(r.cert_name).replace(/"/g, '')}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } finally {
    await conn.end();
  }
}
