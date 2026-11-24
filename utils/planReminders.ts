// utils/planReminders.ts   — NEW file
// "Your plan ends soon" emails: 60, 30 and 7 days before the end, and once when it has ended (with the grace period).
// Each reminder is sent once per plan (table plan_reminders). Skipped when a renewal is already arranged.
// Runs from /api/cron/plan-reminders (call it daily) and, as a fallback, whenever a platform admin opens Approvals.
import { sendMail, runInBackground } from '@/utils/mailer';
import { GRACE_DAYS } from '@/utils/plans';

const STEPS = [60, 30, 7];

async function recipients(conn: any, ownerType: string, ownerId: string): Promise<{ email: string; name: string }[]> {
  if (ownerType === 'user') {
    const [r]: any = await conn.execute(`SELECT email, name FROM users WHERE id = ?`, [ownerId]);
    return r;
  }
  const [r]: any = await conn.execute(
    `SELECT u.email, u.name FROM org_members m JOIN users u ON u.id = m.user_id
      WHERE m.org_id = ? AND m.is_admin = 1 AND m.status = 'active'`, [ownerId]);
  return r;
}

export async function runPlanReminders(conn: any): Promise<number> {
  // the latest-ending active plan of every owner that ends within 60 days or ended in the last grace period
  const [subs]: any = await conn.execute(
    `SELECT s.id, s.owner_type, s.owner_id, s.ends_at, p.name AS plan_name,
            TIMESTAMPDIFF(HOUR, NOW(), s.ends_at) AS hours_left,
            COALESCE(o.name, u.name) AS owner_name
       FROM subscriptions s JOIN plans p ON p.code = s.plan_code
       LEFT JOIN organizations o ON s.owner_type = 'org' AND o.id = s.owner_id
       LEFT JOIN users u ON s.owner_type = 'user' AND u.id = s.owner_id
      WHERE s.status = 'active' AND s.ends_at IS NOT NULL
        AND s.ends_at BETWEEN NOW() - INTERVAL ${GRACE_DAYS} DAY AND NOW() + INTERVAL 60 DAY
        AND NOT EXISTS (SELECT 1 FROM subscriptions later
                         WHERE later.owner_type = s.owner_type AND later.owner_id = s.owner_id
                           AND later.status = 'active' AND later.ends_at > s.ends_at)`);
  let sent = 0;
  for (const s of subs) {
    const daysLeft = Number(s.hours_left) / 24;
    const step = daysLeft <= 0 ? 0 : STEPS.filter((d) => daysLeft <= d).sort((a, b) => a - b)[0];
    if (step === undefined) continue;
    // INSERT IGNORE: if this reminder (or a nearer one) was already recorded, nothing is sent
    const [ins]: any = await conn.execute(
      `INSERT IGNORE INTO plan_reminders (subscription_id, days_before) VALUES (?, ?)`, [s.id, step]);
    if (ins.affectedRows !== 1) continue;
    const endText = new Date(s.ends_at).toDateString();
    const what = s.owner_type === 'org' ? `${s.owner_name}'s plan (${s.plan_name})` : `your plan (${s.plan_name})`;
    const subject = step === 0 ? `${s.plan_name} has ended` : `${s.plan_name} ends in ${step} days`;
    const text = step === 0
      ? `${what} ended on ${endText}. For ${GRACE_DAYS} days, exams that were already set up still run, but nothing new can be created`
        + ` and nobody new can join. Nothing is deleted. Contact the WASABI team${s.owner_type === 'org' ? ' (or use "Request renewal" on the school page)' : ''} to renew.`
      : `${what} ends on ${endText}. To keep everything running without a break, ask for a renewal`
        + `${s.owner_type === 'org' ? ' with "Request renewal" on the school page' : ' on the Account & plan page'}. A renewal starts when the current plan ends, so no paid time is lost.`;
    for (const r of await recipients(conn, s.owner_type, s.owner_id)) {
      runInBackground(() => sendMail({ to: r.email, subject, text: `Hi ${r.name},\n\n${text}` }), 'plan reminder email failed');
      sent++;
    }
  }
  return sent;
}
