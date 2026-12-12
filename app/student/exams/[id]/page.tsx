'use client';
// app/student/exams/[id]/page.tsx  (the waiting room) 

import TeacherWarning from '@/components/TeacherWarning';
import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { TECHNICAL_NOTE } from '@/utils/cheating';
import CameraConsent from '@/components/CameraConsent';
import IdentityPhoto from '@/components/IdentityPhoto';

type State = {
  now: string;
  exam: {
    id: string; title: string; description: string | null; course: { code: string; name: string };
    isPractice: boolean; modeLabel: string; durationMinutes: number; phoneAllowed: boolean;
    allowLateEntry: boolean; allowLateSubmit?: boolean; reconnectCode: boolean; rulesOn: string[]; cheating?: string[]; cheatingNote?: string;
    camera: boolean; microphone: boolean; snapshots: boolean; identityPhotos: boolean;
    honestyPledge?: boolean; requireFullscreen?: boolean; screenShare?: boolean; forwardOnly?: boolean; minMinutesBeforeSubmit?: number; codeMinutes?: number; light?: boolean;
  };
  times: { readyOpens: string; start: string; codeCloses: string; deadline: string; end: string } | null;
  attempt: {
    status: 'ready' | 'late_waiting' | 'in_progress' | 'submitted' | 'banned';
    joinedReadyAt: string | null; startedAt: string | null; banReason: string | null;
    triesLeft: number; onTime: boolean;
  } | null;
  idPhotos: { join: boolean; entry: boolean };
  sameBrowser: boolean;
  otherDevice?: boolean; // this exam is open on another device of this account right now: this one may not join
  lateAllowed: boolean;
  practiceCode: string | null;
  masterToken?: boolean; // the owner's test student: may enter at once
};

