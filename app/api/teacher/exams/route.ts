import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { parseExamDetails } from '@/utils/exam';
import { isMode } from '@/utils/examRules';
import { teachingAccess, checkPersonalLimit, checkModeAndRules } from '@/utils/plans';
import { checkSections, setExamSections } from '@/utils/access';

import { isStaff } from '@/utils/access';
import { courseAccess, SECTION_TEACHER_COURSES, EXAM_AUDIENCE_SQL } from '@/utils/access';
const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });

// Create an exam (draft)
export async function POST(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }

  const parsed = parseExamDetails(body);
  if ('error' in parsed) return bad(parsed.error);
  const { title, description, duration, start, end } = parsed.value;
  const courseId = String(body.courseId ?? '');
  const mode = body.mode === 'notes' ? 'open_book' : body.mode ?? 'light'; // 'Notes allowed' is no longer offered
  if (!courseId) return bad('Choose a course');
  if (!isMode(mode)) return bad('Unknown exam mode');


  const id = randomUUID();
  const conn = await getConnection();
  try {
    // its teacher, a teacher of one of its sections, or a school admin of its school
    const ca = await courseAccess(conn, user, courseId, 'write');
    if ('error' in ca) return ca.error;
    const c = [ca.course];

    // an approved teacher (or a platform admin)
    const access = await teachingAccess(conn, user);
    if (!access.ok) return bad(access.error, access.status);
    if (access.scope === 'personal') {
      const limit = await checkPersonalLimit(conn, user.id, access.plan, 'exam');
      if (limit) return bad(limit, 402);
    }
    const modeProblem = checkModeAndRules(access.plan, mode);
    if (modeProblem) return bad(modeProblem, 402);

    // who sits it: the chosen sections (of one term), or every section of the running term
    const sectionIds: string[] = Array.isArray(body.sectionIds) ? body.sectionIds.map(String).slice(0, 50) : body.sectionId ? [String(body.sectionId)] : [];
    let batchId: string | null = null;
    if (sectionIds.length) {
      const chk = await checkSections(conn, courseId, sectionIds);
      if ('error' in chk) return bad(chk.error);
      batchId = chk.batchId;
    } else {
      const [ab]: any = await conn.execute(`SELECT id FROM course_batches WHERE course_id = ? AND status = 'active' LIMIT 1`, [courseId]);
      batchId = ab[0]?.id ?? null;
      if (!batchId) return bad('Start a term of this course first (open the course → Terms & sections)', 409);
    }
    // question sets (A, B, …: shared questions + questions only in one set) and shuffling, same as the exam settings
    const setCount = Number.isInteger(Number(body.setCount)) ? Math.min(5, Math.max(1, Number(body.setCount))) : 1;
    const shuffleQ = body.shuffleQuestions === undefined ? true : !!body.shuffleQuestions;
    const shuffleO = body.shuffleOptions === undefined ? true : !!body.shuffleOptions;

    await conn.execute(
      `INSERT INTO exams (id, teacher_id, course_id, mode, title, description, duration_minutes, start_time, end_time, batch_id,
                          set_count, shuffle_questions, shuffle_options)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, user.id, courseId, mode, title, description, duration, start, end, batchId, setCount, shuffleQ, shuffleO]
    );
    if (sectionIds.length) await setExamSections(conn, id, sectionIds);
  } finally {
    await conn.end();
  }
  return NextResponse.json({ id }, { status: 201 });
}

// List my exams
export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);

  const conn = await getConnection();
  try {
    const [rows]: any = await conn.execute(
      `SELECT e.id, e.title, e.status, e.mode, e.duration_minutes, e.start_time, e.end_time, e.created_at,
              c.code AS course_code, NULL AS org_id, e.is_practice,
              (SELECT GROUP_CONCAT(s.name ORDER BY s.name SEPARATOR ', ') FROM exam_sections xs JOIN course_sections s ON s.id = xs.section_id WHERE xs.exam_id = e.id) AS section_name,
              (SELECT b.name FROM course_batches b WHERE b.id = e.batch_id) AS batch_name,
              (SELECT COUNT(*) FROM exam_attempts a WHERE a.exam_id = e.id) AS attempts,
              (SELECT COUNT(*) FROM exam_attempts a WHERE a.exam_id = e.id AND a.submitted_at IS NOT NULL) AS handed_in,
              (SELECT COUNT(*) FROM course_students cs WHERE cs.course_id = e.course_id AND ${EXAM_AUDIENCE_SQL}) AS students
         FROM exams e LEFT JOIN courses c ON c.id = e.course_id
        WHERE e.teacher_id = ? OR e.course_id IN (SELECT oc.id FROM courses oc WHERE oc.teacher_id = ?)
           OR e.course_id IN ${SECTION_TEACHER_COURSES} ORDER BY e.created_at DESC`,
      [user.id, user.id, user.id]
    );
    // students: everyone who sits it (enrolled in its course and section); a student who left after writing still counts
    return NextResponse.json(rows.map((r: any) => ({
      ...r, attempts: Number(r.attempts), handed_in: Number(r.handed_in),
      students: Math.max(Number(r.students), Number(r.attempts)),
    })));
  } finally {
    await conn.end();
  }
}