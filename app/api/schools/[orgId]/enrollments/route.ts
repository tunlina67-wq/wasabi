// app/api/schools/[orgId]/enrollments/route.ts — a school admin puts students into the school's courses
//   GET  → every student of the school with the courses (term + section) they are in, and the ones still to join
//   POST { csv }                      → import  email,name,student_no,course_code,section  (one row per student per course)
//   POST { email, name?, studentNo?, courseId, sectionId } → add one student by hand
// The term used is the course's PLANNED term if there is one (before the semester starts), else its running term.
//   • the student has an account          → joins the school (if not yet, needs a free seat) and is in the course now
//   • no account yet                      → waits on that course's "still to join" list (the teacher sees it too) and the
//                                           email is pre-approved for the school; signing up puts them in by themselves
// Changing / removing a student later: the course's Students tab (school admins can open every school course).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { parseCsv } from '@/utils/csv';
import { isValidEmail, normalizeEmail } from '@/utils/email';
import { addMember, hasSeat, schoolAdminCheck } from '@/utils/schools';
import { enrolStudent } from '@/utils/schoolEnrol';
import { studentIdTaken } from '@/utils/courseJoin';

type Ctx = { params: Promise<{ orgId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const MAX_ROWS = 2000;
const MAX_CSV_BYTES = 1024 * 1024;

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const { orgId } = await params;
  const conn = await getConnection();
  try {
    const no = await schoolAdminCheck(conn, user, orgId);
    if (no) return bad(no, 403);
    const [students]: any = await conn.execute(
      `SELECT u.id, u.name, u.email, m.student_no, m.given_name, m.status
         FROM org_members m JOIN users u ON u.id = m.user_id
        WHERE m.org_id = ? AND m.is_student = 1 AND m.status IN ('active', 'pending') ORDER BY u.name`, [orgId]);
    const [inCourses]: any = await conn.execute(
      `SELECT cs.student_id, c.id AS course_id, c.code, c.name AS course_name, b.name AS term, b.status AS term_status,
              s.id AS section_id, s.name AS section, r.student_no
         FROM course_students cs JOIN courses c ON c.id = cs.course_id
         LEFT JOIN course_batches b ON b.id = cs.batch_id LEFT JOIN course_sections s ON s.id = cs.section_id
         LEFT JOIN course_join_requests r ON r.course_id = cs.course_id AND r.student_id = cs.student_id
        WHERE c.org_id = ? ORDER BY c.code`, [orgId]);
    const [waiting]: any = await conn.execute(
      `SELECT r.email, r.name, r.student_no, c.id AS course_id, c.code, b.name AS term, b.status AS term_status, s.name AS section
         FROM course_roster r JOIN courses c ON c.id = r.course_id JOIN course_batches b ON b.id = r.batch_id
         LEFT JOIN course_sections s ON s.id = r.section_id
        WHERE c.org_id = ? AND b.status <> 'ended' AND r.claimed_by IS NULL ORDER BY r.email, c.code`, [orgId]);
    const courseOf = (r: any) => ({ courseId: r.course_id, code: r.code, term: r.term, termStatus: r.term_status, section: r.section ?? null, studentNo: r.student_no || null });
    return NextResponse.json({
      students: students.map((s: any) => ({
        id: s.id, name: s.given_name || s.name, email: s.email, studentNo: s.student_no, status: s.status,
        courses: inCourses.filter((c: any) => c.student_id === s.id).map((c: any) => ({ ...courseOf(c), sectionId: c.section_id })),
      })),
      waiting: waiting.map((w: any) => ({ email: w.email, name: w.name, ...courseOf(w) })),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

type Row = { email: string; name: string; studentNo: string | null; course: any; sectionId: string | null; sectionName: string | null; batchId: string };

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const { orgId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }

  const conn = await getConnection();
  try {
    const no = await schoolAdminCheck(conn, user, orgId, true);
    if (no) return bad(no, 403);

    // the school's courses with the term students go into (planned first, else running) and its sections
    const [courses]: any = await conn.execute(`SELECT id, code, name FROM courses WHERE org_id = ?`, [orgId]);
    const termOf = new Map<string, { id: string; name: string; status: string } | null>();
    const target = async (courseId: string) => {
      if (!termOf.has(courseId)) {
        const [[b]]: any = await conn.execute(
          `SELECT id, name, status FROM course_batches WHERE course_id = ? AND status IN ('planned', 'active')
            ORDER BY status = 'planned' DESC, created_at DESC LIMIT 1`, [courseId]);
        termOf.set(courseId, b ?? null);
      }
      return termOf.get(courseId)!;
    };
    const sectionIn = async (batchId: string, name: string, create: boolean) => {
      const [[s]]: any = await conn.execute(`SELECT id, name FROM course_sections WHERE batch_id = ? AND LOWER(name) = LOWER(?)`, [batchId, name]);
      if (s || !create) return s ?? null;
      const { randomUUID } = await import('crypto');
      const id = randomUUID();
      await conn.execute(`INSERT INTO course_sections (id, batch_id, name) VALUES (?, ?, ?)`, [id, batchId, name.slice(0, 50)]);
      return { id, name: name.slice(0, 50) };
    };

    const result = { enrolled: 0, moved: 0, waiting: 0, skipped: [] as { row: number; email: string; reason: string }[] };

    // one row → in the course now, or on its waiting list
    const place = async (r: Row): Promise<string | null> => {
      const [[acc]]: any = await conn.execute(`SELECT id, role FROM users WHERE LOWER(email) = ?`, [r.email]);
      if (acc && acc.role !== 'student') return `an existing ${acc.role} account uses this email`;
      if (r.studentNo) {
        const clash = await studentIdTaken(conn, r.course.id, r.batchId, r.studentNo, acc?.id ?? '');
        if (clash) return `student ID ${r.studentNo} is already used by ${clash} in ${r.course.code} this term`;
      }
      if (acc) {
        const [[mem]]: any = await conn.execute(`SELECT status, is_student FROM org_members WHERE org_id = ? AND user_id = ?`, [orgId, acc.id]);
        if (!(mem?.status === 'active' && mem.is_student)) {
          if (!(await hasSeat(conn, orgId))) return 'no free student seat in the school plan';
          await addMember(conn, orgId, acc.id, { isStudent: true, status: 'active', studentNo: r.studentNo, via: 'roster', decidedBy: user.id });
          if (r.name) await conn.execute(`UPDATE org_members SET given_name = COALESCE(given_name, ?) WHERE org_id = ? AND user_id = ?`, [r.name, orgId, acc.id]);
        }
        const isNew = await enrolStudent(conn, {
          courseId: r.course.id, courseCode: r.course.code, courseName: r.course.name, batchId: r.batchId, sectionId: r.sectionId,
          sectionName: r.sectionName, studentId: acc.id, studentNo: r.studentNo, givenName: r.name || null, actorId: user.id,
        });
        if (isNew) result.enrolled++; else result.moved++;
        return null;
      }
      // no account yet: the course's still-to-join list + pre-approved for the school
      await conn.execute(
        `INSERT INTO course_roster (course_id, batch_id, section_id, email, name, student_no, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE batch_id = VALUES(batch_id), section_id = VALUES(section_id), name = VALUES(name),
                                 student_no = VALUES(student_no), uploaded_by = VALUES(uploaded_by)`,
        [r.course.id, r.batchId, r.sectionId, r.email, r.name || r.email, r.studentNo, user.id]);
      await conn.execute(
        `INSERT INTO org_roster (org_id, email, name, student_no, member_role, uploaded_by) VALUES (?, ?, ?, ?, 'student', ?)
         ON DUPLICATE KEY UPDATE name = COALESCE(NULLIF(VALUES(name), ''), name), student_no = COALESCE(VALUES(student_no), student_no),
                                 uploaded_by = VALUES(uploaded_by)`,
        [orgId, r.email, r.name || r.email, r.studentNo, user.id]);
      result.waiting++;
      return null;
    };

    // ---- one student by hand ----
    if (typeof body.csv !== 'string') {
      const email = normalizeEmail(String(body.email ?? ''));
      if (!isValidEmail(email)) return bad('Give a valid email');
      const course = courses.find((c: any) => c.id === String(body.courseId ?? ''));
      if (!course) return bad('Choose a course of this school');
      const term = await target(course.id);
      if (!term) return bad(`${course.code} has no running or planned term: prepare one first`);
      const [[sec]]: any = body.sectionId
        ? await conn.execute(`SELECT id, name FROM course_sections WHERE id = ? AND batch_id = ?`, [String(body.sectionId), term.id])
        : [[null]];
      if (body.sectionId && !sec) return bad('That section is not in the course term');
      const reason = await place({
        email, name: String(body.name ?? '').trim().slice(0, 255), studentNo: String(body.studentNo ?? '').trim().slice(0, 30) || null,
        course, batchId: term.id, sectionId: sec?.id ?? null, sectionName: sec?.name ?? null,
      });
      if (reason) return bad(reason[0].toUpperCase() + reason.slice(1), 409);
      return NextResponse.json({ ok: true, ...result, term: term.name });
    }

    // ---- a CSV list ----
    const csv: string = body.csv;
    if (!csv.trim()) return bad('The file is empty');
    if (Buffer.byteLength(csv) > MAX_CSV_BYTES) return bad('The file is larger than 1 MB');
    const { headers, rows } = parseCsv(csv);
    if (!headers.includes('email') || !headers.includes('course_code')) return bad('The first row must name the columns: email, name, student_no, course_code, section');
    if (!rows.length) return bad('No rows found under the header');
    if (rows.length > MAX_ROWS) return bad(`At most ${MAX_ROWS} rows per upload`);
    const createSections = body.createSections !== false;
    const seen = new Set<string>();

    for (let i = 0; i < rows.length; i++) {
      const x = rows[i];
      const line = i + 2;
      const email = normalizeEmail(x.email ?? '');
      const skip = (reason: string) => result.skipped.push({ row: line, email: x.email ?? '', reason });
      if (!isValidEmail(email)) { skip('not a valid email'); continue; }
      const code = (x.course_code ?? x.course ?? '').trim().toUpperCase();
      const course = courses.find((c: any) => String(c.code).toUpperCase() === code);
      if (!course) { skip(code ? `no school course ${code}` : 'course_code is missing'); continue; }
      const key = `${email}|${course.id}`;
      if (seen.has(key)) { skip(`listed twice for ${code}`); continue; }
      seen.add(key);
      const term = await target(course.id);
      if (!term) { skip(`${code} has no running or planned term`); continue; }
      const secName = (x.section ?? '').trim();
      const sec = secName ? await sectionIn(term.id, secName, createSections) : null;
      if (secName && !sec) { skip(`${code} has no section ${secName}`); continue; }
      const reason = await place({
        email, name: (x.name ?? '').trim().slice(0, 255), studentNo: (x.student_no ?? x.student_id ?? '').trim().slice(0, 30) || null,
        course, batchId: term.id, sectionId: sec?.id ?? null, sectionName: sec?.name ?? null,
      });
      if (reason) skip(reason);
    }
    return NextResponse.json({ ok: true, ...result });
  } finally {
    await conn.end();
  }
}
