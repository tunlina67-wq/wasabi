'use client';
// app/admin/teachers/[id]/page.tsx   (platform admins)
// One teacher, the admin's view: their account (and every change to it: details, email, password, role, disable,
// delete) and all of their courses, open to join or not. Opened from a teacher's name in the admin lists.
// Uses the same APIs as the lists: /api/admin/users (+ /[id]), /api/admin/courses?teacherId=, /api/admin/exams?teacherId=.
import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import Icon from '@/components/Icon';
import { hueOf, tone } from '@/components/ListBits';

type User = {
  id: string; name: string; email: string; role: 'student' | 'teacher' | 'admin'; status: string; status_reason: string | null;
  created_at: string; is_test: number | boolean; verification: string | null; courses: number; email_verified: number | boolean;
};
type Course = {
  id: string; code: string; name: string; semester: string; created_at: string; students: number; attempts: number;
  exam_count: number; batches: number; active_batch: string | null;
};
type Mode = null | 'edit' | 'password' | 'role' | 'disable' | 'delete';

const day = (s: string) => new Date(s).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
const STATUS: Record<string, [string, string]> = {
  active: ['Active', 'badge-ok'], pending: ['Waiting', 'badge-warn'], disabled: ['Disabled', 'badge-bad'], rejected: ['Rejected', 'badge-bad'],
};

