import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { validateQuestion, setLabels } from '@/utils/question';

import { examAccess, isStaff, pickQuestionSections, setQuestionSections } from '@/utils/access';
const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });
type Ctx = { params: Promise<{ id: string }> };

// Add a question to a draft exam
export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id: examId } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }

  const v = validateQuestion(body);
  if ('error' in v) return bad(v.error);
  const { type, text, points, options, accepted, questionSet, draft } = v.value;

  const conn = await getConnection();
  try {
    const acc = await examAccess(conn, user, examId, 'write');
    if ('error' in acc) return acc.error;
    const [examRows]: any = await conn.execute(
      'SELECT status, set_count FROM exams WHERE id = ?', [examId]);
    if (examRows.length === 0) return bad('Exam not found', 404);
    if (examRows[0].status !== 'draft') return bad('Only draft exams can be edited', 409);
    if (questionSet && !setLabels(Number(examRows[0].set_count)).includes(questionSet))
      return bad(`This exam has no Set ${questionSet}`);
    const secs = await pickQuestionSections(conn, examId, body.sectionIds);
    if ('error' in secs) return bad(secs.error);

    const questionId = randomUUID();
    await conn.beginTransaction();
    try {
      let [[{ next }]]: any = await conn.execute(
        'SELECT COALESCE(MAX(position), 0) + 1 AS next FROM questions WHERE exam_id = ?', [examId]);
      // a section's own version of a question goes right after the original, not at the end
      if (body.insertAfter) {
        const [after]: any = await conn.execute(
          'SELECT position FROM questions WHERE id = ? AND exam_id = ?', [String(body.insertAfter), examId]);
        if (after.length) {
          const p = Number(after[0].position);
          await conn.execute('UPDATE questions SET position = position + 1 WHERE exam_id = ? AND position > ?', [examId, p]);
          next = p + 1;
        }
      }
      await conn.execute(
        `INSERT INTO questions (id, exam_id, type, question_text, points, position, accepted_answers, question_set, needs_review)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [questionId, examId, type, text, points, next, accepted?.length ? JSON.stringify(accepted) : null, questionSet, draft]);
      for (let i = 0; i < options.length; i++) {
        await conn.execute(
          `INSERT INTO question_options (id, question_id, option_text, is_correct, position)
           VALUES (?, ?, ?, ?, ?)`,
          [randomUUID(), questionId, options[i].text, options[i].isCorrect, i + 1]);
      }
      await setQuestionSections(conn, questionId, secs.ids);
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    }
    return NextResponse.json({ id: questionId }, { status: 201 });
  } finally {
    await conn.end();
  }
}
