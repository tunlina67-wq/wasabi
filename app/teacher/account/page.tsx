'use client';
// app/teacher/account/page.tsx — teacher verification
// A new teacher sends their teaching certificate or credential. A platform admin checks it and approves the
// account. Until then this is the only teacher page they can open (components/AuthGate.tsx sends them here).
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';

type Verification = {
  status: 'pending' | 'approved' | 'rejected'; cv_name: string | null; cert_name: string | null; note: string | null;
  submitted_at: string; decided_at: string | null; reason: string | null;
} | null;

const ACCEPT = '.pdf,.docx,.jpg,.jpeg,.png,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png';
const readFile = (f: File) => new Promise<{ name: string; dataUrl: string }>((res, rej) => {
  const r = new FileReader();
  r.onload = () => res({ name: f.name, dataUrl: String(r.result) });
  r.onerror = () => rej(new Error('Could not read the file'));
  r.readAsDataURL(f);
});
const when = (s: string | null) => (s ? new Date(s).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');

export default function TeacherVerification() {
  const [v, setV] = useState<Verification | undefined>(undefined);
  const [error, setError] = useState('');
  const [cert, setCert] = useState<File | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState(false); // send a new request after a rejection

  const load = useCallback(async () => {
    const r = await fetch('/api/teacher/verification', { cache: 'no-store' }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok) { setError(d.error ?? 'Could not load'); setV(null); return; }
    setV(d.verification ?? null);
  }, []);
  useEffect(() => { load(); }, [load]);
  // while waiting: check now and then, so the page opens the dashboard by itself once approved
  useEffect(() => {
    if (v?.status !== 'pending') return;
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, [v?.status, load]);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!cert) { setError('Attach your teaching certificate or credential'); return; }
    if (cert.size > 3 * 1024 * 1024) { setError('The file can be at most 3 MB'); return; }
    setBusy(true); setError('');
    try {
      const body = { certificate: await readFile(cert), note };
      const r = await fetch('/api/teacher/verification', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setError(d.error ?? 'Could not send'); return; }
      setV(d.verification); setAgain(false); setCert(null); setNote('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send');
    } finally {
      setBusy(false);
    }
  }

  if (v === undefined) return <main className="page"><p className="text-slate-400">Loading…</p></main>;

  const showForm = !v || (v.status === 'rejected' && again);
  return (
    <main className="page max-w-2xl">
      <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">Teacher account</p>
      <h1 className="page-title">Teacher verification</h1>
      <p className="page-sub">WASABI is for real teachers. Send your teaching certificate or credential: an admin checks it and approves your account. Then your dashboard opens.</p>

      {/* the steps */}
      <ol className="verify-steps mt-6">
        <li data-on={!v || v.status === 'rejected' ? 'now' : 'done'}><span>1</span>Send your certificate</li>
        <li data-on={v?.status === 'pending' ? 'now' : v?.status === 'approved' ? 'done' : ''}><span>2</span>An admin checks it</li>
        <li data-on={v?.status === 'approved' ? 'done' : ''}><span>3</span>Your dashboard opens</li>
      </ol>

      {v?.status === 'approved' && (
        <section className="verify-card verify-ok mt-5">
          <p className="text-2xl">✅</p>
          <h2 className="mt-1 text-lg font-bold text-white">Your teacher account is approved</h2>
          <p className="mt-1 text-sm text-slate-300">Approved {when(v.decided_at)}.</p>
          <Link href="/teacher/dashboard" className="auth-button mt-4 inline-block w-auto px-6">Open my dashboard →</Link>
        </section>
      )}

      {v?.status === 'pending' && (
        <section className="verify-card verify-wait mt-5">
          <p className="text-2xl">⏳</p>
          <h2 className="mt-1 text-lg font-bold text-white">Waiting for an admin</h2>
          <p className="mt-1 text-sm text-slate-300">
            Sent {when(v.submitted_at)} with <b className="text-slate-100">{v.cert_name ?? v.cv_name ?? 'your file'}</b>.
            You get a notification and an email when it is decided. This page opens your dashboard by itself once you are approved.
          </p>
        </section>
      )}

      {v?.status === 'rejected' && !again && (
        <section className="verify-card verify-no mt-5">
          <p className="text-2xl">✋</p>
          <h2 className="mt-1 text-lg font-bold text-white">Not approved yet</h2>
          <p className="mt-1 text-sm text-slate-300">The admin wrote: <b className="text-slate-100">{v.reason ?? '—'}</b></p>
          <button onClick={() => setAgain(true)} className="auth-button mt-4 w-auto px-6">Send it again</button>
        </section>
      )}

      {showForm && (
        <form onSubmit={send} className="verify-card mt-5 space-y-4">
          <label className={`verify-drop ${cert ? 'verify-drop-on' : ''}`}>
            <span className="text-2xl" aria-hidden>🎓</span>
            <span className="font-semibold text-slate-100">{cert ? cert.name : 'Your teaching certificate or credential (required)'}</span>
            <span className="text-xs text-slate-400">{cert ? `${Math.round(cert.size / 1024)} KB · click to change` : 'A teaching licence, certificate or staff ID card · PDF, Word (.docx), JPG or PNG · up to 3 MB'}</span>
            <input type="file" accept={ACCEPT} className="hidden" onChange={(e) => setCert(e.target.files?.[0] ?? null)} />
          </label>
          <label className="block"><span className="text-sm text-slate-400">A note for the admin (optional)</span>
            <textarea className="auth-input min-h-20" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
              placeholder="Where you teach, your subjects, how many years…" />
          </label>
          {error && <p className="text-sm text-red-400">{error}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <button disabled={busy || !cert} className="auth-button mt-0 w-auto px-6">{busy ? 'Sending…' : 'Send for approval'}</button>
            {again && <button type="button" onClick={() => setAgain(false)} className="btn">Cancel</button>}
          </div>
          <p className="text-xs text-slate-500">Only WASABI&apos;s admins see your file. It is used only to check that you are a teacher.</p>
        </form>
      )}
      {!showForm && error && <p className="mt-3 text-sm text-red-400">{error}</p>}
    </main>
  );
}
