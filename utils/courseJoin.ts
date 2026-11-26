// utils/courseJoin.ts   — NEW file
// A student asks to join a course (through an invite link, or by searching). One place decides:
//   • a SCHOOL course only takes active students of that school
//   • which batch (the link's, else the running one; an ended batch takes nobody) and section (the link's, else the list's)
//   • approved at once when: the link allows school members (school courses) and they are one, or
//                            the link / search allows the list and the student matches the course's student list:
//                            same email AND same name AND (when the list has one) the same student ID (utils/rosterMatch.ts)
//     otherwise a join request waits for the teacher (or a school admin).

export type JoinResult = { ok: true; status: 'joined' | 'pending'; message: string } | { ok: false; error: string; status: number };

import { defaultSection } from '@/utils/access';
import { checkRoster } from '@/utils/rosterMatch';
import { notify } from '@/utils/notify';
import { cleanStudentNo } from '@/utils/studentNo';

export async function joinCourse(conn: any, user: { id: string; role: string }, o: {
  courseId: string; batchId?: string | null; sectionId?: string | null; studentNo?: string | null; givenName?: string | null;
  autoApprove: 'none' | 'list' | 'members';
}): Promise<JoinResult> {
  if (user.role !== 'student') return { ok: false, error: 'Only student accounts can join a course', status: 403 };
  const [cr]: any = await conn.execute(
    `SELECT c.id, c.code, c.name, c.org_id, c.teacher_id, o.name AS org_name, o.status AS org_status
       FROM courses c LEFT JOIN organizations o ON o.id = c.org_id WHERE c.id = ?`, [o.courseId]);
  const course = cr[0];
  if (!course) return { ok: false, error: 'Course not found', status: 404 };

  let schoolStudentNo: string | null = null;
  if (course.org_id) {
    const [m]: any = await conn.execute(
      `SELECT student_no FROM org_members WHERE org_id = ? AND user_id = ? AND is_student = 1 AND status = 'active'`, [course.org_id, user.id]);
    if (!m[0] || course.org_status !== 'active') {
      return { ok: false, status: 403, error: `This course is only for students of ${course.org_name}. Join the school first (My schools).` };
    }
    schoolStudentNo = m[0].student_no ?? null;
  }

  // batch
  let batchId = o.batchId ?? null;
  if (!batchId) {
    const [b]: any = await conn.execute(`SELECT id FROM course_batches WHERE course_id = ? AND status = 'active' LIMIT 1`, [o.courseId]);
    batchId = b[0]?.id ?? null;
  }
  if (!batchId) return { ok: false, error: 'This course is not open for joining right now', status: 409 };
  const [bs]: any = await conn.execute(`SELECT status FROM course_batches WHERE id = ? AND course_id = ?`, [batchId, o.courseId]);
  if (!bs[0] || bs[0].status === 'ended') return { ok: false, error: 'This batch of the course has ended', status: 409 };

  const [mine]: any = await conn.execute(`SELECT batch_id FROM course_students WHERE course_id = ? AND student_id = ?`, [o.courseId, user.id]);
  if (mine[0] && mine[0].batch_id === batchId) return { ok: false, error: 'You are already in this course', status: 409 };

  // the course's own student list
  const [[me]]: any = await conn.execute(`SELECT email, name, student_no FROM users WHERE id = ?`, [user.id]);
  // this term's list only: an older term's list never lets anyone in
  const [listed]: any = await conn.execute(
    `SELECT r.id, r.name, r.section_id, r.student_no, s.name AS section_name FROM course_roster r
       LEFT JOIN course_sections s ON s.id = r.section_id
      WHERE r.course_id = ? AND r.email = ? AND (r.batch_id = ? OR r.batch_id IS NULL)`, [o.courseId, String(me.email).toLowerCase(), batchId]);
  const row = listed[0] ?? null;
  // the name the student gives for this course (their account name if they leave it as it is); the email is the verified part
  const givenName = (o.givenName?.trim() || me.name || '').slice(0, 255);
  if (!givenName) return { ok: false, error: 'Enter your name', status: 400 };
  // the student ID is required: the one typed for this course, else the one on the student's profile
  let givenNo: string | null = null;
  if (o.studentNo?.trim()) {
    const c = cleanStudentNo(o.studentNo);
    if (!c.ok) return { ok: false, error: c.error, status: 400 };
    givenNo = c.value;
  } else givenNo = me.student_no || null;
  const check = checkRoster(row, { name: givenName, studentNo: givenNo, sectionId: o.sectionId ?? null });

  let sectionId = o.sectionId ?? row?.section_id ?? null;
  if (sectionId) {
    const [s]: any = await conn.execute(`SELECT id FROM course_sections WHERE id = ? AND batch_id = ?`, [sectionId, batchId]);
    if (!s[0]) sectionId = null; // a section of another batch does not apply
  }
  if (!sectionId) sectionId = await defaultSection(conn, batchId);
  const studentNo = (givenNo || (check.match ? row?.student_no : null) || schoolStudentNo || '').slice(0, 30);
  if (!studentNo) return { ok: false, error: 'Enter your student ID (you can also save it on your profile)', status: 400 };

  // on the list: only a full match (email + name + ID) joins at once; anything else waits for the teacher
  const auto = (o.autoApprove === 'members' && !!course.org_id) || (o.autoApprove !== 'none' && check.match);
  // An ID can't belong to two students of the same course in the same term (a class has no shared IDs);
  // in another term or another course the same ID is fine.
  const taken = await studentIdTaken(conn, o.courseId, batchId, studentNo, user.id);
  if (taken) return { ok: false, status: 409, error: `Student ID ${studentNo} is already used by another student in this course this term. Check your ID, or ask your teacher.` };

  await conn.execute(
    `INSERT INTO course_join_requests (course_id, student_id, student_no, status, batch_id, section_id, decided_at, given_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE student_no = VALUES(student_no), given_name = VALUES(given_name), status = VALUES(status), batch_id = VALUES(batch_id),
                             section_id = VALUES(section_id), created_at = CURRENT_TIMESTAMP, decided_at = VALUES(decided_at), decided_by = NULL`,
    [o.courseId, user.id, studentNo, auto ? 'accepted' : 'pending', batchId, sectionId, auto ? new Date() : null, givenName]);

  if (!auto && row) {
    // on the list but not a full match: note it on the row, and tell the teacher (bell → Auto-join)
    const [[asked]]: any = o.sectionId ? await conn.execute(`SELECT name FROM course_sections WHERE id = ?`, [o.sectionId]) : [[null]];
    const onlySection = check.nameOk && check.idOk && !check.sectionOk;
    const note = onlySection
      ? `Asked for section ${asked?.name ?? '?'}; your list says ${check.listSection ?? '?'}. Accept to put them in ${check.listSection ?? 'your section'}.`
      : `Asked to join, but their ${[!check.nameOk && 'name', !check.idOk && 'student ID', !check.sectionOk && 'section'].filter(Boolean).join(' and ')} did not match your list.`;
    await conn.execute(`UPDATE course_roster SET note = ? WHERE id = ?`, [note.slice(0, 255), row.id]);
    await notify(conn, course.teacher_id, {
      type: onlySection ? 'auto_section' : 'list_mismatch',
      title: onlySection
        ? `${givenName} asked for ${course.code} section ${asked?.name ?? '?'}: your list says ${check.listSection ?? '?'}`
        : `${givenName} asked to join ${course.code}: not a match with your list`,
      body: onlySection
        ? `Allow them into section ${check.listSection ?? '?'} (your list)? Accept puts them in your section; Reject tells them why.`
        : note,
      link: `/teacher/courses/${course.id}?tab=students&part=requests`,
    }, { email: false }).catch(() => {});
  }

  if (!auto && !row) {
    // a plain request (not on the list): the course's teacher, and the section's own teacher, see it in their bell
    const [[sec]]: any = sectionId ? await conn.execute(`SELECT name, teacher_id FROM course_sections WHERE id = ?`, [sectionId]) : [[null]];
    const to = [...new Set([course.teacher_id, sec?.teacher_id].filter(Boolean))] as string[];
    for (const t of to) {
      await notify(conn, t, {
        type: 'join_request',
        title: `${givenName} asked to join ${course.code}${sec?.name ? ` section ${sec.name}` : ''}`,
        body: `Student ID ${studentNo}. Accept or reject the request in the course's Students tab.`,
        link: `/teacher/courses/${course.id}?tab=students&part=requests`,
      }, { email: false }).catch(() => {});
    }
  }

  if (!auto) {
    const why = row && !check.match
      ? ` Your ${[!check.nameOk && 'name', !check.idOk && 'student ID', !check.sectionOk && 'section'].filter(Boolean).join(' and ')} did not match your teacher's records, so your teacher will check it.`
      : '';
    return { ok: true, status: 'pending', message: `Your request to join ${course.code} was sent to the teacher.${why}` };
  }

  await conn.execute(
    `INSERT INTO course_students (course_id, student_id, batch_id, section_id) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE batch_id = VALUES(batch_id), section_id = VALUES(section_id)`, [o.courseId, user.id, batchId, sectionId]);
  // joined: their list row stays, marked "Joined" (the teacher sees who came from the list)
  if (row && check.match) await conn.execute(`UPDATE course_roster SET claimed_by = ?, claimed_at = NOW(), note = NULL WHERE id = ?`, [user.id, row.id]);
  await notify(conn, user.id, { type: 'course_accepted', title: `You joined ${course.code}`, body: `${course.code} – ${course.name}. Its exams will appear on your dashboard.`, link: '/student/dashboard' }).catch(() => {});
  const [[secRow]]: any = sectionId ? await conn.execute(`SELECT name FROM course_sections WHERE id = ?`, [sectionId]) : [[null]];
  await notifyAutoJoined(conn, {
    teacherId: course.teacher_id, courseId: course.id, courseCode: course.code, studentName: givenName, studentNo: studentNo || null,
    section: secRow?.name ?? null, why: row && check.match ? 'matched your student list' : 'a student of the school (joins at once)',
  });
  return { ok: true, status: 'joined', message: `You joined ${course.code} – ${course.name}.` };
}

