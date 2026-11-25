// utils/gradeRelease.ts
// How a grade reaches a student. Each way is remembered as ONE notifications row per student and exam
// (unique key user_id + exam_id + type), so sending again never sends twice:
//   grade_published → shown on the student's dashboard and result page (also a 🔔 notification for them)
//   grade_emailed   → sent by email (only a record: hidden from the 🔔 list)
//   grade_sent      → releases made before these two existed (emailed AND shown): still counts as both
export const SHOWN_TYPES_SQL = `('grade_published', 'grade_sent')`;
export const EMAILED_TYPES_SQL = `('grade_emailed', 'grade_sent')`;
// for notification lists: leave out the email records
export const VISIBLE_NOTE_SQL = `n.type <> 'grade_emailed'`;

export async function gradeShown(conn: any, userId: string, examId: string): Promise<boolean> {
  const [r]: any = await conn.execute(
    `SELECT 1 FROM notifications WHERE user_id = ? AND exam_id = ? AND type IN ${SHOWN_TYPES_SQL} LIMIT 1`, [userId, examId]);
  return r.length > 0;
}

// A student "needs a decision" when serious violations were recorded and the teacher has not decided yet
// (only serious violations are shown and decided on; screenshot / switch / fullscreen attempts are counted beside them).
export const needsDecision = (serious: number, review: string | null) =>
  serious > 0 && (!review || review === 'pending');
