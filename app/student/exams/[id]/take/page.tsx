'use client';
// app/student/exams/[id]/take/page.tsx  (the exam paper)  
import { useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ExamToolButtons, ExamToolPanel } from '@/components/ExamTools';
import Link from 'next/link';
import { useExamMonitor } from '@/utils/useExamMonitor';
import { useCamera } from '@/utils/useCamera';
import { useFaceWatch } from '@/utils/useFaceWatch';
import { useVoiceWatch } from '@/utils/useVoiceWatch';
import { useSnapshots } from '@/utils/useSnapshots';
import { useConnection } from '@/utils/useConnection';
import IdentityPhoto from '@/components/IdentityPhoto';
import PracticeChecklist from '@/components/PracticeChecklist';

type Q = {
  id: string; type: 'mcq' | 'mcq_multi' | 'fill_blank' | 'paragraph'; text: string; points: number;
  options: { id: string; text: string }[];
};
type Ans = { optionId?: string | null; optionIds?: string[] | null; text?: string | null };
type Paper = {
  now: string; deadline: string;
  lateSubmit?: boolean;          // time up → keep writing; handing in is marked late
  lateUntil?: string | null;     // …until this moment (or the teacher closes the exam earlier): then it is handed in
  exam: { id: string; title: string; course: { code: string; name: string }; modeLabel: string; rules: Record<string, boolean | number> };
  isPractice: boolean;
  student: { name: string; email: string };
  set: string;
  questions: Q[];
  answers: Record<string, Ans>;
  trap: string | null;
  trapWord: string | null;
  idEntryDone: boolean;
  startedAt: string | null;
  lock: Lock | null;
  pos: number | null;            // forward only: the question shown (null = all questions on one page)
  submitOpensAt: string | null;  // no submitting before this
};
type Lock = { id: number; status: 'waiting_reason' | 'pending' | 'approved' | 'denied'; reason: string | null };
type SaveState = 'saving' | 'saved' | 'error';

const TEXT_DELAY = 1000;
const WATERMARK_OPACITY = 0.13; // how strong the watermark is (0.05 = faint, 0.2 = strong)

function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

const isAnswered = (q: Q, a?: Ans) =>
  q.type === 'mcq' ? Boolean(a?.optionId) : q.type === 'mcq_multi' ? Boolean(a?.optionIds?.length) : Boolean(a?.text?.trim());

