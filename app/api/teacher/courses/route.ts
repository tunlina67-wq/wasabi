import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';

const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });

// My courses with student and exam counts
export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);

  const conn = await getConnection();
  try {
    const [rows] = await conn.execute(
      `SELECT c.id, c.code, c.name, c.created_at,
              (SELECT COUNT(*) FROM course_students cs WHERE cs.course_id = c.id) AS student_count,
              (SELECT COUNT(*) FROM exams e WHERE e.course_id = c.id) AS exam_count
         FROM courses c WHERE c.teacher_id = ? ORDER BY c.code`, [user.id]);
    return NextResponse.json(rows);
  } finally {
    await conn.end();
  }
}

// Create a course: { code, name }
export async function POST(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const code = String(body.code ?? '').trim().toUpperCase();
  const name = String(body.name ?? '').trim();
  if (!code || code.length > 20) return bad('Course code is required (max 20 characters)');
  if (!name || name.length > 255) return bad('Course name is required (max 255 characters)');

  const id = randomUUID();
  const conn = await getConnection();
  try {
    await conn.execute('INSERT INTO courses (id, teacher_id, code, name) VALUES (?, ?, ?, ?)',
      [id, user.id, code, name]);
    return NextResponse.json({ id }, { status: 201 });
  } catch (e: any) {
    if (e?.code === 'ER_DUP_ENTRY') return bad(`You already have a course with code ${code}`, 409);
    throw e;
  } finally {
    await conn.end();
  }
}
