// app/api/admin/exams/route.ts   (platform admins only)
// GET ?q=&phase=all|draft|upcoming|live|ended&page= → every exam on WASABI, newest first, with its course, teacher,
// times, questions and how many students took it (and the class average of the handed-in papers). Papers of the
// test accounts used for "View as" are not counted (as on the Grades tab).
// Opening, editing and deleting go through the normal exam page, where a platform admin has full access.
import { rangeSql } from '@/utils/dateRange';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { requireAdmin } from '@/utils/roles';
import { paperMaxOf } from '@/utils/grading';
import { EXAM_AUDIENCE_SQL } from '@/utils/access';

const PAGE = 50;
// an exam's end: its end time, or its start + length
const END = `COALESCE(e.end_time, DATE_ADD(e.start_time, INTERVAL e.duration_minutes MINUTE))`;
const PHASE: Record<string, string> = {
  draft: `e.status = 'draft'`,
  upcoming: `e.status = 'published' AND e.start_time > ?`,
  live: `e.status = 'published' AND (e.start_time IS NULL OR (e.start_time <= ? AND ${END} >= ?))`,
  ended: `(e.status = 'closed' OR (e.status = 'published' AND ${END} < ?))`,
};
const NOWS: Record<string, number> = { draft: 0, upcoming: 1, live: 2, ended: 1 };

export async function GET(req: NextRequest) {
  const session = getUserFromRequest(req);
  if (!session) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;
    const sp = req.nextUrl.searchParams;
    const q = (sp.get('q') ?? '').trim().slice(0, 100).toLowerCase();
    const phase = PHASE[sp.get('phase') ?? ''] ? sp.get('phase')! : 'all';
    const page = Math.max(1, Number.parseInt(sp.get('page') ?? '1', 10) || 1);
    const all = sp.get('all') === '1'; // a report: every matching exam (up to 5 000)
    const like = `%${q.replace(/[!%_]/g, (c) => '!' + c)}%`; // '!' is the LIKE escape character

    const conds: string[] = ['u.sandbox_owner_id IS NULL'];
    const args: any[] = [];
    if (q) {
      conds.push(`(LOWER(e.title) LIKE ? ESCAPE '!' OR LOWER(COALESCE(c.code, '')) LIKE ? ESCAPE '!' OR LOWER(COALESCE(c.name, '')) LIKE ? ESCAPE '!'
                   OR LOWER(u.name) LIKE ? ESCAPE '!' OR LOWER(u.email) LIKE ? ESCAPE '!')`);
      args.push(like, like, like, like, like);
    }
    // the exam's day (its start, or when it was made if it has no start yet) between ?from and ?to
    const when = rangeSql('COALESCE(e.start_time, e.created_at)', sp); conds.push(...when.sql); args.push(...when.args);
    const teacherId = sp.get('teacherId'), courseId = sp.get('courseId'), sectionId = sp.get('sectionId');
    if (teacherId) { conds.push('u.id = ?'); args.push(teacherId); }
    if (courseId) { conds.push('e.course_id = ?'); args.push(courseId); }
    if (sectionId) {
      conds.push(`(EXISTS (SELECT 1 FROM exam_sections xs WHERE xs.exam_id = e.id AND xs.section_id = ?)
                  OR NOT EXISTS (SELECT 1 FROM exam_sections xs WHERE xs.exam_id = e.id))`);
      args.push(sectionId);
    }
    if (phase !== 'all') { conds.push(PHASE[phase]); for (let i = 0; i < NOWS[phase]; i++) args.push(new Date()); }
    const from = `FROM exams e LEFT JOIN courses c ON c.id = e.course_id
                  JOIN users u ON u.id = COALESCE(c.teacher_id, e.teacher_id)
                 WHERE ${conds.join(' AND ')}`;

    const [[{ total }]]: any = await conn.execute(`SELECT COUNT(*) AS total ${from}`, args);
    const [rows]: any = await conn.execute(
      `SELECT e.id, e.title, e.status, e.mode, e.start_time, ${END} AS end_at, e.duration_minutes, e.is_practice, e.created_at,
              c.id AS course_id, c.code AS course_code, c.name AS course_name, u.id AS teacher_id, u.name AS teacher_name,
              (SELECT COUNT(*) FROM questions qq WHERE qq.exam_id = e.id) AS questions,
              (SELECT COUNT(*) FROM exam_attempts a WHERE a.exam_id = e.id AND a.student_id NOT IN (SELECT t.id FROM users t WHERE t.sandbox_owner_id IS NOT NULL)) AS attempts,
              (SELECT COUNT(*) FROM exam_attempts a WHERE a.exam_id = e.id AND a.submitted_at IS NOT NULL AND a.student_id NOT IN (SELECT t.id FROM users t WHERE t.sandbox_owner_id IS NOT NULL)) AS handed_in,
              (SELECT COUNT(*) FROM course_students cs WHERE cs.course_id = e.course_id AND ${EXAM_AUDIENCE_SQL}
                  AND cs.student_id NOT IN (SELECT t.id FROM users t WHERE t.sandbox_owner_id IS NOT NULL)) AS students
         ${from}
        ORDER BY COALESCE(e.start_time, e.created_at) DESC LIMIT ${all ? 5000 : PAGE} OFFSET ${all ? 0 : (page - 1) * PAGE}`, args);

    // the class average (as a percentage of each student's own paper) of the handed-in papers
    const ids = rows.map((r: any) => r.id);
    const avg = new Map<string, number>();
    if (ids.length) {
      const marks = ids.map(() => '?').join(',');
      const [as]: any = await conn.execute(
        `SELECT a.id, a.exam_id, a.mark_adjust,
                (SELECT COALESCE(SUM(COALESCE(aa.score, aa.auto_score)), 0) FROM attempt_answers aa WHERE aa.attempt_id = a.id) AS total
           FROM exam_attempts a WHERE a.exam_id IN (${marks}) AND a.submitted_at IS NOT NULL
            AND a.student_id NOT IN (SELECT t.id FROM users t WHERE t.sandbox_owner_id IS NOT NULL)`, ids);
      const max = await paperMaxOf(conn, ids);
      const sum = new Map<string, { s: number; n: number }>();
      for (const a of as) {
        const m = max.get(a.id);
        if (!m) continue;
        const pct = Math.max(0, Number(a.total) + Number(a.mark_adjust ?? 0)) / m * 100;
        const x = sum.get(a.exam_id) ?? { s: 0, n: 0 };
        x.s += pct; x.n++; sum.set(a.exam_id, x);
      }
      for (const [k, x] of sum) avg.set(k, Math.round(x.s / x.n));
    }

    const now = Date.now();
    return NextResponse.json({
      total: Number(total), page, pageSize: PAGE,
      exams: rows.map((r: any) => {
        const start = r.start_time ? new Date(r.start_time).getTime() : null;
        const end = r.end_at ? new Date(r.end_at).getTime() : null;
        const ph = r.status === 'draft' ? 'draft' : r.status === 'closed' || (end != null && end < now) ? 'ended'
          : start != null && start > now ? 'upcoming' : 'live';
        return {
          ...r, phase: ph, is_practice: !!Number(r.is_practice), questions: Number(r.questions),
          attempts: Number(r.attempts), handed_in: Number(r.handed_in),
          // everyone who sits it (enrolled in its course and section); a student who left after writing still counts
          students: Math.max(Number(r.students), Number(r.attempts)), average: avg.get(r.id) ?? null,
        };
      }),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}