export default function TakeExam() {
  const { id } = useParams<{ id: string }>();
  const [tool, setTool] = useState<'files' | 'notes' | 'calc' | 'scratch' | null>(null); // note sheet / calculator / scratch paper panel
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
  const [pos, setPos] = useState<number | null>(null);       // forward only: the question shown
  const [askNext, setAskNext] = useState(false);             // forward only: "you can't come back" box
  const [resultReady, setResultReady] = useState(false);     // the teacher shows scores right after submitting

  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const pending = useRef(new Map<string, Ans>());
  const finished = useRef(false);
  const reloadExit = useRef(false); // this page was reloaded during the exam (a reload always leaves fullscreen)
  const inExamKey = `wasabi_in_exam_${id}`;

  // a copy of not-yet-saved answers in this browser, so a refresh never loses typing (like Google Forms)
  const draftKey = `wasabi_draft_${id}`;
  function writeDraft() {
    try { localStorage.setItem(draftKey, JSON.stringify(Object.fromEntries(pending.current))); } catch { /* storage blocked */ }
  }
  function readDraft(): Record<string, Ans> {
    try { return JSON.parse(localStorage.getItem(draftKey) ?? '{}'); } catch { return {}; }
  }
  function clearDraft() {
    try { localStorage.removeItem(draftKey); sessionStorage.removeItem(inExamKey); } catch { /* ignore */ }
  }

  // ---- monitoring (each part only runs if its switch is on for this exam) ----
  const rules = paper?.exam.rules ?? null;
  const needIdPhoto = Boolean(rules?.identityPhotos) && !idEntryDone;
  const running = Boolean(paper) && !done && !needIdPhoto; // checks start after the second identity photo
  const monitor = useExamMonitor(id, rules, running, paper?.student.email);
  const cam = useCamera(Boolean(rules?.requireCamera), Boolean(rules?.voiceDetection), running, monitor.report);
  const snaps = useSnapshots(id, {
    camera: Boolean(rules?.cameraSnapshots),
    screen: Boolean(rules?.screenSnapshots),
  }, paper?.deadline ?? null, running, cam.videoRef, monitor.report);
  const face = useFaceWatch(cam.videoRef, {
    faces: Boolean(rules?.faceDetection),
    phone: Boolean(rules?.phoneDetection),
    covered: Boolean(rules?.requireCamera),
    idle: Boolean(rules?.faceDetection),
    multiple: Boolean(rules?.multipleFaces),
  }, cam.state === 'on' && running, snaps.reportWithEvidence);
  const voice = useVoiceWatch(cam.stream, Boolean(rules?.voiceDetection) && running, monitor.report);
  const net = useConnection(id, running, paper?.student.email);

  // a warning from the teacher or a proctor (live view → Warn): checked every 8 s, shown until "I understand"
  const [teacherMsg, setTeacherMsg] = useState<{ id: number; message: string } | null>(null);
  useEffect(() => {
    if (!running) return;
    let stop = false;
    const check = () => fetch(`/api/student/exams/${id}/message`, { cache: 'no-store' }).then((r) => r.json())
      .then((d) => { if (!stop && d?.warning) setTeacherMsg((m) => (m?.id === d.warning.id ? m : d.warning)); }).catch(() => {});
    check();
    const t = setInterval(check, 8000);
    return () => { stop = true; clearInterval(t); };
  }, [id, running]);
  function readTeacherMsg() {
    const m = teacherMsg; setTeacherMsg(null);
    if (m) fetch(`/api/student/exams/${id}/message`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: m.id }) }).catch(() => {});
  }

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
        setPos(d.pos ?? null);
        try {
          if (sessionStorage.getItem(inExamKey) && d.exam.rules.requireFullscreen) reloadExit.current = true;
          sessionStorage.setItem(inExamKey, '1');
        } catch { /* storage blocked */ }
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
      if (d.attemptStatus === 'submitted' || d.attemptStatus === 'banned') { load(false); return; }     // the teacher denied: exam ended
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
    if (!res.ok) { setError(d.error ?? 'Could not send'); if (d.banned) load(false); return; }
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
        body: JSON.stringify({ questionId: qid, optionId: a.optionId ?? null, optionIds: a.optionIds ?? undefined, text: a.text ?? null }),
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

  async function goNext() {
    if (pos === null || !paper) return;
    setAskNext(false);
    await flush();
    try {
      const res = await fetch(`/api/student/exams/${id}/take`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'next', from: pos }),
      });
      const d = await res.json();
      if (res.ok) { setPos(d.pos); window.scrollTo({ top: 0 }); }
      else if (!followGoTo(d)) setError(d.error ?? 'Could not go on');
    } catch { setError('Could not reach the server. Try again.'); }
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
        if (d.result) setResultReady(true);
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        setDone(auto ? 'Time is up. Your answers were submitted.' : d.late ? 'Your exam has been submitted (late).' : 'Your exam has been submitted.');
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

  // came back from a reload in a fullscreen exam: that left fullscreen, so it is reported like Esc
  // (with "pause on leaving fullscreen" the exam pauses and the student asks to rejoin)
  useEffect(() => {
    if (!running || !reloadExit.current) return;
    reloadExit.current = false;
    monitor.report('fullscreen_exit', { how: 'reload' }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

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
  const timeUp = Boolean(paper?.lateSubmit) && msLeft <= 0; // writing after the deadline (handed in late)
  const lateLeft = paper?.lateUntil ? new Date(paper.lateUntil).getTime() - now : null; // until the late period ends

  useEffect(() => {
    // late hand-ins allowed: the time running out does not hand the paper in (the student submits, marked late)
    if (paper && msLeft <= 0 && !finished.current && !paper.lateSubmit) submit(true);
    // the late hand-in period is over: handed in as it is
    if (paper && paper.lateSubmit && lateLeft !== null && lateLeft <= 0 && !finished.current) submit(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paper, msLeft <= 0, lateLeft !== null && lateLeft <= 0]);

  if (done) {
    return (
      <main className="mx-auto max-w-2xl p-6 text-center">
        <p className="mt-10 text-2xl font-bold">✔ {done}</p>
        {practiceDone || resultReady ? (
          <Link href={`/student/exams/${id}/result`} className="auth-button mt-6 inline-block px-6 py-2">{practiceDone ? 'See your practice result' : 'See your result'}</Link>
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
  const forward = pos !== null;
  const lastQ = forward && pos >= paper.questions.length - 1;
  const shownQs = forward ? paper.questions.slice(pos, pos + 1) : paper.questions;
  const submitWait = paper.submitOpensAt ? new Date(paper.submitOpensAt).getTime() - now : 0; // > 0: not yet
  const noSpell = Boolean(paper.exam.rules.noSpellcheck);
  const spellProps = noSpell ? { spellCheck: false, autoComplete: 'off', autoCorrect: 'off', autoCapitalize: 'off' } : {};
  const startedClock = paper.startedAt ? new Date(paper.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  const watermarkText = `EXAM · ${paper.student.name} · ${paper.student.email} · ${paper.exam.title} · Set ${paper.set}${startedClock ? ` · ${startedClock}` : ''}`;

  return (
    <main className="mx-auto max-w-3xl p-6 pb-24">
      {paper.exam.rules.watermark && (
        <div aria-hidden className="pointer-events-none fixed inset-0 z-50 select-none overflow-hidden">
          <div className="absolute flex flex-col justify-center gap-16 font-extrabold tracking-wide"
            style={{ inset: '-50%', transform: 'rotate(-25deg)', opacity: WATERMARK_OPACITY, fontSize: '2.25rem' }}>
            {Array.from({ length: 12 }, (_, i) => (
              <p key={i} className="whitespace-nowrap text-center" style={{ marginLeft: i % 2 ? '-14rem' : 0 }}>
                {watermarkText} · {watermarkText}
              </p>
            ))}
          </div>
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
            <textarea className="min-h-24 w-full max-w-lg rounded border border-white/40 bg-neutral-900 p-2 text-white placeholder:text-white/50" value={lockReason} maxLength={1000}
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
          <div className="max-w-md rounded-2xl border p-6 text-center shadow-2xl" style={{ background: 'var(--surface)' }}>
            <p className="mb-2 font-semibold">Submit your exam?</p>
            <p className="mb-4 text-sm opacity-80">
              {paper.questions.length - answeredCount > 0 && `You have ${paper.questions.length - answeredCount} unanswered question(s). `}
              You cannot change answers afterwards.
            </p>
            <div className="flex justify-center gap-2">
              <button onClick={() => setAskSubmit(false)} className="btn px-4">Back to the exam</button>
              <button onClick={() => submit(false)} className="auth-button w-auto px-5">Submit</button>
            </div>
          </div>
        </div>
      )}

      {askNext && (
        <div className="fixed inset-0 z-[63] flex items-center justify-center bg-black/70 p-6">
          <div className="max-w-md rounded-2xl border p-6 text-center shadow-2xl" style={{ background: 'var(--surface)' }}>
            <p className="mb-2 font-semibold">Go to the next question?</p>
            <p className="mb-4 text-sm opacity-80">
              {pos !== null && !isAnswered(paper.questions[pos], answers[paper.questions[pos].id]) && 'This question has no answer yet. '}
              You can&apos;t come back to it.
            </p>
            <div className="flex justify-center gap-2">
              <button onClick={() => setAskNext(false)} className="btn px-4">Stay</button>
              <button onClick={goNext} className="auth-button w-auto px-5">Next question →</button>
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
          <button onClick={snaps.startShare} className="auth-button w-auto px-6 py-2">Share entire screen</button>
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
          <span className="text-4xl" aria-hidden>⛶</span>
          <p className="text-xl font-bold">This exam is taken in fullscreen</p>
          <p className="max-w-md opacity-80">Press the button to continue: your browser needs one click to go fullscreen. Leaving fullscreen later is recorded and shown to your teacher.</p>
          <button onClick={monitor.enterFullscreen} className="auth-button w-auto px-8 py-2.5">Go fullscreen</button>
        </div>
      )}
      {net.offline && (
        <div className="fixed inset-x-0 bottom-0 z-[58] bg-red-600 p-3 pr-48 text-sm font-semibold text-white">
          ⚠ Connection lost. This is a technical issue, not cheating, and your teacher sees it that way. Keep this page open: your answers are saved on this computer and you continue automatically when you are back online.
          Time left: {clock(msLeft)}. The timer keeps running.
        </div>
      )}
      {net.backOnline && (
        <div className="fixed inset-x-0 bottom-0 z-[58] bg-green-600 p-3 pr-48 text-sm font-semibold text-white">
          ✔ Back online. Your answers are being sent.
        </div>
      )}

      {teacherMsg && (
        <div className="fixed inset-0 z-[70] grid place-items-center bg-black/70 p-4" role="alertdialog" aria-labelledby="tw-title">
          <div className="w-full max-w-md rounded-2xl border-2 border-amber-400 p-6 text-center shadow-2xl" style={{ background: 'var(--surface)' }}>
            <p id="tw-title" className="text-lg font-bold text-amber-300">⚠ Warning from your teacher</p>
            <p className="mt-3 whitespace-pre-wrap text-base text-slate-100">{teacherMsg.message}</p>
            <p className="mt-3 text-xs text-slate-400">This warning is recorded. Your exam continues: your time keeps running.</p>
            <button onClick={readTeacherMsg} className="auth-button mt-5 w-full">I understand</button>
          </div>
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
          {face.state === 'loading' ? `Camera checks: ${face.step}`
            : face.state === 'failed' ? 'Camera checks unavailable'
            : face.dark ? 'Camera dark' : face.faces === 0 ? 'No face' : face.faces > 1 ? 'Several people' : face.phone ? 'Phone seen' : 'Face OK'}
        </p>
      )}

      <ExamToolPanel examId={id} tool={tool} onClose={() => setTool(null)} />

      {paper.isPractice && <PracticeChecklist rules={paper.exam.rules} recorded={monitor.recorded} trapWord={paper.trapWord} />}

      <header className="sticky top-0 z-40 -mx-6 mb-6 border-b px-6 py-3 backdrop-blur" style={{ background: 'rgb(7 11 20 / 0.88)' }}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">
              {paper.isPractice ? 'Closed Assessment' : paper.exam.course.code} · {paper.exam.modeLabel} · Set {paper.set}
            </p>
            <h1 className="truncate text-lg font-bold">{paper.exam.title}</h1>
          </div>
          <div className="flex items-center gap-3">
            <ExamToolButtons rules={paper.exam.rules} open={tool} onOpen={setTool} />
            <span className={`hidden text-xs sm:inline ${saveLabel.cls}`}>{saveLabel.text}</span>
            {timeUp ? (
              <span className="time-up rounded-lg border border-red-500 px-3 py-1 text-center font-bold text-red-300" style={{ background: 'rgb(239 68 68 / 0.15)' }} role="alert">
                <span className="block text-xs uppercase tracking-wide">⚠ Time is up</span>
                <span className="block font-mono text-lg tabular-nums">+{clock(-msLeft)} late</span>
                {lateLeft !== null && <span className="block text-[11px] font-semibold">hand-in closes in {clock(lateLeft)}</span>}
              </span>
            ) : (
              <span className={`rounded-lg border px-3 py-1 font-mono text-2xl font-bold tabular-nums ${msLeft < 5 * 60000 ? 'animate-pulse border-red-500/60 text-red-400' : ''}`}
                style={{ background: 'var(--surface-2)' }} aria-label="Time left">{clock(msLeft)}</span>
            )}
            <button onClick={() => submit(false)} disabled={submitting || submitWait > 0} className="auth-button w-auto px-5"
              title={submitWait > 0 ? 'Submitting is not open yet' : undefined}>
              {submitting ? 'Submitting…' : submitWait > 0 ? `Submit in ${clock(submitWait)}` : 'Submit'}
            </button>
          </div>
        </div>
        {timeUp && (
          <p className="mt-3 rounded-lg border border-red-500/60 px-3 py-2 text-sm text-red-200" style={{ background: 'rgb(239 68 68 / 0.12)' }}>
            <b>Warning: time is up.</b> You can still finish and submit, but your exam will be marked <b>late</b>.{lateLeft !== null && <> Late hand-in closes in <b>{clock(lateLeft)}</b>.</>} Then (or when your teacher closes the exam earlier) your answers are handed in as they are.
          </p>
        )}
        <div className="mt-3 h-1.5 overflow-hidden rounded-full" style={{ background: 'var(--surface-3)' }} aria-hidden>
          <div className="h-full rounded-full bg-green-500 transition-all" style={{ width: `${paper.questions.length ? (answeredCount / paper.questions.length) * 100 : 0}%` }} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {paper.questions.map((q, i) => (
            <button key={q.id} disabled={forward}
              onClick={() => document.getElementById(`q-${q.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
              aria-label={`Question ${i + 1}${isAnswered(q, answers[q.id]) ? ', answered' : ''}${forward && i < pos! ? ', locked' : ''}`}
              className={`h-8 w-8 rounded-lg border text-xs font-semibold ${forward && i === pos ? 'ring-2 ring-blue-500' : ''} ${isAnswered(q, answers[q.id]) ? 'border-green-600 bg-green-600 text-white' : 'text-slate-300'} ${forward && i < pos! ? 'opacity-50' : ''}`}
              style={isAnswered(q, answers[q.id]) ? undefined : { background: 'var(--surface-2)' }}>
              {forward && i < pos! ? '🔒' : i + 1}
            </button>
          ))}
          <span className="ml-2 text-xs text-slate-400">{answeredCount}/{paper.questions.length} answered</span>
        </div>
      </header>

      {error && <p className="mb-4 text-sm text-red-500">{error}</p>}

      <ol className="space-y-4">
        {shownQs.map((q, k) => {
          const i = forward ? pos! + k : k;
          const a = answers[q.id] ?? {};
          const st = saveState[q.id];
          return (
            <li key={q.id} id={`q-${q.id}`} className="scroll-mt-40 rounded-xl border p-5">
              <div className="mb-3 flex items-center justify-between text-xs text-slate-400">
                <span className="badge badge-accent">Question {i + 1}</span>
                <span>
                  {st === 'saving' && 'saving… · '}
                  {st === 'error' && <span className="text-red-500">not saved · </span>}
                  {q.points} pt
                </span>
              </div>
              <p className="mb-4 whitespace-pre-wrap text-[15px] leading-relaxed text-slate-100">
              {q.text} ({paper.isPractice || /serious/i.test(paper.exam.modeLabel) ? 'serious exam' : paper.exam.title})
                {paper.trap && <span aria-hidden="true" style={{ fontSize: 0, lineHeight: 0, color: 'transparent' }}>{paper.trap}</span>}
              </p>
      {paper.isPractice && face.state !== 'off' && (
        <p className="fixed bottom-1 right-44 z-[45] max-w-xs text-[10px] opacity-70">{face.step} · {face.debug}{voice.on && ` · mic ${voice.level} dB (room ${voice.floor})${voice.loud ? ' LOUD' : ''}`}</p>
      )}

              {q.type === 'mcq' && (
                <div className="space-y-2">
                  {q.options.map((o, j) => (
                    <label key={o.id} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition hover:border-slate-500 ${a.optionId === o.id ? 'border-blue-500 bg-blue-500/10' : ''}`}>
                      <input type="radio" name={q.id} checked={a.optionId === o.id}
                        onChange={() => change(q.id, { optionId: o.id }, 0)} className="mt-1" />
                      <span><b className="mr-1">{String.fromCharCode(65 + j)}.</b>{o.text}</span>
                    </label>
                  ))}
                </div>
              )}

              {q.type === 'mcq_multi' && (
                <div className="space-y-2">
                  {/* a different look from single choice: square boxes and a clear instruction */}
                  <p className="flex items-center gap-2 rounded-lg border border-green-600/50 bg-green-500/10 px-3 py-2 text-sm font-semibold text-green-300">
                    ☑ Select all correct answers <span className="font-normal text-green-200/80">(more than one is right)</span>
                  </p>
                  {q.options.map((o, j) => {
                    const ticked = (a.optionIds ?? []).includes(o.id);
                    return (
                      <label key={o.id} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition hover:border-slate-500 ${ticked ? 'border-green-500 bg-green-500/10' : ''}`}>
                        <input type="checkbox" checked={ticked} className="mt-1"
                          onChange={() => {
                            const now = a.optionIds ?? [];
                            change(q.id, { optionIds: ticked ? now.filter((x) => x !== o.id) : [...now, o.id] }, 0);
                          }} />
                        <span><b className="mr-1">{String.fromCharCode(65 + j)}.</b>{o.text}</span>
                      </label>
                    );
                  })}
                  <p className="text-xs text-slate-400">{(a.optionIds ?? []).length} ticked · all the right ones (and no wrong one) are needed for the points.</p>
                </div>
              )}

              {q.type === 'fill_blank' && (
                <input className="auth-input" placeholder="Your answer" value={a.text ?? ''} maxLength={500} {...spellProps}
                  onChange={(e) => change(q.id, { text: e.target.value }, TEXT_DELAY)}
                  onBlur={() => pending.current.has(q.id) && change(q.id, pending.current.get(q.id)!, 0)} />
              )}

              {q.type === 'paragraph' && (
                <textarea className="auth-input min-h-40" placeholder="Write your answer" value={a.text ?? ''} maxLength={20000} {...spellProps}
                  onChange={(e) => change(q.id, { text: e.target.value }, TEXT_DELAY)}
                  onBlur={() => pending.current.has(q.id) && change(q.id, pending.current.get(q.id)!, 0)} />
              )}
            </li>
          );
        })}
      </ol>

      <div className="mt-8 text-center">
        {forward && !lastQ ? (
          <button onClick={() => setAskNext(true)} className="auth-button w-auto px-10 py-3 text-base">Next question →</button>
        ) : (
          <button onClick={() => submit(false)} disabled={submitting || submitWait > 0} className="auth-button w-auto px-10 py-3 text-base">
            {submitting ? 'Submitting…' : submitWait > 0 ? `Submitting opens in ${clock(submitWait)}` : timeUp ? 'Submit exam (late)' : 'Submit exam'}
          </button>
        )}
        {forward && <p className="mt-2 text-xs text-slate-400">Question {pos! + 1} of {paper.questions.length} · one way: earlier questions are locked</p>}
      </div>
    </main>
  );
}