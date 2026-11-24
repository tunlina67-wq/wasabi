// app/api/admin/courses/route.ts   — NEW file   (platform admins only)
// GET ?q=&page= → every course on the platform (individual and school), with teacher, school and counts.
// Its batches, sections and exams are on the course page.
// Opening, editing and deleting go through the normal course / exam pages, where a platform admin has full access.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { requireAdmin } from '@/utils/roles';

const PAGE = 25;

export async function GET(req: NextRequest) {
  const session = getUserFromRequest(req);
  if (!session) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;
    const q = (req.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 100).toLowerCase();
    const page = Math.max(1, Number.parseInt(req.nextUrl.searchParams.get('page') ?? '1', 10) || 1);
    const like = `%${q.replace(/[!%_]/g, (c) => '!' + c)}%`; // '!' is the LIKE escape character
    const where = q
      ? `WHERE (LOWER(c.code) LIKE ? ESCAPE '!' OR LOWER(c.name) LIKE ? ESCAPE '!' OR LOWER(u.name) LIKE ? ESCAPE '!'
                OR LOWER(u.email) LIKE ? ESCAPE '!' OR LOWER(COALESCE(o.name, '')) LIKE ? ESCAPE '!')`
      : '';
    const args = q ? [like, like, like, like, like] : [];

    const [[{ total }]]: any = await conn.execute(
      `SELECT COUNT(*) AS total FROM courses c JOIN users u ON u.id = c.teacher_id LEFT JOIN organizations o ON o.id = c.org_id ${where}`, args);
    const [courses]: any = await conn.execute(
      `SELECT c.id, c.code, c.name, c.semester, c.created_at, c.teacher_id, u.name AS teacher_name, u.email AS teacher_email, o.name AS school_name,
              (SELECT COUNT(*) FROM exams e WHERE e.course_id = c.id) AS exam_count,
              (SELECT b.name FROM course_batches b WHERE b.course_id = c.id AND b.status = 'active' LIMIT 1) AS active_batch,
              (SELECT COUNT(*) FROM course_batches b WHERE b.course_id = c.id) AS batches,
              (SELECT COUNT(*) FROM course_students cs WHERE cs.course_id = c.id) AS students,
              (SELECT COUNT(*) FROM exam_attempts a JOIN exams e ON e.id = a.exam_id WHERE e.course_id = c.id) AS attempts
         FROM courses c JOIN users u ON u.id = c.teacher_id LEFT JOIN organizations o ON o.id = c.org_id
         ${where} ORDER BY c.created_at DESC LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`, args);
    return NextResponse.json({
      total: Number(total), page, pageSize: PAGE,
      courses: courses.map((c: any) => ({
        ...c, students: Number(c.students), attempts: Number(c.attempts), exam_count: Number(c.exam_count), batches: Number(c.batches),
      })),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}
