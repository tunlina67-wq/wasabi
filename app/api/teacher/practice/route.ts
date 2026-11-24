// app/api/teacher/practice/route.ts
//   POST → creates the built-in practice exam (once). If it already exists, returns it.
// It is a normal exam row: Full serious mode, questions already added, published, no course.
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { resolveRules } from '@/utils/examRules';

import { isStaff } from '@/utils/access';
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

type Q = { type: 'mcq' | 'fill_blank' | 'paragraph'; text: string; points: number; options?: [string, boolean][]; accepted?: string[] };

const QUESTIONS: Q[] = [
  { type: 'mcq', text: 'Which of these is a fruit?', points: 1,
    options: [['Apple', true], ['Car', false], ['Table', false], ['Chair', false]] },
  { type: 'mcq', text: '2 + 3 = ?', points: 1,
    options: [['4', false], ['5', true], ['6', false], ['23', false]] },
  { type: 'fill_blank', text: 'The capital of Thailand is ____.', points: 1, accepted: ['Bangkok', 'Krung Thep'] },
  { type: 'fill_blank', text: 'Type the word "ready". (First try pasting something here: in a serious exam pasting is blocked and recorded.)',
    points: 1, accepted: ['ready'] },
  { type: 'paragraph', text: 'Write two sentences about your day. To test the AI trap, also type the hidden AI word from the checklist.',
    points: 2 },
];

export async function POST(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);

  const conn = await getConnection();
  try {
    const [found]: any = await conn.execute(
      'SELECT id FROM exams WHERE is_practice = TRUE AND teacher_id = ? LIMIT 1', [user.id]);
    if (found.length > 0) return NextResponse.json({ id: found[0].id, created: false });

    // Full serious: every check on, so the practice exam tests everything
    const rules: Record<string, any> = { ...resolveRules('full', null), identityPhotos: true };
    const examId = crypto.randomUUID();

    await conn.beginTransaction();
    try {
      await conn.execute(
        `INSERT INTO exams (id, teacher_id, course_id, title, description, duration_minutes, status, mode, rules,
                            set_count, shuffle_questions, shuffle_options, is_practice)
         VALUES (?, ?, NULL, ?, ?, 15, 'published', 'full', ?, 1, TRUE, TRUE, TRUE)`,
        [examId, user.id, 'Serious exam (Closed Assessment)',
         'A practice run of a serious exam. Nothing here counts. Use it to check your camera, microphone and screen sharing, and to see how the system notices and records things.',
         JSON.stringify(rules)]);

      for (const [i, q] of QUESTIONS.entries()) {
        const qid = crypto.randomUUID();
        await conn.execute(
          `INSERT INTO questions (id, exam_id, type, question_text, points, position, accepted_answers, question_set, needs_review)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, FALSE)`,
          [qid, examId, q.type, q.text, q.points, i + 1, q.accepted ? JSON.stringify(q.accepted) : null]);
        for (const [j, [text, correct]] of (q.options ?? []).entries()) {
          await conn.execute(
            'INSERT INTO question_options (id, question_id, option_text, is_correct, position) VALUES (?, ?, ?, ?, ?)',
            [crypto.randomUUID(), qid, text, correct, j + 1]);
        }
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    }
    return NextResponse.json({ id: examId, created: true });
  } finally {
    await conn.end();
  }
}