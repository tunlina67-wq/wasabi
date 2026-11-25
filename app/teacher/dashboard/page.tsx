'use client';
// app/teacher/dashboard/page.tsx
// One tab for the teacher's OWN (individual) teaching and one tab per school they belong to. Courses, exams and
// "create" forms always belong to the open tab, so the individual part and school parts are never mixed.
// Two cards work as views: Exams (default: the exams running and coming up) and Courses (search, new course, the
// course list, and a Students card for the student list).
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import SectionPicker from '@/components/SectionPicker';
import TeacherIdChip from '@/components/TeacherIdChip';
import { MODE_LABEL, type ExamMode } from '@/utils/examRules';
import { examPhase, PHASE_BADGE } from '@/utils/examPhase';

type Exam = {
  id: string; title: string; status: 'draft' | 'published' | 'closed'; duration_minutes: number;
  start_time: string | null; end_time: string | null; created_at: string; mode: ExamMode; course_code: string | null;
  org_id: string | null; is_practice: number; section_name: string | null; batch_name: string | null;
};
type Course = {
  section_only?: number | boolean; my_sections?: string | null;
  id: string; code: string; name: string; semester: string; student_count: number; exam_count: number;
  org_id: string | null; org_name: string | null; active_batch: string | null; pending_requests?: number;
};
type PlanInfo = { name: string; modes: string[]; advanced_rules: boolean; ends_at?: string | null };
type School = { id: string; name: string; status: string; orgStatus: string; isAdmin: boolean; isTeacher: boolean; plan: PlanInfo | null };
type Account = {
  id: string; publicCode?: string | null; verification: { status: string } | null; plan: PlanInfo; usage: { courses: number; exams: number }; schools: School[];
};

const fmt = (d: string | null) => (d ? new Date(d).toLocaleString() : '—');

// "School X invites you as teacher": accept (you join; its courses get their own tab) or decline
function InviteCard({ school, onDone }: { school: School; onDone: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const roles = [school.isAdmin && 'school admin', school.isTeacher && 'teacher'].filter(Boolean).join(' and ');
  async function answer(action: 'accept' | 'decline') {
    setBusy(true); setErr(null);
    const r = await fetch(`/api/schools/${school.id}/invitation`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.ok) onDone(d.message); else setErr(d.error ?? 'Could not answer');
  }
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-500/50 px-4 py-3" style={{ background: 'rgb(37 99 235 / 0.08)' }}>
      <span className="min-w-0 text-sm">
        🏫 <b className="text-slate-100">{school.name}</b> invites you to join as <b>{roles}</b>.
        <span className="block text-xs text-slate-400">If you accept, its courses get their own tab here and use the school&apos;s plan. Your own courses and plan stay as they are.</span>
        {err && <span className="block text-xs text-red-400">{err}</span>}
      </span>
      <span className="flex gap-2">
        <button disabled={busy} onClick={() => answer('decline')} className="btn">Decline</button>
        <button disabled={busy} onClick={() => answer('accept')} className="auth-button mt-0 w-auto px-4">Accept</button>
      </span>
    </div>
  );
}

