'use client';
// app/teacher/account/page.tsx   — NEW file
// The teacher's "Account & plan" page: verification (card check + optional certificate), current plan and usage,
// Pro packages to request, and the schools they belong to / can join.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import TeacherIdChip from '@/components/TeacherIdChip';
import { profileUrl, siteUrl } from '@/utils/siteUrl';
import { copyText } from '@/utils/copyText';
import JoinSchool from '@/components/JoinSchool';

type Plan = {
  code: string; name: string; duration_months: number | null; max_courses: number | null; max_exams: number | null;
  max_students: number | null; modes: string[]; advanced_rules: boolean; price_label: string; ends_at?: string | null;
};
type Account = {
  id: string; bio: string | null; profileVisibility: 'public' | 'link'; publicCode?: string | null;
  role: string;
  verification: null | { status: 'pending' | 'approved' | 'rejected'; card_brand: string; card_last4: string; card_exp: string; cert_name: string | null; cv_name?: string | null; submitted_at: string; reason: string | null };
  plan: Plan;
  usage: { courses: number; exams: number };
  requests: { id: number; plan_name: string; status: string; requested_at: string; ends_at: string | null; note: string | null }[];
  schools: { id: string; name: string; orgStatus: string; status: string; isAdmin: boolean; isTeacher: boolean; plan: Plan | null }[];
  packages: Plan[];
};

const MODE_NAME: Record<string, string> = { light: 'Light test', open_book: 'Open book', notes: 'Notes allowed', full: 'Full serious' };
const date = (s?: string | null) => (s ? new Date(s).toLocaleDateString() : '');
const limit = (n: number | null, what: string) => (n === null ? `Unlimited ${what}` : `${n} ${what}`);

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read the file'));
    r.readAsDataURL(file);
  });
}

// live check while typing: length + the card checksum (Luhn) that every real card number passes; catches typos.
// It can't tell whether the card exists (only a payment provider can), so an admin still reviews the request.
function checkNumber(raw: string): { ok: boolean; text: string } | null {
  const d = raw.replace(/\D/g, '');
  if (d.length < 12) return null;
  const brand = /^4/.test(d) ? 'Visa' : /^(5[1-5]|2[2-7])/.test(d) ? 'Mastercard' : /^3[47]/.test(d) ? 'American Express'
    : /^62/.test(d) ? 'UnionPay' : /^35/.test(d) ? 'JCB' : 'Card';
  let sum = 0;
  for (let i = 0; i < d.length; i++) { let x = Number(d[d.length - 1 - i]); if (i % 2) { x *= 2; if (x > 9) x -= 9; } sum += x; }
  if (d.length < 13) return { ok: false, text: 'Too short: a card number has 13 to 19 digits' };
  if (sum % 10 !== 0) return { ok: false, text: 'This number has a typo: it fails the check every real card number passes. Copy it again from the card.' };
  return { ok: true, text: `✓ ${brand} number looks right (${d.length} digits)` };
}

