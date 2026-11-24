'use client';
// app/teacher/school/[orgId]/page.tsx   — NEW file
// The school admin's page, in tabs: overview (plan, seats, join code, domain), requests, teachers & staff, students (with their
// courses and sections), courses & semester (make courses, prepare/start/end the term), lists & import.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import SectionPicker from '@/components/SectionPicker';

type Member = {
  id: string; name: string; givenName?: string | null; email: string; accountRole: string; status: string; studentNo: string | null; joinedVia: string;
  isAdmin: boolean; isTeacher: boolean; isStudent: boolean; ownedCourses: number;
};
type SchoolCourse = {
  id: string; code: string; name: string; semester: string; teacher_id: string; teacher_name: string; teacher_email: string;
  students: number; exams: number; attempts: number; teacher_active: boolean; terms: Term[];
};
type Term = {
  id: string; name: string; status: 'active' | 'planned'; startsOn: string | null; endsOn: string | null;
  sections: { id: string; name: string; students: number; waiting: number; teacher?: string | null }[];
};
type Person = { id: string; name: string; email: string };
type Data = {
  school: { id: string; name: string; email_domain: string | null; join_code: string; status: string; reason: string | null };
  plan: null | { name: string; max_students: number | null; ends_at: string | null; starts_at: string | null };
  seats?: { used: number; max: number | null };
  me: { isAdmin: boolean; isTeacher: boolean };
  planRequests?: { id: number; plan_name: string; status: string; request_type?: string }[];
  lifecycle?: Lifecycle;
  members?: Member[];
  roster?: { id: number; email: string; name: string; student_no: string | null; member_role: string; claimed_at: string | null }[];
};
type Upload = { joined: number; created: number; invited: number; preApproved: number; skipped: { row: number; email: string; reason: string }[] };
type Lifecycle =
  | { state: 'active'; daysLeft: number | null; endsAt: string | null; renewalStarts: string | null; graceDays: number }
  | { state: 'grace'; daysLeft: number; endedAt: string; graceEnds: string; graceDays: number }
  | { state: 'ended'; endedAt: string | null; graceDays: number }
  | { state: 'none'; graceDays: number };
type SchoolPlanOption = { code: string; name: string; max_students: number | null; duration_months: number | null };

// the plan's state in plain words, with a warning colour when action is needed
function PlanBanner({ l }: { l?: Lifecycle }) {
  if (!l) return null;
  if (l.state === 'active') {
    if (l.renewalStarts) return <div className="rounded-lg border border-green-600 p-3 text-sm text-green-500">Renewal arranged: the next plan starts {date(l.renewalStarts)}.</div>;
    if (l.daysLeft !== null && l.daysLeft <= 60) {
      return <div className="rounded-lg border border-amber-500 p-3 text-sm">The plan ends in <b>{l.daysLeft} day(s)</b> ({date(l.endsAt)}). Request a renewal below so nothing stops.</div>;
    }
    return null;
  }
  if (l.state === 'grace') {
    return (
      <div className="rounded-lg border border-red-500 p-3 text-sm">
        <b>The plan ended on {date(l.endedAt)}.</b> Grace period: exams that are already set up still run until {date(l.graceEnds)} ({l.daysLeft} day(s)).
        Nothing new can be created or changed and nobody new can join. Nothing is deleted. Request a renewal below.
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-red-500 p-3 text-sm">
      <b>The school has no active plan.</b> Exams cannot be started and nothing can be changed. All data is kept: request a renewal below.
    </div>
  );
}

function PlanRequest({ orgId, waiting, onSent }: { orgId: string; waiting: string | null; onSent: (ok: boolean, text: string) => void }) {
  const [plans, setPlans] = useState<SchoolPlanOption[]>([]);
  const [type, setType] = useState('renew');
  const [planCode, setPlanCode] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch('/api/plans?audience=school').then((r) => r.json()).then((d) => {
      setPlans(d.plans ?? []);
      setPlanCode((c) => c || d.plans?.[0]?.code || '');
    }).catch(() => {});
  }, []);
  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await fetch(`/api/schools/${orgId}/requests`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type, planCode, message }) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    onSent(r.ok, r.ok ? 'Request sent. The WASABI team will contact you.' : d.error ?? 'Not sent');
  }
  if (waiting) return <p className="text-sm text-amber-500">Your request ({waiting}) is waiting for the WASABI team.</p>;
  return (
    <form onSubmit={send} className="flex flex-wrap items-end gap-2 text-sm">
      <label>I need<br />
        <select className="auth-input" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="renew">a renewal</option><option value="change">a different plan</option><option value="seats">more student seats</option>
        </select>
      </label>
      <label>Plan<br />
        <select className="auth-input" value={planCode} onChange={(e) => setPlanCode(e.target.value)}>
          {plans.map((p) => <option key={p.code} value={p.code}>{p.name}{p.max_students ? ` · ${p.max_students} students` : ''}</option>)}
        </select>
      </label>
      <label className="min-w-56 flex-1">Message (optional)<br />
        <input className="auth-input" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={500} />
      </label>
      <button disabled={busy || !planCode} className="auth-button w-auto px-4">Send request</button>
    </form>
  );
}

