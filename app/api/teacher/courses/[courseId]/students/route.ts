import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';

import { courseAccess, defaultSection, isStaff } from '@/utils/access';
import { notify } from '@/utils/notify';
const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });
type Ctx = { params: Promise<{ courseId: string }> };

const courseOrg = async (conn: any, courseId: string): Promise<string | null> => {
  const [r]: any = await conn.execute('SELECT org_id FROM courses WHERE id = ?', [courseId]);
  return r[0]?.org_id ?? null;
};

function idsFrom(body: any): string[] {
  return Array.isArray(body?.studentIds) ? body.studentIds.map(String).slice(0, 500) : [];
}

// Add students: { studentIds: [...] }
export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const ids = idsFrom(body);
  if (ids.length === 0) return bad('Choose at least one student');

  const conn = await getConnection();
  try {
    const acc = await courseAccess(conn, user, courseId, 'write');
    if ('error' in acc) return acc.error;
    const orgId = await courseOrg(conn, courseId);
    // they go into the chosen section (of the running batch), or just the running batch
    const [ab]: any = await conn.execute(`SELECT id FROM course_batches WHERE course_id = ? AND status = 'active' LIMIT 1`, [courseId]);
    const batchId: string | null = ab[0]?.id ?? null;
    let sectionId: string | null = await defaultSection(conn, batchId); // the only section of the term, if there is just one
    if (body.sectionId) {
      const [sec]: any = await conn.execute(
        `SELECT s.id, s.batch_id FROM course_sections s JOIN course_batches b ON b.id = s.batch_id WHERE s.id = ? AND b.course_id = ?`,
        [String(body.sectionId), courseId]);
      if (!sec[0]) return bad('Section not found');
      sectionId = sec[0].id;
    }
    let added = 0;
    for (const sid of ids) {
      // a school course only takes active students of that school
      const [r]: any = orgId
        ? await conn.execute(
            `INSERT IGNORE INTO course_students (course_id, student_id, batch_id, section_id)
             SELECT ?, m.user_id, ?, ? FROM org_members m
              WHERE m.org_id = ? AND m.user_id = ? AND m.is_student = 1 AND m.status = 'active'`, [courseId, batchId, sectionId, orgId, sid])
        : await conn.execute(
            `INSERT IGNORE INTO course_students (course_id, student_id, batch_id, section_id)
             SELECT ?, id, ?, ? FROM users WHERE id = ? AND role = 'student'`, [courseId, batchId, sectionId, sid]);
      added += r.affectedRows;
    }
    return NextResponse.json({ added }, { status: 201 });
  } finally {
    await conn.end();
  }
}

// Remove students: { studentIds: [...] }
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const ids = idsFrom(body);
  if (ids.length === 0) return bad('Choose at least one student');

  const conn = await getConnection();
  try {
    const acc = await courseAccess(conn, user, courseId, 'write');
    if ('error' in acc) return acc.error;
    let removed = 0;
    for (const sid of ids) {
      const [r]: any = await conn.execute(
        'DELETE FROM course_students WHERE course_id = ? AND student_id = ?', [courseId, sid]);
      // their old "accepted" request goes too, so the course no longer shows as joined for them (they can ask again)
      await conn.execute(`DELETE FROM course_join_requests WHERE course_id = ? AND student_id = ?`, [courseId, sid]);
      // their list row (if any) is open again: they must ask to join again
      await conn.execute(`UPDATE course_roster SET claimed_by = NULL, claimed_at = NULL, note = ? WHERE course_id = ? AND email = (SELECT LOWER(email) FROM users WHERE id = ?)`,
        [`Removed from the course ${new Date().toISOString().slice(0, 10)}: must ask to join again`, courseId, sid]);
      removed += r.affectedRows;
      if (r.affectedRows) await notify(conn, sid, { type: 'course_removed', title: `You were removed from ${acc.course.code}`,
        body: `${acc.course.code} – ${acc.course.name}. Results of exams you already took are kept. Ask your teacher if this is a mistake.`, link: '/student/dashboard' });
    }
    return NextResponse.json({ removed });
  } finally {
    await conn.end();
  }
}

