import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { validateQuestion, setLabels } from '@/utils/question';

const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });
type Ctx = { params: Promise<{ id: string }> };

// Add a question to a draft exam
export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);
  const { id: examId } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }

  const v = validateQuestion(body);
  if ('error' in v) return bad(v.error);
  const { type, text, points, options, accepted, questionSet } = v.value;

  const conn = await getConnection();
  try {
    const [examRows]: any = await conn.execute(
      'SELECT status, set_count FROM exams WHERE id = ? AND teacher_id = ?', [examId, user.id]);
    if (examRows.length === 0) return bad('Exam not found', 404);
    if (examRows[0].status !== 'draft') return bad('Only draft exams can be edited', 409);
    if (questionSet && !setLabels(Number(examRows[0].set_count)).includes(questionSet))
      return bad(`This exam has no Set ${questionSet}`);

    const questionId = randomUUID();
    await conn.beginTransaction();
    try {
      const [[{ next }]]: any = await conn.execute(
        'SELECT COALESCE(MAX(position), 0) + 1 AS next FROM questions WHERE exam_id = ?', [examId]);
      await conn.execute(
        `INSERT INTO questions (id, exam_id, type, question_text, points, position, accepted_answers, question_set)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [questionId, examId, type, text, points, next, accepted ? JSON.stringify(accepted) : null, questionSet]);
      for (let i = 0; i < options.length; i++) {
        await conn.execute(
          `INSERT INTO question_options (id, question_id, option_text, is_correct, position)
           VALUES (?, ?, ?, ?, ?)`,
          [randomUUID(), questionId, options[i].text, options[i].isCorrect, i + 1]);
      }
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
