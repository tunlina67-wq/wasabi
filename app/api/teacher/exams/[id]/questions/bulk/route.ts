import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { parseQuestions } from '@/utils/parseQuestions';
import { setLabels } from '@/utils/question';

import { examAccess, isStaff, pickQuestionSections, setQuestionSections } from '@/utils/access';
const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });
type Ctx = { params: Promise<{ id: string }> };

// Import many questions from pasted text
export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id: examId } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const text = String(body.text ?? '');
  const questionSet = body.questionSet ? String(body.questionSet).toUpperCase() : null;
  if (!text.trim()) return bad('Paste some questions first');
  if (text.length > 100_000) return bad('Text is too long (max 100,000 characters)');

  const questions = parseQuestions(text);
  if (questions.length === 0) return bad('No questions found. Number them (1., 2., …) or separate them with blank lines.');
  if (questions.length > 200) return bad('Import at most 200 questions at a time');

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

    let needReview = 0;
    await conn.beginTransaction();
    try {
      const [[{ next }]]: any = await conn.execute(
        'SELECT COALESCE(MAX(position), 0) AS next FROM questions WHERE exam_id = ?', [examId]);
      let position = Number(next);

      for (const q of questions) {
            const needsReview = q.needsReview;
        if (needsReview) needReview++;
        const points = q.points > 0 && q.points <= 100 ? q.points : 1;
        const questionId = randomUUID();
        position++;

        await conn.execute(
          `INSERT INTO questions (id, exam_id, type, question_text, points, position, accepted_answers, needs_review, question_set)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [questionId, examId, q.type, q.questionText, points, position,
           q.acceptedAnswers.length ? JSON.stringify(q.acceptedAnswers) : null, needsReview, questionSet]);

        for (let i = 0; i < q.options.length; i++) {
          await conn.execute(
            `INSERT INTO question_options (id, question_id, option_text, is_correct, position)
             VALUES (?, ?, ?, ?, ?)`,
            [randomUUID(), questionId, q.options[i].text, q.options[i].isCorrect, i + 1]);
        }
        await setQuestionSections(conn, questionId, secs.ids);
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    }
    return NextResponse.json({ imported: questions.length, needReview }, { status: 201 });
  } finally {
    await conn.end();
  }
}