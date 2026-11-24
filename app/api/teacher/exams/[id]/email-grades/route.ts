// app/api/teacher/exams/[id]/email-grades/route.ts   — NEW file
// POST → emails every student who handed in this exam their own score (nobody sees anyone else's).
// Students with answers still waiting to be marked are skipped, and so is anyone already emailed for this exam
// (one notification row per student and exam). Only after the exam has ended.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { examAccess, isStaff } from '@/utils/access';
import { sendMail, runInBackground } from '@/utils/mailer';
import { examTimes } from '@/utils/attempt';
import { paperMaxOf } from '@/utils/grading';
import { knownNameSql } from '@/utils/knownName';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id } = await params;

  const conn = await getConnection();
  try {
    const acc = await examAccess(conn, user, id, 'read');
    if ('error' in acc) return acc.error;
    const exam = acc.exam;
    const t = examTimes(exam);
    if (exam.status === 'draft') return bad('The exam is not published');
    if (exam.status !== 'closed' && t && Date.now() < t.deadline.getTime()) return bad('Send grades after the exam has ended', 409);

    const [rows]: any = await conn.execute(
      `SELECT a.id, a.student_id, ${knownNameSql('(SELECT ex.course_id FROM exams ex WHERE ex.id = a.exam_id)')} AS name, u.email,
              GREATEST(0, (SELECT COALESCE(SUM(COALESCE(aa.score, aa.auto_score)), 0) FROM attempt_answers aa WHERE aa.attempt_id = a.id) + COALESCE(a.mark_adjust, 0)) AS score,
              (SELECT COALESCE(SUM(q.points), 0) FROM questions q
                WHERE q.exam_id = a.exam_id AND (q.question_set IS NULL OR a.question_set IS NULL OR q.question_set = a.question_set)) AS max,
              (SELECT COUNT(*) FROM attempt_answers aa JOIN questions q ON q.id = aa.question_id
                WHERE aa.attempt_id = a.id AND q.type = 'paragraph' AND aa.score IS NULL
                  AND aa.answer_text IS NOT NULL AND aa.answer_text <> '') AS to_mark
         FROM exam_attempts a JOIN users u ON u.id = a.student_id
        WHERE a.exam_id = ? AND a.status = 'submitted'`, [id]);
    const [[course]]: any = await conn.execute(`SELECT code, name FROM courses WHERE id = ?`, [exam.course_id]);

    const paperMax = await paperMaxOf(conn, [id]); // each student's own paper (set + section)
    for (const r of rows) r.max = paperMax.get(r.id) ?? r.max;
    let sent = 0, waiting = 0, already = 0;
    for (const r of rows) {
      if (Number(r.to_mark) > 0) { waiting++; continue; }
      // remember who was emailed, so pressing the button again does not send twice
      const [ins]: any = await conn.execute(
        `INSERT IGNORE INTO notifications (user_id, exam_id, type, title, body, link) VALUES (?, ?, 'grade_sent', ?, ?, ?)`,
        [r.student_id, id, `Your grade: ${exam.title}`, `${Number(r.score)} / ${Number(r.max)}`, `/student/exams/${id}/result`]);
      if (ins.affectedRows !== 1) { already++; continue; }
      runInBackground(() => sendMail({
        to: r.email, subject: `Your grade: ${exam.title}`,
        text: `Hi ${r.name},\n\nYour score in "${exam.title}"${course ? ` (${course.code} – ${course.name})` : ''} is ${Number(r.score)} out of ${Number(r.max)}.\n\nYou can see the details on your WASABI result page.`,
      }), 'grade email failed');
      sent++;
    }
    return NextResponse.json({ ok: true, sent, waiting, already });
  } finally {
    await conn.end();
  }
}
