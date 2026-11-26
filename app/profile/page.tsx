'use client';
// app/profile/page.tsx — my profile, for every role (students, teachers, admins).
// Name, email, role; students: student ID (required: a student without one is sent here first, see
// components/AuthGate.tsx); teachers: a short bio. A new email, a new password and deleting the account are asked for:
// a platform admin approves them (app/admin/approvals, ?show=changes).
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import PasswordInput from '@/components/PasswordInput';
import TeacherIdChip from '@/components/TeacherIdChip';
import { cleanStudentNo, STUDENT_NO_MAX } from '@/utils/studentNo';

type Profile = { id: string; name: string; email: string; role: 'student' | 'teacher' | 'admin'; studentNo: string | null; bio: string | null; createdAt: string; testAccount?: boolean;
  requests?: { email: string | null; password: boolean; since: string | null; delete: string | null } };

// a waiting request: what was asked, and a button to take it back
function Waiting({ children, onCancel, label = 'Cancel request' }: { children: React.ReactNode; onCancel: () => void; label?: string }) {
  return (
    <p className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/50 bg-amber-500/5 px-3 py-2 text-sm text-amber-200">
      <span>⏳ {children}</span>
      <button type="button" onClick={onCancel} className="btn px-2.5 py-1 text-xs">{label}</button>
    </p>
  );
}

const ROLE_LABEL = { student: 'Student', teacher: 'Teacher', admin: 'Platform admin' } as const;
const HOME = { student: '/student/dashboard', teacher: '/teacher/dashboard', admin: '/admin' } as const;

