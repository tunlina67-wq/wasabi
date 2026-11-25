// app/api/teacher/courses/[courseId]/grades/route.ts   — NEW file
// GET ?batchId= → the course gradebook: every published / closed exam (columns) × every student (rows), with
//   score, maximum, whether answers still need marking, and the number of warnings / serious events. The page turns it into CSV.
//   Also the course's terms and sections, and the sections each exam is for (the Grades tab: term → exam → section).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { courseAccess, isStaff } from '@/utils/access';
import { paperMaxOf } from '@/utils/grading';
import { knownNameSql } from '@/utils/knownName';

type Ctx = { params: Promise<{ courseId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;
  const batchId = req.nextUrl.searchParams.get('batchId');

  const conn = await getConnection();
  try {
    const acc = await courseAccess(conn, user, courseId, 'read');
    if ('error' in acc) return acc.error;

    const [exams]: any = await conn.execute(
      `SELECT e.id, e.title, e.status, e.start_time, e.end_time, e.duration_minutes, e.batch_id, e.section_id FROM exams e
        WHERE e.course_id = ? AND e.is_practice = 0 AND e.status IN ('published', 'closed') ${batchId ? 'AND (e.batch_id = ? OR e.batch_id IS NULL)' : ''}
        ORDER BY e.start_time IS NULL, e.start_time, e.created_at`, batchId ? [courseId, batchId] : [courseId]);
    // current students, plus anyone who left the course but has an attempt in one of its exams (results are kept)
    const [students]: any = await conn.execute(
      `SELECT u.id, ${knownNameSql('?')} AS name, u.email, cs.batch_id, cs.section_id, s.name AS section, b.name AS batch, cs.student_id IS NULL AS left_course,
              COALESCE(NULLIF((SELECT r.student_no FROM course_join_requests r WHERE r.course_id = ? AND r.student_id = u.id LIMIT 1), ''), u.student_no) AS student_no
         FROM users u
         LEFT JOIN course_students cs ON cs.course_id = ? AND cs.student_id = u.id
         LEFT JOIN course_sections s ON s.id = cs.section_id LEFT JOIN course_batches b ON b.id = cs.batch_id
        WHERE (u.id IN (SELECT student_id FROM course_students WHERE course_id = ? ${batchId ? 'AND batch_id = ?' : ''})
               OR u.id IN (SELECT a.student_id FROM exam_attempts a JOIN exams e ON e.id = a.exam_id
                            WHERE e.course_id = ? ${batchId ? 'AND (e.batch_id = ? OR e.batch_id IS NULL)' : ''}))
        ORDER BY left_course, s.name, u.name`,
      batchId ? [courseId, courseId, courseId, courseId, batchId, courseId, batchId] : [courseId, courseId, courseId, courseId, courseId]);

    const examIds = exams.map((e: any) => e.id);
    const results: Record<string, Record<string, any>> = {};
    if (examIds.length) {
      const marks = examIds.map(() => '?').join(',');
      const [rows]: any = await conn.execute(
        `SELECT a.id, a.exam_id, a.student_id, a.status, a.review_status,
                GREATEST(0, (SELECT COALESCE(SUM(COALESCE(aa.score, aa.auto_score)), 0) FROM attempt_answers aa WHERE aa.attempt_id = a.id) + COALESCE(a.mark_adjust, 0)) AS score,
                (SELECT COALESCE(SUM(q.points), 0) FROM questions q
                  WHERE q.exam_id = a.exam_id AND (q.question_set IS NULL OR a.question_set IS NULL OR q.question_set = a.question_set)) AS max,
                (SELECT COUNT(*) FROM attempt_answers aa JOIN questions q ON q.id = aa.question_id
                  WHERE aa.attempt_id = a.id AND q.type = 'paragraph' AND aa.score IS NULL
                    AND TRIM(COALESCE(aa.answer_text, '')) <> '') AS to_mark,
                (SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.level = 'warning') AS warnings,
                (SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.level = 'serious') AS serious
           FROM exam_attempts a WHERE a.exam_id IN (${marks})`, examIds);
      const paperMax = await paperMaxOf(conn, examIds); // each student's own paper (set + section)
      for (const r of rows) {
        r.max = paperMax.get(r.id) ?? r.max;
        (results[r.student_id] ??= {})[r.exam_id] = {
          status: r.status, review: r.review_status, score: Number(r.score), max: Number(r.max), toMark: Number(r.to_mark),
          warnings: Number(r.warnings), serious: Number(r.serious),
        };
      }
    }

    // terms (running first, then planned, then ended newest first) and their sections
    const [batches]: any = await conn.execute(
      `SELECT id, name, status, starts_on, ends_on FROM course_batches WHERE course_id = ?
        ORDER BY FIELD(status, 'active', 'planned', 'ended'), COALESCE(starts_on, created_at) DESC`, [courseId]);
    const [sections]: any = await conn.execute(
      `SELECT s.id, s.name, s.batch_id FROM course_sections s JOIN course_batches b ON b.id = s.batch_id
        WHERE b.course_id = ? ORDER BY s.name`, [courseId]);
    const [xs]: any = examIds.length ? await conn.execute(
      `SELECT exam_id, section_id FROM exam_sections WHERE exam_id IN (${examIds.map(() => '?').join(',')})`, examIds) : [[]];
    const sectionsOf = new Map<string, string[]>();
    for (const x of xs) (sectionsOf.get(x.exam_id) ?? sectionsOf.set(x.exam_id, []).get(x.exam_id)!).push(x.section_id);

    return NextResponse.json({
      course: { code: acc.course.code, name: acc.course.name },
      batches: batches.map((b: any) => ({ id: b.id, name: b.name, status: b.status, startsOn: b.starts_on, endsOn: b.ends_on })),
      sections: sections.map((s: any) => ({ id: s.id, name: s.name, batchId: s.batch_id })),
      exams: exams.map((e: any) => ({
        id: e.id, title: e.title, status: e.status, startTime: e.start_time, endTime: e.end_time, durationMinutes: Number(e.duration_minutes),
        batchId: e.batch_id, sectionId: e.section_id,
        // the sections the exam is for (none = every section of its term)
        sectionIds: sectionsOf.get(e.id) ?? (e.section_id ? [e.section_id] : []),
      })),
      students: students.map((s: any) => ({
        id: s.id, name: s.name, email: s.email, studentNo: s.student_no, batch: s.batch,
        section: Number(s.left_course) ? 'left the course' : s.section,
        batchId: s.batch_id, sectionId: s.section_id, results: results[s.id] ?? {},
      })),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}
