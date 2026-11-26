// utils/courseSize.ts — is a course "big"? A teacher deletes a small course alone; a big one (students already took
// its exams, or it has many students) only after a platform admin approves the request (app/admin/approvals).
export const BIG_COURSE_STUDENTS = 30;

export async function courseSize(conn: any, courseId: string) {
  const [[a]]: any = await conn.execute(
    `SELECT COUNT(*) AS n FROM exam_attempts x JOIN exams e ON e.id = x.exam_id WHERE e.course_id = ?`, [courseId]);
  const [[s]]: any = await conn.execute(`SELECT COUNT(*) AS n FROM course_students WHERE course_id = ?`, [courseId]);
  const attempts = Number(a.n), students = Number(s.n);
  return { attempts, students, big: attempts > 0 || students >= BIG_COURSE_STUDENTS };
}