// The teacher learns about every automatic join (their bell → "Auto-joined"). Web only, no email: a class joining at
// the start of a term would otherwise flood the inbox.
export async function notifyAutoJoined(conn: any, o: {
  teacherId: string | null; courseId: string; courseCode: string; studentName: string; studentNo: string | null; section: string | null; why: string;
}) {
  if (!o.teacherId) return;
  await notify(conn, o.teacherId, {
    type: 'auto_joined',
    title: `${o.studentName} joined ${o.courseCode}${o.section ? ` · section ${o.section}` : ''}`,
    body: `Approved automatically: ${o.why}.${o.studentNo ? ` Student ID ${o.studentNo}.` : ''} Change their section or remove them in Students.`,
    link: `/teacher/courses/${o.courseId}?tab=students`,
  }, { email: false }).catch(() => {});
}

// Accept one waiting request (the teacher, or a list upload that matches it). With a list row in that term, the student goes
// into the LIST's section (the teacher's choice wins over the one the student picked), and is told so. The list row is
// marked "Joined".
export async function acceptJoinRequest(conn: any, course: { id: string; code: string; name: string }, req: {
  id: number; student_id: string; batch_id: string | null; section_id: string | null;
}, actorId: string) {
  const [[ab]]: any = await conn.execute(`SELECT id FROM course_batches WHERE course_id = ? AND status = 'active' LIMIT 1`, [course.id]);
  const batchId = req.batch_id ?? ab?.id ?? null;
  const [[u]]: any = await conn.execute(`SELECT LOWER(email) AS email FROM users WHERE id = ?`, [req.student_id]);
  const [[row]]: any = await conn.execute(
    `SELECT r.id, r.section_id, s.name AS section_name FROM course_roster r LEFT JOIN course_sections s ON s.id = r.section_id
      WHERE r.course_id = ? AND r.email = ? AND (r.batch_id <=> ? OR r.batch_id IS NULL) LIMIT 1`, [course.id, u?.email ?? '', batchId]);
  const sectionId = row?.section_id ?? req.section_id ?? await defaultSection(conn, batchId);
  const [[asked]]: any = req.section_id ? await conn.execute(`SELECT name FROM course_sections WHERE id = ?`, [req.section_id]) : [[null]];
  const [[put]]: any = sectionId ? await conn.execute(`SELECT name FROM course_sections WHERE id = ?`, [sectionId]) : [[null]];
  await conn.execute(`UPDATE course_join_requests SET status = 'accepted', section_id = ?, batch_id = ?, decided_at = ?, decided_by = ? WHERE id = ?`,
    [sectionId, batchId, new Date(), actorId, req.id]);
  await conn.execute(
    `INSERT INTO course_students (course_id, student_id, batch_id, section_id) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE batch_id = VALUES(batch_id), section_id = VALUES(section_id)`, [course.id, req.student_id, batchId, sectionId]);
  if (row) await conn.execute(`UPDATE course_roster SET claimed_by = ?, claimed_at = NOW(), note = NULL WHERE id = ?`, [req.student_id, row.id]);
  const moved = !!(req.section_id && sectionId && req.section_id !== sectionId);
  await notify(conn, req.student_id, {
    type: 'course_accepted',
    title: `You joined ${course.code}${put?.name ? ` · section ${put.name}` : ''}`,
    body: `${course.code} – ${course.name}.${moved ? ` You asked for section ${asked?.name ?? '?'}, but your teacher's list has you in section ${put?.name}, so you are in section ${put?.name}.` : ''} Its exams will appear on your dashboard.`,
    link: '/student/dashboard',
  });
  return { section: put?.name ?? null, moved };
}

