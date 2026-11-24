// utils/schoolCourses.ts   — NEW file
import { revokeUserSessions } from '@/utils/auth';
// What a school admin can do with the SCHOOL's courses, and what happens when a teacher leaves.
//
// Every teacher page finds courses and exams by their owner (courses.teacher_id / exams.teacher_id), so moving a course
// AND its exams to another teacher hands over everything: questions, results, evidence, live monitoring. The old
// teacher no longer sees any of it.

export async function ownedSchoolCourses(conn: any, orgId: string, userId: string): Promise<{ id: string; code: string }[]> {
  const [rows]: any = await conn.execute(`SELECT id, code FROM courses WHERE org_id = ? AND teacher_id = ?`, [orgId, userId]);
  return rows;
}

// Is this person an active teacher of the school (so a course can be given to them)?
export async function isActiveSchoolTeacher(conn: any, orgId: string, userId: string): Promise<boolean> {
  const [r]: any = await conn.execute(
    `SELECT 1 FROM org_members WHERE org_id = ? AND user_id = ? AND is_teacher = 1 AND status = 'active'`, [orgId, userId]);
  return r.length > 0;
}

// Moves school courses (and all their exams) to another teacher of the same school.
// Throws "409:…" when the new teacher already has a course with the same code and term (the database would refuse).
export async function transferCourses(conn: any, orgId: string, courseIds: string[], toUserId: string) {
  if (!courseIds.length) return 0;
  const marks = courseIds.map(() => '?').join(',');
  const [clash]: any = await conn.execute(
    `SELECT a.code, a.semester FROM courses a JOIN courses b ON b.teacher_id = ? AND b.code = a.code AND b.semester = a.semester AND b.id <> a.id
      WHERE a.id IN (${marks})`, [toUserId, ...courseIds]);
  if (clash.length) {
    throw new Error(`409:The new teacher already has a course ${clash[0].code} (${clash[0].semester || 'no term'}). Rename one of them first.`);
  }
  await conn.execute(`UPDATE exams SET teacher_id = ? WHERE course_id IN (${marks})`, [toUserId, ...courseIds]);
  const [r]: any = await conn.execute(
    `UPDATE courses SET teacher_id = ? WHERE org_id = ? AND id IN (${marks})`, [toUserId, orgId, ...courseIds]);
  return Number(r.affectedRows);
}

// After someone is removed from a school: if the school was their ONLY reason to have an account, the account is closed.
// Kept open when they still belong to another school, are a verified individual teacher, own personal courses,
// or are a platform admin. Only staff accounts are closed this way; a removed student keeps their account.
// "Closed" = status 'disabled' (login refused, nothing deleted); a platform admin can switch it back on in Admin · Users.
export async function closeIfSchoolOnly(conn: any, userId: string, schoolName: string, actorId: string): Promise<boolean> {
  const [[u]]: any = await conn.execute(`SELECT role, status FROM users WHERE id = ?`, [userId]);
  if (!u || u.role === 'admin' || u.status !== 'active') return false;
  const [[other]]: any = await conn.execute(
    `SELECT COUNT(*) AS n FROM org_members WHERE user_id = ? AND status IN ('active', 'pending')`, [userId]);
  if (Number(other.n) > 0) return false;

  if (u.role !== 'teacher') return false; // only STAFF accounts are closed; students keep theirs

  const [[v]]: any = await conn.execute(
    `SELECT COUNT(*) AS n FROM teacher_verifications WHERE user_id = ? AND status IN ('approved', 'pending')`, [userId]);
  const [[c]]: any = await conn.execute(`SELECT COUNT(*) AS n FROM courses WHERE teacher_id = ?`, [userId]);
  const [[p]]: any = await conn.execute(
    `SELECT COUNT(*) AS n FROM subscriptions WHERE owner_type = 'user' AND owner_id = ? AND status IN ('active', 'requested')`, [userId]);
  if (Number(v.n) > 0 || Number(c.n) > 0 || Number(p.n) > 0) return false; // they have their own individual-teacher life

  await conn.execute(
    `UPDATE users SET status = 'disabled', status_reason = ?, status_changed_at = NOW(), status_changed_by = ? WHERE id = ?`,
    [`Removed from ${schoolName}`.slice(0, 255), actorId, userId]);
  // any half-finished invitation stops working too
  await conn.execute(`UPDATE invite_tokens SET used_at = NOW() WHERE user_id = ? AND used_at IS NULL`, [userId]);
  revokeUserSessions(userId); // logged out everywhere at once
  return true;
}

// A student removed from a school leaves every course of that school (and their waiting join requests are closed).
// Their attempts, answers, grades and evidence are NOT deleted: teachers still see them on results pages, marked
// "left the course". Returns how many course places were removed.
export async function removeStudentFromSchoolCourses(conn: any, orgId: string, userId: string): Promise<number> {
  const [r]: any = await conn.execute(
    `DELETE cs FROM course_students cs JOIN courses c ON c.id = cs.course_id WHERE c.org_id = ? AND cs.student_id = ?`, [orgId, userId]);
  await conn.execute(
    `UPDATE course_join_requests jr JOIN courses c ON c.id = jr.course_id
        SET jr.status = 'rejected', jr.decided_at = NOW()
      WHERE c.org_id = ? AND jr.student_id = ? AND jr.status IN ('pending', 'accepted')`, [orgId, userId]);
  return Number(r.affectedRows);
}
