'use client';
// app/admin/courses/page.tsx   (platform admins)
// Every course on the platform as one compact list. Opening a course shows its batches, sections and the exams in each,
// with full access (the normal course page). Deleting a course students already took needs a second confirmation.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';

type Course = {
  id: string; code: string; name: string; semester: string; created_at: string; teacher_id: string; teacher_name: string; teacher_email: string;
  school_name: string | null; students: number; attempts: number; exam_count: number; batches: number; active_batch: string | null;
};

export default function AdminCoursesPage() {
  const [q, setQ] = useState('');
  const [applied, setApplied] = useState('');
  const [page, setPage] = useState(1);
  const [kind, setKind] = useState<'all' | 'individual' | 'school'>('all');
  const [data, setData] = useState<{ total: number; pageSize: number; courses: Course[] } | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch(`/api/admin/courses?q=${encodeURIComponent(applied)}&page=${page}`, { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setNotice({ ok: false, text: d.error ?? 'Could not load' }); return; }
    setData(d);
  }, [applied, page]);
  useEffect(() => { load(); }, [load]);

  async function remove(c: Course) {
    if (!confirm(`Delete course ${c.code} – ${c.name}?`)) return;
    setBusy(true); setNotice(null);
    let r = await fetch(`/api/teacher/courses/${c.id}`, { method: 'DELETE' });
    let d = await r.json().catch(() => ({}));
    if (r.status === 409 && /Confirm to delete anyway/.test(d.error ?? '') && confirm(`${d.error}\n\nDelete anyway?`)) {
      r = await fetch(`/api/teacher/courses/${c.id}?force=1`, { method: 'DELETE' });
      d = await r.json().catch(() => ({}));
    }
    setBusy(false);
    setNotice(r.ok ? { ok: true, text: `Deleted ${c.code}. It is recorded in the audit log.` } : { ok: false, text: d.error ?? 'Not deleted' });
    if (r.ok) load();
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const shown = (data?.courses ?? []).filter((c) => kind === 'all' || (kind === 'school' ? !!c.school_name : !c.school_name));
  return (
    <main className="page space-y-5">
      <div>
        <h1 className="page-title">Courses &amp; exams</h1>
        <p className="page-sub">Every course on WASABI. Open one to see its batches, sections and exams, and to manage it like its teacher.</p>
      </div>
      {notice && <div role="alert" className={`rounded-lg border p-3 text-sm ${notice.ok ? 'text-green-400' : 'text-red-400'}`}>{notice.text}</div>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); setPage(1); setApplied(q.trim()); }} className="flex flex-1 flex-wrap gap-2">
          <input className="auth-input max-w-md" placeholder="Course code or name, teacher name or email, school" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
          <button className="auth-button w-auto px-5">Search</button>
        </form>
        <div className="seg" role="group" aria-label="Kind">
          {(['all', 'individual', 'school'] as const).map((k) => (
            <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{k === 'all' ? 'All' : k === 'school' ? 'School' : 'Individual'}</button>
          ))}
        </div>
      </div>

      <div className="table-wrap">
        <table>
          <thead><tr><th>Course</th><th>Teacher</th><th>Owner</th><th>Running batch</th><th className="text-right">Exams</th><th className="text-right">Students</th><th className="text-right">Attempts</th><th></th></tr></thead>
          <tbody>
            {!data && <tr><td colSpan={8} className="text-center text-slate-400">Loading…</td></tr>}
            {shown.map((c) => (
              <tr key={c.id}>
                <td>
                  <Link href={`/teacher/courses/${c.id}`} className="font-semibold text-slate-100 hover:text-blue-300">{c.code} – {c.name}</Link>
                  {c.semester && <div className="text-xs text-slate-500">{c.semester}</div>}
                </td>
                <td>
                  <div className="text-sm">{c.teacher_name}</div>
                  <div className="flex gap-2 text-xs text-slate-400">{c.teacher_email}<Link href={`/t/${c.teacher_id}`} className="underline">profile</Link></div>
                </td>
                <td>{c.school_name ? <span className="badge badge-accent">{c.school_name}</span> : <span className="badge">individual</span>}</td>
                <td className="text-sm">{c.active_batch ?? <span className="text-slate-500">none</span>}<div className="text-xs text-slate-500">{c.batches} batch{c.batches === 1 ? '' : 'es'}</div></td>
                <td className="text-right tabular-nums">{c.exam_count}</td>
                <td className="text-right tabular-nums">{c.students}</td>
                <td className="text-right tabular-nums">{c.attempts}</td>
                <td className="text-right">
                  <span className="flex justify-end gap-2">
                    <Link href={`/teacher/courses/${c.id}`} className="btn">Open →</Link>
                    <button disabled={busy} onClick={() => remove(c)} className="btn btn-danger">Delete</button>
                  </span>
                </td>
              </tr>
            ))}
            {data && shown.length === 0 && <tr><td colSpan={8} className="text-center text-slate-400">No courses match.</td></tr>}
          </tbody>
        </table>
      </div>

      {data && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-slate-400">{data.total} course(s) · page {page} of {pages}</span>
          <span className="flex gap-2">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="btn">Previous</button>
            <button disabled={page >= pages} onClick={() => setPage(page + 1)} className="btn">Next</button>
          </span>
        </div>
      )}
    </main>
  );
}
