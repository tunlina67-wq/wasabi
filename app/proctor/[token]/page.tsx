'use client';
// app/proctor/[token]/page.tsx
// The proctor's page (no account: the link is the key). Made for a phone in the exam room:
// the exam code to read out, then the students who need someone: late arrivals, paused students asking to rejoin,
// students locked out by wrong codes, and a reconnect code for a student who moved to another computer.
import LiveAlerts, { WarnStudent, type LiveAlert, type LastWarning } from '@/components/LiveAlerts';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';

type Lock = { status: 'waiting_reason' | 'pending'; reason: string | null; lockedAt: string; rejoin: number; maxRejoins: number | null };
type Student = {
  id: string; name: string; status: string; online: boolean; lockedOut: boolean; secondDeviceAt?: string | null;
  warnings?: number; serious?: number; alerts?: LiveAlert[]; lastWarning?: LastWarning;
  lateRequestedAt: string | null; startedAt: string | null; submittedAt: string | null;
  code: { kind: 'late' | 'reconnect'; code: string; expiresAt: string } | null;
  lock: Lock | null;
  needsReconnect?: boolean; // lost connection / opened another browser: asks for a reconnect code
};
type State = {
  now: string; exam: { title: string }; course: string | null;
  proctor: { label: string; section: string | null };
  times: { readyOpens: string; start: string; deadline: string; codeCloses: string } | null;
  examCode: { code: string; expiresAt: string; active: boolean } | null;
  students: Student[];
};

