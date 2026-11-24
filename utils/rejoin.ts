// utils/rejoin.ts   — NEW FILE
// The rejoin limit. Each time a student leaves fullscreen in a pause-enabled exam, a row is added to
// attempt_locks. Exits 1, 2 and 3 may ask to rejoin. On the 4th exit the rejoin is denied and the attempt
// is banned (the teacher can still use Unban, which gives the student a fresh count).
// Safe to call many times: it only counts, and bans once.
import { logEvent } from './attempt';

export const MAX_REJOINS = 3;
// the limit for an exam type: none for the Light test
export const rejoinLimitFor = (mode: unknown): number | null => (mode === 'light' ? null : MAX_REJOINS);

export async function enforceRejoinLimit(conn: any, attempt: { id: string; status: string }) {
  const [[allRow]]: any = await conn.execute('SELECT COUNT(*) AS n FROM attempt_locks WHERE attempt_id = ?', [attempt.id]);
  // exits that a teacher forgave (Unban) no longer count towards the limit
  const [[liveRow]]: any = await conn.execute(
    `SELECT COUNT(*) AS n FROM attempt_locks WHERE attempt_id = ? AND cause <> 'forgiven'`, [attempt.id]);
  const total = Number(allRow.n);
  const count = Number(liveRow.n);

  await conn.execute('UPDATE exam_attempts SET rejoin_count = ? WHERE id = ? AND rejoin_count <> ?', [total, attempt.id, total]);

  const [[ex]]: any = await conn.execute(
    'SELECT e.mode FROM exam_attempts a JOIN exams e ON e.id = a.exam_id WHERE a.id = ?', [attempt.id]);
  const max = rejoinLimitFor(ex?.mode);
  const over = max !== null && count > max;
  if (over && attempt.status === 'in_progress') {
    const [res]: any = await conn.execute(
      `UPDATE exam_attempts SET status = 'banned', ban_reason = ?, session_token = NULL WHERE id = ? AND status = 'in_progress'`,
      [`Left the exam ${count} times (rejoin limit is ${max})`, attempt.id]);
    if (res.affectedRows === 1) { // only the first request that gets here writes the record
      await conn.execute(
        `UPDATE attempt_locks SET status = 'denied', decided_at = ? WHERE attempt_id = ? AND status IN ('waiting_reason', 'pending')`,
        [new Date(), attempt.id]);
      await logEvent(conn, attempt.id, 'rejoin_limit', 'serious', { exits: count, limit: max! });
    }
  }
  return { count: total, active: count, max, banned: over && (attempt.status === 'in_progress' || attempt.status === 'banned') };
}
