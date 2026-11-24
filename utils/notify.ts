// utils/notify.ts
// Tell a user something: a notification on their dashboard AND (by default) the same message by email.
// The email is sent in the background (a slow or missing mail server never slows the page or fails the action).
// Not emailed: test accounts (…@wasabi-sandbox.invalid) and closed accounts.
import { sendMail, runInBackground } from '@/utils/mailer';

export type Note = { type: string; title: string; body?: string | null; link?: string | null; examId?: string | null };

// the site address for links in emails (APP_URL in production; none in development: the path is shown)
const site = () => (process.env.APP_URL ?? '').replace(/\/+$/, '');

function emailText(name: string | null, n: Note) {
  const link = n.link ? `${site()}${n.link}` : '';
  return [`Hi ${name || 'there'},`, '', n.title, n.body ?? '', link ? `\nOpen WASABI: ${link}` : '', '', '— WASABI']
    .filter((x, i, a) => !(x === '' && a[i - 1] === '')).join('\n');
}

async function emailTo(conn: any, userIds: string[], n: Note) {
  if (!userIds.length) return;
  const [users]: any = await conn.execute(
    `SELECT id, name, email, status FROM users WHERE id IN (${userIds.map(() => '?').join(',')})`, userIds);
  const list = users.filter((u: any) => u.email && !/\.invalid$/i.test(u.email) && u.status !== 'disabled' && u.status !== 'rejected');
  // in the background, one after another (gentle on the mail server)
  runInBackground(async () => {
    for (const u of list) {
      try { await sendMail({ to: u.email, subject: `WASABI · ${n.title}`, text: emailText(u.name, n) }); }
      catch (e) { console.warn('[notify] email not sent:', e instanceof Error ? e.message : e); }
    }
  }, '[notify]');
}

// one user. With an examId the same (user, exam, type) is only ever sent once.
export async function notify(conn: any, userId: string, n: Note, opts: { email?: boolean } = {}) {
  const [r]: any = await conn.execute(
    `INSERT ${n.examId ? 'IGNORE ' : ''}INTO notifications (user_id, exam_id, type, title, body, link) VALUES (?, ?, ?, ?, ?, ?)`,
    [userId, n.examId ?? null, n.type.slice(0, 30), n.title.slice(0, 255), n.body?.slice(0, 500) ?? null, n.link?.slice(0, 255) ?? null]);
  if (r.affectedRows && opts.email !== false) await emailTo(conn, [userId], n);
  return Boolean(r.affectedRows);
}

// many users at once (exam published, reminders): only the ones not told before get the email
export async function notifyMany(conn: any, userIds: string[], n: Note, opts: { email?: boolean } = {}) {
  const told: string[] = [];
  for (const id of [...new Set(userIds)]) {
    if (await notify(conn, id, n, { email: false })) told.push(id);
  }
  if (opts.email !== false) await emailTo(conn, told, n);
  return told.length;
}
