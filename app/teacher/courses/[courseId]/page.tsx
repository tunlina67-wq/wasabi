'use client';
// app/teacher/courses/[courseId]/page.tsx
// Everything about one course: details, batches (runs of the course) and their sections, invite links, the course's
// student list (CSV), join requests, students by section, and the gradebook (CSV).
// Open to the course's teacher, a school admin of its school, and platform admins.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { CourseReport } from '@/components/TeacherReports';
import JoinRequests from '@/components/JoinRequests';
import { downloadCsv, toCsv } from '@/utils/csvExport';
import { siteUrl } from '@/utils/siteUrl';
import ShareLink from '@/components/ShareLink';
import { MODE_LABEL, PICKABLE_MODES, type ExamMode } from '@/utils/examRules';
import { examPhase, PHASE_BADGE } from '@/utils/examPhase';
import { followEnd } from '@/utils/localInput';
import GradeBook from '@/components/GradeBook';

type Batch = { id: string; name: string; starts_on: string | null; ends_on: string | null; status: 'planned' | 'active' | 'ended'; students: number; exams: number; listed?: number; record_downloaded_at?: string | null };
type Section = { id: string; batch_id: string; name: string; students: number; teacher_id?: string | null; teacher_name?: string | null };
type Student = { id: string; name: string; account_name?: string; email: string; batch_id: string | null; section_id: string | null; student_no: string | null };
type Invite = { id: number; code: string; batch_id: string | null; section_id: string | null; auto_approve: 'none' | 'list' | 'members'; active: number; expires_at: string | null; uses: number };
type Course = {
  id: string; code: string; name: string; semester: string; description: string | null; orgId: string | null; orgName: string | null;
  teacherName: string; access: 'owner' | 'section_teacher' | 'school_admin' | 'platform_admin';
  schoolTeachers?: { id: string; name: string }[]; meId?: string; teacherId?: string;
  batches: Batch[]; sections: Section[]; students: Student[]; invites: Invite[]; roster: { listed: number; joined: number };
  exams: CourseExam[]; allowedModes: string[]; canTeach: boolean; planNote: string | null; pendingRequests: number;
  // a big course (students took its exams, or many students) is deleted only after a platform admin approves
  size?: { attempts: number; students: number; big: boolean }; deleteRequest?: { at: string; reason: string | null } | null;
};
type CourseExam = {
  id: string; title: string; status: 'draft' | 'published' | 'closed'; mode: string; start_time: string | null; end_time: string | null;
  duration_minutes: number; batch_id: string | null; section_ids: string[]; attempts: number; questions: number;
};
type Tab = 'overview' | 'exams' | 'students' | 'grades' | 'settings';
// the Students tab has three parts: who is in the course, the list of who you expect, and join requests + invite links
type StudentsPart = 'members' | 'list' | 'requests';
const TABS: { id: Tab; label: string; icon: string[] }[] = [
  { id: 'overview', label: 'Overview', icon: ['M3 3h7v9H3z', 'M14 3h7v5h-7z', 'M14 12h7v9h-7z', 'M3 16h7v5H3z'] },
  { id: 'exams', label: 'Exams', icon: ['M9 3h6a1 1 0 0 1 1 1v1H8V4a1 1 0 0 1 1-1z', 'M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2', 'M9 12h6', 'M9 16h4'] },
  { id: 'students', label: 'Students', icon: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M22 21v-2a4 4 0 0 0-3-3.87', 'M16 3.13a4 4 0 0 1 0 7.75'] },
  { id: 'grades', label: 'Grades', icon: ['M22 10 12 5 2 10l10 5 10-5z', 'M6 12v5c3 2 9 2 12 0v-5'] },
  { id: 'settings', label: 'Edit course', icon: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'] },
];
// old addresses (?tab=structure / invites / list) still open the right place
const OLD_TAB: Record<string, [Tab, StudentsPart?]> = { structure: ['settings'], invites: ['students', 'requests'], list: ['students', 'list'] };
const TabIcon = ({ d }: { d: readonly string[] | string[] }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {d.map((x) => <path key={x} d={x} />)}
  </svg>
);
type Person = { id: string; name: string; email: string };

const day = (s: string | null) => (s ? new Date(s).toLocaleDateString() : '');
const APPROVAL: Record<string, string> = {
  none: 'Teacher approves every request',
  list: 'Auto-approve students on my list',
  members: 'Auto-approve every student of the school',
};

export default function CoursePage() {
  const { courseId } = useParams<{ courseId: string }>();
  const router = useRouter();
  const [course, setCourse] = useState<Course | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTabState] = useState<Tab>('overview');
  const [openForm, setOpenForm] = useState<'add' | 'edit' | null>(null); // a form to show open when the tab opens
  const [part, setPartState] = useState<StudentsPart>('members');
  const [addTick, setAddTick] = useState(0); // each press of Add exam opens a fresh form
  const setPart = (x: StudentsPart) => {
    setPartState(x);
    const u = new URL(window.location.href);
    if (x === 'members') u.searchParams.delete('part'); else u.searchParams.set('part', x);
    window.history.replaceState(null, '', u.toString());
  };
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const t = sp.get('tab');
    if (t && TABS.some((x) => x.id === t)) setTabState(t as Tab);
    else if (t && OLD_TAB[t]) { setTabState(OLD_TAB[t][0]); if (OLD_TAB[t][1]) setPart(OLD_TAB[t][1]!); }
    const pt = sp.get('part');
    if (pt === 'members' || pt === 'list' || pt === 'requests') setPart(pt);
    if (sp.get('add') === '1') setOpenForm('add');
    if (sp.get('edit') === '1') setOpenForm('edit');
  }, []);
  function go(t: Tab, form: 'add' | 'edit' | null = null, studentsPart?: StudentsPart) {
    setOpenForm(form);
    setTab(t);
    if (studentsPart) setPart(studentsPart);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function setTab(t: Tab) {
    setTabState(t);
    const u = new URL(window.location.href);
    u.searchParams.set('tab', t);
    if (t !== 'students') u.searchParams.delete('part');
    window.history.replaceState(null, '', u.toString());
  }

  // students panel
  const [batchFilter, setBatchFilter] = useState<string>('');
  const [sectionFilter, setSectionFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [moveFor, setMoveFor] = useState<Student[] | null>(null); // "move to another course" dialog
  const [allStudents, setAllStudents] = useState<Person[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [addSearch, setAddSearch] = useState('');
  const [addPicked, setAddPicked] = useState<string[]>([]);
  const [addSection, setAddSection] = useState('');

  const load = useCallback(async () => {
    const res = await fetch(`/api/teacher/courses/${courseId}`, { cache: 'no-store' });
    if (res.status === 401) { router.push('/login'); return; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.error ?? 'Could not load course'); return; }
    setCourse(data); setError("");
    setBatchFilter((b) => b || data.batches.find((x: Batch) => x.status === 'active')?.id || '');
  }, [courseId, router]);
  useEffect(() => { load(); }, [load]);

  async function call(url: string, method: string, body?: object, okText = 'Saved.') {
    setBusy(true); setNotice(null);
    const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    setNotice(res.ok ? { ok: true, text: d.message ?? okText } : { ok: false, text: d.error ?? 'Not saved' });
    if (res.ok) await load();
    return { ok: res.ok, data: d };
  }
  const structure = (body: object, okText?: string) => call(`/api/teacher/courses/${courseId}/structure`, 'POST', body, okText);

  const sectionsOf = useCallback((batchId: string) => (course?.sections ?? []).filter((s) => s.batch_id === batchId), [course]);
  const sectionName = (id: string | null) => course?.sections.find((s) => s.id === id)?.name ?? '';
  const batchName = (id: string | null) => course?.batches.find((b) => b.id === id)?.name ?? '';

  const shownStudents = useMemo(() => (course?.students ?? []).filter((s) =>
    (!batchFilter || s.batch_id === batchFilter) &&
    (!sectionFilter || (sectionFilter === 'none' ? !s.section_id : s.section_id === sectionFilter)) &&
    `${s.name} ${s.account_name ?? ''} ${s.email} ${s.student_no ?? ''}`.toLowerCase().includes(search.toLowerCase())), [course, batchFilter, sectionFilter, search]);

  if (!course) {
    return <main className="page">{error ? <p className="text-red-500">{error}</p> : <p className="opacity-70">Loading…</p>}</main>;
  }
  const active = course.batches.find((b) => b.status === 'active') ?? null;
  const inCourse = new Set(course.students.map((s) => s.id));
  const candidates = allStudents.filter((s) => !inCourse.has(s.id) && `${s.name} ${s.email}`.toLowerCase().includes(addSearch.toLowerCase()));
  const site = siteUrl(); // the website's own address when it runs there

  return (
    <main className="page space-y-6">
      <div>
        <Link href={course.access === 'platform_admin' ? '/admin/courses' : course.orgId ? `/teacher/dashboard?space=${course.orgId}` : '/teacher/dashboard'}
          className="text-sm underline">← {course.access === 'platform_admin' ? 'All courses' : 'Dashboard'}</Link>
        <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">Course{active ? ` · running: ${active.name}` : ''}</p>
            <h1 className="page-title">{course.code} – {course.name}</h1>
            {course.description && <p className="page-sub">{course.description}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {course.access !== 'owner' && (
              <span className="badge badge-warn">{course.access === 'platform_admin' ? 'Platform admin view' : course.access === 'section_teacher'
                ? `You teach section ${course.sections.filter((x) => x.teacher_id === course.meId).map((x) => x.name).join(', ') || '—'}` : 'School admin view'} · course teacher: {course.teacherName}</span>
            )}
            <CourseReport courseId={courseId} code={course.code} name={course.name} />
            <button onClick={() => go('settings', 'edit')} className="btn">✏️ Edit course</button>
            {/* the one Add exam button: opens the Exams tab with the new-exam form (again after a Cancel) */}
            {course.canTeach && <button onClick={() => { setAddTick((n) => n + 1); go('exams', 'add'); }} className="auth-button w-auto px-4">+ Add exam</button>}
          </div>
        </div>
      </div>

      <nav className="course-tabs" aria-label="Course">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined} className="course-tab">
            <TabIcon d={t.icon} />
            <span>{t.label}</span>
            {t.id === 'students' && course.pendingRequests > 0 && <span className="course-tab-alert" title="Join requests waiting">{course.pendingRequests}</span>}
            {t.id === 'exams' && course.exams.length > 0 && <span className="course-tab-num">{course.exams.length}</span>}
          </button>
        ))}
      </nav>
      {error && <p className="text-sm text-red-400">{error}</p>}
      {notice && <div role="alert" className={`rounded-lg border p-3 text-sm ${notice.ok ? 'border-green-600/50 text-green-400' : 'border-red-600/50 text-red-400'}`}>{notice.text}</div>}

      {tab === 'overview' && <CourseOverview course={course} go={go} />}

      {tab === 'exams' && <ExamsTab key={openForm === 'add' ? `adding-${addTick}` : 'list'} startAdding={openForm === 'add'} course={course} onCreated={(id) => router.push(`/teacher/exams/${id}`)}
        onAddSection={(batchId, name) => structure({ action: 'add_section', batchId, name }, `Section ${name} added.`)} />}

      {tab === 'settings' && <CourseDetails course={course} busy={busy} structure={structure}
        onSave={(f) => call(`/api/teacher/courses/${courseId}`, 'PATCH', f, 'Course saved.')}
        onAskDelete={(reason) => call(`/api/teacher/courses/${courseId}`, 'PATCH', reason === null ? { action: 'cancel_delete' } : { action: 'request_delete', reason })}
        onDelete={async (force) => {
          const r = await call(`/api/teacher/courses/${courseId}${force ? '?force=1' : ''}`, 'DELETE', undefined, 'Course deleted.');
          if (r.ok) router.push(course.access === 'platform_admin' ? '/admin/courses' : '/teacher/dashboard');
        }} />}

      {/* ---------- terms & sections (part of Edit course) ---------- */}
      {tab === 'settings' && <section className="rounded-xl border p-4" style={{ background: 'var(--surface)' }}>
        <h2 className="text-lg font-semibold">Terms &amp; sections</h2>
        <p className="text-sm opacity-70">
          A term is one run of the course with its dates (e.g. &quot;1/2026&quot;). Start a new term for the next run; the old one keeps its
          students and results. Every term has sections (the classes, e.g. A, B); add more any time. New students join the running term.
        </p>
        <ul className="mt-3 space-y-3">
          {course.batches.map((b) => (
            <BatchCard key={b.id + b.status + b.name} b={b} sections={sectionsOf(b.id)} busy={busy} structure={structure} courseId={course.id} courseCode={course.code}
              teachers={course.orgId && course.access !== 'section_teacher' ? course.schoolTeachers ?? [] : null} courseTeacher={course.teacherName} courseTeacherId={course.teacherId} />
          ))}
        </ul>
        <AddBatch busy={busy} hasActive={!!active} onAdd={(f) => structure({ action: 'add_batch', ...f }, 'Batch added.')} />
      </section>}

      {/* ---------- invite links ---------- */}
      {tab === 'students' && <StudentsParts part={part} setPart={setPart} counts={{ members: course.students.length, toJoin: Math.max(0, course.roster.listed - course.roster.joined), requests: course.pendingRequests }} />}

      {tab === 'students' && part === 'requests' && <>
      <JoinRequests courseId={courseId} onAccepted={load} always />
      <section className="rounded-xl border p-4" style={{ background: 'var(--surface)' }}>
        <h2 className="text-lg font-semibold">Invite links</h2>
        <p className="text-sm opacity-70">
          Share a link; anyone with it can see the course page. {course.orgId
            ? 'Only students of the school can join a school course.'
            : 'Students who join are approved at once if their email is on your student list (below), otherwise you approve them.'}
        </p>
        <NewInvite course={course} busy={busy} onCreate={(f) => call(`/api/teacher/courses/${courseId}/invites`, 'POST', f, 'Link created. Share it below.')} />
        <ul className="mt-4 space-y-2">
          {course.invites.map((i) => {
            const url = `${site}/join/${i.code}`;
            const expired = i.expires_at && new Date(i.expires_at) < new Date();
            const forWhat = i.section_id ? `Section ${sectionName(i.section_id)}` : 'All sections';
            const term = i.batch_id ? batchName(i.batch_id) : course.batches.find((b) => b.status === 'active')?.name ?? 'the running term';
            return (
              <li key={i.id} className={`rounded-xl border p-3 text-sm ${!i.active || expired ? 'opacity-60' : ''}`} style={{ background: 'var(--surface-2)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <b className="text-slate-100">{course.code} – {course.name} · {forWhat} <span className="font-normal text-slate-400">({term})</span></b>
                  <span className="flex flex-wrap gap-1 text-xs">
                    <span className="badge">{APPROVAL[i.auto_approve]}</span>
                    <span className="badge">used {i.uses}×</span>
                    {i.expires_at && <span className={`badge ${expired ? 'badge-bad' : ''}`}>{expired ? 'expired' : 'expires'} {day(i.expires_at)}</span>}
                    {!i.active && <span className="badge badge-bad">OFF</span>}
                  </span>
                </div>
                <code className="mt-1 block break-all text-xs text-slate-400">{url}</code>
                {i.active && !expired && (
                  <div className="mt-2">
                    <ShareLink url={url} title={`Join ${course.code} – ${course.name}`}
                      text={`Join ${course.code} – ${course.name}${i.section_id ? ` (section ${sectionName(i.section_id)})` : ''} on WASABI:`} />
                  </div>
                )}
                <div className="mt-2 flex gap-3 text-xs">
                  <button disabled={busy} onClick={() => call(`/api/teacher/courses/${courseId}/invites`, 'PATCH', { id: i.id, active: !i.active }, i.active ? 'Link turned off.' : 'Link turned on.')} className="underline">
                    {i.active ? 'Turn off' : 'Turn on'}
                  </button>
                  <button disabled={busy} onClick={() => confirm('Delete this link? People who have it can no longer use it.') && call(`/api/teacher/courses/${courseId}/invites`, 'DELETE', { id: i.id }, 'Link deleted.')} className="text-red-500 underline">Delete</button>
                </div>
              </li>
            );
          })}
          {course.invites.length === 0 && <li className="text-sm opacity-70">No links yet: make one above.</li>}
        </ul>
      </section>
      <p className="text-sm text-slate-400">Expecting particular students? Put them on your <button onClick={() => setPart('list')} className="text-blue-300 hover:underline">expected list</button>: matching students then join by themselves.</p>
      </>}

      {/* ---------- the uploaded list: students still to join ---------- */}
      {tab === 'students' && part === 'list' && <StudentList courseId={courseId} course={course} busy={busy} setBusy={setBusy} setNotice={setNotice} reload={load} />}

      {tab === 'students' && part === 'members' && <>
      {/* ---------- students in the course ---------- */}
      <section className="rounded-xl border p-4" style={{ background: 'var(--surface)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Students in the course <span className="text-sm font-normal text-slate-400">({shownStudents.length} shown of {course.students.length})</span></h2>
          <button onClick={async () => {
            setShowAdd(!showAdd);
            if (!allStudents.length) {
              const res = await fetch(`/api/teacher/students?courseId=${courseId}`);
              if (res.ok) setAllStudents(await res.json());
            }
          }} className="rounded border px-3 py-1 text-sm">{showAdd ? 'Done' : 'Add students'}</button>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <select className="auth-input max-w-48" value={batchFilter} onChange={(e) => { setBatchFilter(e.target.value); setSectionFilter(''); }} aria-label="Batch">
            <option value="">All batches</option>
            {course.batches.map((b) => <option key={b.id} value={b.id}>{b.name}{b.status === 'active' ? ' (running)' : b.status === 'ended' ? ' (ended)' : ''}</option>)}
          </select>
          <label className="search-field max-w-sm">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input placeholder="Search name, nickname, email or ID" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search students" />
          </label>
        </div>
        {/* each section of the term, with how many students it has */}
        <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Section">
          {[{ id: '', name: 'All sections', n: (course.students.filter((s) => !batchFilter || s.batch_id === batchFilter)).length },
            ...(batchFilter ? sectionsOf(batchFilter) : course.sections).map((x) => ({ id: x.id, name: `Section ${x.name}`, n: course.students.filter((s) => s.section_id === x.id).length })),
            ...(course.students.some((s) => !s.section_id && (!batchFilter || s.batch_id === batchFilter)) ? [{ id: 'none', name: 'No section', n: course.students.filter((s) => !s.section_id && (!batchFilter || s.batch_id === batchFilter)).length }] : []),
          ].map((x) => (
            <button key={x.id || 'all'} onClick={() => setSectionFilter(x.id)} aria-pressed={sectionFilter === x.id} className="chip-filter">
              {x.name} <span className="chip-filter-n">{x.n}</span>
            </button>
          ))}
        </div>

        {showAdd && (
          <div className="mt-3 space-y-2 rounded border p-3">
            <input className="auth-input" placeholder={course.orgId ? 'Search the school’s students' : 'Search by name or email'} value={addSearch} onChange={(e) => setAddSearch(e.target.value)} />
            <div className="max-h-60 overflow-y-auto text-sm">
              {candidates.length === 0 ? <p className="opacity-70">No students to add.</p> : candidates.map((s) => (
                <label key={s.id} className="flex items-center gap-2 py-1">
                  <input type="checkbox" checked={addPicked.includes(s.id)}
                    onChange={(e) => setAddPicked(e.target.checked ? [...addPicked, s.id] : addPicked.filter((x) => x !== s.id))} />
                  {s.name} <span className="opacity-60">{s.email}</span>
                </label>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setAddPicked(candidates.map((s) => s.id))} className="rounded border px-3 py-1 text-sm">Select all shown</button>
              <select className="auth-input max-w-48" value={addSection} onChange={(e) => setAddSection(e.target.value)} aria-label="Into section">
                <option value="">{active ? `Into ${active.name}, no section` : 'No running batch'}</option>
                {active && sectionsOf(active.id).map((s) => <option key={s.id} value={s.id}>Into section {s.name}</option>)}
              </select>
              <button type="button" disabled={busy || !addPicked.length}
                onClick={async () => {
                  const r = await call(`/api/teacher/courses/${courseId}/students`, 'POST', { studentIds: addPicked, sectionId: addSection || undefined }, 'Students added.');
                  if (r.ok) setAddPicked([]);
                }} className="auth-button w-auto px-4">Add {addPicked.length} student(s)</button>
            </div>
          </div>
        )}

        {picked.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded border border-blue-600 p-2 text-sm">
            <span>{picked.length} selected:</span>
            <select className="auth-input max-w-48" defaultValue="" aria-label="Move to section"
              onChange={async (e) => {
                const v = e.target.value;
                if (!v) return;
                const r = await structure({ action: 'move_students', studentIds: picked, sectionId: v === 'none' ? null : v }, 'Students moved.');
                if (r.ok) setPicked([]);
                e.target.value = '';
              }}>
              <option value="">Move to section…</option>
              <option value="none">No section</option>
              {course.batches.filter((b) => b.status !== 'ended').map((b) => sectionsOf(b.id).map((s) => <option key={s.id} value={s.id}>{b.name} · {s.name}</option>))}
            </select>
            <button disabled={busy} onClick={() => setMoveFor(course.students.filter((x) => picked.includes(x.id)))} className="btn px-3 py-1 text-sm">Move to another course…</button>
            <button disabled={busy} onClick={async () => {
              if (!confirm(`Remove ${picked.length} student(s) from ${course.code}?`)) return;
              const r = await call(`/api/teacher/courses/${courseId}/students`, 'DELETE', { studentIds: picked }, 'Students removed.');
              if (r.ok) setPicked([]);
            }} className="rounded border border-red-500 px-3 py-1 text-red-500">Remove from course</button>
            <button onClick={() => setPicked([])} className="underline">Clear</button>
          </div>
        )}

        <div className="table-wrap mt-3">
          <table>
            <thead>
              <tr>
                <th><input type="checkbox" aria-label="Select all shown" checked={shownStudents.length > 0 && shownStudents.every((s) => picked.includes(s.id))}
                  onChange={(e) => setPicked(e.target.checked ? shownStudents.map((s) => s.id) : [])} /></th>
                <th>Name</th><th>Email</th><th>Student ID</th><th>Term</th><th>Section</th><th />
              </tr>
            </thead>
            <tbody>
              {shownStudents.map((s) => {
                const termOpen = course.batches.find((b) => b.id === s.batch_id)?.status !== 'ended';
                return (
                  <tr key={s.id}>
                    <td><input type="checkbox" aria-label={`Select ${s.name}`} checked={picked.includes(s.id)}
                      onChange={(e) => setPicked(e.target.checked ? [...picked, s.id] : picked.filter((x) => x !== s.id))} /></td>
                    <td className="font-medium text-slate-100">
                      <span className="inline-flex items-center gap-1.5">
                        {s.name}
                        <button className="text-xs text-slate-500 hover:text-blue-300" title="Name in this course (nickname)" aria-label={`Change ${s.name}'s name in this course`}
                          onClick={async () => {
                            const v = prompt(`Name of ${s.account_name ?? s.name} in ${course.code} (a nickname).\nLeave empty to use their account name.`, s.account_name && s.account_name !== s.name ? s.name : '');
                            if (v === null) return;
                            await call(`/api/teacher/courses/${courseId}/students`, 'PUT', { studentId: s.id, nickname: v }, 'Name saved.');
                          }}>✎</button>
                      </span>
                      {s.account_name && s.account_name !== s.name && <span className="block text-xs font-normal text-slate-500" title="The name on their WASABI account">account: {s.account_name}</span>}
                    </td>
                    <td className="text-xs text-slate-400">{s.email}</td>
                    <td className="font-mono text-xs">{s.student_no || <span className="text-slate-500">—</span>}</td>
                    <td className="text-xs">{batchName(s.batch_id) || '—'}</td>
                    <td>
                      {termOpen && s.batch_id ? (
                        <select className="auth-input mt-0 w-auto py-1 text-xs" value={s.section_id ?? 'none'} disabled={busy} aria-label={`Section of ${s.name}`}
                          onChange={(e) => structure({ action: 'move_students', studentIds: [s.id], sectionId: e.target.value === 'none' ? null : e.target.value }, `${s.name} moved.`)}>
                          <option value="none">No section</option>
                          {sectionsOf(s.batch_id).map((x) => <option key={x.id} value={x.id}>Section {x.name}</option>)}
                        </select>
                      ) : <span className="text-xs">{sectionName(s.section_id) || '—'}</span>}
                    </td>
                    <td className="whitespace-nowrap text-right">
                      <button onClick={() => setMoveFor([s])} className="btn px-2 py-0.5 text-xs" title="Move to another of your courses">Move…</button>
                      <button onClick={() => confirm(`Remove ${s.name} from ${course.code}? Their results of exams already taken are kept.`) && call(`/api/teacher/courses/${courseId}/students`, 'DELETE', { studentIds: [s.id] }, 'Student removed.')}
                        className="btn btn-danger ml-1 px-2 py-0.5 text-xs">Remove</button>
                    </td>
                  </tr>
                );
              })}
              {shownStudents.length === 0 && <tr><td colSpan={7} className="p-3 text-center opacity-70">No students here.</td></tr>}
            </tbody>
          </table>
        </div>
        {moveFor && (
          <MoveStudents courseId={courseId} course={course} students={moveFor} onClose={() => setMoveFor(null)}
            onDone={async (text) => { setMoveFor(null); setPicked([]); setNotice({ ok: true, text }); await load(); }} />
        )}
      </section>
      </>}

      {tab === 'grades' && <GradeBook courseId={courseId} />}
    </main>
  );
}

// ---------------------------------------------------------------- pieces

function StudentsParts({ part, setPart, counts }: { part: StudentsPart; setPart: (p: StudentsPart) => void; counts: { members: number; toJoin: number; requests: number } }) {
  const parts: { k: StudentsPart; label: string; n: number; hot?: boolean }[] = [
    { k: 'members', label: 'In the course', n: counts.members },
    { k: 'list', label: 'Expected list', n: counts.toJoin },
    { k: 'requests', label: 'Requests & links', n: counts.requests, hot: counts.requests > 0 },
  ];
  return (
    <div className="seg-tabs max-w-2xl" role="tablist" aria-label="Students" style={{ '--at': parts.findIndex((x) => x.k === part) } as React.CSSProperties}>
      <span className="seg-tabs-pill" aria-hidden />
      {parts.map((x) => (
        <button key={x.k} role="tab" aria-selected={part === x.k} onClick={() => setPart(x.k)} className="seg-tab">
          <span className="truncate">{x.label}</span>
          <span className={x.hot ? 'seg-tab-count' : 'seg-tab-num'} style={x.hot ? { background: '#f59e0b', color: '#1c1917' } : undefined}>{x.n}</span>
        </button>
      ))}
    </div>
  );
}

function CourseOverview({ course, go }: { course: Course; go: (t: Tab, form?: 'add' | 'edit' | null, part?: StudentsPart) => void }) {
  const running = course.batches.find((b) => b.status === 'active') ?? null;
  const sections = running ? course.sections.filter((x) => x.batch_id === running.id) : [];
  const [now] = useState(() => Date.now());
  const upcoming = course.exams.filter((e) => ['upcoming', 'ongoing', 'unscheduled'].includes(examPhase(e, now))).length;
  const drafts = course.exams.filter((e) => e.status === 'draft').length;
  const toJoin = Math.max(0, course.roster.listed - course.roster.joined);
  const tiles: { icon: string; title: string; text: string; onClick: () => void; badge?: string; hot?: boolean; primary?: boolean; hide?: boolean }[] = [
    { icon: '📝', title: 'Exams', text: `${course.exams.length} exam(s): ${upcoming} coming up, ${drafts} draft(s). Add, edit and search them.`, onClick: () => go('exams'), primary: true },
    { icon: '👥', title: 'Students', text: `${course.students.length} in the course · ${toJoin} expected still to join.`, onClick: () => go('students', null, 'members') },
    { icon: '📥', title: 'Join requests & links', text: course.pendingRequests ? 'Students are waiting for you to accept them.' : 'Nobody is waiting. Share an invite link.', onClick: () => go('students', null, 'requests'), badge: String(course.pendingRequests), hot: course.pendingRequests > 0 },
    { icon: '🎓', title: 'Grades', text: 'Each term’s exams: grades per exam and section, as CSV.', onClick: () => go('grades') },
  ];
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="stat"><div className="stat-value">{course.students.length}</div><div className="stat-label">students</div></div>
        <div className="stat"><div className="stat-value">{sections.length}</div><div className="stat-label">sections now</div></div>
        <div className="stat"><div className="stat-value text-green-400">{upcoming}</div><div className="stat-label">exams coming up</div></div>
        <div className="stat"><div className={`stat-value ${course.pendingRequests ? 'text-amber-400' : ''}`}>{course.pendingRequests}</div><div className="stat-label">join requests</div></div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {tiles.filter((t) => !t.hide).map((t) => (
          <button key={t.title} type="button" onClick={t.onClick}
            className={`overview-tile group ${t.primary ? 'overview-tile-primary' : ''} ${t.hot ? 'overview-tile-hot' : ''}`}>
            <span className="flex items-center justify-between">
              <span className="text-2xl">{t.icon}</span>
              {t.badge !== undefined && <span className={`badge ${t.hot ? 'badge-warn' : ''}`}>{t.badge}</span>}
            </span>
            <span className="mt-2 font-semibold text-slate-100 group-hover:text-white">{t.title} <span className="text-blue-400">→</span></span>
            <span className="mt-1 text-xs text-slate-400">{t.text}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const when = (s: string | null) => (s ? new Date(s).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'time not set');

// the clock for the Upcoming / Ongoing / Finished badges (moves on by itself)
function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), everyMs); return () => clearInterval(t); }, [everyMs]);
  return now;
}

function ExamRow({ e, sections, only = '' }: { e: CourseExam; sections: Section[]; only?: string }) {
  const now = useNow();
  const phase = PHASE_BADGE[examPhase(e, now)];
  const names = e.section_ids.map((id) => sections.find((x) => x.id === id)?.name).filter(Boolean) as string[];
  // with a section picked, Edit opens that section's paper (its own questions can be changed there)
  const onlyName = sections.find((x) => x.id === only)?.name;
  const editHref = `/teacher/exams/${e.id}${onlyName ? `?section=${only}` : ''}`;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-white/[0.02]">
      <div className="min-w-0">
        <Link href={`/teacher/exams/${e.id}`} className="font-medium text-slate-100 hover:text-blue-300">{e.title}</Link>
        <p className="text-xs text-slate-400">{when(e.start_time)} · {e.duration_minutes} min · {e.questions} questions{e.attempts ? ` · ${e.attempts} attempts` : ''}</p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="badge badge-info">{names.length ? `Section ${names.join(', ')}` : 'All sections'}</span>
        <span className="badge">{MODE_LABEL[e.mode as ExamMode] ?? e.mode}</span>
        <span className={`badge ${phase.cls}`} title={`Status: ${e.status}`}>{phase.text}</span>
        <Link href={editHref} className="btn px-2.5 py-0.5 text-xs">✏️ {onlyName && e.status === 'draft' ? `Edit for Section ${onlyName}` : 'Edit'}</Link>
        {e.status !== 'draft' && <Link href={`/teacher/exams/${e.id}/results`} className="btn px-2.5 py-0.5 text-xs">Results</Link>}
      </div>
    </li>
  );
}

function ExamsTab({ course, onCreated, onAddSection, startAdding = false }: {
  course: Course; onCreated: (id: string) => void; onAddSection: (batchId: string, name: string) => Promise<{ ok: boolean }>; startAdding?: boolean;
}) {
  const [adding, setAdding] = useState(startAdding && course.canTeach);
  const [newSection, setNewSection] = useState('');
  const [secFilter, setSecFilter] = useState<Record<string, string>>({}); // per term: '' = all sections, or a section id
  const [openBatch, setOpenBatch] = useState<string | null>(course.batches.find((b) => b.status === 'active')?.id ?? course.batches[0]?.id ?? null);
  const [q, setQ] = useState('');
  const [phase, setPhase] = useState<'all' | 'ongoing' | 'upcoming' | 'finished' | 'draft'>('all');
  const now = useNow();
  const phaseOf = (e: CourseExam) => { const p = examPhase(e, now); return p === 'unscheduled' ? 'upcoming' : p; };
  const fits = (e: CourseExam) => (phase === 'all' || phaseOf(e) === phase) && e.title.toLowerCase().includes(q.trim().toLowerCase());
  const filtering = phase !== 'all' || q.trim() !== '';
  const loose = course.exams.filter((e) => (!e.batch_id || !course.batches.some((b) => b.id === e.batch_id)) && fits(e));
  const PHASES = [['all', 'All'], ['ongoing', 'Ongoing'], ['upcoming', 'Upcoming'], ['finished', 'Finished'], ['draft', 'Drafts']] as const;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="search-field max-w-sm">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input placeholder="Search exams" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search exams" />
        </label>
      </div>
      {/* past, running, coming and drafts (saved papers that are not published yet) */}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
        {PHASES.map(([k, label]) => (
          <button key={k} onClick={() => setPhase(k)} aria-pressed={phase === k} className="chip-filter">
            {label} <span className="chip-filter-n">{k === 'all' ? course.exams.length : course.exams.filter((e) => phaseOf(e) === k).length}</span>
          </button>
        ))}
      </div>
      {!course.canTeach && course.planNote && <p className="rounded-lg border border-amber-500/50 p-3 text-sm text-amber-300">{course.planNote}</p>}
      {adding && <AddExam course={course} onCancel={() => setAdding(false)} onCreated={onCreated} />}

      {course.batches.map((b) => {
        const secs = course.sections.filter((x) => x.batch_id === b.id);
        const exams = course.exams.filter((e) => e.batch_id === b.id && fits(e));
        if (filtering && exams.length === 0) return null; // searching: only terms with a match
        const open = openBatch === b.id || (filtering && exams.length > 0);
        const only = secFilter[b.id] ?? '';
        // an exam for "all sections" belongs to every section; otherwise to the ones it names
        const shown = only ? exams.filter((e) => e.section_ids.length === 0 || e.section_ids.includes(only)) : exams;
        return (
          <section key={b.id} className="overflow-hidden rounded-xl border" style={{ background: 'var(--surface)' }}>
            <button onClick={() => setOpenBatch(open ? null : b.id)} aria-expanded={open}
              className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-white/[0.02]">
              <span className="flex items-center gap-2">
                <span className={`inline-block transition-transform ${open ? 'rotate-90' : ''}`}>▸</span>
                <b className="text-slate-100">{b.name}</b>
                <span className={`badge ${b.status === 'active' ? 'badge-ok' : b.status === 'planned' ? 'badge-info' : ''}`}>{b.status === 'active' ? 'running' : b.status}</span>
              </span>
              <span className="text-xs text-slate-400">{day(b.starts_on)}{b.ends_on ? ` → ${day(b.ends_on)}` : ''} · {secs.length} section{secs.length === 1 ? '' : 's'} · {exams.length} exam{exams.length === 1 ? '' : 's'} · {b.students} students</span>
            </button>
            {open && (
              <div className="border-t">
                {/* the classes of this term; more can be added any time */}
                <div className="flex flex-wrap items-center gap-1.5 px-4 py-3">
                  <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Sections</span>
                  {secs.length === 0 && <span className="text-sm text-slate-500">none yet</span>}
                  {secs.map((x) => <span key={x.id} className="badge">{x.name} · {x.students}</span>)}
                  {b.status !== 'ended' && (
                    <form className="ml-1 inline-flex gap-1" onSubmit={async (ev) => {
                      ev.preventDefault();
                      if (!newSection.trim()) return;
                      const r = await onAddSection(b.id, newSection.trim());
                      if (r.ok) setNewSection('');
                    }}>
                      <input className="auth-input mt-0 w-28 py-1 text-xs" placeholder="e.g. C" value={newSection} onChange={(ev) => setNewSection(ev.target.value)} maxLength={50} aria-label="New section name" />
                      <button className="btn px-2 py-1 text-xs" disabled={!newSection.trim()}>+ Add section</button>
                    </form>
                  )}
                </div>
                {secs.length > 1 && (
                  <div className="border-t px-4 py-2">
                    <div className="seg" role="group" aria-label="Show the exams of">
                      <button type="button" aria-pressed={!only} onClick={() => setSecFilter({ ...secFilter, [b.id]: '' })}>All sections</button>
                      {secs.map((x) => (
                        <button key={x.id} type="button" aria-pressed={only === x.id} onClick={() => setSecFilter({ ...secFilter, [b.id]: x.id })}>Section {x.name}</button>
                      ))}
                    </div>
                  </div>
                )}
                {shown.length ? <ul className="divide-y border-t">{shown.map((e) => <ExamRow key={e.id} e={e} sections={secs} only={only} />)}</ul>
                  : <p className="border-t px-4 py-4 text-sm text-slate-500">{only ? 'No exams for this section yet.' : 'No exams in this term yet.'}</p>}
              </div>
            )}
          </section>
        );
      })}
      {loose.length > 0 && (
        <section className="overflow-hidden rounded-xl border" style={{ background: 'var(--surface)' }}>
          <div className="px-4 pt-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Not in a term</div>
          <ul className="divide-y">{loose.map((e) => <ExamRow key={e.id} e={e} sections={course.sections} />)}</ul>
        </section>
      )}
      {course.batches.length === 0 && <p className="rounded-xl border border-dashed p-8 text-center text-sm text-slate-400">Start a term first (Terms &amp; sections).</p>}
    </div>
  );
}

