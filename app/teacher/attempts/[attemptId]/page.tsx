'use client';
// app/teacher/attempts/[attemptId]/page.tsx  (one student's report)

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';

type Q = {
  id: string; type: 'mcq' | 'fill_blank' | 'paragraph'; text: string; points: number;
  options: { id: string; text: string; correct: boolean }[]; accepted: string[] | null;
  answer: { optionId: string | null; text: string | null; updatedAt: string } | null;
  autoScore: number | null; score: number | null;
};
type Ev = { id: number; type: string; level: 'note' | 'warning' | 'serious'; details: any; at: string };
type Report = {
  attempt: {
    id: string; status: string; set: string | null; joinedReadyAt: string | null; lateRequestedAt: string | null;
    startedAt: string | null; submittedAt: string | null; banReason: string | null;
    review: string | null; reviewNote: string | null; reviewedAt: string | null; trapWord: string | null;
  };
  student: { name: string; email: string };
  exam: { id: string; title: string; course: string; semester: string };
  questions: Q[];
  events: Ev[];
  snapshots: { id: number; kind: 'camera' | 'screen'; reason: string; at: string }[];
};

// plain words for the timeline
const EVENT: Record<string, string> = {
  joined_ready: 'Joined the ready room', late_requested: 'Asked to enter late', late_allowed: 'Teacher allowed late entry',
  entered: 'Entered the exam', reconnected: 'Reconnected', reconnect_needed: 'Opened in another browser',
  resumed_other_browser: 'Continued in another browser', reconnect_code_given: 'Teacher gave a reconnect code',
  wrong_code: 'Typed a wrong code', code_tries_reset: 'Teacher unlocked code tries', phone_blocked: 'Tried to enter on a phone',
  banned: 'Banned by teacher', unbanned: 'Unbanned by teacher', consent_given: 'Agreed to camera/microphone monitoring',
  tab_hidden: 'Left the exam tab', focus_lost: 'Window lost focus', returned: 'Came back', print_screen: 'Pressed PrintScreen',
  fullscreen_exit: 'Left fullscreen', copy: 'Copied text', cut: 'Cut text', paste: 'Pasted text',
  copy_blocked: 'Tried to copy (blocked)', cut_blocked: 'Tried to cut (blocked)', paste_blocked: 'Tried to paste (blocked)',
  right_click_blocked: 'Right-clicked (blocked)', warnings_limit: 'Reached the warning limit',
  camera_off: 'Camera off', camera_on: 'Camera back on', camera_denied: 'Camera access blocked', mic_off: 'Microphone off',
  no_face: 'No face visible', face_back: 'Face visible again', multiple_faces: 'More than one person visible',
  phone_seen: 'Phone visible', camera_covered: 'Camera covered or dark', camera_uncovered: 'Camera uncovered',
  detector_unavailable: 'Camera checks could not start', voice_detected: 'Talking detected', voice_stopped: 'Talking stopped',
  screen_share_started: 'Started screen sharing', screen_share_stopped: 'Stopped screen sharing',
  screen_share_wrong: 'Shared a window instead of the screen', multiple_screens: 'Has more than one screen',
  camera_snapshot: 'Camera snapshot', screen_snapshot: 'Screen snapshot', trap_word_found: 'AI trap word found in an answer',
  submitted: 'Submitted', auto_submitted: 'Submitted automatically (time up)', reviewed: 'Teacher saved a decision',
};
const LEVEL = { note: 'opacity-70', warning: 'text-amber-500', serious: 'font-semibold text-red-500' };
const DECISIONS = [
  { value: 'clear', text: 'Clear', cls: 'border-green-500 text-green-500' },
  { value: 'flagged', text: 'Suspicious', cls: 'border-amber-500 text-amber-500' },
  { value: 'cheating', text: 'Cheating', cls: 'border-red-500 text-red-500' },
  { value: 'pending', text: 'Not reviewed', cls: '' },
];