function CourseRow({ c, teachers, busy, onAct }: { c: SchoolCourse; teachers: Person[]; busy: boolean; onAct: (method: 'PATCH' | 'DELETE', body?: object) => void }) {
  const [mode, setMode] = useState<null | 'teacher' | 'edit' | 'delete'>(null);
  const [to, setTo] = useState('');
  const [f, setF] = useState({ code: c.code, name: c.name, semester: c.semester ?? '' });
  return (
    <tr className="border-t align-top text-sm">
      <td className="p-2"><Link href={`/teacher/courses/${c.id}`} className="underline"><b>{c.code}</b> – {c.name}</Link> <span className="opacity-60">({c.semester || 'no term'})</span></td>
      <td className="p-2">{c.teacher_name}{!c.teacher_active && <div className="text-xs text-amber-500">not an active teacher here</div>}</td>
      <td className="p-2 text-xs">
        <div className="opacity-70">{c.students} students · {c.exams} exams · {c.attempts} attempts</div>
        {c.terms.length === 0 && <div className="mt-1 text-amber-500">No running or planned term</div>}
        {c.terms.map((t) => (
          <div key={t.id} className="mt-1">
            <span className={`badge ${t.status === 'active' ? 'text-green-500' : 'text-amber-500'}`}>{t.name} · {t.status === 'active' ? 'running' : 'planned'}</span>{' '}
            {t.sections.map((s) => (
              <span key={s.id} className="mr-1 whitespace-nowrap opacity-80">
                {s.name}: {s.students}{s.waiting > 0 && <span className="text-amber-500"> +{s.waiting} to join</span>}{s.teacher && <span className="opacity-70"> (👤 {s.teacher})</span>}
              </span>
            ))}
          </div>
        ))}
      </td>
      <td className="p-2">
        <div className="flex flex-wrap gap-1">
          <button disabled={busy} onClick={() => setMode(mode === 'teacher' ? null : 'teacher')} className="rounded border px-2 py-0.5 text-xs">Change teacher</button>
          <button disabled={busy} onClick={() => setMode(mode === 'edit' ? null : 'edit')} className="rounded border px-2 py-0.5 text-xs">Edit</button>
          <button disabled={busy} onClick={() => setMode(mode === 'delete' ? null : 'delete')} className="rounded border px-2 py-0.5 text-xs text-red-500">Delete</button>
        </div>
        {mode === 'teacher' && (
          <div className="mt-2 flex flex-wrap gap-1">
            <select className="auth-input max-w-56 text-xs" value={to} onChange={(e) => setTo(e.target.value)} aria-label="New teacher">
              <option value="">Choose a teacher…</option>
              {teachers.filter((t) => t.id !== c.teacher_id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <button disabled={busy || !to} onClick={() => onAct('PATCH', { action: 'transfer', teacherId: to })} className="auth-button w-auto px-2 py-0.5 text-xs">Move course</button>
          </div>
        )}
        {mode === 'edit' && (
          <div className="mt-2 flex flex-wrap gap-1">
            <input className="auth-input max-w-24 text-xs" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} maxLength={20} aria-label="Code" />
            <input className="auth-input max-w-48 text-xs" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={255} aria-label="Name" />
            <input className="auth-input max-w-24 text-xs" value={f.semester} onChange={(e) => setF({ ...f, semester: e.target.value })} maxLength={20} aria-label="Term" placeholder="Term" />
            <button disabled={busy} onClick={() => onAct('PATCH', { action: 'edit', ...f })} className="auth-button w-auto px-2 py-0.5 text-xs">Save</button>
          </div>
        )}
        {mode === 'delete' && (
          <div className="mt-2 text-xs">
            {c.attempts > 0
              ? <span className="text-amber-500">Students have taken exams here, so it cannot be deleted. Change its teacher or edit it instead.</span>
              : <button disabled={busy} onClick={() => onAct('DELETE')} className="rounded border border-red-500 px-2 py-0.5 text-red-500">Yes, delete {c.code} and its {c.exams} exam(s)</button>}
          </div>
        )}
      </td>
    </tr>
  );
}

function AddStaff({ orgId, onDone }: { orgId: string; onDone: (ok: boolean, text: string) => void }) {
  const [f, setF] = useState({ name: '', email: '', isAdmin: false, isTeacher: true });
  const [busy, setBusy] = useState(false);
  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await fetch(`/api/schools/${orgId}/staff`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    onDone(r.ok, r.ok ? d.message : d.error ?? 'Not added');
    if (r.ok) setF({ name: '', email: '', isAdmin: false, isTeacher: true });
  }
  return (
    <form onSubmit={send} className="flex flex-wrap items-end gap-2 text-sm">
      <label>Name<br /><input className="auth-input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required maxLength={255} /></label>
      <label>Email<br /><input className="auth-input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required maxLength={255} /></label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={f.isAdmin} onChange={(e) => setF({ ...f, isAdmin: e.target.checked })} /> School admin</label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={f.isTeacher} onChange={(e) => setF({ ...f, isTeacher: e.target.checked })} /> Teacher</label>
      <button disabled={busy || (!f.isAdmin && !f.isTeacher)} className="auth-button w-auto px-4">{busy ? 'Adding…' : 'Add & invite'}</button>
    </form>
  );
}

const date = (s?: string | null) => (s ? new Date(s).toLocaleDateString() : '');
const SAMPLE = 'name,email,student_no,role,password\nAung Aung,aung@school.edu,S1001,student,\nMa Hla,hla@school.edu,S1002,student,TempPass123\nU Ba,ba@school.edu,,teacher,\nDaw Mya,mya@school.edu,,admin,\nU Tun,tun@school.edu,,admin+teacher,';

function MemberRow({ m, onAct, busy, teachers }: { m: Member; onAct: (body: object) => void; busy: boolean; teachers: Member[] }) {
  const staff = m.accountRole !== 'student';
  const [admin, setAdmin] = useState(m.isAdmin);
  const [teacher, setTeacher] = useState(m.isTeacher);
  const [removing, setRemoving] = useState(false);
  const [successor, setSuccessor] = useState('');
  const others = teachers.filter((t) => t.id !== m.id);
  const changed = admin !== m.isAdmin || teacher !== m.isTeacher;
  return (
    <tr className="border-t align-top text-sm">
      <td className="p-2"><div className="font-semibold">{m.givenName || m.name}</div>
        {m.givenName && m.givenName !== m.name && <div className="text-xs opacity-60">account: {m.name}</div>}
        <div className="text-xs opacity-70">{m.email}</div></td>
      <td className="p-2">
        {staff ? (
          <div className="flex flex-col gap-1">
            <label className="flex items-center gap-1"><input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} /> School admin</label>
            <label className="flex items-center gap-1"><input type="checkbox" checked={teacher} onChange={(e) => setTeacher(e.target.checked)} /> Teacher</label>
            {changed && m.status === 'active' && (
              <button disabled={busy || (!admin && !teacher)} onClick={() => onAct({ action: 'roles', userId: m.id, isAdmin: admin, isTeacher: teacher, isStudent: false })}
                className="auth-button w-auto px-2 py-0.5 text-xs">Save roles</button>
            )}
          </div>
        ) : <span>Student{m.studentNo ? ` · ${m.studentNo}` : ''}</span>}
      </td>
      <td className="p-2 text-xs opacity-70">{m.status === 'pending' ? <span className="text-amber-500">waiting</span> : m.status === 'invited' ? <span className="text-amber-500">invited · waiting for their answer</span> : 'active'} · via {m.joinedVia}</td>
      <td className="p-2">
        {m.status === 'pending' ? (
          <span className="flex gap-2">
            <button disabled={busy} onClick={() => onAct({ action: 'approve', userId: m.id })} className="auth-button w-auto px-2 py-0.5 text-xs">Approve</button>
            <button disabled={busy} onClick={() => onAct({ action: 'reject', userId: m.id })} className="rounded border px-2 py-0.5 text-xs">Reject</button>
          </span>
        ) : m.status === 'invited' ? (
          <button disabled={busy} onClick={() => onAct({ action: 'remove', userId: m.id })} className="rounded border px-2 py-0.5 text-xs">Withdraw invitation</button>
        ) : !removing ? (
          <button disabled={busy} onClick={() => setRemoving(true)} className="rounded border px-2 py-0.5 text-xs text-red-500">Remove…</button>
        ) : (
          <div className="flex max-w-xs flex-col gap-1 text-xs">
            {m.ownedCourses > 0 && (
              <>
                <span>{m.name} teaches {m.ownedCourses} school course(s). Who takes them over (with all exams and results)?</span>
                <select className="auth-input text-xs" value={successor} onChange={(e) => setSuccessor(e.target.value)} aria-label="New teacher">
                  <option value="">Choose a teacher…</option>
                  {others.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.email})</option>)}
                </select>
                {others.length === 0 && <span className="text-amber-500">Add another teacher first.</span>}
              </>
            )}
            {staff && <span className="opacity-70">If this account exists only for this school, it is closed. Their own individual-teacher part (if any) stays.</span>}
            {!staff && <span className="opacity-70">They also leave every course of this school. Their past exam results and evidence are kept for the teachers.</span>}
            <span className="flex gap-2">
              <button disabled={busy || (m.ownedCourses > 0 && !successor)}
                onClick={() => onAct({ action: 'remove', userId: m.id, successorId: successor || undefined })}
                className="rounded border border-red-500 px-2 py-0.5 text-red-500">Confirm remove</button>
              <button onClick={() => setRemoving(false)} className="rounded border px-2 py-0.5">Cancel</button>
            </span>
          </div>
        )}
      </td>
    </tr>
  );
}

