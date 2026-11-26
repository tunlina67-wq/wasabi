'use client';
// app/teacher/attempts/[attemptId]/page.tsx  (one student's result: mark, review violations, decide, final mark, download)
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import SecureImg, { downloadSecure } from '@/components/SecureImg';
import EvidenceReport from '@/components/EvidenceReport';
import { labelOf } from '@/utils/violationReport';
import { EVENT_LABEL } from '@/utils/eventLabels';
import type { AttemptReport } from '@/utils/attemptReport';

type Data = AttemptReport & { prev: { id: string; name: string } | null; next: { id: string; name: string } | null };
type Q = AttemptReport['questions'][number];
type Ev = AttemptReport['events'][number];

const LEVEL = { note: 'opacity-70', warning: 'text-amber-500', serious: 'font-semibold text-red-500' };
const DECISIONS = [
  { value: 'clear', text: '✓ Clear', cls: 'badge-ok' },
  { value: 'flagged', text: '⚠ Suspicious', cls: 'badge-warn' },
  { value: 'cheating', text: '✕ Cheating', cls: 'badge-bad' },
  { value: 'pending', text: 'Not reviewed', cls: '' },
];
const SUGGEST = {
  clear: { text: 'Clear', cls: 'border-green-600/50 bg-green-500/5 text-green-300' },
  flagged: { text: 'Suspicious', cls: 'border-amber-500/50 bg-amber-500/5 text-amber-200' },
  cheating: { text: 'Likely cheating', cls: 'border-red-500/50 bg-red-500/5 text-red-300' },
};
const TYPE = { mcq: 'Multiple choice', mcq_multi: 'Multiple answers', fill_blank: 'Fill in the blank', paragraph: 'Paragraph' };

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
  if (d.proctor) return `by proctor ${d.proctor}`;
  if (d.points != null) return `${d.points > 0 ? '+' : ''}${d.points} points`;
  if (d.status) return String(d.status);
  return '';
}

const TABS = ['answers', 'evidence', 'result'] as const;
type Tab = (typeof TABS)[number];

