// instrumentation.ts — runs once when the Next.js server starts.
// Exam reminders (1 day and 1 hour before, web + email) go out every 5 minutes for every student, so a student gets
// the 1-hour email even when they are not online. On a serverless host this timer can't live: use
// /api/cron/exam-reminders from a scheduler instead (and set REMINDER_TIMER=off).
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.REMINDER_TIMER === 'off') return;
  const g = globalThis as unknown as { __wasabiReminderTimer?: boolean };
  if (g.__wasabiReminderTimer) return; // dev reloads: only one timer
  g.__wasabiReminderTimer = true;

  const run = async () => {
    try {
      const { getConnection } = await import('@/utils/db');
      const { sendExamReminders } = await import('@/utils/examReminders');
      const conn = await getConnection();
      try { await sendExamReminders(conn); } finally { await conn.end(); }
    } catch (e) {
      console.error('[reminders]', (e as Error).message);
    }
  };
  setTimeout(run, 30_000);
  setInterval(run, 5 * 60_000);
}