function AddExam({ course, onCancel, onCreated }: { course: Course; onCancel: () => void; onCreated: (id: string) => void }) {
  const running = course.batches.find((b) => b.status === 'active') ?? null;
  const sections = running ? course.sections.filter((x) => x.batch_id === running.id) : [];
  const modes = PICKABLE_MODES;
  const [f, setF] = useState({
    title: '', all: true, picked: [] as string[], mode: (course.allowedModes[0] ?? 'light') as ExamMode,
    duration: '60', start: '', end: '', sets: 1, shuffleQuestions: true, shuffleOptions: true,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!f.all && f.picked.length === 0) { setError('Tick at least one section, or choose all sections'); return; }
    setBusy(true); setError(null);
    const r = await fetch('/api/teacher/exams', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        courseId: course.id, sectionIds: f.all ? [] : f.picked, mode: f.mode, title: f.title, durationMinutes: Number(f.duration),
        startTime: f.start ? new Date(f.start).toISOString() : null, endTime: f.end ? new Date(f.end).toISOString() : null,
        setCount: f.sets, shuffleQuestions: f.shuffleQuestions, shuffleOptions: f.shuffleOptions,
      }),
    });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setError(d.error ?? 'Could not create the exam'); return; }
    onCreated(d.id); // straight to the new exam to add questions
  }

  if (!running) return <p className="rounded-lg border border-amber-500/50 p-3 text-sm text-amber-300">Start a term first (Terms &amp; sections): new exams belong to the running term.</p>;
  const toggle = (id: string) => setF({ ...f, picked: f.picked.includes(id) ? f.picked.filter((x) => x !== id) : [...f.picked, id] });
  return (
    <form onSubmit={create} className="card grid gap-4 sm:grid-cols-2">
      <div className="flex items-center justify-between sm:col-span-2">
        <h2 className="text-lg font-semibold">New exam in {running.name}</h2>
        <button type="button" onClick={onCancel} className="btn">Cancel</button>
      </div>
      <label className="sm:col-span-2"><span className="text-sm">Title</span>
        <input className="auth-input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required maxLength={255} autoFocus />
      </label>

      <fieldset className="sm:col-span-2">
        <legend className="mb-1 text-sm text-slate-400">Who sits it</legend>
        <div className="flex flex-wrap gap-2">
          <label className={`badge cursor-pointer px-3 py-1.5 text-sm ${f.all ? 'badge-accent' : ''}`}>
            <input type="radio" className="sr-only" checked={f.all} onChange={() => setF({ ...f, all: true })} /> All sections {sections.length ? `(${sections.map((x) => x.name).join(', ')})` : ''}
          </label>
          {sections.length > 0 && (
            <label className={`badge cursor-pointer px-3 py-1.5 text-sm ${!f.all ? 'badge-accent' : ''}`}>
              <input type="radio" className="sr-only" checked={!f.all} onChange={() => setF({ ...f, all: false })} /> Only some sections
            </label>
          )}
        </div>
        {!f.all && (
          <div className="mt-2 flex flex-wrap gap-3">
            {sections.map((x) => (
              <label key={x.id} className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" checked={f.picked.includes(x.id)} onChange={() => toggle(x.id)} /> Section {x.name} <span className="text-xs text-slate-500">({x.students})</span>
              </label>
            ))}
          </div>
        )}
        {sections.length === 0 && <p className="mt-1 text-xs text-slate-500">This term has no sections yet: everyone in the term sits it. Add sections in the term below.</p>}
      </fieldset>

      <label><span className="text-sm">Exam type</span>
        <select className="auth-input" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as ExamMode })}>
          {modes.map((m) => {
            const ok = course.allowedModes.includes(m);
            return <option key={m} value={m} disabled={!ok}>{MODE_LABEL[m]}{ok ? '' : ' (Pro)'}</option>;
          })}
        </select>
      </label>
      <label><span className="text-sm">Duration (minutes)</span>
        <input className="auth-input" type="number" min={1} max={600} value={f.duration} onChange={(e) => setF({ ...f, duration: e.target.value, end: followEnd(f, { start: f.start, duration: e.target.value }) })} required />
      </label>
      <label><span className="text-sm">Start (optional)</span>
        <input className="auth-input" type="datetime-local" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value, end: followEnd(f, { start: e.target.value, duration: f.duration }) })} />
      </label>
      <label><span className="text-sm">End <span className="text-slate-500">(start + duration; set a later end for a time window)</span></span>
        <input className="auth-input" type="datetime-local" value={f.end} min={f.start || undefined} onChange={(e) => setF({ ...f, end: e.target.value })} />
      </label>

      <fieldset className="rounded-lg border p-3 sm:col-span-2" style={{ background: 'var(--surface-2)' }}>
        <legend className="px-1 text-sm text-slate-300">Question paper</legend>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2">Question sets
            <select className="auth-input mt-0 w-auto py-1" value={f.sets} onChange={(e) => setF({ ...f, sets: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n === 1 ? '1 (one paper)' : `${n} (${'ABCDE'.slice(0, n).split('').join(', ')})`}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.shuffleQuestions} onChange={(e) => setF({ ...f, shuffleQuestions: e.target.checked })} /> Shuffle questions</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.shuffleOptions} onChange={(e) => setF({ ...f, shuffleOptions: e.target.checked })} /> Shuffle answer choices</label>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          One paper for every chosen section. With several sets, each student gets one set: questions without a set are in every set
          (the same questions), questions given a set appear only in that set (different questions). You add the questions next.
        </p>
      </fieldset>

      {error && <p className="text-sm text-red-400 sm:col-span-2">{error}</p>}
      <button disabled={busy} className="auth-button sm:col-span-2">{busy ? 'Creating…' : 'Create exam and add questions →'}</button>
    </form>
  );
}

