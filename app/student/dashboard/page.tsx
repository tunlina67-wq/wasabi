'use client';
// app/student/dashboard/page.tsx — the student's home.
// Tabs keep personal courses and each school's courses apart. In a tab: the next exam with a live countdown and the
// right button (a Light test just starts; other exams have a waiting room from 30 minutes before and an exam code),
// what else is coming, my courses (term · section), past exams. A separate "Join & find" tab: find a course, a teacher
// or a school (by its code) and the requests I sent. Notifications live in the 🔔 in the top bar.
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import JoinCourse from '@/components/JoinCourse';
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
export default function StudentDashboard() {
  const router = useRouter();
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [practice, setPractice] = useState<{ id: string; title: string } | null>(null);
  const [schools, setSchools] = useState<School[]>([]);
  const [joinTab, setJoinTab] = useState<'course' | 'teacher' | 'school'>('course');
  const [view, setView] = useState<'exams' | 'join'>(() => {
    try { return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tab') === 'join' ? 'join' : 'exams'; } catch { return 'exams'; }
  });
  const pickView = (v: 'exams' | 'join') => {
    setView(v);
    try { const u = new URL(window.location.href); if (v === 'join') u.searchParams.set('tab', 'join'); else u.searchParams.delete('tab'); window.history.replaceState(null, '', u); } catch { /* ignore */ }
  };
  const [joinedTick, setJoinedTick] = useState(0);
  const [space, setSpace] = useState<string>(() => {
    try { return (typeof window !== 'undefined' && localStorage.getItem('wasabi.studentSpace')) || 'personal'; } catch { return 'personal'; }
  });
  const [hideWelcome, setHideWelcome] = useState(() => {
    try { return typeof window !== 'undefined' && localStorage.getItem('wasabi.hideWelcome') === '1'; } catch { return false; }
  });
  const dismissWelcome = () => { setHideWelcome(true); try { localStorage.setItem('wasabi.hideWelcome', '1'); } catch { /* storage blocked */ } };
  const pickSpace = (s: string) => { setSpace(s); try { localStorage.setItem('wasabi.studentSpace', s); } catch { /* storage blocked */ } };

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
  const current = mine.filter((x) => order.includes(x.p) && !done(x.e)).sort((a, b) => order.indexOf(a.p) - order.indexOf(b.p)
    || (a.e.startTime ? new Date(a.e.startTime).getTime() : Infinity) - (b.e.startTime ? new Date(b.e.startTime).getTime() : Infinity));
  const past = mine.filter((x) => !current.includes(x)).sort((a, b) => (b.e.startTime ?? '').localeCompare(a.e.startTime ?? ''));
  const nothingYet = exams.length === 0;
  const countIn = (id: string) => exams.filter((e) => e.space === id && !done(e) && ['live', 'ready', 'upcoming'].includes(phaseOf(e, now))).length;

  return (
    <main className="page">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">My exams</h1>
          <p className="page-sub">{current.length} coming up · {past.length} past</p>
        </div>
        {practice && <Link href={`/student/exams/${practice.id}`} className="btn">🧪 Practice exam</Link>}
      </div>

      <div className="mb-5 inline-flex gap-1 rounded-xl border p-1" role="tablist" aria-label="Page" style={{ background: 'var(--surface)' }}>
        {([['exams', '📝 My exams'], ['join', '➕ Join & find']] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={view === k} onClick={() => pickView(k)}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${view === k ? 'bg-blue-500/20 text-slate-100' : 'text-slate-400 hover:text-slate-200'}`}>{label}</button>
        ))}
      </div>
      {error && <p className="mb-4 text-sm text-red-400">{error}</p>}

      {view === 'join' && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <section className="rounded-xl border p-5" style={{ background: 'var(--surface)' }}>
            <h2 className="mb-1 text-lg font-semibold">Join</h2>
            <p className="mb-3 text-sm text-slate-400">Find a course by its name or code, a teacher by their Teacher ID, or your school by its code.</p>
            <div className="mb-4 grid grid-cols-3 gap-1 rounded-lg border p-1" role="tablist" aria-label="Join" style={{ background: 'var(--surface-2)' }}>
              {([['course', '🔎 Course'], ['teacher', '🆔 Teacher ID'], ['school', '🏫 School']] as const).map(([k, label]) => (
                <button key={k} role="tab" aria-selected={joinTab === k} onClick={() => setJoinTab(k)}
                  className={`rounded-md px-2 py-1.5 text-sm font-semibold ${joinTab === k ? 'bg-blue-500/20 text-slate-100' : 'text-slate-400 hover:text-slate-200'}`}>{label}</button>
              ))}
            </div>
            {joinTab === 'school'
              ? <JoinSchool formOnly onJoined={() => setJoinedTick((t) => t + 1)} />
              : <JoinCourse key={joinTab} view="join" findBy={joinTab} onJoined={() => setJoinedTick((t) => t + 1)} />}
          </section>
          <div className="min-w-0">
            <JoinCourse view="requests" refreshKey={joinedTick} onJoined={() => setJoinedTick((t) => t + 1)} />
          </div>
        </div>
      )}

      {view === 'exams' && <>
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
      <div>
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

          {/* ---------- the next exam ---------- */}
          {current[0] ? (() => {
            const { e, p } = current[0];
            const start = e.startTime ? new Date(e.startTime).getTime() : null;
            const end = e.endTime ? new Date(e.endTime).getTime() : start ? start + e.durationMinutes * 60000 : null;
            const act = action(e, p);
            const roomOpens = start ? start - READY_ROOM_MINUTES * 60000 : null;
            return (
              <section className="overflow-hidden rounded-2xl border" style={{ background: 'linear-gradient(120deg, rgb(37 99 235 / 0.22), rgb(14 165 233 / 0.07) 60%, var(--surface))', borderColor: 'rgb(59 130 246 / 0.4)' }}>
                <div className="flex flex-wrap items-center justify-between gap-5 p-5">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wider text-blue-300">Next exam · {e.course.code} – {e.course.name}</p>
                    <h2 className="mt-1 text-2xl font-bold">{e.title}</h2>
                    <p className="mt-1 text-sm text-slate-300">{when(e.startTime)} · {e.durationMinutes} min · {e.modeLabel}</p>
                    <p className="mt-2 text-xs text-slate-400">
                      {e.light ? 'Light test: no waiting room or code. Press Start when it begins.'
                        : `Waiting room opens ${READY_ROOM_MINUTES} min before${roomOpens ? ` (${hhmm(new Date(roomOpens).toISOString())})` : ''}. Your teacher gives the exam code at the start.`}
                    </p>
                  </div>
                  <div className="text-right">
                    {p === 'live' ? (
                      <>
                        <p className="text-xs uppercase tracking-wide text-green-300">open now · ends in</p>
                        <p className="text-3xl font-bold tabular-nums text-white">{end ? countdown(end - now) : '—'}</p>
                      </>
                    ) : start ? (
                      <>
                        <p className="text-xs uppercase tracking-wide text-slate-400">starts in</p>
                        <p className="text-3xl font-bold tabular-nums text-white">{countdown(start - now)}</p>
                      </>
                    ) : <p className="text-lg text-slate-300">Time not set yet</p>}
                    {act && <Link href={`/student/exams/${e.id}`} className={`${act.primary ? 'auth-button' : 'btn'} mt-3 w-auto px-6`}>{act.label}</Link>}
                  </div>
                </div>
                {e.rulesOn.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 border-t px-5 py-3" style={{ borderColor: 'rgb(59 130 246 / 0.25)' }}>
                    <span className="badge badge-accent">{e.phoneAllowed ? 'Phone or computer' : 'Computer only'}</span>
                    {e.rulesOn.slice(0, 8).map((x) => <span key={x} className="badge">{x}</span>)}
                    {e.rulesOn.length > 8 && <Link href={`/student/exams/${e.id}`} className="badge">+{e.rulesOn.length - 8} more</Link>}
                  </div>
                )}
              </section>
            );
          })() : !nothingYet && (
            <p className="rounded-xl border border-dashed p-6 text-center text-sm text-slate-400">No exam coming up{tabs.length > 1 ? ' here' : ''}. New ones appear by themselves, and you get a notification and an email.</p>
          )}

          {current.length > 1 && (
            <section>
              <h2 className="mb-3 text-lg font-semibold">Also coming up</h2>
              <ul className="divide-y overflow-hidden rounded-xl border" style={{ background: 'var(--surface)' }}>
                {current.slice(1).map(({ e, p }) => {
                  const act = action(e, p);
                  const start = e.startTime ? new Date(e.startTime).getTime() : null;
                  return (
                    <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">{e.course.code}</p>
                        <p className="font-semibold">{e.title}</p>
                        <p className="text-xs text-slate-400">{when(e.startTime)} · {e.durationMinutes} min · {e.modeLabel}</p>
                      </div>
                      <div className="flex items-center gap-3">
                        {start && p !== 'live' && <span className="font-mono text-sm tabular-nums text-slate-300">{countdown(start - now)}</span>}
                        {act ? <Link href={`/student/exams/${e.id}`} className={`${act.primary ? 'auth-button' : 'btn'} mt-0 w-auto px-4 py-1.5 text-sm`}>{act.label}</Link>
                          : <Link href={`/student/exams/${e.id}`} className="btn px-3 py-1 text-xs">Details</Link>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <section>
            <h2 className="mb-3 text-lg font-semibold">My courses</h2>
            <JoinCourse view="mine" refreshKey={joinedTick} space={activeSpace} />
          </section>

          {past.length > 0 && (
            <section>
              <h2 className="mb-3 text-lg font-semibold">Past exams</h2>
              <ul className="divide-y overflow-hidden rounded-xl border text-sm" style={{ background: 'var(--surface)' }}>
                {past.map(({ e, p }) => (
                  <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <span className="min-w-0">
                      <span className="text-slate-400">{e.course.code}</span> · <span className="font-medium">{e.title}</span>
                      <span className="ml-2 text-xs text-slate-500">{when(e.startTime)}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <span className={`badge ${e.myStatus === 'submitted' ? 'badge-ok' : e.myStatus === 'banned' ? 'badge-bad' : ''}`}>
                        {e.myStatus === 'submitted' ? 'Handed in' : e.myStatus === 'banned' ? 'Removed' : p === 'closed' ? 'Closed' : 'Missed'}
                      </span>
                      {e.grade && (
                        <span className="font-semibold tabular-nums" title="Your final grade">
                          🎓 {e.grade.score}<span className="font-normal text-slate-500"> / {e.grade.max}</span>
                        </span>
                      )}
                      {e.myStatus === 'submitted' && (e.resultOpen
                        ? <Link href={`/student/exams/${e.id}/result`} className="btn px-2.5 py-0.5 text-xs">{e.grade ? 'Details' : 'Result'}</Link>
                        : <span className="text-xs text-slate-500">grade not out yet</span>)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

      </div>
      </>}
    </main>
  );
}
