'use client';
// app/contact/page.tsx   — NEW file   (public)
// "Contact us for your school": a short enquiry. No account is made here; the WASABI team calls back, checks the school
// and agrees the plan, then sets the school up and invites its admin by email.
import { useState, type FormEvent } from 'react';
import Link from 'next/link';

const PLANS = [
  { code: 'school_1y', label: '1 academic year' },
  { code: 'school_2y', label: '2 years' },
  { code: 'school_3y', label: '3 years' },
  { code: 'unsure', label: 'Not sure yet' },
];

export default function ContactPage() {
  const [f, setF] = useState({
    schoolName: '', website: '', country: '', studentCount: '', contactName: '', contactTitle: '',
    contactEmail: '', contactPhone: '', planInterest: 'school_1y', message: '', company_website_hp: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? 'Could not send');
      setSent(true);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-gray-950 px-4 py-12 text-gray-100">
      <div className="mx-auto max-w-2xl">
        <Link href="/" className="auth-link text-sm">← WASABI</Link>
        <h1 className="mt-4 text-3xl font-bold text-blue-500">WASABI for your school</h1>

        {sent ? (
          <div className="mt-6 rounded-xl border border-green-700 bg-gray-900 p-6">
            <h2 className="text-xl font-semibold text-white">Thank you. We received your enquiry.</h2>
            <p className="mt-2 text-gray-300">
              Our team will contact you to talk about your school&apos;s needs and the plan. For your school&apos;s safety, we
              confirm every school with a call to the number on its official website before setting it up. After that,
              the school admin receives an email invitation.
            </p>
            <Link href="/" className="auth-link mt-4 inline-block">Back to the start page</Link>
          </div>
        ) : (
          <>
            <ol className="mt-4 grid gap-3 text-sm text-gray-300 sm:grid-cols-4">
              {['Send this short form', 'We call you and confirm the school', 'We agree the plan and contract', 'Your admin gets an invitation'].map((t, i) => (
                <li key={t} className="rounded-lg border border-gray-800 bg-gray-900 p-3"><b className="text-blue-400">{i + 1}.</b> {t}</li>
              ))}
            </ol>

            <form onSubmit={submit} className="mt-6 grid gap-3 rounded-xl bg-gray-900 p-6 sm:grid-cols-2">
              <h2 className="font-semibold text-white sm:col-span-2">The school</h2>
              <label className="sm:col-span-2"><span className="text-sm">School name *</span>
                <input className="auth-input" value={f.schoolName} onChange={set('schoolName')} required maxLength={255} /></label>
              <label><span className="text-sm">Official website</span>
                <input className="auth-input" value={f.website} onChange={set('website')} placeholder="school.edu" maxLength={255} /></label>
              <label><span className="text-sm">Country</span>
                <input className="auth-input" value={f.country} onChange={set('country')} maxLength={100} /></label>
              <label><span className="text-sm">About how many students?</span>
                <input className="auth-input" type="number" min={1} value={f.studentCount} onChange={set('studentCount')} /></label>
              <label><span className="text-sm">Plan you are interested in</span>
                <select className="auth-input" value={f.planInterest} onChange={set('planInterest')}>
                  {PLANS.map((p) => <option key={p.code} value={p.code}>{p.label}</option>)}
                </select></label>

              <h2 className="mt-2 font-semibold text-white sm:col-span-2">You</h2>
              <label><span className="text-sm">Your name *</span>
                <input className="auth-input" value={f.contactName} onChange={set('contactName')} required maxLength={255} /></label>
              <label><span className="text-sm">Your role at the school</span>
                <input className="auth-input" value={f.contactTitle} onChange={set('contactTitle')} placeholder="Principal, IT manager…" maxLength={100} /></label>
              <label><span className="text-sm">Work email *</span>
                <input className="auth-input" type="email" value={f.contactEmail} onChange={set('contactEmail')} required maxLength={255} placeholder="you@school.edu" /></label>
              <label><span className="text-sm">Phone</span>
                <input className="auth-input" type="tel" value={f.contactPhone} onChange={set('contactPhone')} maxLength={40} /></label>
              <label className="sm:col-span-2"><span className="text-sm">Anything we should know?</span>
                <textarea className="auth-input h-24" value={f.message} onChange={set('message')} maxLength={3000} /></label>

              {/* hidden from people; bots fill it in */}
              <input type="text" tabIndex={-1} autoComplete="off" aria-hidden className="hidden" value={f.company_website_hp} onChange={set('company_website_hp')} />

              <p className="text-xs text-gray-400 sm:col-span-2">This only sends your details to our team. No account is created and nothing is charged.</p>
              {error && <p className="text-sm text-red-500 sm:col-span-2">{error}</p>}
              <button disabled={busy} className="auth-button sm:col-span-2">{busy ? 'Sending…' : 'Send enquiry'}</button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