// Move students to another course of mine: { studentIds, toCourseId, toSectionId? }
// They leave this course and join the other one's running term (in that section). Results of exams already taken stay
// with this course's exams. A school course only takes active students of that school (others are skipped).
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const ids = idsFrom(body);
  const toCourseId = String(body.toCourseId ?? '');
  if (ids.length === 0) return bad('Choose at least one student');
  if (!toCourseId || toCourseId === courseId) return bad('Choose another course');

  const conn = await getConnection();
  try {
    const from = await courseAccess(conn, user, courseId, 'write');
    if ('error' in from) return from.error;
    const to = await courseAccess(conn, user, toCourseId, 'write');
    if ('error' in to) return to.error;
    const [ab]: any = await conn.execute(`SELECT id, name FROM course_batches WHERE course_id = ? AND status = 'active' LIMIT 1`, [toCourseId]);
    if (!ab[0]) return bad(`${to.course.code} has no running term to move them into`, 409);
    const batchId: string = ab[0].id;
    let sectionId: string | null = await defaultSection(conn, batchId);
    if (body.toSectionId) {
      const [sec]: any = await conn.execute(`SELECT id FROM course_sections WHERE id = ? AND batch_id = ?`, [String(body.toSectionId), batchId]);
      if (!sec[0]) return bad('That section is not in the other course’s running term');
      sectionId = sec[0].id;
    }
    const toOrg = await courseOrg(conn, toCourseId);
    let moved = 0;
    const skipped: string[] = [];
    for (const sid of ids) {
      const [[st]]: any = await conn.execute(
        `SELECT u.name, (SELECT r.student_no FROM course_join_requests r WHERE r.course_id = ? AND r.student_id = u.id) AS student_no,
                (SELECT r.given_name FROM course_join_requests r WHERE r.course_id = ? AND r.student_id = u.id) AS given_name
           FROM course_students cs JOIN users u ON u.id = cs.student_id WHERE cs.course_id = ? AND cs.student_id = ?`, [courseId, courseId, courseId, sid]);
      if (!st) continue; // not in this course
      if (toOrg) {
        const [m]: any = await conn.execute(`SELECT 1 FROM org_members WHERE org_id = ? AND user_id = ? AND is_student = 1 AND status = 'active'`, [toOrg, sid]);
        if (!m.length) { skipped.push(`${st.name}: not a student of that school`); continue; }
      }
      await conn.beginTransaction();
      try {
        await conn.execute(`DELETE FROM course_students WHERE course_id = ? AND student_id = ?`, [courseId, sid]);
        await conn.execute(`DELETE FROM course_join_requests WHERE course_id = ? AND student_id = ?`, [courseId, sid]);
        await conn.execute(`UPDATE course_roster SET claimed_by = NULL, claimed_at = NULL, note = ? WHERE course_id = ? AND email = (SELECT LOWER(email) FROM users WHERE id = ?)`,
          [`Moved to another course ${new Date().toISOString().slice(0, 10)}`, courseId, sid]);
        await conn.execute(
          `INSERT INTO course_students (course_id, student_id, batch_id, section_id) VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE batch_id = VALUES(batch_id), section_id = VALUES(section_id)`, [toCourseId, sid, batchId, sectionId]);
        await conn.execute(
          `INSERT INTO course_join_requests (course_id, student_id, student_no, status, batch_id, section_id, decided_at, decided_by, given_name)
           VALUES (?, ?, ?, 'accepted', ?, ?, NOW(), ?, ?)
           ON DUPLICATE KEY UPDATE status = 'accepted', batch_id = VALUES(batch_id), section_id = VALUES(section_id), decided_at = NOW(), decided_by = VALUES(decided_by)`,
          [toCourseId, sid, st.student_no ?? '', batchId, sectionId, user.id, st.given_name ?? null]);
        await conn.commit();
        moved++;
        await notify(conn, sid, { type: 'course_moved', title: `You were moved to ${to.course.code}`,
          body: `Your teacher moved you from ${from.course.code} to ${to.course.code} – ${to.course.name}.`, link: '/student/dashboard' });
      } catch (e) { await conn.rollback().catch(() => {}); throw e; }
    }
    return NextResponse.json({ moved, skipped });
  } finally {
    await conn.end();
  }
}

// The name a student goes by in this course (a nickname): { studentId, nickname } ('' = back to their account name).
// Their account name, student ID and email are theirs and are not changed here.
export async function PUT(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const studentId = String(body.studentId ?? '');
  const nickname = typeof body.nickname === 'string' ? body.nickname.trim().slice(0, 255) : '';
  if (!studentId) return bad('Choose a student');

  const conn = await getConnection();
  try {
    const acc = await courseAccess(conn, user, courseId, 'write');
    if ('error' in acc) return acc.error;
    const [cs]: any = await conn.execute(
      `SELECT cs.batch_id, cs.section_id, u.student_no FROM course_students cs JOIN users u ON u.id = cs.student_id
        WHERE cs.course_id = ? AND cs.student_id = ?`, [courseId, studentId]);
    if (!cs[0]) return bad('This student is not in the course', 404);
    const [r]: any = await conn.execute(
      `UPDATE course_join_requests SET given_name = ? WHERE course_id = ? AND student_id = ?`, [nickname || null, courseId, studentId]);
    if (!r.affectedRows) {
      // added by the teacher without a request: keep the name on an accepted request row
      await conn.execute(
        `INSERT INTO course_join_requests (course_id, student_id, student_no, status, batch_id, section_id, decided_at, decided_by, given_name)
         VALUES (?, ?, ?, 'accepted', ?, ?, ?, ?, ?)`,
        [courseId, studentId, cs[0].student_no ?? '', cs[0].batch_id, cs[0].section_id, new Date(), user.id, nickname || null]);
    }
    return NextResponse.json({ ok: true, message: nickname ? `Name in this course: ${nickname}.` : 'Back to their account name.' });
  } finally {
    await conn.end();
  }
}
