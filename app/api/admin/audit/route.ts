// app/api/admin/audit/route.ts   — NEW file
//   GET ?page=1&action=   → the audit log, newest first (admin only). Read-only: there is no way to change or delete entries here.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { requireAdmin } from '@/utils/roles';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const PAGE_SIZE = 30;

export async function GET(req: NextRequest) {
  const session = getUserFromRequest(req);
  if (!session) return bad('Not logged in', 401);
  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;

    const sp = req.nextUrl.searchParams;
    const n = Number.parseInt(sp.get('page') ?? '', 10);
    const page = Number.isFinite(n) ? Math.min(100000, Math.max(1, n)) : 1;
    const action = (sp.get('action') ?? '').trim().slice(0, 40);

    const where = action ? 'WHERE a.action = ?' : '';
    const args = action ? [action] : [];
    const [[{ total }]]: any = await conn.execute(`SELECT COUNT(*) AS total FROM audit_logs a ${where}`, args);
    const [rows]: any = await conn.execute(
      `SELECT a.id, a.actor_id, a.actor_role, a.action, a.target_type, a.target_id, a.details, a.created_at,
              u.name AS actor_name, u.email AS actor_email
         FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
         ${where}
        ORDER BY a.id DESC
        LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`, args);
    return NextResponse.json({ entries: rows, total: Number(total), page, pageSize: PAGE_SIZE });
  } finally {
    await conn.end();
  }
}
