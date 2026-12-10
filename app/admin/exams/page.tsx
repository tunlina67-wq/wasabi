'use client';
// app/admin/exams/page.tsx   (platform admins)
// Two tabs:
//   Exams  → every exam on WASABI: search, filter by draft / upcoming / live / ended, open it (full access) or see its grades
//   Grades → every handed-in paper: search a student, exam or course; ?examId= shows one exam's grades
// Real accounts only (test accounts used for "View as" are left out).
import { Suspense, useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import ReportButton, { dateCell } from '@/components/ReportButton';
import DateRange, { ALL_TIME, rangeQuery, rangeText, type Range } from '@/components/DateRange';
import ScopeFilter, { NO_SCOPE, scopeQuery, useScopeText, type Scope } from '@/components/ScopeFilter';
import { hueOf, tone } from '@/components/ListBits';

type Phase = 'draft' | 'upcoming' | 'live' | 'ended';
type Exam = {
  id: string; title: string; status: string; mode: string; start_time: string | null; end_at: string | null; duration_minutes: number;
  is_practice: boolean; course_id: string | null; course_code: string | null; course_name: string | null; teacher_id: string; teacher_name: string;
  questions: number; attempts: number; handed_in: number; students: number; average: number | null; phase: Phase;
};
type Grade = {
  id: string; examId: string; submittedAt: string; review: string | null; studentId: string; studentName: string; studentEmail: string;
  studentNo: string | null; examTitle: string; courseId: string | null; courseCode: string | null; courseName: string | null;
  score: number; max: number | null; percent: number | null; toMark: number; serious: number;
};

const PHASES: { k: 'all' | Phase; label: string }[] = [
  { k: 'all', label: 'All' }, { k: 'live', label: 'Live now' }, { k: 'upcoming', label: 'Upcoming' }, { k: 'ended', label: 'Ended' }, { k: 'draft', label: 'Draft' },
];
const PHASE_BADGE: Record<Phase, string> = { draft: 'badge', upcoming: 'badge badge-info', live: 'badge badge-ok', ended: 'badge' };
const shortDay = (s: string) => new Date(s).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
const shortTime = (s: string) => new Date(s).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const when = (s: string | null) => (s ? new Date(s).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const MODE: Record<string, string> = { full: 'Full proctoring', open_book: 'Open book', light: 'Light', practice: 'Practice' };

function Pager({ total, page, size, setPage, what }: { total: number; page: number; size: number; setPage: (n: number) => void; what: string }) {
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="flex items-center justify-between text-sm">
      <span className="text-slate-400">{total} {what} · page {page} of {pages}</span>
      <span className="flex gap-2">
        <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="btn">Previous</button>
        <button disabled={page >= pages} onClick={() => setPage(page + 1)} className="btn">Next</button>
      </span>
    </div>
  );
}

function ExamsTab({ showGrades, startPhase = 'all' }: { showGrades: (e: Exam) => void; startPhase?: 'all' | Phase }) {
  const [q, setQ] = useState('');
  const [applied, setApplied] = useState('');
  const [phase, setPhase] = useState<'all' | Phase>(startPhase);
  const [range, setRange] = useState<Range>(ALL_TIME); // the exam's day between (the report uses the same)
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; pageSize: number; exams: Exam[] } | null>(null);
  const [error, setError] = useState('');
  const [scope, setScope] = useState<Scope>(NO_SCOPE); // of a course / for a section
  const scopeText = useScopeText(scope);
  const filterQuery = `q=${encodeURIComponent(applied)}&phase=${phase}${rangeQuery(range)}${scopeQuery(scope)}`;

  const load = useCallback(async () => {
    setData(null);
    const r = await fetch(`/api/admin/exams?${filterQuery}&page=${page}`, { cache: 'no-store' }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok) { setError(d.error ?? 'Could not load'); return; }
    setError(''); setData(d);
  }, [filterQuery, page]);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-4">
      <div className="filter-bar">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); setPage(1); setApplied(q.trim()); }} className="search-field">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input placeholder="Search exams by title, course, teacher name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search exams" />
          {applied && <button type="button" onClick={() => { setQ(''); setPage(1); setApplied(''); }} className="search-field-clear">clear</button>}
          <button className="search-field-go">Search</button>
        </form>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show">
          <span className="date-range-label">Phase</span>
          {PHASES.map((p) => (
            <button key={p.k} onClick={() => { setPhase(p.k); setPage(1); }} aria-pressed={phase === p.k} className="chip-filter">{p.label}</button>
          ))}
        </div>
        <ScopeFilter levels={['course', 'section']} value={scope} onChange={(s) => { setPage(1); setScope(s); }} />
        <DateRange value={range} onChange={(r) => { setPage(1); setRange(r); }} label="Exam day" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {data ? <p className="text-sm text-slate-400"><b className="text-slate-100">{data.total}</b> exam{data.total === 1 ? '' : 's'}{scopeText && <> · {scopeText}</>} on <b className="text-slate-200">{rangeText(range)}</b>{applied && <> · matching “{applied}”</>}</p> : <span />}
        <ReportButton<Exam> name="wasabi-exams" url={`/api/admin/exams?${filterQuery}`} pick={(d) => d.exams} cols={[
          ['Exam', (e) => e.title], ['Phase', (e) => e.phase], ['Mode', (e) => MODE[e.mode] ?? e.mode], ['Practice', (e) => (e.is_practice ? 'yes' : 'no')],
          ['Course', (e) => e.course_code], ['Course name', (e) => e.course_name], ['Teacher', (e) => e.teacher_name],
          ['Starts', (e) => dateCell(e.start_time)], ['Ends', (e) => dateCell(e.end_at)], ['Minutes', (e) => e.duration_minutes],
          ['Questions', (e) => e.questions], ['Started', (e) => e.attempts], ['Handed in', (e) => e.handed_in], ['Students', (e) => e.students],
          ['Average %', (e) => e.average], ['Exam ID', (e) => e.id]]} />
      </div>
      {error && <p className="text-sm text-red-400">{error}</p>}

      <div className="dt-scroll">
        <table className="dt">
          <thead><tr><th>When</th><th>Exam</th><th>Course</th><th>Teacher</th><th className="dt-num">Questions</th><th className="dt-num" title="Papers handed in / students who sit the exam">Handed in</th><th className="dt-num">Average</th><th></th></tr></thead>
          <tbody>
            {!data && !error && <tr><td colSpan={8} className="dt-empty">Loading…</td></tr>}
            {data?.exams.map((e) => (
              <tr key={e.id} className={e.phase === 'live' ? 'dt-live' : ''} style={tone(hueOf(e.course_code ?? e.title))}>
                <td>{e.start_time ? <>{shortDay(e.start_time)} <span className="dt-small">{shortTime(e.start_time)}</span></> : <span className="dt-small">no date</span>}</td>
                <td>
                  <span className="dt-line">
                    <Link href={`/teacher/exams/${e.id}`} className="dt-title dt-cut hover:underline" title={`${e.title} · ${MODE[e.mode] ?? e.mode}${e.is_practice ? ' · practice' : ''} · ${e.duration_minutes} min`}>{e.title}</Link>
                    <span className="dt-badges"><span className={PHASE_BADGE[e.phase]}>{e.phase === 'live' ? '● live' : e.phase}</span></span>
                  </span>
                </td>
                <td>{e.course_id ? <Link href={`/teacher/courses/${e.course_id}`} className="hover:underline" title={e.course_name ?? ''}><span className="dt-code">{e.course_code}</span></Link> : <span className="dt-small">—</span>}</td>
                <td><Link href={`/admin/teachers/${e.teacher_id}`} className="hover:underline" title="Open the teacher">{e.teacher_name}</Link></td>
                <td className="dt-num">{e.questions}</td>
                <td className="dt-num">{e.handed_in}<span className="dt-small"> / {e.students}</span>{e.attempts > e.handed_in && <span className="dt-small text-amber-300"> · {e.attempts - e.handed_in} writing</span>}</td>
                <td className={`dt-num ${e.average == null ? 'dt-none' : e.average >= 50 ? 'dt-ok' : 'dt-bad'}`}>{e.average == null ? '—' : `${e.average}%`}</td>
                <td className="dt-actions">
                  {e.handed_in > 0 && <button onClick={() => showGrades(e)} className="dt-btn">Grades</button>}
                  <Link href={`/teacher/exams/${e.id}`} className="dt-btn">Open →</Link>
                </td>
              </tr>
            ))}
            {data && data.exams.length === 0 && <tr><td colSpan={8} className="dt-empty">No exams match.</td></tr>}
          </tbody>
        </table>
      </div>
      {data && <Pager total={data.total} page={page} size={data.pageSize} setPage={setPage} what="exam(s)" />}
    </div>
  );
}

