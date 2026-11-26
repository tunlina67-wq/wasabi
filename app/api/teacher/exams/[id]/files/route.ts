// app/api/teacher/exams/[id]/files/route.ts — open-book files (rules.allowFiles): what students can open inside the exam
//   GET                → the exam's files (name, size, when)
//   POST { file }      → add one picture (PNG / JPG / WebP, max 4 MB) or one document (a .docx / .txt as cleaned HTML).
//                        A PDF is turned into one picture per page in the teacher's browser first. Students see every
//                        file inside the exam page without leaving it.
//   DELETE { id }      → remove one; DELETE { all: true } → remove every file
// A file's picture: GET /api/teacher/exams/[id]/notes/[fileId]. Stored in exam_notes (student_id NULL).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { examAccess, isStaff } from '@/utils/access';
import { parseOpenBookFile } from '@/utils/examNotes';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const MAX_FILES = 60;

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id } = await params;
  const conn = await getConnection();
  try {
    const acc = await examAccess(conn, user, id, 'read');
    if ('error' in acc) return acc.error;
    const [rows]: any = await conn.execute(
      `SELECT id, file_name, LENGTH(data) AS bytes, created_at FROM exam_notes WHERE exam_id = ? AND student_id IS NULL ORDER BY id`, [id]);
    return NextResponse.json({ files: rows.map((r: any) => ({ id: Number(r.id), name: r.file_name, bytes: Number(r.bytes), at: r.created_at })) },
      { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const f = parseOpenBookFile(body.file);
  if (!f.ok) return bad(f.error.replace('The note sheet must be a picture: PNG, JPG or WebP (a photo or scan of the sheet)', 'Open-book files must be PDFs, Word (.docx), text (.txt) or pictures'));
  const conn = await getConnection();
  try {
    const acc = await examAccess(conn, user, id, 'write');
    if ('error' in acc) return acc.error;
    if (acc.exam.status === 'closed') return bad('The exam is closed', 409);
    const [[{ n }]]: any = await conn.execute(`SELECT COUNT(*) AS n FROM exam_notes WHERE exam_id = ? AND student_id IS NULL`, [id]);
    if (Number(n) >= MAX_FILES) return bad(`At most ${MAX_FILES} pages / pictures per exam`, 409);
    const [r]: any = await conn.execute(
      `INSERT INTO exam_notes (exam_id, student_id, file_name, mime, data, uploaded_by) VALUES (?, NULL, ?, ?, ?, ?)`,
      [id, f.name, f.mime, f.data, user.id]);
    return NextResponse.json({ ok: true, id: Number(r.insertId) }, { status: 201 });
  } finally {
    await conn.end();
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id } = await params;
  let body: any = {};
  try { body = await req.json(); } catch { /* none */ }
  const conn = await getConnection();
  try {
    const acc = await examAccess(conn, user, id, 'write');
    if ('error' in acc) return acc.error;
    if (body.all === true) await conn.execute(`DELETE FROM exam_notes WHERE exam_id = ? AND student_id IS NULL`, [id]);
    else await conn.execute(`DELETE FROM exam_notes WHERE id = ? AND exam_id = ? AND student_id IS NULL`, [Number(body.id), id]);
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}
