'use client';
// app/student/dashboard/page.tsx — the student's home.
// Tabs keep personal courses and each school's courses apart. In a tab: the next exam with a live countdown and the
// right button (a Light test just starts; other exams have a waiting room from 30 minutes before and an exam code),
// what else is coming, my courses (term · section), past exams. A separate "Join & find" tab: find a course, a teacher
// or a school (by its code) and the requests I sent. Notifications live in the 🔔 in the top bar.
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import JoinCourse, { type CourseStats, type OpenCourse } from '@/components/JoinCourse';
import JoinSchool from '@/components/JoinSchool';

type Exam = {
  id: string; title: string; description: string | null; durationMinutes: number;
  startTime: string | null; endTime: string | null; status: 'published' | 'closed';
  course: { id: string; code: string; name: string }; modeLabel: string; phoneAllowed: boolean; rulesOn: string[];
  space: string; school: string | null; light: boolean; myStatus: string | null;
  grade: { score: number; max: number } | null; resultOpen: boolean;
};
type School = { id: string; name: string; status: string; studentNo: string | null; isStudent?: boolean };
type Phase = 'unscheduled' | 'upcoming' | 'ready' | 'live' | 'ended' | 'closed';

const READY_ROOM_MINUTES = 30;

// where the exam is right now, for this student
function phaseOf(e: Exam, now: number): Phase {
  if (e.status === 'closed') return 'closed';
  if (!e.startTime) return 'unscheduled';
  const start = new Date(e.startTime).getTime();
  const end = e.endTime ? new Date(e.endTime).getTime() : start + e.durationMinutes * 60000;
  if (now >= end) return 'ended';
  if (now >= start) return 'live';
  if (now >= start - READY_ROOM_MINUTES * 60000) return 'ready';
  return 'upcoming';
}
const done = (e: Exam) => e.myStatus === 'submitted' || e.myStatus === 'banned';

// "2 d 03:14:09" / "03:14:09" / "14:09"
function countdown(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const sec = String(s % 60).padStart(2, '0');
  if (d) return `${d} d ${String(h).padStart(2, '0')}:${m}:${sec}`;
  return h ? `${String(h).padStart(2, '0')}:${m}:${sec}` : `${m}:${sec}`;
}
const when = (d: string | null) => (d ? new Date(d).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'time not set');
const hhmm = (d: string) => new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

// what the student can do now, and the button for it
function action(e: Exam, p: Phase): { label: string; primary: boolean } | null {
  if (done(e)) return null;
  if (e.myStatus === 'in_progress') return { label: 'Continue exam →', primary: true };
  if (p === 'live') return { label: e.light ? 'Start exam →' : 'Enter with the code →', primary: true };
  if (p === 'ready') return e.light ? { label: 'Open', primary: false } : { label: e.myStatus === 'ready' ? 'Back to the waiting room →' : 'Join waiting room →', primary: true };
  return null;
}

// how near the exam is, as a hue: 0 red (running, or within ~12 h) → ~50 yellow (~5 days) → 120 green (10+ days)
function urgencyHue(e: Exam, p: Phase, now: number): number | null {
  if (p === 'live' || p === 'ready' || e.myStatus === 'in_progress') return 0;
  if (!e.startTime) return null;
  const hrs = (new Date(e.startTime).getTime() - now) / 3_600_000;
  return Math.round(120 * Math.min(1, Math.max(0, (hrs - 12) / (240 - 12))));
}
// "Open now" / "Today" / "Tomorrow" / "In 5 days"
function nearLabel(e: Exam, p: Phase, now: number) {
  if (e.myStatus === 'in_progress' && (p === 'ended' || p === 'closed')) return 'Time is up: hand in now (late)';
  if (p === 'live' || e.myStatus === 'in_progress') return 'Open now';
  if (p === 'ready') return e.light ? 'Starts soon' : 'Waiting room open';
  if (!e.startTime) return 'Time not set';
  const day = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const days = Math.round((day(new Date(e.startTime).getTime()) - day(now)) / 86_400_000);
  return days <= 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
}

