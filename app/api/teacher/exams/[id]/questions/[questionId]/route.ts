import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { randomUUID } from 'crypto';
import { validateQuestion, setLabels } from '@/utils/question';

import { examAccess, isStaff, pickQuestionSections, setQuestionSections } from '@/utils/access';
const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });
type Ctx = { params: Promise<{ id: string; questionId: string }> };

// Delete a question from a draft exam
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id: examId, questionId } = await params;

  const conn = await getConnection();
  try {
    const acc = await examAccess(conn, user, examId, 'write');
    if ('error' in acc) return acc.error;
    const [rows]: any = await conn.execute(
      'SELECT status FROM exams WHERE id = ?', [examId]);
    if (rows.length === 0) return bad('Exam not found', 404);
    if (rows[0].status !== 'draft') return bad('Only draft exams can be edited', 409);

    const [result]: any = await conn.execute(
      'DELETE FROM questions WHERE id = ? AND exam_id = ?', [questionId, examId]);
    if (result.affectedRows === 0) return bad('Question not found', 404);
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}
// Edit a question (any field, including its type). Saving clears "needs review".
export async function PUT(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id: examId, questionId } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const v = validateQuestion(body);
  if ('error' in v) return bad(v.error);
  const { type, text, points, options, accepted, questionSet, draft } = v.value;

  const conn = await getConnection();
  try {
    const acc = await examAccess(conn, user, examId, 'write');
    if ('error' in acc) return acc.error;
    const [rows]: any = await conn.execute(
      'SELECT status, set_count FROM exams WHERE id = ?', [examId]);
    if (rows.length === 0) return bad('Exam not found', 404);
    if (rows[0].status !== 'draft') return bad('Only draft exams can be edited', 409);
    if (questionSet && !setLabels(Number(rows[0].set_count)).includes(questionSet))
      return bad(`This exam has no Set ${questionSet}`);
    const secs = await pickQuestionSections(conn, examId, body.sectionIds);
    if ('error' in secs) return bad(secs.error);

    const [q]: any = await conn.execute(
      'SELECT id FROM questions WHERE id = ? AND exam_id = ?', [questionId, examId]);
    if (q.length === 0) return bad('Question not found', 404);

    await conn.beginTransaction();
    try {
        await conn.execute(
        `UPDATE questions SET type = ?, question_text = ?, points = ?, accepted_answers = ?, question_set = ?,
                needs_review = ? WHERE id = ?`,
        [type, text, points, accepted?.length ? JSON.stringify(accepted) : null, questionSet, draft, questionId]);

      // simplest correct way to change options: remove the old ones, insert the new list
      await conn.execute('DELETE FROM question_options WHERE question_id = ?', [questionId]);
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
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}