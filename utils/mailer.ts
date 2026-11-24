// utils/mailer.ts   — NEW file
// Sends email over SMTP. Configure in .env.local:
//   SMTP_HOST=smtp.gmail.com   SMTP_PORT=465   SMTP_USER=you@gmail.com   SMTP_PASS=<app password>   SMTP_FROM="Wasabi Exam <you@gmail.com>"
// Without SMTP_HOST, development prints the email to the server console instead; production refuses to pretend.
import nodemailer, { Transporter } from 'nodemailer';
import { after } from 'next/server';

let transporter: Transporter | null = null;

function getTransport(): Transporter | null {
  if (!process.env.SMTP_HOST) return null;
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT || 587);
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  }
  return transporter;
}

export async function sendMail(msg: { to: string; subject: string; text: string; html?: string }) {
  const t = getTransport();
  if (!t) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn(`\n[mail: SMTP not configured, printing instead]\nTo: ${msg.to}\nSubject: ${msg.subject}\n\n${msg.text}\n`);
      return;
    }
    throw new Error('Email sending is not configured (SMTP_HOST is missing)');
  }
  await t.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, ...msg });
}

// Email work that must not hold up the response. Inside a request it runs through Next's after(), so serverless
// hosts (Vercel) keep the function alive until it finishes; a plain un-awaited promise would be frozen and lost there.
// Outside a request (the reminder timer) after() throws, and the work just runs in the background as before.
export function runInBackground(work: () => Promise<unknown>, label: string) {
  const run = () => work().catch((e) => console.error(`${label}:`, e instanceof Error ? e.message : e));
  try { after(run); } catch { void run(); }
}