// one exam card: the essentials folded; hover, tap or focus unfolds the description and the rules
function ExamCard({ e, p, now, i, z, open, onOpen }: { e: Exam; p: Phase; now: number; i: number; z: number; open: boolean; onOpen: () => void }) {
  const start = e.startTime ? new Date(e.startTime).getTime() : null;
  const end = e.endTime ? new Date(e.endTime).getTime() : start ? start + e.durationMinutes * 60000 : null;
  const act = action(e, p);
  const hue = urgencyHue(e, p, now);
  const live = p === 'live' || e.myStatus === 'in_progress';
  const roomOpens = start ? start - READY_ROOM_MINUTES * 60000 : null;
  const left = live ? (end ? end - now : null) : start ? start - now : null;
  const overdue = e.myStatus === 'in_progress' && p === 'ended'; // late hand-ins allowed, not handed in yet
  const big = overdue ? 'LATE' : left === null ? '—' : left > 48 * 3_600_000 ? `${Math.round(left / 86_400_000)} days` : countdown(left);
  const style = { '--h': hue ?? 220, '--s': hue === null ? '15%' : '85%', '--i': i, zIndex: open ? 50 : z } as React.CSSProperties;
  return (
    <li className="exam-card" data-open={open} data-urgent={(p === 'ready' || p === 'live') && e.myStatus !== 'in_progress'} style={style} onMouseEnter={onOpen} onClick={onOpen} onFocus={onOpen}>
      <span className="exam-card-bar" aria-hidden />
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 pb-4 pt-5">
        <div className="min-w-0 flex-1">
          <p className="exam-card-accent flex items-center gap-2 text-xs font-semibold uppercase tracking-wider">
            {(live || p === 'ready') && <span className="exam-live-dot" aria-hidden />}
            {nearLabel(e, p, now)} <span className="text-slate-500">·</span> <span className="text-slate-300">{e.course.code}</span>
          </p>
          <h3 className="mt-1 truncate text-xl font-bold text-slate-50">{e.title}</h3>
          <p className="mt-0.5 text-sm text-slate-400">{when(e.startTime)} · {e.durationMinutes} min</p>
        </div>
        <div className="text-right">
          <p className="text-[11px] uppercase tracking-wide text-slate-400">{overdue ? 'time is up' : live ? 'ends in' : start ? 'starts in' : ''}</p>
          <p className="exam-card-time text-2xl font-bold tabular-nums">{big}</p>
        </div>
      </div>
      <div className="exam-more"><div>
        <div className="exam-more-inner px-5 pb-5 pt-4">
          <p className="text-sm text-slate-400">{e.course.name}</p>
          {e.description && <p className="mt-2 whitespace-pre-line text-sm text-slate-200">{e.description}</p>}
          <p className="mb-1.5 mt-4 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Rules for this exam</p>
          <div className="flex flex-wrap gap-1.5">
            <span className="exam-chip exam-chip-strong">{e.modeLabel}</span>
            <span className="exam-chip">{e.phoneAllowed ? '📱 Phone or computer' : '💻 Computer only'}</span>
            {e.rulesOn.map((x) => <span key={x} className="exam-chip">{x}</span>)}
          </div>
          <p className="mt-3 text-xs text-slate-400">
            {e.light ? 'Light test: no waiting room or code. Press Start when it begins.'
              : `Waiting room opens ${READY_ROOM_MINUTES} min before${roomOpens ? ` (${hhmm(new Date(roomOpens).toISOString())})` : ''}. Your teacher gives the exam code at the start.`}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <Link href={`/student/exams/${e.id}`} className="btn px-4 py-1.5 text-sm">Details</Link>
            {act && <Link href={`/student/exams/${e.id}`} className={`${act.primary ? 'auth-button' : 'btn'} mt-0 w-auto px-5 py-1.5 text-sm`}>{act.label}</Link>}
          </div>
        </div>
      </div></div>
    </li>
  );
}

// the upcoming exams as a stack of cards, nearest on top; all folded, the one pointed at (or tapped) unfolds
function ExamDeck({ items, now }: { items: { e: Exam; p: Phase }[]; now: number }) {
  const [pick, setPick] = useState<string | null>(null);
  const openId = pick && items.some((x) => x.e.id === pick) ? pick : null;
  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Coming up</h2>
        <span className="flex items-center gap-2 text-xs text-slate-400" title="The colour shows how near the exam is">
          soon <span className="urgency-scale h-1.5 w-16 rounded-full" /> later
        </span>
      </div>
      <ul className="exam-deck" onMouseLeave={() => setPick(null)}>
        {items.map(({ e, p }, i) => (
          <ExamCard key={e.id} e={e} p={p} now={now} i={i} z={items.length - i} open={openId === e.id} onOpen={() => setPick(e.id)} />
        ))}
      </ul>
    </section>
  );
}

