'use client';
// app/admin/courses/page.tsx   (platform admins)
// Every course on the platform as one compact list. Opening a course shows its batches, sections and the exams in each,
// with full access (the normal course page). Deleting a course students already took needs a second confirmation.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import ReportButton, { dateCell } from '@/components/ReportButton';
import DateRange, { ALL_TIME, rangeQuery, rangeText, type Range } from '@/components/DateRange';
import ScopeFilter, { NO_SCOPE, scopeQuery, useScopeText, type Scope } from '@/components/ScopeFilter';

type Course = {
  id: string; code: string; name: string; semester: string; created_at: string; teacher_id: string; teacher_name: string; teacher_email: string;
  students: number; attempts: number; exam_count: number; batches: number; active_batch: string | null;
};

export default function AdminCoursesPage() {
  const [q, setQ] = useState('');
  const [applied, setApplied] = useState('');
  const [range, setRange] = useState<Range>(ALL_TIME); // created between (the report uses the same)
  const [scope, setScope] = useState<Scope>(NO_SCOPE);              // of one teacher
  const [state, setState] = useState<'' | 'running' | 'stopped'>(''); // a term running now, or not
  const scopeText = useScopeText(scope);
  const filterQuery = `q=${encodeURIComponent(applied)}${rangeQuery(range)}${scopeQuery(scope)}${state ? `&state=${state}` : ''}`;
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; pageSize: number; courses: Course[] } | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch(`/api/admin/courses?${filterQuery}&page=${page}`, { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setNotice({ ok: false, text: d.error ?? 'Could not load' }); return; }
    setData(d);
  }, [filterQuery, page]);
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
  const shown = data?.courses ?? [];
  return (
    <main className="page space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Courses</h1>
          <p className="page-sub">Every course on WASABI. Open one to see its terms, sections and exams, and to manage it like its teacher.</p>
        </div>
        <ReportButton<Course> name="wasabi-courses" url={`/api/admin/courses?${filterQuery}`} pick={(d) => d.courses} cols={[
          ['Code', (c) => c.code], ['Name', (c) => c.name], ['Term', (c) => c.semester], ['Teacher', (c) => c.teacher_name], ['Teacher email', (c) => c.teacher_email],
          ['Running term', (c) => c.active_batch], ['Terms', (c) => c.batches], ['Exams', (c) => c.exam_count], ['Students', (c) => c.students],
          ['Exam attempts', (c) => c.attempts], ['Created', (c) => dateCell(c.created_at)], ['Course ID', (c) => c.id]]} />
      </div>
      {notice && <div role="alert" className={`rounded-lg border p-3 text-sm ${notice.ok ? 'text-green-400' : 'text-red-400'}`}>{notice.text}</div>}

      <div className="filter-bar">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); setPage(1); setApplied(q.trim()); }} className="search-field">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input placeholder="Search courses by code or name, teacher name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
          {applied && <button type="button" onClick={() => { setQ(''); setPage(1); setApplied(''); }} className="search-field-clear">clear</button>}
          <button className="search-field-go">Search</button>
        </form>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="date-range-label">Status</span>
          {([['', 'All'], ['running', 'Term running'], ['stopped', 'No term running']] as const).map(([k, t]) => (
            <button key={k || 'all'} type="button" aria-pressed={state === k} onClick={() => { setPage(1); setState(k); }} className="chip-filter">{t}</button>
          ))}
        </div>
        <ScopeFilter levels={['teacher']} value={scope} onChange={(s) => { setPage(1); setScope(s); }} />
        <DateRange value={range} onChange={(r) => { setPage(1); setRange(r); }} label="Created" />
      </div>
      {data && <p className="text-sm text-slate-400"><b className="text-slate-100">{data.total}</b> course{data.total === 1 ? '' : 's'} {state === 'running' ? ' with a term running' : state === 'stopped' ? ' with no term running' : ''}{scopeText && <> · {scopeText}</>} · created <b className="text-slate-200">{rangeText(range)}</b>{applied && <> · matching “{applied}”</>}</p>}

      <div className="table-wrap">
        <table>
          <thead><tr><th>Course</th><th>Teacher</th><th>Running term</th><th className="text-right">Exams</th><th className="text-right">Students</th><th className="text-right">Attempts</th><th></th></tr></thead>
          <tbody>
            {!data && <tr><td colSpan={7} className="text-center text-slate-400">Loading…</td></tr>}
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
                <td className="text-sm">{c.active_batch ?? <span className="text-slate-500">none</span>}<div className="text-xs text-slate-500">{c.batches} term{c.batches === 1 ? '' : 's'}</div></td>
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
            {data && shown.length === 0 && <tr><td colSpan={7} className="text-center text-slate-400">No courses match.</td></tr>}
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