function GradesTab({ examId, clearExam }: { examId: string | null; clearExam: () => void }) {
  const [q, setQ] = useState('');
  const [applied, setApplied] = useState('');
  const [page, setPage] = useState(1);
  const [range, setRange] = useState<Range>(ALL_TIME); // handed in between (the report uses the same)
  const [data, setData] = useState<{ total: number; pageSize: number; grades: Grade[]; exam: { id: string; title: string; course_code: string | null } | null } | null>(null);
  const [error, setError] = useState('');
  const [scope, setScope] = useState<Scope>(NO_SCOPE); // of a teacher / a course / a section's students
  const scopeText = useScopeText(scope);
  const filterQuery = `q=${encodeURIComponent(applied)}${examId ? `&examId=${encodeURIComponent(examId)}` : ''}${rangeQuery(range)}${scopeQuery(scope)}`;

  useEffect(() => { setPage(1); }, [examId]);
  const load = useCallback(async () => {
    setData(null);
    const r = await fetch(`/api/admin/grades?${filterQuery}&page=${page}`, { cache: 'no-store' }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok) { setError(d.error ?? 'Could not load'); return; }
    setError(''); setData(d);
  }, [filterQuery, page]);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-4">
      {examId && (
        <p className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm" style={{ background: 'var(--surface)' }}>
          Grades of <b className="text-white">{data?.exam ? `${data.exam.title}${data.exam.course_code ? ` (${data.exam.course_code})` : ''}` : '…'}</b>
          <button onClick={clearExam} className="text-blue-300 hover:underline">Show every exam</button>
          <Link href={`/teacher/exams/${examId}/results`} className="ml-auto btn px-3 py-1 text-xs">Full results page →</Link>
        </p>
      )}
      <div className="filter-bar">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); setPage(1); setApplied(q.trim()); }} className="search-field">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input placeholder="Search by student name, ID or email, exam or course" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search grades" />
          {applied && <button type="button" onClick={() => { setQ(''); setPage(1); setApplied(''); }} className="search-field-clear">clear</button>}
          <button className="search-field-go">Search</button>
        </form>
        {!examId && <ScopeFilter levels={['teacher', 'course', 'section']} value={scope} onChange={(s) => { setPage(1); setScope(s); }} />}
        <DateRange value={range} onChange={(r) => { setPage(1); setRange(r); }} label="Handed in" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {data ? <p className="text-sm text-slate-400"><b className="text-slate-100">{data.total}</b> paper{data.total === 1 ? '' : 's'}{scopeText && !examId && <> · {scopeText}</>} handed in <b className="text-slate-200">{rangeText(range)}</b>{applied && <> · matching “{applied}”</>}</p> : <span />}
        <ReportButton<Grade> name={examId ? 'wasabi-grades-exam' : 'wasabi-grades'} pick={(d) => d.grades} url={`/api/admin/grades?${filterQuery}`} cols={[
          ['Student', (g) => g.studentName], ['Student ID', (g) => g.studentNo], ['Email', (g) => g.studentEmail],
          ['Exam', (g) => g.examTitle], ['Course', (g) => g.courseCode], ['Course name', (g) => g.courseName],
          ['Handed in', (g) => dateCell(g.submittedAt)], ['Mark', (g) => g.score], ['Out of', (g) => g.max], ['Percent', (g) => g.percent],
          ['Answers to mark', (g) => g.toMark], ['Serious violations', (g) => g.serious], ['Review', (g) => g.review], ['Attempt ID', (g) => g.id]]} />
      </div>
      {error && <p className="text-sm text-red-400">{error}</p>}

      <div className="dt-scroll">
        <table className="dt">
          <thead><tr><th>Student</th><th>Exam</th><th>Course</th><th>Handed in</th><th className="dt-num">Mark</th><th className="dt-num">Score</th><th>Notes</th><th></th></tr></thead>
          <tbody>
            {!data && !error && <tr><td colSpan={8} className="dt-empty">Loading…</td></tr>}
            {data?.grades.map((g) => (
              <tr key={g.id} style={tone(hueOf(g.studentName))}>
                <td><span className="dt-line"><span className="dt-title" title={g.studentEmail}>{g.studentName}</span>{g.studentNo && <span className="dt-small font-mono">{g.studentNo}</span>}</span></td>
                <td><span className="dt-cut" title={g.examTitle}>{g.examTitle}</span></td>
                <td>{g.courseCode ? <span className="dt-code">{g.courseCode}</span> : <span className="dt-small">no course</span>}</td>
                <td>{shortDay(g.submittedAt)} <span className="dt-small">{shortTime(g.submittedAt)}</span></td>
                <td className="dt-num">{g.score}{g.max != null && <span className="dt-small"> / {g.max}</span>}</td>
                <td className={`dt-num ${g.percent == null ? 'dt-none' : g.percent >= 50 ? 'dt-ok' : 'dt-bad'}`}>{g.percent == null ? '—' : `${g.percent}%`}</td>
                <td><span className="dt-badges">
                  {g.toMark > 0 && <span className="badge badge-warn">{g.toMark} to mark</span>}
                  {g.serious > 0 && <span className="badge badge-bad">{g.serious} serious</span>}
                  {g.review && g.review !== 'pending' && <span className="badge">{g.review}</span>}
                </span></td>
                <td className="dt-actions"><Link href={`/teacher/attempts/${g.id}`} className="dt-btn">Paper →</Link></td>
              </tr>
            ))}
            {data && data.grades.length === 0 && <tr><td colSpan={8} className="dt-empty">No handed-in papers match.</td></tr>}
          </tbody>
        </table>
      </div>
      {data && <Pager total={data.total} page={page} size={data.pageSize} setPage={setPage} what="paper(s)" />}
    </div>
  );
}

