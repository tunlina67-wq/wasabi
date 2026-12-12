'use client';
// components/AdminUsers.tsx   (platform admins)
// "User management": one kind of account per tab, each its own page: /admin/students, /admin/teachers, /admin/admins (fixedTab).
// Search, filter by status and by when they joined (From – to), download exactly that list, add a user,
// approve / reject requests, change roles, disable or delete accounts, edit details, set a password, read the audit log.
// Each person is one clean row; their actions open from ⋯. The page only asks; /api/admin/* decides.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import Icon from '@/components/Icon';
import { hueOf, tone } from '@/components/ListBits';
import DateRange, { ALL_TIME, rangeQuery, rangeText, type Range } from '@/components/DateRange';
import ScopeFilter, { NO_SCOPE, scopeQuery, useScopeText, type Scope } from '@/components/ScopeFilter';

type Role = 'student' | 'teacher' | 'admin';
type Status = 'pending' | 'active' | 'rejected' | 'disabled';
type User = {
  id: string; name: string; email: string; role: Role; status: Status; status_reason: string | null; created_at: string;
  email_verified?: number | boolean; student_no?: string | null;
  is_test?: number | boolean;
  verification?: string | null; courses?: number; joined_courses?: number; exams_taken?: number;
};

export type Tab = 'student' | 'teacher' | 'org' | 'admin';
type UserTab = Exclude<Tab, 'org'>;
// the status shown (and filtered by, in /api/admin/users): a teacher is only Active once approved to teach
const shownStatus = (u: User): Status =>
  u.role !== 'teacher' || u.status !== 'active' || u.verification === 'approved' ? u.status
    : u.verification === 'rejected' ? 'rejected' : 'pending';
const TITLE: Record<UserTab, { title: string; one: string; many: string; sub: string }> = {
  student: { title: 'Students', one: 'student', many: 'students', sub: 'Every student account: who joined when, and what they have done.' },
  teacher: { title: 'Teachers', one: 'teacher', many: 'teachers', sub: 'Every teacher account, with their approval and courses.' },
  admin: { title: 'Admins', one: 'admin', many: 'admins', sub: 'Accounts that run WASABI, and admin requests waiting for approval.' },
};

const USER_TABS: { tab: UserTab; href: string }[] = [
  { tab: 'student', href: '/admin/students' },
  { tab: 'teacher', href: '/admin/teachers' },
  { tab: 'admin', href: '/admin/admins' },
];

type Entry = {
  id: number; actor_name: string | null; actor_email: string | null; actor_role: string; action: string;
  target_type: string; target_id: string | null; details: any; created_at: string;
};
type Reply = { ok: boolean; status: number; data: any };

const ROLES: Role[] = ['student', 'teacher', 'admin'];
const STATUS_LABEL: Record<Status, string> = { pending: 'Waiting', active: 'Active', rejected: 'Rejected', disabled: 'Disabled' };
const STATUS_BADGE: Record<Status, string> = { pending: 'badge-warn', active: 'badge-ok', rejected: 'badge-bad', disabled: '' };
const ACTION_LABEL: Record<string, string> = {
  user_created: 'Added a user', role_changed: 'Changed a role', teacher_approved: 'Approved a teacher', teacher_rejected: 'Rejected a teacher',
  admin_approved: 'Approved an admin request', admin_rejected: 'Rejected an admin request',
  user_disabled: 'Disabled an account', user_enabled: 'Switched an account on', user_deleted: 'Deleted an account',
  user_details_changed: 'Changed a person’s details', password_set_by_admin: 'Set a new password',
  admin_action_denied: 'Refused (not done)', admin_bootstrap: 'First admin set up',
};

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
const joined = (s: string) => new Date(s).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
const parse = (v: any) => { try { return typeof v === 'string' ? JSON.parse(v) : v ?? {}; } catch { return {}; } };
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';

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

// the table's columns per kind of account (Person draws the cells in this order)
const COLS: Record<UserTab, [string, string?][]> = {
  student: [['Student'], ['Email'], ['Student ID'], ['Courses', 'dt-num'], ['Exams done', 'dt-num'], ['Joined'], ['']],
  teacher: [['Teacher'], ['Email'], ['Approval'], ['Courses', 'dt-num'], ['Joined'], ['']],
  admin: [['Admin'], ['Email'], ['Joined'], ['']],
};

type Mode = null | 'role' | 'disable' | 'reject' | 'delete' | 'edit' | 'password';

