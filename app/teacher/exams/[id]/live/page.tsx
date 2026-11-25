'use client';
// app/teacher/exams/[id]/live/page.tsx

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { openSecure } from '@/components/SecureImg';
import ProctorLinks from '@/components/ProctorLinks';
import { copyText } from '@/utils/copyText';

type Status = 'not_joined' | 'ready' | 'late_waiting' | 'in_progress' | 'submitted' | 'banned';
type Student = {
  id: string; name: string; email: string; status: Status;
  joinedReadyAt: string | null; lateRequestedAt: string | null; startedAt: string | null; submittedAt: string | null;
  online: boolean; lockedOut: boolean; banReason: string | null;
  code: { kind: 'late' | 'reconnect'; code: string; expiresAt: string } | null;
  lock: { id: number; status: string; reason: string | null; lockedAt: string; snapshotId: number | null } | null;
  warnings: number; serious: number;
};
type Live = {
  now: string;
  exam: { id: string; title: string; status: string; mode?: string };
  times: { readyOpens: string; start: string; codeCloses: string; deadline: string; end: string } | null;
  examCode: { code: string; expiresAt: string; active: boolean } | null;
  students: Student[];
};

// the order the groups appear in: things needing action first
const GROUPS: { status: Status; title: string }[] = [
  { status: 'late_waiting', title: 'Late, waiting for you' },
  { status: 'in_progress', title: 'In the exam' },
  { status: 'ready', title: 'In the ready room' },
  { status: 'not_joined', title: 'Not joined' },
  { status: 'submitted', title: 'Submitted' },
  { status: 'banned', title: 'Banned' },
];

