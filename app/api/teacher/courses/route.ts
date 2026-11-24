import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { teachingAccess, checkPersonalLimit } from '@/utils/plans';

import { isStaff } from '@/utils/access';
import { SECTION_TEACHER_COURSES } from '@/utils/access';
const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });

// My courses with student and exam counts
export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);

  const conn = await getConnection();
  try {
    const [rows] = await conn.execute(
      `SELECT c.id, c.code, c.name, c.created_at, c.org_id, c.semester,
              (SELECT COUNT(*) FROM course_join_requests r WHERE r.course_id = c.id AND r.status = 'pending') AS pending_requests,
              (SELECT b.name FROM course_batches b WHERE b.course_id = c.id AND b.status = 'active' LIMIT 1) AS active_batch, (SELECT o.name FROM organizations o WHERE o.id = c.org_id) AS org_name,
              (SELECT COUNT(*) FROM course_students cs WHERE cs.course_id = c.id) AS student_count,
              (SELECT COUNT(*) FROM exams e WHERE e.course_id = c.id) AS exam_count,
              c.teacher_id <> ? AS section_only,
              (SELECT GROUP_CONCAT(s.name ORDER BY s.name SEPARATOR ', ') FROM course_sections s JOIN course_batches b ON b.id = s.batch_id
                WHERE b.course_id = c.id AND b.status <> 'ended' AND s.teacher_id = ?) AS my_sections
         FROM courses c WHERE c.teacher_id = ? OR (c.org_id IS NOT NULL AND c.id IN ${SECTION_TEACHER_COURSES}) ORDER BY c.code`, [user.id, user.id, user.id, user.id]);
    return NextResponse.json(rows);
  } finally {
    await conn.end();
  }
}

// Create a course: { code, name, orgId? }   orgId = a school course (the school's plan applies), none = personal course
export async function POST(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const code = String(body.code ?? '').trim().toUpperCase();
  const name = String(body.name ?? '').trim();
  if (!code || code.length > 20) return bad('Course code is required (max 20 characters)');
  if (!name || name.length > 255) return bad('Course name is required (max 255 characters)');

  const orgId = body.orgId ? String(body.orgId) : null;

  const id = randomUUID();
  const conn = await getConnection();
  try {
    const access = await teachingAccess(conn, user, orgId);
    if (!access.ok) return bad(access.error, access.status);
    if (access.scope === 'personal') {
      const limit = await checkPersonalLimit(conn, user.id, access.plan, 'course');
      if (limit) return bad(limit, 402);
    }
    const semester = String(body.semester ?? '').trim().slice(0, 20);
    await conn.execute('INSERT INTO courses (id, teacher_id, code, name, org_id, semester) VALUES (?, ?, ?, ?, ?, ?)',
      [id, user.id, code, name, orgId, semester]);
    // every course starts with one running batch (named after the term), so students can join at once
    const batchId = randomUUID();
    await conn.execute(`INSERT INTO course_batches (id, course_id, name, status, starts_on) VALUES (?, ?, ?, 'active', CURDATE())`,
      [batchId, id, semester || 'Term 1']);
    // sections given when the course is made, e.g. "A, B, C" (more can be added later)
    const names = String(body.sections ?? '').split(/[,\n]/).map((x: string) => x.trim().slice(0, 50)).filter(Boolean);
    for (const n of (names.length ? [...new Set(names)] : ['A']).slice(0, 30)) { // every term has at least one section
      await conn.execute(`INSERT INTO course_sections (id, batch_id, name) VALUES (?, ?, ?)`, [randomUUID(), batchId, n]);
    }
    return NextResponse.json({ id }, { status: 201 });
  } catch (e: any) {
    if (e?.code === 'ER_DUP_ENTRY') return bad(`You already have a course with code ${code}`, 409);
    throw e;
  } finally {
    await conn.end();
  }
}
