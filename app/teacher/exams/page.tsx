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
import { hueOf, tone } from '@/components/ListBits';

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

  // drafts and exams not yet finished can be deleted; finished exams stay as a record
  const canDelete = (ph: ExamPhase, x: (typeof t.spaceExams)[number]) => ph !== 'finished' && !(x.attempts ?? 0);
  async function remove(x: (typeof t.spaceExams)[number]) {
    if (!confirm(`Delete “${x.title}”${x.status === 'draft' ? ' (draft)' : ''}? Its questions go too. This cannot be undone.`)) return;
    const res = await fetch(`/api/teacher/exams/${x.id}`, { method: 'DELETE' });
    const d = await res.json().catch(() => ({}));
    if (res.ok) { t.setError(''); t.reload(); } else t.setError(d.error ?? 'Could not delete the exam');
  }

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
          <p className="page-sub">New exams are added inside a course</p>
        </div>
        <span className="flex flex-wrap gap-2">
          <input className="auth-input mt-0 w-56" placeholder="Search exams" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search exams" />
          <button onClick={practice} className="btn">🧪 Practice exam</button>
        </span>
      </div>

      <SpaceTabs space={t.space} schools={t.schools} onPick={t.setSpace} />

      <div className="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button key={f.key} onClick={() => setFilter(f.key)} aria-pressed={filter === f.key}
            className="chip-filter">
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
        <div className="dt-scroll">
          <table className="dt">
            <thead><tr><th>When</th><th>Exam</th><th>Course</th><th>Mode</th><th className="dt-num">Minutes</th><th className="dt-num" title="Papers handed in / students who sit the exam">Handed in</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {shown.map((x) => {
                const ph = phase(x);
                return (
                  <tr key={x.id} className={ph === 'ongoing' ? 'dt-live' : ''} style={tone(hueOf(x.course_code ?? x.title))}>
                    <td>{x.start_time ? whenText(x.start_time) : <span className="dt-small">no date</span>}</td>
                    <td><Link href={`/teacher/exams/${x.id}`} className="dt-title dt-cut hover:underline" title={x.title}>{x.title}</Link></td>
                    <td>{x.course_code ? <span className="dt-code">{x.course_code}</span> : <span className="dt-small">—</span>}{x.section_name && <span className="dt-small"> · {x.section_name}</span>}</td>
                    <td className="dt-small">{MODE_LABEL[x.mode]}</td>
                    <td className="dt-num">{x.duration_minutes}</td>
                    <td className="dt-num">
                      {x.handed_in ?? 0}<span className="dt-small"> / {x.students ?? 0}</span>
                      {(x.attempts ?? 0) > (x.handed_in ?? 0) && <span className="dt-small text-amber-300"> · {(x.attempts ?? 0) - (x.handed_in ?? 0)} writing</span>}
                    </td>
                    <td><span className={`badge ${PHASE_BADGE[ph].cls}`}>{PHASE_BADGE[ph].text}</span></td>
                    <td className="dt-actions">
                      {(ph === 'finished' || ph === 'ongoing') && <Link href={`/teacher/exams/${x.id}/results`} className="dt-btn">Results</Link>}
                      {canDelete(ph, x) && <button onClick={() => remove(x)} className="dt-btn text-red-400" title="Delete this exam">Delete</button>}
                      <Link href={`/teacher/exams/${x.id}`} className="dt-btn">Open →</Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