const hms = (d: string) => new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
function since(start: string | null, at: string) {
  if (!start) return '';
  const s = Math.round((new Date(at).getTime() - new Date(start).getTime()) / 1000);
  if (s < 0) return 'before start';
  return `+${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function detailText(e: Ev) {
  const d = e.details ?? {};
  if (d.seconds != null) return `${d.seconds} s`;
  if (d.length != null) return `${d.length} characters`;
  if (d.faces != null) return `${d.faces} faces`;
  if (d.triesLeft != null) return `${d.triesLeft} tries left`;
  if (d.reason) return String(d.reason);
  if (d.word) return `word "${d.word}"`;
  if (d.status) return String(d.status);
  return '';
}

export default function AttemptReport() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const router = useRouter();
  const [r, setR] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [onlyImportant, setOnlyImportant] = useState(false);
  const [big, setBig] = useState<number | null>(null);
  const [msg, setMsg] = useState('');

  async function load() {
    try {
      const res = await fetch(`/api/teacher/attempts/${attemptId}`);
      if (res.status === 401 || res.status === 403) { router.push('/login'); return; }
      const d = await res.json();
      if (!res.ok) { setError(d.error ?? 'Could not load the report'); return; }
      setR(d);
      setNote(d.attempt.reviewNote ?? '');
      setMarks(Object.fromEntries(d.questions.map((q: Q) => [q.id, q.score == null ? '' : String(q.score)])));
    } catch {
      setError('Could not reach the server');
    }
  }
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [attemptId]);

  async function patch(body: object, ok: string) {
    setError(''); setMsg('');
    const res = await fetch(`/api/teacher/attempts/${attemptId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const d = await res.json();
    if (!res.ok) { setError(d.error ?? 'Could not save'); return; }
    setMsg(ok);
    load();
  }

  if (!r) return <main className="mx-auto max-w-5xl p-6"><p className={error ? 'text-red-500' : 'opacity-70'}>{error || 'Loading…'}</p></main>;

  const a = r.attempt;
  const finished = a.status === 'submitted' || a.status === 'banned';
  const total = r.questions.reduce((s, q) => s + (q.score ?? q.autoScore ?? 0), 0);
  const max = r.questions.reduce((s, q) => s + q.points, 0);
  const count = (lvl: Ev['level']) => r.events.filter((e) => e.level === lvl).length;
  const events = onlyImportant ? r.events.filter((e) => e.level !== 'note' || e.type.endsWith('_snapshot')) : r.events;
  const snapOf = (e: Ev) => (e.details?.snapshotId ? Number(e.details.snapshotId) : null);

  return (
    <main className="mx-auto max-w-5xl p-6">
      <Link href={`/teacher/exams/${r.exam.id}/results`} className="text-sm underline opacity-70">← All students</Link>

      {/* who / what */}
      <div className="mb-6 mt-2 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs opacity-70">{r.exam.course} · {r.exam.semester} · {r.exam.title}</p>
          <h1 className="text-2xl font-bold">{r.student.name}</h1>
          <p className="text-sm opacity-70">
            {r.student.email} · Set {a.set ?? '—'} · {a.status.replace('_', ' ')}
            {a.startedAt && ` · started ${hms(a.startedAt)}`}{a.submittedAt && ` · submitted ${hms(a.submittedAt)}`}
          </p>
          {a.banReason && <p className="text-sm text-red-500">Banned: {a.banReason}</p>}
        </div>
        <div className="text-right">
          <p className="text-3xl font-bold">{total} / {max}</p>
          <p className="text-sm">
            <span className="text-red-500">{count('serious')} serious</span> · <span className="text-amber-500">{count('warning')} warnings</span> · {count('note')} notes
          </p>
        </div>
      </div>

      {error && <p className="mb-4 text-sm text-red-500">{error}</p>}
      {msg && <p className="mb-4 text-sm text-green-500">{msg}</p>}

      {/* the human decision */}
      <section className="mb-6 rounded-lg border p-4">
        <h2 className="mb-1 font-semibold">Your decision</h2>
        <p className="mb-3 text-xs opacity-70">
          The system only records what happened. Read the timeline and look at the snapshots, then decide.
          {a.reviewedAt && ` Last saved ${new Date(a.reviewedAt).toLocaleString()}.`}
        </p>
        <div className="mb-3 flex flex-wrap gap-2">
          {DECISIONS.map((d) => (
            <button key={d.value} disabled={!finished}
              onClick={() => patch({ review: { status: d.value, note } }, 'Decision saved')}
              className={`rounded-full border px-3 py-1 text-sm ${d.cls} ${a.review === d.value ? 'font-bold ring-2 ring-current' : 'opacity-70'}`}>
              {d.text}
            </button>
          ))}
        </div>
        <textarea className="auth-input min-h-20 text-sm" placeholder="Note (why you decided this; saved with the decision)"
          value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} disabled={!finished} />
        {!finished && <p className="mt-2 text-xs text-amber-500">You can decide once the student has finished.</p>}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* timeline */}
        <section className="rounded-lg border p-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-semibold">Timeline</h2>
            <label className="flex items-center gap-1 text-xs">
              <input type="checkbox" checked={onlyImportant} onChange={(e) => setOnlyImportant(e.target.checked)} />
              Only warnings, serious and snapshots
            </label>
          </div>
          <ol className="max-h-[70vh] space-y-1 overflow-y-auto text-sm">
            {events.map((e) => (
              <li key={e.id} className={`flex gap-2 ${LEVEL[e.level]}`}>
                <span className="w-16 shrink-0 font-mono text-xs opacity-70">{since(a.startedAt, e.at)}</span>
                <span className="w-20 shrink-0 font-mono text-xs opacity-50">{hms(e.at)}</span>
                <span>
                  {e.level !== 'note' && <b className="mr-1 uppercase">{e.level}</b>}
                  {EVENT[e.type] ?? e.type}
                  {detailText(e) && <span className="opacity-70"> · {detailText(e)}</span>}
                  {snapOf(e) && <button onClick={() => setBig(snapOf(e))} className="ml-2 underline">view</button>}
                </span>
              </li>
            ))}
            {events.length === 0 && <li className="opacity-60">Nothing recorded.</li>}
          </ol>
          {a.trapWord && <p className="mt-3 text-xs opacity-60">This student&apos;s AI trap word: &quot;{a.trapWord}&quot;</p>}
        </section>

        {/* snapshots */}
        <section className="rounded-lg border p-4">
          <h2 className="mb-2 font-semibold">Snapshots ({r.snapshots.length})</h2>
          {r.snapshots.length === 0 ? <p className="text-sm opacity-60">None.</p> : (
            <div className="grid grid-cols-2 gap-2">
              {r.snapshots.map((s) => (
                <button key={s.id} onClick={() => setBig(s.id)} className="text-left">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/teacher/snapshots/${s.id}`} alt={`${s.kind} snapshot`} loading="lazy"
                    className={`w-full rounded border ${s.reason !== 'random' ? 'border-red-500' : ''}`} />
                  <span className="text-xs opacity-70">
                    {s.kind} · {since(a.startedAt, s.at)}{s.reason !== 'random' && <b className="text-red-500"> · {EVENT[s.reason] ?? s.reason}</b>}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* answers and marks */}
      <section className="mt-6">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Answers</h2>
          {finished && (
            <button onClick={() => patch({ scores: marks }, 'Marks saved')} className="auth-button px-4 py-1 text-sm">Save marks</button>
          )}
        </div>
        <ol className="space-y-3">
          {r.questions.map((q, i) => {
            const right = q.autoScore != null && q.autoScore >= q.points;
            return (
              <li key={q.id} className="rounded-lg border p-3 text-sm">
                <div className="mb-1 flex justify-between text-xs opacity-70">
                  <span>Q{i + 1} · {q.type === 'mcq' ? 'Multiple choice' : q.type === 'fill_blank' ? 'Fill in the blank' : 'Paragraph'}</span>
                  <span>{q.points} pt</span>
                </div>
                <p className="mb-2 whitespace-pre-wrap">{q.text}</p>

                {q.type === 'mcq' && (
                  <ul className="mb-2 space-y-0.5">
                    {q.options.map((o, j) => {
                      const picked = q.answer?.optionId === o.id;
                      return (
                        <li key={o.id} className={o.correct ? 'text-green-500' : picked ? 'text-red-500' : 'opacity-70'}>
                          {picked ? '●' : '○'} {String.fromCharCode(65 + j)}. {o.text} {o.correct && '✔'} {picked && '(their answer)'}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {q.type !== 'mcq' && (
                  <div className="mb-2 whitespace-pre-wrap rounded border p-2">
                    {q.answer?.text?.trim() ? q.answer.text : <span className="opacity-50">No answer</span>}
                  </div>
                )}
                {q.type === 'fill_blank' && q.accepted && (
                  <p className="mb-2 text-xs text-green-500">Accepted: {q.accepted.join(', ')}</p>
                )}

                <div className="flex flex-wrap items-center gap-3 text-xs">
                  {q.type !== 'paragraph' && (
                    <span className={right ? 'text-green-500' : 'text-red-500'}>Automatic: {q.autoScore ?? 0} / {q.points}</span>
                  )}
                  <label className="flex items-center gap-1">
                    {q.type === 'paragraph' ? 'Mark:' : 'Override:'}
                    <input type="number" min={0} max={q.points} step="any" disabled={!finished}
                      className="auth-input w-20 py-0.5" placeholder={q.type === 'paragraph' ? '—' : String(q.autoScore ?? 0)}
                      value={marks[q.id] ?? ''} onChange={(e) => setMarks({ ...marks, [q.id]: e.target.value })} />
                    / {q.points}
                  </label>
                  {q.answer?.updatedAt && <span className="opacity-50">last changed {hms(q.answer.updatedAt)}</span>}
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {/* large snapshot */}
      {big && (
        <div onClick={() => setBig(null)} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/teacher/snapshots/${big}`} alt="Snapshot" className="max-h-full max-w-full rounded" />
        </div>
      )}
    </main>
  );
}