function ProfilePage() {
  const params = useSearchParams();
  const router = useRouter();
  const needId = params.get('need') === 'studentNo';
  // two tabs: details, or the password change (kept in the address, so Back works)
  const tab: 'details' | 'password' = params.get('tab') === 'password' && !needId ? 'password' : 'details';
  const openTab = (t: 'details' | 'password') => router.replace(t === 'password' ? '/profile?tab=password' : '/profile', { scroll: false });
  const [p, setP] = useState<Profile | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [studentNo, setStudentNo] = useState('');
  const [bio, setBio] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pw, setPw] = useState({ current: '', next: '', again: '' });
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pwBusy, setPwBusy] = useState(false);
  const [devBusy, setDevBusy] = useState(false);
  const [devMsg, setDevMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [askEmail, setAskEmail] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [emailPw, setEmailPw] = useState('');
  const [emailMsg, setEmailMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [askDel, setAskDel] = useState(false);
  const [delPw, setDelPw] = useState('');
  const [delMsg, setDelMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // ask a platform admin (new email / password / delete), or take a request back; then reload the waiting requests
  async function request(body: object): Promise<{ ok: boolean; error?: string }> {
    const r = await fetch('/api/profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    if (!r) return { ok: false, error: 'Could not reach the server' };
    const d = await r.json().catch(() => ({}));
    if (r.ok) {
      const fresh = await fetch('/api/profile', { cache: 'no-store' }).then((x) => x.json()).catch(() => null);
      if (fresh?.id) setP((old) => (old ? { ...old, requests: fresh.requests } : old));
    }
    return { ok: r.ok, error: d.error };
  }

  async function forgetDevices() {
    if (!confirm('Forget every remembered device? Each browser, this one too, will need the emailed code at the next login.')) return;
    setDevBusy(true); setDevMsg(null);
    const r = await fetch('/api/account/devices', { method: 'DELETE' }).catch(() => null);
    setDevBusy(false);
    setDevMsg(r?.ok ? { ok: true, text: 'All remembered devices are forgotten.' } : { ok: false, text: 'Could not do that right now.' });
  }

  useEffect(() => {
    fetch('/api/profile', { cache: 'no-store' }).then(async (r) => {
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setError(d.error ?? 'Could not load your profile'); return; }
      setP(d); setName(d.name ?? ''); setStudentNo(d.studentNo ?? ''); setBio(d.bio ?? '');
    }).catch(() => setError('Could not reach the server'));
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!p) return;
    setMsg(null);
    if (p.role === 'student') {
      const c = cleanStudentNo(studentNo);
      if (!c.ok) { setMsg({ ok: false, text: c.error }); return; }
    }
    setSaving(true);
    const r = await fetch('/api/profile', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, studentNo: p.role === 'student' ? studentNo : undefined, bio: p.role === 'teacher' ? bio : undefined }),
    });
    const d = await r.json().catch(() => ({}));
    setSaving(false);
    if (!r.ok) { setMsg({ ok: false, text: d.error ?? 'Could not save' }); return; }
    // first student ID, or a new name: reload so the header and every page use it
    if (needId || !p.studentNo || name.trim() !== p.name) { window.location.assign(needId ? HOME[p.role] : '/profile'); return; }
    setP({ ...p, name: name.trim(), studentNo: studentNo.trim(), bio });
    setMsg({ ok: true, text: 'Saved.' });
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwMsg(null);
    if (pw.next !== pw.again) { setPwMsg({ ok: false, text: 'The two new passwords are not the same' }); return; }
    setPwBusy(true);
    const r = await request({ action: 'request_password', current: pw.current, next: pw.next });
    setPwBusy(false);
    if (!r.ok) { setPwMsg({ ok: false, text: r.error ?? 'Could not send the request' }); return; }
    setPw({ current: '', next: '', again: '' });
    setPwMsg({ ok: true, text: 'Sent to an admin. Keep using your current password until it is approved.' });
  }

  if (!p) return <main className="page"><p className={error ? 'text-red-400' : 'opacity-70'}>{error || 'Loading…'}</p></main>;
  const missingId = p.role === 'student' && !p.studentNo;

  return (
    <main className="page max-w-2xl">
      <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">My profile</p>
      <h1 className="page-title">{p.name}</h1>
      <p className="page-sub">
        <span className="badge mr-2">{ROLE_LABEL[p.role]}</span>
        Member since {new Date(p.createdAt).toLocaleDateString([], { dateStyle: 'medium' })}
      </p>

      {missingId && (
        <p className="mt-5 rounded-lg border border-amber-500/60 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          <b>Add your student ID to continue.</b> Your teachers use it to know who you are in their courses and exams.
        </p>
      )}

      {/* tabs (not while a student still has to add their ID) */}
      {!missingId && (
        <div className="mt-6 inline-flex gap-1 rounded-xl border p-1" role="tablist" aria-label="Profile" style={{ background: 'var(--surface)' }}>
          {([['details', '👤 Details'], ['password', '🔒 Password & account']] as const).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => openTab(k)}
              className={`rounded-lg px-4 py-2 text-sm font-semibold ${tab === k ? 'bg-blue-500/20 text-slate-100' : 'text-slate-400 hover:text-slate-200'}`}>{label}</button>
          ))}
        </div>
      )}

      {tab === 'details' && (
      <form onSubmit={save} className="mt-4 space-y-4 rounded-xl border p-5" style={{ background: 'var(--surface)' }} role="tabpanel">
        <h2 className="text-lg font-semibold">Details</h2>
        <label className="block"><span className="text-sm text-slate-400">Name</span>
          <input className="auth-input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={255} autoComplete="name" />
        </label>
        <label className="block"><span className="text-sm text-slate-400">Email</span>
          <input className="auth-input opacity-70" value={p.email} readOnly aria-readonly />
        </label>
        {p.requests?.email ? (
          <Waiting onCancel={() => request({ action: 'cancel', what: 'email' })}>
            New email <b>{p.requests.email}</b> is waiting for an admin. Until then, log in with {p.email}.
          </Waiting>
        ) : !p.testAccount && (askEmail ? (
          <div className="space-y-2 rounded-lg border p-3" style={{ background: 'var(--surface-2)' }}>
            <p className="text-xs text-slate-400">Your email is your login. An admin approves the change, and both addresses get an email.</p>
            <input className="auth-input mt-0" type="email" placeholder="New email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
            <PasswordInput name="emailpw" placeholder="Your current password" value={emailPw} autoComplete="current-password"
              className="auth-input mt-0" onChange={(e) => setEmailPw(e.target.value)} />
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={!newEmail || !emailPw} className="auth-button mt-0 w-auto px-4 py-1.5 text-sm"
                onClick={async () => {
                  const r = await request({ action: 'request_email', email: newEmail, current: emailPw });
                  setEmailMsg(r.ok ? { ok: true, text: 'Sent to an admin.' } : { ok: false, text: r.error ?? 'Not sent' });
                  if (r.ok) { setAskEmail(false); setNewEmail(''); setEmailPw(''); }
                }}>Ask for this email</button>
              <button type="button" onClick={() => setAskEmail(false)} className="btn px-3 py-1.5 text-sm">Cancel</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => { setAskEmail(true); setEmailMsg(null); }} className="-mt-2 block text-sm text-blue-300 hover:underline">Ask to change my email…</button>
        ))}
        {emailMsg && <p className={`text-sm ${emailMsg.ok ? 'text-green-300' : 'text-red-400'}`}>{emailMsg.ok ? '✓ ' : ''}{emailMsg.text}</p>}
        {p.role === 'student' && (
          <label className="block"><span className="text-sm text-slate-400">Student ID <span className="text-red-400">*</span></span>
            <input className={`auth-input ${missingId ? 'border-amber-500' : ''}`} value={studentNo} onChange={(e) => setStudentNo(e.target.value)}
              required maxLength={STUDENT_NO_MAX} placeholder="e.g. 6512345" autoFocus={missingId} />
            <span className="text-xs text-slate-500">Required. It is filled in for you when you join a course or a school.</span>
          </label>
        )}
        {p.role === 'teacher' && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <TeacherIdChip large />
            <Link href={`/t/${encodeURIComponent(p.id)}`} className="btn px-3 py-1 text-sm" title="What students see when they look you up">My public page →</Link>
          </div>
        )}
        {p.role === 'teacher' && (
          <label className="block"><span className="text-sm text-slate-400">About me <span className="text-slate-500">(shown on your public teacher page)</span></span>
            <textarea className="auth-input min-h-24" value={bio} onChange={(e) => setBio(e.target.value)} maxLength={1000}
              placeholder="Subjects you teach, your school, office hours…" />
          </label>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <button disabled={saving} className="auth-button mt-0 w-auto px-6">{saving ? 'Saving…' : missingId ? 'Save and continue' : 'Save'}</button>
          {msg && <span className={`text-sm ${msg.ok ? 'text-green-300' : 'text-red-400'}`}>{msg.ok ? '✓ ' : ''}{msg.text}</span>}
        </div>
      </form>
      )}

      {tab === 'password' && (p.testAccount ? (
        <p className="mt-4 rounded-xl border p-5 text-sm text-slate-400" style={{ background: 'var(--surface)' }} role="tabpanel">
          🔑 This is a test account (View as). It has no password of its own: change your password from your admin account.
        </p>
      ) : (
      <form onSubmit={changePassword} className="mt-4 space-y-4 rounded-xl border p-5" style={{ background: 'var(--surface)' }} role="tabpanel">
        <h2 className="text-lg font-semibold">Change password</h2>
        <p className="-mt-2 text-sm text-slate-400">An admin approves the change. Until then your current password keeps working.</p>
        {p.requests?.password && (
          <Waiting onCancel={() => request({ action: 'cancel', what: 'password' })}>
            A new password is waiting for an admin{p.requests.since ? ` (asked ${new Date(p.requests.since).toLocaleString()})` : ''}.
          </Waiting>
        )}
        <PasswordInput name="current" placeholder="Current password" value={pw.current} required autoComplete="current-password"
          className="auth-input" onChange={(e) => setPw({ ...pw, current: e.target.value })} />
        <PasswordInput name="next" placeholder="New password (at least 8 characters)" value={pw.next} required minLength={8} autoComplete="new-password"
          className="auth-input" onChange={(e) => setPw({ ...pw, next: e.target.value })} />
        <PasswordInput name="again" placeholder="New password again" value={pw.again} required minLength={8} autoComplete="new-password"
          className="auth-input" onChange={(e) => setPw({ ...pw, again: e.target.value })} />
        <div className="flex flex-wrap items-center gap-3">
          <button disabled={pwBusy} className="auth-button mt-0 w-auto px-6">{pwBusy ? 'Sending…' : p.requests?.password ? 'Replace the waiting request' : 'Ask for this password'}</button>
          {pwMsg && <span className={`text-sm ${pwMsg.ok ? 'text-green-300' : 'text-red-400'}`}>{pwMsg.ok ? '✓ ' : ''}{pwMsg.text}</span>}
        </div>
      </form>
      ))}

      {/* remembered devices: next to the password, the other "who can sign in as me" setting */}
      {tab === 'password' && !p.testAccount && (
        <section className="mt-4 rounded-xl border p-5" style={{ background: 'var(--surface)' }}>
          <h2 className="text-lg font-semibold">Remembered devices</h2>
          <p className="mt-1 text-sm text-slate-400">
            Browsers you chose to remember skip the emailed login code. Forget them all if you lost a device or signed in on someone else&apos;s computer.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" onClick={forgetDevices} disabled={devBusy} className="btn">{devBusy ? 'Forgetting…' : 'Forget remembered devices'}</button>
            {devMsg && <span className={`text-sm ${devMsg.ok ? 'text-green-300' : 'text-red-400'}`}>{devMsg.ok ? '✓ ' : ''}{devMsg.text}</span>}
          </div>
        </section>
      )}

      {/* delete my account: asked for, an admin approves it */}
      {tab === 'password' && !p.testAccount && p.role !== 'admin' && (
        <section className="mt-4 rounded-xl border border-red-500/30 p-5" style={{ background: 'var(--surface)' }}>
          <h2 className="text-lg font-semibold text-red-200">Delete my account</h2>
          {p.requests?.delete ? (
            <div className="mt-2">
              <Waiting label="Take it back" onCancel={() => request({ action: 'cancel', what: 'delete' })}>
                Your request to delete this account is waiting for an admin (asked {new Date(p.requests.delete).toLocaleString()}).
              </Waiting>
            </div>
          ) : askDel ? (
            <div className="mt-2 space-y-2">
              <p className="text-sm text-slate-400">
                An admin checks the request first. {p.role === 'teacher' ? 'Your courses and exams, and your students’ results in them, go with your account.' : 'Your answers and grades go with your account.'} This cannot be undone.
              </p>
              <PasswordInput name="delpw" placeholder="Your current password" value={delPw} autoComplete="current-password"
                className="auth-input mt-0" onChange={(e) => setDelPw(e.target.value)} />
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={!delPw} className="btn btn-danger"
                  onClick={async () => {
                    const r = await request({ action: 'request_delete', current: delPw });
                    setDelMsg(r.ok ? { ok: true, text: 'Sent to an admin.' } : { ok: false, text: r.error ?? 'Not sent' });
                    if (r.ok) { setAskDel(false); setDelPw(''); }
                  }}>Ask to delete my account</button>
                <button type="button" onClick={() => setAskDel(false)} className="btn">Cancel</button>
              </div>
            </div>
          ) : (
            <p className="mt-1 text-sm text-slate-400">
              No longer need WASABI? <button type="button" onClick={() => { setAskDel(true); setDelMsg(null); }} className="text-red-300 hover:underline">Ask to delete my account…</button>
            </p>
          )}
          {delMsg && <p className={`mt-2 text-sm ${delMsg.ok ? 'text-green-300' : 'text-red-400'}`}>{delMsg.ok ? '✓ ' : ''}{delMsg.text}</p>}
        </section>
      )}
    </main>
  );
}

export default function Page() {
  return <Suspense fallback={<main className="page"><p className="opacity-70">Loading…</p></main>}><ProfilePage /></Suspense>;
}
