// utils/knownName.ts
// Teachers see each student by the name they JOINED the course with (the name the teacher knows, e.g. "Phone Myat Thar"),
// not their account name (which can be anything). The account name stays available as accountName.

// SQL for one row: needs the users alias `u` and an SQL expression for the course id (e.g. 'e.course_id', 'cs.course_id')
export const knownNameSql = (courseExpr: string) =>
  `COALESCE(NULLIF((SELECT jr.given_name FROM course_join_requests jr WHERE jr.course_id = ${courseExpr} AND jr.student_id = u.id LIMIT 1), ''), u.name)`;

// For rows already loaded: replace row[nameKey] by the joined name of row[idKey] in that course; keeps row.accountName
export async function withKnownNames<T extends Record<string, any>>(conn: any, courseId: string | null | undefined, rows: T[],
  idKey = 'student_id', nameKey = 'name'): Promise<T[]> {
  const ids = [...new Set(rows.map((r) => r[idKey]).filter(Boolean))];
  if (!courseId || !ids.length) return rows;
  const [given]: any = await conn.execute(
    `SELECT student_id, given_name FROM course_join_requests
      WHERE course_id = ? AND given_name IS NOT NULL AND given_name <> '' AND student_id IN (${ids.map(() => '?').join(',')})`, [courseId, ...ids]);
  const by = new Map<string, string>(given.map((g: any) => [g.student_id, g.given_name]));
  for (const r of rows) {
    const g = by.get(r[idKey]);
    if (g && g !== r[nameKey]) { (r as any).accountName = r[nameKey]; (r as any)[nameKey] = g; }
  }
  return rows;
}