export default function AttemptReportPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const router = useRouter();
  const [r, setR] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [decision, setDecision] = useState('pending');
  const [adjust, setAdjust] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [onlyImportant, setOnlyImportant] = useState(true); // serious events and snapshots first
  const [big, setBig] = useState<number | null>(null);
  const [msg, setMsg] = useState('');
  const [zipping, setZipping] = useState(false);
  // one part at a time: answers, violations, final result (kept in the address, so a refresh stays on it)
  const [tab, setTabState] = useState<Tab>(() => {
    try { const t = new URLSearchParams(window.location.search).get('tab'); return (TABS as readonly string[]).includes(t ?? '') ? t as Tab : 'answers'; } catch { return 'answers'; }
  });
  const setTab = (t: Tab) => {
    setTabState(t);
    try { const u = new URL(window.location.href); if (t === 'answers') u.searchParams.delete('tab'); else u.searchParams.set('tab', t); window.history.replaceState(null, '', u); } catch { /* ignore */ }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  async function load() {
    try {
      const res = await fetch(`/api/teacher/attempts/${attemptId}`);
      if (res.status === 401 || res.status === 403) { router.push('/login'); return; }
      const d = await res.json();
      if (!res.ok) { setError(d.error ?? 'Could not load the report'); return; }
      setR(d);
      setNote(d.attempt.reviewNote ?? '');
      setDecision(d.attempt.review ?? 'pending');
      setAdjust(d.marks.adjust ? String(d.marks.adjust) : '');
      setAdjustReason(d.marks.adjustReason ?? '');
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
    if (!res.ok) { setError(d.error ?? 'Could not save'); return false; }
    setMsg(ok);
    load();
    return true;
  }

  if (!r) return <main className="page"><p className={error ? 'text-red-500' : 'opacity-70'}>{error || 'Loading…'}</p></main>;

  const a = r.attempt;
  const finished = a.status === 'submitted' || a.status === 'banned';
  // live totals while typing marks (before saving)
  const markOf = (q: Q) => (marks[q.id] !== '' && marks[q.id] != null ? Number(marks[q.id]) : q.autoScore ?? 0);
  const qTotal = Math.round(r.questions.reduce((s, q) => s + (Number.isFinite(markOf(q)) ? markOf(q) : 0), 0) * 100) / 100;
  const adj = adjust.trim() === '' ? 0 : Number(adjust);
  const finalMark = Math.max(0, Math.round((qTotal + (Number.isFinite(adj) ? adj : 0)) * 100) / 100);
  const unsavedMarks = r.questions.some((q) => (marks[q.id] ?? '') !== (q.score == null ? '' : String(q.score)));
  // nothing answered → 0 by itself (no mark needed); only a written answer to a paragraph waits for the teacher
  const answered = (q: Q) => Boolean(q.answer?.optionId || (q.answer?.optionIds ?? []).length || q.answer?.text?.trim());
  const needsMark = (q: Q) => q.type === 'paragraph' && answered(q) && (marks[q.id] ?? '') === '';
  const toMark = r.questions.filter(needsMark).length;
  // (old select / focus events were serious only because of the removed warning limit: counted as warnings now)
  const count = (lvl: Ev['level']) => r.events.filter((e) => e.type !== 'warnings_limit'
    && ((['select_blocked', 'focus_lost'].includes(e.type) && e.level === 'serious') ? 'warning' : e.level) === lvl).length;
  const OLD_SERIOUS = new Set(['select_blocked', 'focus_lost']); // serious only under the old warning limit
  const levelOf = (e: Ev): Ev['level'] => (OLD_SERIOUS.has(e.type) && e.level === 'serious' ? 'warning' : e.level);
  const shownEvents = r.events.filter((e) => e.type !== 'warnings_limit');
  const events = onlyImportant
    ? shownEvents.filter((e) => e.level === 'serious' || e.level === 'warning' || e.type === 'connection_lost') : shownEvents;
  const nViolations = shownEvents.filter((e) => e.level === 'serious' || e.level === 'warning').length;
  const snapOf = (e: Ev) => (e.details?.snapshotId ? Number(e.details.snapshotId) : null);
  const sugg = SUGGEST[r.suggestion.rating];

  return (
    <main className="page">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <Link href={`/teacher/exams/${r.exam.id}/results`} className="text-slate-400 hover:text-slate-200">← All students</Link>
        <span className="flex gap-1.5">
          {r.prev && <Link href={`/teacher/attempts/${r.prev.id}`} className="btn px-2.5 py-1 text-xs">← {r.prev.name}</Link>}
          {r.next && <Link href={`/teacher/attempts/${r.next.id}`} className="btn px-2.5 py-1 text-xs">{r.next.name} →</Link>}
        </span>
      </div>

      {/* who / what / the mark */}
      <div className="mb-6 mt-3 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">{r.exam.course} · {r.exam.semester} · {r.exam.title}</p>
          <h1 className="page-title">{r.student.name}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-slate-400">
            {r.student.email}
            <span className="badge">Set {a.set ?? '—'}</span>
            <span className={`badge ${a.status === 'submitted' ? 'badge-ok' : a.status === 'banned' ? 'badge-bad' : 'badge-accent'}`}>{a.status.replace('_', ' ')}</span>
            {a.startedAt && <span className="badge">started {hms(a.startedAt)}</span>}
            {a.submittedAt && <span className="badge">handed in {hms(a.submittedAt)}</span>}
          </p>
          {a.banReason && <p className="mt-1 text-sm text-red-400">Removed: {a.banReason}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="stat px-4 text-center"><div className="stat-value">{finalMark}<span className="text-base font-medium text-slate-500">/{r.marks.max}</span></div><div className="stat-label">final mark</div></div>
          <div className="stat px-4 text-center"><div className="stat-value text-red-400">{count('serious')}</div><div className="stat-label">serious</div></div>
          <button disabled={zipping} className="btn self-stretch" title="This student's result, answers, violations and every photo, as a zip"
            onClick={async () => {
              if (r.snapshots.some((s) => !s.purgedAt) && !confirm('Photos in this download are removed from WASABI 1 day after it finishes, to save space. Keep the zip file safe.\n\nDownload now?')) return;
              setZipping(true);
              await downloadSecure(`/api/teacher/attempts/${attemptId}/export?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`, 'result.zip');
              setZipping(false);
              load();
            }}>{zipping ? 'Preparing…' : '⬇ Download (zip)'}</button>
        </div>
      </div>

      {error && <p className="mb-4 text-sm text-red-500">{error}</p>}
      {msg && <p className="mb-4 rounded-lg border border-green-600/50 bg-green-500/10 px-3 py-2 text-sm text-green-300">✓ {msg}</p>}

      {/* ============ the three parts, as tabs ============ */}
      <div className="sticky top-0 z-20 -mx-1 mb-5 border-b px-1 pt-1" style={{ background: 'var(--bg)' }}>
        <nav className="flex gap-1 overflow-x-auto overflow-y-hidden" role="tablist" aria-label="Parts of the result">
          {([
            ['answers', '1 · Answers and marks', toMark > 0 ? <span className="badge badge-warn">{toMark} to mark</span> : <span className="badge">{qTotal}/{r.marks.max}</span>],
            ['evidence', '2 · Violations and evidence', count('serious') > 0 ? <span className="badge badge-bad">{count('serious')} serious</span> : <span className="badge badge-ok">none</span>],
            ['result', '3 · Final result', <span key="d" className="badge">{decision === 'pending' ? 'not reviewed' : decision}</span>],
          ] as const).map(([k, label, extra]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={`-mb-px flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-semibold transition ${tab === k ? 'border-blue-500 text-slate-100' : 'border-transparent text-slate-400 hover:text-slate-200'}`}>
              {label} {extra}
            </button>
          ))}
        </nav>
      </div>

      {/* ============ 1. answers and marks ============ */}
      {tab === 'answers' && <section className="mb-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">1 · Answers and marks</h2>
          <span className="flex items-center gap-2 text-sm">
            {toMark > 0 && <span className="badge badge-warn">{toMark} written answer{toMark === 1 ? '' : 's'} to mark</span>}
            <span className="text-slate-400">Questions: <b className="text-slate-100">{qTotal}</b> / {r.marks.max}</span>
            {finished && <button onClick={() => patch({ scores: marks }, 'Marks saved')} disabled={!unsavedMarks} className="auth-button mt-0 w-auto px-4 py-1.5 text-sm">{unsavedMarks ? 'Save marks' : 'Marks saved'}</button>}
          </span>
        </div>
        <p className="mb-3 text-xs text-slate-400">The system marked choice and fill-in questions. Type a mark to change any of them; leave it empty to keep the automatic mark. Paragraphs are yours to mark.</p>
        <ol className="space-y-3">
          {r.questions.map((q, i) => {
            const changed = (marks[q.id] ?? '') !== '' && q.autoScore != null && Number(marks[q.id]) !== q.autoScore;
            return (
              <li key={q.id} className={`rounded-xl border p-4 text-sm ${q.type === 'paragraph' && (marks[q.id] ?? '') === '' && q.answer?.text?.trim() ? 'border-amber-500/60' : ''}`} style={{ background: 'var(--surface)' }}>
                <div className="mb-1 flex justify-between text-xs text-slate-400">
                  <span>Q{i + 1} · {TYPE[q.type]}</span>
                  <span>{q.points} pt</span>
                </div>
                <p className="mb-2 whitespace-pre-wrap text-slate-100">{q.text}</p>

                {(q.type === 'mcq' || q.type === 'mcq_multi') && (
                  <ul className="mb-2 space-y-0.5">
                    {q.options.map((o, j) => {
                      const picked = q.answer?.optionId === o.id || (q.answer?.optionIds ?? []).includes(o.id);
                      return (
                        <li key={o.id} className={o.correct ? 'text-green-400' : picked ? 'text-red-400' : 'opacity-70'}>
                          {picked ? '●' : '○'} {String.fromCharCode(65 + j)}. {o.text} {o.correct && '✔'} {picked && '(their answer)'}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {q.type !== 'mcq' && q.type !== 'mcq_multi' && (
                  <div className="mb-2 whitespace-pre-wrap rounded-lg border p-3" style={{ background: 'var(--surface-2)' }}>
                    {q.answer?.text?.trim() ? q.answer.text : <span className="opacity-50">No answer</span>}
                  </div>
                )}
                {q.type === 'fill_blank' && q.accepted && <p className="mb-2 text-xs text-green-400">Accepted: {q.accepted.join(', ')}</p>}

                <div className="flex flex-wrap items-center gap-3 text-xs">
                  {!answered(q) ? (
                    <span className="badge" title="Nothing was answered, so it counts as 0 by itself. You can still give marks.">No answer · automatic 0 / {q.points}</span>
                  ) : q.type !== 'paragraph' ? (
                    <span className={q.autoScore != null && q.autoScore >= q.points ? 'text-green-400' : 'text-red-400'}>Automatic: {q.autoScore ?? 0} / {q.points}</span>
                  ) : needsMark(q) ? (
                    <span className="badge badge-warn">✎ Needs your mark</span>
                  ) : null}
                  <label className="flex items-center gap-1">
                    {q.type === 'paragraph' ? 'Mark:' : 'Your mark:'}
                    <input type="number" min={0} max={q.points} step="any" disabled={!finished}
                      className={`auth-input mt-0 w-20 py-0.5 ${needsMark(q) ? 'border-amber-500' : ''}`} placeholder={q.type === 'paragraph' && answered(q) ? '—' : String(q.autoScore ?? 0)}
                      value={marks[q.id] ?? ''} onChange={(e) => setMarks({ ...marks, [q.id]: e.target.value })} />
                    / {q.points}
                  </label>
                  {changed && <span className="badge badge-info">changed from {q.autoScore}</span>}
                  {q.answer?.updatedAt && <span className="opacity-50">last changed {hms(q.answer.updatedAt)}</span>}
                </div>
              </li>
            );
          })}
        </ol>
        <div className="mt-5 flex justify-end"><button onClick={() => setTab('evidence')} className="btn">Next: Violations and evidence →</button></div>
      </section>}

      {/* ============ 2. violations: evidence, timeline, pictures ============ */}
      {tab === 'evidence' && <section className="mb-8">
        <h2 className="mb-3 text-lg font-semibold">2 · Violations and evidence</h2>
        <EvidenceReport report={r.report} onView={setBig} />
        {/* the timeline and the photos: folded cards */}
        <div className="mt-4 space-y-3">
          <details className="ev-fold ev-fold-card">
            <summary>🕒 Timeline <span className="ev-fold-n">{nViolations}</span> <span className="text-xs font-normal text-slate-500">· the violations in order</span></summary>
            <div className="mt-3">
              <label className="mb-2 flex items-center gap-2 text-xs text-slate-400">
                <input type="checkbox" checked={!onlyImportant} onChange={(e) => setOnlyImportant(!e.target.checked)} />
                Show everything (also notes, pictures and coming back)
              </label>
              <ol className="ev-timeline max-h-[60vh] overflow-y-auto">
                {events.map((e) => {
                  const lv = levelOf(e);
                  return (
                    <li key={e.id} className={`ev-tl ev-tl-${lv}`}>
                      <span className="ev-tl-time"><b>{hms(e.at)}</b><span>{since(a.startedAt, e.at)}</span></span>
                      <span className="min-w-0">
                        <span className="ev-tl-label">{EVENT_LABEL[e.type] ?? labelOf(e.type)}</span>
                        {detailText(e) && <span className="text-xs text-slate-500"> · {detailText(e)}</span>}
                        {snapOf(e) && <button onClick={() => setBig(snapOf(e))} className="ml-2 text-xs text-blue-300 hover:underline">🖼 view</button>}
                      </span>
                    </li>
                  );
                })}
                {events.length === 0 && <li className="py-2 text-sm text-slate-400">{onlyImportant ? '✓ No violations.' : 'Nothing recorded.'}</li>}
              </ol>
              {a.trapWord && <p className="mt-3 text-xs text-slate-500">This student&apos;s AI trap word: &quot;{a.trapWord}&quot;</p>}
            </div>
          </details>

          <details className="ev-fold ev-fold-card">
            <summary>🖼 Photos <span className="ev-fold-n">{r.snapshots.length}</span> <span className="text-xs font-normal text-slate-500">· red border = taken at a violation</span></summary>
            <div className="mt-3">
              {(() => {
                const removed = r.snapshots.filter((x) => x.purgedAt).length;
                const due = r.snapshots.filter((x) => x.downloadedAt && !x.purgedAt);
                const when = due.length ? new Date(Math.min(...due.map((x) => new Date(x.downloadedAt!).getTime())) + 24 * 3600_000) : null;
                return (removed > 0 || when) ? (
                  <p className="mb-2 text-xs text-amber-300">
                    {when && <>{due.length} downloaded: removed from WASABI {when.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}. </>}
                    {removed > 0 && <>{removed} already removed (they are in your earlier download). </>}
                  </p>
                ) : <p className="mb-2 text-xs text-slate-500">Photos are removed from WASABI 1 day after you download them.</p>;
              })()}
              {r.snapshots.length === 0 ? <p className="text-sm text-slate-400">None.</p> : (
                <div className="grid max-h-[70vh] grid-cols-2 gap-2.5 overflow-y-auto sm:grid-cols-3 lg:grid-cols-4">
                  {r.snapshots.map((x) => x.purgedAt ? (
                    <div key={x.id} className="text-left">
                      <div className="grid aspect-video w-full place-items-center rounded-lg border border-dashed p-2 text-center text-xs text-slate-500">
                        🗑 Removed {new Date(x.purgedAt).toLocaleDateString()}<br />(in your download)
                      </div>
                      <span className="text-xs text-slate-500">{x.kind} · {since(a.startedAt, x.at)}</span>
                    </div>
                  ) : (
                    <button key={x.id} onClick={() => setBig(x.id)} className="ev-photo text-left">
                      <SecureImg src={`/api/teacher/snapshots/${x.id}`} alt={`${x.kind} snapshot`} loading="lazy"
                        className={`aspect-video w-full rounded-lg border object-cover ${x.reason !== 'random' ? 'border-red-500' : ''}`} />
                      <span className="mt-1 block truncate text-[11px] text-slate-400">
                        {hms(x.at)}{x.reason !== 'random' && <b className="text-red-300"> · {EVENT_LABEL[x.reason] ?? labelOf(x.reason)}</b>}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </details>
        </div>
        <div className="mt-5 flex justify-between">
          <button onClick={() => setTab('answers')} className="btn">← Answers</button>
          <button onClick={() => setTab('result')} className="btn">Next: Final result →</button>
        </div>
      </section>}

      {/* ============ 3. decision, plus / minus points, note, final mark ============ */}
      {tab === 'result' && <section className="mb-8 rounded-xl border p-5" style={{ background: 'var(--surface)' }}>
        <h2 className="mb-3 text-lg font-semibold">3 · Final result</h2>
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-4">
            <div className={`rounded-lg border p-3 text-sm ${sugg.cls}`}>
              <p className="font-semibold">Suggested: {sugg.text} <span className="font-normal opacity-80">· {r.suggestion.score}/100</span></p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs opacity-90">{r.suggestion.why.map((w) => <li key={w}>{w}</li>)}</ul>
              <p className="mt-2 text-[11px] opacity-70">Worked out by fixed rules from what was recorded. It is only a hint: look at the evidence and decide yourself.</p>
            </div>

            <div>
              <p className="mb-1.5 text-sm text-slate-400">Your violation rating</p>
              <div className="flex flex-wrap gap-2">
                {DECISIONS.map((d) => (
                  <button key={d.value} type="button" disabled={!finished} onClick={() => setDecision(d.value)}
                    className={`badge px-4 py-1.5 text-sm ${d.cls} ${decision === d.value ? 'font-bold ring-2 ring-current' : 'opacity-60 hover:opacity-100'}`}>{d.text}</button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-2">
              <label><span className="text-sm text-slate-400">± Points</span>
                <input type="number" step="any" className="auth-input" placeholder="0" disabled={!finished}
                  value={adjust} onChange={(e) => setAdjust(e.target.value)} />
              </label>
              <label><span className="text-sm text-slate-400">Why (the student sees the points, not this text)</span>
                <input className="auth-input" maxLength={500} disabled={!finished} placeholder="−5 for a confirmed phone on camera"
                  value={adjustReason} onChange={(e) => setAdjustReason(e.target.value)} />
              </label>
            </div>

            <label className="block"><span className="text-sm text-slate-400">Note</span>
              <textarea className="auth-input min-h-20 text-sm" placeholder="Anything you want to keep with this result"
                value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} disabled={!finished} />
            </label>
          </div>

          <div className="space-y-3">
            <div className="rounded-lg border p-4" style={{ background: 'var(--surface-2)' }}>
              <table className="w-full text-sm">
                <tbody>
                  <tr><td className="py-1 text-slate-400">Questions</td><td className="py-1 text-right tabular-nums">{qTotal} / {r.marks.max}</td></tr>
                  <tr><td className="py-1 text-slate-400">Your ± points</td><td className={`py-1 text-right tabular-nums ${adj > 0 ? 'text-green-400' : adj < 0 ? 'text-red-400' : ''}`}>{adj > 0 ? '+' : ''}{Number.isFinite(adj) ? adj : '?'}</td></tr>
                  <tr className="border-t"><td className="pt-2 font-semibold">Final mark</td><td className="pt-2 text-right text-2xl font-bold tabular-nums">{finalMark} <span className="text-base font-normal text-slate-500">/ {r.marks.max}</span></td></tr>
                </tbody>
              </table>
              {toMark > 0 && <p className="mt-2 text-xs text-amber-300">{toMark} written answer{toMark === 1 ? '' : 's'} still to mark.</p>}
              {unsavedMarks && <p className="mt-2 text-xs text-amber-300">Marks above are not saved yet: Save marks in Answers (or press Save final result).</p>}
            </div>
            {finished ? (
              <button className="auth-button" onClick={async () => {
                if (unsavedMarks && !(await patch({ scores: marks }, 'Marks saved'))) return;
                await patch({ review: { status: decision, note }, adjust: { points: adjust.trim() === '' ? null : adjust, reason: adjustReason } }, 'Final result saved');
              }}>Save final result</button>
            ) : <p className="text-sm text-amber-400">You can decide once the student has finished.</p>}
            {a.reviewedAt && <p className="text-xs text-slate-500">Last saved {new Date(a.reviewedAt).toLocaleString()}.</p>}
            {r.next && <Link href={`/teacher/attempts/${r.next.id}`} className="btn w-full">Next student: {r.next.name} →</Link>}
          </div>
        </div>
      </section>}

      {/* large snapshot */}
      {big && (
        <div onClick={() => setBig(null)} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6">
          {r.report.demo && <span className="absolute left-4 top-4 rounded bg-amber-500 px-2 py-1 text-sm font-bold text-black">DEMO</span>}
          <SecureImg src={`/api/teacher/snapshots/${big}`} alt="Snapshot" className="max-h-full max-w-full rounded" />
        </div>
      )}
    </main>
  );
}
