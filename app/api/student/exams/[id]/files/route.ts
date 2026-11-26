// app/api/student/exams/[id]/files/route.ts — open-book files (rules.allowFiles), only while I am in the exam
//   GET          → the list (id, name)
//   GET ?id=N    → one picture
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { EXAM_AUDIENCE_SQL } from '@/utils/access';
import { isMode, resolveRules } from '@/utils/examRules';
import { noteFileResponse } from '@/utils/examNotes';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);
  const { id } = await params;
  const conn = await getConnection();
  try {
    const [e]: any = await conn.execute(
      `SELECT e.mode, e.rules FROM exams e JOIN course_students cs ON cs.course_id = e.course_id AND cs.student_id = ?
        WHERE e.id = ? AND e.status = 'published' AND ${EXAM_AUDIENCE_SQL}`, [user.id, id]);
    if (!e[0]) return bad('Exam not found', 404);
    if (!resolveRules(isMode(e[0].mode) ? e[0].mode : 'light', e[0].rules).allowFiles) return bad('This exam has no open-book files', 404);
    const [a]: any = await conn.execute(`SELECT status FROM exam_attempts WHERE exam_id = ? AND student_id = ?`, [id, user.id]);
    if (a[0]?.status !== 'in_progress') return bad('The files open when you are in the exam', 403);

    const one = req.nextUrl.searchParams.get('id');
    if (one) {
      const [rows]: any = await conn.execute(`SELECT mime, data FROM exam_notes WHERE id = ? AND exam_id = ? AND student_id IS NULL`, [Number(one), id]);
      if (!rows[0]) return bad('Not found', 404);
      return noteFileResponse(rows[0], NextResponse);
    }
    const [rows]: any = await conn.execute(`SELECT id, file_name FROM exam_notes WHERE exam_id = ? AND student_id IS NULL ORDER BY id`, [id]);
    return NextResponse.json({ files: rows.map((r: any) => ({ id: Number(r.id), name: r.file_name })) }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}
