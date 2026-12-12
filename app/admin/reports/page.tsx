'use client';
// app/admin/reports/page.tsx   (platform admins)
// Every report in one place, as four tabs. Each has a typing bar on top that filters the rows as you type
// (every word must start a word of the row's term, teacher, section …), the rows on screen, and
// "Generate report" for exactly those rows: print / save as PDF, or download CSV.
//   Courses        Course ID, Course name, Term, Teacher, Total exams, Total participants    (filter: term, teacher)
//   Course exams   one course: Exam title, Term, Exam date, Section, Participants / students, Status (filter: term, section)
//   All exams      as above, with Course and Teacher                 (filter: course, term, teacher, section, status)
//   Exam results   one exam: Student ID, Name, Course - section, Score / full mark, Handed in, Time taken, Violations
//                  (filter: section)
// Rows come from /api/admin/reports. Clicking a course opens its exams; clicking an exam opens its results.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import ReportButton, { dateCell, type Col } from '@/components/ReportButton';

type CourseRow = { courseId: string; code: string; name: string; teacher: string; term: string; running: boolean; exams: number; students: number };
type ExamRow = {
  examId: string; title: string; courseId: string | null; code: string | null; courseName: string | null; teacher: string;
  term: string; date: string | null; section: string; handedIn: number; students: number; status: string;
};
type ResultRow = {
  studentNo: string | null; name: string; code: string | null; section: string; score: number | null; max: number | null;
  startedAt: string | null; submittedAt: string | null; state: string; warnings: number; serious: number;
};
type PersonRow = {
  id: string; name: string; email: string; role: 'student' | 'teacher' | 'admin'; status: string; created_at: string; is_test?: number | boolean;
  student_no?: string | null; verification?: string | null; courses?: number; joined_courses?: number; exams_taken?: number;
};
type Role = PersonRow['role'];
type Tab = 'courses' | 'course' | 'exams' | 'exam' | 'people';
// plain line icons (no emoji), drawn in the text colour
const icon = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
);
const TABS: [Tab, string, ReactNode][] = [
  ['courses', 'Courses', icon(<><path d="M4 19.5V5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2.5Z" /><path d="M8 7h8" /></>)],
  ['course', 'Exams of one course', icon(<><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /></>)],
  ['exams', 'All exams', icon(<><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></>)],
  ['exam', 'One exam results', icon(<><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>)],
  ['people', 'People', icon(<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14.5A6.5 6.5 0 0 1 21.5 20" /></>)],
];
const STATUS_TEXT: Record<string, string> = { pending: 'Waiting', active: 'Active', rejected: 'Rejected', disabled: 'Disabled' };
// as on the Teachers list: a teacher is only Active once approved to teach
const personStatus = (u: PersonRow) => STATUS_TEXT[
  u.role !== 'teacher' || u.status !== 'active' || u.verification === 'approved' ? u.status : u.verification === 'rejected' ? 'rejected' : 'pending'] ?? u.status;
const approval = (u: PersonRow) => (u.verification === 'approved' ? 'Approved' : u.verification === 'pending' ? 'Waiting' : u.verification === 'rejected' ? 'Rejected' : 'Not sent');

// every typed word must start a word of the row's filter text ("term 1", "sec a", "teacher sushi finished" …)
function matches(text: string, q: string) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const t = text.toLowerCase();
  const toks = t.split(/[\s,·–()]+/).filter(Boolean);
  return words.every((w) => toks.some((x) => x.startsWith(w))) || t.includes(q.trim().toLowerCase());
}
const took = (r: ResultRow) => {
  if (!r.startedAt || !r.submittedAt) return '';
  const s = Math.max(0, Math.round((new Date(r.submittedAt).getTime() - new Date(r.startedAt).getTime()) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h} h ${m} min` : m ? `${m} min ${sec} s` : `${sec} s`;
};
const violations = (r: ResultRow) => (r.warnings + r.serious ? `${r.warnings + r.serious}${r.serious ? ` (${r.serious} serious)` : ''}` : '0');
const STATUS_CLS: Record<string, string> = { Finished: '', Ongoing: 'badge-ok', Upcoming: 'badge-info', Draft: 'badge-warn', 'Time not set': 'badge-warn' };

// fetch one report's rows (null while loading)
function useRows<T>(url: string | null, pick: (d: any) => T[] = (d) => d.rows) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [extra, setExtra] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!url) { setRows(null); return; }
    let live = true;
    setRows(null); setError('');
    fetch(url, { cache: 'no-store' }).then(async (r) => {
      const d = await r.json().catch(() => ({}));
      if (!live) return;
      if (r.ok) { setRows(pick(d)); setExtra(d); } else setError(d.error ?? 'Could not load the report');
    }).catch(() => live && setError('Connection problem'));
    return () => { live = false; };
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps -- pick is fixed per report
  return { rows, extra, error };
}

// a column: [header, value in the report, how it shows on screen (default: the value), a number (right-aligned)]
type RCol<T> = [string, (r: T) => unknown, ((r: T) => ReactNode)?, boolean?];

// one report: typing bar, the rows as a table, and "Generate report" for the rows shown
function Report<T>({ rows, error, cols, filterText, placeholder, name, title, onOpen, picker, empty }: {
  rows: T[] | null; error: string; name: string; title: string; placeholder: string; empty: string;
  cols: RCol<T>[];
  filterText: (r: T) => string; onOpen?: (r: T) => void; picker?: ReactNode;
}) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => (rows ?? []).filter((r) => matches(filterText(r), q)), [rows, q, filterText]);
  const reportCols: Col<T>[] = cols.map(([h, f]) => [h, f]);
  return (
    <section className="space-y-3">
      {picker}
      <div className="flex flex-wrap items-center gap-2">
        <div className="search-field min-w-0 flex-1">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter the report" />
          {q && <button type="button" onClick={() => setQ('')} className="search-field-clear">clear</button>}
        </div>
        <ReportButton<T> rows={shown} cols={reportCols} name={name} title={title} filterNote={q.trim() ? `filtered by “${q.trim()}”` : undefined} />
      </div>
      {rows && <p className="text-sm text-slate-400"><b className="text-slate-100">{shown.length}</b> of {rows.length} row{rows.length === 1 ? '' : 's'}{q.trim() && <> · matching “{q.trim()}”</>}</p>}
      {error && <p className="text-sm text-red-400">{error}</p>}
      <div className="dt-scroll">
        <table className="dt dt-plain">
          <thead><tr>{cols.map(([h, , , num]) => <th key={h} className={num ? 'dt-num' : ''}>{h}</th>)}{onOpen && <th></th>}</tr></thead>
          <tbody>
            {!rows && !error && <tr><td colSpan={cols.length + 1} className="dt-empty">Loading…</td></tr>}
            {shown.map((r, i) => (
              <tr key={i}>
                {cols.map(([h, f, view, num]) => <td key={h} className={num ? 'dt-num' : ''}>{view ? view(r) : String(f(r) ?? '')}</td>)}
                {onOpen && <td className="dt-actions"><button type="button" onClick={() => onOpen(r)} className="dt-btn">Open →</button></td>}
              </tr>
            ))}
            {rows && shown.length === 0 && <tr><td colSpan={cols.length + 1} className="dt-empty">{rows.length ? 'Nothing matches.' : empty}</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// Pick one item by typing: a search bar that lists the matches below it; click one to choose it.
// Once chosen it shows that item, with "change" to search again.
function SearchPick<T>({ items, id, getId, label, sub, search, chosen, onPick, placeholder, loading }: {
  items: T[]; id: string; getId: (x: T) => string; label: (x: T) => string; sub?: (x: T) => string;
  search: (x: T) => string; chosen: T | null | undefined; onPick: (id: string) => void; placeholder: string; loading?: boolean;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const found = useMemo(() => items.filter((x) => matches(search(x), q)).slice(0, 50), [items, q, search]);
  if (id && chosen) {
    return (
      <div className="search-field">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <span className="min-w-0 flex-1 truncate py-2.5 text-sm"><b className="text-slate-100">{label(chosen)}</b>{sub && <span className="text-slate-400"> · {sub(chosen)}</span>}</span>
        <button type="button" onClick={() => { onPick(''); setQ(''); setOpen(true); }} className="search-field-clear">change</button>
      </div>
    );
  }
  return (
    <div className="relative" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false); }}>
      <div className="search-field">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <input autoFocus={open} placeholder={loading ? 'Loading…' : placeholder} value={q} onFocus={() => setOpen(true)}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && found[0]) { e.preventDefault(); onPick(getId(found[0])); } if (e.key === 'Escape') setOpen(false); }}
          aria-label={placeholder} role="combobox" aria-expanded={open} />
        {q && <button type="button" onClick={() => setQ('')} className="search-field-clear">clear</button>}
      </div>
      {open && (
        <ul className="absolute left-0 right-0 z-30 mt-1 max-h-80 overflow-y-auto rounded-xl border p-1 shadow-2xl" style={{ background: 'var(--surface)' }} role="listbox">
          {found.map((x) => (
            <li key={getId(x)}>
              <button type="button" role="option" aria-selected={false} onClick={() => { onPick(getId(x)); setOpen(false); }}
                className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-white/5">
                <span className="font-semibold text-slate-100">{label(x)}</span>
                {sub && <span className="text-slate-400"> · {sub(x)}</span>}
              </button>
            </li>
          ))}
          {!found.length && <li className="px-3 py-2 text-sm text-slate-400">{loading ? 'Loading…' : 'Nothing matches.'}</li>}
        </ul>
      )}
    </div>
  );
}

export default function AdminReportsPage() {
  const [tab, setTab] = useState<Tab>('courses');
  const [courseId, setCourseId] = useState('');
  const [examId, setExamId] = useState('');
  const [role, setRole] = useState<Role>('student');

  const courses = useRows<CourseRow>('/api/admin/reports?type=courses');
  const allExams = useRows<ExamRow>(tab === 'exams' || tab === 'exam' ? '/api/admin/reports?type=exams' : null);
  const courseExams = useRows<ExamRow>(tab === 'course' && courseId ? `/api/admin/reports?type=exams&courseId=${encodeURIComponent(courseId)}` : null);
  const people = useRows<PersonRow>(tab === 'people' ? `/api/admin/users?role=${role}&all=1` : null,
    (d) => (d.users ?? []).filter((u: PersonRow) => !Number(u.is_test))); // test accounts ("View as") left out
  const results = useRows<ResultRow>(tab === 'exam' && examId ? `/api/admin/reports?type=results&examId=${encodeURIComponent(examId)}` : null);

  // the pickers: each course once, each exam once
  const courseList = useMemo(() => {
    const m = new Map<string, CourseRow>();
    for (const c of courses.rows ?? []) if (!m.has(c.courseId)) m.set(c.courseId, c);
    return [...m.values()];
  }, [courses.rows]);
  const examList = useMemo(() => {
    const m = new Map<string, ExamRow>();
    for (const e of allExams.rows ?? []) if (!m.has(e.examId)) m.set(e.examId, e);
    return [...m.values()];
  }, [allExams.rows]);
  const course = courseList.find((c) => c.courseId === courseId);
  const exam = examList.find((e) => e.examId === examId) ?? null;

  const openCourse = (id: string) => { setCourseId(id); setTab('course'); };
  const openExam = (id: string) => { setExamId(id); setTab('exam'); };
  const statusBadge = (r: ExamRow) => <span className={`badge ${STATUS_CLS[r.status] ?? ''}`}>{r.status}</span>;
  const code = (c: string | null) => (c ? <span className="dt-code">{c}</span> : <span className="dt-small">—</span>);
  const handed = (r: ExamRow) => <>{r.handedIn}<span className="dt-small"> / {r.students}</span></>;

  return (
    <main className="page space-y-5">
      <div>
        <h1 className="page-title">Reports</h1>
        <p className="page-sub">Pick a report, type to filter it, then generate it to print, save as PDF or download as CSV.</p>
      </div>

      <div className="course-tabs" role="tablist">
        {TABS.map(([k, label, ic]) => (
          <button key={k} role="tab" aria-selected={tab === k} aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)} className="course-tab">{ic}{label}</button>
        ))}
      </div>

      {tab === 'courses' && (
        <Report<CourseRow> key="courses" rows={courses.rows} error={courses.error} name="wasabi-courses" title="Course report"
          placeholder="Filter by course ID, name, term or teacher, e.g. “CS101”, “Dragon”, “1/2026” or “Sushi”" empty="No courses yet."
          filterText={(r) => `${r.code} ${r.name} ${r.term} ${r.teacher}`} onOpen={(r) => openCourse(r.courseId)}
          cols={[
            ['Course ID', (r) => r.code, (r) => code(r.code)],
            ['Course name', (r) => r.name, (r) => <span className="dt-title">{r.name}</span>],
            ['Term', (r) => r.term, (r) => r.running ? <span className="badge badge-ok">● {r.term}</span> : r.term],
            ['Teacher', (r) => r.teacher],
            ['Total exams', (r) => r.exams, undefined, true],
            ['Total participants', (r) => r.students, undefined, true],
          ]} />
      )}

      {tab === 'course' && (
        <Report<ExamRow> key={`course-${courseId}`} rows={courseId ? courseExams.rows : []} error={courseExams.error}
          name={`wasabi-exams-${course?.code ?? 'course'}`} title={course ? `Exams of ${course.code} – ${course.name}` : 'Exams of one course'}
          placeholder="Filter by term or section, e.g. “1/2026 Sec A”" empty={courseId ? 'This course has no exams yet.' : 'Choose a course above.'}
          filterText={(r) => `${r.term} ${r.section}`} onOpen={(r) => openExam(r.examId)}
          picker={
            <SearchPick<CourseRow> items={courseList} id={courseId} chosen={course} onPick={setCourseId} loading={!courses.rows}
              getId={(c) => c.courseId} label={(c) => `${c.code} – ${c.name}`} sub={(c) => c.teacher}
              search={(c) => `${c.code} ${c.name} ${c.teacher}`}
              placeholder="Search a course by ID, name or teacher, e.g. “CS101” or “Dragon”" />
          }
          cols={[
            ['Exam title', (r) => r.title, (r) => <span className="dt-title">{r.title}</span>],
            ['Term', (r) => r.term],
            ['Exam date', (r) => dateCell(r.date) || 'not set', (r) => dateCell(r.date) || <span className="dt-small">not set</span>],
            ['Section', (r) => r.section],
            ['Participants / students', (r) => `${r.handedIn} / ${r.students}`, handed, true],
            ['Exam status', (r) => r.status, statusBadge],
          ]} />
      )}

      {tab === 'exams' && (
        <Report<ExamRow> key="exams" rows={allExams.rows} error={allExams.error} name="wasabi-exams" title="All exams report"
          placeholder="Filter by course, term, teacher, section or status, e.g. “CS101 Sec A finished”" empty="No exams yet."
          filterText={(r) => `${r.code ?? ''} ${r.courseName ?? ''} ${r.term} ${r.teacher} ${r.section} ${r.status}`}
          onOpen={(r) => openExam(r.examId)}
          cols={[
            ['Exam title', (r) => r.title, (r) => <span className="dt-title">{r.title}</span>],
            ['Course', (r) => r.code ?? '', (r) => code(r.code)],
            ['Teacher', (r) => r.teacher],
            ['Term', (r) => r.term],
            ['Exam date', (r) => dateCell(r.date) || 'not set', (r) => dateCell(r.date) || <span className="dt-small">not set</span>],
            ['Section', (r) => r.section],
            ['Participants / students', (r) => `${r.handedIn} / ${r.students}`, handed, true],
            ['Exam status', (r) => r.status, statusBadge],
          ]} />
      )}

      {tab === 'exam' && (
        <Report<ResultRow> key={`exam-${examId}`} rows={examId ? results.rows : []} error={results.error}
          name={`wasabi-results-${exam?.code ?? 'exam'}`}
          title={exam ? `${exam.title}${exam.code ? ` (${exam.code})` : ''} · results` : 'Exam results'}
          placeholder="Filter by section, e.g. “Sec A”" empty={examId ? 'Nobody sits this exam yet.' : 'Choose an exam above.'}
          filterText={(r) => r.section}
          picker={
            <SearchPick<ExamRow> items={examList} id={examId} chosen={exam} onPick={setExamId} loading={!allExams.rows}
              getId={(e) => e.examId} label={(e) => `${e.code ?? '—'} · ${e.title}`} sub={(e) => `${dateCell(e.date) || 'no date'} · ${e.status}`}
              search={(e) => `${e.code ?? ''} ${e.courseName ?? ''} ${e.title} ${e.teacher} ${e.status}`}
              placeholder="Search an exam by course, title or teacher, e.g. “CS101 Final”" />
          }
          cols={[
            ['Student ID', (r) => r.studentNo ?? '', (r) => <span className="font-mono">{r.studentNo || <span className="dt-small">—</span>}</span>],
            ['Student name', (r) => r.name, (r) => <span className="dt-title">{r.name}</span>],
            ['Course - section', (r) => `${r.code ?? '—'} - ${r.section}`],
            ['Final score / full mark', (r) => (r.score == null ? '' : `${r.score} / ${r.max ?? '?'}`),
              (r) => (r.score == null ? <span className="dt-small">—</span> : <>{r.score}<span className="dt-small"> / {r.max ?? '?'}</span></>), true],
            ['Submitted time', (r) => (r.submittedAt ? dateCell(r.submittedAt) : r.state),
              (r) => (r.submittedAt ? dateCell(r.submittedAt) : <span className={`badge ${r.state === 'absent' ? '' : 'badge-warn'}`}>{r.state}</span>)],
            ['Time taken', took],
            ['Violations', violations, (r) => <span className={r.serious ? 'text-red-400' : r.warnings ? 'text-amber-300' : ''}>{violations(r)}</span>, true],
          ]} />
      )}
      {tab === 'people' && (
        <Report<PersonRow> key={`people-${role}`} rows={people.rows} error={people.error}
          name={`wasabi-${role}s`} title={role === 'student' ? 'Students' : role === 'teacher' ? 'Teachers' : 'Platform admins'}
          placeholder={role === 'student' ? 'Filter by name, email, student ID or status' : role === 'teacher' ? 'Filter by name, email, status or approval' : 'Filter by name, email or status'}
          empty="Nobody here yet."
          filterText={(r) => `${r.name} ${r.email} ${r.student_no ?? ''} ${personStatus(r)} ${r.role === 'teacher' ? approval(r) : ''}`}
          picker={
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Who">
              {([['student', 'Students'], ['teacher', 'Teachers'], ['admin', 'Admins']] as const).map(([k, label]) => (
                <button key={k} type="button" aria-pressed={role === k} onClick={() => setRole(k)} className="chip-filter">{label}</button>
              ))}
            </div>
          }
          cols={[
            ...(role === 'student' ? [['Student ID', (r: PersonRow) => r.student_no ?? '', (r: PersonRow) => <span className="font-mono">{r.student_no || <span className="dt-small">—</span>}</span>] as RCol<PersonRow>] : []),
            ['Name', (r) => r.name, (r) => <span className="dt-title">{r.name}</span>],
            ['Email', (r) => r.email],
            ['Status', personStatus],
            ...(role === 'teacher' ? [['Approval', approval] as RCol<PersonRow>, ['Courses', (r: PersonRow) => Number(r.courses ?? 0), undefined, true] as RCol<PersonRow>] : []),
            ...(role === 'student' ? [['Courses joined', (r: PersonRow) => Number(r.joined_courses ?? 0), undefined, true] as RCol<PersonRow>,
              ['Exams handed in', (r: PersonRow) => Number(r.exams_taken ?? 0), undefined, true] as RCol<PersonRow>] : []),
            ['Joined', (r) => dateCell(r.created_at).slice(0, 10)],
          ]} />
      )}
    </main>
  );
}