type EnrolCourse = { courseId: string; code: string; term: string; termStatus: string; section: string | null; studentNo: string | null };
type Enrolments = {
  students: { id: string; name: string; email: string; studentNo: string | null; status: string; courses: (EnrolCourse & { sectionId: string | null })[] }[];
  waiting: (EnrolCourse & { email: string; name: string })[];
};
type EnrolResult = { enrolled: number; moved: number; waiting: number; skipped: { row: number; email: string; reason: string }[] };
type Tab = 'overview' | 'requests' | 'staff' | 'students' | 'courses' | 'import';
type Say = (ok: boolean, text: string) => void;

const post = async (url: string, body: object) => {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: r.ok, d: await r.json().catch(() => ({})) };
};
// the term students are put into: the planned one (before the semester starts), else the running one
const targetTerm = (c?: SchoolCourse) => c?.terms.find((t) => t.status === 'planned') ?? c?.terms.find((t) => t.status === 'active');
const ENROL_SAMPLE = 'email,name,student_no,course_code,section\naung@school.edu,Aung Aung,S1001,CS101,A\naung@school.edu,Aung Aung,S1001,MA102,B\nhla@school.edu,Ma Hla,S1002,CS101,B';

const COURSE_SAMPLE = 'course_code,course_name,term,section,teacher_email\nCS101,Intro to programming,1/2027,A,lin@school.edu\nCS101,Intro to programming,1/2027,B,aung@school.edu\nMA102,Calculus,1/2027,A,lin@school.edu';
type CourseImport = { courses: number; terms: number; sections: number; teachersSet: number; unchanged: number; skipped: { row: number; reason: string }[] };

// a list of courses, their term, sections and the teacher of each section (one row per section)
function CourseCsv({ orgId, onDone }: { orgId: string; onDone: Say }) {
  const [csv, setCsv] = useState('');
  const [start, setStart] = useState(false);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<CourseImport | null>(null);
  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setRes(null);
    const { ok, d } = await post(`/api/schools/${orgId}/courses`, { csv, start });
    setBusy(false);
    if (ok) { setRes(d); setCsv(''); }
    onDone(ok, ok ? 'Course list imported.' : d.error ?? 'Import failed');
  }
  return (
    <form onSubmit={send} className="space-y-2">
      <input type="file" accept=".csv,text/csv" className="block text-sm" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); }} />
      <textarea className="auth-input h-28 font-mono text-xs" value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={COURSE_SAMPLE} aria-label="Course list CSV" />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={start} onChange={(e) => setStart(e.target.checked)} />
        New terms run now (otherwise they are planned and start when you start the semester)</label>
      <div className="flex gap-2">
        <button disabled={busy || !csv.trim()} className="auth-button mt-0 w-auto px-4">{busy ? 'Importing…' : 'Import courses'}</button>
        <button type="button" onClick={() => setCsv(COURSE_SAMPLE)} className="btn">Fill an example</button>
      </div>
      {res && (
        <div className="rounded border p-3 text-sm">
          <b>{res.courses}</b> new course(s) · <b>{res.terms}</b> new term(s) · <b>{res.sections}</b> new section(s) · <b>{res.teachersSet}</b> section teacher(s) changed · <b>{res.unchanged}</b> already as listed · <b>{res.skipped.length}</b> skipped
          {res.skipped.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-amber-500">{res.skipped.slice(0, 80).map((x) => <li key={x.row}>Row {x.row}: {x.reason}</li>)}</ul>}
        </div>
      )}
    </form>
  );
}

// the school's email domains: students with a verified email there are let in without waiting
function DomainEditor({ value, busy, disabled, onSave }: { value: string | null; busy: boolean; disabled: boolean; onSave: (list: string[]) => void }) {
  const saved = String(value ?? '').split(/[\s,;]+/).filter(Boolean);
  const [list, setList] = useState<string[]>(saved);
  const [add, setAdd] = useState('');
  const changed = list.join(',') !== saved.join(',');
  const push = () => {
    const d = add.trim().toLowerCase().replace(/^.*@/, '');
    if (d && !list.includes(d)) setList([...list, d]);
    setAdd('');
  };
  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {list.map((d) => (
          <span key={d} className="badge flex items-center gap-1">@{d}
            <button type="button" disabled={disabled} onClick={() => setList(list.filter((x) => x !== d))} className="opacity-60 hover:opacity-100" aria-label={`Remove ${d}`}>✕</button>
          </span>
        ))}
        {list.length === 0 && <span className="text-xs opacity-60">No domain: every student who joins with the code waits for you.</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        <input className="auth-input mt-0 max-w-64" placeholder="school.edu" value={add} disabled={disabled}
          onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); push(); } }} aria-label="Add an email domain" />
        <button type="button" disabled={disabled || !add.trim()} onClick={push} className="btn">+ Add</button>
        <button type="button" disabled={busy || disabled || !changed} onClick={() => onSave(list)} className="auth-button mt-0 w-auto px-4">Save domains</button>
        {changed && <button type="button" onClick={() => setList(saved)} className="btn">Undo</button>}
      </div>
    </div>
  );
}

