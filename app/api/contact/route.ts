// app/api/contact/route.ts   — NEW file   (public, no login)
// POST — "Contact us for your school". Saves an enquiry and emails the platform admins. Creates NO account and NO school:
// the WASABI team checks the school outside the app first, then creates it on Admin · Approvals.
import { NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { isValidEmail, normalizeEmail } from '@/utils/email';
import { sendMail } from '@/utils/mailer';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');
const FREE_MAIL = /@(gmail|yahoo|hotmail|outlook|live|icloud|aol|proton|protonmail|gmx|yandex|mail)\./i;

export async function POST(request: Request) {
  let body: any;
  try { body = await request.json(); } catch { return bad('Invalid request'); }

  // a hidden field real people never fill in: bots do. Pretend it worked.
  if (body.company_website_hp) return NextResponse.json({ ok: true });

  const schoolName = text(body.schoolName, 255);
  const contactName = text(body.contactName, 255);
  const email = normalizeEmail(body.contactEmail);
  const phone = text(body.contactPhone, 40);
  const website = text(body.website, 255);
  const country = text(body.country, 100);
  const title = text(body.contactTitle, 100);
  const planInterest = text(body.planInterest, 30) || null;
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 3000) : '';
  const students = Number.parseInt(String(body.studentCount ?? ''), 10);

  if (schoolName.length < 2) return bad('Enter the name of the school');
  if (contactName.length < 2) return bad('Enter your name');
  if (!isValidEmail(email)) return bad('Enter a valid email address');
  if (phone && !/^[+\d][\d\s()./-]{5,39}$/.test(phone)) return bad('Enter a valid phone number');
  if (website && !/^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/\S*)?$/i.test(website)) return bad('Enter the school website like school.edu');

  const conn = await getConnection();
  try {
    // at most 3 enquiries per email address per day
    const [[{ n }]]: any = await conn.execute(
      `SELECT COUNT(*) AS n FROM org_inquiries WHERE contact_email = ? AND created_at > NOW() - INTERVAL 1 DAY`, [email]);
    if (Number(n) >= 3) return bad('We already received your enquiry. Our team will contact you soon.', 429);

    const [ins]: any = await conn.execute(
      `INSERT INTO org_inquiries (school_name, website, country, student_count, contact_name, contact_title, contact_email,
                                  contact_phone, plan_interest, message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [schoolName, website || null, country || null, Number.isFinite(students) && students > 0 ? students : null,
       contactName, title || null, email, phone || null, planInterest, message || null]);

    // tell the team (best effort: the enquiry is saved even if the email fails)
    const [admins]: any = await conn.execute(`SELECT email FROM users WHERE role = 'admin' AND status = 'active'`);
    const summary = [
      `School: ${schoolName}${website ? ` (${website})` : ''}${country ? `, ${country}` : ''}`,
      `Students: ${Number.isFinite(students) && students > 0 ? students : 'not given'} · plan interest: ${planInterest ?? 'not given'}`,
      `Contact: ${contactName}${title ? `, ${title}` : ''} · ${email}${phone ? ` · ${phone}` : ''}`,
      FREE_MAIL.test(email) ? 'Note: the contact uses a personal email address, not a school one.' : '',
      '', message, '', 'Open Admin · Approvals to handle it.',
    ].filter((l, i) => l !== '' || i > 3).join('\n');
    for (const a of admins) {
      sendMail({ to: a.email, subject: `New school enquiry #${ins.insertId}: ${schoolName}`, text: summary })
        .catch((e) => console.error('contact: admin email failed', e));
    }
    sendMail({
      to: email, subject: 'We received your enquiry',
      text: `Hi ${contactName},\n\nThank you for your interest in WASABI for ${schoolName}. Our team will contact you to talk about your needs and the plan.\n\nFor your safety we will only set up the school after we have spoken with you.`,
    }).catch((e) => console.error('contact: confirmation email failed', e));

    return NextResponse.json({ ok: true }, { status: 201 });
  } finally {
    await conn.end();
  }
}
