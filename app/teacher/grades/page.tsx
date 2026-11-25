'use client';
// app/teacher/grades/page.tsx — grades of all my courses
// Left: my courses (running term first), searchable by code or name. Pick one → its grade book on the right:
// terms as folding cards (the running term open, past terms folded) → its exams → the grade list per section, and CSV.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import GradeBook from '@/components/GradeBook';
import { SpaceTabs, useTeacherSpace } from '@/components/TeacherSpace';

export default function TeacherGrades() {
  const t = useTeacherSpace();
  const [q, setQ] = useState('');
  const [courseId, setCourseIdState] = useState<string | null>(null);
  // the open course is kept in the address (?course=…), so a refresh keeps it
  useEffect(() => { const c = new URLSearchParams(window.location.search).get('course'); if (c) setCourseIdState(c); }, []);
  const setCourseId = (id: string | null) => {
    setCourseIdState(id);
    const u = new URL(window.location.href);
    if (id) u.searchParams.set('course', id); else u.searchParams.delete('course');
    window.history.replaceState(null, '', u.toString());
  };

  const courses = t.spaceCourses
    .filter((c) => `${c.code} ${c.name}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(!a.active_batch) - Number(!b.active_batch) || a.code.localeCompare(b.code));
  const open = t.courses.find((c) => c.id === courseId) ?? null;

  return (
    <main className="page">
      <Link href={`/teacher/dashboard${t.spaceQuery}`} className="text-sm text-slate-400 hover:text-slate-200">← Dashboard</Link>
      <div className="mb-5 mt-2">
        <h1 className="page-title">Grades</h1>
        <p className="page-sub">Pick a course, then a term and an exam. Download each exam&apos;s grades, per section, as CSV.</p>
      </div>
      <SpaceTabs space={t.space} schools={t.schools} onPick={(s) => { setCourseId(null); t.setSpace(s); }} />
      {t.error && <p className="mb-4 text-sm text-red-400">{t.error}</p>}

      <div className="grid gap-5 lg:grid-cols-[18rem_minmax(0,1fr)]">
        {/* ---- my courses ---- */}
        <aside className={`${open ? 'hidden lg:block' : ''}`}>
          <input className="auth-input mt-0 mb-3" placeholder="Search by code or name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search courses" />
          {t.loading ? <p className="text-sm text-slate-400">Loading…</p> : courses.length === 0 ? (
            <p className="rounded-xl border border-dashed p-5 text-center text-sm text-slate-400">{t.spaceCourses.length ? 'No course matches.' : 'No courses yet.'}</p>
          ) : (
            <ul className="space-y-2">
              {courses.map((c) => {
                const sel = c.id === courseId;
                return (
                  <li key={c.id}>
                    <button onClick={() => setCourseId(c.id)} aria-current={sel ? 'true' : undefined}
                      className={`w-full rounded-xl border px-4 py-3 text-left transition ${sel ? 'border-blue-500/70 bg-blue-500/10' : 'hover:border-blue-500/40'}`}
                      style={sel ? undefined : { background: 'var(--surface)' }}>
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wider text-blue-400">{c.code}</span>
                        {c.active_batch ? <span className="badge badge-ok">● {c.active_batch}</span> : <span className="badge">no running term</span>}
                      </span>
                      <span className="mt-0.5 block truncate font-semibold text-slate-100">{c.name}</span>
                      <span className="block text-xs text-slate-400">{c.exam_count} exam{Number(c.exam_count) === 1 ? '' : 's'} · {c.student_count} student{Number(c.student_count) === 1 ? '' : 's'}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>

        {/* ---- the picked course's grade book ---- */}
        <section className="min-w-0">
          {open ? (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <button onClick={() => setCourseId(null)} className="text-sm text-slate-400 hover:text-slate-200 lg:hidden">← All courses</button>
                  <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">{open.code}</p>
                  <h2 className="text-xl font-bold">{open.name}</h2>
                </div>
                <Link href={`/teacher/courses/${open.id}`} className="btn px-3 py-1 text-sm">Open course →</Link>
              </div>
              <GradeBook courseId={open.id} />
            </>
          ) : (
            <div className="empty-state">
              <span className="empty-state-icon" aria-hidden>🎓</span>
              <p className="font-semibold text-slate-200">Pick a course</p>
              <p className="mt-1 text-sm text-slate-400">Its terms appear here: the running term open, past terms folded. Then pick an exam to see and download its grades.</p>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
