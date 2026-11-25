'use client';
// app/teacher/courses/page.tsx — the teacher's courses (from the dashboard's Courses card)
// Search, add a course, and for each course: open it, edit it (its Edit course tab) or delete it. A course whose
// students already sat an exam can't be deleted (their grades and evidence are kept): the server says so.
// The student list (every student of these courses) is one link away.
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import SectionPicker from '@/components/SectionPicker';
import { SpaceTabs, useTeacherSpace, type TCourse } from '@/components/TeacherSpace';

export default function TeacherCourses() {
  const router = useRouter();
  const t = useTeacherSpace();
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [cCode, setCCode] = useState('');
  const [cName, setCName] = useState('');
  const [cSemester, setCSemester] = useState('');
  const [cSections, setCSections] = useState('A');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const shown = t.spaceCourses.filter((c) => `${c.code} ${c.name} ${c.semester} ${c.active_batch ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  const students = t.spaceCourses.reduce((n, c) => n + Number(c.student_count), 0);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null); setBusy('new');
    const res = await fetch('/api/teacher/courses', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: cCode, name: cName, semester: cSemester, sections: cSections, orgId: t.school?.id }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) { setMsg({ ok: false, text: d.error ?? 'Could not create the course' }); return; }
    router.push(`/teacher/courses/${d.id}`); // straight into the new course
  }

  async function remove(c: TCourse) {
    if (!confirm(`Delete ${c.code} – ${c.name}?\n\nIts terms, sections, exams, questions, invite links and student list are deleted too. This cannot be undone.`)) return;
    setMsg(null); setBusy(c.id);
    const res = await fetch(`/api/teacher/courses/${c.id}`, { method: 'DELETE' });
    const d = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) { setMsg({ ok: false, text: d.error ?? 'Could not delete the course' }); return; }
    setMsg({ ok: true, text: `${c.code} – ${c.name} was deleted.` });
    t.reload();
  }

  return (
    <main className="page">
      <Link href={`/teacher/dashboard${t.spaceQuery}`} className="text-sm text-slate-400 hover:text-slate-200">← Dashboard</Link>
      <div className="mb-5 mt-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Courses</h1>
          <p className="page-sub">{t.school ? `${t.school.name} courses` : 'My own courses'} · {t.spaceCourses.length} course{t.spaceCourses.length === 1 ? '' : 's'}</p>
        </div>
        <span className="flex flex-wrap gap-2">
          <input className="auth-input mt-0 w-56" placeholder="Search courses" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search courses" />
          {t.canTeachHere && !adding && <button onClick={() => setAdding(true)} className="auth-button mt-0 w-auto px-4">+ New course</button>}
        </span>
      </div>

      <SpaceTabs space={t.space} schools={t.schools} onPick={(s) => { setAdding(false); t.setSpace(s); }} />
      {!t.loading && !t.canTeachHere && (
        <p className="mb-4 rounded-lg border border-amber-500/50 px-3 py-2 text-sm text-amber-200">
          {t.school ? 'You can\'t add courses in this school (not a teacher here, or no active plan).' : 'Verify your teacher account to add courses.'}
        </p>
      )}

      {adding && (
        <form onSubmit={create} className="card mb-4 grid gap-3 sm:grid-cols-[120px_minmax(0,1fr)_130px] sm:items-end">
          <label><span className="text-sm">Code</span><input className="auth-input" placeholder="CS101" value={cCode} onChange={(e) => setCCode(e.target.value)} required maxLength={20} autoFocus /></label>
          <label><span className="text-sm">Course name</span><input className="auth-input" placeholder="Introduction to programming" value={cName} onChange={(e) => setCName(e.target.value)} required maxLength={255} /></label>
          <label><span className="text-sm">First term</span><input className="auth-input" placeholder="1/2026" value={cSemester} onChange={(e) => setCSemester(e.target.value)} maxLength={20} /></label>
          <div className="sm:col-span-2"><span className="text-sm">Sections</span><div className="mt-1"><SectionPicker value={cSections} onChange={setCSections} /></div></div>
          <span className="flex gap-2 sm:justify-end">
            <button type="button" onClick={() => setAdding(false)} className="btn">Cancel</button>
            <button disabled={busy === 'new'} className="auth-button mt-0 w-auto px-4">{busy === 'new' ? 'Creating…' : 'Create'}</button>
          </span>
        </form>
      )}
      {msg && <p className={`mb-4 rounded-lg border px-3 py-2 text-sm ${msg.ok ? 'border-green-600/50 text-green-300' : 'border-red-500/50 text-red-300'}`}>{msg.ok ? '✓ ' : ''}{msg.text}</p>}
      {t.error && <p className="mb-4 text-sm text-red-400">{t.error}</p>}

      {t.loading ? <p className="text-sm text-slate-400">Loading…</p> : shown.length === 0 ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-slate-400">
          {t.spaceCourses.length ? 'No course matches your search.' : t.canTeachHere ? 'No courses yet. Press "+ New course" to add your first one.' : 'No courses here.'}
        </p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-2xl border" style={{ background: 'var(--surface)' }}>
          {shown.map((c) => {
            const pending = Number(c.pending_requests ?? 0);
            return (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <Link href={`/teacher/courses/${c.id}`} className="group min-w-0 flex-1">
                  <span className="block text-xs font-semibold uppercase tracking-wider text-blue-400">{c.code}{c.active_batch ? ` · ${c.active_batch}` : ''}</span>
                  <span className="block truncate font-semibold text-slate-100 group-hover:text-blue-300">{c.name}</span>
                  <span className="block text-xs text-slate-400">
                    {c.student_count} students · {c.exam_count} exams
                    {c.my_sections && <span className="badge badge-info ml-1.5">{Number(c.section_only) ? 'you teach' : 'you also teach'} section {c.my_sections}</span>}
                    {pending > 0 && <span className="badge badge-warn ml-1.5">{pending} waiting to join</span>}
                  </span>
                </Link>
                <span className="flex shrink-0 gap-1.5">
                  <Link href={`/teacher/courses/${c.id}`} className="btn px-3 py-1 text-sm">Open</Link>
                  {!Number(c.section_only) && <Link href={`/teacher/courses/${c.id}?tab=settings`} className="btn px-3 py-1 text-sm">✏️ Edit</Link>}
                  {!Number(c.section_only) && (
                    <button onClick={() => remove(c)} disabled={busy === c.id} className="btn px-3 py-1 text-sm text-red-300 hover:border-red-500/60">
                      {busy === c.id ? 'Deleting…' : '🗑 Delete'}
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {/* every student of these courses */}
      <Link href={`/teacher/students${t.space === 'personal' ? '' : `?space=${encodeURIComponent(t.space)}`}`}
        className="group mt-4 flex items-center justify-between gap-3 rounded-xl border px-5 py-3 text-sm transition hover:border-blue-500/60" style={{ background: 'var(--surface)' }}>
        <span>👥 <b className="text-slate-100">Student list</b> <span className="text-slate-400">· {students} student{students === 1 ? '' : 's'} in these courses</span></span>
        <span className="text-blue-400 transition group-hover:translate-x-0.5">→</span>
      </Link>
    </main>
  );
}