export default function TeacherDashboard() {
  const router = useRouter();
  const [exams, setExams] = useState<Exam[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [account, setAccount] = useState<Account | null>(null);
  const [inviteMsg, setInviteMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [space, setSpace] = useState<string>('personal'); // 'personal' or a school id
  const [courseSearch, setCourseSearch] = useState('');
  const [view, setView] = useState<'exams' | 'courses'>('exams');

  // "new course" form, shown only when asked for
  const [adding, setAdding] = useState(false);
  const [cCode, setCCode] = useState('');
  const [cName, setCName] = useState('');
  const [cSemester, setCSemester] = useState('');
  const [cSections, setCSections] = useState('A');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [re, rc, ra] = await Promise.all([fetch('/api/teacher/exams'), fetch('/api/teacher/courses'), fetch('/api/teacher/account', { cache: 'no-store' })]);
      if (re.status === 401) { router.push('/login'); return; }
      if (re.ok) setExams(await re.json()); else setError((await re.json().catch(() => ({}))).error ?? 'Could not load exams');
      if (rc.ok) setCourses(await rc.json());
      if (ra.ok) setAccount(await ra.json());
    } catch {
      setError('Could not reach the server.');
    } finally {
      setLoading(false);
    }
  }, [router]);
  useEffect(() => { load(); }, [load]);

  // remember the open tab in the address (?space=…) so a refresh keeps it
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const s = q.get('space');
    if (s) setSpace(s);
    if (q.get('view') === 'courses') setView('courses');
  }, []);
  function openView(v: 'exams' | 'courses') {
    setView(v);
    if (v === 'exams') setAdding(false);
    const u = new URL(window.location.href);
    if (v === 'courses') u.searchParams.set('view', 'courses'); else u.searchParams.delete('view');
    window.history.replaceState(null, '', u.toString());
  }
  function openSpace(s: string) {
    setSpace(s);
    setAdding(false);
    const u = new URL(window.location.href);
    u.searchParams.set('space', s);
    window.history.replaceState(null, '', u.toString());
  }

  const schools = (account?.schools ?? []).filter((s) => s.status === 'active');
  const school = space === 'personal' ? null : schools.find((s) => s.id === space) ?? null;
  const verified = account?.verification?.status === 'approved';
  const canTeachHere = school ? school.isTeacher && school.orgStatus === 'active' && !!school.plan : verified;

  const inSpace = <T extends { org_id: string | null }>(x: T) => (school ? x.org_id === school.id : !x.org_id);
  const spaceCourses = courses.filter(inSpace);
  const shownCourses = spaceCourses.filter((c) => `${c.code} ${c.name} ${c.semester}`.toLowerCase().includes(courseSearch.toLowerCase()));
  const spaceExams = exams.filter(inSpace).filter((x) => !x.is_practice);
  // the clock for Upcoming / Ongoing / Finished (moves on by itself, so an exam changes list when its time comes)
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const phaseOf = (x: Exam) => examPhase(x, now);
  const PHASE_ORDER = ['ongoing', 'upcoming', 'unscheduled'];
  const upcoming = spaceExams
    .filter((x) => PHASE_ORDER.includes(phaseOf(x)))
    .sort((a, b) => PHASE_ORDER.indexOf(phaseOf(a)) - PHASE_ORDER.indexOf(phaseOf(b))
      || (a.start_time ?? '9').localeCompare(b.start_time ?? '9'));
  const studentCount = spaceCourses.reduce((n, c) => n + Number(c.student_count), 0);

  async function createCourse(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const res = await fetch('/api/teacher/courses', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: cCode, name: cName, semester: cSemester, sections: cSections, orgId: school?.id }),
    });
    const data = await res.json();
    if (!res.ok) { setError(data.error ?? 'Could not create course'); return; }
    setCCode(''); setCName(''); setAdding(false);
    router.push(`/teacher/courses/${data.id}`); // straight into the new course
  }

  async function createPractice() {
    const res = await fetch('/api/teacher/practice', { method: 'POST' });
    const d = await res.json();
    if (res.ok) router.push(`/teacher/exams/${d.id}`); else setError(d.error ?? 'Could not create the practice exam');
  }

  const ExamLine = ({ x }: { x: Exam }) => (
    <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
      <div className="min-w-0">
        <Link href={`/teacher/exams/${x.id}`} className="font-medium text-slate-100 hover:text-blue-300">{x.title}</Link>
        <p className="text-xs text-slate-400">{x.course_code}{x.section_name ? ` · section ${x.section_name}` : ''} · {fmt(x.start_time)} · {x.duration_minutes} min</p>
      </div>
      <span className="flex items-center gap-1.5">
        <span className="badge">{MODE_LABEL[x.mode]}</span>
        <span className={`badge ${PHASE_BADGE[phaseOf(x)].cls}`} title={`Status: ${x.status}`}>{PHASE_BADGE[phaseOf(x)].text}</span>
      </span>
    </li>
  );

  return (
    <main className="page">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Teacher dashboard</h1>
          <p className="page-sub">Your courses, then everything inside them: terms, sections, exams, students and grades.</p>
          <div className="mt-2"><TeacherIdChip /></div>
        </div>
        <span className="flex gap-2">
          {account && <Link href={`/t/${encodeURIComponent(account.publicCode ?? account.id)}`} className="btn" title="What students see when they look you up">My public page</Link>}
          {!school && <button onClick={createPractice} className="btn">Try the practice exam</button>}
        </span>
      </div>

      {/* a school admin invited me: I decide whether to join */}
      {(account?.schools ?? []).filter((s) => s.status === 'invited').map((s) => (
        <InviteCard key={s.id} school={s} onDone={(text) => { setInviteMsg(text); load(); }} />
      ))}
      {inviteMsg && <p className="mb-4 rounded-lg border px-3 py-2 text-sm text-green-400">{inviteMsg}</p>}

      {/* tabs: my own part | each school */}
      <nav className="mb-6 flex gap-1 overflow-x-auto border-b" aria-label="Where you teach">
        {[{ id: 'personal', label: 'My own courses' }, ...schools.map((s) => ({ id: s.id, label: s.name }))].map((t) => (
          <button key={t.id} onClick={() => openSpace(t.id)} aria-current={space === t.id ? 'page' : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${space === t.id ? 'border-blue-500 text-white' : 'border-transparent text-slate-400 hover:text-white'}`}>
            {t.label}
          </button>
        ))}
      </nav>

      {/* only when there is something to know or do here: verify the account, or this school's status */}
      {account && (school || !verified) && (
        <div className={`mb-6 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-sm ${canTeachHere ? '' : 'border-amber-500/60'}`} style={{ background: 'var(--surface)' }}>
          {!school && account.verification?.status !== 'pending' && (
            <p><b>Verify your teacher account</b> to create your own courses and exams.</p>
          )}
          {!school && account.verification?.status === 'pending' && <p className="text-amber-300">Your teacher verification is waiting for approval.</p>}
          {school && (
            <p>
              <b>{school.name}</b>{school.plan ? '' : ' · no active plan (read-only)'}
              {' · you are '}{[school.isAdmin && 'school admin', school.isTeacher && 'teacher'].filter(Boolean).join(' + ')}
            </p>
          )}
          <span className="flex gap-2">
            {!school && account.verification?.status !== 'pending' && <Link href="/teacher/account" className="auth-button w-auto px-4 py-1.5">Verify now</Link>}
            {school?.isAdmin && <Link href={`/teacher/school/${school.id}`} className="btn">Manage school →</Link>}
          </span>
        </div>
      )}
      {school && !school.isTeacher && <p className="mb-6 text-sm text-slate-400">You are not a teacher in this school, so you cannot create courses here. Manage the school’s courses on the school page.</p>}

      {/* two cards: each opens its view */}
      <div className="mb-6 grid grid-cols-2 gap-3" role="tablist" aria-label="Dashboard">
        {([
          ['courses', spaceCourses.length, 'courses', ''],
          ['exams', upcoming.length, 'exams coming up', 'text-green-400'],
        ] as const).map(([k, n, label, cls]) => (
          <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => openView(k)}
            className={`stat text-left transition hover:border-blue-500/60 ${view === k ? 'border-blue-500 ring-1 ring-blue-500/50' : ''}`}>
            <div className={`stat-value ${cls}`}>{n}</div>
            <div className="stat-label">{label} {view === k ? '▾' : '→'}</div>
          </button>
        ))}
      </div>
      {error && <p className="mb-4 text-sm text-red-400">{error}</p>}

      {/* ===== Exams: running and coming up ===== */}
      {view === 'exams' && (
        <section className="rounded-lg border p-0" role="tabpanel">
          <h2 className="border-b px-4 py-3 font-semibold">Coming up</h2>
          {loading ? <p className="px-4 py-6 text-sm text-slate-400">Loading…</p>
            : upcoming.length ? <ul className="divide-y">{upcoming.map((x) => <ExamLine key={x.id} x={x} />)}</ul>
            : <p className="px-4 py-6 text-sm text-slate-400">No exams running or coming up. Add exams from inside a course.</p>}
        </section>
      )}

      {/* ===== Courses: search, new course, students, the course list ===== */}
      {view === 'courses' && (<div role="tabpanel">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{school ? `${school.name} courses` : 'My own courses'}</h2>
          <span className="flex flex-wrap gap-2">
            <input className="auth-input mt-0 max-w-56" placeholder="Search courses" value={courseSearch} onChange={(e) => setCourseSearch(e.target.value)} aria-label="Search courses" />
            {canTeachHere && !adding && <button onClick={() => setAdding(true)} className="auth-button w-auto px-4">+ New course</button>}
          </span>
        </div>

        {adding && (
          <form onSubmit={createCourse} className="card mb-4 grid gap-3 sm:grid-cols-[120px_minmax(0,1fr)_130px] sm:items-end">
            <label><span className="text-sm">Code</span><input className="auth-input" placeholder="CS101" value={cCode} onChange={(e) => setCCode(e.target.value)} required maxLength={20} autoFocus /></label>
            <label><span className="text-sm">Course name</span><input className="auth-input" placeholder="Introduction to programming" value={cName} onChange={(e) => setCName(e.target.value)} required maxLength={255} /></label>
            <label><span className="text-sm">First term</span><input className="auth-input" placeholder="1/2026" value={cSemester} onChange={(e) => setCSemester(e.target.value)} maxLength={20} /></label>
            <div className="sm:col-span-2"><span className="text-sm">Sections</span><div className="mt-1"><SectionPicker value={cSections} onChange={setCSections} /></div></div>
            <span className="flex gap-2 sm:justify-end">
              <button type="button" onClick={() => setAdding(false)} className="btn">Cancel</button>
              <button className="auth-button w-auto px-4">Create</button>
            </span>
          </form>
        )}

        {/* the student list (every student of these courses, by course and section) */}
        <Link href={`/teacher/students?space=${encodeURIComponent(space)}`} title="See every student, by course and section"
          className="group mb-4 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 transition hover:border-blue-500/60" style={{ background: 'var(--surface)' }}>
          <span className="flex items-center gap-3">
            <span className="text-2xl">👥</span>
            <span>
              <span className="block font-semibold text-slate-100">Students</span>
              <span className="block text-xs text-slate-400">{studentCount} student{studentCount === 1 ? '' : 's'} in {spaceCourses.length} course{spaceCourses.length === 1 ? '' : 's'} · see the full list</span>
            </span>
          </span>
          <span className="text-blue-400 transition group-hover:translate-x-0.5">→</span>
        </Link>

        {loading ? <p className="text-sm text-slate-400">Loading…</p> : shownCourses.length === 0 ? (
          <p className="rounded-xl border border-dashed p-8 text-center text-sm text-slate-400">
            {spaceCourses.length ? 'No course matches.' : canTeachHere ? 'No courses yet. Create your first one.' : 'No courses here.'}
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {shownCourses.map((c) => {
              const pending = Number(c.pending_requests ?? 0);
              return (
                <Link key={c.id} href={`/teacher/courses/${c.id}`}
                  className={`group flex items-center justify-between gap-3 rounded-xl border px-4 py-3 transition hover:border-blue-500/60 hover:bg-white/[0.02] ${pending ? 'border-amber-500/50' : ''}`}
                  style={{ background: 'var(--surface)' }}>
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold uppercase tracking-wider text-blue-400">{c.code}{c.active_batch ? ` · ${c.active_batch}` : ''}</span>
                    <span className="block truncate font-semibold text-slate-100 group-hover:text-white">{c.name}</span>
                    <span className="block text-xs text-slate-400">{c.student_count} students · {c.exam_count} exams
                      {c.my_sections && <span className="badge badge-info ml-1.5">{Number(c.section_only) ? 'you teach' : 'you also teach'} section {c.my_sections}</span>}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {pending > 0 && <span className="badge badge-warn">{pending} waiting</span>}
                    <span className="text-blue-400 transition group-hover:translate-x-0.5">→</span>
                  </span>
                </Link>
              );
            })}
          </div>
        )}
      </div>)}
    </main>
  );
}
