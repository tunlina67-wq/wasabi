// app/api/teacher/exams/[id]/results/route.ts
// One row per student of the course: status, score, warnings, review decision.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { examTimes, lateSubmitOn } from '@/utils/attempt';
import { paperMaxOf } from '@/utils/grading';
import { closeOverdueAttempts } from '@/utils/overdue';
import { purgeDownloadedPhotos } from '@/utils/photoRetention';
import { setLabels } from '@/utils/question';

import { isStaff, manageScope } from '@/utils/access';
import { withKnownNames } from '@/utils/knownName';
import { SHOWN_TYPES_SQL, EMAILED_TYPES_SQL } from '@/utils/gradeRelease';
import { ATTEMPT_COUNTERS, type CounterKey } from '@/utils/violationReport';

// one COUNT per counter (fixed, known event types: no user input in this SQL)
const COUNTER_KEYS = Object.keys(ATTEMPT_COUNTERS) as CounterKey[];
const COUNTER_SQL = COUNTER_KEYS.map((k) =>
  `(SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.type IN (${ATTEMPT_COUNTERS[k].types.map((t) => `'${t}'`).join(', ')})) AS n_${k}`,
).join(', ');

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id } = await params;

  const conn = await getConnection();
  try {
    const scope = manageScope(user);
    const [e]: any = await conn.execute(
      `SELECT id, title, status, start_time, end_time, duration_minutes, set_count, course_id, batch_id, section_id, mode, rules, is_practice
         FROM exams WHERE id = ? AND ${scope.sql}`, [id, ...scope.args]);
    if (e.length === 0) return bad('Exam not found', 404);
    const exam = e[0];
    const t = examTimes(exam);

    // students who closed the browser and never came back: hand in what they saved, at the deadline
    await closeOverdueAttempts(conn, { examIds: [id] });

    // full marks per set (questions with no set count for every set)
    const [qs]: any = await conn.execute('SELECT points, question_set FROM questions WHERE exam_id = ?', [id]);
    const maxOf: Record<string, number> = {};
    for (const l of setLabels(Number(exam.set_count))) {
      maxOf[l] = qs.filter((q: any) => !q.question_set || q.question_set === l).reduce((s: number, q: any) => s + Number(q.points), 0);
    }

    const [rows]: any = await conn.execute(
      `SELECT u.id AS student_id, u.name, u.email,
              a.id AS attempt_id, a.status, a.question_set, a.started_at, a.submitted_at,
              a.review_status, a.review_note,
              (SELECT COALESCE(SUM(COALESCE(aa.score, aa.auto_score)), 0)
                 FROM attempt_answers aa WHERE aa.attempt_id = a.id) AS total,
              a.mark_adjust,
              (SELECT COUNT(*) FROM attempt_answers aa JOIN questions q ON q.id = aa.question_id
                WHERE aa.attempt_id = a.id AND q.type = 'paragraph' AND aa.score IS NULL
                  AND TRIM(COALESCE(aa.answer_text, '')) <> '') AS to_mark,
              (SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.level = 'warning') AS warnings,
              (SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.level = 'serious') AS serious,
              ${COUNTER_SQL},
              cs.student_id IS NULL AS left_course,
              EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = u.id AND n.exam_id = a.exam_id AND n.type IN ${SHOWN_TYPES_SQL}) AS shown,
              EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = u.id AND n.exam_id = a.exam_id AND n.type IN ${EMAILED_TYPES_SQL}) AS emailed
         FROM users u
         LEFT JOIN course_students cs ON cs.course_id = ? AND cs.student_id = u.id
         LEFT JOIN exam_attempts a ON a.exam_id = ? AND a.student_id = u.id
        WHERE (u.id IN (SELECT student_id FROM course_students WHERE course_id = ?)
               OR u.id IN (SELECT student_id FROM exam_attempts WHERE exam_id = ?))
          AND ((cs.student_id IS NOT NULL AND (? IS NULL OR cs.batch_id = ?) AND (NOT EXISTS (SELECT 1 FROM exam_sections xs WHERE xs.exam_id = ?) OR cs.section_id IN (SELECT xs.section_id FROM exam_sections xs WHERE xs.exam_id = ?))) OR a.id IS NOT NULL)
        ORDER BY u.name`,
      [exam.course_id, id, exam.course_id, id, exam.batch_id, exam.batch_id, id, id]);
    await withKnownNames(conn, exam.course_id, rows);

    const paperMax = await paperMaxOf(conn, [id]); // each student's own paper (set + section)
    await purgeDownloadedPhotos(conn); // photos downloaded over a day ago
    return NextResponse.json({
      exam: { id: exam.id, title: exam.title, status: exam.status, lateSubmit: lateSubmitOn(exam) },
      ended: t ? Date.now() > t.deadline.getTime() : false, // after this, a student who never started is absent
      students: rows.map((r: any) => ({
        studentId: r.student_id, name: r.name, email: r.email,
        attemptId: r.attempt_id, status: r.status ?? 'not_joined', set: r.question_set,
        startedAt: r.started_at, submittedAt: r.submitted_at,
        // handed in after the deadline ("Allow submitting after time is up"); a time-up hand-in is stamped at the deadline
        late: Boolean(t && r.submitted_at && new Date(r.submitted_at).getTime() > t.deadline.getTime() + 1000),
        // the final mark: questions + the teacher's plus / minus points, never below 0
        score: r.attempt_id ? Math.max(0, Math.round((Number(r.total) + Number(r.mark_adjust ?? 0)) * 100) / 100) : null,
        marks: r.attempt_id ? Math.round(Number(r.total) * 100) / 100 : null, // the questions only, before plus / minus points
        shown: !!Number(r.shown), emailed: !!Number(r.emailed),            // grade sent to the dashboard / by email
        adjust: r.mark_adjust == null ? 0 : Number(r.mark_adjust),
        maxScore: paperMax.get(r.attempt_id) ?? (r.question_set ? maxOf[r.question_set] ?? null : null),
        toMark: Number(r.to_mark ?? 0),
        warnings: Number(r.warnings ?? 0), serious: Number(r.serious ?? 0),
        // screenshot / switch / fullscreen attempts and technical issues (connection), counted
        attempts: Object.fromEntries(COUNTER_KEYS.map((k) => [k, Number(r[`n_${k}`] ?? 0)])),
        review: r.review_status ?? null, reviewNote: r.review_note,
        leftCourse: !!Number(r.left_course),
      })),
    });
  } finally {
    await conn.end();
  }
}