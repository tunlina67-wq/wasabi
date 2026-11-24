// utils/access.ts   — NEW file
// ONE rule for "may this person manage this course / exam":
//   • its own teacher                          → yes
//   • the teacher of one of its sections        → yes (a school course can have another teacher per section)
//   • a school admin of the course's school     → yes, for that school's courses only (never anyone's individual courses)
//   • a platform admin                          → yes, everything
// Writing is refused for the teacher of a SCHOOL course while the school's plan is not active (read-only then);
// school admins and platform admins can still manage (tidy up, delete, move courses).
import { NextResponse } from 'next/server';
import { activeSubscription } from '@/utils/plans';

type User = { id: string; role: string };
export type Level = 'owner' | 'section_teacher' | 'school_admin' | 'platform_admin';

// SQL: the courses where this user teaches a section (one placeholder: the user id)
export const SECTION_TEACHER_COURSES = `(SELECT stb.course_id FROM course_sections sts JOIN course_batches stb ON stb.id = sts.batch_id WHERE sts.teacher_id = ?)`;

export const isStaff = (u: User) => u.role === 'teacher' || u.role === 'admin';

// SQL piece for "rows I may manage". col = the teacher column, courseCol = the course column of the same row.
//   conn.execute(`SELECT … FROM exams WHERE id = ? AND ${s.sql}`, [id, ...s.args])
export function manageScope(user: User, col = 'teacher_id', courseCol = 'course_id'): { sql: string; args: string[] } {
  if (user.role === 'admin') return { sql: '1 = 1', args: [] };
  return {
    sql: `(${col} = ? OR ${courseCol} IN (SELECT sc.id FROM courses sc JOIN org_members sm ON sm.org_id = sc.org_id
            WHERE sm.user_id = ? AND sm.is_admin = 1 AND sm.status = 'active') OR ${courseCol} IN ${SECTION_TEACHER_COURSES}
            OR ${courseCol} IN (SELECT oc.id FROM courses oc WHERE oc.teacher_id = ?))`,
    args: [user.id, user.id, user.id, user.id],
  };
}

async function levelFor(conn: any, user: User, teacherId: string, orgId: string | null, courseId?: string | null): Promise<Level | null> {
  if (user.role === 'admin') return 'platform_admin';
  if (teacherId === user.id) return 'owner';
  if (orgId) {
    const [r]: any = await conn.execute(
      `SELECT 1 FROM org_members WHERE org_id = ? AND user_id = ? AND is_admin = 1 AND status = 'active'`, [orgId, user.id]);
    if (r.length) return 'school_admin';
    // teaches one of its sections (and is still an active teacher of the school)
    if (courseId) {
      const [t]: any = await conn.execute(
        `SELECT 1 FROM course_sections s JOIN course_batches b ON b.id = s.batch_id
           JOIN org_members m ON m.org_id = ? AND m.user_id = s.teacher_id AND m.is_teacher = 1 AND m.status = 'active'
          WHERE b.course_id = ? AND s.teacher_id = ? LIMIT 1`, [orgId, courseId, user.id]);
      if (t.length) return 'section_teacher';
    }
  }
  return null;
}

// null = may write; otherwise the reason
async function writeBlock(conn: any, level: Level, orgId: string | null): Promise<string | null> {
  if ((level !== 'owner' && level !== 'section_teacher') || !orgId) return null;
  const sub = await activeSubscription(conn, 'org', orgId);
  return sub ? null : "The school's plan has ended: school courses are read-only until it is renewed.";
}

export async function courseAccess(conn: any, user: User, courseId: string, want: 'read' | 'write' = 'read') {
  const [rows]: any = await conn.execute(`SELECT * FROM courses WHERE id = ?`, [courseId]);
  const course = rows[0];
  if (!course) return { error: NextResponse.json({ error: 'Course not found' }, { status: 404 }) };
  const level = await levelFor(conn, user, course.teacher_id, course.org_id ?? null, course.id);
  if (!level) return { error: NextResponse.json({ error: 'Course not found' }, { status: 404 }) };
  if (want === 'write') {
    const block = await writeBlock(conn, level, course.org_id ?? null);
    if (block) return { error: NextResponse.json({ error: block }, { status: 402 }) };
  }
  return { course, level };
}

