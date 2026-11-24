// app/api/teacher/exams/[id]/questions/export/route.ts
//   GET ?set=A → this exam's questions as a text file in the same format "Import a file" reads (utils/parseQuestions.ts),
//               so they can be imported into another exam (and edited in Word in between). No set = every question.
//   Kept: question text, type, options and the right ones (*), accepted answers, points. Not kept: which section a
//   question is for (sections belong to one course) — choose the set / section when importing.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { examAccess, isStaff } from '@/utils/access';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const LETTERS = 'ABCDEFGH';

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id } = await params;
  const set = (req.nextUrl.searchParams.get('set') ?? '').toUpperCase().slice(0, 5);

  const conn = await getConnection();
  try {
    const acc = await examAccess(conn, user, id, 'read');
    if ('error' in acc) return acc.error;
    const [qs]: any = await conn.execute(
      `SELECT id, type, question_text, points, accepted_answers, question_set FROM questions
        WHERE exam_id = ? ${set ? 'AND (question_set = ? OR question_set IS NULL)' : ''} ORDER BY position`, set ? [id, set] : [id]);
    if (!qs.length) return bad('This exam has no questions yet', 404);
    const [opts]: any = await conn.execute(
      `SELECT o.question_id, o.option_text, o.is_correct FROM question_options o JOIN questions q ON q.id = o.question_id
        WHERE q.exam_id = ? ORDER BY o.question_id, o.position`, [id]);

    const oneLine = (t: string) => String(t).replace(/\r?\n+/g, ' ').trim();
    const out: string[] = [
      `WASABI questions — ${oneLine(acc.exam.title)}${set ? ` — Set ${set}` : ''}`,
      'Import this file into another exam: Add question → Import a file. (Lines before question 1 are ignored.)',
      '',
    ];
    let n = 0;
    for (const q of qs) {
      n++;
      const pts = Number(q.points);
      const text = String(q.question_text).replace(/\r\n?/g, '\n').trim();
      out.push(`${n}. ${text}${pts !== 1 ? ` (${pts} marks)` : ''}`);
      if (q.type === 'mcq' || q.type === 'mcq_multi') {
        opts.filter((o: any) => o.question_id === q.id).slice(0, LETTERS.length).forEach((o: any, i: number) => {
          out.push(`${LETTERS[i]}. ${oneLine(o.option_text)}${Number(o.is_correct) ? '*' : ''}`);
        });
      } else if (q.type === 'fill_blank') {
        let acc2: string[] = [];
        try { acc2 = Array.isArray(q.accepted_answers) ? q.accepted_answers : JSON.parse(q.accepted_answers ?? '[]'); } catch { /* none */ }
        if (acc2.length) out.push(`Answer: ${acc2.map(oneLine).join(', ')}`);
      }
      out.push('');
    }
    const safe = String(acc.exam.title).replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || 'exam';
    return new NextResponse(out.join('\n'), {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename="${safe}${set ? ` - Set ${set}` : ''} - questions.txt"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } finally {
    await conn.end();
  }
}
