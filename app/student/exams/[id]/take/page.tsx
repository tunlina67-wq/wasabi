'use client';
// app/student/exams/[id]/take/page.tsx  (the exam paper)  
import { useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useExamMonitor } from '@/utils/useExamMonitor';
import { useCamera } from '@/utils/useCamera';
import { useFaceWatch } from '@/utils/useFaceWatch';
import { useVoiceWatch } from '@/utils/useVoiceWatch';
import { useSnapshots } from '@/utils/useSnapshots';
import IdentityPhoto from '@/components/IdentityPhoto';
import PracticeChecklist from '@/components/PracticeChecklist';

type Q = {
  id: string; type: 'mcq' | 'fill_blank' | 'paragraph'; text: string; points: number;
  options: { id: string; text: string }[];
};
type Ans = { optionId?: string | null; text?: string | null };
type Paper = {
  now: string; deadline: string;
  exam: { id: string; title: string; course: { code: string; name: string }; modeLabel: string; rules: Record<string, boolean | number> };
  isPractice: boolean;
  student: { name: string; email: string };
  set: string;
  questions: Q[];
  answers: Record<string, Ans>;
  trap: string | null;
  trapWord: string | null;
  idEntryDone: boolean;
  lock: Lock | null;
};
type Lock = { id: number; status: 'waiting_reason' | 'pending' | 'approved' | 'denied'; reason: string | null };
type SaveState = 'saving' | 'saved' | 'error';

const TEXT_DELAY = 1000;

function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

const isAnswered = (q: Q, a?: Ans) => (q.type === 'mcq' ? Boolean(a?.optionId) : Boolean(a?.text?.trim()));

