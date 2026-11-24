// utils/cards.ts
// The teacher's card check. No payment is made. Callers keep only brand + last 4 + expiry + holder + a fingerprint.
// Never store, log or return the full number or a CVV.
//
// CARD_CHECK (env):
//   'test' (default) - for testing: any 12-19 digit number is let through (no checksum); a WASABI admin still approves.
//                      These verifications are marked card_check = 'test'.
//   'live'           - the checksum must pass, a card already used by another teacher is refused, and everyone verified
//                      in test mode must verify again (their verification counts as "not approved" until they do).
//   Whether a card really EXISTS can only be checked by a payment provider (e.g. Stripe: a $0/$1 hold, released at
//   once, with the card typed into Stripe's own field). That is the next step for 'live'; it is not connected yet.
//
// One card - one person: card_fp = HMAC-SHA256(secret, number). The same card gives the same fingerprint on any account,
// but the number can't be read back from it. Secret: CARD_FINGERPRINT_SECRET (falls back to JWT_SECRET). Never change
// it once used, or old fingerprints stop matching.
import crypto from 'crypto';

export const CARD_MODE: 'test' | 'live' = process.env.CARD_CHECK === 'live' ? 'live' : 'test';

export function cardFingerprint(digits: string): string {
  const secret = process.env.CARD_FINGERPRINT_SECRET || process.env.JWT_SECRET || 'wasabi-card-fp';
  return crypto.createHmac('sha256', `card-fp:${secret}`).update(digits).digest('hex');
}

export function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

export function cardBrand(digits: string): string {
  if (/^4/.test(digits)) return 'Visa';
  if (/^(5[1-5]|2(2[2-9]|[3-6]\d|7[01]|720))/.test(digits)) return 'Mastercard';
  if (/^3[47]/.test(digits)) return 'American Express';
  if (/^62/.test(digits)) return 'UnionPay';
  if (/^35(2[89]|[3-8]\d)/.test(digits)) return 'JCB';
  if (/^6(011|5)/.test(digits)) return 'Discover';
  return 'Card';
}

export type CardSummary = { brand: string; last4: string; exp: string; holder: string; fp: string; check: 'test' | 'live' };

export function checkCard(input: { cardHolder?: unknown; cardNumber?: unknown; expMonth?: unknown; expYear?: unknown }):
  { ok: true; card: CardSummary } | { ok: false; error: string } {
  const holder = typeof input.cardHolder === 'string' ? input.cardHolder.trim().replace(/\s+/g, ' ') : '';
  if (holder.length < 2 || holder.length > 100) return { ok: false, error: 'Enter the name on the card' };

  const digits = String(input.cardNumber ?? '').replace(/[\s-]/g, '');
  if (CARD_MODE === 'test') {
    if (!/^\d{12,19}$/.test(digits)) return { ok: false, error: 'Enter the card number (12 to 19 digits)' };
  } else if (!/^\d{13,19}$/.test(digits) || !luhnValid(digits)) {
    return { ok: false, error: 'That card number has a typo (it fails the card checksum). Copy it again from the card.' };
  }

  const month = Number(input.expMonth);
  let year = Number(input.expYear);
  if (year < 100) year += 2000;
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year)) return { ok: false, error: 'Enter the expiry date' };
  const endOfMonth = new Date(Date.UTC(year, month, 1)); // first moment AFTER the expiry month
  if (endOfMonth.getTime() <= Date.now()) return { ok: false, error: 'This card has expired' };
  if (year > new Date().getUTCFullYear() + 20) return { ok: false, error: 'Check the expiry year' };

  return {
    ok: true,
    card: { brand: cardBrand(digits), last4: digits.slice(-4), exp: `${String(month).padStart(2, '0')}/${String(year % 100).padStart(2, '0')}`, holder,
            fp: cardFingerprint(digits), check: CARD_MODE },
  };
}

// Optional uploads: a teaching certificate (PDF, JPEG, PNG) and a CV (also Word .docx), as a data URL, max 3 MB each.
// The bytes are checked, not just the label.
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const FILE_TYPES: Record<string, (b: Buffer) => boolean> = {
  'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  [DOCX]: (b) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04, // a .docx is a zip
};
export const MAX_CERT_BYTES = 3 * 1024 * 1024;

function parseUpload(v: unknown, what: 'certificate' | 'CV', types: string[]):
  { ok: true; file: { name: string; mime: string; data: Buffer } | null } | { ok: false; error: string } {
  if (v == null || v === '') return { ok: true, file: null };
  const c = v as { name?: unknown; dataUrl?: unknown };
  const m = /^data:([a-z0-9/.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(c.dataUrl ?? ''));
  const kinds = types.includes(DOCX) ? 'PDF, Word (.docx), JPG or PNG' : 'PDF, JPG or PNG';
  if (!m || !types.includes(m[1])) return { ok: false, error: `The ${what} must be a ${kinds} file` };
  const data = Buffer.from(m[2], 'base64');
  if (data.length > MAX_CERT_BYTES) return { ok: false, error: `The ${what} file is larger than 3 MB` };
  if (!FILE_TYPES[m[1]](data)) return { ok: false, error: `The ${what} file is damaged or not what its name says` };
  const name = String(c.name ?? what).replace(/[^\w.\- ]/g, '_').slice(0, 200) || what;
  return { ok: true, file: { name, mime: m[1], data } };
}
export const parseCertificate = (v: unknown) => parseUpload(v, 'certificate', ['application/pdf', 'image/jpeg', 'image/png']);
export const parseCv = (v: unknown) => parseUpload(v, 'CV', ['application/pdf', DOCX, 'image/jpeg', 'image/png']);
