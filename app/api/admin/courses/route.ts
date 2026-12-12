// app/api/admin/courses/route.ts   — NEW file   (platform admins only)
// GET ?q=&page= → every course on the platform, with its teacher and counts.
// Its batches, sections and exams are on the course page.
// Opening, editing and deleting go through the normal course / exam pages, where a platform admin has full access.
import { rangeSql } from '@/utils/dateRange';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { requireAdmin } from '@/utils/roles';

const PAGE = 50;

export async function GET(req: NextRequest) {
  const session = getUserFromRequest(req);
  if (!session) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;
    const q = (req.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 100).toLowerCase();
    const page = Math.max(1, Number.parseInt(req.nextUrl.searchParams.get('page') ?? '1', 10) || 1);
    const all = req.nextUrl.searchParams.get('all') === '1'; // a report: every matching course (up to 10 000)
    const like = `%${q.replace(/[!%_]/g, (c) => '!' + c)}%`; // '!' is the LIKE escape character
    // courses of test accounts (🔑 / "View as") are left out, as on every other admin list
    const conds: string[] = ['u.sandbox_owner_id IS NULL'];
    const args: (string | Date)[] = [];
    if (q) {
      conds.push(`(LOWER(c.code) LIKE ? ESCAPE '!' OR LOWER(c.name) LIKE ? ESCAPE '!' OR LOWER(u.name) LIKE ? ESCAPE '!'
                OR LOWER(u.email) LIKE ? ESCAPE '!')`);
      args.push(like, like, like, like);
    }
    // created between ?from and ?to (components/DateRange.tsx)
    const when = rangeSql('c.created_at', req.nextUrl.searchParams); conds.push(...when.sql); args.push(...when.args);
    const teacherId = req.nextUrl.searchParams.get('teacherId');
    if (teacherId) { conds.push('c.teacher_id = ?'); args.push(teacherId); }
    // running = a term is on now; not running = no term on (ended, or none yet)
    const state = req.nextUrl.searchParams.get('state');
    const runningSql = `EXISTS (SELECT 1 FROM course_batches b WHERE b.course_id = c.id AND b.status = 'active')`;
    if (state === 'running') conds.push(runningSql); else if (state === 'stopped') conds.push(`NOT ${runningSql}`);
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';

    const [[{ total }]]: any = await conn.execute(
      `SELECT COUNT(*) AS total FROM courses c JOIN users u ON u.id = c.teacher_id ${where}`, args);
    const [courses]: any = await conn.execute(
      `SELECT c.id, c.code, c.name, c.semester, c.created_at, c.teacher_id, u.name AS teacher_name, u.email AS teacher_email,
              (SELECT COUNT(*) FROM exams e WHERE e.course_id = c.id) AS exam_count,
              (SELECT b.name FROM course_batches b WHERE b.course_id = c.id AND b.status = 'active' LIMIT 1) AS active_batch,
              (SELECT COUNT(*) FROM course_batches b WHERE b.course_id = c.id) AS batches,
              (SELECT COUNT(*) FROM course_students cs WHERE cs.course_id = c.id) AS students,
              (SELECT COUNT(*) FROM exam_attempts a JOIN exams e ON e.id = a.exam_id WHERE e.course_id = c.id) AS attempts
         FROM courses c JOIN users u ON u.id = c.teacher_id
         ${where} ORDER BY c.created_at DESC LIMIT ${all ? 10000 : PAGE} OFFSET ${all ? 0 : (page - 1) * PAGE}`, args);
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
