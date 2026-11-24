// app/api/student/exams/[id]/note/route.ts   — NEW file
//   GET                       → what this exam allows (digital notes, own upload), the upload deadline, my upload, whether
//                               the teacher gave a note sheet for everyone
//   GET ?file=mine|shared     → the picture. Mine: any time. The teacher's: only while I am in the exam.
//   POST { file }             → upload / replace my own note sheet (only until one day before the start)
//   DELETE                    → remove my own note sheet (same deadline)
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { EXAM_AUDIENCE_SQL } from '@/utils/access';
import { isMode, resolveRules } from '@/utils/examRules';
import { noteFileResponse, parseNoteImage, studentUploadDeadline } from '@/utils/examNotes';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

// the exam, only if it is published and meant for this student (their course, batch and section)
async function loadMine(conn: any, examId: string, studentId: string) {
  const [r]: any = await conn.execute(
    `SELECT e.id, e.start_time, e.mode, e.rules FROM exams e
       JOIN course_students cs ON cs.course_id = e.course_id AND cs.student_id = ?
      WHERE e.id = ? AND e.status = 'published' AND ${EXAM_AUDIENCE_SQL}`, [studentId, examId]);
  if (!r[0]) return null;
  const rules = resolveRules(isMode(r[0].mode) ? r[0].mode : 'light', r[0].rules);
  return { ...r[0], rules, deadline: studentUploadDeadline(r[0].start_time) };
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);
  const { id } = await params;
  const which = req.nextUrl.searchParams.get('file');
  const conn = await getConnection();
  try {
    const exam = await loadMine(conn, id, user.id);
    if (!exam) return bad('Exam not found', 404);
    if (!exam.rules.digitalNotes) return bad('This exam has no digital note sheet', 404);

    if (which === 'mine' || which === 'shared') {
      if (which === 'shared') {
        // the teacher's sheet is for use in the exam only
        const [a]: any = await conn.execute(`SELECT status FROM exam_attempts WHERE exam_id = ? AND student_id = ?`, [id, user.id]);
        if (a[0]?.status !== 'in_progress') return bad('The note sheet opens when you are in the exam', 403);
      }
      const [rows]: any = await conn.execute(
        `SELECT mime, data FROM exam_notes WHERE exam_id = ? AND student_id ${which === 'mine' ? '= ?' : 'IS NULL'} ORDER BY id DESC LIMIT 1`,
        which === 'mine' ? [id, user.id] : [id]);
      if (!rows[0]) return bad('No note sheet', 404);
      return noteFileResponse(rows[0], NextResponse);
    }

    const [rows]: any = await conn.execute(
      `SELECT id, student_id, file_name, created_at FROM exam_notes WHERE exam_id = ? AND (student_id = ? OR student_id IS NULL)`, [id, user.id]);
    const mine = rows.find((r: any) => r.student_id === user.id) ?? null;
    return NextResponse.json({
      digitalNotes: true,
      ownUpload: exam.rules.studentNoteUpload,
      deadline: exam.deadline,
      uploadOpen: exam.rules.studentNoteUpload && (!exam.deadline || Date.now() < exam.deadline.getTime()),
      mine: mine && { name: mine.file_name, at: mine.created_at },
      shared: rows.some((r: any) => !r.student_id),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);
  const { id } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const f = parseNoteImage(body.file);
  if (!f.ok) return bad(f.error);

  const conn = await getConnection();
  try {
    const exam = await loadMine(conn, id, user.id);
    if (!exam) return bad('Exam not found', 404);
    if (!exam.rules.studentNoteUpload) return bad('This exam does not take note sheets from students', 403);
    if (exam.deadline && Date.now() >= exam.deadline.getTime()) return bad('Uploads closed one day before the exam', 409);
    await conn.beginTransaction();
    try {
      await conn.execute(`DELETE FROM exam_notes WHERE exam_id = ? AND student_id = ?`, [id, user.id]);
      await conn.execute(
        `INSERT INTO exam_notes (exam_id, student_id, file_name, mime, data, uploaded_by) VALUES (?, ?, ?, ?, ?, ?)`,
        [id, user.id, f.name, f.mime, f.data, user.id]);
      await conn.commit();
    } catch (e) {
      await conn.rollback().catch(() => {});
      throw e;
    }
    return NextResponse.json({ ok: true }, { status: 201 });
  } finally {
    await conn.end();
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);
  const { id } = await params;
  const conn = await getConnection();
  try {
    const exam = await loadMine(conn, id, user.id);
    if (!exam) return bad('Exam not found', 404);
    if (exam.deadline && Date.now() >= exam.deadline.getTime()) return bad('Changes closed one day before the exam', 409);
    await conn.execute(`DELETE FROM exam_notes WHERE exam_id = ? AND student_id = ?`, [id, user.id]);
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}