function VerificationForm({ onDone }: { onDone: () => void }) {
  const [holder, setHolder] = useState('');
  const [number, setNumber] = useState('');
  const [exp, setExp] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [cv, setCv] = useState<File | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const m = /^(\d{1,2})\s*\/\s*(\d{2}|\d{4})$/.exec(exp.trim());
    if (!m) { setError('Enter the expiry as MM/YY'); return; }
    if (file && file.size > 3 * 1024 * 1024) { setError('The certificate file is larger than 3 MB'); return; }
    if (cv && cv.size > 3 * 1024 * 1024) { setError('The CV file is larger than 3 MB'); return; }
    setBusy(true);
    try {
      const certificate = file ? { name: file.name, dataUrl: await readFile(file) } : null;
      const cvFile = cv ? { name: cv.name, dataUrl: await readFile(cv) } : null;
      const res = await fetch('/api/teacher/verification', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cardHolder: holder, cardNumber: number, expMonth: m[1], expYear: m[2], certificate, cv: cvFile, note }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not send');
      setNumber('');
      if (data.sameCard) alert('Note: this card is already used on another teacher account. While testing it is let through; with real card checks it will be refused (one card = one person).');
      onDone();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const cardCheck = checkNumber(number);
  return (
    <form onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-2">
      <label className="sm:col-span-2"><span className="text-sm">Name on the debit card</span>
        <input className="auth-input" value={holder} onChange={(e) => setHolder(e.target.value)} required autoComplete="cc-name" maxLength={100} />
      </label>
      <label><span className="text-sm">Card number</span>
        <input className={`auth-input ${cardCheck ? (cardCheck.ok ? 'border-green-600' : 'border-red-500') : ''}`} value={number}
          onChange={(e) => setNumber(e.target.value.replace(/\D/g, '').slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 '))} required
          inputMode="numeric" autoComplete="cc-number" maxLength={23} placeholder="1234 5678 9012 3456" />
        {cardCheck && <span className={`mt-1 block text-xs ${cardCheck.ok ? 'text-green-400' : 'text-amber-400'}`}>{cardCheck.ok ? cardCheck.text : `${cardCheck.text} (Test mode: it is let through for now.)`}</span>}
      </label>
      <label><span className="text-sm">Expiry (MM/YY)</span>
        <input className="auth-input" value={exp} onChange={(e) => setExp(e.target.value)} required autoComplete="cc-exp" placeholder="08/28" maxLength={7} />
      </label>
      <label className="sm:col-span-2"><span className="text-sm">Teaching certificate (optional, PDF / JPG / PNG, max 3 MB)</span>
        <input type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="mt-1 block text-sm" />
      </label>
      <label className="sm:col-span-2"><span className="text-sm">CV (optional, PDF / Word .docx / JPG / PNG, max 3 MB)</span>
        <input type="file" accept="application/pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png"
          onChange={(e) => setCv(e.target.files?.[0] ?? null)} className="mt-1 block text-sm" />
      </label>
      <label className="sm:col-span-2"><span className="text-sm">Note for the reviewer (optional)</span>
        <input className="auth-input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="e.g. school, subject, years of teaching" />
      </label>
      <p className="text-xs opacity-70 sm:col-span-2">
        No money is taken. The number is checked for typos (every real card number passes a checksum) and the expiry date;
        a WASABI admin then reviews your request. We keep only the name, card type, last 4 digits and expiry.
        The full card number is never stored. Do not enter the security code (CVV).
      </p>
      {error && <p className="text-sm text-red-500 sm:col-span-2">{error}</p>}
      <button disabled={busy} className="auth-button sm:col-span-2">{busy ? 'Sending…' : 'Send for verification'}</button>
    </form>
  );
}

function ProfileCard({ id, code, bio, visibility, onSaved }: { id: string; code?: string | null; bio: string | null; visibility: 'public' | 'link'; onSaved: () => void }) {
  const [text, setText] = useState(bio ?? '');
  const [vis, setVis] = useState(visibility);
  const [busy, setBusy] = useState(false);
  // shared by teacher ID on the site's own address (the real website when it runs there), never the internal account id
  const link = code ? profileUrl(code) : `${siteUrl()}/t/${id}`;
  const path = code ? `/t/${encodeURIComponent(code)}` : `/t/${id}`;
  return (
    <section className="rounded-lg border p-4">
      <h2 className="text-lg font-semibold">Public profile</h2>
      <p className="text-sm opacity-70">Your name, this text, a verified badge and your own courses that have an open invite link. Never your email.</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Who can see my profile">
        {([['link', 'Only people I share it with', 'Opens for people who have your teacher ID or profile link, or come from one of your course invite links.'],
           ['public', 'Public', 'Also opens from your old account link. Your profile is never listed or searchable either way.']] as const).map(([v, label, hint]) => (
          <label key={v} className={`cursor-pointer rounded-lg border p-3 ${vis === v ? 'border-blue-500 bg-blue-500/10' : ''}`}>
            <span className="flex items-center gap-2 text-sm font-semibold"><input type="radio" name="vis" checked={vis === v} onChange={() => setVis(v)} /> {label}</span>
            <span className="mt-1 block text-xs text-slate-400">{hint}</span>
          </label>
        ))}
      </div>
      <div className="mt-3"><TeacherIdChip large /></div>
      <p className="mt-1 text-xs text-slate-400">Students type this ID under Join → Teacher ID to find your courses and ask to join (whatever you choose above).</p>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
        <code className="break-all">{link}</code>
        <button onClick={() => copyText(link)} className="rounded border px-2 text-xs">Copy</button>
        <Link href={path} className="auth-link text-xs">Open</Link>
      </div>
      <textarea className="auth-input mt-2 h-24" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)}
        placeholder="About you: subjects, experience, how your courses work…" aria-label="About you" />
      <button disabled={busy} onClick={async () => {
        setBusy(true);
        const r = await fetch('/api/teacher/account', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bio: text, profileVisibility: vis }) });
        setBusy(false);
        if (r.ok) onSaved();
      }} className="auth-button mt-2 w-auto px-4">Save</button>
    </section>
  );
}

