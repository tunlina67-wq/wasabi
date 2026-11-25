'use client';
// app/teacher/exams/page.tsx — all the teacher's exams (from the dashboard's Exams card)
// Search and filter (running, upcoming, finished, drafts). Each exam opens its page; finished and running ones have
// their Results one tap away. New exams are made inside a course (they belong to its term and sections).
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { MODE_LABEL } from '@/utils/examRules';
import { examPhase, PHASE_BADGE, type ExamPhase } from '@/utils/examPhase';
import { SpaceTabs, useTeacherSpace, whenText } from '@/components/TeacherSpace';

const FILTERS: { key: 'all' | ExamPhase; label: string }[] = [
  { key: 'all', label: 'All' }, { key: 'ongoing', label: 'Ongoing' }, { key: 'upcoming', label: 'Upcoming' },
  { key: 'finished', label: 'Finished' }, { key: 'draft', label: 'Drafts' },
];
const ORDER: ExamPhase[] = ['ongoing', 'upcoming', 'unscheduled', 'draft', 'finished'];

export default function TeacherExams() {
  const router = useRouter();
  const t = useTeacherSpace();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | ExamPhase>('all');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(i); }, []);

  const phase = (x: (typeof t.spaceExams)[number]) => examPhase(x, now);
  const count = (k: 'all' | ExamPhase) => (k === 'all' ? t.spaceExams.length : t.spaceExams.filter((x) => phase(x) === k).length);
  const shown = t.spaceExams
    .filter((x) => filter === 'all' || phase(x) === filter)
    .filter((x) => `${x.title} ${x.course_code ?? ''} ${x.section_name ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => ORDER.indexOf(phase(a)) - ORDER.indexOf(phase(b))
      // upcoming soonest first; finished newest first
      || (phase(a) === 'finished' ? (b.start_time ?? '').localeCompare(a.start_time ?? '') : (a.start_time ?? '9').localeCompare(b.start_time ?? '9')));

  async function practice() {
    const res = await fetch('/api/teacher/practice', { method: 'POST' });
    const d = await res.json().catch(() => ({}));
    if (res.ok) router.push(`/teacher/exams/${d.id}`); else t.setError(d.error ?? 'Could not open the practice exam');
  }

  return (
    <main className="page">
      <Link href={`/teacher/dashboard${t.spaceQuery}`} className="text-sm text-slate-400 hover:text-slate-200">← Dashboard</Link>
      <div className="mb-5 mt-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Exams</h1>
          <p className="page-sub">{t.school ? `${t.school.name}` : 'My own courses'} · new exams are added inside a course</p>
        </div>
        <span className="flex flex-wrap gap-2">
          <input className="auth-input mt-0 w-56" placeholder="Search exams" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search exams" />
          {!t.school && <button onClick={practice} className="btn">🧪 Practice exam</button>}
        </span>
      </div>

      <SpaceTabs space={t.space} schools={t.schools} onPick={t.setSpace} />

      <div className="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button key={f.key} onClick={() => setFilter(f.key)} aria-pressed={filter === f.key}
            className={`badge px-3 py-1 text-sm ${filter === f.key ? 'border-blue-500 bg-blue-500/20 text-slate-100' : 'text-slate-400 hover:text-slate-200'}`}>
            {f.label} <span className="ml-1 opacity-70">{count(f.key)}</span>
          </button>
        ))}
      </div>
      {t.error && <p className="mb-4 text-sm text-red-400">{t.error}</p>}

      {t.loading ? <p className="text-sm text-slate-400">Loading…</p> : shown.length === 0 ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-slate-400">
          {t.spaceExams.length ? 'No exam matches.' : <>No exams yet. Open a course in <Link href={`/teacher/courses${t.spaceQuery}`} className="underline">Courses</Link> and add one there.</>}
        </p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-2xl border" style={{ background: 'var(--surface)' }}>
          {shown.map((x) => {
            const ph = phase(x);
            return (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <Link href={`/teacher/exams/${x.id}`} className="group min-w-0 flex-1">
                  <span className="block font-medium text-slate-100 group-hover:text-blue-300">{x.title}</span>
                  <span className="block text-xs text-slate-400">{x.course_code}{x.section_name ? ` · section ${x.section_name}` : ''} · {MODE_LABEL[x.mode]}</span>
                </Link>
                <span className="flex items-center gap-3">
                  <span className="text-right text-sm">
                    <span className="block tabular-nums text-slate-200">{whenText(x.start_time)}</span>
                    <span className="block text-xs text-slate-400">{x.duration_minutes} min</span>
                  </span>
                  <span className={`badge ${PHASE_BADGE[ph].cls}`}>{PHASE_BADGE[ph].text}</span>
                  {(ph === 'finished' || ph === 'ongoing') && <Link href={`/teacher/exams/${x.id}/results`} className="btn px-3 py-1 text-sm">Results</Link>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