// ---- one person ----
function Person({ u, me, busy, onAct }: { u: User; me: string; busy: boolean; onAct: (id: string, body: object) => Promise<boolean> }) {
  const [menu, setMenu] = useState(false);
  const [mode, setMode] = useState<Mode>(null);
  const [form, setForm] = useState({ name: u.name, email: u.email, studentNo: u.student_no ?? '' });
  const [pw, setPw] = useState('');
  const [role, setRole] = useState<Role>(u.role);
  const [reason, setReason] = useState('');
  const isMe = u.id === me;
  const done = async (body: object) => { if (await onAct(u.id, body)) { setMode(null); setReason(''); } };
  const open = (m: Mode) => { setMode(mode === m ? null : m); if (m === 'edit') setForm({ name: u.name, email: u.email, studentNo: u.student_no ?? '' }); if (m === 'password') setPw(''); };
  const waiting = u.status === 'pending' || u.status === 'rejected';

  const cols = COLS[u.role === 'admin' ? 'admin' : u.role === 'teacher' ? 'teacher' : 'student'].length;
  return (
    <>
      <tr className={u.status === 'disabled' ? 'dt-off' : ''} style={tone(hueOf(u.name))}>
        <td>
          <span className="dt-name">
            <span className="person-avatar" aria-hidden>{initials(u.name)}</span>
            <span className="dt-line">
              {u.role === 'teacher' ? <Link href={`/admin/teachers/${u.id}`} className="dt-title hover:underline" title="Open the teacher: account and all courses">{u.name}</Link> : <span className="dt-title">{u.name}</span>}{isMe && <span className="dt-small">(you)</span>}
              <span className="dt-badges">
                <span className={`badge ${STATUS_BADGE[shownStatus(u)]}`}
                  title={u.status_reason ? `“${u.status_reason}”` : shownStatus(u) !== u.status ? 'Can log in, but not yet approved to teach' : undefined}>{STATUS_LABEL[shownStatus(u)]}</span>
                {u.role === 'admin' && u.status === 'pending' && <span className="badge badge-warn">admin request</span>}
                {!!Number(u.is_test) && <span className="badge badge-info">test</span>}
              </span>
            </span>
          </span>
        </td>
        <td>
          {u.email}
          {!Number(u.email_verified) && <span className="dt-small text-amber-300" title="Email not verified"> ⚠ not verified</span>}
          {u.role === 'teacher' && <> <Link href={`/t/${u.id}`} className="dt-small hover:underline">profile ↗</Link></>}
        </td>
        {u.role === 'student' && <td className="font-mono">{u.student_no || <span className="dt-small">—</span>}</td>}
        {u.role === 'teacher' && <td>{u.verification === 'approved' ? <span className="badge badge-ok">approved</span>
          : u.verification === 'pending' ? <span className="badge badge-warn">waiting</span> : <span className="badge">not approved</span>}</td>}
        {u.role === 'student' && <td className="dt-num">{u.joined_courses ?? 0}</td>}
        {u.role === 'student' && <td className="dt-num">{u.exams_taken ?? 0}</td>}
        {u.role === 'teacher' && <td className="dt-num">{u.courses ?? 0}</td>}
        <td title={when(u.created_at)}>{joined(u.created_at)}</td>
        <td className="dt-actions">
          {!isMe && waiting && (
            <button disabled={busy || (u.role === 'admin' && !Number(u.email_verified))}
              title={u.role === 'admin' && !Number(u.email_verified) ? 'Wait until they verify their email' : undefined}
              onClick={() => done({ action: 'approve' })} className="dt-btn dt-btn-go">Approve</button>
          )}
          {!isMe && u.status === 'disabled' && <button disabled={busy} onClick={() => done({ action: 'enable' })} className="dt-btn">Switch on</button>}
          {!isMe && <button type="button" onClick={() => { setMenu(!menu); if (menu) setMode(null); }} aria-expanded={menu} aria-label={`Actions for ${u.name}`} className="dt-btn">{menu ? '✕' : '⋯'}</button>}
        </td>
      </tr>
      {menu && (
        <tr className="dt-panel">
          <td colSpan={cols}>
            <span className="dt-panel-acts" role="menu">
              <button role="menuitem" aria-pressed={mode === 'edit'} onClick={() => open('edit')}><Icon name="pencil" size={14} className="mr-1.5" />Edit details</button>
              <button role="menuitem" aria-pressed={mode === 'password'} onClick={() => open('password')}><Icon name="key" size={14} className="mr-1.5" />New password</button>
              {u.status === 'active' && <button role="menuitem" aria-pressed={mode === 'role'} onClick={() => open('role')}><Icon name="swap" size={14} className="mr-1.5" />Change role</button>}
              {u.status === 'pending' && <button role="menuitem" aria-pressed={mode === 'reject'} onClick={() => open('reject')}><Icon name="stop" size={14} className="mr-1.5" />Reject</button>}
              {u.status === 'active' && <button role="menuitem" aria-pressed={mode === 'disable'} onClick={() => open('disable')}><Icon name="pause" size={14} className="mr-1.5" />Disable</button>}
              <button role="menuitem" aria-pressed={mode === 'delete'} onClick={() => open('delete')} className="text-red-400"><Icon name="trash" size={14} className="mr-1.5" />Delete</button>
            </span>

      {mode === 'edit' && (
        <form className="person-panel grid gap-2 sm:grid-cols-3"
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
          <label className="text-xs text-slate-400">Name<input className="auth-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={255} /></label>
          <label className="text-xs text-slate-400">Email (their login)<input type="email" className="auth-input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
          {u.role === 'student' && <label className="text-xs text-slate-400">Student ID<input className="auth-input font-mono" value={form.studentNo} onChange={(e) => setForm({ ...form, studentNo: e.target.value })} required maxLength={30} /></label>}
          <div className="flex gap-2 sm:col-span-3">
            <button disabled={busy} className="auth-button mt-0 w-auto px-4 py-1.5 text-sm">Save details</button>
            <button type="button" onClick={() => setMode(null)} className="btn">Cancel</button>
          </div>
        </form>
      )}
      {mode === 'password' && (
        <div className="person-panel flex flex-wrap items-center gap-2">
          <input type="text" aria-label="New password" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="New password (8+ characters)" minLength={8} className="auth-input mt-0 w-64 font-mono" />
          <button disabled={busy || pw.length < 8} onClick={() => { if (confirm(`Set this new password for ${u.name}? They are signed out and emailed that it changed. Give them the password yourself.`)) done({ action: 'set_password', password: pw }); }}
            className="auth-button mt-0 w-auto px-4 py-1.5 text-sm">Set password</button>
          <button type="button" onClick={() => setMode(null)} className="btn">Cancel</button>
        </div>
      )}
      {mode === 'role' && (
        <div className="person-panel flex flex-wrap items-center gap-2">
          <select aria-label={`New role for ${u.name}`} value={role} onChange={(e) => setRole(e.target.value as Role)} className="auth-input mt-0 w-40">
            {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          <button disabled={busy || role === u.role} onClick={() => done({ action: 'set_role', role })} className="auth-button mt-0 w-auto px-4 py-1.5 text-sm">Save role</button>
          <button type="button" onClick={() => setMode(null)} className="btn">Cancel</button>
        </div>
      )}
      {(mode === 'disable' || mode === 'reject') && (
        <div className="person-panel flex flex-wrap items-center gap-2">
          <input aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (they can see it)" maxLength={255} className="auth-input mt-0 w-72" />
          <button disabled={busy || reason.trim().length < 3} onClick={() => done({ action: mode, reason: reason.trim() })} className="btn btn-danger">
            {mode === 'reject' ? 'Reject' : 'Disable'}</button>
          <button type="button" onClick={() => setMode(null)} className="btn">Cancel</button>
        </div>
      )}
      {mode === 'delete' && (
        <div className="person-panel flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-300">Delete this account for good? An account with exam results asks once more (or disable it instead).</span>
          <button disabled={busy} onClick={async () => { if (await onAct(u.id, { action: 'delete' })) setMode(null); }} className="btn btn-danger">Delete {u.email}</button>
          <button type="button" onClick={() => setMode(null)} className="btn">Cancel</button>
        </div>
      )}
          </td>
        </tr>
      )}
    </>
  );
}

const STATUS_CHIPS: ['' | Status, string][] = [['', 'All'], ['active', 'Active'], ['pending', 'Waiting'], ['disabled', 'Disabled'], ['rejected', 'Rejected']];

export default function AdminUsers({ fixedTab = 'student' }: { fixedTab?: Tab }) {
  const tab: UserTab = fixedTab === 'org' ? 'student' : fixedTab;
  const [access, setAccess] = useState<'loading' | 'ok' | 'login' | 'denied'>('loading');
  const [data, setData] = useState<{ users: User[]; total: number; pending: number; page: number; pageSize: number; me: string } | null>(null);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [applied, setApplied] = useState({ q: '', status: '' as '' | Status });
  const [range, setRange] = useState<Range>(ALL_TIME);
  const [scope, setScope] = useState<Scope>(NO_SCOPE); // students: of a course / a section
  const scopeText = useScopeText(scope);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [audit, setAudit] = useState<{ entries: Entry[]; total: number } | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [add, setAdd] = useState({ name: '', email: '', password: '', role: tab as Role });

  // the list's filters as a query string (the Download report uses the same, without the page)
  const filterQuery = `role=${tab}${applied.q ? `&q=${encodeURIComponent(applied.q)}` : ''}${applied.status ? `&status=${applied.status}` : ''}${rangeQuery(range)}${tab === 'student' ? scopeQuery(scope) : ''}`;

  const load = useCallback(async () => {
    const r = await call(`/api/admin/users?${filterQuery}&page=${page}`);
    if (r.status === 401) { setAccess('login'); return; }
    if (r.status === 403) { setAccess('denied'); return; }
    if (!r.ok) { setNotice({ ok: false, text: r.data.error ?? 'Could not load the list' }); return; }
    setAccess('ok');
    setData(r.data);
  }, [filterQuery, page]);

  const loadAudit = useCallback(async () => {
    const r = await call('/api/admin/audit');
    if (r.ok) setAudit({ entries: r.data.entries, total: r.data.total });
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (auditOpen) loadAudit(); }, [auditOpen, loadAudit]);

  // one place for every change: ask the server, show what it said, reload the list
  async function act(id: string, body: any): Promise<boolean> {
    setBusy(true);
    setNotice(null);
    let r = body.action === 'delete' ? await call(`/api/admin/users/${id}`, 'DELETE') : await call(`/api/admin/users/${id}`, 'PATCH', body);
    if (body.action === 'delete' && r.status === 409 && r.data.needsForce && confirm(`${r.data.error}\n\nDelete anyway?`)) {
      r = await call(`/api/admin/users/${id}?force=1`, 'DELETE');
    }
    if (r.status === 401 || r.status === 403) { setBusy(false); setAccess(r.status === 401 ? 'login' : 'denied'); return false; }
    await load();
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
    if (r.ok) setAdd({ name: '', email: '', password: '', role: tab });
  }

  if (access === 'loading') return <main className="page opacity-70">Loading…</main>;
  if (access === 'login') return <main className="page">Please <a className="underline" href="/login">log in</a> as an admin.</main>;
  if (access === 'denied') return <main className="page"><h1 className="text-xl font-bold">Admins only</h1><p className="mt-2 opacity-80">Your account is not an active admin. If you were just made an admin, log out and log in again.</p></main>;

  const T = TITLE[tab];
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <main className="page space-y-5">
      <div>
        <h1 className="page-title">User management</h1>
        <p className="page-sub">{T.sub}</p>
      </div>

      {/* one tab per kind of account; each keeps its own address (/admin/students, /admin/teachers, /admin/admins) */}
      <nav className="flex gap-1 border-b" aria-label="Kind of account">
        {USER_TABS.map((t) => (
          <Link key={t.tab} href={t.href} aria-current={t.tab === tab ? 'page' : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-semibold ${t.tab === tab ? 'border-blue-500 text-white' : 'border-transparent text-slate-400 hover:text-white'}`}>
            {TITLE[t.tab].title}
          </Link>
        ))}
      </nav>

      {notice && <div role="alert" className={`rounded-lg border px-3 py-2 text-sm ${notice.ok ? 'border-green-600/50 text-green-300' : 'border-red-500/50 text-red-300'}`}>{notice.ok ? '✓ ' : ''}{notice.text}</div>}

      {tab === 'admin' && data && data.pending > 0 && applied.status !== 'pending' && (
        <p className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/50 bg-amber-500/5 px-3 py-2 text-sm text-amber-200">
          <span><b>{data.pending}</b> {data.pending === 1 ? 'request is' : 'requests are'} waiting for your approval.</span>
          <button onClick={() => { setPage(1); setApplied({ q: '', status: 'pending' }); }} className="btn px-3 py-1 text-xs">Show them</button>
        </p>
      )}

      {/* filters: search, status, when they joined */}
      <div className="filter-bar">
        <form onSubmit={(e) => { e.preventDefault(); setPage(1); setApplied({ ...applied, q: q.trim() }); }} className="search-field">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${T.many} by name, email${tab === 'student' ? ', student ID' : ''} or user ID`} aria-label="Search" />
          {applied.q && <button type="button" onClick={() => { setQ(''); setPage(1); setApplied({ ...applied, q: '' }); }} className="search-field-clear">clear</button>}
          <button className="search-field-go">Search</button>
        </form>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="date-range-label">Status</span>
          {STATUS_CHIPS.map(([k, t]) => (
            <button key={k || 'all'} type="button" aria-pressed={applied.status === k} onClick={() => { setPage(1); setApplied({ ...applied, status: k }); }} className="chip-filter">{t}</button>
          ))}
        </div>
        {tab === 'student' && <ScopeFilter levels={['course', 'section']} value={scope} onChange={(s) => { setPage(1); setScope(s); }} />}
        <DateRange value={range} onChange={(r) => { setPage(1); setRange(r); }} label="Joined" />
      </div>

      {data && (
        <p className="text-sm text-slate-400">
          <b className="text-slate-100">{data.total}</b> {data.total === 1 ? T.one : T.many}
          {applied.status ? <> · {STATUS_LABEL[applied.status].toLowerCase()}</> : null}
          {' '}joined <b className="text-slate-200">{rangeText(range)}</b>
          {tab === 'student' && scopeText && <> · in <b className="text-slate-200">{scopeText}</b></>}
          {applied.q && <> · matching “{applied.q}”</>}
        </p>
      )}

      {data && data.users.length === 0 ? (
        <div className="empty-state"><span className="empty-state-icon" aria-hidden><Icon name="search" /></span><p className="font-semibold text-slate-200">Nobody matches</p><p className="mt-1 text-sm text-slate-400">Try another date range or status.</p></div>
      ) : (
        <div className="dt-scroll">
          <table className="dt">
            <thead><tr>{COLS[tab].map(([h, c], i) => <th key={i} className={c}>{h}</th>)}</tr></thead>
            <tbody>
              {!data && <tr><td colSpan={COLS[tab].length} className="dt-empty">Loading…</td></tr>}
              {data?.users.map((u) => <Person key={u.id + u.status + u.role} u={u} me={data.me} busy={busy} onAct={act} />)}
            </tbody>
          </table>
        </div>
      )}

      {data && pages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-slate-400">page {data.page} of {pages}</span>
          <span className="flex gap-2">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="btn">Previous</button>
            <button disabled={page >= pages} onClick={() => setPage(page + 1)} className="btn">Next</button>
          </span>
        </div>
      )}

      <details className="ev-fold ev-fold-card">
        <summary><Icon name="plus" size={14} className="mr-1.5" />Add {T.one === 'admin' ? 'an' : 'a'} {T.one}</summary>
        <form onSubmit={addUser} className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto_auto] sm:items-end">
          <label className="text-xs text-slate-400">Name<input required value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} className="auth-input" /></label>
          <label className="text-xs text-slate-400">Email<input required type="email" value={add.email} onChange={(e) => setAdd({ ...add, email: e.target.value })} className="auth-input" /></label>
          <label className="text-xs text-slate-400">Password (8+)<input required type="password" minLength={8} autoComplete="new-password" value={add.password} onChange={(e) => setAdd({ ...add, password: e.target.value })} className="auth-input" /></label>
          <label className="text-xs text-slate-400">Role<select value={add.role} onChange={(e) => setAdd({ ...add, role: e.target.value as Role })} className="auth-input">{ROLES.map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
          <button disabled={busy} className="auth-button mt-0 w-auto px-5">Add</button>
        </form>
        <p className="mt-2 text-xs text-slate-500">Accounts you add are active at once, but verify their email with a code on first login. Give the person their password yourself; it is stored only as a hash.</p>
      </details>

      <details className="ev-fold ev-fold-card" onToggle={(e) => setAuditOpen((e.target as HTMLDetailsElement).open)}>
        <summary><Icon name="list" size={14} className="mr-1.5" />Audit log <span className="text-xs font-normal text-slate-400">latest 30</span></summary>
        <div className="mt-3 overflow-x-auto">
          {!audit ? <p className="text-sm text-slate-400">Loading…</p> : audit.entries.length === 0 ? <p className="text-sm text-slate-400">Nothing logged yet.</p> : (
            <ul className="divide-y text-sm">
              {audit.entries.map((e) => (
                <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
                  <span className="w-40 shrink-0 text-xs text-slate-500">{when(e.created_at)}</span>
                  <b className="text-slate-200">{ACTION_LABEL[e.action] ?? e.action}</b>
                  <span className="text-xs text-slate-400">by {e.actor_name ?? (e.actor_role === 'system' ? 'the system' : 'unknown')}</span>
                  <span className="basis-full text-xs text-slate-400 sm:basis-auto">{detailText(e)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <p className="mt-2 text-xs text-slate-500">Entries can only be added by the site; nothing here can edit or delete them.</p>
      </details>
    </main>
  );
}
