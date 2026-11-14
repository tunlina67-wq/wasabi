// app/api/teacher/exams/[id]/results/route.ts
// One row per student of the course: status, score, warnings, review decision.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { examTimes } from '@/utils/attempt';
import { finalizeAttempt } from '@/utils/grading';
import { setLabels } from '@/utils/question';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const GRACE_MS = 15000;

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);
  const { id } = await params;

  const conn = await getConnection();
  try {
    const [e]: any = await conn.execute(
      `SELECT id, title, status, start_time, end_time, duration_minutes, set_count, course_id
         FROM exams WHERE id = ? AND teacher_id = ?`, [id, user.id]);
    if (e.length === 0) return bad('Exam not found', 404);
    const exam = e[0];
    const t = examTimes(exam);

    // students who closed the browser and never came back: hand in what they saved, at the deadline
    if (t && Date.now() > t.deadline.getTime() + GRACE_MS) {
      const [open]: any = await conn.execute(
        `SELECT id, question_order FROM exam_attempts WHERE exam_id = ? AND status = 'in_progress'`, [id]);
      for (const a of open) await finalizeAttempt(conn, a, t.deadline, true);
    }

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
              (SELECT COUNT(*) FROM attempt_answers aa JOIN questions q ON q.id = aa.question_id
                WHERE aa.attempt_id = a.id AND q.type = 'paragraph' AND aa.score IS NULL
                  AND aa.answer_text IS NOT NULL AND aa.answer_text <> '') AS to_mark,
              (SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.level = 'warning') AS warnings,
              (SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.level = 'serious') AS serious
         FROM course_students cs
         JOIN users u ON u.id = cs.student_id
         LEFT JOIN exam_attempts a ON a.exam_id = ? AND a.student_id = u.id
        WHERE cs.course_id = ?
        ORDER BY u.name`, [id, exam.course_id]);

    return NextResponse.json({
      exam: { id: exam.id, title: exam.title, status: exam.status },
      students: rows.map((r: any) => ({
        studentId: r.student_id, name: r.name, email: r.email,
        attemptId: r.attempt_id, status: r.status ?? 'not_joined', set: r.question_set,
        startedAt: r.started_at, submittedAt: r.submitted_at,
        score: r.attempt_id ? Number(r.total) : null,
        maxScore: r.question_set ? maxOf[r.question_set] ?? null : null,
        toMark: Number(r.to_mark ?? 0),
        warnings: Number(r.warnings ?? 0), serious: Number(r.serious ?? 0),
        review: r.review_status ?? null, reviewNote: r.review_note,
      })),
    });
  } finally {
    await conn.end();
  }
}