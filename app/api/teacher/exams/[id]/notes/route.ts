// app/api/teacher/exams/[id]/notes/route.ts   — NEW file
//   GET                      → the teacher's note sheet for everyone (if any) and the students' own uploads
//   POST { file }            → upload / replace the note sheet for everyone   (file = { name, dataUrl }, a picture)
//   DELETE                   → remove the note sheet for everyone
// Who may: the exam's teacher, its school's admins, platform admins (utils/access.ts).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { examAccess, isStaff } from '@/utils/access';
import { parseNoteImage } from '@/utils/examNotes';
import { knownNameSql } from '@/utils/knownName';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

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
      `SELECT n.id, n.student_id, n.file_name, n.created_at, LENGTH(n.data) AS bytes, ${knownNameSql('(SELECT ex.course_id FROM exams ex WHERE ex.id = n.exam_id)')} AS student_name, u.email AS student_email
         FROM exam_notes n LEFT JOIN users u ON u.id = n.student_id
        WHERE n.exam_id = ? ORDER BY n.student_id IS NOT NULL, u.name`, [id]);
    const shared = rows.find((r: any) => !r.student_id) ?? null;
    return NextResponse.json({
      shared: shared && { id: Number(shared.id), name: shared.file_name, at: shared.created_at, bytes: Number(shared.bytes) },
      students: rows.filter((r: any) => r.student_id).map((r: any) => ({
        id: Number(r.id), studentName: r.student_name, studentEmail: r.student_email, name: r.file_name, at: r.created_at,
      })),
    }, { headers: { 'Cache-Control': 'no-store' } });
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
  const f = parseNoteImage(body.file);
  if (!f.ok) return bad(f.error);

  const conn = await getConnection();
  try {
    const acc = await examAccess(conn, user, id, 'write');
    if ('error' in acc) return acc.error;
    if (acc.exam.status === 'closed') return bad('The exam is closed', 409);
    await conn.beginTransaction();
    try {
      await conn.execute(`DELETE FROM exam_notes WHERE exam_id = ? AND student_id IS NULL`, [id]);
      await conn.execute(
        `INSERT INTO exam_notes (exam_id, student_id, file_name, mime, data, uploaded_by) VALUES (?, NULL, ?, ?, ?, ?)`,
        [id, f.name, f.mime, f.data, user.id]);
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
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id } = await params;
  const conn = await getConnection();
  try {
    const acc = await examAccess(conn, user, id, 'write');
    if ('error' in acc) return acc.error;
    await conn.execute(`DELETE FROM exam_notes WHERE exam_id = ? AND student_id IS NULL`, [id]);
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}