function NewCourse({ orgId, teachers, onDone }: { orgId: string; teachers: Person[]; onDone: Say }) {
  const blank = { code: '', name: '', teacherId: '', term: '', sections: 'A', startsOn: '', endsOn: '', start: false };
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { ok, d } = await post(`/api/schools/${orgId}/courses`, f);
    setBusy(false);
    onDone(ok, ok ? `Course ${f.code.toUpperCase()} made for its teacher (${f.start ? 'term running now' : 'term planned: start it with the semester'}).` : d.error ?? 'Not made');
    if (ok) setF(blank);
  }
  return (
    <form onSubmit={send} className="grid gap-2 text-sm sm:grid-cols-4">
      <label>Code<input className="auth-input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} maxLength={20} required placeholder="CS101" /></label>
      <label className="sm:col-span-2">Name<input className="auth-input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={255} required placeholder="Intro to programming" /></label>
      <label>Teacher
        <select className="auth-input" value={f.teacherId} onChange={(e) => setF({ ...f, teacherId: e.target.value })} required>
          <option value="">Choose…</option>
          {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      <label>Term<input className="auth-input" value={f.term} onChange={(e) => setF({ ...f, term: e.target.value })} maxLength={20} required placeholder="1/2027" /></label>
      <div className="sm:col-span-3">Sections<div className="mt-1"><SectionPicker value={f.sections} onChange={(v) => setF({ ...f, sections: v })} /></div></div>
      <label>Starts<input type="date" className="auth-input" value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} /></label>
      <label>Ends<input type="date" className="auth-input" value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></label>
      <label className="flex items-center gap-2 sm:col-span-3"><input type="checkbox" checked={f.start} onChange={(e) => setF({ ...f, start: e.target.checked })} />
        The term is running now (otherwise it is planned, and starts when you start the semester)</label>
      <button disabled={busy || teachers.length === 0} className="auth-button mt-0 w-auto px-4">{busy ? 'Making…' : '+ Make course'}</button>
      {teachers.length === 0 && <p className="text-xs text-amber-500 sm:col-span-4">Add a teacher first (Teachers &amp; staff tab).</p>}
    </form>
  );
}

function Semester({ orgId, courses, onDone }: { orgId: string; courses: SchoolCourse[]; onDone: Say }) {
  const [name, setName] = useState('');
  const [startsOn, setStartsOn] = useState('');
  const [endsOn, setEndsOn] = useState('');
  const [picked, setPicked] = useState<string[]>([]); // [] = every course
  const [ask, setAsk] = useState<null | 'start' | 'end'>(null);
  const [busy, setBusy] = useState(false);
  const planned = [...new Set(courses.flatMap((c) => c.terms.filter((t) => t.status === 'planned').map((t) => t.name)))];
  const running = [...new Set(courses.flatMap((c) => c.terms.filter((t) => t.status === 'active').map((t) => t.name)))];
  const n = picked.length || courses.length;
  async function run(action: 'prepare' | 'start' | 'end') {
    setBusy(true); setAsk(null);
    const { ok, d } = await post(`/api/schools/${orgId}/terms`, { action, name, startsOn, endsOn, courseIds: picked });
    setBusy(false);
    onDone(ok, ok ? d.message : d.error ?? 'Not done');
  }
  return (
    <div className="space-y-3 text-sm">
      <p className="opacity-70">
        Running now: <b>{running.join(', ') || 'none'}</b> · Planned: <b>{planned.join(', ') || 'none'}</b>.
        Before the semester: <b>prepare</b> the term (every course gets it, with the same sections), import students into it, then
        <b> start</b> it on the first day. At the end, <b>end</b> it: results stay, invite links stop.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label>Term<input className="auth-input w-32" value={name} onChange={(e) => setName(e.target.value)} maxLength={20} placeholder="2/2026" list="term-names" /></label>
        <datalist id="term-names">{[...planned, ...running].map((t) => <option key={t} value={t} />)}</datalist>
        <label>Starts<input type="date" className="auth-input" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} /></label>
        <label>Ends<input type="date" className="auth-input" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} /></label>
        <button disabled={busy || !name.trim()} onClick={() => run('prepare')} className="btn">Prepare term</button>
        <button disabled={busy || !name.trim()} onClick={() => setAsk('start')} className="auth-button mt-0 w-auto px-4">Start term</button>
        <button disabled={busy || running.length === 0} onClick={() => setAsk('end')} className="btn btn-danger">End running term</button>
      </div>
      <details>
        <summary className="cursor-pointer text-xs opacity-80">{picked.length ? `Only ${picked.length} course(s) chosen` : 'For every school course'} – choose courses</summary>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {courses.map((c) => (
            <label key={c.id} className={`flex cursor-pointer items-center gap-1 rounded border px-2 py-0.5 text-xs ${picked.includes(c.id) ? 'border-blue-500 bg-blue-500/10' : ''}`}>
              <input type="checkbox" checked={picked.includes(c.id)} onChange={() => setPicked(picked.includes(c.id) ? picked.filter((x) => x !== c.id) : [...picked, c.id])} /> {c.code}
            </label>
          ))}
        </div>
      </details>
      {ask && (
        <div className="rounded-lg border border-amber-500 p-3">
          {ask === 'start'
            ? <>Start <b>{name}</b> in {n} course(s)? The term running in them now ends (its results are kept, its invite links stop).</>
            : <>End the running term in {n} course(s)? Students stay listed and results are kept; invite links stop working.</>}
          <span className="mt-2 flex gap-2">
            <button disabled={busy} onClick={() => run(ask)} className={ask === 'end' ? 'btn btn-danger' : 'auth-button mt-0 w-auto px-4'}>Yes, {ask}</button>
            <button onClick={() => setAsk(null)} className="btn">Cancel</button>
          </span>
        </div>
      )}
    </div>
  );
}

