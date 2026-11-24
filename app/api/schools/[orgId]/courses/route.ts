// app/api/schools/[orgId]/courses/route.ts
//   GET  → every course of THIS school: teacher, counts, its running and next (planned) term with sections and how many
//          students each section has; plus the school's active teachers (school admins only)
//   POST { code, name, teacherId, term, startsOn?, endsOn?, sections, start? } → a school admin makes a course for a teacher
//          of the school, with its first term and sections (start = running now; otherwise planned, started later)
//   POST { csv, start? } → import many: course_code, course_name, term, section, teacher_email (one row per section).
//          A course has one or more sections; each section can have its own teacher (the first row's teacher owns a new
//          course). Existing courses / terms / sections are found by code / name and filled in; nothing is deleted.
import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { isActiveSchoolTeacher } from '@/utils/schoolCourses';
import { schoolAdminCheck } from '@/utils/schools';
import { notify } from '@/utils/notify';
import { parseCsv } from '@/utils/csv';

type Ctx = { params: Promise<{ orgId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const { orgId } = await params;
  const conn = await getConnection();
  try {
    const no = await schoolAdminCheck(conn, user, orgId);
    if (no) return bad(no, 403);

    const [courses]: any = await conn.execute(
      `SELECT c.id, c.code, c.name, c.semester, c.created_at, c.teacher_id, u.name AS teacher_name, u.email AS teacher_email,
              (SELECT COUNT(*) FROM course_students cs WHERE cs.course_id = c.id) AS students,
              (SELECT COUNT(*) FROM exams e WHERE e.course_id = c.id) AS exams,
              (SELECT COUNT(*) FROM exam_attempts a JOIN exams e ON e.id = a.exam_id WHERE e.course_id = c.id) AS attempts,
              (SELECT 1 FROM org_members om WHERE om.org_id = c.org_id AND om.user_id = c.teacher_id AND om.is_teacher = 1 AND om.status = 'active') AS teacher_active
         FROM courses c JOIN users u ON u.id = c.teacher_id
        WHERE c.org_id = ? ORDER BY c.code, c.semester DESC`, [orgId]);
    // terms that are running or planned, with their sections and how many students / still-to-join each has
    const [terms]: any = await conn.execute(
      `SELECT b.id, b.course_id, b.name, b.status, b.starts_on, b.ends_on FROM course_batches b JOIN courses c ON c.id = b.course_id
        WHERE c.org_id = ? AND b.status IN ('active', 'planned') ORDER BY b.created_at`, [orgId]);
    const [secs]: any = await conn.execute(
      `SELECT s.id, s.batch_id, s.name, (SELECT u.name FROM users u WHERE u.id = s.teacher_id) AS teacher_name,
              (SELECT COUNT(*) FROM course_students cs WHERE cs.section_id = s.id) AS students,
              (SELECT COUNT(*) FROM course_roster r WHERE r.section_id = s.id AND r.claimed_by IS NULL) AS waiting
         FROM course_sections s JOIN course_batches b ON b.id = s.batch_id JOIN courses c ON c.id = b.course_id
        WHERE c.org_id = ? AND b.status IN ('active', 'planned') ORDER BY s.name`, [orgId]);
    const [teachers]: any = await conn.execute(
      `SELECT u.id, u.name, u.email FROM org_members m JOIN users u ON u.id = m.user_id
        WHERE m.org_id = ? AND m.is_teacher = 1 AND m.status = 'active' ORDER BY u.name`, [orgId]);

    return NextResponse.json({
      courses: courses.map((c: any) => ({
        ...c, students: Number(c.students), exams: Number(c.exams), attempts: Number(c.attempts), teacher_active: !!c.teacher_active,
        terms: terms.filter((t: any) => t.course_id === c.id).map((t: any) => ({
          id: t.id, name: t.name, status: t.status, startsOn: t.starts_on, endsOn: t.ends_on,
          sections: secs.filter((s: any) => s.batch_id === t.id).map((s: any) => ({ id: s.id, name: s.name, students: Number(s.students), waiting: Number(s.waiting), teacher: s.teacher_name ?? null })),
        })),
      })),
      teachers,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const { orgId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  if (typeof body.csv === 'string') return importCourses(user, orgId, body.csv, !!body.start);
  const code = String(body.code ?? '').trim().toUpperCase();
  const name = String(body.name ?? '').trim();
  const teacherId = String(body.teacherId ?? '');
  const term = String(body.term ?? '').trim().slice(0, 20);
  if (!code || code.length > 20) return bad('Course code is required (max 20 characters)');
  if (!name || name.length > 255) return bad('Course name is required');
  if (!term) return bad('Name the term, for example "1/2027"');
  const sections = [...new Set(String(body.sections ?? '').split(/[,\n]/).map((x: string) => x.trim().slice(0, 50)).filter(Boolean))].slice(0, 30);

  const conn = await getConnection();
  try {
    const no = await schoolAdminCheck(conn, user, orgId, true);
    if (no) return bad(no, 403);
    if (!(await isActiveSchoolTeacher(conn, orgId, teacherId))) return bad('Choose an active teacher of this school');
    const id = randomUUID();
    const batchId = randomUUID();
    await conn.beginTransaction();
    try {
      await conn.execute('INSERT INTO courses (id, teacher_id, code, name, org_id, semester) VALUES (?, ?, ?, ?, ?, ?)', [id, teacherId, code, name, orgId, term]);
      await conn.execute(`INSERT INTO course_batches (id, course_id, name, status, starts_on, ends_on) VALUES (?, ?, ?, ?, COALESCE(?, IF(? = 'active', CURDATE(), NULL)), ?)`,
        [batchId, id, term, body.start ? 'active' : 'planned', day(body.startsOn), body.start ? 'active' : 'planned', day(body.endsOn)]);
      for (const n of sections.length ? sections : ['A']) await conn.execute(`INSERT INTO course_sections (id, batch_id, name) VALUES (?, ?, ?)`, [randomUUID(), batchId, n]);
      await conn.commit();
    } catch (e: any) {
      await conn.rollback().catch(() => {});
      if (e?.code === 'ER_DUP_ENTRY') return bad(`That teacher already has a course ${code} in ${term}`, 409);
      throw e;
    }
    if (teacherId !== user.id) {
      await notify(conn, teacherId, { type: 'course_assigned', title: `New course for you: ${code}`, body: `${code} – ${name} · ${term}. Made by your school admin.`, link: `/teacher/courses/${id}` });
    }
    return NextResponse.json({ ok: true, id }, { status: 201 });
  } finally {
    await conn.end();
  }
}

// ---- the course list import (school admins) ----
async function importCourses(user: { id: string; role: string }, orgId: string, csv: string, start: boolean) {
  if (!csv.trim()) return bad('The file is empty');
  if (Buffer.byteLength(csv) > 1024 * 1024) return bad('The file is larger than 1 MB');
  const { headers, rows } = parseCsv(csv);
  for (const h of ['course_code', 'term', 'section', 'teacher_email']) {
    if (!headers.includes(h)) return bad('The first row must name the columns: course_code, course_name, term, section, teacher_email');
  }
  if (!rows.length) return bad('No rows found under the header');
  if (rows.length > 2000) return bad('At most 2000 rows per upload');

  const conn = await getConnection();
  try {
    const no = await schoolAdminCheck(conn, user, orgId, true);
    if (no) return bad(no, 403);
    const [teachers]: any = await conn.execute(
      `SELECT u.id, LOWER(u.email) AS email, u.name FROM org_members m JOIN users u ON u.id = m.user_id
        WHERE m.org_id = ? AND m.is_teacher = 1 AND m.status = 'active'`, [orgId]);
    const result = { courses: 0, terms: 0, sections: 0, teachersSet: 0, unchanged: 0, skipped: [] as { row: number; reason: string }[] };
    const told = new Set<string>();

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const line = i + 2;
      const skip = (reason: string) => result.skipped.push({ row: line, reason });
      const code = String(r.course_code ?? '').trim().toUpperCase().slice(0, 20);
      const cname = String(r.course_name ?? '').trim().slice(0, 255);
      const term = String(r.term ?? '').trim().slice(0, 20);
      const secName = String(r.section ?? '').trim().slice(0, 50) || 'A';
      const email = String(r.teacher_email ?? '').trim().toLowerCase();
      if (!code) { skip('course_code is missing'); continue; }
      if (!term) { skip(`${code}: term is missing`); continue; }
      const t = teachers.find((x: any) => x.email === email);
      if (!t) { skip(`${code} ${secName}: ${email || 'teacher_email'} is not an active teacher of this school (add or invite them first)`); continue; }

      // the course (by code in this school); a new one belongs to this row's teacher
      let [[course]]: any = await conn.execute(`SELECT id, code, name, teacher_id FROM courses WHERE org_id = ? AND UPPER(code) = ? ORDER BY created_at LIMIT 1`, [orgId, code]);
      if (!course) {
        if (!cname) { skip(`${code}: a new course needs course_name`); continue; }
        const id = randomUUID();
        await conn.execute('INSERT INTO courses (id, teacher_id, code, name, org_id, semester) VALUES (?, ?, ?, ?, ?, ?)', [id, t.id, code, cname, orgId, term]);
        course = { id, code, name: cname, teacher_id: t.id };
        result.courses++;
        if (t.id !== user.id) {
          await notify(conn, t.id, { type: 'course_assigned', title: `New course for you: ${code}`, body: `${code} – ${cname} · ${term}. Made by your school admin.`, link: `/teacher/courses/${id}` });
          told.add(`${t.id}:${id}`);
        }
      }
      // the term (by name, not ended): new = running now when asked and none runs, otherwise planned
      let [[batch]]: any = await conn.execute(`SELECT id FROM course_batches WHERE course_id = ? AND name = ? AND status <> 'ended' LIMIT 1`, [course.id, term]);
      if (!batch) {
        const [[running]]: any = await conn.execute(`SELECT 1 AS x FROM course_batches WHERE course_id = ? AND status = 'active' LIMIT 1`, [course.id]);
        const id = randomUUID();
        const status = start && !running ? 'active' : 'planned';
        await conn.execute(`INSERT INTO course_batches (id, course_id, name, status, starts_on) VALUES (?, ?, ?, ?, ?)`,
          [id, course.id, term, status, status === 'active' ? new Date().toISOString().slice(0, 10) : null]);
        batch = { id };
        result.terms++;
      }
      // the section, and its teacher (the course's own teacher = no extra teacher)
      const want = t.id === course.teacher_id ? null : t.id;
      const [[sec]]: any = await conn.execute(`SELECT id, teacher_id FROM course_sections WHERE batch_id = ? AND LOWER(name) = LOWER(?)`, [batch.id, secName]);
      if (!sec) {
        await conn.execute(`INSERT INTO course_sections (id, batch_id, name, teacher_id) VALUES (?, ?, ?, ?)`, [randomUUID(), batch.id, secName, want]);
        result.sections++;
      } else if ((sec.teacher_id ?? null) !== want) {
        await conn.execute(`UPDATE course_sections SET teacher_id = ? WHERE id = ?`, [want, sec.id]);
        result.teachersSet++;
      } else { result.unchanged++; continue; }
      if (want && want !== user.id && !told.has(`${want}:${course.id}:${secName}`)) {
        await notify(conn, want, { type: 'section_assigned', title: `You teach ${code} section ${secName}`,
          body: `${code} – ${course.name} · ${term}. Set by your school admin.`, link: `/teacher/courses/${course.id}` });
        told.add(`${want}:${course.id}:${secName}`);
      }
    }
    return NextResponse.json({ ok: true, ...result });
  } finally {
    await conn.end();
  }
}