export async function examAccess(conn: any, user: User, examId: string, want: 'read' | 'write' = 'read') {
  const [rows]: any = await conn.execute(
    `SELECT e.*, c.org_id, c.teacher_id AS course_teacher_id FROM exams e LEFT JOIN courses c ON c.id = e.course_id WHERE e.id = ?`, [examId]);
  const exam = rows[0];
  if (!exam) return { error: NextResponse.json({ error: 'Exam not found' }, { status: 404 }) };
  const level = exam.course_teacher_id && exam.course_teacher_id === user.id && user.role !== 'admin' ? 'owner'
    : await levelFor(conn, user, exam.teacher_id, exam.org_id ?? null, exam.course_id ?? null);
  if (!level) return { error: NextResponse.json({ error: 'Exam not found' }, { status: 404 }) };
  if (want === 'write') {
    const block = await writeBlock(conn, level, exam.org_id ?? null);
    if (block) return { error: NextResponse.json({ error: block }, { status: 402 }) };
  }
  return { exam, level };
}

// Students who may see an exam: enrolled in its course AND in its batch / section when the exam is limited to one.
// Use with an exams alias `e` and a course_students alias `cs`.
// exam_sections: no rows = every section of the term; rows = only those sections
export const EXAM_AUDIENCE_SQL = `(e.batch_id IS NULL OR cs.batch_id = e.batch_id)
  AND (NOT EXISTS (SELECT 1 FROM exam_sections xs WHERE xs.exam_id = e.id)
       OR EXISTS (SELECT 1 FROM exam_sections xs WHERE xs.exam_id = e.id AND xs.section_id = cs.section_id))`;

// When nobody chose a section: a term with exactly one section puts the student there (otherwise none: the teacher places them)
export async function defaultSection(conn: any, batchId: string | null): Promise<string | null> {
  if (!batchId) return null;
  const [r]: any = await conn.execute(`SELECT id FROM course_sections WHERE batch_id = ? LIMIT 2`, [batchId]);
  return r.length === 1 ? r[0].id : null;
}

// Check that sectionIds all belong to this course and one term; returns that term's id, or an error text.
export async function checkSections(conn: any, courseId: string, sectionIds: string[]): Promise<{ batchId: string } | { error: string }> {
  const marks = sectionIds.map(() => '?').join(',');
  const [rows]: any = await conn.execute(
    `SELECT s.id, s.batch_id FROM course_sections s JOIN course_batches b ON b.id = s.batch_id
      WHERE b.course_id = ? AND s.id IN (${marks})`, [courseId, ...sectionIds]);
  if (rows.length !== new Set(sectionIds).size) return { error: 'A chosen section does not belong to this course' };
  const batches = new Set(rows.map((r: any) => r.batch_id));
  if (batches.size !== 1) return { error: 'Choose sections of one term' };
  return { batchId: rows[0].batch_id };
}

// The sections an exam's questions can be limited to: the exam's own sections, or every section of its term.
export async function examSectionChoices(conn: any, examId: string): Promise<{ id: string; name: string }[]> {
  const [own]: any = await conn.execute(
    `SELECT s.id, s.name FROM exam_sections es JOIN course_sections s ON s.id = es.section_id
      WHERE es.exam_id = ? ORDER BY s.name`, [examId]);
  if (own.length) return own;
  const [e]: any = await conn.execute(`SELECT batch_id FROM exams WHERE id = ?`, [examId]);
  if (!e[0]?.batch_id) return [];
  const [all]: any = await conn.execute(`SELECT id, name FROM course_sections WHERE batch_id = ? ORDER BY name`, [e[0].batch_id]);
  return all;
}

// A question's sections from the request: [] / missing / every choice = every section (stored as no rows).
export async function pickQuestionSections(conn: any, examId: string, raw: unknown): Promise<{ ids: string[] } | { error: string }> {
  if (!Array.isArray(raw) || raw.length === 0) return { ids: [] };
  const ids = [...new Set(raw.map(String))];
  const choices = new Set((await examSectionChoices(conn, examId)).map((s) => s.id));
  if (ids.some((x) => !choices.has(x))) return { error: 'A chosen section does not sit this exam' };
  return { ids: ids.length === choices.size ? [] : ids };
}

export async function setQuestionSections(conn: any, questionId: string, sectionIds: string[]) {
  await conn.execute(`DELETE FROM question_sections WHERE question_id = ?`, [questionId]);
  for (const sid of new Set(sectionIds)) await conn.execute(`INSERT INTO question_sections (question_id, section_id) VALUES (?, ?)`, [questionId, sid]);
}

export async function setExamSections(conn: any, examId: string, sectionIds: string[]) {
  await conn.execute(`DELETE FROM exam_sections WHERE exam_id = ?`, [examId]);
  for (const sid of new Set(sectionIds)) await conn.execute(`INSERT INTO exam_sections (exam_id, section_id) VALUES (?, ?)`, [examId, sid]);
}