type View = 'exams' | 'past' | 'join';

// one finished exam: tap it to unfold my grade (a ring with the percentage), or why there is none yet
function PastRow({ e, p, course = true }: { e: Exam; p: Phase; course?: boolean }) {
  const [open, setOpen] = useState(false);
  const status = e.myStatus === 'submitted' ? 'Handed in' : e.myStatus === 'banned' ? 'Removed' : p === 'closed' && !e.startTime ? 'Closed' : 'Missed';
  const pct = e.grade && e.grade.max > 0 ? Math.round((e.grade.score / e.grade.max) * 100) : null;
  const hue = pct === null ? 220 : Math.round(Math.min(100, pct) * 1.2); // red → yellow → green
  return (
    <li className="past-row" data-open={open}>
      <button type="button" className="past-row-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="min-w-0 flex-1 text-left">
          {course && <span className="block text-xs font-semibold uppercase tracking-wider text-blue-400">{e.course.code} · {e.course.name}</span>}
          <span className="block font-medium text-slate-100">{e.title}</span>
          <span className="block text-xs text-slate-500">{when(e.startTime)}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {e.grade
            ? <span className="grade-pill">🎓 <b>{e.grade.score}</b><span className="opacity-60"> / {e.grade.max}</span></span>
            : <span className={`badge ${e.myStatus === 'submitted' ? 'badge-ok' : e.myStatus === 'banned' ? 'badge-bad' : ''}`}>{status}</span>}
          <span className="past-row-chevron" aria-hidden>›</span>
        </span>
      </button>
      <div className="fold" data-open={open}><div>
        <div className="flex flex-wrap items-center gap-5 border-t px-4 py-4" style={{ borderColor: 'var(--line)' }}>
          {e.grade ? (
            <>
              <span className="grade-ring" style={{ '--pct': pct ?? 0, '--gh': hue } as React.CSSProperties} aria-label={`${pct}%`}>
                <span className="grade-ring-in"><b>{pct}%</b></span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs uppercase tracking-wider text-slate-400">Your grade</span>
                <span className="block text-3xl font-extrabold tabular-nums text-white">{e.grade.score}<span className="text-lg font-semibold text-slate-500"> / {e.grade.max}</span></span>
                <span className="mt-1 block text-sm text-slate-400">✓ Handed in · {e.course.code} – {e.course.name}</span>
              </span>
              {e.resultOpen && <Link href={`/student/exams/${e.id}/result`} className="auth-button mt-0 w-auto px-5">See answers →</Link>}
            </>
          ) : (
            <p className="flex items-center gap-3 text-sm text-slate-300">
              <span className="text-2xl" aria-hidden>{e.myStatus === 'submitted' ? '⏳' : e.myStatus === 'banned' ? '⛔' : '📭'}</span>
              {e.myStatus === 'submitted'
                ? <span>You handed this in. <b className="text-slate-100">Your teacher has not sent the grade yet</b>: you get a notification when it is out.{e.resultOpen && <> <Link href={`/student/exams/${e.id}/result`} className="text-blue-300 underline">See your result</Link></>}</span>
                : e.myStatus === 'banned' ? <span>You were removed from this exam. Talk to your teacher if you think this is a mistake.</span>
                : <span>You did not take this exam, so there is no grade. Talk to your teacher if this is a mistake.</span>}
            </p>
          )}
        </div>
      </div></div>
    </li>
  );
}