const time = (d: string | null) => (d ? new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

function mmss(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export default function LiveExam() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [data, setData] = useState<Live | null>(null);
  const [error, setError] = useState('');
  const [offset, setOffset] = useState(0); // server clock − this PC's clock
  const [tick, setTick] = useState(Date.now());

  async function load() {
    try {
      const res = await fetch(`/api/teacher/exams/${id}/live`);
      if (res.status === 401 || res.status === 403) { router.push('/login'); return; }
      const d = await res.json();
      if (!res.ok) { setError(d.error ?? 'Could not load'); return; }
      // a Light test has no ready room or exam code: nothing to watch live, its Results show who handed in
      if (d.exam?.mode === 'light') { router.replace(`/teacher/exams/${id}/results`); return; }
      setOffset(new Date(d.now).getTime() - Date.now());
      setData(d);
      setError('');
    } catch {
      setError('Connection problem, retrying…');
    }
  }

  useEffect(() => {
    load();
    const poll = setInterval(load, 5000);              // new data every 5 s
    const clock = setInterval(() => setTick(Date.now()), 1000); // countdowns every second
    return () => { clearInterval(poll); clearInterval(clock); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function act(action: string, s: Student, extra: object = {}) {
    setError('');
    const res = await fetch(`/api/teacher/exams/${id}/live`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, studentId: s.id, ...extra }),
    });
    const d = await res.json();
    if (!res.ok) { setError(d.error ?? 'Action failed'); return; }
    load();
  }

  function ban(s: Student) {
    const reason = prompt(`Ban ${s.name} from this exam? Reason (optional):`);
    if (reason === null) return; // pressed Cancel
    act('ban', s, { reason });
  }

  if (!data) {
    return <main className="page"><p className={error ? 'text-red-500' : 'opacity-70'}>{error || 'Loading…'}</p></main>;
  }

  const now = tick + offset;
  const t = data.times;
  const count = (st: Status) => data.students.filter((s) => s.status === st).length;
  const phase = !t ? 'No start time set'
    : now < new Date(t.readyOpens).getTime() ? `Ready room opens at ${time(t.readyOpens)}`
    : now < new Date(t.start).getTime() ? `Ready room open · starts in ${mmss(new Date(t.start).getTime() - now)}`
    : now < new Date(t.deadline).getTime() ? `Running · ${mmss(new Date(t.deadline).getTime() - now)} left`
    : 'Finished';

  return (
    <main className="page">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <Link href={`/teacher/exams/${id}`} className="underline">← Back to the exam</Link>
        <Link href={`/teacher/exams/${id}/results`} className="underline">Results →</Link>
      </div>
      <div className="mb-5 mt-3 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-red-400">
            <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-red-500" /> Live
          </p>
          <h1 className="page-title">{data.exam.title}</h1>
          <p className="page-sub">{phase}</p>
        </div>
      </div>
      <div className="mb-6 grid grid-cols-3 gap-2 sm:grid-cols-6">
        {([['ready', 'ready', 'text-sky-400'], ['in_progress', 'in exam', 'text-blue-400'], ['late_waiting', 'late', 'text-amber-400'],
           ['submitted', 'submitted', 'text-green-400'], ['banned', 'removed', 'text-red-400'], ['not_joined', 'not joined', 'text-slate-400']] as const).map(([k, label, cls]) => (
          <div key={k} className="stat py-3 text-center"><div className={`stat-value text-2xl ${cls}`}>{count(k)}</div><div className="stat-label">{label}</div></div>
        ))}
      </div>

      {data.exam.status !== 'published' && (
        <p className="mb-4 text-sm text-amber-500">This exam is {data.exam.status}, so students cannot enter it.</p>
      )}
      {error && <p className="mb-4 text-sm text-red-500">{error}</p>}

      <ProctorLinks examId={id} />

      {/* The shared exam code */}
      <section className="mb-6 rounded-lg border p-4 text-center">
        <p className="text-sm opacity-70">Exam code for students in the ready room</p>
        {data.examCode ? (
          <>
            <p className={`my-2 font-mono text-5xl font-bold tracking-widest ${data.examCode.active ? '' : 'opacity-30 line-through'}`}>
              {data.examCode.code}
            </p>
            {now < new Date(data.examCode.expiresAt).getTime() ? (
              <p className="text-sm">
                Works for <b>{mmss(new Date(data.examCode.expiresAt).getTime() - now)}</b> more.
                <button onClick={() => copyText(data.examCode!.code)} className="ml-3 underline">Copy</button>
              </p>
            ) : (
              <p className="text-sm opacity-70">Expired. Students arriving now need a late code from you.</p>
            )}
          </>
        ) : (
          <p className="my-3 opacity-70">Appears here at the start time{t ? ` (${time(t.start)})` : ''}.</p>
        )}
      </section>

      {/* Students, grouped */}
      {GROUPS.map(({ status, title }) => {
        const list = data.students.filter((s) => s.status === status);
        if (list.length === 0) return null;
        return (
          <section key={status} className={`mb-4 rounded-lg border p-4 ${status === 'late_waiting' ? 'border-amber-500' : ''}`}>
            <h2 className="mb-2 font-semibold">{title} ({list.length})</h2>
            <ul className="divide-y text-sm">
              {list.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div>
                    <span className={`mr-2 inline-block h-2 w-2 rounded-full ${s.online ? 'bg-green-500' : 'bg-gray-400'}`}
                      title={s.online ? 'Online' : 'Offline'} />
                    <b>{s.name}</b> <span className="opacity-60">{s.email}</span>
                    <span className="ml-2 text-xs opacity-60">
                      {status === 'ready' && `joined ${time(s.joinedReadyAt)}`}
                      {status === 'late_waiting' && `asked ${time(s.lateRequestedAt)}`}
                      {status === 'in_progress' && `started ${time(s.startedAt)}`}
                      {status === 'submitted' && `submitted ${time(s.submittedAt)}`}
                      {status === 'banned' && s.banReason && `reason: ${s.banReason}`}
                    </span>
                    {s.lockedOut && <span className="ml-2 text-xs text-red-500">too many wrong codes</span>}
                        {s.lock && (
                        <div className="mt-1 rounded border border-amber-500 p-2 text-xs">
                          <b className="text-amber-500">⏸ Paused: left fullscreen at {time(s.lock.lockedAt)}</b>
                          <p>{s.lock.reason ? `Reason: ${s.lock.reason}` : 'Waiting for the student to write a reason…'}</p>
                          {s.lock.snapshotId && (
                            <button type="button" onClick={() => openSecure(`/api/teacher/snapshots/${s.lock!.snapshotId}`)} className="underline">Screen at that moment</button>
                          )}
                          <span className="ml-3 inline-flex gap-3">
                            <button onClick={() => act('unlock', s, { approve: true })} className="auth-button px-2 py-0.5">Allow to continue</button>
                            <button onClick={() => confirm(`End ${s.name}'s exam now?`) && act('unlock', s, { approve: false })}
                              className="text-red-500 underline">Deny (end exam)</button>
                          </span>
                        </div>
                      )}
                    {s.warnings > 0 && <span className="ml-2 rounded border border-amber-500 px-1 text-xs text-amber-500">{s.warnings} warning(s)</span>}
                    {s.serious > 0 && <span className="ml-2 rounded border border-red-500 px-1 text-xs text-red-500">{s.serious} serious</span>}
                    {s.code && (
                      <span className="ml-2 rounded border px-1 font-mono text-xs">
                        {s.code.kind} code {s.code.code} · until {time(s.code.expiresAt)}
                      </span>
                    )}
                  </div>
                  <div className="flex gap-3">
                    {(status === 'late_waiting' || (status === 'ready' && t && now >= new Date(t.start).getTime())) && (
                      <button onClick={() => act('allow_late', s)} className="auth-button px-3 py-0.5 text-sm">
                        {s.code ? 'New code' : 'Allow'}
                      </button>
                    )}
                    {status === 'in_progress' && (
                      <button onClick={() => act('reconnect_code', s)} className="rounded border px-3 py-0.5">
                        Reconnect code
                      </button>
                    )}
                    {s.lockedOut && status !== 'banned' && (
                      <button onClick={() => act('reset_fails', s)} className="underline">Unlock</button>
                    )}
                    {['late_waiting', 'ready', 'in_progress'].includes(status) && (
                      <button onClick={() => ban(s)} className="text-red-500 underline">Ban</button>
                    )}
                    {status === 'banned' && (
                      <button onClick={() => confirm(`Let ${s.name} back in?`) && act('unban', s)} className="underline">Unban</button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </main>
  );
}