export default function AdminTeacher() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [u, setU] = useState<User | null>(null);
  const [extra, setExtra] = useState<{ bio: string | null; code: string | null } | null>(null);
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [exams, setExams] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<Mode>(null);
  const [form, setForm] = useState({ name: '', email: '' });
  const [pw, setPw] = useState('');
  const [role, setRole] = useState<'student' | 'teacher' | 'admin'>('teacher');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/admin/users?q=${encodeURIComponent(id)}&page=1`, { cache: 'no-store' }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok) { setError(d.error ?? 'Could not load'); return; }
    const me: User | undefined = (d.users ?? []).find((x: User) => x.id === id);
    if (!me) { setError('This account does not exist (any more).'); return; }
    setU(me); setForm({ name: me.name, email: me.email }); setRole(me.role);
    fetch(`/api/admin/courses?teacherId=${encodeURIComponent(id)}&all=1`, { cache: 'no-store' })
      .then((x) => x.json()).then((x) => setCourses(x.courses ?? [])).catch(() => setCourses([]));
    fetch(`/api/admin/exams?teacherId=${encodeURIComponent(id)}&page=1`, { cache: 'no-store' })
      .then((x) => x.json()).then((x) => setExams(Number(x.total ?? 0))).catch(() => setExams(null));
    // bio and teacher ID from the public profile (it may be hidden: then there is nothing to show)
    fetch(`/api/public/teachers/${encodeURIComponent(id)}`, { cache: 'no-store' })
      .then((x) => (x.ok ? x.json() : null)).then((x) => setExtra(x ? { bio: x.teacher?.bio ?? null, code: x.teacher?.code ?? null } : null)).catch(() => {});
  }, [id]);
  useEffect(() => { load(); }, [load]);

  async function act(body: Record<string, unknown>) {
    setBusy(true); setNotice(null);
    const r = await fetch(`/api/admin/users/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    setNotice(r.ok ? { ok: true, text: 'Done and logged.' } : { ok: false, text: d.error ?? 'Not done' });
    if (r.ok) { setMode(null); setReason(''); setPw(''); load(); }
  }
  async function remove() {
    if (!u || !confirm(`Delete the account of ${u.name} (${u.email}) for good?`)) return;
    setBusy(true); setNotice(null);
    let r = await fetch(`/api/admin/users/${id}`, { method: 'DELETE' });
    let d = await r.json().catch(() => ({}));
    if (r.status === 409 && d.needsForce && confirm(`${d.error}\n\nDelete anyway?`)) {
      r = await fetch(`/api/admin/users/${id}?force=1`, { method: 'DELETE' });
      d = await r.json().catch(() => ({}));
    }
    setBusy(false);
    if (r.ok) { router.push('/admin/teachers'); return; }
    setNotice({ ok: false, text: d.error ?? 'Not deleted' });
  }

  if (error) return <main className="page"><Link href="/admin/teachers" className="text-sm text-slate-400 hover:text-slate-200">← Teachers</Link><p className="mt-4 text-red-400">{error}</p></main>;
  if (!u) return <main className="page text-slate-400">Loading…</main>;

  const [statusText, statusCls] = STATUS[u.status] ?? [u.status, ''];
  const totals = (courses ?? []).reduce((t, c) => ({ s: t.s + Number(c.students) }), { s: 0 });
  const initials = u.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';

  return (
    <main className="page space-y-5">
      <Link href="/admin/teachers" className="text-sm text-slate-400 hover:text-slate-200">← Teachers</Link>

      {/* the account */}
      <section className="acct-card" style={tone(hueOf(u.name))}>
        <span className="acct-avatar" aria-hidden>{initials}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="page-title">{u.name}</h1>
            <span className={`badge ${statusCls}`} title={u.status_reason ?? undefined}>{statusText}</span>
            {u.role !== 'teacher' && <span className="badge badge-info">{u.role}</span>}
            {u.verification === 'approved' ? <span className="badge badge-ok">✓ approved teacher</span>
              : u.verification === 'pending' ? <Link href="/admin/approvals" className="badge badge-warn">approval waiting →</Link>
              : <span className="badge">not approved</span>}
            {!!Number(u.is_test) && <span className="badge badge-info">test account</span>}
          </div>
          <p className="mt-1 text-sm text-slate-400">
            {u.email}{!Number(u.email_verified) && <span className="text-amber-300"> · email not verified</span>}
            {' · '}joined {day(u.created_at)}
            {extra?.code && <> · teacher ID <b className="font-mono text-slate-200">{extra.code}</b></>}
          </p>
          {u.status_reason && <p className="mt-1 text-sm text-slate-400">Reason: “{u.status_reason}”</p>}
          {extra?.bio && <p className="mt-3 whitespace-pre-line text-sm text-slate-300">{extra.bio}</p>}
          <p className="mt-3 flex flex-wrap gap-2">
            <Link href={`/t/${u.id}`} className="dt-btn">Public profile ↗</Link>
          </p>
        </div>
        <div className="acct-nums">
          <span><b>{courses?.length ?? '…'}</b>courses</span>
          <span><b>{exams ?? '…'}</b>exams</span>
          <span><b>{courses ? totals.s : '…'}</b>students</span>
        </div>
      </section>

      {notice && <div role="alert" className={`rounded-lg border px-3 py-2 text-sm ${notice.ok ? 'border-green-600/50 text-green-300' : 'border-red-500/50 text-red-300'}`}>{notice.ok ? '✓ ' : ''}{notice.text}</div>}

      {/* everything an admin can change on this account */}
      <section className="acct-actions">
        <h2 className="font-semibold text-slate-100">Account</h2>
        <span className="dt-panel-acts mt-2" role="group" aria-label="Change this account">
          <button aria-pressed={mode === 'edit'} onClick={() => setMode(mode === 'edit' ? null : 'edit')}><Icon name="pencil" size={14} className="mr-1.5" />Name &amp; email</button>
          <button aria-pressed={mode === 'password'} onClick={() => setMode(mode === 'password' ? null : 'password')}><Icon name="key" size={14} className="mr-1.5" />New password</button>
          {u.status === 'active' && <button aria-pressed={mode === 'role'} onClick={() => setMode(mode === 'role' ? null : 'role')}><Icon name="swap" size={14} className="mr-1.5" />Change role</button>}
          {u.status === 'active' && <button aria-pressed={mode === 'disable'} onClick={() => setMode(mode === 'disable' ? null : 'disable')}><Icon name="pause" size={14} className="mr-1.5" />Disable</button>}
          {u.status === 'disabled' && <button disabled={busy} onClick={() => act({ action: 'enable' })}>▶ Switch on</button>}
          {u.status === 'pending' && <button disabled={busy} onClick={() => act({ action: 'approve' })}>✓ Approve</button>}
          <button aria-pressed={mode === 'delete'} onClick={() => setMode(mode === 'delete' ? null : 'delete')} className="text-red-400"><Icon name="trash" size={14} className="mr-1.5" />Delete account</button>
        </span>

        {mode === 'edit' && (
          <form className="person-panel grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={(e) => {
            e.preventDefault();
            const body: Record<string, string> = { action: 'edit' };
            if (form.name.trim() !== u.name) body.name = form.name;
            if (form.email.trim().toLowerCase() !== u.email.toLowerCase()) {
              if (!confirm(`Change the login email of ${u.name} to ${form.email.trim()}? They are told at both addresses and signed out.`)) return;
              body.email = form.email;
            }
            act(body);
          }}>
            <label className="text-xs text-slate-400">Name<input className="auth-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={255} /></label>
            <label className="text-xs text-slate-400">Email (their login)<input type="email" className="auth-input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
            <button disabled={busy} className="auth-button mt-0 w-auto px-4">Save</button>
          </form>
        )}
        {mode === 'password' && (
          <div className="person-panel flex flex-wrap items-center gap-2">
            <input type="text" aria-label="New password" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="New password (8+ characters)" minLength={8} className="auth-input mt-0 w-64 font-mono" />
            <button disabled={busy || pw.length < 8} onClick={() => { if (confirm(`Set this new password for ${u.name}? They are signed out and emailed that it changed. Give them the password yourself.`)) act({ action: 'set_password', password: pw }); }}
              className="auth-button mt-0 w-auto px-4">Set password</button>
          </div>
        )}
        {mode === 'role' && (
          <div className="person-panel flex flex-wrap items-center gap-2">
            <select aria-label="New role" value={role} onChange={(e) => setRole(e.target.value as typeof role)} className="auth-input mt-0 w-40">
              {(['student', 'teacher', 'admin'] as const).map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <button disabled={busy || role === u.role} onClick={() => act({ action: 'set_role', role })} className="auth-button mt-0 w-auto px-4">Save role</button>
          </div>
        )}
        {mode === 'disable' && (
          <div className="person-panel flex flex-wrap items-center gap-2">
            <input aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (they can see it)" maxLength={255} className="auth-input mt-0 w-72" />
            <button disabled={busy || reason.trim().length < 3} onClick={() => act({ action: 'disable', reason: reason.trim() })} className="btn btn-danger">Disable</button>
          </div>
        )}
        {mode === 'delete' && (
          <div className="person-panel flex flex-wrap items-center gap-2 text-sm">
            <span className="text-slate-300">Delete this account for good? An account with courses or exam results asks once more (or disable it instead).</span>
            <button disabled={busy} onClick={remove} className="btn btn-danger">Delete {u.email}</button>
          </div>
        )}
      </section>

      {/* all of their courses (not only the ones open to join) */}
      <div>
        <h2 className="mb-2 font-semibold text-slate-100">Courses <span className="text-sm font-normal text-slate-400">{courses ? `${courses.length}` : ''}</span></h2>
        <div className="dt-scroll">
          <table className="dt">
            <thead><tr><th>Code</th><th>Course</th><th>Running term</th><th className="dt-num">Students</th><th className="dt-num">Exams</th><th>Created</th><th></th></tr></thead>
            <tbody>
              {!courses && <tr><td colSpan={7} className="dt-empty">Loading…</td></tr>}
              {courses?.map((c) => (
                <tr key={c.id} style={tone(hueOf(c.code))}>
                  <td><span className="dt-code">{c.code}</span></td>
                  <td><Link href={`/teacher/courses/${c.id}`} className="dt-title dt-cut hover:underline" title={c.name}>{c.name}</Link></td>
                  <td>{c.active_batch ? <span className="badge badge-ok">● {c.active_batch}</span> : <span className="dt-small">none</span>}</td>
                  <td className="dt-num">{c.students}</td>
                  <td className="dt-num">{c.exam_count}</td>
                  <td>{day(c.created_at)}</td>
                  <td className="dt-actions"><Link href={`/teacher/courses/${c.id}`} className="dt-btn">Open →</Link></td>
                </tr>
              ))}
              {courses && courses.length === 0 && <tr><td colSpan={7} className="dt-empty">This teacher has no courses yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}