function EnrolResultBox({ r }: { r: EnrolResult }) {
  return (
    <div className="mt-3 rounded border p-3 text-sm">
      <b>{r.enrolled}</b> put into a course · <b>{r.moved}</b> already in it (section updated) · <b>{r.waiting}</b> waiting to sign up · <b>{r.skipped.length}</b> skipped
      {r.skipped.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-xs text-amber-500">
          {r.skipped.slice(0, 80).map((x) => <li key={`${x.row}${x.email}`}>{x.row ? `Row ${x.row} ` : ''}({x.email}): {x.reason}</li>)}
        </ul>
      )}
    </div>
  );
}

function AddEnrolment({ orgId, courses, onDone }: { orgId: string; courses: SchoolCourse[]; onDone: Say }) {
  const [f, setF] = useState({ email: '', name: '', studentNo: '', courseId: '', sectionId: '' });
  const [busy, setBusy] = useState(false);
  const course = courses.find((c) => c.id === f.courseId);
  const term = targetTerm(course);
  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { ok, d } = await post(`/api/schools/${orgId}/enrollments`, f);
    setBusy(false);
    onDone(ok, ok ? (d.waiting ? `${f.email} has no account yet: they wait on ${course?.code}'s list and are put in when they sign up.` : `Put into ${course?.code} (${d.term}).`) : d.error ?? 'Not added');
    if (ok) setF({ ...f, email: '', name: '', studentNo: '' });
  }
  return (
    <form onSubmit={send} className="grid gap-2 text-sm sm:grid-cols-5">
      <label className="sm:col-span-2">Email<input type="email" className="auth-input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required maxLength={255} /></label>
      <label>Name<input className="auth-input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={255} /></label>
      <label>Student ID<input className="auth-input" value={f.studentNo} onChange={(e) => setF({ ...f, studentNo: e.target.value })} maxLength={30} /></label>
      <span />
      <label className="sm:col-span-2">Course
        <select className="auth-input" value={f.courseId} onChange={(e) => setF({ ...f, courseId: e.target.value, sectionId: '' })} required>
          <option value="">Choose…</option>
          {courses.map((c) => <option key={c.id} value={c.id} disabled={!targetTerm(c)}>{c.code} – {c.name}{targetTerm(c) ? ` · ${targetTerm(c)!.name}` : ' (no term)'}</option>)}
        </select>
      </label>
      <label>Section
        <select className="auth-input" value={f.sectionId} onChange={(e) => setF({ ...f, sectionId: e.target.value })} disabled={!term}>
          <option value="">No section</option>
          {term?.sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      <button disabled={busy || !term} className="auth-button mt-0 w-auto self-end px-4">{busy ? 'Adding…' : '+ Add to course'}</button>
      {term && <p className="text-xs opacity-60 sm:col-span-5">Goes into {course?.code}&apos;s {term.status === 'planned' ? 'planned' : 'running'} term {term.name}.</p>}
    </form>
  );
}

function EnrolCsv({ orgId, onDone }: { orgId: string; onDone: (ok: boolean, text: string, r?: EnrolResult) => void }) {
  const [csv, setCsv] = useState('');
  const [busy, setBusy] = useState(false);
  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { ok, d } = await post(`/api/schools/${orgId}/enrollments`, { csv });
    setBusy(false);
    onDone(ok, ok ? 'List imported.' : d.error ?? 'Import failed', ok ? d : undefined);
    if (ok) setCsv('');
  }
  return (
    <form onSubmit={send} className="space-y-2">
      <input type="file" accept=".csv,text/csv" className="block text-sm" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); }} />
      <textarea className="auth-input h-32 font-mono text-xs" value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={ENROL_SAMPLE} aria-label="Enrolment CSV" />
      <div className="flex gap-2">
        <button disabled={busy || !csv.trim()} className="auth-button mt-0 w-auto px-4">{busy ? 'Importing…' : 'Import list'}</button>
        <button type="button" onClick={() => setCsv(ENROL_SAMPLE)} className="btn">Fill an example</button>
      </div>
    </form>
  );
}

