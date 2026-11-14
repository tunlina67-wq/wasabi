'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import JoinCourse from '@/components/JoinCourse';

type Exam = {
  id: string; title: string; description: string | null; durationMinutes: number;
  startTime: string | null; endTime: string | null; status: 'published' | 'closed';
  course: { code: string; name: string }; modeLabel: string; phoneAllowed: boolean; rulesOn: string[];
};
type Note = {
  id: number; type: string; title: string; body: string | null; link: string | null;
  read_at: string | null; created_at: string;
};
type Phase = 'unscheduled' | 'upcoming' | 'ready' | 'live' | 'ended' | 'closed';

const READY_ROOM_MINUTES = 30;


// Where the exam is right now, from the student's point of view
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

const PHASE: Record<Phase, { label: string; cls: string }> = {
  unscheduled: { label: 'Time not set yet', cls: 'border-amber-500 text-amber-500' },
  upcoming: { label: 'Upcoming', cls: '' },
  ready: { label: 'Ready room open', cls: 'border-green-500 text-green-500' },
  live: { label: 'In progress', cls: 'border-blue-500 text-blue-500' },
  ended: { label: 'Ended', cls: 'opacity-60' },
  closed: { label: 'Closed', cls: 'opacity-60' },
};

// "in 2 d 3 h", "in 45 min"
function until(ms: number) {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 60) return `in ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `in ${h} h ${min % 60} min`;
  return `in ${Math.floor(h / 24)} d ${h % 24} h`;
}

const fmt = (d: string | null) => (d ? new Date(d).toLocaleString() : '—');

export default function StudentDashboard() {
  const router = useRouter();
  const [exams, setExams] = useState<Exam[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [practice, setPractice] = useState<{ id: string; title: string } | null>(null);

  async function load() {
    try {
      const res = await fetch('/api/student/dashboard');
      if (res.status === 401 || res.status === 403) { router.push('/login'); return; }
      const data = await res.json();
      if (!res.ok) { setError(data.error ?? 'Could not load your dashboard'); return; }
      setExams(data.exams);
      setNotes(data.notifications);
      setPractice(data.practice);
    } catch {
      setError('Could not reach the server');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // refresh the clock every 30 s so "Upcoming" turns into "Ready room open" by itself
    const t = setInterval(() => setNow(Date.now()), 30000);
    const poll = setInterval(load, 10000); // new course / new exam / new notification appear by themselves
    return () => { clearInterval(t); clearInterval(poll); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function markRead(ids?: number[]) {
    await fetch('/api/notifications', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ids ? { ids } : {}),
    });
    const stamp = new Date().toISOString();
    setNotes(notes.map((n) => (!n.read_at && (!ids || ids.includes(n.id)) ? { ...n, read_at: stamp } : n)));
  }

  if (loading) return <main className="mx-auto max-w-4xl p-6"><p className="opacity-70">Loading…</p></main>;

  const unread = notes.filter((n) => !n.read_at).length;
  const withPhase = exams.map((e) => ({ e, p: phaseOf(e, now) }));
  const order: Phase[] = ['live', 'ready', 'upcoming', 'unscheduled'];
  const current = withPhase
    .filter((x) => order.includes(x.p))
    .sort((a, b) => order.indexOf(a.p) - order.indexOf(b.p));
  const past = withPhase.filter((x) => x.p === 'ended' || x.p === 'closed').reverse();

  return (
    <main className="mx-auto max-w-4xl p-6">
      <h1 className="mb-6 text-2xl font-bold">My exams</h1>
      <JoinCourse />
      {practice && (
        <section className="mb-8 rounded-lg border border-blue-500 p-4">
          <h2 className="text-lg font-semibold">Practice exam</h2>
          <p className="mb-3 text-sm opacity-70">Try a full serious exam before the real one: camera, photos, code, monitoring. Nothing counts.</p>
          <Link href={`/student/exams/${practice.id}`} className="auth-button inline-block px-4 py-1">Start practice</Link>
        </section>
      )}
      {error && <p className="mb-4 text-sm text-red-500">{error}</p>}

      {/* Notifications */}
      <section className="mb-8 rounded-lg border p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-lg font-semibold">
            Notifications {unread > 0 && <span className="ml-1 rounded-full bg-red-500 px-2 text-xs text-white">{unread}</span>}
          </h2>
          {unread > 0 && (
            <button onClick={() => markRead()} className="text-sm underline">Mark all as read</button>
          )}
        </div>
        {notes.length === 0 ? (
          <p className="text-sm opacity-70">No notifications yet.</p>
        ) : (
          <ul className="divide-y text-sm">
            {notes.map((n) => (
              <li key={n.id} className={`flex items-start justify-between gap-3 py-2 ${n.read_at ? 'opacity-60' : ''}`}>
                <div>
                  <p className={n.read_at ? '' : 'font-semibold'}>
                    {!n.read_at && <span className="mr-2 inline-block h-2 w-2 rounded-full bg-blue-500" />}
                    {n.title}
                  </p>
                  {n.body && <p className="opacity-80">{n.body}</p>}
                  <p className="text-xs opacity-60">{fmt(n.created_at)}</p>
                </div>
                {!n.read_at && (
                  <button onClick={() => markRead([n.id])} className="shrink-0 text-xs underline">Mark read</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Upcoming and running exams */}
      <section className="mb-8">
        <h2 className="mb-3 text-lg font-semibold">Upcoming</h2>
        {current.length === 0 && <p className="text-sm opacity-70">No upcoming exams.</p>}
        <div className="space-y-3">
          {current.map(({ e, p }) => (
            <article key={e.id} className={`rounded-lg border p-4 ${p === 'ready' || p === 'live' ? 'border-green-500' : ''}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs opacity-70">{e.course.code} – {e.course.name}</p>
                  <h3 className="text-lg font-semibold">{e.title}</h3>
                </div>
                <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs ${PHASE[p].cls}`}>{PHASE[p].label}</span>
              </div>

              <p className="mt-1 text-sm opacity-80">
                {fmt(e.startTime)} → {fmt(e.endTime)} · {e.durationMinutes} min
                {p === 'upcoming' && e.startTime && (
                  <span className="ml-2">· starts {until(new Date(e.startTime).getTime() - now)}</span>
                )}
              </p>
              {e.description && <p className="mt-2 whitespace-pre-wrap text-sm">{e.description}</p>}

              <div className="mt-3 rounded border p-3 text-sm">
                <p>
                  <b>{e.modeLabel}</b> · {e.phoneAllowed ? 'Phone or computer' : 'Computer only (no phone)'}
                </p>
                <p className="mt-1 opacity-80">
                  {e.rulesOn.length > 0 ? e.rulesOn.join(' · ') : 'No special rules'}
                </p>
              </div>

              {p === 'ready' && (
                <Link href={`/student/exams/${e.id}`} className="auth-button mt-3 inline-block px-4 py-1">
                  Enter ready room
                </Link>
              )}
              {p === 'live' && (
                <Link href={`/student/exams/${e.id}`} className="auth-button mt-3 inline-block px-4 py-1">
                  Go to exam
                </Link>
              )}
              {p === 'upcoming' && (
                <p className="mt-3 text-xs opacity-70">The ready room opens {READY_ROOM_MINUTES} minutes before the start.</p>
              )}
            </article>
          ))}
        </div>
      </section>

      {/* Past exams */}
      {past.length > 0 && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">Past</h2>
          <ul className="divide-y rounded-lg border text-sm">
            {past.map(({ e, p }) => (
              <li key={e.id} className="flex justify-between gap-3 p-3">
                <span>
                  <span className="opacity-70">{e.course.code}</span> · {e.title}
                  <span className="ml-2 opacity-60">{fmt(e.startTime)}</span>
                </span>
                <span className={`rounded-full border px-2 py-0.5 text-xs ${PHASE[p].cls}`}>{PHASE[p].label}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}