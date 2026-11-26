// app/api/admin/grades/route.ts   (platform admins only)
// GET ?q=&examId=&page= → every handed-in paper on WASABI, newest first: the student (name, ID, email), the exam and
// its course, the mark out of the student's own paper, and whether the teacher still has answers to mark.
// The paper itself (answers, evidence) opens on the normal attempt page, where a platform admin has full access.
import { rangeSql } from '@/utils/dateRange';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { requireAdmin } from '@/utils/roles';
import { paperMaxOf } from '@/utils/grading';

const PAGE = 50;

export async function GET(req: NextRequest) {
  const session = getUserFromRequest(req);
  if (!session) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;
    const sp = req.nextUrl.searchParams;
    const q = (sp.get('q') ?? '').trim().slice(0, 100).toLowerCase();
    const examId = (sp.get('examId') ?? '').trim().slice(0, 64);
    const page = Math.max(1, Number.parseInt(sp.get('page') ?? '1', 10) || 1);
    const all = sp.get('all') === '1'; // a report: every matching paper (up to 10 000)
    const like = `%${q.replace(/[!%_]/g, (c) => '!' + c)}%`;

    const conds = ['a.submitted_at IS NOT NULL', 's.sandbox_owner_id IS NULL'];
    const args: any[] = [];
    if (examId) { conds.push('a.exam_id = ?'); args.push(examId); }
    const teacherId = sp.get('teacherId'), courseId = sp.get('courseId'), sectionId = sp.get('sectionId');
    if (teacherId) { conds.push('COALESCE(c.teacher_id, e.teacher_id) = ?'); args.push(teacherId); }
    if (courseId) { conds.push('e.course_id = ?'); args.push(courseId); }
    if (sectionId) { conds.push('EXISTS (SELECT 1 FROM course_students cs WHERE cs.student_id = a.student_id AND cs.course_id = e.course_id AND cs.section_id = ?)'); args.push(sectionId); }
    // handed in between ?from and ?to
    const when = rangeSql('a.submitted_at', sp); conds.push(...when.sql); args.push(...when.args);
    if (q) {
      conds.push(`(LOWER(s.name) LIKE ? ESCAPE '!' OR LOWER(s.email) LIKE ? ESCAPE '!' OR LOWER(COALESCE(s.student_no, '')) LIKE ? ESCAPE '!'
                   OR LOWER(e.title) LIKE ? ESCAPE '!' OR LOWER(COALESCE(c.code, '')) LIKE ? ESCAPE '!' OR LOWER(COALESCE(c.name, '')) LIKE ? ESCAPE '!')`);
      args.push(like, like, like, like, like, like);
    }
    const from = `FROM exam_attempts a JOIN users s ON s.id = a.student_id JOIN exams e ON e.id = a.exam_id
                  LEFT JOIN courses c ON c.id = e.course_id WHERE ${conds.join(' AND ')}`;
    const [[{ total }]]: any = await conn.execute(`SELECT COUNT(*) AS total ${from}`, args);
    const [rows]: any = await conn.execute(
      `SELECT a.id, a.exam_id, a.submitted_at, a.review_status, a.mark_adjust,
              s.id AS student_id, s.name AS student_name, s.email AS student_email, s.student_no,
              e.title AS exam_title, c.id AS course_id, c.code AS course_code, c.name AS course_name,
              (SELECT COALESCE(SUM(COALESCE(aa.score, aa.auto_score)), 0) FROM attempt_answers aa WHERE aa.attempt_id = a.id) AS total,
              (SELECT COUNT(*) FROM attempt_answers aa JOIN questions qq ON qq.id = aa.question_id
                WHERE aa.attempt_id = a.id AND qq.type = 'paragraph' AND aa.score IS NULL AND TRIM(COALESCE(aa.answer_text, '')) <> '') AS to_mark,
              (SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.level = 'serious') AS serious
         ${from}
        ORDER BY a.submitted_at DESC LIMIT ${all ? 10000 : PAGE} OFFSET ${all ? 0 : (page - 1) * PAGE}`, args);

    const max = await paperMaxOf(conn, [...new Set<string>(rows.map((r: any) => r.exam_id))]);
    let exam: { id: string; title: string; course_code: string | null } | null = null;
    if (examId) {
      const [[x]]: any = await conn.execute(
        `SELECT e.id, e.title, c.code AS course_code FROM exams e LEFT JOIN courses c ON c.id = e.course_id WHERE e.id = ?`, [examId]);
      exam = x ?? null;
    }
    return NextResponse.json({
      total: Number(total), page, pageSize: PAGE, exam,
      grades: rows.map((r: any) => {
        const score = Math.max(0, Math.round((Number(r.total) + Number(r.mark_adjust ?? 0)) * 100) / 100);
        const m = max.get(r.id) ?? null;
        return {
          id: r.id, examId: r.exam_id, submittedAt: r.submitted_at, review: r.review_status ?? null,
          studentId: r.student_id, studentName: r.student_name, studentEmail: r.student_email, studentNo: r.student_no,
          examTitle: r.exam_title, courseId: r.course_id, courseCode: r.course_code, courseName: r.course_name,
          score, max: m, percent: m ? Math.round((score / m) * 100) : null,
          toMark: Number(r.to_mark), serious: Number(r.serious),
        };
      }),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}
