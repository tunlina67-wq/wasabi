// app/api/teacher/exams/[id]/release/route.ts   — replaces email-grades
// POST { dashboard: boolean, email: boolean } → sends every student who handed in their own final grade
// (questions + the teacher's plus / minus points), on their dashboard, by email, or both. Nobody sees anyone else's.
// Only when the exam has ended and every student is marked (no written answer waiting). Violation points are optional:
// students with serious violations and no decision are recorded as "no penalty" when grades go out.
// Sending again only reaches students not reached that way yet (utils/gradeRelease.ts).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { examAccess, isStaff } from '@/utils/access';
import { sendMail, runInBackground } from '@/utils/mailer';
import { examTimes } from '@/utils/attempt';
import { paperMaxOf } from '@/utils/grading';
import { knownNameSql } from '@/utils/knownName';
import { needsDecision } from '@/utils/gradeRelease';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id } = await params;

  let body: any = {};
  try { body = await req.json(); } catch { /* checked below */ }
  const toDashboard = body?.dashboard === true;
  const toEmail = body?.email === true;
  if (!toDashboard && !toEmail) return bad('Choose the dashboard, email, or both');

  const conn = await getConnection();
  try {
    const acc = await examAccess(conn, user, id, 'read');
    if ('error' in acc) return acc.error;
    const exam = acc.exam;
    const t = examTimes(exam);
    if (exam.status === 'draft') return bad('The exam is not published');
    if (exam.status !== 'closed' && t && Date.now() < t.deadline.getTime()) return bad('Send grades after the exam has ended', 409);

    const [rows]: any = await conn.execute(
      `SELECT a.id, a.student_id, a.review_status, ${knownNameSql('(SELECT ex.course_id FROM exams ex WHERE ex.id = a.exam_id)')} AS name, u.email,
              GREATEST(0, (SELECT COALESCE(SUM(COALESCE(aa.score, aa.auto_score)), 0) FROM attempt_answers aa WHERE aa.attempt_id = a.id) + COALESCE(a.mark_adjust, 0)) AS score,
              (SELECT COUNT(*) FROM attempt_answers aa JOIN questions q ON q.id = aa.question_id
                WHERE aa.attempt_id = a.id AND q.type = 'paragraph' AND aa.score IS NULL
                  AND TRIM(COALESCE(aa.answer_text, '')) <> '') AS to_mark,
              (SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.level = 'warning') AS warnings,
              (SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.level = 'serious') AS serious
         FROM exam_attempts a JOIN users u ON u.id = a.student_id
        WHERE a.exam_id = ? AND a.status = 'submitted'`, [id]);
    if (rows.length === 0) return bad('Nobody handed in this exam');
    // late hand-ins allowed: students still writing must hand in first (or the teacher closes the exam, which hands them in)
    const [[{ writing }]]: any = await conn.execute(
      `SELECT COUNT(*) AS writing FROM exam_attempts WHERE exam_id = ? AND status = 'in_progress'`, [id]);
    if (Number(writing)) return bad(`Not ready yet: ${writing} student${Number(writing) === 1 ? ' is' : 's are'} still writing (late). Wait for them, or close the exam: that hands in their papers.`, 409);

    // every student must be marked first
    const needMark = rows.filter((r: any) => Number(r.to_mark) > 0).length;
    if (needMark) return bad(`Not ready yet: ${needMark} student${needMark === 1 ? '' : 's'} still need${needMark === 1 ? 's' : ''} marking.`, 409);

    // violation points are optional: students with serious violations and no decision keep their grade, recorded as "no penalty"
    const undecided = rows.filter((r: any) => needsDecision(Number(r.serious), r.review_status)).map((r: any) => r.id);
    if (undecided.length) {
      await conn.execute(
        `UPDATE exam_attempts SET review_status = 'clear', reviewed_at = ?, reviewed_by = ?
          WHERE id IN (${undecided.map(() => '?').join(',')}) AND (review_status IS NULL OR review_status = 'pending')`,
        [new Date(), user.id, ...undecided]);
    }

    const [[course]]: any = exam.course_id
      ? await conn.execute(`SELECT code, name FROM courses WHERE id = ?`, [exam.course_id]) : [[null]];
    const paperMax = await paperMaxOf(conn, [id]); // each student's own paper (set + section)
    const link = `/student/exams/${id}/result`;
    let shown = 0, emailed = 0, already = 0;

    for (const r of rows) {
      const score = Math.round(Number(r.score) * 100) / 100;
      const max = paperMax.get(r.id) ?? 0;
      const line = `${score} / ${max}`;
      let reached = false;
      if (toDashboard) {
        const [ins]: any = await conn.execute(
          `INSERT IGNORE INTO notifications (user_id, exam_id, type, title, body, link) VALUES (?, ?, 'grade_published', ?, ?, ?)`,
          [r.student_id, id, `Your grade: ${exam.title}`, line, link]);
        if (ins.affectedRows === 1) { shown++; reached = true; }
      }
      if (toEmail) {
        const [ins]: any = await conn.execute(
          `INSERT IGNORE INTO notifications (user_id, exam_id, type, title, body, link) VALUES (?, ?, 'grade_emailed', ?, ?, ?)`,
          [r.student_id, id, `Your grade: ${exam.title}`, line, link]);
        if (ins.affectedRows === 1) {
          emailed++; reached = true;
          runInBackground(() => sendMail({
            to: r.email, subject: `Your grade: ${exam.title}`,
            text: `Hi ${r.name},\n\nYour grade in "${exam.title}"${course ? ` (${course.code} – ${course.name})` : ''} is ${score} out of ${max}.`
              + (toDashboard ? `\n\nYou can see the details on your WASABI dashboard.` : ''),
          }), 'grade email failed');
        }
      }
      if (!reached) already++;
    }
    return NextResponse.json({ ok: true, students: rows.length, shown, emailed, already });
  } finally {
    await conn.end();
  }
}