// The sections a student can choose when joining: those of each course's running term.
export async function openSections(conn: any, courseIds: string[]): Promise<Map<string, { id: string; name: string }[]>> {
  const out = new Map<string, { id: string; name: string }[]>();
  if (!courseIds.length) return out;
  const [rows]: any = await conn.execute(
    `SELECT b.course_id, s.id, s.name FROM course_sections s JOIN course_batches b ON b.id = s.batch_id
      WHERE b.status = 'active' AND b.course_id IN (${courseIds.map(() => '?').join(',')}) ORDER BY s.name`, courseIds);
  for (const r of rows) out.set(r.course_id, [...(out.get(r.course_id) ?? []), { id: r.id, name: r.name }]);
  return out;
}

// A teacher's courses that a student can ask to join right now (a running term; school courses only for that school's
// students), with the student's state and the sections to choose from.
export async function teacherCoursesForStudent(conn: any, teacher: { id: string; name: string }, studentId: string) {
  const [courses]: any = await conn.execute(
    `SELECT c.id, c.code, c.name, c.semester, b.name AS batch,
            (SELECT o.name FROM organizations o WHERE o.id = c.org_id) AS school_name,
            CASE WHEN cs.student_id IS NOT NULL THEN 'member' ELSE r.status END AS state
       FROM courses c
       JOIN course_batches b ON b.course_id = c.id AND b.status = 'active'
       LEFT JOIN course_students cs     ON cs.course_id = c.id AND cs.student_id = ?
       LEFT JOIN course_join_requests r ON r.course_id = c.id AND r.student_id = ?
      WHERE c.teacher_id = ?
        AND (c.org_id IS NULL OR EXISTS (SELECT 1 FROM org_members om
              WHERE om.org_id = c.org_id AND om.user_id = ? AND om.is_student = 1 AND om.status = 'active'))
      ORDER BY c.code`, [studentId, studentId, teacher.id, studentId]);
  const secs = await openSections(conn, courses.map((c: any) => c.id));
  return courses.map((c: any) => ({ ...c, teacher_name: teacher.name, sections: secs.get(c.id) ?? [] }));
}

// Is this student ID already someone else's in this course and term? (waiting or accepted; IDs compared without spaces / dashes)
// Returns that student's name, or null. Same ID in another term or another course is allowed.
export async function studentIdTaken(conn: any, courseId: string, batchId: string | null, studentNo: string, exceptStudentId: string): Promise<string | null> {
  const key = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s\-_.]/g, '');
  const want = key(studentNo);
  if (!want) return null;
  const [rows]: any = await conn.execute(
    `SELECT r.student_no, COALESCE(NULLIF(r.given_name, ''), u.name) AS name FROM course_join_requests r JOIN users u ON u.id = r.student_id
      WHERE r.course_id = ? AND r.batch_id <=> ? AND r.student_id <> ? AND r.student_no <> '' AND r.status IN ('pending', 'accepted')`,
    [courseId, batchId, exceptStudentId]);
  return rows.find((r: any) => key(String(r.student_no)) === want)?.name ?? null;
}
