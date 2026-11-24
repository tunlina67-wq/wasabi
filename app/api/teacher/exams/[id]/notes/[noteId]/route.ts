// app/api/teacher/exams/[id]/notes/[noteId]/route.ts   — NEW file
// GET → one note sheet picture of this exam (the shared one or a student's), for whoever may manage the exam.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { examAccess, isStaff } from '@/utils/access';
import { noteFileResponse } from '@/utils/examNotes';

type Ctx = { params: Promise<{ id: string; noteId: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  if (!isStaff(user)) return NextResponse.json({ error: 'Teachers only' }, { status: 403 });
  const { id, noteId } = await params;
  const conn = await getConnection();
  try {
    const acc = await examAccess(conn, user, id, 'read');
    if ('error' in acc) return acc.error;
    const [rows]: any = await conn.execute(`SELECT mime, data FROM exam_notes WHERE id = ? AND exam_id = ?`, [Number(noteId), id]);
    if (!rows[0]) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return noteFileResponse(rows[0], NextResponse);
  } finally {
    await conn.end();
  }
}
