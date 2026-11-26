'use client';
// components/AdminUsers.tsx   (platform admins)
// One kind of account per page: /admin/students, /admin/teachers, /admin/organizations, /admin/admins (fixedTab).
// Search, add a user, approve or reject requests, change roles, disable or delete accounts, read the audit log.
// The page only asks; /api/admin/* decides and refuses anyone who is not an admin.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import ReportButton, { dateCell, type Col } from '@/components/ReportButton';

type Role = 'student' | 'teacher' | 'admin';
type Status = 'pending' | 'active' | 'rejected' | 'disabled';
type User = {
  id: string; name: string; email: string; role: Role; status: Status; status_reason: string | null; created_at: string;
  email_verified?: number | boolean; student_no?: string | null;
  is_test?: number | boolean;
  verification?: string | null; schools?: string | null; courses?: number; joined_courses?: number; exams_taken?: number;
};

export type Tab = 'student' | 'teacher' | 'org' | 'admin';
const yes = (v: unknown) => (Number(v) ? 'yes' : 'no');
// the report's columns: who they are, and what they have on WASABI
const REPORT: Record<'student' | 'teacher' | 'admin', Col<User>[]> = {
  student: [['Name', (u) => u.name], ['Email', (u) => u.email], ['Student ID', (u) => u.student_no], ['Status', (u) => u.status],
    ['Courses joined', (u) => u.joined_courses], ['Exams handed in', (u) => u.exams_taken], ['Email verified', (u) => yes(u.email_verified)],
    ['Joined', (u) => dateCell(u.created_at)], ['Test account', (u) => yes(u.is_test)], ['User ID', (u) => u.id]],
  teacher: [['Name', (u) => u.name], ['Email', (u) => u.email], ['Status', (u) => u.status], ['Teacher approval', (u) => u.verification ?? 'not sent'],
    ['Courses', (u) => u.courses], ['Email verified', (u) => yes(u.email_verified)], ['Joined', (u) => dateCell(u.created_at)],
    ['Test account', (u) => yes(u.is_test)], ['User ID', (u) => u.id]],
  admin: [['Name', (u) => u.name], ['Email', (u) => u.email], ['Status', (u) => u.status], ['Joined', (u) => dateCell(u.created_at)], ['User ID', (u) => u.id]],
};
const TABS: { id: Tab; label: string }[] = [
  { id: 'student', label: 'Students' }, { id: 'teacher', label: 'Teachers' }, { id: 'admin', label: 'Admins' },
];
type OrgRow = {
  id: string; name: string; email_domain: string | null; status: string; created_at: string; founder_name: string | null; founder_email: string | null;
  members: number; active_plan: string | null; plan_ends: string | null;
};

const TITLE: Record<Tab, { title: string; sub: string }> = {
  student: { title: 'Students', sub: 'Every student account. Open the Teachers page for teachers.' },
  teacher: { title: 'Teachers', sub: 'Teachers, with their verification.' },
  org: { title: 'Organizations', sub: 'Schools on WASABI: status, plan and members. Open one to manage it.' },
  admin: { title: 'Platform admins', sub: 'Accounts that run WASABI, and admin requests waiting for approval.' },
};

