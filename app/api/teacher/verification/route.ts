// app/api/teacher/verification/route.ts   — NEW file
// POST { cardHolder, cardNumber, expMonth, expYear, certificate?: { name, dataUrl }, cv?: { name, dataUrl }, note? }
// Sends the teacher's verification to the platform admins. The card is only CHECKED for typos (checksum) and expiry:
// whether it really exists can only be checked by a payment provider (not connected).
// only holder, brand, last 4 digits and expiry are stored. No money is taken.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { CARD_MODE, checkCard, parseCertificate, parseCv } from '@/utils/cards';
import { verificationOf } from '@/utils/plans';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'teacher') return bad('Teachers only', 403);

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }

  const card = checkCard(body);
  if (!card.ok) return bad(card.error);
  const cert = parseCertificate(body.certificate);
  if (!cert.ok) return bad(cert.error);
  const cv = parseCv(body.cv);
  if (!cv.ok) return bad(cv.error);
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) || null : null;

  const conn = await getConnection();
  try {
    const mine = await verificationOf(conn, user.id); // a test-mode approval counts as "verify again" in live mode
    if (mine?.status === 'approved') return bad('Your account is already verified', 409);

    const c = card.card;
    // one card - one person: the same card on another teacher's account (waiting or approved)
    const [same]: any = await conn.execute(
      `SELECT 1 FROM teacher_verifications v WHERE v.card_fp = ? AND v.user_id <> ? AND v.status IN ('pending', 'approved') LIMIT 1`, [c.fp, user.id]);
    if (same.length && CARD_MODE === 'live') return bad('This card is already used by another teacher account. One card can verify one person.', 409);
    const f = cert.file;
    await conn.execute(
      `INSERT INTO teacher_verifications
         (user_id, status, card_holder, card_brand, card_last4, card_exp, cert_name, cert_mime, cert_file, cv_name, cv_mime, cv_file, note, card_fp, card_check, submitted_at, decided_at, decided_by, reason)
       VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NULL, NULL, NULL)
       ON DUPLICATE KEY UPDATE status = 'pending', card_holder = VALUES(card_holder), card_brand = VALUES(card_brand),
         card_last4 = VALUES(card_last4), card_exp = VALUES(card_exp), cert_name = VALUES(cert_name), cert_mime = VALUES(cert_mime),
         cert_file = VALUES(cert_file), cv_name = VALUES(cv_name), cv_mime = VALUES(cv_mime), cv_file = VALUES(cv_file), card_fp = VALUES(card_fp), card_check = VALUES(card_check), note = VALUES(note), submitted_at = NOW(), decided_at = NULL, decided_by = NULL, reason = NULL`,
      [user.id, c.holder, c.brand, c.last4, c.exp, f?.name ?? null, f?.mime ?? null, f?.data ?? null,
       cv.file?.name ?? null, cv.file?.mime ?? null, cv.file?.data ?? null, note, c.fp, c.check]);

    return NextResponse.json({ ok: true, mode: CARD_MODE, sameCard: same.length > 0, card: { brand: c.brand, last4: c.last4, exp: c.exp } });
  } finally {
    await conn.end();
  }
}
