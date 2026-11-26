// app/api/admin/scopes/route.ts   (platform admins only)
// GET → what the admin lists can be narrowed to (components/ScopeFilter.tsx): teachers → their courses → each course's sections.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { requireAdmin } from '@/utils/roles';

export async function GET(req: NextRequest) {
  const session = getUserFromRequest(req);
  if (!session) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;
    const [teachers]: any = await conn.execute(
      `SELECT id, name, email FROM users WHERE role = 'teacher' AND sandbox_owner_id IS NULL ORDER BY name LIMIT 2000`);
    const [courses]: any = await conn.execute(
      `SELECT c.id, c.code, c.name, c.semester, c.teacher_id FROM courses c ORDER BY c.code, c.name LIMIT 5000`);
    // sections, with their term (newest term first)
    const [sections]: any = await conn.execute(
      `SELECT s.id, s.name, b.course_id, b.name AS term, b.status AS term_status
         FROM course_sections s JOIN course_batches b ON b.id = s.batch_id
        ORDER BY b.status = 'active' DESC, b.created_at DESC, s.name LIMIT 10000`);
    return NextResponse.json({ teachers, courses, sections }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}
