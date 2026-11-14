import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { parseExamDetails } from '@/utils/exam';
import { isMode } from '@/utils/examRules';

const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });

// Create an exam (draft)
export async function POST(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }

  const parsed = parseExamDetails(body);
  if ('error' in parsed) return bad(parsed.error);
  const { title, description, duration, start, end } = parsed.value;
  const courseId = String(body.courseId ?? '');
  const mode = body.mode ?? 'light';
  if (!courseId) return bad('Choose a course');
  if (!isMode(mode)) return bad('Unknown exam mode');


  const id = randomUUID();
  const conn = await getConnection();
  try {
    const [c]: any = await conn.execute('SELECT id FROM courses WHERE id = ? AND teacher_id = ?', [courseId, user.id]);
    if (c.length === 0) return bad('Course not found', 404);
    await conn.execute(
      `INSERT INTO exams (id, teacher_id, course_id, mode, title, description, duration_minutes, start_time, end_time)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, user.id, courseId, mode, title, description, duration, start, end]
    );
  } finally {
    await conn.end();
  }
  return NextResponse.json({ id }, { status: 201 });
}

// List my exams
export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);

  const conn = await getConnection();
  try {
    const [rows] = await conn.execute(
      `SELECT e.id, e.title, e.status, e.mode, e.duration_minutes, e.start_time, e.end_time, e.created_at,
              c.code AS course_code
         FROM exams e LEFT JOIN courses c ON c.id = e.course_id
        WHERE e.teacher_id = ? ORDER BY e.created_at DESC`,
      [user.id]
    );
    return NextResponse.json(rows);
  } finally {
    await conn.end();
  }
}