function StudentsTab({ orgId, enrol, members, busy, onAct }: {
  orgId: string; enrol: Enrolments | null; members: Member[]; busy: boolean; onAct: (body: object, ok?: string) => void;
}) {
  const [q, setQ] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  if (!enrol) return <p className="opacity-70">Loading…</p>;
  const k = q.trim().toLowerCase();
  const shown = enrol.students.filter((s) => !k || `${s.name} ${s.email} ${s.studentNo ?? ''} ${s.courses.map((c) => c.code).join(' ')}`.toLowerCase().includes(k));
  const waiting = enrol.waiting.filter((w) => !k || `${w.name} ${w.email} ${w.studentNo ?? ''} ${w.code}`.toLowerCase().includes(k));
  void orgId;
  return (
    <div className="space-y-4">
      <input className="auth-input max-w-sm" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, ID or course" aria-label="Search students" />
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase opacity-60"><tr><th className="p-2">Student</th><th className="p-2">ID</th><th className="p-2">Courses · section (term)</th><th className="p-2"></th></tr></thead>
          <tbody>
            {shown.map((s) => (
              <tr key={s.id} className="border-t align-top">
                <td className="p-2"><b>{s.name}</b><div className="text-xs opacity-70">{s.email}</div>
                  {s.status === 'pending' && <div className="text-xs text-amber-500">waiting for approval (Requests tab)</div>}</td>
                <td className="p-2">{s.studentNo ?? '—'}</td>
                <td className="p-2">
                  <div className="flex flex-wrap gap-1">
                    {s.courses.map((c) => (
                      <Link key={c.courseId} href={`/teacher/courses/${c.courseId}?tab=students`} className="badge hover:underline" title="Change section, move to another course or remove">
                        {c.code} · {c.section ?? 'no section'} <span className="opacity-60">({c.term}{c.termStatus === 'ended' ? ', ended' : c.termStatus === 'planned' ? ', planned' : ''})</span>
                      </Link>
                    ))}
                    {s.courses.length === 0 && <span className="text-xs opacity-60">No course yet</span>}
                  </div>
                </td>
                <td className="p-2">
                  {removing !== s.id ? (
                    <button disabled={busy} onClick={() => setRemoving(s.id)} className="btn btn-danger px-2 py-0.5 text-xs">Remove…</button>
                  ) : (
                    <div className="flex max-w-56 flex-col gap-1 text-xs">
                      <span>Remove {s.name} from the school? They leave all its courses; past results are kept.</span>
                      <span className="flex gap-1">
                        <button disabled={busy} onClick={() => { setRemoving(null); onAct({ action: 'remove', userId: s.id }, 'Removed from the school.'); }} className="btn btn-danger px-2 py-0.5 text-xs">Confirm</button>
                        <button onClick={() => setRemoving(null)} className="btn px-2 py-0.5 text-xs">Cancel</button>
                      </span>
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={4} className="p-3 text-center opacity-70">{members.some((m) => m.isStudent) ? 'Nobody matches.' : 'No students yet. Add them on the Lists & import tab.'}</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="text-xs opacity-60">Tap a course to change the section, move the student to another course or take them out of it (on the course&apos;s Students tab).</p>
      {waiting.length > 0 && (
        <div>
          <h3 className="font-semibold">Still to sign up ({waiting.length})</h3>
          <p className="text-xs opacity-60">Listed for a course but no account yet. When they sign up with this email they are put in by themselves. The course&apos;s teacher sees them on its Student list tab.</p>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase opacity-60"><tr><th className="p-2">Name</th><th className="p-2">Email</th><th className="p-2">ID</th><th className="p-2">Course · section (term)</th></tr></thead>
              <tbody>
                {waiting.map((w) => (
                  <tr key={`${w.email}${w.courseId}`} className="border-t">
                    <td className="p-2">{w.name}</td><td className="p-2 text-xs">{w.email}</td><td className="p-2">{w.studentNo ?? '—'}</td>
                    <td className="p-2"><Link href={`/teacher/courses/${w.courseId}?tab=list`} className="hover:underline">{w.code} · {w.section ?? 'no section'} <span className="opacity-60">({w.term})</span></Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export default function SchoolAdminPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [csv, setCsv] = useState('');
  const [upload, setUpload] = useState<Upload | null>(null);
  const [enrolResult, setEnrolResult] = useState<EnrolResult | null>(null);
  const [courses, setCourses] = useState<{ courses: SchoolCourse[]; teachers: Person[] } | null>(null);
  const [enrol, setEnrol] = useState<Enrolments | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [askNewCode, setAskNewCode] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/schools/${orgId}`, { cache: 'no-store' });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error ?? 'Could not load the school'); return; }
    setData(d);
    if (d.me?.isAdmin) {
      const [rc, re] = await Promise.all([
        fetch(`/api/schools/${orgId}/courses`, { cache: 'no-store' }),
        fetch(`/api/schools/${orgId}/enrollments`, { cache: 'no-store' }),
      ]);
      if (rc.ok) setCourses(await rc.json());
      if (re.ok) setEnrol(await re.json());
    }
  }, [orgId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab') as Tab | null;
    if (t) setTab(t);
  }, []);
  const go = (t: Tab) => {
    setTab(t); setNotice(null);
    const u = new URL(window.location.href); u.searchParams.set('tab', t); window.history.replaceState(null, '', u);
  };
  const say: Say = (ok, text) => { setNotice({ ok, text }); if (ok) load(); };

  async function act(body: object, okText = 'Saved.') {
    setBusy(true); setNotice(null);
    const res = await fetch(`/api/schools/${orgId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    const extra = [d.coursesMoved ? `${d.coursesMoved} course(s) moved to the new teacher.` : '', d.accountClosed ? 'Their account existed only for this school and is now closed.' : '',
      d.leftCourses ? `They were taken out of ${d.leftCourses} school course(s); their past results are kept.` : '']
      .filter(Boolean).join(' ');
    setNotice(res.ok ? { ok: true, text: `${okText} ${extra}`.trim() } : { ok: false, text: d.error ?? 'Not saved' });
    if (res.ok) load();
  }

  async function courseAct(courseId: string, method: 'PATCH' | 'DELETE', body?: object) {
    setBusy(true); setNotice(null);
    const res = await fetch(`/api/schools/${orgId}/courses/${courseId}`, {
      method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined,
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    setNotice(res.ok ? { ok: true, text: method === 'DELETE' ? 'Course deleted.' : 'Course updated.' } : { ok: false, text: d.error ?? 'Not saved' });
    if (res.ok) load();
  }

  async function sendCsv(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setNotice(null); setUpload(null);
    const res = await fetch(`/api/schools/${orgId}/roster`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv }) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setNotice({ ok: false, text: d.error ?? 'Upload failed' }); return; }
    setUpload(d);
    setCsv('');
    load();
  }

  if (error) return <main className="page"><p className="text-red-500">{error}</p><Link href="/teacher/account" className="auth-link">← Account</Link></main>;
  if (!data) return <main className="page  opacity-70">Loading…</main>;
  const s = data.school;

  if (!data.me.isAdmin) {
    return (
      <main className="mx-auto max-w-3xl p-6">
        <h1 className="text-2xl font-bold">{s.name}</h1>
        <p className="mt-2 opacity-80">{data.plan ? `${data.plan.name} until ${date(data.plan.ends_at)}` : 'No active plan'}</p>
        <div className="mt-3"><PlanBanner l={data.lifecycle} /></div>
        <p className="mt-2 text-sm opacity-70">Only school admins can manage the school.</p>
      </main>
    );
  }

  const waitingPlan = data.planRequests?.find((r) => r.status === 'requested')?.plan_name;
  const members = data.members ?? [];
  const pending = members.filter((m) => m.status === 'pending');
  const staff = members.filter((m) => m.accountRole !== 'student' && (m.status === 'active' || m.status === 'invited'));
  const activeTeachers = members.filter((x) => x.isTeacher && x.status === 'active');
  const studentCount = members.filter((m) => m.isStudent && m.status === 'active').length;
  const courseList = courses?.courses ?? [];
  const writable = s.status === 'active' && data.lifecycle?.state === 'active';

  const TABS: [Tab, string, number | null][] = [
    ['overview', 'Overview', null], ['requests', 'Requests', pending.length || null], ['staff', 'Teachers & staff', staff.length],
    ['students', 'Students', studentCount], ['courses', 'Courses & semester', courseList.length], ['import', 'Lists & import', null],
  ];
  const box = 'rounded-lg border p-4';

  return (
    <main className="page space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{s.name} <span className="badge align-middle text-xs">School admin</span></h1>
        <span className="flex gap-2">
          <Link href="/teacher/account" className="btn">Account</Link>
          <Link href="/teacher/dashboard" className="btn">Dashboard</Link>
        </span>
      </div>

      {s.status !== 'active' && (
        <div className="rounded-lg border border-amber-500 p-3 text-sm">
          {s.status === 'pending' && 'Your school is waiting for approval by the WASABI team. Its plan starts when it is approved.'}
          {s.status === 'suspended' && `This school is suspended${s.reason ? `: ${s.reason}` : ''}.`}
          {s.status === 'rejected' && `This school request was not approved${s.reason ? `: ${s.reason}` : ''}.`}
        </div>
      )}
      {s.status === 'active' && <PlanBanner l={data.lifecycle} />}

      <nav className="flex flex-wrap gap-1 border-b" aria-label="School sections">
        {TABS.map(([t, label, n]) => (
          <button key={t} onClick={() => go(t)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t ? 'border-blue-500 font-semibold' : 'border-transparent opacity-70 hover:opacity-100'}`}>
            {label}{n !== null && <span className={`badge ml-1 ${t === 'requests' ? 'text-amber-500' : ''}`}>{n}</span>}
          </button>
        ))}
      </nav>
      {notice && <div className={`rounded-lg border p-3 text-sm ${notice.ok ? 'text-green-500' : 'text-red-500'}`}>{notice.text}</div>}

      {tab === 'overview' && (
        <>
          <section className="grid gap-4 sm:grid-cols-4">
            <div className={box}>
              <div className="text-xs uppercase opacity-60">Plan</div>
              <div className="mt-1 font-semibold">{data.plan?.name ?? (waitingPlan ? `${waitingPlan} (waiting)` : 'None')}</div>
              {data.plan?.ends_at && <div className="text-sm opacity-70">until {date(data.plan.ends_at)}</div>}
            </div>
            <div className={box}>
              <div className="text-xs uppercase opacity-60">Student seats</div>
              <div className="mt-1 font-semibold">{data.seats?.used ?? 0} / {data.seats?.max ?? '—'}</div>
            </div>
            <div className={box}>
              <div className="text-xs uppercase opacity-60">People</div>
              <div className="mt-1 text-sm">{staff.length} staff · {studentCount} students · {courseList.length} courses</div>
              {pending.length > 0 && <button onClick={() => go('requests')} className="text-xs text-amber-500 underline">{pending.length} waiting for you</button>}
            </div>
            <div className={box}>
              <div className="text-xs uppercase opacity-60">School code</div>
              <div className="mt-1 font-mono text-lg font-semibold tracking-widest">{s.join_code}</div>
              {!askNewCode ? (
                <><div className="text-xs opacity-60">Students find the school with it and apply; you approve them.</div><button disabled={busy || s.status !== 'active'} onClick={() => setAskNewCode(true)} className="mt-1 text-xs underline opacity-80">New code</button></>
              ) : (
                <span className="mt-1 flex flex-wrap gap-1 text-xs">The old code stops working.
                  <button onClick={() => { setAskNewCode(false); act({ action: 'new_code' }, 'New school code made.'); }} className="underline">Make new</button>
                  <button onClick={() => setAskNewCode(false)} className="underline opacity-70">Cancel</button>
                </span>
              )}
            </div>
          </section>
          <section className={box}>
            <h2 className="font-semibold">Automatic approval by email domain</h2>
            <p className="text-sm opacity-70">
              Students with a verified email on one of these domains get in without waiting. Add several (a new domain and the old one,
              students&apos; and staff&apos;s) and change them any time. Public mail like gmail.com can&apos;t be added (anyone could get in):
              students who use a personal email are let in by your uploaded list instead.
            </p>
            <DomainEditor key={s.email_domain ?? ''} value={s.email_domain} busy={busy} disabled={s.status !== 'active'}
              onSave={(list) => act({ action: 'settings', emailDomains: list }, list.length ? 'Domains saved.' : 'Domains removed.')} />
          </section>
          {s.status === 'active' && (
            <section className={box}>
              <h2 className="font-semibold">Plan: renew, change or more seats</h2>
              <p className="mb-2 text-sm opacity-70">Sends a request to the WASABI team. A renewal starts when the current plan ends, so no paid time is lost.</p>
              <PlanRequest orgId={orgId} waiting={waitingPlan ?? null} onSent={say} />
            </section>
          )}
          <section className={`${box} text-sm opacity-80`}>
            <h2 className="font-semibold">What a school admin can do</h2>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              <li>Approve or reject teachers and students who ask to join (Requests). A teacher approved here teaches on the school plan; their own individual part stays Free.</li>
              <li>Make someone a school admin and/or teacher, or remove them; removing takes them out of every school course (Teachers &amp; staff, Students).</li>
              <li>Make courses for teachers, prepare / start / end the semester (Courses &amp; semester). Tick yourself as Teacher to teach too.</li>
              <li>Put students into courses and sections before the semester, by list or one by one (Lists &amp; import). The teacher sees them in the course.</li>
              <li>Open any school course to do everything its teacher can: exams, results, sections, moving or removing students.</li>
            </ul>
          </section>
        </>
      )}

      {tab === 'requests' && (
        <section className={box}>
          <h2 className="font-semibold">Waiting to join ({pending.length})</h2>
          <p className="text-sm opacity-70">Teachers approved here teach on the school&apos;s plan (for school courses only). Students approved here take a seat; any courses you listed them for are joined at once.</p>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left">
              <thead className="text-xs uppercase opacity-60"><tr><th className="p-2">Person</th><th className="p-2">Roles</th><th className="p-2">Status</th><th className="p-2"></th></tr></thead>
              <tbody>
                {pending.map((m) => (
                  <MemberRow key={`${m.id}${m.status}`} m={m} busy={busy || !writable} onAct={(b) => act(b, (b as { action: string }).action === 'approve' ? 'Approved.' : 'Rejected.')} teachers={activeTeachers} />
                ))}
                {pending.length === 0 && <tr><td colSpan={4} className="p-3 text-center text-sm opacity-70">Nobody is waiting.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'staff' && (
        <>
          <section className={box}>
            <h2 className="font-semibold">Add a teacher or school admin</h2>
            <p className="mb-2 text-sm opacity-70">
              A new person gets an email to set their password; someone with a WASABI teacher account just joins. Roles apply to this school only.
            </p>
            <AddStaff orgId={orgId} onDone={say} />
          </section>
          <section className={box}>
            <h2 className="font-semibold">Teachers &amp; staff ({staff.length})</h2>
            <p className="text-sm opacity-70">Tick School admin to let someone run the school with you; tick Teacher (also on yourself) to teach school courses.</p>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left">
                <thead className="text-xs uppercase opacity-60"><tr><th className="p-2">Person</th><th className="p-2">Roles</th><th className="p-2">Status</th><th className="p-2"></th></tr></thead>
                <tbody>
                  {staff.map((m) => (
                    <MemberRow key={`${m.id}${m.status}${m.isAdmin}${m.isTeacher}${m.ownedCourses}`} m={m} busy={busy} onAct={(b) => act(b)} teachers={activeTeachers} />
                  ))}
                  {staff.length === 0 && <tr><td colSpan={4} className="p-3 text-center text-sm opacity-70">No staff yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {tab === 'students' && (
        <section className={box}>
          <StudentsTab orgId={orgId} enrol={enrol} members={members} busy={busy} onAct={act} />
        </section>
      )}

      {tab === 'courses' && (
        <>
          <section className={box}>
            <h2 className="font-semibold">Semester</h2>
            <Semester orgId={orgId} courses={courseList} onDone={say} />
          </section>
          <section className={box}>
            <h2 className="font-semibold">Import a course list (CSV)</h2>
            <p className="mb-2 text-sm opacity-70">
              One row per section: <code>course_code, course_name, term, section, teacher_email</code>. A teacher can have several courses;
              a course several sections; <b>each section can have its own teacher</b>. The first row&apos;s teacher owns a new course; the
              others teach their sections. Teachers must already be active teachers of the school. Running it again only adds or changes.
            </p>
            <CourseCsv orgId={orgId} onDone={say} />
          </section>
          <section className={box}>
            <h2 className="font-semibold">Make a course for a teacher</h2>
            <p className="mb-2 text-sm opacity-70">The teacher is told and finds it on their dashboard. Teachers can also make school courses themselves.</p>
            <NewCourse orgId={orgId} teachers={courses?.teachers ?? []} onDone={say} />
          </section>
          <section className={box}>
            <h2 className="font-semibold">School courses ({courseList.length})</h2>
            <p className="text-sm opacity-70">
              Open a course to manage its sections and students. Here: give it (with its exams and results) to another teacher, fix its code, name or term,
              or delete one made by mistake (only while no student has taken an exam in it).
            </p>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left">
                <thead className="text-xs uppercase opacity-60"><tr><th className="p-2">Course</th><th className="p-2">Teacher</th><th className="p-2">Terms · sections: students</th><th className="p-2"></th></tr></thead>
                <tbody>
                  {courseList.map((c) => (
                    <CourseRow key={`${c.id}${c.teacher_id}${c.code}${c.name}${c.semester}`} c={c} teachers={courses!.teachers} busy={busy}
                      onAct={(method, body) => courseAct(c.id, method, body)} />
                  ))}
                  {courses && courseList.length === 0 && <tr><td colSpan={4} className="p-3 text-center text-sm opacity-70">No school courses yet. Make one above.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {tab === 'import' && (
        <>
          <section className={box}>
            <h2 className="font-semibold">Students into courses (before or during the semester)</h2>
            <p className="text-sm opacity-70">
              One row per student per course: <code>email, name, student_no, course_code, section</code>. Students go into the course&apos;s
              <b> planned</b> term if there is one, else its running term (missing sections are made). Students with an account are in at once
              (and join the school if needed); the others wait on the course&apos;s list and are put in when they sign up. The teacher sees them in the course.
            </p>
            <div className="mt-3"><EnrolCsv orgId={orgId} onDone={(ok, text, r) => { setEnrolResult(r ?? null); say(ok, text); }} /></div>
            {enrolResult && <EnrolResultBox r={enrolResult} />}
            <h3 className="mt-5 font-semibold">Or add one student</h3>
            <div className="mt-2"><AddEnrolment orgId={orgId} courses={courseList} onDone={say} /></div>
          </section>
          <section className={box}>
            <h2 className="font-semibold">People into the school (CSV)</h2>
            <p className="text-sm opacity-70">
              Columns: <code>name, email, student_no, role, password</code>. Role: <code>student</code> (default), <code>teacher</code>,
              <code> admin</code> or <code>admin+teacher</code>. Existing accounts join at once. Students without a password are pre-approved and
              join when they sign up; staff without a password get an invitation email; with a password, the account is created now.
            </p>
            <form onSubmit={sendCsv} className="mt-2 space-y-2">
              <input type="file" accept=".csv,text/csv" className="block text-sm" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); }} />
              <textarea className="auth-input h-32 font-mono text-xs" value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={SAMPLE} aria-label="CSV text" />
              <div className="flex gap-2">
                <button disabled={busy || !csv.trim() || s.status !== 'active'} className="auth-button mt-0 w-auto px-4">{busy ? 'Uploading…' : 'Upload list'}</button>
                <button type="button" onClick={() => setCsv(SAMPLE)} className="btn">Fill an example</button>
              </div>
            </form>
            {upload && (
              <div className="mt-3 rounded border p-3 text-sm">
                <b>{upload.joined}</b> joined now · <b>{upload.created}</b> accounts created · <b>{upload.invited}</b> staff invited · <b>{upload.preApproved}</b> pre-approved · <b>{upload.skipped.length}</b> skipped
                {upload.skipped.length > 0 && (
                  <ul className="mt-2 list-disc pl-5 text-xs text-amber-500">
                    {upload.skipped.slice(0, 50).map((x) => <li key={x.row}>Row {x.row} ({x.email}): {x.reason}</li>)}
                  </ul>
                )}
              </div>
            )}
          </section>
          {(data.roster?.length ?? 0) > 0 && (
            <details className={box}>
              <summary className="cursor-pointer font-semibold">Uploaded school list ({data.roster!.length})</summary>
              <ul className="mt-2 space-y-1 text-sm">
                {data.roster!.map((r) => (
                  <li key={r.id}>{r.name} · {r.email} · {r.member_role}{r.student_no ? ` · ${r.student_no}` : ''} ·{' '}
                    {r.claimed_at ? <span className="text-green-500">joined</span> : <span className="opacity-60">not signed up yet</span>}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </main>
  );
}