export default function TakeExam() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [paper, setPaper] = useState<Paper | null>(null);
  const [answers, setAnswers] = useState<Record<string, Ans>>({});
  const [saveState, setSaveState] = useState<Record<string, SaveState>>({});
  const [offset, setOffset] = useState(0);
  const [tick, setTick] = useState(Date.now());
  const [done, setDone] = useState<string | null>(null);
  const [practiceDone, setPracticeDone] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [idEntryDone, setIdEntryDone] = useState(true);
  const [lock, setLock] = useState<Lock | null>(null);       // the exam is paused (left fullscreen)
  const [lockReason, setLockReason] = useState('');
  const [askSubmit, setAskSubmit] = useState(false);         // our own confirm box (a browser confirm() leaves fullscreen)

  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const pending = useRef(new Map<string, Ans>());
  const finished = useRef(false);

  // a copy of not-yet-saved answers in this browser, so a refresh never loses typing (like Google Forms)
  const draftKey = `wasabi_draft_${id}`;
  function writeDraft() {
    try { localStorage.setItem(draftKey, JSON.stringify(Object.fromEntries(pending.current))); } catch { /* storage blocked */ }
  }
  function readDraft(): Record<string, Ans> {
    try { return JSON.parse(localStorage.getItem(draftKey) ?? '{}'); } catch { return {}; }
  }
  function clearDraft() {
    try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
  }

  // ---- monitoring (each part only runs if its switch is on for this exam) ----
  const rules = paper?.exam.rules ?? null;
  const needIdPhoto = Boolean(rules?.identityPhotos) && !idEntryDone;
  const running = Boolean(paper) && !done && !needIdPhoto; // checks start after the second identity photo
  const monitor = useExamMonitor(id, rules, running);
  const cam = useCamera(Boolean(rules?.requireCamera), Boolean(rules?.voiceDetection), running, monitor.report);
  const snaps = useSnapshots(id, {
    camera: Boolean(rules?.cameraSnapshots),
    screen: Boolean(rules?.screenSnapshots),
  }, paper?.deadline ?? null, running, cam.videoRef, monitor.report);
  const face = useFaceWatch(cam.videoRef, {
    faces: Boolean(rules?.faceDetection),
    phone: Boolean(rules?.phoneDetection),
    covered: Boolean(rules?.requireCamera),
  }, cam.state === 'on' && running, snaps.reportWithEvidence);
  useVoiceWatch(cam.stream, Boolean(rules?.voiceDetection) && cam.state === 'on' && running, monitor.report);

  function followGoTo(d: any) {
    if (d.goTo === 'ready') { router.replace(`/student/exams/${id}`); return true; }
    if (d.goTo === 'locked') { fetchLock(); return true; }
    if (d.goTo === 'done') {
      finished.current = true; clearDraft();
      if (d.practice) setPracticeDone(true);
      setDone(d.error ?? 'Your exam has been submitted.');
      return true;
    }
    return false;
  }

  async function load(first: boolean) {
    try {
      const res = await fetch(`/api/student/exams/${id}/take`);
      if (res.status === 401) { router.push('/login'); return; }
      const d = await res.json();
      if (!res.ok) { if (!followGoTo(d) && first) setError(d.error ?? 'Could not load the exam'); return; }
      setOffset(new Date(d.now).getTime() - Date.now());
      if (first) {
        const known = new Set(d.questions.map((q: Q) => q.id));
        const restored = Object.fromEntries(Object.entries(readDraft()).filter(([qid]) => known.has(qid)));
        setPaper(d);
        setIdEntryDone(Boolean(d.idEntryDone));
        setLock(d.lock ?? null);
        setAnswers({ ...d.answers, ...restored });
        for (const [qid, a] of Object.entries(restored)) { pending.current.set(qid, a); save(qid, a); }
      } else {
        setPaper((p) => (p ? { ...p, deadline: d.deadline } : d));
      }
    } catch {
      if (first) setError('Could not reach the server');
    }
  }

  // ---- pause after leaving fullscreen ----
  async function fetchLock() {
    try {
      const res = await fetch(`/api/student/exams/${id}/lock`);
      const d = await res.json();
      if (!res.ok) return;
      if (d.attemptStatus === 'submitted') { load(false); return; }     // the teacher denied: exam ended
      const l: Lock | null = d.lock;
      if (!l || l.status === 'denied') setLock(null);
      else if (l.status === 'approved') setLock((prev) => (prev ? l : null)); // only show "approved" if we were paused
      else setLock(l);
    } catch { /* retried by the poll */ }
  }

  async function sendReason() {
    setError('');
    const res = await fetch(`/api/student/exams/${id}/lock`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: lockReason }),
    });
    const d = await res.json();
    if (!res.ok) { setError(d.error ?? 'Could not send'); return; }
    setLock((l) => (l ? { ...l, status: d.status, reason: lockReason } : l));
  }

  async function continueAfterPause() {
    await monitor.enterFullscreen();
    setLock(null);
    setLockReason('');
    setError('');
    load(false);
  }

  async function save(qid: string, a: Ans) {
    setSaveState((s) => ({ ...s, [qid]: 'saving' }));
    try {
      const res = await fetch(`/api/student/exams/${id}/take`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId: qid, optionId: a.optionId ?? null, text: a.text ?? null }),
      });
      const d = await res.json();
      if (!res.ok) { if (followGoTo(d)) return; throw new Error(d.error); }
      if (pending.current.get(qid) === a) { pending.current.delete(qid); writeDraft(); }
      setSaveState((s) => ({ ...s, [qid]: 'saved' }));
    } catch {
      setSaveState((s) => ({ ...s, [qid]: 'error' }));
    }
  }

  function change(qid: string, a: Ans, delay: number) {
    setAnswers((prev) => ({ ...prev, [qid]: a }));
    pending.current.set(qid, a);
    writeDraft();
    clearTimeout(timers.current[qid]);
    timers.current[qid] = setTimeout(() => save(qid, a), delay);
  }

  async function flush() {
    await Promise.all([...pending.current.entries()].map(([qid, a]) => {
      clearTimeout(timers.current[qid]);
      return save(qid, a);
    }));
  }

  async function submit(auto: boolean) {
    if (finished.current || !paper) return;
    if (!auto && !askSubmit) { setAskSubmit(true); return; } // first click: show our confirm box
    setAskSubmit(false);
    finished.current = true;
    setSubmitting(true);
    await flush();
    try {
      const res = await fetch(`/api/student/exams/${id}/take`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'submit' }),
      });
      const d = await res.json();
      if (res.ok) {
        clearDraft();
        if (d.practice) setPracticeDone(true);
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        setDone(auto ? 'Time is up. Your answers were submitted.' : 'Your exam has been submitted.');
      } else if (!followGoTo(d)) { setError(d.error ?? 'Could not submit'); finished.current = false; }
    } catch {
      setError('Could not reach the server. Your answers are saved, so try Submit again.');
      finished.current = false;
    } finally {
      setSubmitting(false);
    }
  }

  useEffect(() => {
    load(true);
    const heartbeat = setInterval(() => load(false), 30000);
    const clockTimer = setInterval(() => setTick(Date.now()), 1000);
    const retry = setInterval(() => pending.current.forEach((a, qid) => save(qid, a)), 10000);
    const warn = (e: BeforeUnloadEvent) => {
      if (!finished.current && pending.current.size > 0) { e.preventDefault(); e.returnValue = ''; }
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      clearInterval(heartbeat); clearInterval(clockTimer); clearInterval(retry);
      window.removeEventListener('beforeunload', warn);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // the server paused the exam (events reply) → get the pause details
  useEffect(() => { if (monitor.lockSignal > 0) fetchLock(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [monitor.lockSignal]);
  // while waiting for the teacher, check every 3 s
  useEffect(() => {
    if (!lock || lock.status === 'approved') return;
    const t = setInterval(fetchLock, 3000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lock?.status]);

  const now = tick + offset;
  const msLeft = paper ? new Date(paper.deadline).getTime() - now : 1;

  useEffect(() => {
    if (paper && msLeft <= 0 && !finished.current) submit(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paper, msLeft <= 0]);

  if (done) {
    return (
      <main className="mx-auto max-w-2xl p-6 text-center">
        <p className="mt-10 text-2xl font-bold">✔ {done}</p>
        {practiceDone ? (
          <Link href={`/student/exams/${id}/result`} className="auth-button mt-6 inline-block px-6 py-2">See your practice result</Link>
        ) : (
          <Link href="/student/dashboard" className="auth-button mt-6 inline-block px-6 py-2">Back to my exams</Link>
        )}
      </main>
    );
  }
  if (!paper) {
    return <main className="mx-auto max-w-2xl p-6"><p className={error ? 'text-red-500' : 'opacity-70'}>{error || 'Loading your paper…'}</p></main>;
  }

  // second identity check before the paper appears
  if (needIdPhoto) {
    return (
      <main className="mx-auto max-w-2xl p-6">
        <IdentityPhoto examId={id} step="entry" onDone={() => setIdEntryDone(true)} />
      </main>
    );
  }

  const states = Object.values(saveState);
  const saveLabel = states.includes('error') ? { text: 'Not saved, retrying…', cls: 'text-red-500' }
    : states.includes('saving') || pending.current.size > 0 ? { text: 'Saving…', cls: 'opacity-70' }
    : { text: 'All answers saved ✓', cls: 'text-green-500' };
  const answeredCount = paper.questions.filter((q) => isAnswered(q, answers[q.id])).length;

  return (
    <main className="mx-auto max-w-3xl p-6 pb-24">
      {paper.exam.rules.watermark && (
        <div aria-hidden className="pointer-events-none fixed inset-0 z-50 flex select-none flex-wrap content-start gap-16 overflow-hidden p-8 opacity-[0.06]">
          {Array.from({ length: 60 }, (_, i) => (
            <span key={i} className="-rotate-30 whitespace-nowrap text-lg font-bold">{paper.student.name} · {paper.student.email}</span>
          ))}
        </div>
      )}

      {/* PAUSED: left fullscreen in a Full serious exam. Answers can't be saved until the teacher approves. */}
      {lock && (
        <div className="fixed inset-0 z-[64] flex flex-col items-center justify-center gap-3 bg-black p-6 text-center text-white">
          <p className="text-2xl font-bold">⏸ Your exam is paused</p>
          <p className="max-w-lg opacity-80">You left fullscreen. The timer keeps running: {clock(msLeft)} left.</p>
          {lock.status === 'waiting_reason' && <>
            <p className="max-w-lg text-sm opacity-80">
              Write what happened (for example &quot;a Windows update message appeared&quot;). A picture of your screen
              was taken at that moment. {paper.isPractice ? 'In a real exam your teacher reads this and decides.' : 'Your teacher will read this and decide.'}
            </p>
            <textarea className="auth-input min-h-24 w-full max-w-lg text-black" value={lockReason} maxLength={1000}
              onChange={(e) => setLockReason(e.target.value)} placeholder="What happened?" />
            <button onClick={sendReason} disabled={lockReason.trim().length < 5} className="auth-button px-6 py-2">Send to my teacher</button>
          </>}
          {lock.status === 'pending' && <>
            <p className="max-w-lg">Waiting for your teacher to let you continue…</p>
            <p className="max-w-lg text-sm opacity-70">Your reason: {lock.reason}</p>
          </>}
          {lock.status === 'approved' && <>
            <p className="max-w-lg text-green-400">{paper.isPractice ? 'Practice: approved automatically.' : 'Your teacher allowed you to continue.'}</p>
            <button onClick={continueAfterPause} className="auth-button px-6 py-2">Return to fullscreen and continue</button>
          </>}
          {error && <p className="text-sm text-red-400">{error}</p>}
        </div>
      )}

      {/* our own confirm box: a browser confirm() would throw the student out of fullscreen */}
      {askSubmit && (
        <div className="fixed inset-0 z-[63] flex items-center justify-center bg-black/70 p-6">
          <div className="max-w-md rounded-lg border bg-[var(--background,white)] p-5 text-center">
            <p className="mb-2 font-semibold">Submit your exam?</p>
            <p className="mb-4 text-sm opacity-80">
              {paper.questions.length - answeredCount > 0 && `You have ${paper.questions.length - answeredCount} unanswered question(s). `}
              You cannot change answers afterwards.
            </p>
            <div className="flex justify-center gap-2">
              <button onClick={() => setAskSubmit(false)} className="rounded border px-4 py-1">Back to the exam</button>
              <button onClick={() => submit(false)} className="auth-button px-4 py-1">Submit</button>
            </div>
          </div>
        </div>
      )}

      {/* screen sharing required: the paper is hidden until they share the ENTIRE screen */}
      {snaps.needShare && (
        <div className="fixed inset-0 z-[62] flex flex-col items-center justify-center gap-4 bg-black p-6 text-center text-white">
          <p className="text-xl font-bold">{snaps.share === 'stopped' ? 'Screen sharing stopped' : 'Share your screen to continue'}</p>
          <p className="max-w-md opacity-80">
            {snaps.share === 'wrong'
              ? 'You chose a window or tab. Please choose "Entire screen".'
              : 'Choose "Entire screen" in the next window. A few random pictures of your screen are saved for your teacher.'}
            {snaps.share === 'stopped' && ' Stopping is recorded.'}
          </p>
          <button onClick={snaps.startShare} className="auth-button px-6 py-2">Share entire screen</button>
        </div>
      )}

      {/* camera required: the paper is hidden until it works again */}
      {cam.blocked && (
        <div className="fixed inset-0 z-[61] flex flex-col items-center justify-center gap-4 bg-black p-6 text-center text-white">
          <p className="text-xl font-bold">
            {cam.state === 'starting' ? 'Starting your camera…' : cam.state === 'denied' ? 'Camera access is blocked' : 'Your camera stopped'}
          </p>
          {cam.state !== 'starting' && <>
            <p className="opacity-80">This exam needs your camera. Allow it in the address bar, close other apps using it, then try again. This is recorded.</p>
            <button onClick={cam.retry} className="auth-button px-6 py-2">Try again</button>
          </>}
        </div>
      )}

      {/* fullscreen required: the paper is hidden until they go back */}
      {monitor.needFullscreen && (
        <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-4 bg-black p-6 text-center text-white">
          <p className="text-xl font-bold">This exam must be taken in fullscreen.</p>
          <p className="opacity-80">Leaving fullscreen is recorded and shown to your teacher.</p>
          <button onClick={monitor.enterFullscreen} className="auth-button px-6 py-2">Enter fullscreen</button>
        </div>
      )}

      {monitor.warning && (
        <div className="fixed inset-x-0 top-0 z-[55] bg-amber-400 p-3 text-center text-sm font-semibold text-black">
          ⚠ {monitor.warning}
          <button onClick={monitor.dismissWarning} className="ml-3 underline">OK</button>
        </div>
      )}

      {/* the student can always see they are on camera */}
      {paper.exam.rules.requireCamera && (
        <video ref={cam.videoRef} autoPlay muted playsInline
          className="fixed bottom-6 right-4 z-[45] h-28 w-36 rounded-lg border-2 border-white bg-black object-cover shadow-lg" />
      )}
      {paper.exam.rules.requireCamera && face.state !== 'off' && (
        <p className={`fixed bottom-1 right-4 z-[45] text-xs font-semibold ${
          face.state === 'loading' ? 'opacity-70' : face.state === 'failed' || face.dark || face.faces !== 1 || face.phone ? 'text-red-500' : 'text-green-500'}`}>
          {face.state === 'loading' ? 'Starting camera checks…'
            : face.state === 'failed' ? 'Camera checks unavailable'
            : face.dark ? 'Camera dark' : face.faces === 0 ? 'No face' : face.faces > 1 ? 'Several people' : face.phone ? 'Phone seen' : 'Face OK'}
        </p>
      )}

      {paper.isPractice && <PracticeChecklist rules={paper.exam.rules} recorded={monitor.recorded} trapWord={paper.trapWord} />}

      <header className="sticky top-0 z-40 -mx-6 mb-4 border-b bg-[var(--background,white)] px-6 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs opacity-70">{paper.exam.course.code} · {paper.exam.modeLabel} · Set {paper.set}{paper.isPractice && ' · PRACTICE'}</p>
            <h1 className="font-bold">{paper.exam.title}</h1>
          </div>
          <div className="flex items-center gap-4">
            <span className={`text-xs ${saveLabel.cls}`}>{saveLabel.text}</span>
            <span className={`font-mono text-2xl font-bold ${msLeft < 5 * 60000 ? 'text-red-500' : ''}`}>{clock(msLeft)}</span>
            <button onClick={() => submit(false)} disabled={submitting} className="auth-button px-4 py-1">
              {submitting ? 'Submitting…' : 'Submit'}
            </button>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-1">
          {paper.questions.map((q, i) => (
            <button key={q.id} onClick={() => document.getElementById(`q-${q.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
              className={`h-7 w-7 rounded border text-xs ${isAnswered(q, answers[q.id]) ? 'bg-green-600 text-white' : ''}`}>
              {i + 1}
            </button>
          ))}
          <span className="ml-2 self-center text-xs opacity-70">{answeredCount}/{paper.questions.length} answered</span>
        </div>
      </header>

      {error && <p className="mb-4 text-sm text-red-500">{error}</p>}

      <ol className="space-y-4">
        {paper.questions.map((q, i) => {
          const a = answers[q.id] ?? {};
          const st = saveState[q.id];
          return (
            <li key={q.id} id={`q-${q.id}`} className="rounded-lg border p-4">
              <div className="mb-2 flex justify-between text-xs opacity-70">
                <span>Question {i + 1}</span>
                <span>
                  {st === 'saving' && 'saving… · '}
                  {st === 'error' && <span className="text-red-500">not saved · </span>}
                  {q.points} pt
                </span>
              </div>
              <p className="mb-3 whitespace-pre-wrap">
                {q.text}
                {paper.trap && <span aria-hidden="true" style={{ fontSize: 0, lineHeight: 0, color: 'transparent' }}>{paper.trap}</span>}
              </p>

              {q.type === 'mcq' && (
                <div className="space-y-1">
                  {q.options.map((o, j) => (
                    <label key={o.id} className={`flex cursor-pointer items-start gap-2 rounded border p-2 ${a.optionId === o.id ? 'border-blue-500' : ''}`}>
                      <input type="radio" name={q.id} checked={a.optionId === o.id}
                        onChange={() => change(q.id, { optionId: o.id }, 0)} className="mt-1" />
                      <span><b className="mr-1">{String.fromCharCode(65 + j)}.</b>{o.text}</span>
                    </label>
                  ))}
                </div>
              )}

              {q.type === 'fill_blank' && (
                <input className="auth-input" placeholder="Your answer" value={a.text ?? ''} maxLength={500}
                  onChange={(e) => change(q.id, { text: e.target.value }, TEXT_DELAY)}
                  onBlur={() => pending.current.has(q.id) && change(q.id, pending.current.get(q.id)!, 0)} />
              )}

              {q.type === 'paragraph' && (
                <textarea className="auth-input min-h-40" placeholder="Write your answer" value={a.text ?? ''} maxLength={20000}
                  onChange={(e) => change(q.id, { text: e.target.value }, TEXT_DELAY)}
                  onBlur={() => pending.current.has(q.id) && change(q.id, pending.current.get(q.id)!, 0)} />
              )}
            </li>
          );
        })}
      </ol>

      <div className="mt-8 text-center">
        <button onClick={() => submit(false)} disabled={submitting} className="auth-button px-8 py-2">
          {submitting ? 'Submitting…' : 'Submit exam'}
        </button>
      </div>
    </main>
  );
}