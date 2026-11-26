'use client';
// app/teacher/exams/[id]/live/page.tsx

import LiveAlerts, { WarnStudent, type LiveAlert, type LastWarning } from '@/components/LiveAlerts';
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
  warnings: number; serious: number; alerts?: LiveAlert[]; lastWarning?: LastWarning;
  // one device per student: another device of this account tried to open the exam (refused) / took over from a quiet one
  secondDevice?: number; secondDeviceAt?: string | null; deviceChanged?: number;
};
type Live = {
  now: string;
  exam: { id: string; title: string; status: string; mode?: string };
  times: { readyOpens: string; start: string; codeCloses: string; deadline: string; end: string } | null;
  examCode: { code: string; expiresAt: string; active: boolean } | null;
  students: Student[];
};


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
  const [show, setShow] = useState<'all' | 'needs' | Status>('all'); // which students the list shows
  const [q, setQ] = useState('');
  const [more, setMore] = useState<string | null>(null); // the student whose other actions (⋯) are open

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

  async function act(action: string, s: Student, extra: object = {}): Promise<boolean> {
    setError('');
    const res = await fetch(`/api/teacher/exams/${id}/live`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, studentId: s.id, ...extra }),
    }).catch(() => null);
    const d = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) { setError(d.error ?? 'Action failed'); return false; }
    load();
    return true;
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
  const at = (d: string) => new Date(d).getTime();
  const phase = !t ? { text: 'No start time set', cls: '' }
    : now < at(t.readyOpens) ? { text: `Ready room opens ${time(t.readyOpens)}`, cls: '' }
    : now < at(t.start) ? { text: `Starts in ${mmss(at(t.start) - now)}`, cls: 'live-pill-soon' }
    : now < at(t.deadline) ? { text: `Running · ${mmss(at(t.deadline) - now)} left`, cls: 'live-pill-run' }
    : { text: 'Finished', cls: '' };
  // needs you: asked to enter late, or paused after leaving fullscreen
  // a second device tried in the last 10 minutes: worth a look (talk to the student, or ban)
  const recentSecond = (s: Student) => !!s.secondDeviceAt && Date.parse(data.now) - Date.parse(s.secondDeviceAt) < 10 * 60_000;
  const needsYou = (s: Student) => s.status === 'late_waiting' || (!!s.lock && s.lock.status !== 'approved') || s.lockedOut || recentSecond(s);
  const nNeeds = data.students.filter(needsYou).length;
  const ORDER: Status[] = ['late_waiting', 'in_progress', 'ready', 'not_joined', 'submitted', 'banned'];
  const shown = data.students
    .filter((s) => (show === 'all' ? true : show === 'needs' ? needsYou(s) : s.status === show))
    .filter((s) => `${s.name} ${s.email}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(needsYou(b)) - Number(needsYou(a)) || ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.name.localeCompare(b.name));
  const STATUS: Record<Status, { label: string; cls: string }> = {
    late_waiting: { label: 'Late · waiting', cls: 'st-late' }, in_progress: { label: 'In exam', cls: 'st-in' }, ready: { label: 'Ready room', cls: 'st-ready' },
    not_joined: { label: 'Not joined', cls: 'st-none' }, submitted: { label: 'Submitted', cls: 'st-done' }, banned: { label: 'Removed', cls: 'st-out' },
  };
  const FILTERS: [typeof show, string, number][] = [
    ['all', 'All', data.students.length], ['needs', 'Needs you', nNeeds], ['in_progress', 'In exam', count('in_progress')],
    ['ready', 'Ready room', count('ready')], ['not_joined', 'Not joined', count('not_joined')], ['submitted', 'Submitted', count('submitted')],
    ['banned', 'Removed', count('banned')],
  ];
  const code = data.examCode;
  const codeLeft = code ? at(code.expiresAt) - now : 0;
  const codeLive = !!code && codeLeft > 0;
  const codeSpan = code && t ? Math.max(1, at(code.expiresAt) - at(t.start)) : 1;
  const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

  return (
    <main className="page">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Link href={`/teacher/exams/${id}`} className="btn px-3 py-1 text-xs">← Exam</Link>
        <Link href={`/teacher/exams/${id}/results`} className="btn px-3 py-1 text-xs">Results →</Link>
      </div>

      <div className="mb-5 mt-3">
        <p className="flex flex-wrap items-center gap-2">
          <span className="live-badge"><span className="live-dot" /> LIVE</span>
          <span className={`live-pill ${phase.cls}`}>{phase.text}</span>
        </p>
        <h1 className="page-title mt-1.5">{data.exam.title}</h1>
      </div>

      {data.exam.status !== 'published' && (
        <p className="mb-4 rounded-lg border border-amber-500/50 px-3 py-2 text-sm text-amber-300">This exam is {data.exam.status}, so students cannot enter it.</p>
      )}
      {error && <p className="mb-4 text-sm text-red-400">{error}</p>}

      {/* ---- the exam code: big digits, how long it still works ---- */}
      <section className={`code-card ${codeLive ? 'code-card-live' : ''}`}>
        <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Exam code · for students in the ready room</p>
        {code ? (
          <>
            <div className={`code-digits ${codeLive ? '' : 'code-digits-off'}`} aria-label={`Exam code ${code.code}`}>
              {code.code.split('').map((d, i) => <span key={i} className="code-digit">{d}</span>)}
            </div>
            {codeLive ? (
              <>
                <div className="code-bar" aria-hidden><span style={{ width: `${Math.min(100, (codeLeft / codeSpan) * 100)}%` }} /></div>
                <p className="mt-2 flex flex-wrap items-center justify-center gap-3 text-sm text-slate-300">
                  Works for <b className="font-mono text-white">{mmss(codeLeft)}</b> more
                  <button onClick={() => copyText(code.code)} className="btn px-3 py-1 text-xs">📋 Copy</button>
                </p>
              </>
            ) : <p className="mt-2 text-sm text-slate-400">Expired. Students arriving now ask to enter late: you let them in below.</p>}
          </>
        ) : (
          <p className="my-4 text-slate-300">Appears here at the start time{t ? <> · <b className="text-white">{time(t.start)}</b>{now < at(t.start) ? ` (in ${mmss(at(t.start) - now)})` : ''}</> : ''}</p>
        )}
      </section>

      <div className="mt-4"><ProctorLinks examId={id} /></div>

      {/* ---- students: one list, filter chips with counts, search ---- */}
      <section className="mt-5">
        <div className="live-filters" role="group" aria-label="Show">
          {FILTERS.map(([k, label, n]) => (k === 'all' || n > 0 || show === k) && (
            <button key={k} onClick={() => setShow(k)} aria-pressed={show === k} className={`chip-filter ${k === 'needs' && n > 0 ? 'chip-filter-hot' : ''}`}>
              {label} <span className="chip-filter-n">{n}</span>
            </button>
          ))}
        </div>
        {data.students.length > 6 && (
          <label className="search-field mt-3 max-w-sm">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input placeholder="Search a student" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search students" />
          </label>
        )}

        {shown.length === 0 ? (
          <p className="mt-4 rounded-xl border border-dashed p-6 text-center text-sm text-slate-400">{show === 'needs' ? '✓ Nobody needs you right now.' : 'No students here.'}</p>
        ) : (
          <ul className="live-grid mt-3">
            {shown.map((s) => {
              const st = STATUS[s.status];
              const when = s.status === 'ready' ? `joined ${time(s.joinedReadyAt)}` : s.status === 'late_waiting' ? `asked ${time(s.lateRequestedAt)}`
                : s.status === 'in_progress' ? `started ${time(s.startedAt)}` : s.status === 'submitted' ? `handed in ${time(s.submittedAt)}`
                : s.status === 'banned' && s.banReason ? s.banReason : '';
              // what needs doing now stays in view; the other actions open with ⋯ (top right)
              const main = [
                (s.status === 'late_waiting' || (s.status === 'ready' && t && now >= at(t.start)))
                  && <button key="late" onClick={() => act('allow_late', s)} className="auth-button mt-0 w-auto px-3 py-1 text-xs">{s.code ? 'New code' : 'Let in'}</button>,
                s.lockedOut && s.status !== 'banned' && <button key="un" onClick={() => act('reset_fails', s)} className="btn px-3 py-1 text-xs">Unlock</button>,
                // a warning the teacher is sure about (camera checks are not shown to the student by themselves)
                ['ready', 'late_waiting', 'in_progress'].includes(s.status)
                  && <WarnStudent key="warn" name={s.name} alerts={s.alerts} last={s.lastWarning} onSend={(message) => act('warn', s, { message })} />,
              ].filter(Boolean);
              const other = [
                s.status === 'in_progress' && <button key="rc" onClick={() => act('reconnect_code', s)} className="btn px-3 py-1 text-xs">Reconnect code</button>,
                ['late_waiting', 'ready', 'in_progress'].includes(s.status) && <button key="ban" onClick={() => ban(s)} className="btn btn-danger px-3 py-1 text-xs">Remove</button>,
                s.status === 'banned' && <button key="unban" onClick={() => confirm(`Let ${s.name} back in?`) && act('unban', s)} className="btn px-3 py-1 text-xs">Let back in</button>,
              ].filter(Boolean);
              const open = more === s.id;
              return (
                <li key={s.id} className={`live-row ${needsYou(s) ? 'live-row-hot' : ''}`}>
                  <div className="flex items-start gap-3">
                    <span className="live-avatar" aria-hidden>{initials(s.name || '?')}<span className={`live-online ${s.online ? 'on' : ''}`} title={s.online ? 'Online' : 'Offline'} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <b className="truncate text-slate-100">{s.name}</b>
                        <span className={`st-chip ${st.cls}`}>{st.label}</span>
                      </span>
                      <span className="hidden truncate text-xs text-slate-500 sm:block">{s.email}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                        {when && <span className="text-slate-400">{when}</span>}
                        <LiveAlerts alerts={s.alerts} warnings={s.warnings} serious={s.serious} />
                        {s.lockedOut && <span className="badge badge-bad">too many wrong codes</span>}
                        {!!s.secondDevice && <span className="badge badge-bad" title={`Another device with this student's account tried to open the exam and was refused${s.secondDeviceAt ? ` (last at ${time(s.secondDeviceAt)})` : ''}`}>🚨 2nd device tried{s.secondDevice > 1 ? ` ×${s.secondDevice}` : ''}</span>}
                        {!!s.deviceChanged && <span className="badge badge-warn" title="The first device went quiet and the student continued on another one">📱 changed device{s.deviceChanged > 1 ? ` ×${s.deviceChanged}` : ''}</span>}
                        {s.code && <span className="badge font-mono">{s.code.kind} code {s.code.code} · till {time(s.code.expiresAt)}</span>}
                      </span>
                    </span>
                    {other.length > 0 && (
                      <button onClick={() => setMore(open ? null : s.id)} className="live-more" aria-expanded={open}
                        aria-label={open ? 'Fewer actions' : 'More actions'} title={open ? 'Fewer actions' : 'More actions'}>{open ? '✕' : '⋯'}</button>
                    )}
                  </div>
                  {s.lock && (
                    <div className="mt-2 rounded-lg border border-amber-500/60 bg-amber-500/5 p-2.5 text-xs">
                      <b className="text-amber-300">⏸ Paused: left fullscreen at {time(s.lock.lockedAt)}</b>
                      <p className="mt-0.5 text-slate-300">{s.lock.reason ? `“${s.lock.reason}”` : 'Waiting for the student to write a reason…'}</p>
                      <span className="mt-2 flex flex-wrap items-center gap-2">
                        <button onClick={() => act('unlock', s, { approve: true })} className="auth-button mt-0 w-auto px-3 py-1 text-xs">Allow to continue</button>
                        <button onClick={() => confirm(`End ${s.name}'s exam now?`) && act('unlock', s, { approve: false })} className="btn btn-danger px-3 py-1 text-xs">Deny</button>
                        {s.lock.snapshotId && <button type="button" onClick={() => openSecure(`/api/teacher/snapshots/${s.lock!.snapshotId}`)} className="text-blue-300 underline">Screen then</button>}
                      </span>
                    </div>
                  )}
                  {(main.length > 0 || open) && <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">{main}{open && other}</div>}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}