export default function TeacherAccountPage() {
  const [acc, setAcc] = useState<Account | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/teacher/account', { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.error ?? 'Could not load your account'); return; }
    setAcc(data);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function requestPackage(code: string) {
    setBusy(true); setNotice(null); setError(null);
    const res = await fetch('/api/teacher/plan-requests', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ planCode: code }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setError(data.error ?? 'Could not send the request'); return; }
    setNotice('Request sent. An admin will activate it (demo: no payment is taken).');
    load();
  }

  if (error && !acc) return <main className="page  text-red-500">{error}</main>;
  if (!acc) return <main className="page  opacity-70">Loading…</main>;

  const v = acc.verification;
  const verified = v?.status === 'approved';
  const waiting = acc.requests.find((r) => r.status === 'requested');

  return (
    <main className="page space-y-6 ">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Account &amp; plan</h1>
        <Link href="/teacher/dashboard" className="rounded border px-3 py-1 text-sm">← Dashboard</Link>
      </div>
      {notice && <div className="rounded-lg border border-green-600 p-3 text-sm text-green-500">{notice}</div>}
      {error && <div className="rounded-lg border border-red-600 p-3 text-sm text-red-500">{error}</div>}

      <ProfileCard id={acc.id} code={acc.publicCode} bio={acc.bio} visibility={acc.profileVisibility} onSaved={() => { setNotice('Profile saved.'); load(); }} />

      {/* 1. verification */}
      <section className="rounded-lg border p-4">
        <h2 className="text-lg font-semibold">1 · Teacher verification</h2>
        {verified && <p className="mt-2 text-sm text-green-500">✓ Verified{v.card_last4 !== '0000' && ` · ${v.card_brand} •••• ${v.card_last4}`}</p>}
        {v?.status === 'pending' && (
          <p className="mt-2 text-sm text-amber-500">
            Waiting for approval · sent {date(v.submitted_at)} · {v.card_brand} •••• {v.card_last4}{v.cert_name ? ` · certificate: ${v.cert_name}` : ''}{v.cv_name ? ` · CV: ${v.cv_name}` : ''}
          </p>
        )}
        {v?.status === 'rejected' && <p className="mt-2 text-sm text-red-500">Not approved: {v.reason}. Please correct it and send again.</p>}
        {!verified && v?.status !== 'pending' && (
          <>
            <p className="mt-2 text-sm opacity-80">
              To create your own courses and exams, confirm you are a real teacher with a debit card check and, if you have one,
              a teaching certificate or CV. Teachers added by a school can teach in that school without this.
            </p>
            <VerificationForm onDone={() => { setNotice('Sent. You will get an email when it is approved.'); load(); }} />
          </>
        )}
      </section>

      {/* 2. plan */}
      <section className="rounded-lg border p-4">
        <h2 className="text-lg font-semibold">2 · Your plan: {acc.plan.name}</h2>
        <ul className="mt-2 space-y-1 text-sm opacity-90">
          <li>Exam types: {acc.plan.modes.map((m) => MODE_NAME[m] ?? m).join(', ')}</li>
          <li>Camera, microphone &amp; snapshot proctoring: {acc.plan.advanced_rules ? 'yes' : 'no'}</li>
          <li>{limit(acc.plan.max_courses, 'courses')} (using {acc.usage.courses}) · {limit(acc.plan.max_exams, 'exams')} (using {acc.usage.exams})</li>
          {acc.plan.ends_at && <li>Active until {date(acc.plan.ends_at)}</li>}
        </ul>

        <h3 className="mt-4 font-semibold">Pro packages</h3>
        {!verified && <p className="text-sm opacity-70">Available after verification.</p>}
        {waiting && <p className="mt-1 text-sm text-amber-500">Your request for {waiting.plan_name} is waiting for approval.</p>}
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {acc.packages.map((p) => (
            <div key={p.code} className="rounded-lg border p-3">
              <div className="font-semibold">{p.name}</div>
              <div className="text-xs opacity-70">{p.price_label} · {p.duration_months} month{p.duration_months === 1 ? '' : 's'}</div>
              <p className="mt-1 text-sm opacity-80">All exam types, full AI proctoring (camera, microphone, snapshots), no course or exam limits.</p>
              <button disabled={!verified || !!waiting || busy} onClick={() => requestPackage(p.code)} className="auth-button mt-2 text-sm">
                Request this package
              </button>
            </div>
          ))}
        </div>
        {acc.requests.length > 0 && (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer opacity-80">My requests</summary>
            <ul className="mt-2 space-y-1">
              {acc.requests.map((r) => (
                <li key={r.id}>{r.plan_name} · {r.status} · {date(r.requested_at)}{r.ends_at ? ` · until ${date(r.ends_at)}` : ''}{r.note ? ` · ${r.note}` : ''}</li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {/* 3. schools */}
      <section className="rounded-lg border p-4">
        <h2 className="text-lg font-semibold">3 · Schools</h2>
        {acc.schools.length === 0 ? <p className="mt-2 text-sm opacity-70">You are not in a school.</p> : (
          <ul className="mt-2 divide-y rounded border">
            {acc.schools.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm">
                <span>
                  <b>{s.name}</b>{' '}
                  <span className="opacity-70">
                    {[s.isAdmin && 'admin', s.isTeacher && 'teacher'].filter(Boolean).join(' + ') || 'member'}
                    {s.status === 'pending' && ' · request waiting'}
                    {s.orgStatus === 'pending' && ' · school waiting for approval'}
                    {s.plan && ` · ${s.plan.name} until ${date(s.plan.ends_at)}`}
                  </span>
                </span>
                {s.isAdmin && s.status === 'active' && <Link href={`/teacher/school/${s.id}`} className="auth-link">Manage school →</Link>}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3"><JoinSchool asTeacher onJoined={load} /></div>
      </section>
    </main>
  );
}