function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h} h ${mm}:${ss}` : `${mm}:${ss}`;
}
const hhmm = (d: string) => new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export default function ReadyRoom() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [s, setS] = useState<State | null>(null);
  const [error, setError] = useState('');
  const [offset, setOffset] = useState(0);
  const [tick, setTick] = useState(Date.now());
  const [code, setCode] = useState('');
  const [pledge, setPledge] = useState(false); // the honesty statement, when the exam asks for it
  const [busy, setBusy] = useState(false);
  const [needReconnect, setNeedReconnect] = useState(false);
  const [mediaOk, setMediaOk] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/student/exams/${id}`);
      if (res.status === 401 || res.status === 403) { router.push('/login'); return; }
      const d = await res.json();
      if (!res.ok) { setError(d.error ?? 'Could not load the exam'); return; }
      setOffset(new Date(d.now).getTime() - Date.now());
      setS(d);
    } catch {
      setError('Connection problem, retrying…');
    }
  }, [id, router]);

  useEffect(() => {
    load();
    const poll = setInterval(load, 15000);
    const clockTimer = setInterval(() => setTick(Date.now()), 1000);
    return () => { clearInterval(poll); clearInterval(clockTimer); };
  }, [load]);

  async function send(action: string, extra: object = {}) {
    setError('');
    setBusy(true);
    try {
      const res = await fetch(`/api/student/exams/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...extra }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error ?? 'Something went wrong');
        if (action === 'resume' && res.status === 403) setNeedReconnect(true);
        load();
        return false;
      }
      return true;
    } catch {
      setError('Could not reach the server');
      return false;
    } finally {
      setBusy(false);
    }
  }

  // fullscreen exams: ask for fullscreen right now, inside the click (a browser refuses it a moment later), so the exam
  // opens already in fullscreen. If entering then fails (a wrong code…), leave fullscreen again.
  // Not when the exam shares the screen: the "choose what to share" window can drop a page out of fullscreen (which
  // would count as leaving it), so there the student shares first and then goes fullscreen with one click.
  const goFull = () => {
    if (!s?.exam.requireFullscreen || s.exam.screenShare || document.fullscreenElement) return;
    document.documentElement.requestFullscreen?.()
      // Keyboard Lock (Chrome / Edge, fullscreen only): PrintScreen, the Windows key, Alt+Tab ... go to the exam page,
      // not to Windows. It stays on when the page moves on to the exam itself.
      .then(() => (navigator as any).keyboard?.lock?.())
      .catch(() => { /* the exam page asks again */ });
  };
  const leaveFull = () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
  async function enter(e: React.FormEvent) {
    e.preventDefault();
    goFull();
    if (await send('enter', { code, consent: mediaOk, pledge })) router.push(`/student/exams/${id}/take`);
    else { setCode(''); leaveFull(); }
  }
  async function resume() { goFull(); if (await send('resume')) router.push(`/student/exams/${id}/take`); else leaveFull(); }
  async function masterEnter() { goFull(); if (await send('master_enter')) router.push(`/student/exams/${id}/take`); else leaveFull(); }
  // Light test: no waiting room and no code
  async function startLight() { goFull(); if (await send('start', { pledge })) router.push(`/student/exams/${id}/take`); else leaveFull(); }
  async function restart() {
    if (!confirm('Start the practice exam again from the beginning?')) return;
    if (await send('practice_restart')) { setCode(''); setNeedReconnect(false); load(); }
  }

  if (!s) {
    return <main className="mx-auto max-w-2xl p-6"><p className={error ? 'text-red-500' : 'opacity-70'}>{error || 'Loading…'}</p></main>;
  }

  const now = tick + offset;
  const t = s.times;
  const at = (d: string) => new Date(d).getTime();
  const a = s.attempt;
  const ended = t ? now >= at(t.deadline) : false;
  const needsMedia = s.exam.camera || s.exam.microphone;
  const practice = s.exam.isPractice;

  const needPledge = Boolean(s.exam.honestyPledge) && a?.status !== 'in_progress';
  const codeBox = (label: string) => (
    <form onSubmit={enter} className="mt-4 space-y-2">
      {needPledge && (
        <label className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm ${pledge ? 'border-green-600/60 bg-green-500/10' : 'border-amber-500/50'}`}>
          <input type="checkbox" className="mt-0.5" checked={pledge} onChange={(e) => setPledge(e.target.checked)} />
          <span><b>I will not use outside help</b> during this exam: no other people, websites, AI tools or materials that are not allowed.
            <span className="block text-xs opacity-70">The time you tick this is recorded.</span></span>
        </label>
      )}
      <label className="block text-sm">{label}</label>
      <div className="flex gap-2">
        <input className="auth-input text-center font-mono text-2xl tracking-widest" inputMode="numeric"
          autoComplete="one-time-code" maxLength={6} placeholder="••••••" value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus />
        <button className="auth-button px-6" disabled={busy || code.length !== 6 || (needsMedia && !mediaOk) || (needPledge && !pledge)}>Enter</button>
      </div>
      {needsMedia && !mediaOk && <p className="text-xs text-amber-500">Test your camera and tick &quot;I agree&quot; below first.</p>}
      {a && a.triesLeft < 5 && <p className="text-xs text-amber-500">{a.triesLeft} tries left</p>}
    </form>
  );

  let body: React.ReactNode;

  if (!t) {
    body = <p>Your teacher has not set a start time yet.</p>;
  } else if (a?.status === 'banned') {
    body = (
      <>
        <p className="text-red-500">You have been removed from this exam{a.banReason ? `: ${a.banReason}` : ''}. Please talk to your teacher.</p>
        {practice && (
          <>
            <Link href={`/student/exams/${id}/result`} className="auth-button mt-4 inline-block px-6 py-2">See what was recorded</Link>
            <button onClick={restart} disabled={busy} className="mt-4 block w-full text-xs underline opacity-70">Start the practice again</button>
          </>
        )}
      </>
    );
  } else if (a?.status === 'submitted') {
    body = practice ? (
      <>
        <p>You finished the practice exam.</p>
        <Link href={`/student/exams/${id}/result`} className="auth-button mt-4 inline-block px-6 py-2">See your result</Link>
      </>
    ) : <p>You have submitted this exam. Well done!</p>;
  } else if (s.otherDevice) {
    // one device per student: another device of this account has the exam open right now
    body = (
      <div className="text-left">
        <p className="text-lg font-bold text-red-300">🚫 This exam is open on another device</p>
        <p className="mt-2 text-sm text-slate-300">
          Your account already joined this exam on another computer or phone. Only one device can take an exam: close the exam here and use
          that device. Your teacher can see that a second device tried to open it.
        </p>
        <p className="mt-2 text-sm text-slate-400">Did that device stop working (battery, crash)? Wait 2 minutes, then press Try again, or ask your teacher.</p>
        <button onClick={() => load()} disabled={busy} className="btn mt-4">Try again</button>
      </div>
    );
  } else if (ended && !(a?.status === 'in_progress' && s.exam.allowLateSubmit)) {
    body = <p>This exam has ended.</p>;
  } else if (a?.status === 'in_progress') {
    body = (
      <>
        {ended
          ? <p className="font-semibold text-red-300">⚠ Time is up, and you have not handed in yet. Continue and submit: it is marked late.</p>
          : <p>You are in this exam. Time left: <b>{clock(at(t.deadline) - now)}</b></p>}
        {!s.sameBrowser && <p className="mt-2 text-sm text-slate-400">Lost your connection or closed the page? That is a technical issue, not cheating: continue where you stopped.</p>}
        {needReconnect
          ? codeBox('You opened the exam in a different browser. Enter the reconnect code from your teacher:')
          : <button onClick={resume} disabled={busy} className="auth-button mt-4 px-6">
              {s.sameBrowser ? 'Continue the exam' : 'Continue here'}
            </button>}
      </>
    );
  } else if (s.exam.light) {
    // Light test: a countdown, then the student starts it themselves (no waiting room, no exam code)
    body = now < at(t.start) ? (
      <>
        <p className="text-sm uppercase tracking-wide opacity-70">Starts at {hhmm(t.start)}</p>
        <p className="mt-1 text-5xl font-bold tabular-nums">{clock(at(t.start) - now)}</p>
        <p className="mt-2 text-sm opacity-70">This is a Light test: no waiting room and no code. Come back at the start time (or keep this page open) and press Start.</p>
      </>
    ) : (
      <>
        <p className="font-semibold text-green-400">The exam is open.</p>
        <p className="text-sm opacity-70">It ends at {hhmm(t.deadline)} ({clock(at(t.deadline) - now)} left).</p>
        {needPledge && (
          <label className={`mx-auto mt-3 flex max-w-md cursor-pointer items-start gap-3 rounded-lg border p-3 text-left text-sm ${pledge ? 'border-green-600/60 bg-green-500/10' : 'border-amber-500/50'}`}>
            <input type="checkbox" className="mt-0.5" checked={pledge} onChange={(e) => setPledge(e.target.checked)} />
            <span><b>I will not use outside help</b> during this exam.<span className="block text-xs opacity-70">The time you tick this is recorded.</span></span>
          </label>
        )}
        <button onClick={startLight} disabled={busy || (needPledge && !pledge)} className="auth-button mt-4 w-auto px-8 py-3 text-base">Start exam →</button>
      </>
    );
  } else if (a && s.exam.identityPhotos && !s.idPhotos.join) {
    // step right after joining: identity photo 1
    body = <IdentityPhoto examId={id} step="join" onDone={load} />;
  } else if (now < at(t.readyOpens)) {
    body = <p>The waiting room opens at <b>{hhmm(t.readyOpens)}</b>, in {clock(at(t.readyOpens) - now)}. The exam starts at {hhmm(t.start)}.</p>;
  } else if (now < at(t.start)) {
    body = a?.status === 'ready' ? (
      <>
        <p className="text-green-500">✔ You are in the waiting room.</p>
        <p className="mt-2 text-4xl font-bold">{clock(at(t.start) - now)}</p>
        <p className="text-sm opacity-70">until the start. Keep this page open. When the exam starts, your teacher will give you a 6-digit exam code.</p>
        {practice && (
          <button onClick={async () => { if (await send('practice_start')) load(); }} disabled={busy}
            className="mt-4 rounded border px-4 py-1 text-sm">
            Skip waiting (practice only)
          </button>
        )}
      </>
    ) : (
      <>
        <p>The exam starts at <b>{hhmm(t.start)}</b> ({clock(at(t.start) - now)}).</p>
        <p className="mt-1 text-sm opacity-70">Join now. Only students in the waiting room before the start can use the exam code.</p>
        <button onClick={async () => { if (await send('join')) load(); }} disabled={busy || (needsMedia && !mediaOk)}
          className="auth-button mt-4 px-6">
          Join waiting room
        </button>
        {needsMedia && !mediaOk && <p className="mt-2 text-xs text-amber-500">Test your camera and tick &quot;I agree&quot; below first.</p>}
      </>
    );
  } else if (a?.status === 'ready' && a.onTime && now < at(t.codeCloses)) {
    body = (
      <>
        <p className="font-semibold">The exam has started.</p>
        <p className="text-sm opacity-70">The exam code works for {clock(at(t.codeCloses) - now)} more.</p>
        {practice && s.practiceCode && (
          <div className="mx-auto mt-4 max-w-xs rounded-lg border-2 border-dashed p-3">
            <p className="text-xs opacity-70">Practice: in a real exam your teacher shares this code (LINE, email, whiteboard…)</p>
            <p className="font-mono text-3xl font-bold tracking-widest">{s.practiceCode}</p>
          </div>
        )}
        {codeBox('Exam code from your teacher:')}
      </>
    );
  } else if (a?.status === 'late_waiting' || a?.status === 'ready') {
    // asked to enter late, or in the ready room but the exam code no longer works for them (joined too late, or the
    // code window is over): the teacher lets them in with a personal late code from the live page
    body = (
      <>
        {s.lateAllowed
          ? <p className="text-green-500">Your teacher has allowed you in. Ask them for your personal code.</p>
          : <p>Waiting for your teacher to let you in… You will need a personal code from them.</p>}
        <p className="mt-1 text-sm opacity-70">There is no extra time: the exam still ends at {hhmm(t.deadline)}.</p>
        {codeBox('Your personal late code:')}
      </>
    );
  } else {
    body = s.exam.allowLateEntry ? (
      <>
        <p>You are late. The exam started at {hhmm(t.start)} and ends at {hhmm(t.deadline)}. There is no extra time.</p>
        <button onClick={async () => { if (await send('request_late')) load(); }} disabled={busy} className="auth-button mt-4 px-6">
          Ask to enter
        </button>
      </>
    ) : (
      <p>The exam has started and late entry is not allowed for this exam. Please contact your teacher.</p>
    );
  }

  const showConsent = needsMedia && t && !ended &&
    (!a || a.status === 'ready' || a.status === 'late_waiting' || (a.status === 'in_progress' && needReconnect));

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      {/* a warning from the teacher or a proctor, also while waiting to start */}
      <TeacherWarning examId={id} active={!!s.sameBrowser && !!s.attempt && ['ready', 'late_waiting', 'in_progress'].includes(s.attempt.status)} />
      <Link href="/student/dashboard" className="text-sm underline">← My exams</Link>

      {practice && (
        <p className="mt-4 rounded-lg border border-blue-500/50 px-3 py-2 text-sm text-blue-300" style={{ background: 'var(--accent-soft)' }}>
          Practice exam: the same steps as a real exam. Nothing counts, and you can start again any time.
        </p>
      )}
      <div className="mt-4">
        <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">{s.exam.course.code} · {s.exam.course.name}</p>
        <h1 className="page-title">{s.exam.title}</h1>
        <p className="mt-2 flex flex-wrap gap-1.5">
          <span className="badge">🗓 {t ? `${hhmm(t.start)} → ${hhmm(t.deadline)}` : 'Time not set'}</span>
          <span className="badge">⏱ {s.exam.durationMinutes} min</span>
          <span className="badge badge-accent">{s.exam.modeLabel}</span>
        </p>
      </div>

      {/* left: what to do now · right: the rules, short (the long parts fold) */}
      <div className="mt-6 grid items-start gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <section className="ready-card text-center">
            {body}
            {error && <p className="mt-3 text-sm text-red-500">{error}</p>}
            {/* the owner's test student: try the real exam now (only shown to master-key test accounts) */}
            {s.masterToken && t && !ended && a?.status !== 'in_progress' && a?.status !== 'submitted' && a?.status !== 'banned' && (
              <div className="mx-auto mt-6 max-w-md rounded-xl border border-amber-500/50 bg-amber-500/5 p-3 text-sm">
                <p className="font-semibold text-amber-200">🔑 Master token <span className="font-normal text-amber-200/70">(your test account)</span></p>
                <p className="mt-1 text-xs text-slate-400">Enter this exam right now: no waiting room, no code{now < at(t.start) ? ', no waiting for the start time' : ''}. Recorded on the attempt.</p>
                <button onClick={masterEnter} disabled={busy} className="btn mt-2 w-full border-amber-500/60">Enter now with the master token →</button>
              </div>
            )}
            {practice && (a?.status === 'submitted' || ended || (a && a.status !== 'in_progress')) && (
              <button onClick={restart} disabled={busy} className="mt-4 block w-full text-xs underline opacity-70">Start the practice again</button>
            )}
          </section>


          {(s.exam.description || s.exam.forwardOnly || Number(s.exam.minMinutesBeforeSubmit) > 0) && (
            <section className="ready-side">
              <h2 className="ready-side-title">📣 From your teacher</h2>
              {s.exam.description && <p className="whitespace-pre-wrap text-sm text-slate-200">{s.exam.description}</p>}
              {(s.exam.forwardOnly || Number(s.exam.minMinutesBeforeSubmit) > 0) && (
                <ul className="mt-2 space-y-1 text-sm text-amber-200">
                  {s.exam.forwardOnly && <li>➡ One question at a time: once you go on, you can&apos;t go back.</li>}
                  {Number(s.exam.minMinutesBeforeSubmit) > 0 && <li>⏱ Submitting opens {s.exam.minMinutesBeforeSubmit} minutes after you start.</li>}
                </ul>
              )}
            </section>
          )}

          {showConsent && (
            <CameraConsent camera={s.exam.camera} microphone={s.exam.microphone} snapshots={s.exam.snapshots} onReady={setMediaOk} />
          )}
        </div>

        <div className="space-y-4">
          {/* the rules: short names, the first few shown, the rest folded */}
          {(() => {
            const short = s.exam.rulesOn.map((r) => r.replace(/\s*\(.*?\)/g, '').replace(/^Open book: .*/i, '📚 Open-book files'));
            const first = short.slice(0, 6);
            const rest = short.slice(6);
            return (
              <section className="ready-side">
                <h2 className="ready-side-title">📋 Rules <span className="font-normal text-slate-500">· {short.length + 1}</span></h2>
                <p className="flex flex-wrap gap-1.5">
                  <span className="rule-chip rule-chip-main">{s.exam.phoneAllowed ? '📱 Phone or computer' : '💻 Computer only'}</span>
                  {first.map((r, i) => <span key={i} className="rule-chip">{r}</span>)}
                  {!short.length && <span className="rule-chip">No special rules</span>}
                </p>
                {rest.length > 0 && (
                  <details className="ready-more mt-2">
                    <summary>Show {rest.length} more rule{rest.length === 1 ? '' : 's'}</summary>
                    <p className="mt-2 flex flex-wrap gap-1.5">{rest.map((r, i) => <span key={i} className="rule-chip">{r}</span>)}</p>
                  </details>
                )}
              </section>
            );
          })()}

          {/* what counts as cheating: the teacher's own words, then the main points; the rest folds */}
          {(s.exam.cheating?.length || s.exam.cheatingNote) ? (
            <section className="ready-side ready-side-warn">
              <h2 className="ready-side-title text-red-300">⚠ What counts as cheating</h2>
              {s.exam.cheatingNote && (
                <p className="mb-2 whitespace-pre-wrap rounded-lg border px-3 py-2 text-sm text-slate-200" style={{ background: 'var(--surface-2)' }}>
                  <span className="mb-0.5 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">From your teacher</span>
                  {s.exam.cheatingNote}
                </p>
              )}
              {!!s.exam.cheating?.length && (
                <>
                  <ul className="space-y-1 text-sm text-slate-300">
                    {s.exam.cheating.slice(0, 4).map((c) => <li key={c} className="flex gap-2"><span className="text-red-400">•</span><span>{c.replace(/\s*\(.*?\)/g, '')}</span></li>)}
                  </ul>
                  {s.exam.cheating.length > 4 && (
                    <details className="ready-more mt-2">
                      <summary>Show {s.exam.cheating.length - 4} more</summary>
                      <ul className="mt-1.5 space-y-1 text-sm text-slate-300">
                        {s.exam.cheating.slice(4).map((c) => <li key={c} className="flex gap-2"><span className="text-red-400">•</span><span>{c}</span></li>)}
                      </ul>
                    </details>
                  )}
                </>
              )}
              <p className="mt-3 text-xs text-slate-500">These are recorded and your teacher sees them. {TECHNICAL_NOTE}</p>
            </section>
          ) : null}
        </div>
      </div>
    </main>
  );
}