import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { parseExamDetails } from '@/utils/exam';
import { setLabels } from '@/utils/question';
import { isMode, resolveRules } from '@/utils/examRules';

const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });
type Ctx = { params: Promise<{ id: string }> };

// Get one exam with its questions and options
export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);
  const { id } = await params;

  const conn = await getConnection();
  try {
    const [examRows]: any = await conn.execute(
      'SELECT * FROM exams WHERE id = ? AND teacher_id = ?', [id, user.id]);
    if (examRows.length === 0) return bad('Exam not found', 404);

    const [questions]: any = await conn.execute(
      `   SELECT id, type, question_text, points, position, accepted_answers, question_set, needs_review
         FROM questions WHERE exam_id = ? ORDER BY position`, [id]);
    const [options]: any = await conn.execute(
      `SELECT o.id, o.question_id, o.option_text, o.is_correct, o.position
         FROM question_options o JOIN questions q ON q.id = o.question_id
        WHERE q.exam_id = ? ORDER BY o.position`, [id]);

    for (const q of questions) q.options = options.filter((o: any) => o.question_id === q.id);
        const exam = examRows[0];
    let course = null;
    if (exam.course_id) {
      const [c]: any = await conn.execute('SELECT id, code, name FROM courses WHERE id = ?', [exam.course_id]);
      course = c[0] ?? null;
    }
    return NextResponse.json({ ...exam, course, rules: resolveRules(exam.mode, exam.rules), questions });
  } finally {
    await conn.end();
  }
}

// Change exam status: draft → published, published → draft / closed
// A) change status, or B) edit title / duration / dates (also used to postpone)
// A) change status, B) edit title / duration / dates (also postpone), C) sets, mode, rules & course
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);
  const { id } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }

  const conn = await getConnection();
  try {
    const [rows]: any = await conn.execute(
      'SELECT status, start_time, set_count, mode, rules, is_practice, course_id FROM exams WHERE id = ? AND teacher_id = ?',
      [id, user.id]);
    if (rows.length === 0) return bad('Exam not found', 404);
    const exam = rows[0];

    // A) status change
    if (body.status !== undefined) {
      const allowed: Record<string, string[]> = { draft: ['published'], published: ['draft', 'closed'], closed: [] };
      if (!allowed[exam.status]?.includes(body.status))
        return bad(`Cannot change from ${exam.status} to ${body.status}`, 409);
      if (body.status === 'published') {
        if (!exam.course_id && !exam.is_practice) return bad('Choose a course for this exam before publishing');
        const [[{ n }]]: any = await conn.execute('SELECT COUNT(*) AS n FROM questions WHERE exam_id = ?', [id]);
        if (Number(n) === 0) return bad('Add at least one question before publishing');
        const [[{ r }]]: any = await conn.execute(
          'SELECT COUNT(*) AS r FROM questions WHERE exam_id = ? AND needs_review = TRUE', [id]);
        if (Number(r) > 0) return bad(`${r} question(s) still need an answer before publishing`);
        for (const label of setLabels(Number(exam.set_count))) {
          const [[{ c }]]: any = await conn.execute(
            'SELECT COUNT(*) AS c FROM questions WHERE exam_id = ? AND (question_set IS NULL OR question_set = ?)',
            [id, label]);
          if (Number(c) === 0) return bad(`Set ${label} has no questions`);
        }
      }
      await conn.execute('UPDATE exams SET status = ? WHERE id = ?', [body.status, id]);

      // tell every student in the course (once per exam; re-publishing doesn't send it again)
      let notified = 0;
      if (body.status === 'published') {
        const [r]: any = await conn.execute(
          `INSERT IGNORE INTO notifications (user_id, exam_id, type, title, body, link)
           SELECT cs.student_id, e.id, 'exam_published',
                  CONCAT('New exam: ', e.title),
                  CONCAT(c.code, ' – ', c.name),
                  CONCAT('/student/exams/', e.id)
             FROM exams e
             JOIN courses c          ON c.id = e.course_id
             JOIN course_students cs ON cs.course_id = e.course_id
            WHERE e.id = ?`, [id]);
        notified = r.affectedRows;
      }
      return NextResponse.json({ status: body.status, notified });
    }

    // C) sets, shuffle, mode, rules and course (draft only)
    if (body.settings !== undefined) {
      if (exam.status !== 'draft') return bad('Settings can only be changed in draft', 409);
      const s = body.settings;
      const setCount = Number(s.setCount);
      if (!Number.isInteger(setCount) || setCount < 1 || setCount > 5) return bad('Number of sets must be 1–5');

      // don't silently lose questions that belong to a set being removed
      const keep = setLabels(setCount);
      const [[{ orphan }]]: any = await conn.execute(
        `SELECT COUNT(*) AS orphan FROM questions
          WHERE exam_id = ? AND question_set IS NOT NULL AND question_set NOT IN (${keep.map(() => '?').join(',')})`,
        [id, ...keep]);
      if (Number(orphan) > 0)
        return bad(`${orphan} question(s) belong to a set you are removing. Move them to another set first.`);

      const mode = s.mode ?? exam.mode;
      if (!isMode(mode)) return bad('Unknown exam mode');
      const rules = resolveRules(mode, s.rules ?? exam.rules);

      let courseId = exam.course_id;
      if (s.courseId) {
        const [c]: any = await conn.execute('SELECT id FROM courses WHERE id = ? AND teacher_id = ?', [s.courseId, user.id]);
        if (c.length === 0) return bad('Course not found', 404);
        courseId = s.courseId;
      }

      await conn.execute(
        `UPDATE exams SET set_count = ?, shuffle_questions = ?, shuffle_options = ?,
                mode = ?, rules = ?, course_id = ? WHERE id = ?`,
        [setCount, !!s.shuffleQuestions, !!s.shuffleOptions, mode, JSON.stringify(rules), courseId, id]);
      return NextResponse.json({ ok: true });
    }

    // B) edit details
    if (exam.status === 'closed') return bad('A closed exam cannot be edited', 409);
    const started = exam.start_time && new Date(exam.start_time) <= new Date();
    if (exam.status === 'published' && started)
      return bad('This exam has already started, so its details are locked', 409);

    const parsed = parseExamDetails(body);
    if ('error' in parsed) return bad(parsed.error);
    const { title, description, duration, start, end } = parsed.value;
    if (exam.status === 'published' && start && start <= new Date())
      return bad('For a published exam, the new start time must be in the future');

    await conn.execute(
      `UPDATE exams SET title = ?, description = ?, duration_minutes = ?, start_time = ?, end_time = ?
        WHERE id = ?`,
      [title, description, duration, start, end, id]);
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}

// Delete an exam in any status. Its questions, options and enrollments go too (ON DELETE CASCADE).
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);
  const { id } = await params;

  const conn = await getConnection();
  try {
    const [result]: any = await conn.execute(
      'DELETE FROM exams WHERE id = ? AND teacher_id = ?', [id, user.id]);
    if (result.affectedRows === 0) return bad('Exam not found', 404);
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}