function CourseDetails({ course, busy, onSave, onDelete, onAskDelete, structure }: {
  course: Course; busy: boolean; onSave: (f: object) => Promise<{ ok: boolean }>; onDelete: (force: boolean) => void;
  onAskDelete: (reason: string | null) => Promise<{ ok: boolean }>;
  structure: (body: object, okText?: string) => Promise<{ ok: boolean }>;
}) {
  const term = course.batches.find((b) => b.status === 'active') ?? course.batches[0] ?? null;
  const sections = term ? course.sections.filter((x) => x.batch_id === term.id) : [];
  const [f, setF] = useState({
    code: course.code, name: course.name, description: course.description ?? '',
    term: term?.name ?? course.semester ?? '', startsOn: term?.starts_on?.slice(0, 10) ?? '', endsOn: term?.ends_on?.slice(0, 10) ?? '',
  });
  const [newSection, setNewSection] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [danger, setDanger] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    // the course (its term name is also kept on the course) …
    const r = await onSave({ code: f.code, name: f.name, description: f.description, semester: f.term.slice(0, 20) });
    // … and the running term's name and dates
    if (r.ok && term && (f.term !== term.name || f.startsOn !== (term.starts_on?.slice(0, 10) ?? '') || f.endsOn !== (term.ends_on?.slice(0, 10) ?? ''))) {
      await structure({ action: 'edit_batch', batchId: term.id, name: f.term || term.name, startsOn: f.startsOn || null, endsOn: f.endsOn || null }, 'Course and term saved.');
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={save} className="card grid gap-4 sm:grid-cols-6">
        <h2 className="text-lg font-semibold sm:col-span-6">Course</h2>
        <label className="sm:col-span-2"><span className="text-sm">Code</span>
          <input className="auth-input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} maxLength={20} required /></label>
        <label className="sm:col-span-4"><span className="text-sm">Name</span>
          <input className="auth-input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={255} required /></label>
        <label className="sm:col-span-6"><span className="text-sm">Description (shown on the invite page)</span>
          <input className="auth-input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={1000} placeholder="What the course is about" /></label>

        <h2 className="mt-2 text-lg font-semibold sm:col-span-6">Term {term && <span className={`badge ml-1 align-middle ${term.status === 'active' ? 'badge-ok' : ''}`}>{term.status === 'active' ? 'running' : term.status}</span>}</h2>
        <label className="sm:col-span-2"><span className="text-sm">Term</span>
          <input className="auth-input" value={f.term} onChange={(e) => setF({ ...f, term: e.target.value })} maxLength={20} placeholder="1/2026" required /></label>
        <label className="sm:col-span-2"><span className="text-sm">Starts</span>
          <input type="date" className="auth-input" value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} /></label>
        <label className="sm:col-span-2"><span className="text-sm">Ends</span>
          <input type="date" className="auth-input" value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></label>

        <div className="flex justify-end sm:col-span-6">
          <button disabled={busy} className="auth-button w-auto px-8">{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>

      {term && (
        <section className="card">
          <h2 className="text-lg font-semibold">Sections of {term.name}</h2>
          <p className="mt-1 text-sm text-slate-400">The classes of this term. A term always keeps at least one section; one with exams set for it cannot be removed.</p>
          <ul className="mt-3 space-y-2">
            {sections.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2" style={{ background: 'var(--surface-2)' }}>
                {renaming?.id === x.id ? (
                  <form className="flex flex-1 gap-2" onSubmit={async (e) => {
                    e.preventDefault();
                    const r = await structure({ action: 'rename_section', sectionId: x.id, name: renaming.name.trim() }, 'Section renamed.');
                    if (r.ok) setRenaming(null);
                  }}>
                    <input className="auth-input mt-0 max-w-48 py-1" value={renaming.name} onChange={(e) => setRenaming({ id: x.id, name: e.target.value })} maxLength={50} autoFocus aria-label="Section name" />
                    <button className="btn btn-primary px-3 py-1 text-xs" disabled={!renaming.name.trim()}>Save</button>
                    <button type="button" onClick={() => setRenaming(null)} className="btn px-3 py-1 text-xs">Cancel</button>
                  </form>
                ) : (
                  <>
                    <span><b className="text-slate-100">Section {x.name}</b> <span className="text-xs text-slate-400">· {x.students} student{x.students === 1 ? '' : 's'}</span></span>
                    <span className="flex gap-1.5">
                      <button type="button" onClick={() => setRenaming({ id: x.id, name: x.name })} className="btn px-2.5 py-1 text-xs">Rename</button>
                      <button type="button" disabled={busy || sections.length <= 1}
                        title={sections.length <= 1 ? 'A term needs at least one section' : undefined}
                        onClick={() => confirm(`Remove section ${x.name}? Its students stay in the term without a section.`) && structure({ action: 'delete_section', sectionId: x.id }, `Section ${x.name} removed.`)}
                        className="btn btn-danger px-2.5 py-1 text-xs">Remove</button>
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
          <form className="mt-3 flex flex-wrap gap-2" onSubmit={async (e) => {
            e.preventDefault();
            const names = newSection.split(',').map((x) => x.trim()).filter(Boolean);
            for (const n of names) await structure({ action: 'add_section', batchId: term.id, name: n }, `Section ${n} added.`);
            setNewSection('');
          }}>
            <input className="auth-input mt-0 max-w-64" placeholder="New section, e.g. B (or B, C)" value={newSection} onChange={(e) => setNewSection(e.target.value)} maxLength={100} aria-label="New section" />
            <button disabled={busy || !newSection.trim()} className="btn btn-primary">+ Add section</button>
          </form>
          <p className="mt-2 text-xs text-slate-500">Older terms and starting the next term: Terms &amp; sections tab.</p>
        </section>
      )}

      <section className="rounded-xl border border-red-500/30 p-4">
        <button type="button" onClick={() => setDanger(!danger)} className="text-sm font-semibold text-red-300">
          {danger ? '▾' : '▸'} Delete this course
          {course.deleteRequest && <span className="badge badge-warn ml-2 align-middle">waiting for an admin</span>}
        </button>
        {(danger || course.deleteRequest) && (
          <div className="mt-3 space-y-2 text-sm">
            {course.deleteRequest ? (
              <p className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/50 bg-amber-500/5 px-3 py-2 text-amber-200">
                <span>⏳ You asked a platform admin to delete this course on {new Date(course.deleteRequest.at).toLocaleString()}
                  {course.deleteRequest.reason ? <> (“{course.deleteRequest.reason}”)</> : null}. It stays as it is until then.</span>
                <button type="button" disabled={busy} onClick={() => onAskDelete(null)} className="btn px-2.5 py-1 text-xs">Take it back</button>
              </p>
            ) : course.size?.big && course.access !== 'platform_admin' ? (
              <>
                <p className="text-slate-300">
                  This course has <b>{course.size.students}</b> student{course.size.students === 1 ? '' : 's'} and <b>{course.size.attempts}</b> exam attempt{course.size.attempts === 1 ? '' : 's'}.
                  Deleting it removes their answers, grades and evidence, so a platform admin checks it first. To keep the results, end the term instead.
                </p>
                <AskDelete busy={busy} onSend={onAskDelete} code={course.code} />
              </>
            ) : (
              <>
                <p className="text-slate-300">Deletes the course with its terms, sections, links and exams{course.size?.attempts ? ', and the students’ answers, grades and evidence' : ''}. This cannot be undone.</p>
                <div className="flex flex-wrap gap-2">
                  <button disabled={busy}
                    onClick={() => confirm(course.size?.attempts ? `Delete ${course.code} with ${course.size.attempts} exam attempts (answers, grades, evidence)? This cannot be undone.` : `Delete ${course.code}?`) && onDelete(!!course.size?.attempts)}
                    className="btn btn-danger">Delete {course.code}</button>
                </div>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

// The term's record: everyone of the term (list + students), their section, and their final mark in each exam,
// with the overall total. For an ended term, downloading it starts the clock: its student list is deleted 1 day later.
async function downloadTermRecord(courseId: string, courseCode: string, b: Batch) {
  const [gr, rr] = await Promise.all([
    fetch(`/api/teacher/courses/${courseId}/grades?batchId=${b.id}`).then((r) => r.json()),
    fetch(`/api/teacher/courses/${courseId}/roster`).then((r) => r.json()),
  ]);
  if (!gr?.exams) { alert(gr?.error ?? 'Could not load the grades'); return false; }
  const exams: { id: string; title: string }[] = gr.exams;
  const listed: any[] = (rr?.roster ?? []).filter((x: any) => x.batch_id === b.id);
  const rows: Record<string, any> = {};
  for (const s of gr.students as any[]) rows[String(s.email).toLowerCase()] = { name: s.name, email: s.email, no: s.studentNo ?? '', section: s.section ?? '', onList: false, joined: true, results: s.results };
  for (const l of listed) {
    const k = String(l.email).toLowerCase();
    if (rows[k]) { rows[k].onList = true; if (!rows[k].no) rows[k].no = l.student_no ?? ''; }
    else rows[k] = { name: l.name, email: l.email, no: l.student_no ?? '', section: l.section ?? '', onList: true, joined: false, results: {} };
  }
  // (no "On the list" column: it was mostly "no" and confusing; listed students who never joined still appear, Joined = no)
  const head = ['Section', 'Name', 'Email', 'Student ID', 'Joined', ...exams.map((e) => e.title), 'Total', 'Out of', '%'];
  const lines: (string | number | null)[][] = [head];
  for (const r of Object.values(rows).sort((x: any, y: any) => String(x.section).localeCompare(String(y.section)) || x.name.localeCompare(y.name))) {
    let total = 0, max = 0;
    const cells = exams.map((e) => {
      const x = r.results?.[e.id];
      if (!x || !['submitted', 'banned'].includes(x.status)) return r.joined ? 'absent' : '';
      total += Number(x.score); max += Number(x.max);
      return `${x.score} / ${x.max}${x.toMark ? ' (marking)' : ''}`;
    });
    lines.push([r.section, r.name, r.email, r.no, r.joined ? 'yes' : 'no', ...cells,
      max ? Math.round(total * 100) / 100 : '', max || '', max ? Math.round((total / max) * 1000) / 10 : '']);
  }
  downloadCsv(`term-record-${courseCode}-${b.name}.csv`, toCsv(lines));
  return true;
}

function BatchCard({ b, sections, busy, structure, courseId, courseCode, teachers, courseTeacher, courseTeacherId }: {
  teachers: { id: string; name: string }[] | null; courseTeacher: string; courseTeacherId?: string;
  b: Batch; sections: Section[]; busy: boolean; structure: (body: object, okText?: string) => Promise<{ ok: boolean }>;
  courseId: string; courseCode: string;
}) {
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState({ name: b.name, startsOn: b.starts_on?.slice(0, 10) ?? '', endsOn: b.ends_on?.slice(0, 10) ?? '' });
  const [newSection, setNewSection] = useState('');
  return (
    <li className={`rounded border p-3 ${b.status === 'active' ? 'border-green-600' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <b>{b.name}</b>{' '}
          <span className={`text-xs ${b.status === 'active' ? 'text-green-500' : 'opacity-60'}`}>
            {b.status === 'active' ? 'running' : b.status}
          </span>
          <span className="ml-2 text-xs opacity-70">{day(b.starts_on)}{b.ends_on ? ` → ${day(b.ends_on)}` : ''} · {b.students} students · {b.exams} exams{Number(b.listed) ? ` · ${b.listed} on the list` : ''}</span>
          {b.status === 'ended' && Number(b.listed) > 0 && (
            <span className="mt-1 block text-xs text-amber-300">
              {b.record_downloaded_at
                ? `Record downloaded ${new Date(b.record_downloaded_at).toLocaleDateString()}: the student list is deleted ${new Date(new Date(b.record_downloaded_at).getTime() + 86400000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.`
                : 'Ended: download its record (list + grades). The student list is deleted 1 day after that.'}
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-1 text-xs">
          {b.status !== 'active' && <button disabled={busy} onClick={() => confirm(`Start ${b.name}? The batch running now will end.`) && structure({ action: 'start_batch', batchId: b.id }, 'Batch started.')} className="auth-button w-auto px-2 py-0.5">Start</button>}
          {b.status === 'active' && <button disabled={busy} onClick={() => confirm(`End ${b.name}? Nobody new can join it; students keep their results.`) && structure({ action: 'end_batch', batchId: b.id }, 'Batch ended.')} className="rounded border px-2 py-0.5">End</button>}
          <button disabled={busy} className="rounded border px-2 py-0.5" title="Everyone of this term with their section and overall grades (CSV)"
            onClick={async () => {
              if (b.status === 'ended' && Number(b.listed) > 0 && !b.record_downloaded_at
                && !confirm(`Download the record of ${b.name}?\n\nIts student list (${b.listed} listed) is deleted 1 day after this download, so it can never let anyone into a later term. Keep the file.`)) return;
              const ok = await downloadTermRecord(courseId, courseCode, b);
              if (ok && b.status === 'ended') await structure({ action: 'record_downloaded', batchId: b.id }, 'Term record downloaded.');
            }}>⬇ Term record</button>
          <button onClick={() => setEdit(!edit)} className="rounded border px-2 py-0.5">Edit</button>
          {b.students === 0 && b.exams === 0 && <button disabled={busy} onClick={() => structure({ action: 'delete_batch', batchId: b.id }, 'Batch deleted.')} className="rounded border px-2 py-0.5 text-red-500">Delete</button>}
        </div>
      </div>
      {edit && (
        <form onSubmit={async (e) => { e.preventDefault(); const r = await structure({ action: 'edit_batch', batchId: b.id, ...f }, 'Batch saved.'); if (r.ok) setEdit(false); }}
          className="mt-2 flex flex-wrap items-end gap-2 text-sm">
          <label>Name<input className="auth-input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={100} required /></label>
          <label>From<input type="date" className="auth-input" value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} /></label>
          <label>To<input type="date" className="auth-input" value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></label>
          <button disabled={busy} className="auth-button w-auto px-3">Save</button>
        </form>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-xs opacity-70">Sections:</span>
        {sections.map((s) => (
          <span key={s.id} className="inline-flex items-center gap-1 rounded border px-2 text-xs">
            {s.name} ({s.students})
            <button title="Rename" onClick={() => { const n = prompt('New section name', s.name); if (n && n.trim()) structure({ action: 'rename_section', sectionId: s.id, name: n.trim() }, 'Section renamed.'); }} className="opacity-70">✎</button>
            <button title="Delete" onClick={() => confirm(`Delete section ${s.name}? Its students stay in the batch without a section.`) && structure({ action: 'delete_section', sectionId: s.id }, 'Section deleted.')} className="text-red-500">×</button>
            {teachers ? (
              <select className="ml-1 rounded border bg-transparent px-1 py-0.5 text-xs" value={s.teacher_id ?? ''} disabled={busy} title="Who teaches this section"
                aria-label={`Teacher of section ${s.name}`}
                onChange={(e) => structure({ action: 'section_teacher', sectionId: s.id, teacherId: e.target.value || null }, 'Teacher changed.')}>
                <option value="">👤 {courseTeacher} (course teacher)</option>
                {teachers.filter((t) => t.id !== courseTeacherId).map((t) => <option key={t.id} value={t.id}>👤 {t.name}</option>)}
              </select>
            ) : s.teacher_name ? <span className="ml-1 opacity-70">👤 {s.teacher_name}</span> : null}
          </span>
        ))}
        {b.status !== 'ended' && (
          <form onSubmit={async (e) => { e.preventDefault(); const r = await structure({ action: 'add_section', batchId: b.id, name: newSection }, 'Section added.'); if (r.ok) setNewSection(''); }}
            className="inline-flex gap-1">
            <input className="auth-input max-w-28 py-0 text-xs" placeholder="New section" value={newSection} onChange={(e) => setNewSection(e.target.value)} maxLength={50} aria-label="New section name" />
            <button disabled={busy || !newSection.trim()} className="rounded border px-2 text-xs">Add</button>
          </form>
        )}
      </div>
    </li>
  );
}

function AddBatch({ busy, hasActive, onAdd }: { busy: boolean; hasActive: boolean; onAdd: (f: object) => Promise<{ ok: boolean }> }) {
  const [f, setF] = useState({ name: '', startsOn: '', endsOn: '', sections: '', start: !hasActive });
  return (
    <form onSubmit={async (e: FormEvent) => { e.preventDefault(); const r = await onAdd(f); if (r.ok) setF({ name: '', startsOn: '', endsOn: '', sections: '', start: false }); }}
      className="mt-3 flex flex-wrap items-end gap-2 border-t pt-3 text-sm">
      <label>New term<input className="auth-input" placeholder="2/2026" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={100} required /></label>
      <label>From<input type="date" className="auth-input" value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} /></label>
      <label>To<input type="date" className="auth-input" value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></label>
      <label>Sections<input className="auth-input w-36" placeholder="same as last term" value={f.sections} onChange={(e) => setF({ ...f, sections: e.target.value })} maxLength={200}
        title="Comma-separated, e.g. A, B, C. Empty: the same sections as the latest term (or A)." /></label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={f.start} onChange={(e) => setF({ ...f, start: e.target.checked })} /> start it now</label>
      <button disabled={busy} className="auth-button w-auto px-4">Add term</button>
    </form>
  );
}

function NewInvite({ course, busy, onCreate }: { course: Course; busy: boolean; onCreate: (f: object) => void }) {
  const open = course.batches.filter((b) => b.status !== 'ended');
  const running = open.find((b) => b.status === 'active') ?? open[0] ?? null;
  const [term, setTerm] = useState(running?.id ?? '');
  const [section, setSection] = useState(''); // '' = all sections of the term
  const [mode, setMode] = useState(course.orgId ? 'members' : 'list');
  const [days, setDays] = useState('');
  const secs = course.sections.filter((s) => s.batch_id === term);
  if (!open.length) return <p className="mt-3 rounded-lg border p-3 text-sm text-amber-300">Start a term first (Terms &amp; sections): a link lets students join a running or planned term.</p>;
  return (
    <div className="mt-3 rounded-xl border p-3" style={{ background: 'var(--surface-2)' }}>
      <p className="mb-2 text-sm font-semibold">New invite link</p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)_8rem_auto] lg:items-end">
        <label className="text-sm"><span className="text-xs text-slate-400">1 · Course</span>
          <div className="auth-input truncate" title={`${course.code} – ${course.name}`}>{course.code} – {course.name}</div>
        </label>
        <label className="text-sm"><span className="text-xs text-slate-400">2 · Term</span>
          <select className="auth-input" value={term} onChange={(e) => { setTerm(e.target.value); setSection(''); }}>
            {open.map((b) => <option key={b.id} value={b.id}>{b.name}{b.status === 'active' ? ' (running)' : ' (planned)'}</option>)}
          </select>
        </label>
        <label className="text-sm"><span className="text-xs text-slate-400">3 · Section</span>
          <select className="auth-input" value={section} onChange={(e) => setSection(e.target.value)}>
            <option value="">All sections (students choose)</option>
            {secs.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}
          </select>
        </label>
        <label className="text-sm"><span className="text-xs text-slate-400">4 · Approval</span>
          <select className="auth-input" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="list">{APPROVAL.list}</option>
            {course.orgId && <option value="members">{APPROVAL.members}</option>}
            <option value="none">{APPROVAL.none}</option>
          </select>
        </label>
        <label className="text-sm"><span className="text-xs text-slate-400">Expires (days)</span>
          <input className="auth-input" type="number" min={1} max={365} placeholder="never" value={days} onChange={(e) => setDays(e.target.value)} />
        </label>
        <button disabled={busy || !term} onClick={() => onCreate({
          batchId: term || undefined, sectionId: section || undefined, autoApprove: mode, expiresInDays: days ? Number(days) : undefined,
        })} className="auth-button mt-0 w-auto px-4">🔗 Create link</button>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        {section ? `Only for section ${secs.find((x) => x.id === section)?.name}: students who open it join that section.` : 'Students who open it choose their section.'}
        {' '}Then share it with Copy, your phone&apos;s share menu, LINE, WhatsApp, Telegram or email.
      </p>
    </div>
  );
}

function StudentList({ courseId, course, busy, setBusy, setNotice, reload }: {
  courseId: string; course: Course; busy: boolean; setBusy: (b: boolean) => void;
  setNotice: (n: { ok: boolean; text: string } | null) => void; reload: () => Promise<void>;
}) {
  const [csv, setCsv] = useState('');
  type ListRow = { email: string; name: string; student_no: string | null; section: string | null; section_id: string | null; batch: string | null;
    batch_id: string | null; batch_status: string | null; claimed_at: string | null; status: 'joined' | 'waiting' | 'has_account' | 'no_account'; otherSection?: boolean; note?: string | null };
  const [rows, setRows] = useState<ListRow[] | null>(null);
  const [secPick, setSecPick] = useState(''); // '' = every section
  const [sel, setSel] = useState<string[]>([]); // emails ticked for removal
  const [lq, setLq] = useState('');           // search the list
  const [joinedPick, setJoinedPick] = useState<'all' | 'not' | 'joined'>('all');
  const [showUpload, setShowUpload] = useState(false);
  const [editing, setEditing] = useState<{ email: string; name: string; studentNo: string; sectionId: string } | null>(null);
  async function saveEdit() {
    if (!editing) return;
    setBusy(true);
    const r = await fetch(`/api/teacher/courses/${courseId}/roster`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: editing.email, name: editing.name, studentNo: editing.studentNo, sectionId: editing.sectionId || null }) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setNotice({ ok: false, text: d.error ?? 'Not saved' }); return; }
    setEditing(null); await loadList();
  }
  // ended terms whose list is still here: it can be deleted for good
  const endedWithList = course.batches.filter((b) => b.status === 'ended' && (rows ?? []).some((r) => r.batch_id === b.id));
  const loadList = useCallback(async () => {
    const r = await fetch(`/api/teacher/courses/${courseId}/roster`, { cache: 'no-store' });
    if (r.ok) setRows((await r.json()).roster);
  }, [courseId]);
  useEffect(() => { loadList(); }, [loadList]);
  const [result, setResult] = useState<{ joined: number; preApproved: number; updated?: number; needYou?: number; sectionsMade: number; skipped: { row: number; email: string; reason: string }[]; duplicates?: { row: number; email: string; reason: string }[]; notes?: { row: number; email: string; note: string }[] } | null>(null);
  const sample = 'name,email,student_no,section\nAung Aung,aung@example.com,S1001,A\nMa Hla,hla@example.com,S1002,B\nKo Min,min@example.com,,A';
  async function upload(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setNotice(null); setResult(null);
    const res = await fetch(`/api/teacher/courses/${courseId}/roster`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv }) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setNotice({ ok: false, text: d.error ?? 'Upload failed' }); return; }
    setResult(d); setCsv('');
    await reload();
    await loadList();
  }
  return (
    <section className="rounded-xl border p-4" style={{ background: 'var(--surface)' }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Expected students</h2>
        <button onClick={() => setShowUpload(!showUpload)} className={showUpload ? 'btn' : 'auth-button mt-0 w-auto px-4'}>{showUpload ? 'Close upload' : '⬆ Upload a list (CSV)'}</button>
      </div>
      <div className="mt-2 flex flex-wrap gap-2 text-sm">
        <span className="stat-mini"><b>{course.roster.listed}</b> on the list</span>
        <span className="stat-mini stat-mini-ok"><b>{course.roster.joined}</b> joined</span>
        <span className="stat-mini stat-mini-warn"><b>{Math.max(0, course.roster.listed - course.roster.joined)}</b> not yet</span>
      </div>
      {showUpload && <>
      <p className="mt-3 text-sm opacity-70">
        Columns <code>name, email, student_no, section</code> (section = class code, created if new). No student ID? Leave that cell
        <b> blank</b> (<code>Ko Min,min@example.com,,A</code>). The list alone puts nobody in the course: students join when <b>they</b> ask
        (your invite link, search or teacher ID) and their email, name and ID match a row. Your section wins: if they ask for another
        section you are asked (🔔 Auto-join), and accepting puts them in yours. Someone who already asked is settled by the upload.
        A changed row (name, ID, section) is updated; rows stay here after joining.
      </p>
      <form onSubmit={upload} className="mt-2 space-y-2">
        <input type="file" accept=".csv,text/csv" className="block text-sm" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); }} />
        <textarea className="auth-input h-24 font-mono text-xs" value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={sample} aria-label="CSV text" />
        <div className="flex flex-wrap gap-2">
          <button disabled={busy || !csv.trim()} className="auth-button w-auto px-4">Upload list</button>
          <button type="button" onClick={() => setCsv(sample)} className="rounded border px-3 text-sm">Fill an example</button>

        </div>
      </form>
      </>}
      {endedWithList.map((b) => (
        <p key={b.id} className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed px-3 py-2 text-sm text-slate-300">
          <span>Term <b>{b.name}</b> has ended. Its list ({(rows ?? []).filter((r) => r.batch_id === b.id).length} students) is no longer needed.</span>
          <button className="btn btn-danger px-3 py-1 text-xs" disabled={busy} onClick={async () => {
            if (!confirm(`Delete the whole list of ${b.name} for good? Students who joined stay in the course and keep their grades.`)) return;
            const r = await fetch(`/api/teacher/courses/${courseId}/roster`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ batchId: b.id, all: true }) });
            const d = await r.json().catch(() => ({}));
            setNotice(r.ok ? { ok: true, text: `List of ${b.name} deleted (${d.deleted ?? 0} rows).` } : { ok: false, text: d.error ?? 'Not deleted' });
            await loadList(); await reload();
          }}>🗑 Delete this list</button>
        </p>
      ))}
      {result && (
        <div className="mt-2 rounded border p-2 text-sm">
          <b>{result.preApproved}</b> added · <b>{result.updated ?? 0}</b> updated · <b>{result.joined}</b> had asked and joined now ·
          {(result.needYou ?? 0) > 0 && <> <b className="text-amber-400">{result.needYou}</b> asked but need you (see the list) ·</>} <b>{result.sectionsMade}</b> new section(s) · <b>{result.duplicates?.length ?? 0}</b> already there (not changed) · <b>{result.skipped.length}</b> skipped
          {(result.duplicates?.length ?? 0) > 0 && <ul className="mt-1 list-disc pl-5 text-xs text-slate-400">{result.duplicates!.slice(0, 50).map((x) => <li key={`d${x.row}`}>Row {x.row} ({x.email}): {x.reason}</li>)}</ul>}
          {result.skipped.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs text-amber-500">{result.skipped.slice(0, 50).map((x) => <li key={x.row}>Row {x.row} ({x.email}): {x.reason}</li>)}</ul>}
          {!!result.notes?.length && <ul className="mt-1 list-disc pl-5 text-xs text-blue-300">{result.notes.map((x) => <li key={`n${x.row}`}>🧪 Row {x.row} ({x.email}): {x.note}</li>)}</ul>}
        </div>
      )}
      {/* the students you put on the list (not the course's members): per section, and whether they have joined */}
      {rows && rows.length > 0 && (() => {
        const STATUS = {
          joined: { text: '✓ Joined', cls: 'badge-ok' },
          waiting: { text: 'Asked: waiting for you', cls: 'badge-warn' },
          has_account: { text: 'Not asked yet', cls: '' },
          no_account: { text: 'No account yet', cls: '' },
        } as const;
        const terms = [...new Set(rows.map((r) => r.batch ?? '—'))];
        const sections = [...new Set(rows.map((r) => r.section ?? '—'))].sort();
        const shown = rows.filter((r) => (!secPick || (r.section ?? '—') === secPick)
          && (joinedPick === 'all' || (joinedPick === 'joined') === (r.status === 'joined'))
          && `${r.name} ${r.email} ${r.student_no ?? ''}`.toLowerCase().includes(lq.trim().toLowerCase()));
        const n = (st: ListRow['status']) => shown.filter((r) => r.status === st).length;
        return (
          <div className="mt-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">My list <span className="font-normal text-slate-400">({terms.join(', ')} · who joined, who is still to come, and what went wrong)</span></h3>
              {sections.length > 1 && (
                <div className="seg" role="group" aria-label="Section">
                  <button type="button" aria-pressed={!secPick} onClick={() => setSecPick('')}>All</button>
                  {sections.map((x) => (
                    <button key={x} type="button" aria-pressed={secPick === x} onClick={() => setSecPick(x)}>
                      {x} <span className="opacity-60">({rows.filter((r) => (r.section ?? '—') === x).length})</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <label className="search-field max-w-xs">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                <input placeholder="Search name, email or ID" value={lq} onChange={(e) => setLq(e.target.value)} aria-label="Search the list" />
              </label>
              {([['all', 'Everyone'], ['not', 'Not joined yet'], ['joined', 'Joined']] as const).map(([k, label]) => (
                <button key={k} onClick={() => setJoinedPick(k)} aria-pressed={joinedPick === k} className="chip-filter">
                  {label} <span className="chip-filter-n">{k === 'all' ? rows.length : rows.filter((r) => (k === 'joined') === (r.status === 'joined')).length}</span>
                </button>
              ))}
            </div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="flex flex-wrap gap-1.5 text-xs">
                <span className="badge badge-ok">{n('joined')} joined</span>
                {n('waiting') > 0 && <span className="badge badge-warn">{n('waiting')} asked: waiting for you</span>}
                {shown.some((r) => r.note && r.status !== 'joined') && <span className="badge badge-bad">{shown.filter((r) => r.note && r.status !== 'joined').length} with a problem</span>}
                <span className="badge">{n('has_account')} not asked yet</span>
                <span className="badge">{n('no_account')} no account yet</span>
              </p>
              {sel.length > 0 && (
                <span className="flex items-center gap-2 text-sm">
                  {sel.length} selected
                  <button className="btn btn-danger px-2.5 py-1 text-xs" onClick={async () => {
                    if (!confirm(`Take ${sel.length} student(s) off your list?`)) return;
                    for (const email of sel) {
                      await fetch(`/api/teacher/courses/${courseId}/roster`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
                    }
                    setSel([]); await loadList(); await reload();
                  }}>Remove selected</button>
                  <button className="btn px-2.5 py-1 text-xs" onClick={() => setSel([])}>Clear</button>
                </span>
              )}
            </div>
            <div className="table-wrap max-h-80 overflow-y-auto">
              <table>
                <thead><tr>
                  <th><input type="checkbox" aria-label="Select all shown" checked={shown.length > 0 && shown.every((r) => sel.includes(r.email))}
                    onChange={(e) => setSel(e.target.checked ? [...new Set([...sel, ...shown.map((r) => r.email)])] : sel.filter((x) => !shown.some((r) => r.email === x)))} /></th>
                  <th>Section</th><th>Name</th><th>Email</th><th>Student ID</th><th>Status</th><th />
                </tr></thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.email}>
                      <td><input type="checkbox" aria-label={`Select ${r.name}`} checked={sel.includes(r.email)}
                        onChange={(e) => setSel(e.target.checked ? [...sel, r.email] : sel.filter((x) => x !== r.email))} /></td>
                      <td>{r.section ?? '—'}</td>
                      <td className="text-slate-100">{r.name}</td>
                      <td className="text-xs text-slate-400">{r.email}</td>
                      <td className="font-mono text-xs">{r.student_no || <span className="text-slate-500">—</span>}</td>
                      <td>
                        <span className={`badge ${STATUS[r.status].cls}`}>{STATUS[r.status].text}</span>
                        {r.otherSection && <span className="badge badge-warn ml-1" title="They are in the course, but in another section than your list says">other section</span>}
                        {r.note && r.status !== 'joined' && <span className="mt-0.5 block max-w-xs text-xs text-amber-400">{r.note}</span>}
                      </td>
                      <td className="whitespace-nowrap text-right">
                        <button onClick={() => setEditing({ email: r.email, name: r.name, studentNo: r.student_no ?? '', sectionId: r.section_id ?? '' })}
                          className="mr-2 text-xs text-blue-300 hover:underline">Edit</button>
                        <button onClick={async () => {
                          if (!confirm(`Take ${r.name} off the list? (If they already joined, they stay in the course.)`)) return;
                          await fetch(`/api/teacher/courses/${courseId}/roster`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: r.email }) });
                          setSel(sel.filter((x) => x !== r.email)); await loadList(); await reload();
                        }} className="text-xs text-red-400 hover:underline">Remove</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {editing && (
              <form onSubmit={(e) => { e.preventDefault(); saveEdit(); }} className="mt-3 grid gap-2 rounded-xl border border-blue-500/50 p-3 sm:grid-cols-[1fr_10rem_10rem_auto] sm:items-end" style={{ background: 'var(--surface-2)' }}>
                <p className="text-xs text-slate-400 sm:col-span-4">Edit <b className="text-slate-200">{editing.email}</b> on your list (the email stays: it is how they are matched)</p>
                <label className="text-xs text-slate-400">Name<input className="auth-input mt-0.5" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} required maxLength={255} /></label>
                <label className="text-xs text-slate-400">Student ID<input className="auth-input mt-0.5 font-mono" value={editing.studentNo} onChange={(e) => setEditing({ ...editing, studentNo: e.target.value })} maxLength={30} /></label>
                <label className="text-xs text-slate-400">Section
                  <select className="auth-input mt-0.5" value={editing.sectionId} onChange={(e) => setEditing({ ...editing, sectionId: e.target.value })}>
                    <option value="">No section</option>
                    {course.sections.filter((x) => x.batch_id === rows.find((r) => r.email === editing.email)?.batch_id).map((x) => <option key={x.id} value={x.id}>Section {x.name}</option>)}
                  </select>
                </label>
                <span className="flex gap-2">
                  <button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button>
                  <button className="auth-button mt-0 w-auto px-4" disabled={busy}>Save</button>
                </span>
              </form>
            )}
            <p className="mt-1 text-xs text-slate-500">Your uploaded list of students you expect, not the course&apos;s members (those are in Students). Send them your invite link or teacher ID: they join by themselves when they match, and show here as Joined.</p>
          </div>
        );
      })()}
      {rows && rows.length === 0 && (
        <div className="empty-state mt-4">
          <span className="empty-state-icon" aria-hidden>📋</span>
          <p className="font-semibold text-slate-200">No expected students yet</p>
          <p className="mt-1 text-sm text-slate-400">Upload who you expect (name, email, student ID, section). Matching students join by themselves, and you see here who joined and who has not.</p>
        </div>
      )}
    </section>
  );
}

// Move students to another of my courses: pick the course, then a section of its running term.
function MoveStudents({ courseId, course, students, onClose, onDone }: {
  courseId: string; course: Course; students: Student[]; onClose: () => void; onDone: (text: string) => void;
}) {
  const [courses, setCourses] = useState<{ id: string; code: string; name: string; active_batch: string | null }[] | null>(null);
  const [to, setTo] = useState('');
  const [secs, setSecs] = useState<{ id: string; name: string }[]>([]);
  const [sec, setSec] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch('/api/teacher/courses', { cache: 'no-store' }).then((r) => r.json())
      .then((d) => setCourses((Array.isArray(d) ? d : []).filter((c: { id: string }) => c.id !== courseId))).catch(() => setCourses([]));
  }, [courseId]);
  async function pick(id: string) {
    setTo(id); setSec(''); setSecs([]); setError('');
    if (!id) return;
    const r = await fetch(`/api/teacher/courses/${id}`, { cache: 'no-store' });
    const d = await r.json().catch(() => null);
    const running = d?.batches?.find((b: { status: string }) => b.status === 'active');
    if (!running) { setError('That course has no running term to move them into.'); return; }
    setSecs((d.sections ?? []).filter((x: { batch_id: string }) => x.batch_id === running.id));
  }
  async function move() {
    setBusy(true); setError('');
    const r = await fetch(`/api/teacher/courses/${courseId}/students`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentIds: students.map((x) => x.id), toCourseId: to, toSectionId: sec || null }),
    });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setError(d.error ?? 'Could not move'); return; }
    const target = courses?.find((c) => c.id === to);
    onDone(`${d.moved} student(s) moved to ${target?.code ?? 'the other course'}.${d.skipped?.length ? ` Skipped: ${d.skipped.join('; ')}` : ''}`);
  }
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" role="dialog" aria-modal="true" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="w-full max-w-md rounded-xl border p-5 shadow-2xl" style={{ background: 'var(--surface)' }}>
        <h2 className="text-lg font-semibold">Move to another course</h2>
        <p className="mt-1 text-sm text-slate-400">{students.length === 1 ? students[0].name : `${students.length} students`} leave {course.code} and join the other course&apos;s running term. Results of exams already taken stay with {course.code}.</p>
        <label className="mt-3 block text-sm"><span className="text-xs text-slate-400">Course</span>
          <select className="auth-input" value={to} onChange={(e) => pick(e.target.value)}>
            <option value="">{courses === null ? 'Loading…' : courses.length ? 'Choose a course…' : 'You have no other course'}</option>
            {(courses ?? []).map((c) => <option key={c.id} value={c.id}>{c.code} – {c.name}{c.active_batch ? ` (${c.active_batch})` : ' (no running term)'}</option>)}
          </select>
        </label>
        {to && secs.length > 0 && (
          <label className="mt-2 block text-sm"><span className="text-xs text-slate-400">Section</span>
            <select className="auth-input" value={sec} onChange={(e) => setSec(e.target.value)}>
              <option value="">{secs.length === 1 ? `Section ${secs[0].name}` : 'Choose a section…'}</option>
              {secs.length > 1 && secs.map((x) => <option key={x.id} value={x.id}>Section {x.name}</option>)}
            </select>
          </label>
        )}
        {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="auth-button mt-0 w-auto px-4" disabled={busy || !to || !!error || (secs.length > 1 && !sec)} onClick={move}>{busy ? 'Moving…' : 'Move'}</button>
        </div>
      </div>
    </div>
  );
}

// a big course: write why, and ask a platform admin to delete it
function AskDelete({ busy, onSend, code }: { busy: boolean; onSend: (reason: string) => Promise<{ ok: boolean }>; code: string }) {
  const [reason, setReason] = useState('');
  return (
    <div className="space-y-2">
      <textarea className="auth-input mt-0 min-h-16" maxLength={255} value={reason} onChange={(e) => setReason(e.target.value)}
        placeholder={`Why should ${code} be deleted? e.g. a duplicate course, made by mistake`} />
      <button disabled={busy || !reason.trim()} onClick={async () => { const r = await onSend(reason.trim()); if (r.ok) setReason(''); }} className="btn btn-danger">
        Ask an admin to delete {code}</button>
    </div>
  );
}
