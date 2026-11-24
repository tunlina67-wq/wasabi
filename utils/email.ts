// utils/email.ts   — NEW file
// Email address checks shared by sign-up, login, verification and the admin "add user" form.
import { Resolver } from 'dns/promises';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// trim + lower-case, so "Ann@X.com " and "ann@x.com" are the same account
export function normalizeEmail(v: unknown): string {
  return typeof v === 'string' ? v.trim().toLowerCase() : '';
}

export function isValidEmail(email: string): boolean {
  return email.length > 0 && email.length <= 255 && EMAIL_RE.test(email);
}

// Does the domain after @ exist and accept mail (MX record, or an address record as the fallback mail host)?
// Catches typos like "gmial.com" before we try to send a code. If DNS itself is down we let the address through:
// the verification code is the real proof of ownership anyway.
export async function domainAcceptsMail(email: string): Promise<boolean> {
  const domain = email.split('@').pop() ?? '';
  if (!domain) return false;
  const dns = new Resolver({ timeout: 3000, tries: 2 });
  try {
    const mx = await dns.resolveMx(domain);
    // a "null MX" (exchange "" or ".") means the domain explicitly accepts no mail
    return mx.some((r) => r.exchange && r.exchange !== '.');
  } catch (e: any) {
    if (e?.code === 'ENOTFOUND' || e?.code === 'NXDOMAIN') return false;
    if (e?.code !== 'ENODATA') return true; // timeout / server failure: do not block sign-up on our DNS problem
  }
  try {
    const a = await dns.resolve4(domain).catch(() => dns.resolve6(domain));
    return a.length > 0;
  } catch {
    return false;
  }
}
