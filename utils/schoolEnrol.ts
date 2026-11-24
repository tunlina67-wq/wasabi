// utils/schoolEnrol.ts
// A school admin puts students into the school's courses (a term and a section), for example before a semester starts.
//   • the student already has an account and is a student of the school → they are in the course now (and told)
//   • not yet                                                            → they wait on that course's "still to join" list;
//     when they sign up / join the school, they are put into those courses by themselves (claimCourseEnrolments)
import { notify } from '@/utils/notify';
import { notifyAutoJoined } from '@/utils/courseJoin';

// put one student into a course term + section (as accepted), tell them, and take them off the course's waiting list
export async function enrolStudent(conn: any, o: {
  courseId: string; courseCode: string; courseName: string; batchId: string; sectionId: string | null; sectionName: string | null;
  studentId: string; studentNo?: string | null; givenName?: string | null; actorId: string | null;
}) {
  const [[before]]: any = await conn.execute(`SELECT section_id, batch_id FROM course_students WHERE course_id = ? AND student_id = ?`, [o.courseId, o.studentId]);
  await conn.execute(
    `INSERT INTO course_students (course_id, student_id, batch_id, section_id) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE batch_id = VALUES(batch_id), section_id = VALUES(section_id)`, [o.courseId, o.studentId, o.batchId, o.sectionId]);
  await conn.execute(
    `INSERT INTO course_join_requests (course_id, student_id, student_no, status, batch_id, section_id, decided_at, decided_by, given_name)
     VALUES (?, ?, ?, 'accepted', ?, ?, NOW(), ?, ?)
     ON DUPLICATE KEY UPDATE status = 'accepted', student_no = COALESCE(NULLIF(VALUES(student_no), ''), student_no),
       batch_id = VALUES(batch_id), section_id = VALUES(section_id), decided_at = NOW(), decided_by = VALUES(decided_by),
       given_name = COALESCE(VALUES(given_name), given_name)`,
    [o.courseId, o.studentId, o.studentNo ?? '', o.batchId, o.sectionId, o.actorId, o.givenName ?? null]);
  await conn.execute(`UPDATE course_roster SET claimed_by = ?, claimed_at = NOW(), note = NULL WHERE course_id = ? AND email = (SELECT LOWER(email) FROM users WHERE id = ?)`, [o.studentId, o.courseId, o.studentId]);
  const same = before && before.batch_id === o.batchId && before.section_id === o.sectionId;
  if (!same) {
    await notify(conn, o.studentId, {
      type: before ? 'section_changed' : 'course_accepted',
      title: before ? `${o.courseCode}: your section is now ${o.sectionName ?? 'not set'}` : `You were added to ${o.courseCode}`,
      body: `${o.courseCode} – ${o.courseName}${o.sectionName ? ` · section ${o.sectionName}` : ''}. Its exams will appear on your dashboard.`,
      link: '/student/dashboard',
    });
  }
  return !before;
}

// A student just joined a school (signed up with a listed email, used the join code, or was approved):
// put them into every course of that school a school admin listed them for (open terms only).
export async function claimCourseEnrolments(conn: any, userId: string) {
  const [rows]: any = await conn.execute(
    `SELECT r.course_id, r.batch_id, r.section_id, r.student_no, r.name, c.code, c.name AS course_name, c.teacher_id, s.name AS section_name, b.status AS batch_status
       FROM users u
       JOIN course_roster r   ON r.email = LOWER(u.email)
       JOIN courses c         ON c.id = r.course_id AND c.org_id IS NOT NULL
       JOIN course_batches b  ON b.id = r.batch_id
       LEFT JOIN course_sections s ON s.id = r.section_id
       JOIN org_members m     ON m.org_id = c.org_id AND m.user_id = u.id AND m.is_student = 1 AND m.status = 'active'
      WHERE u.id = ? AND u.role = 'student' AND b.status <> 'ended' AND r.claimed_by IS NULL AND r.uploaded_by IN
            (SELECT a.user_id FROM org_members a WHERE a.org_id = c.org_id AND a.is_admin = 1)`, [userId]);
  let n = 0;
  for (const r of rows) {
    await enrolStudent(conn, {
      courseId: r.course_id, courseCode: r.code, courseName: r.course_name, batchId: r.batch_id, sectionId: r.section_id,
      sectionName: r.section_name, studentId: userId, studentNo: r.student_no, givenName: r.name, actorId: null,
    });
    await notifyAutoJoined(conn, {
      teacherId: r.teacher_id, courseId: r.course_id, courseCode: r.code, studentName: r.name, studentNo: r.student_no || null,
      section: r.section_name ?? null, why: 'your school admin listed them for this course',
    });
    n++;
  }
  return n;
}