const STATUS: Record<string, { label: string; cls: string }> = {
  not_joined: { label: 'Not joined', cls: '' },
  ready: { label: 'Waiting room', cls: 'badge-info' },
  late_waiting: { label: 'Asked to enter late', cls: 'badge-warn' },
  in_progress: { label: 'Writing', cls: 'badge-ok' },
  submitted: { label: 'Handed in', cls: '' },
  banned: { label: 'Removed', cls: 'badge-bad' },
};
function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export default function ProctorPage() {
  const { token } = useParams<{ token: string }>();
  const [st, setSt] = useState<State | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [tick, setTick] = useState(() => Date.now());
  const [q, setQ] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/proctor/${token}`, { cache: 'no-store' });
      const d = await r.json();
      if (!r.ok) { setError(d.error ?? 'This link does not work'); setSt(null); return; }
      setError('');
      setSt(d);
      setOffset(new Date(d.now).getTime() - Date.now());
    } catch { setError('No connection. Retrying…'); }
  }, [token]);

  useEffect(() => {
    load();
    const poll = setInterval(load, 5000);
    const t = setInterval(() => setTick(Date.now()), 1000);
    return () => { clearInterval(poll); clearInterval(t); };
  }, [load]);

  async function act(studentId: string, action: string, extra: object = {}, ask?: string): Promise<boolean> {
    if (ask && !confirm(ask)) return false;
    let ok = false;
    setBusy(studentId + action); setMsg(null);
    try {
      const r = await fetch(`/api/proctor/${token}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ studentId, action, ...extra }),
      });
      const d = await r.json();
      ok = r.ok;
      if (!r.ok) setMsg({ ok: false, text: d.error ?? 'That did not work' });
      else if (d.code) setMsg({ ok: true, text: `Code ${d.code}: tell it to the student. It works until ${new Date(d.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` });
      else setMsg({ ok: true, text: action === 'warn' ? 'Warning sent: it is on the student’s screen.' : 'Done.' });
      load();
    } catch { setMsg({ ok: false, text: 'No connection. Try again.' }); }
    finally { setBusy(null); }
    return ok;
  }

  if (!st) {
    return (
      <main className="mx-auto max-w-lg p-5">
        <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">WASABI · Proctor</p>
        <p className={`mt-3 ${error ? 'text-amber-300' : 'text-slate-400'}`}>{error || 'Loading…'}</p>
        {error && <p className="mt-2 text-sm text-slate-500">Ask the teacher for a new link if you need one.</p>}
      </main>
    );
  }

  const now = tick + offset;
  const t = st.times;
  const started = t ? now >= new Date(t.start).getTime() : false;
  const left = t ? new Date(t.deadline).getTime() - now : 0;
  const late = st.students.filter((s) => s.status === 'late_waiting');
  const paused = st.students.filter((s) => s.lock);
  const lockedOut = st.students.filter((s) => s.lockedOut && s.status !== 'submitted');
  const reconnect = st.students.filter((s) => s.needsReconnect && !s.lock);
  // another device with the student's account tried to open the exam in the last 10 minutes: check their desk
  const second = st.students.filter((s) => s.secondDeviceAt && now - new Date(s.secondDeviceAt).getTime() < 10 * 60_000);
  // a serious event in the last 10 minutes (e.g. a phone seen by the camera): check that desk (2nd device has its own card)
  const recentSerious = st.students.filter((s) => !second.includes(s) && (s.alerts ?? []).some((a) => a.level === 'serious' && a.type !== 'second_device'
    && now - new Date(a.times[0]).getTime() < 10 * 60_000));
  const needCount = late.length + paused.length + lockedOut.length + reconnect.length + second.length + recentSerious.length;
  const shown = st.students.filter((s) => !q.trim() || s.name.toLowerCase().includes(q.trim().toLowerCase()));
  const count = (k: string) => st.students.filter((s) => s.status === k).length;
  const codeBox = (c: NonNullable<Student['code']>) => (
    <p className="mt-2 rounded-lg border border-green-600/50 bg-green-500/10 p-2 text-center">
      <span className="block text-xs text-green-300">{c.kind === 'late' ? 'Late entry code' : 'Reconnect code'} · works {clock(new Date(c.expiresAt).getTime() - now)}</span>
      <span className="font-mono text-3xl font-bold tracking-widest text-green-200">{c.code}</span>
    </p>
  );

  return (
    <main className="mx-auto max-w-lg space-y-4 p-4 pb-16">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">WASABI · Proctor{st.proctor.section ? ` · Section ${st.proctor.section}` : ''}</p>
        <h1 className="text-xl font-bold">{st.exam.title}</h1>
        <p className="text-sm text-slate-400">{st.course ?? ''}{st.course ? ' · ' : ''}you: {st.proctor.label}</p>
        {/* before the start: the waiting room (opens 30 minutes before) */}
        {t && !started && (
          <p className="mt-2 rounded-lg border px-3 py-2 text-sm" style={{ background: 'var(--surface)' }}>
            {now < new Date(t.readyOpens).getTime()
              ? <>Waiting room opens in <b className="font-mono">{clock(new Date(t.readyOpens).getTime() - now)}</b> (30 minutes before the start).</>
              : <>🚪 Waiting room open: <b>{count('ready')}</b> student{count('ready') === 1 ? '' : 's'} in it. The exam code appears here at the start.</>}
          </p>
        )}
        <p className="mt-2 text-sm">
          {!t ? 'No start time set yet'
            : !started ? <>Starts in <b className="font-mono">{clock(new Date(t.start).getTime() - now)}</b></>
            : left > 0 ? <>Time left <b className="font-mono text-lg">{clock(left)}</b></>
            : <span className="text-slate-400">Time is over</span>}
        </p>
      </header>

      {/* the shared exam code, to read out or write on the board */}
      {st.examCode?.active && (
        <section className="rounded-xl border border-blue-500/60 bg-blue-500/10 p-4 text-center">
          <p className="text-xs uppercase tracking-wide text-blue-300">Exam code · works {clock(new Date(st.examCode.expiresAt).getTime() - now)} more</p>
          <p className="font-mono text-5xl font-bold tracking-[0.2em]">{st.examCode.code}</p>
          <p className="mt-1 text-xs text-slate-400">Only for students in the waiting room before the start. Later students ask to enter late.</p>
        </section>
      )}

      <p className="flex flex-wrap gap-1.5 text-xs">
        <span className="badge badge-ok">{count('in_progress')} writing</span>
        <span className="badge badge-info">{count('ready')} waiting room</span>
        <span className="badge">{count('submitted')} handed in</span>
        <span className="badge">{count('not_joined')} not joined</span>
      </p>

      {msg && (
        <p className={`rounded-lg border p-3 text-sm ${msg.ok ? 'border-green-600/50 bg-green-500/10 text-green-200' : 'border-red-500/50 bg-red-500/10 text-red-300'}`} role="status">
          {msg.text}
        </p>
      )}

      {/* the students who need someone now */}
      <section>
        <h2 className="mb-2 font-semibold">Needs you {needCount > 0 && <span className="badge badge-warn ml-1">{needCount}</span>}</h2>
        {needCount === 0 && <p className="rounded-lg border p-3 text-sm text-slate-400">Nobody is waiting. This page updates by itself.</p>}
        <ul className="space-y-2">
          {paused.map((s) => (
            <li key={`p${s.id}`} className="rounded-xl border border-amber-500/60 p-3" style={{ background: 'var(--surface)' }}>
              <p className="font-semibold">⏸ {s.name}</p>
              <p className="text-xs text-amber-300">Paused (left fullscreen) · rejoin {s.lock!.maxRejoins === null ? s.lock!.rejoin : `${Math.min(s.lock!.rejoin, s.lock!.maxRejoins)} of ${s.lock!.maxRejoins}`}</p>
              {s.lock!.status === 'waiting_reason'
                ? <p className="mt-1 text-sm text-slate-400">Waiting for the student to write what happened…</p>
                : <>
                    <p className="mt-1 rounded-lg border p-2 text-sm" style={{ background: 'var(--surface-2)' }}>“{s.lock!.reason}”</p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <button disabled={!!busy} onClick={() => act(s.id, 'unlock', { approve: true })} className="auth-button mt-0 py-2.5">Let back in</button>
                      <button disabled={!!busy} onClick={() => act(s.id, 'unlock', { approve: false }, `End ${s.name}'s exam? They hand in what they have saved and can't come back.`)}
                        className="btn btn-danger py-2.5">End their exam</button>
                    </div>
                  </>}
            </li>
          ))}
          {late.map((s) => (
            <li key={`l${s.id}`} className="rounded-xl border border-amber-500/60 p-3" style={{ background: 'var(--surface)' }}>
              <p className="font-semibold">🕒 {s.name}</p>
              <p className="text-xs text-amber-300">Asked to enter late{s.lateRequestedAt ? ` at ${new Date(s.lateRequestedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</p>
              {s.code?.kind === 'late'
                ? codeBox(s.code)
                : <button disabled={!!busy || left <= 0} onClick={() => act(s.id, 'allow_late')} className="auth-button mt-2 py-2.5">Let in: make a code</button>}
            </li>
          ))}
          {reconnect.map((s) => (
            <li key={`c${s.id}`} className="rounded-xl border border-amber-500/60 p-3" style={{ background: 'var(--surface)' }}>
              <p className="font-semibold">🔌 {s.name}</p>
              <p className="text-xs text-amber-300">Lost the connection or opened another browser: needs a reconnect code to continue</p>
              {s.code?.kind === 'reconnect' ? codeBox(s.code)
                : <button disabled={!!busy || left <= 0} onClick={() => act(s.id, 'reconnect_code')} className="auth-button mt-2 py-2.5">Make a reconnect code</button>}
            </li>
          ))}
          {second.map((s) => (
            <li key={`d${s.id}`} className="rounded-xl border border-red-500/60 p-3" style={{ background: 'var(--surface)' }}>
              <p className="font-semibold">🚨 {s.name}</p>
              <p className="text-xs text-red-300">
                Another device with this student&apos;s account tried to open the exam at {new Date(s.secondDeviceAt!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} and was refused.
                Check their desk for a second computer or phone.
              </p>
            </li>
          ))}
          {recentSerious.map((s) => (
            <li key={`v${s.id}`} className="rounded-xl border border-red-500/60 p-3" style={{ background: 'var(--surface)' }}>
              <p className="font-semibold">🔴 {s.name}</p>
              <p className="text-xs text-red-300">
                {(s.alerts ?? []).filter((a) => a.level === 'serious' && now - new Date(a.times[0]).getTime() < 10 * 60_000)
                  .map((a) => `${a.label} at ${new Date(a.times[0]).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`).join(' · ')}
              </p>
              <p className="mt-1 text-xs text-slate-400">Have a look at this student&apos;s desk. Sure they broke a rule? Warn them:</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <WarnStudent name={s.name} alerts={s.alerts} last={s.lastWarning} onSend={(message) => act(s.id, 'warn', { message })} />
              </div>
            </li>
          ))}
          {lockedOut.map((s) => (
            <li key={`o${s.id}`} className="rounded-xl border p-3" style={{ background: 'var(--surface)' }}>
              <p className="font-semibold">🔒 {s.name}</p>
              <p className="text-xs text-slate-400">Typed too many wrong codes</p>
              <button disabled={!!busy} onClick={() => act(s.id, 'reset_fails')} className="btn mt-2 w-full py-2">Give them new tries</button>
            </li>
          ))}
        </ul>
      </section>

      {/* everyone, to find one student (for example: moved to another computer) */}
      <section>
        <h2 className="mb-2 font-semibold">All students ({st.students.length})</h2>
        <input className="auth-input mt-0" placeholder="Find a name…" value={q} onChange={(e) => setQ(e.target.value)} />
        <ul className="mt-2 divide-y rounded-xl border" style={{ background: 'var(--surface)' }}>
          {shown.map((s) => (
            <li key={s.id} className="p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate">
                  <span className={`mr-1.5 inline-block h-2 w-2 rounded-full ${s.online ? 'bg-green-500' : 'bg-slate-600'}`} title={s.online ? 'online' : 'offline'} />
                  {s.name}
                </span>
                <span className={`badge shrink-0 ${STATUS[s.status]?.cls ?? ''}`}>{STATUS[s.status]?.label ?? s.status}</span>
              </div>
              {(!!s.warnings || !!s.serious || ['ready', 'late_waiting', 'in_progress'].includes(s.status)) && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                  <LiveAlerts alerts={s.alerts} warnings={s.warnings ?? 0} serious={s.serious ?? 0} />
                  {['ready', 'late_waiting', 'in_progress'].includes(s.status) && (
                    <WarnStudent name={s.name} alerts={s.alerts} last={s.lastWarning} onSend={(message) => act(s.id, 'warn', { message })} />
                  )}
                </div>
              )}
              {s.status === 'in_progress' && (
                s.code?.kind === 'reconnect' ? codeBox(s.code)
                  : <button disabled={!!busy || left <= 0} onClick={() => act(s.id, 'reconnect_code', {}, `Make a reconnect code for ${s.name}? Use it when they moved to another computer or browser.`)}
                      className="btn mt-2 w-full py-1.5 text-xs">Reconnect code (moved to another computer)</button>
              )}
            </li>
          ))}
        </ul>
      </section>
      <p className="text-center text-xs text-slate-500">Updates every 5 seconds. Only the teacher can remove a student or see results.</p>
    </main>
  );
}
