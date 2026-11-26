// app/api/teacher/exams/[id]/questions/copy/route.ts
//   POST { fromExamId, questionIds, questionSet?, sectionIds? } → copy questions of one of my earlier exams into this
//   draft exam (dragged in, or ticked and added), at the end of the paper, into one set (or every set) and one section
//   (or every section). A copy: the earlier exam is never changed. Kept: text, type, points, options and the right ones,
//   accepted answers, and whether it is still unfinished.
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { setLabels } from '@/utils/question';
import { examAccess, isStaff, pickQuestionSections, setQuestionSections } from '@/utils/access';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id: examId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const fromExamId = String(body.fromExamId ?? '');
  const ids: string[] = Array.isArray(body.questionIds) ? [...new Set(body.questionIds.map(String))].slice(0, 500) as string[] : [];
  const questionSet = body.questionSet ? String(body.questionSet).toUpperCase() : null;
  if (!fromExamId || ids.length === 0) return bad('Choose the questions to copy');

  const conn = await getConnection();
  try {
    const to = await examAccess(conn, user, examId, 'write');
    if ('error' in to) return to.error;
    const from = await examAccess(conn, user, fromExamId, 'read');
    if ('error' in from) return from.error;
    const [ex]: any = await conn.execute('SELECT status, set_count FROM exams WHERE id = ?', [examId]);
    if (!ex[0]) return bad('Exam not found', 404);
    if (ex[0].status !== 'draft') return bad('Only draft exams can be edited', 409);
    if (questionSet && !setLabels(Number(ex[0].set_count)).includes(questionSet)) return bad(`This exam has no Set ${questionSet}`);
    const secs = await pickQuestionSections(conn, examId, body.sectionIds);
    if ('error' in secs) return bad(secs.error);

    const [qs]: any = await conn.execute(
      `SELECT id, type, question_text, points, accepted_answers, needs_review FROM questions
        WHERE exam_id = ? AND id IN (${ids.map(() => '?').join(',')}) ORDER BY position`, [fromExamId, ...ids]);
    if (!qs.length) return bad('Those questions are not in that exam');
    const [opts]: any = await conn.execute(
      `SELECT question_id, option_text, is_correct FROM question_options WHERE question_id IN (${qs.map(() => '?').join(',')}) ORDER BY question_id, position`,
      qs.map((q: any) => q.id));

    let needReview = 0;
    await conn.beginTransaction();
    try {
      const [[{ next }]]: any = await conn.execute('SELECT COALESCE(MAX(position), 0) AS next FROM questions WHERE exam_id = ?', [examId]);
      let position = Number(next);
      for (const q of qs) {
        if (Number(q.needs_review)) needReview++;
        const questionId = randomUUID();
        position++;
        const accepted = q.accepted_answers == null ? null : typeof q.accepted_answers === 'string' ? q.accepted_answers : JSON.stringify(q.accepted_answers);
        await conn.execute(
          `INSERT INTO questions (id, exam_id, type, question_text, points, position, accepted_answers, needs_review, question_set)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [questionId, examId, q.type, q.question_text, q.points, position, accepted, Number(q.needs_review) ? 1 : 0, questionSet]);
        const mine = opts.filter((o: any) => o.question_id === q.id);
        for (let i = 0; i < mine.length; i++) {
          await conn.execute(
            `INSERT INTO question_options (id, question_id, option_text, is_correct, position) VALUES (?, ?, ?, ?, ?)`,
            [randomUUID(), questionId, mine[i].option_text, Number(mine[i].is_correct) ? 1 : 0, i + 1]);
        }
        await setQuestionSections(conn, questionId, secs.ids);
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    }
    return NextResponse.json({ copied: qs.length, needReview, from: from.exam.title }, { status: 201 });
  } finally {
    await conn.end();
  }
}