// one course: its exams, coming up and finished (with my grade for each finished one)
function CourseView({ course, upcoming, finished, now, onBack }: {
  course: OpenCourse; upcoming: { e: Exam; p: Phase }[]; finished: { e: Exam; p: Phase }[]; now: number; onBack: () => void;
}) {
  const [tab, setTab] = useState<'upcoming' | 'finished'>(upcoming.length ? 'upcoming' : 'finished');
  const graded = finished.filter((x) => x.e.grade && x.e.grade.max > 0);
  const pct = graded.length ? Math.round(graded.reduce((n, x) => n + x.e.grade!.score / x.e.grade!.max, 0) / graded.length * 100) : null;
  return (
    <div className="space-y-5">
      <button onClick={onBack} className="text-sm text-slate-400 hover:text-slate-200">← My courses</button>
      <div className="course-card" style={{ '--h': course.hue, '--i': 0 } as React.CSSProperties}>
        <div className="course-card-top">
          <span className="course-card-mark" aria-hidden>{course.code}</span>
          <span className="relative flex items-start justify-between gap-2">
            <span className="course-card-code">{course.code}</span>
            <span className="flex flex-wrap justify-end gap-1">
              {course.term && <span className="course-chip">{course.term}</span>}
              {course.section && <span className="course-chip">Section {course.section}</span>}
            </span>
          </span>
          <h2 className="relative mt-3 text-2xl font-bold text-white">{course.name}</h2>
          {course.teacher && <p className="relative mt-1 text-sm text-slate-200/80">{course.teacher}</p>}
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-1 px-5 py-3 text-sm text-slate-400">
          <span><b className="text-slate-100">{upcoming.length}</b> coming up</span>
          <span><b className="text-slate-100">{finished.length}</b> finished</span>
          {pct !== null && <span>average grade <b className="text-slate-100">{pct}%</b> <span className="text-xs">({graded.length} graded)</span></span>}
        </div>
      </div>

      <div className="seg-tabs seg-tabs-2" role="tablist" aria-label="Exams of this course" style={{ '--at': tab === 'upcoming' ? 0 : 1 } as React.CSSProperties}>
        <span className="seg-tabs-pill" aria-hidden />
        <button role="tab" aria-selected={tab === 'upcoming'} onClick={() => setTab('upcoming')} className="seg-tab">
          <Icon d={ICONS.calendar} /> Upcoming <span className="seg-tab-num">{upcoming.length}</span>
        </button>
        <button role="tab" aria-selected={tab === 'finished'} onClick={() => setTab('finished')} className="seg-tab">
          <Icon d={ICONS.past} /> Finished <span className="seg-tab-num">{finished.length}</span>
        </button>
      </div>

      {tab === 'upcoming' && (upcoming.length ? <ExamDeck items={upcoming} now={now} /> : (
        <div className="empty-state">
          <span className="empty-state-icon"><Icon d={ICONS.calendar} /></span>
          <p className="font-semibold text-slate-200">No exam coming up in {course.code}</p>
          <p className="mt-1 text-sm text-slate-400">New exams appear here by themselves, and you get a notification.</p>
        </div>
      ))}
      {tab === 'finished' && (finished.length ? (
        <ul className="space-y-2 text-sm">
          {finished.map(({ e, p }) => <PastRow key={e.id} e={e} p={p} course={false} />)}
        </ul>
      ) : (
        <div className="empty-state">
          <span className="empty-state-icon"><Icon d={ICONS.past} /></span>
          <p className="font-semibold text-slate-200">No finished exams yet</p>
          <p className="mt-1 text-sm text-slate-400">After an exam, it shows here with your grade once your teacher sends it.</p>
        </div>
      ))}
    </div>
  );
}