function Organizations() {
  const [orgs, setOrgs] = useState<OrgRow[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    fetch('/api/admin/approvals', { cache: 'no-store' }).then((r) => r.json()).then((d) => setOrgs(d.organizations ?? [])).catch(() => setOrgs([]));
  }, []);
  const shown = (orgs ?? []).filter((o) => `${o.name} ${o.email_domain ?? ''} ${o.founder_email ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search schools" className="auth-input max-w-72" aria-label="Search schools" />
        <span className="flex gap-2">
          <Link href="/admin/approvals" className="btn">School enquiries</Link>
          <Link href="/admin/approvals?create=1" className="auth-button w-auto px-4">+ Create organization</Link>
        </span>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>School</th><th>Status</th><th>Plan</th><th>Members</th><th></th></tr></thead>
          <tbody>
            {orgs === null && <tr><td colSpan={5} className="text-center text-slate-400">Loading…</td></tr>}
            {shown.map((o) => (
              <tr key={o.id}>
                <td><div className="font-semibold text-slate-100">{o.name}</div><div className="text-xs text-slate-400">{o.email_domain ?? 'no email domain'}{o.founder_email ? ` · ${o.founder_email}` : ''}</div></td>
                <td><span className={`badge ${o.status === 'active' ? 'badge-ok' : o.status === 'pending' ? 'badge-warn' : 'badge-bad'}`}>{o.status}</span></td>
                <td className="text-sm">{o.active_plan ? <>{o.active_plan}<div className="text-xs text-slate-400">{o.plan_ends ? `until ${new Date(o.plan_ends).toLocaleDateString()}` : 'no end'}</div></> : <span className="text-slate-500">none</span>}</td>
                <td className="tabular-nums">{o.members}</td>
                <td className="text-right"><Link href={`/teacher/school/${o.id}`} className="btn">Open →</Link></td>
              </tr>
            ))}
            {orgs !== null && shown.length === 0 && <tr><td colSpan={5} className="text-center text-slate-400">No schools.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
type Entry = {
  id: number; actor_name: string | null; actor_email: string | null; actor_role: string; action: string;
  target_type: string; target_id: string | null; details: any; created_at: string;
};
type Reply = { ok: boolean; status: number; data: any };

const ROLES: Role[] = ['student', 'teacher', 'admin'];
const STATUS_LABEL: Record<Status, string> = { pending: 'Waiting for approval', active: 'Active', rejected: 'Rejected', disabled: 'Disabled' };
const STATUS_STYLE: Record<Status, string> = {
  pending: 'text-amber-500', active: 'text-green-500', rejected: 'text-red-500', disabled: 'opacity-60',
};
const ACTION_LABEL: Record<string, string> = {
  user_created: 'Added a user', role_changed: 'Changed a role', teacher_approved: 'Approved a teacher', teacher_rejected: 'Rejected a teacher',
  admin_approved: 'Approved an admin request', admin_rejected: 'Rejected an admin request',
  user_disabled: 'Disabled an account', user_enabled: 'Switched an account on', user_deleted: 'Deleted an account',
  user_details_changed: 'Changed a person’s details', password_set_by_admin: 'Set a new password',
  admin_action_denied: 'Refused (not done)', admin_bootstrap: 'First admin set up',
};
const field = 'rounded border bg-[var(--background,white)] px-2 py-1 text-sm';

async function call(url: string, method = 'GET', body?: unknown): Promise<Reply> {
  try {
    const res = await fetch(url, {
      method, credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
  } catch {
    return { ok: false, status: 0, data: { error: 'Could not reach the server' } };
  }
}

const when = (s: string) => { const d = new Date(s); return Number.isNaN(d.getTime()) ? s : d.toLocaleString(); };
const parse = (v: any) => { try { return typeof v === 'string' ? JSON.parse(v) : v ?? {}; } catch { return {}; } };

function detailText(e: Entry): string {
  const d = parse(e.details);
  const bits: string[] = [];
  if (d.email) bits.push(d.email);
  if (d.from && d.to) bits.push(`${d.from} → ${d.to}`);
  else if (d.role) bits.push(d.role);
  if (d.reason) bits.push(`“${d.reason}”`);
  if (d.why) bits.push(`why: ${String(d.why).replace(/_/g, ' ')}`);
  return bits.join(' · ') || (e.target_id ?? '');
}

// ---- one row of the table ----
function Row({ u, me, busy, onAct }: { u: User; me: string; busy: boolean; onAct: (id: string, body: object) => Promise<boolean> }) {
  const [mode, setMode] = useState<null | 'role' | 'disable' | 'reject' | 'delete' | 'edit' | 'password'>(null);
  const [form, setForm] = useState({ name: u.name, email: u.email, studentNo: u.student_no ?? '' });
  const [pw, setPw] = useState('');
  const [role, setRole] = useState<Role>(u.role);
  const [reason, setReason] = useState('');
  const isMe = u.id === me;
  const done = async (body: object) => { if (await onAct(u.id, body)) { setMode(null); setReason(''); } };

  return (
    <tr className="border-t align-top">
      <td className="p-2">
        <div className="font-semibold">{u.name}{isMe && <span className="ml-1 text-xs opacity-60">(you)</span>}</div>
        <div className="text-xs opacity-70">{u.email}</div>
        {u.role === 'student' && <div className="text-xs opacity-70">Student ID: <span className="font-mono">{u.student_no || '—'}</span></div>}
        {!!Number(u.is_test) && <span className="badge badge-info mt-1">admin test account</span>}
        {u.role === 'teacher' && (
          <div className="mt-1 flex flex-wrap gap-1">
            {u.verification === 'approved' ? <span className="badge badge-ok">individual · verified</span>
              : u.verification === 'pending' ? <span className="badge badge-warn">verification waiting</span>
              : <span className="badge">not verified</span>}
            <span className="badge">{u.courses ?? 0} course(s)</span>
            <Link href={`/t/${u.id}`} className="badge hover:text-white">profile ↗</Link>
          </div>
        )}

        {!Number(u.email_verified) && <div className="text-xs text-amber-500">email not verified yet</div>}
      </td>
      <td className="p-2 text-sm capitalize">
        {u.role}
        {u.role === 'admin' && u.status === 'pending' && <div className="text-xs normal-case text-amber-500">admin request</div>}
      </td>
      <td className="p-2 text-sm">
        <span className={STATUS_STYLE[u.status]}>{STATUS_LABEL[u.status]}</span>
        {u.status_reason && <div className="text-xs opacity-60">“{u.status_reason}”</div>}
      </td>
      <td className="p-2 text-xs opacity-70">{when(u.created_at)}</td>
      <td className="p-2">
        {isMe ? <span className="text-xs opacity-60">your own account</span> : (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              {(u.status === 'pending' || u.status === 'rejected') && (
                <button disabled={busy || (u.role === 'admin' && !Number(u.email_verified))}
                  title={u.role === 'admin' && !Number(u.email_verified) ? 'Wait until they verify their email' : undefined}
                  onClick={() => done({ action: 'approve' })} className="auth-button px-3 py-1 text-sm">Approve</button>
              )}
              {u.status === 'pending' && <button disabled={busy} onClick={() => setMode(mode === 'reject' ? null : 'reject')} className="rounded border px-3 py-1 text-sm">Reject…</button>}
              {u.status === 'active' && <button disabled={busy} onClick={() => setMode(mode === 'role' ? null : 'role')} className="rounded border px-3 py-1 text-sm">Change role…</button>}
              {u.status === 'active' && <button disabled={busy} onClick={() => setMode(mode === 'disable' ? null : 'disable')} className="rounded border px-3 py-1 text-sm">Disable…</button>}
              {u.status === 'disabled' && <button disabled={busy} onClick={() => done({ action: 'enable' })} className="auth-button px-3 py-1 text-sm">Switch on</button>}
              <button disabled={busy} onClick={() => { setForm({ name: u.name, email: u.email, studentNo: u.student_no ?? '' }); setMode(mode === 'edit' ? null : 'edit'); }} className="rounded border px-3 py-1 text-sm">Edit details…</button>
              <button disabled={busy} onClick={() => { setPw(''); setMode(mode === 'password' ? null : 'password'); }} className="rounded border px-3 py-1 text-sm">New password…</button>
              <button disabled={busy} onClick={() => setMode(mode === 'delete' ? null : 'delete')} className="rounded border px-3 py-1 text-sm text-red-500">Delete…</button>
            </div>
            {mode === 'edit' && (
              <form className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2" style={{ background: 'var(--surface-2)' }}
                onSubmit={(e) => {
                  e.preventDefault();
                  const body: Record<string, string> = { action: 'edit' };
                  if (form.name.trim() !== u.name) body.name = form.name;
                  if (form.email.trim().toLowerCase() !== u.email.toLowerCase()) {
                    if (!confirm(`Change the login email of ${u.name} to ${form.email.trim()}? They are told at both addresses and signed out.`)) return;
                    body.email = form.email;
                  }
                  if (u.role === 'student' && form.studentNo.trim() !== (u.student_no ?? '')) body.studentNo = form.studentNo;
                  done(body);
                }}>
                <label className="text-xs">Name<input className={`${field} mt-0.5 w-full`} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={255} /></label>
                <label className="text-xs">Email (their login)<input type="email" className={`${field} mt-0.5 w-full`} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
                {u.role === 'student' && <label className="text-xs">Student ID<input className={`${field} mt-0.5 w-full font-mono`} value={form.studentNo} onChange={(e) => setForm({ ...form, studentNo: e.target.value })} required maxLength={30} /></label>}
                <div className="flex items-end gap-2 sm:col-span-2">
                  <button disabled={busy} className="auth-button mt-0 w-auto px-4 py-1 text-sm">Save details</button>
                  <button type="button" onClick={() => setMode(null)} className="rounded border px-3 py-1 text-sm">Cancel</button>
                </div>
              </form>
            )}
            {mode === 'password' && (
              <div className="flex flex-wrap items-center gap-2">
                <input type="text" aria-label="New password" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="New password (8+ characters)" minLength={8} className={`${field} w-56 font-mono`} />
                <button disabled={busy || pw.length < 8} onClick={() => { if (confirm(`Set this new password for ${u.name}? They are signed out and emailed that it changed. Give them the password yourself.`)) done({ action: 'set_password', password: pw }); }}
                  className="auth-button px-3 py-1 text-sm">Set password</button>
              </div>
            )}
            {mode === 'role' && (
              <div className="flex flex-wrap items-center gap-2">
                <select aria-label={`New role for ${u.name}`} value={role} onChange={(e) => setRole(e.target.value as Role)} className={field}>
                  {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
                <button disabled={busy || role === u.role} onClick={() => done({ action: 'set_role', role })} className="auth-button px-3 py-1 text-sm">Save role</button>
              </div>
            )}
            {(mode === 'disable' || mode === 'reject') && (
              <div className="flex flex-wrap items-center gap-2">
                <input aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (3+ characters)" maxLength={255} className={`${field} w-56`} />
                <button disabled={busy || reason.trim().length < 3} onClick={() => done({ action: mode, reason: reason.trim() })} className="auth-button px-3 py-1 text-sm">
                  {mode === 'reject' ? 'Confirm reject' : 'Confirm disable'}
                </button>
              </div>
            )}
            {mode === 'delete' && (
              <div className="space-y-1 text-sm">
                <div className="opacity-80">Deletes the account for good. Only works if it has no exam data (otherwise disable it).</div>
                <button disabled={busy} onClick={async () => { if (await onAct(u.id, { action: 'delete' })) setMode(null); }} className="rounded border border-red-500 px-3 py-1 text-red-500">Yes, delete {u.email}</button>
              </div>
            )}
          </div>
        )}
      </td>
    </tr>
  );
}

export default function AdminUsers({ fixedTab = 'student' }: { fixedTab?: Tab }) {
  const [access, setAccess] = useState<'loading' | 'ok' | 'login' | 'denied'>('loading');
  const [data, setData] = useState<{ users: User[]; total: number; pending: number; page: number; pageSize: number; me: string } | null>(null);
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [applied, setApplied] = useState({ q: '', role: fixedTab === 'org' ? '' : fixedTab, status: '' });
  const [tab, setTab] = useState<Tab>(fixedTab);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [audit, setAudit] = useState<{ entries: Entry[]; total: number } | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [add, setAdd] = useState({ name: '', email: '', password: '', role: 'student' as Role });

  const load = useCallback(async () => {
    const sp = new URLSearchParams({ page: String(page) });
    if (applied.q) sp.set('q', applied.q);
    if (applied.role) sp.set('role', applied.role);
    if (applied.status) sp.set('status', applied.status);
    const r = await call(`/api/admin/users?${sp}`);
    if (r.status === 401) { setAccess('login'); return; }
    if (r.status === 403) { setAccess('denied'); return; }
    if (!r.ok) { setNotice({ ok: false, text: r.data.error ?? 'Could not load the users' }); return; }
    setAccess('ok');
    setData(r.data);
  }, [applied, page]);

  const loadAudit = useCallback(async () => {
    const r = await call('/api/admin/audit');
    if (r.ok) setAudit({ entries: r.data.entries, total: r.data.total });
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (auditOpen) loadAudit(); }, [auditOpen, loadAudit]);

  // one place for every change: ask the server, show what it said, reload the lists
  async function act(id: string, body: any): Promise<boolean> {
    setBusy(true);
    setNotice(null);
    let r = body.action === 'delete' ? await call(`/api/admin/users/${id}`, 'DELETE') : await call(`/api/admin/users/${id}`, 'PATCH', body);
    if (body.action === 'delete' && r.status === 409 && r.data.needsForce && confirm(`${r.data.error}\n\nDelete anyway?`)) {
      r = await call(`/api/admin/users/${id}?force=1`, 'DELETE');
    }
    if (r.status === 401 || r.status === 403) { setBusy(false); setAccess(r.status === 401 ? 'login' : 'denied'); return false; }
    await load();                       // show the new state first, then the message
    if (auditOpen) await loadAudit();
    setBusy(false);
    setNotice(r.ok ? { ok: true, text: 'Done and logged.' } : { ok: false, text: r.data.error ?? 'Not done' });
    return r.ok;
  }

  async function addUser(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const r = await call('/api/admin/users', 'POST', add);
    if (r.ok) { await load(); if (auditOpen) await loadAudit(); }
    setBusy(false);
    setNotice(r.ok ? { ok: true, text: `Added ${add.email.trim().toLowerCase()} and logged it.` } : { ok: false, text: r.data.error ?? 'Not added' });
    if (r.ok) setAdd({ name: '', email: '', password: '', role: 'student' });
  }

  const search = (e: FormEvent) => { e.preventDefault(); setPage(1); setApplied({ q: q.trim(), role: tab === 'org' ? '' : tab, status }); };
  const showPending = () => { setQ(''); setStatus('pending'); setPage(1); setTab('admin'); setRole('admin'); setApplied({ q: '', role: '', status: 'pending' }); };

  if (access === 'loading') return <main className="page  opacity-70">Loading…</main>;
  if (access === 'login') return <main className="page">Please <a className="underline" href="/login">log in</a> as an admin.</main>;
  if (access === 'denied') return <main className="page"><h1 className="text-xl font-bold">Admins only</h1><p className="mt-2 opacity-80">Your account is not an active admin. If you were just made an admin, log out and log in again.</p></main>;

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <main className="page space-y-4 ">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="page-title">{TITLE[tab].title}</h1>
          <p className="page-sub">{TITLE[tab].sub}</p>
        </div>
      </div>

      {notice && <div role="alert" className={`rounded-lg border p-3 text-sm ${notice.ok ? 'text-green-500' : 'text-red-500'}`}>{notice.text}</div>}

      {data && data.pending > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500 p-3 text-sm">
          <span><b>{data.pending}</b> {data.pending === 1 ? 'request is' : 'requests are'} (admin or teacher) waiting for your approval.</span>
          <button onClick={showPending} className="rounded border px-3 py-1">Show them</button>
        </div>
      )}

      {tab === 'org' ? <Organizations /> : <>
      <form onSubmit={search} className="flex flex-wrap items-end gap-2 rounded-lg border p-3">
        <label className="text-sm">Search<br /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="name, email or user id" className={`${field} w-64`} /></label>
        <label className="text-sm">Status<br />
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={field}><option value="">all</option>{(Object.keys(STATUS_LABEL) as Status[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
        </label>
        <button className="auth-button w-auto px-5">Search</button>
        {(
          <span className="ml-auto">
            <ReportButton<User> name={`wasabi-${tab}s`} cols={REPORT[tab]} pick={(d) => d.users}
              url={`/api/admin/users?${new URLSearchParams({ ...(applied.q ? { q: applied.q } : {}), ...(applied.role ? { role: applied.role } : {}), ...(applied.status ? { status: applied.status } : {}) })}`} />
          </span>
        )}
      </form>

      <div className="table-wrap">
        <table>
          <thead><tr><th className="p-2">{TABS.find((t) => t.id === tab)?.label.replace(/s$/, '')}</th><th className="p-2">Role</th><th className="p-2">Status</th><th className="p-2">Joined</th><th className="p-2">Actions</th></tr></thead>
          <tbody>
            {data?.users.map((u) => <Row key={u.id + u.status + u.role} u={u} me={data.me} busy={busy} onAct={act} />)}
            {data && data.users.length === 0 && <tr><td colSpan={5} className="p-4 text-center opacity-70">No users match.</td></tr>}
          </tbody>
        </table>
      </div>
      {data && (
        <div className="flex items-center justify-between text-sm">
          <span className="opacity-70">{data.total} {(TABS.find((t) => t.id === tab)?.label ?? 'user').toLowerCase()} · page {data.page} of {pages}</span>
          <span className="flex gap-2">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded border px-3 py-1">Previous</button>
            <button disabled={page >= pages} onClick={() => setPage(page + 1)} className="rounded border px-3 py-1">Next</button>
          </span>
        </div>
      )}
      </>}

      <details className="rounded-lg border p-3">
        <summary className="cursor-pointer font-semibold">Add a user</summary>
        <form onSubmit={addUser} className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-sm">Name<br /><input required value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} className={`${field} w-48`} /></label>
          <label className="text-sm">Email<br /><input required type="email" value={add.email} onChange={(e) => setAdd({ ...add, email: e.target.value })} className={`${field} w-56`} /></label>
          <label className="text-sm">Password (8+)<br /><input required type="password" minLength={8} autoComplete="new-password" value={add.password} onChange={(e) => setAdd({ ...add, password: e.target.value })} className={`${field} w-44`} /></label>
          <label className="text-sm">Role<br /><select value={add.role} onChange={(e) => setAdd({ ...add, role: e.target.value as Role })} className={field}>{ROLES.map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
          <button disabled={busy} className="auth-button px-4 py-1">Add</button>
        </form>
        <p className="mt-2 text-xs opacity-70">Accounts you add are active at once, but must verify their email with a code on first login. Give the person their password yourself; it is stored only as a hash.</p>
      </details>

      <details className="rounded-lg border p-3" onToggle={(e) => setAuditOpen((e.target as HTMLDetailsElement).open)}>
        <summary className="cursor-pointer font-semibold">Audit log (latest 30)</summary>
        <div className="mt-3 overflow-x-auto">
          {!audit ? <p className="text-sm opacity-70">Loading…</p> : audit.entries.length === 0 ? <p className="text-sm opacity-70">Nothing logged yet.</p> : (
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase opacity-60"><tr><th className="p-1">When</th><th className="p-1">Who</th><th className="p-1">What</th><th className="p-1">Details</th></tr></thead>
              <tbody>
                {audit.entries.map((e) => (
                  <tr key={e.id} className="border-t align-top">
                    <td className="p-1 text-xs opacity-70">{when(e.created_at)}</td>
                    <td className="p-1">{e.actor_name ?? (e.actor_role === 'system' ? 'system' : 'unknown')}</td>
                    <td className="p-1">{ACTION_LABEL[e.action] ?? e.action}</td>
                    <td className="p-1 text-xs opacity-80">{detailText(e)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <p className="mt-2 text-xs opacity-70">Entries can only be added by the site; nothing here can edit or delete them.</p>
      </details>
    </main>
  );
}
