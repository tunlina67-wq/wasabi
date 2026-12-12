// app/api/admin/reports/route.ts   (platform admins only)
// The rows of the Reports tab (app/admin/reports/page.tsx). Every row is returned; the page filters them as you type.
//   ?type=courses                  one row per course and term: code, name, term, teacher, exams, students
//   ?type=exams[&courseId=]        one row per exam and section: title, course, teacher, term, date, section,
//                                  handed in / students of that section, status
//   ?type=results&examId=          one row per student of the exam: student ID, name, course - section, mark / full
//                                  mark, handed in, time taken, violations
// Test accounts ("View as") and practice exams are left out, as on the other admin lists.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { requireAdmin } from '@/utils/roles';
import { examReportRows, resultReportRows } from '@/utils/reports';

const REAL = `(SELECT t.id FROM users t WHERE t.sandbox_owner_id IS NULL)`; // accounts that are not test accounts

export async function GET(req: NextRequest) {
  const session = getUserFromRequest(req);
  if (!session) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;
    const sp = req.nextUrl.searchParams;
    const type = sp.get('type');
    const json = (body: object) => NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });

    // ---------- courses: one row per course and term ----------
    if (type === 'courses') {
      const [rows]: any = await conn.execute(
        `SELECT c.id AS course_id, c.code, c.name, c.semester, u.name AS teacher, b.id AS term_id, b.name AS term, b.status AS term_status,
                (SELECT COUNT(*) FROM exams e WHERE e.course_id = c.id AND e.is_practice = 0 AND (b.id IS NULL OR e.batch_id = b.id)) AS exams,
                (SELECT COUNT(*) FROM course_students cs WHERE cs.course_id = c.id AND (b.id IS NULL OR cs.batch_id = b.id)
                    AND cs.student_id IN ${REAL}) AS students
           FROM courses c JOIN users u ON u.id = c.teacher_id
           LEFT JOIN course_batches b ON b.course_id = c.id
          WHERE u.sandbox_owner_id IS NULL
          ORDER BY c.code, c.name, b.starts_on DESC, b.created_at DESC`);
      return json({
        rows: rows.map((r: any) => ({
          courseId: r.course_id, code: r.code, name: r.name, teacher: r.teacher,
          term: r.term ?? r.semester ?? '—', running: r.term_status === 'active',
          exams: Number(r.exams), students: Number(r.students),
        })),
      });
    }

    // ---------- exams: one row per exam and section ----------
    if (type === 'exams') return json({ rows: await examReportRows(conn, sp.get('courseId'), true) });

    // ---------- results: one row per student of one exam ----------
    if (type === 'results') {
      const r = await resultReportRows(conn, sp.get('examId') ?? '', true);
      return r ? json(r) : NextResponse.json({ error: 'Exam not found' }, { status: 404 });
    }

    return NextResponse.json({ error: 'Unknown report' }, { status: 400 });
  } finally {
    await conn.end();
  }
}
