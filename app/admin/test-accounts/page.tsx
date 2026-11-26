'use client';
// app/admin/test-accounts/page.tsx   — NEW file   (ONLY the master-key admin account)
// Make test accounts (student / teacher / school admin) without real email addresses, put them in any organization
// (or none, to test joining one), and sign in as them. Signed in, the app looks exactly as that user sees it.
import { useCallback, useEffect, useState, type FormEvent } from 'react';

type Account = {
  id: string; name: string; email: string; role: 'student' | 'teacher'; status: string; created_at: string; courses: number; enrolled: number;
  schools: { id: string; name: string; roles: string[]; studentNo: string | null }[];
};
type Org = { id: string; name: string; internal: boolean };
type Kind = 'student' | 'teacher' | 'school_admin';
const EMPTY = { kind: 'student' as Kind, name: '', orgId: '', alsoTeaches: false, schoolTeacher: true, studentNo: '', pro: true };
const KIND_HINT: Record<Kind, string> = {
  student: 'A student account: join courses with an invite link, a course code or a Teacher ID.',
  teacher: 'A teacher account with its own courses and exams.',
  school_admin: 'Runs the chosen school: members, lists, join requests, courses. Pick the organization.',
};

export default function TestAccountsPage() {
  const [data, setData] = useState<{ accounts: Account[]; orgs: Org[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch('/api/admin/test-accounts', { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setError(d.error ?? 'Could not load'); return; }
    setData(d);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (f.kind === 'school_admin' && !f.orgId) { setNotice({ ok: false, text: 'Pick the organization this school admin runs' }); return; }
    setBusy(true); setNotice(null);
    const r = await fetch('/api/admin/test-accounts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role: f.kind === 'student' ? 'student' : 'teacher', name: f.name, orgId: f.orgId || undefined, studentNo: f.studentNo, pro: f.pro,
        schoolAdmin: f.kind === 'school_admin',
        schoolTeacher: f.kind === 'school_admin' ? f.alsoTeaches : f.schoolTeacher,
      }),
    });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    setNotice(r.ok ? { ok: true, text: `Created ${f.name} (${d.email}).` } : { ok: false, text: d.error ?? 'Not created' });
    if (r.ok) { setF({ ...EMPTY, kind: f.kind, orgId: f.orgId }); load(); }
  }

  async function signInAs(a: Account) {
    // remember this page, so "Log out" in the test account returns here
    try { sessionStorage.setItem('wasabi.viewAsReturn', '/admin/test-accounts'); } catch {}
    const r = await fetch('/api/admin/view-as', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: a.id }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok) window.location.assign(d.go); else setNotice({ ok: false, text: d.error ?? 'Could not sign in' });
  }

  async function remove(a: Account) {
    if (!confirm(`Delete the test account ${a.name}? Its answers and results go with it.`)) return;
    const r = await fetch('/api/admin/test-accounts', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: a.id }) });
    const d = await r.json().catch(() => ({}));
    setNotice(r.ok ? { ok: true, text: `Deleted ${a.name}.` } : { ok: false, text: d.error ?? 'Not deleted' });
    if (r.ok) load();
  }

  if (error) return <main className="page"><p className="text-red-400">{error}</p></main>;
  if (!data) return <main className="page text-slate-400">Loading…</main>;

  const groups: { title: string; list: Account[] }[] = [
    { title: 'Teachers', list: data.accounts.filter((a) => a.role === 'teacher') },
    { title: 'Students', list: data.accounts.filter((a) => a.role === 'student') },
  ];

  return (
    <main className="page space-y-6">
      <div>
        <h1 className="page-title">🔑 Test accounts</h1>
        <p className="page-sub">
          Your master key: accounts of any kind without real email addresses. “Sign in as” shows the app exactly as that person sees it;
          the small 🔑 in the bottom-left corner (or Log out) brings you back here. Only you have this page.
        </p>
      </div>
      {notice && <div role="alert" className={`rounded-lg border p-3 text-sm ${notice.ok ? 'border-green-600/50 text-green-400' : 'border-red-600/50 text-red-400'}`}>{notice.text}</div>}

      <form onSubmit={create} className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <h2 className="text-lg font-semibold sm:col-span-2 lg:col-span-4">New test account</h2>
        <label><span className="text-sm">Kind</span>
          <select className="auth-input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Kind })}>
            <option value="student">Student</option><option value="teacher">Teacher</option>
          </select>
        </label>
        <label className="lg:col-span-2"><span className="text-sm">Name</span>
          <input className="auth-input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })}
            placeholder={f.kind === 'student' ? 'Aye Aye' : f.kind === 'teacher' ? 'Ko Ko' : 'Daw Mya'} required maxLength={100} />
        </label>
        <p className="text-xs text-slate-400 sm:col-span-2 lg:col-span-4">{KIND_HINT[f.kind]}</p>
        {f.kind !== 'student' && (
          <label className="flex items-center gap-1.5 text-sm sm:col-span-2"><input type="checkbox" checked={f.pro} onChange={(e) => setF({ ...f, pro: e.target.checked })} /> Verified with a Pro plan for own courses (otherwise verified, Free plan)</label>
        )}
        <div className="flex items-end sm:col-span-2 lg:col-span-4">
          <button disabled={busy} className="auth-button w-auto px-6">{busy ? 'Creating…' : 'Create test account'}</button>
        </div>
      </form>

      {groups.map((g) => (
        <section key={g.title}>
          <h2 className="mb-2 text-lg font-semibold">{g.title} ({g.list.length})</h2>
          {g.list.length === 0 ? <p className="text-sm text-slate-400">None yet.</p> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Account</th><th>Use</th><th></th></tr></thead>
                <tbody>
                  {g.list.map((a) => (
                    <tr key={a.id}>
                      <td><div className="font-semibold text-slate-100">{a.name}</div><div className="font-mono text-xs text-slate-500">{a.email}</div></td>
                      <td className="text-xs text-slate-400">{a.role === 'teacher' ? `${a.courses} course(s)` : `${a.enrolled} course(s)`}</td>
                      <td className="whitespace-nowrap text-right">
                        <button onClick={() => signInAs(a)} className="auth-button w-auto px-3 py-1 text-sm">Sign in as →</button>
                        <button onClick={() => remove(a)} className="btn btn-danger ml-2 px-2 py-1 text-xs">Delete</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
    </main>
  );
}