// small line icons (stroke = the text colour)
const Icon = ({ d }: { d: string[] }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {d.map((x) => <path key={x} d={x} />)}
  </svg>
);
const ICONS = {
  exams: ['M9 3h6a1 1 0 0 1 1 1v1H8V4a1 1 0 0 1 1-1z', 'M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2', 'M9 12h6', 'M9 16h4'],
  past: ['M22 10 12 5 2 10l10 5 10-5z', 'M6 12v5c3 2 9 2 12 0v-5', 'M22 10v5'],
  join: ['M12 8v8', 'M8 12h8', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z'],
  practice: ['M9 3h6', 'M10 3v6l-5.5 9.5A2 2 0 0 0 6.2 21h11.6a2 2 0 0 0 1.7-2.5L14 9V3', 'M7.5 15h9'],
  calendar: ['M8 2v4', 'M16 2v4', 'M3 10h18', 'M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z'],
};
const VIEWS: { k: View; label: string }[] = [{ k: 'exams', label: 'My exams' }, { k: 'past', label: 'Past exams' }, { k: 'join', label: 'Join & find' }];

export default function StudentDashboard() {
  const router = useRouter();
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [practice, setPractice] = useState<{ id: string; title: string } | null>(null);
  const [schools, setSchools] = useState<School[]>([]);
  const [joinTab, setJoinTab] = useState<'course' | 'teacher' | 'school'>('course');
  // the page's tabs: what is coming (and my courses), past exams with grades, joining
  const [view, setView] = useState<View>(() => {
    try { const t = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : null; return t === 'join' || t === 'past' ? t : 'exams'; } catch { return 'exams'; }
  });
  const pickView = (v: View) => {
    setView(v);
    setOpenCourse(null);
    try { const u = new URL(window.location.href); if (v !== 'exams') u.searchParams.set('tab', v); else u.searchParams.delete('tab'); window.history.replaceState(null, '', u); } catch { /* ignore */ }
  };
  const [joinedTick, setJoinedTick] = useState(0);
  const [openCourse, setOpenCourse] = useState<OpenCourse | null>(null); // a course card was tapped
  const [space, setSpace] = useState<string>(() => {
    try { return (typeof window !== 'undefined' && localStorage.getItem('wasabi.studentSpace')) || 'personal'; } catch { return 'personal'; }
  });
  const [hideWelcome, setHideWelcome] = useState(() => {
    try { return typeof window !== 'undefined' && localStorage.getItem('wasabi.hideWelcome') === '1'; } catch { return false; }
  });
  const dismissWelcome = () => { setHideWelcome(true); try { localStorage.setItem('wasabi.hideWelcome', '1'); } catch { /* storage blocked */ } };
  const pickSpace = (s: string) => { setOpenCourse(null); setSpace(s); try { localStorage.setItem('wasabi.studentSpace', s); } catch { /* storage blocked */ } };

  useEffect(() => {
    fetch('/api/schools', { cache: 'no-store' }).then((r) => r.json()).then((d) => setSchools(d.schools ?? [])).catch(() => {});
  }, [joinedTick]);

  async function load() {
    try {
      const res = await fetch('/api/student/dashboard');
      if (res.status === 401 || res.status === 403) { router.push('/login'); return; }
      const data = await res.json();
      if (!res.ok) { setError(data.error ?? 'Could not load your dashboard'); return; }
      setExams(data.exams); setPractice(data.practice); setError('');
    } catch { setError('Could not reach the server'); }
    finally { setLoading(false); }
  }
  useEffect(() => {
    load();
    const clock = setInterval(() => setNow(Date.now()), 1000);   // live countdowns
    const poll = setInterval(load, 15000);                       // new courses, exams and notifications appear by themselves
    return () => { clearInterval(clock); clearInterval(poll); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // the tabs: Personal + every school I'm a student of (or have courses / exams in)
  const tabs = useMemo(() => {
    const list: { id: string; label: string; waiting?: boolean }[] = [{ id: 'personal', label: 'Personal' }];
    for (const s of schools) if (s.status === 'active' || s.status === 'pending') list.push({ id: s.id, label: s.name, waiting: s.status === 'pending' });
    for (const e of exams) if (e.space !== 'personal' && !list.some((t) => t.id === e.space)) list.push({ id: e.space, label: e.school ?? 'School' });
    return list;
  }, [schools, exams]);
  const activeSpace = tabs.some((t) => t.id === space) ? space : 'personal';
  const school = schools.find((s) => s.id === activeSpace) ?? null;

  if (loading) return <main className="page"><p className="opacity-70">Loading…</p></main>;

  const mine = exams.filter((e) => e.space === activeSpace).map((e) => ({ e, p: phaseOf(e, now) }));
  const order: Phase[] = ['live', 'ready', 'upcoming', 'unscheduled'];
  // a paper still open after the time (late hand-ins allowed) stays here, on top, until it is handed in
  const current = mine.filter((x) => (order.includes(x.p) || (x.e.myStatus === 'in_progress' && x.p === 'ended')) && !done(x.e)).sort((a, b) => order.indexOf(a.p) - order.indexOf(b.p)
    || (a.e.startTime ? new Date(a.e.startTime).getTime() : Infinity) - (b.e.startTime ? new Date(b.e.startTime).getTime() : Infinity));
  const past = mine.filter((x) => !current.includes(x)).sort((a, b) => (b.e.startTime ?? '').localeCompare(a.e.startTime ?? ''));
  const nothingYet = exams.length === 0;
  const newGrades = exams.filter((e) => e.grade).length;
  // per course: what is coming next and how many exams are done (for the course cards)
  const courseStats: Record<string, CourseStats> = {};
  for (const { e } of mine) courseStats[e.course.id] ??= { upcoming: 0, done: 0, next: null };
  for (const { e } of current) { const st = courseStats[e.course.id]; st.upcoming++; if (!st.next) st.next = { title: e.title, when: e.startTime ? when(e.startTime) : 'time not set' }; }
  for (const { e } of past) courseStats[e.course.id].done++;
  const countIn = (id: string) => exams.filter((e) => e.space === id && !done(e) && ['live', 'ready', 'upcoming'].includes(phaseOf(e, now))).length;

  return (
    <main className="page">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">My exams</h1>
          <p className="page-sub">{current.length} coming up · {past.length} past</p>
        </div>
        {practice && (
          <Link href={`/student/exams/${practice.id}`} className="practice-btn" title="Try a practice exam with the real exam rules. Nothing counts.">
            <span className="practice-btn-icon"><Icon d={ICONS.practice} /></span>
            <span className="text-left leading-tight">Practice exam<span className="block text-[11px] font-normal opacity-70">try it, nothing counts</span></span>
          </Link>
        )}
      </div>

      {/* the page's three parts: a sliding pill marks the open one */}
      <div className="seg-tabs mb-6" role="tablist" aria-label="Page" style={{ '--at': VIEWS.findIndex((v) => v.k === view) } as React.CSSProperties}>
        <span className="seg-tabs-pill" aria-hidden />
        {VIEWS.map(({ k, label }) => (
          <button key={k} role="tab" aria-selected={view === k} onClick={() => pickView(k)} className="seg-tab">
            <Icon d={ICONS[k]} />
            <span>{label}</span>
            {k === 'past' && newGrades > 0 && <span className="seg-tab-count" title="Grades you can see">{newGrades}</span>}
          </button>
        ))}
      </div>
      {error && <p className="mb-4 text-sm text-red-400">{error}</p>}

      {view === 'join' && (
        <div className="space-y-6">
          <section className="join-hero">
            <div className="mx-auto max-w-2xl">
              <div className="text-center">
                <span className="join-hero-icon" aria-hidden><Icon d={ICONS.join} /></span>
                <h2 className="mt-3 text-2xl font-bold text-white">Join a course or school</h2>
                <p className="mt-1 text-sm text-slate-300/80">Got an invite link from your teacher? Just open it. Otherwise, find your course, your teacher or your school here.</p>
              </div>
              <div className="seg-tabs mx-auto mt-5" role="tablist" aria-label="Join" style={{ '--at': ['course', 'teacher', 'school'].indexOf(joinTab) } as React.CSSProperties}>
                <span className="seg-tabs-pill" aria-hidden />
                {([['course', 'Course', 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z|m20 20-3.5-3.5'], ['teacher', 'Teacher ID', 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z|M9 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z|M14 10h4|M14 14h3'], ['school', 'School', 'M3 21h18|M5 21V10l7-5 7 5v11|M10 21v-5h4v5']] as const).map(([k, label, d]) => (
                  <button key={k} role="tab" aria-selected={joinTab === k} onClick={() => setJoinTab(k)} className="seg-tab">
                    <Icon d={d.split('|')} /> {label}
                  </button>
                ))}
              </div>
              <div className="join-hero-body mt-4">
                {joinTab === 'school'
                  ? <JoinSchool formOnly onJoined={() => setJoinedTick((t) => t + 1)} />
                  : <JoinCourse key={joinTab} view="join" findBy={joinTab} onJoined={() => setJoinedTick((t) => t + 1)} />}
              </div>
            </div>
          </section>

          {/* how joining works, in three steps */}
          <div className="grid gap-3 sm:grid-cols-3">
            {([
              ['🔗', 'Invite link', 'Your teacher sends a link. Open it and you join, or ask to join.'],
              ['🔎', 'Find it', 'Search the course code or name, or type your teacher’s ID (like T-7K3Q9M).'],
              ['✅', 'Approved', 'If you are on your teacher’s list you join at once; otherwise your teacher accepts you.'],
            ] as const).map(([icon, title, text], i) => (
              <div key={title} className="how-tile" style={{ '--i': i } as React.CSSProperties}>
                <span className="how-tile-step">{i + 1}</span>
                <span className="text-2xl" aria-hidden>{icon}</span>
                <b className="mt-2 block text-slate-100">{title}</b>
                <span className="mt-0.5 block text-xs text-slate-400">{text}</span>
              </div>
            ))}
          </div>

          <JoinCourse view="requests" refreshKey={joinedTick} onJoined={() => setJoinedTick((t) => t + 1)} />
        </div>
      )}

      {view !== 'join' && <>
      {/* personal and school courses never mix: one tab each */}
      {tabs.length > 1 && (
        <div className="mb-5 flex gap-1 overflow-x-auto border-b" role="tablist" aria-label="Personal or school">
          {tabs.map((t) => {
            const n = countIn(t.id);
            return (
              <button key={t.id} role="tab" aria-selected={activeSpace === t.id} onClick={() => pickSpace(t.id)}
                className={`-mb-px flex shrink-0 items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${activeSpace === t.id ? 'border-blue-500 text-slate-100' : 'border-transparent text-slate-400 hover:text-slate-200'}`}>
                {t.id === 'personal' ? '👤' : '🏫'} {t.label}
                {t.waiting && <span className="badge badge-warn">waiting</span>}
                {n > 0 && <span className="badge badge-info">{n}</span>}
              </button>
            );
          })}
        </div>
      )}
      {view === 'exams' && openCourse && (
        <CourseView course={openCourse} now={now} onBack={() => setOpenCourse(null)}
          upcoming={current.filter((x) => x.e.course.id === openCourse.id)}
          finished={past.filter((x) => x.e.course.id === openCourse.id)} />
      )}
      {view === 'exams' && !openCourse && (
        <div className="min-w-0 space-y-7">
          {nothingYet && !hideWelcome && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-blue-500/30 px-4 py-3 text-sm" style={{ background: 'rgb(37 99 235 / 0.08)' }}>
              <span className="min-w-0 flex-1 text-slate-300">
                👋 <b className="text-slate-100">New here?</b> Join your school (<button onClick={() => { pickView('join'); setJoinTab('school'); }} className="text-blue-300 underline">Join &amp; find → School</button>), then your courses
                (your teacher&apos;s invite link, or Join &amp; find → Course / Teacher ID). Your exams then appear here.
              </span>
              <button onClick={dismissWelcome} className="text-slate-400 hover:text-slate-200" aria-label="Hide this tip" title="Hide">✕</button>
            </div>
          )}
          {school && (
            <p className="rounded-lg border px-3 py-2 text-sm text-slate-300" style={{ background: 'var(--surface)' }}>
              🏫 <b className="text-slate-100">{school.name}</b>
              {school.status === 'pending' ? ' · your request is waiting for the school admins'
                : school.studentNo ? ` · student ID ${school.studentNo}` : ''}
            </p>
          )}

          {/* ---------- the upcoming exams: a stack of cards, coloured by how near they are ---------- */}
          {current.length > 0 ? <ExamDeck items={current} now={now} /> : !nothingYet && (
            <div className="empty-state">
              <span className="empty-state-icon"><Icon d={ICONS.calendar} /></span>
              <p className="font-semibold text-slate-200">No exam coming up{tabs.length > 1 ? ' here' : ''}</p>
              <p className="mt-1 text-sm text-slate-400">New exams appear here by themselves, and you get a notification and an email.</p>
            </div>
          )}

          <section>
            <h2 className="mb-3 text-lg font-semibold">My courses</h2>
            <JoinCourse view="mine" refreshKey={joinedTick} space={activeSpace} stats={courseStats}
              onOpen={(c) => { setOpenCourse(c); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
          </section>
        </div>
      )}

      {/* ---------- past exams, with my grades (their own tab) ---------- */}
      {view === 'past' && (
        past.length === 0 ? (
          <p className="rounded-xl border border-dashed p-8 text-center text-sm text-slate-400">No past exams{tabs.length > 1 ? ' here' : ''} yet. Exams you took appear here, with your grade once your teacher sends it.</p>
        ) : (
            <section>
              <ul className="space-y-2 text-sm">
                {past.map(({ e, p }) => <PastRow key={e.id} e={e} p={p} />)}
              </ul>
            </section>
        )
      )}
      </>}
    </main>
  );
}