function AdminExams() {
  const sp = useSearchParams();
  const router = useRouter();
  const tab = sp.get('tab') === 'grades' ? 'grades' : 'exams';
  const examId = sp.get('examId');
  const startPhase = sp.get('phase') === 'live' ? 'live' : 'all';
  const go = (t: 'exams' | 'grades', exam?: string, live?: boolean) =>
    router.replace(t === 'grades' ? `/admin/exams?tab=grades${exam ? `&examId=${encodeURIComponent(exam)}` : ''}` : `/admin/exams${live ? '?phase=live' : ''}`, { scroll: false });

  // the two "right now" numbers (moved here from the admin overview)
  const [now, setNow] = useState<{ live_exams: number; attempts_week: number } | null>(null);
  useEffect(() => {
    fetch('/api/admin/overview', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => d && setNow(d)).catch(() => {});
  }, []);

  return (
    <main className="page space-y-5">
      <div>
        <h1 className="page-title">Exams &amp; grades</h1>
        <p className="page-sub">Every exam on WASABI and every handed-in paper. Open one to manage it like its teacher.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <button type="button" onClick={() => go('exams', undefined, true)} className="ov-tile ov-tile-row" style={{ '--h': 158 } as React.CSSProperties}>
          <span className="ov-tile-icon" aria-hidden>{now?.live_exams ? <i className="ov-live-dot" /> : '⏸'}</span>
          <span className="ov-tile-n stat-value">{now ? now.live_exams : '–'}</span>
          <span className="ov-tile-label">Exams running now</span>
          <span className="ov-tile-go" aria-hidden>→</span>
        </button>
        <button type="button" onClick={() => go('grades')} className="ov-tile ov-tile-row" style={{ '--h': 217 } as React.CSSProperties}>
          <span className="ov-tile-icon" aria-hidden>📈</span>
          <span className="ov-tile-n stat-value">{now ? now.attempts_week : '–'}</span>
          <span className="ov-tile-label">Exam attempts this week</span>
          <span className="ov-tile-go" aria-hidden>→</span>
        </button>
      </div>
      <div className="seg-tabs seg-tabs-2" role="tablist" style={{ '--at': tab === 'exams' ? 0 : 1 } as React.CSSProperties}>
        <span className="seg-tabs-pill" aria-hidden />
        <button role="tab" aria-selected={tab === 'exams'} onClick={() => go('exams')} className="seg-tab">📝 Exams</button>
        <button role="tab" aria-selected={tab === 'grades'} onClick={() => go('grades')} className="seg-tab">🎓 Grades</button>
      </div>
      {tab === 'exams' ? <ExamsTab key={startPhase} startPhase={startPhase} showGrades={(e) => go('grades', e.id)} /> : <GradesTab examId={examId} clearExam={() => go('grades')} />}
    </main>
  );
}

export default function Page() {
  return <Suspense fallback={<main className="page"><p className="text-slate-400">Loading…</p></main>}><AdminExams /></Suspense>;
}
