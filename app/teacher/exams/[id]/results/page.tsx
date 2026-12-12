'use client';
// app/teacher/exams/[id]/results/page.tsx
// One list of the students, with where each grade stands:
//   Grading   "Marked" when every answer has a mark (the system marks choice and fill-in answers),
//             "Mark needed" while a paragraph answer waits for the teacher (open the student to mark it)
//   Serious   serious violations only, red until the teacher decides: tap them → no penalty, or take away points
//             (+ an optional note). Once decided they turn grey with a sign: "−5 given" or "✓ no penalty". Optional.
//             📶 = a technical issue (lost connection), never a violation. Screenshot / switch / fullscreen counts are on
//             each student's report (and in the CSV), not in this list.
//   Send      when every student is marked (and the exam has ended): Submit grades (dashboard) and / or Send by email.
import { Fragment, useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { ExamReport } from '@/components/TeacherReports';
import { downloadCsv, toCsv } from '@/utils/csvExport';
import { downloadSecure } from '@/components/SecureImg';
import { needsDecision } from '@/utils/gradeRelease';
import type { AttemptCounts } from '@/utils/violationReport';

type Row = {
  studentId: string; name: string; email: string; attemptId: string | null; status: string; set: string | null;
  startedAt: string | null; submittedAt: string | null; score: number | null; marks: number | null; maxScore: number | null;
  toMark: number; warnings: number; serious: number; review: string | null; reviewNote: string | null;
  leftCourse?: boolean; adjust?: number; shown: boolean; emailed: boolean; attempts?: AttemptCounts; late?: boolean;
};

const STATUS_CLS: Record<string, string> = {
  submitted: 'badge-ok', in_progress: 'badge-accent', ready: 'badge-info', late_waiting: 'badge-warn', banned: 'badge-bad', not_joined: '',
};
// the status badge; with late hand-ins: "writing late" after the deadline, "submitted late" when handed in after it
const statusBadge = (r: Row, ended: boolean) =>
  r.status === 'submitted' && r.late ? { cls: 'badge-warn', text: '⏰ submitted late' }
  : r.status === 'in_progress' && ended ? { cls: 'badge-warn', text: '✍ writing late' }
  : { cls: STATUS_CLS[r.status] ?? '', text: r.status.replace('_', ' ') };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const hasSerious = (r: Row) => r.serious > 0;

// the violation decision for one student: no penalty, or take away points; with an optional note
function DecidePanel({ r, onSaved, onClose }: { r: Row; onSaved: () => void; onClose: () => void }) {
  const decided = !needsDecision(r.serious, r.review);
  const [choice, setChoice] = useState<'none' | 'minus' | null>((r.adjust ?? 0) < 0 ? 'minus' : decided ? 'none' : null);
  const [points, setPoints] = useState((r.adjust ?? 0) < 0 ? String(-(r.adjust ?? 0)) : '');
  const [note, setNote] = useState(r.reviewNote ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function save() {
    setErr('');
    const p = Number(points);
    if (choice === 'minus' && !(p > 0)) { setErr('How many points to take away?'); return; }
    const body: { review: { status: string; note: string }; adjust?: { points: number | null; reason: string } } = {
      review: { status: choice === 'minus' ? (r.review === 'cheating' ? 'cheating' : 'flagged') : 'clear', note },
    };
    if (choice === 'minus') body.adjust = { points: -p, reason: note.trim() || 'Exam rule violations' };
    else if ((r.adjust ?? 0) < 0) body.adjust = { points: null, reason: '' }; // no penalty: give the points back (a bonus stays)
    setBusy(true);
    const res = await fetch(`/api/teacher/attempts/${r.attemptId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(d.error ?? 'Could not save'); return; }
    onSaved();
    onClose();
  }

  return (
    <div className="rounded-lg border p-3" style={{ background: 'var(--surface-2)' }}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>
          Violation points for <b className="text-slate-100">{r.name}</b>
          <span className="ml-2 text-slate-400">({plural(r.serious, 'serious violation')})</span>
        </span>
        <Link href={`/teacher/attempts/${r.attemptId}`} className="underline opacity-80">See the evidence →</Link>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <button type="button" onClick={() => setChoice('none')} aria-pressed={choice === 'none'}
          className={`badge px-3 py-1 ${choice === 'none' ? 'badge-ok font-bold ring-2 ring-current' : 'opacity-70 hover:opacity-100'}`}>✓ No penalty</button>
        <button type="button" onClick={() => setChoice('minus')} aria-pressed={choice === 'minus'}
          className={`badge px-3 py-1 ${choice === 'minus' ? 'badge-bad font-bold ring-2 ring-current' : 'opacity-70 hover:opacity-100'}`}>− Take away points</button>
        {choice === 'minus' && (
          <label className="flex items-center gap-1">−<input type="number" min={0} step="any" autoFocus className="auth-input mt-0 w-20 py-0.5"
            value={points} onChange={(e) => setPoints(e.target.value)} placeholder="5" /> points</label>
        )}
        <input className="auth-input mt-0 min-w-[12rem] flex-1 py-1" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="Note (optional, only you see it)" />
        <button onClick={save} disabled={!choice || busy} className="auth-button mt-0 w-auto px-4 py-1">{busy ? 'Saving…' : 'Save'}</button>
        <button onClick={onClose} className="btn">Cancel</button>
      </div>
      <p className="mt-1.5 text-xs text-slate-500">Optional. The student sees the points taken away, never your note.</p>
      {err && <p className="mt-1 text-xs text-red-400">{err}</p>}
    </div>
  );
}

export default function Results() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<'risk' | 'name' | 'score'>('risk');
  const [zipping, setZipping] = useState(false);
  const [ended, setEnded] = useState(false); // the exam time is over: students who never started are absent
  const [examStatus, setExamStatus] = useState('');
  const [closing, setClosing] = useState(false);
  const [open, setOpen] = useState<string | null>(null); // the student whose violation panel is open
  const [sending, setSending] = useState<'dashboard' | 'email' | null>(null);
  const [sendMsg, setSendMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // sat the exam (started), or not (absent once the time is over)
  const sat = (r: Row) => Boolean(r.attemptId && r.startedAt);
  const statusText = (r: Row) => (sat(r) || !ended ? statusBadge(r, ended).text.replace(/^[^a-z]+/, '') : r.status === 'banned' ? 'removed' : 'absent');

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/teacher/exams/${id}/results`);
      if (res.status === 401 || res.status === 403) { router.push('/login'); return; }
      const d = await res.json();
      if (!res.ok) { setError(d.error ?? 'Could not load results'); return; }
      setTitle(d.exam.title);
      setEnded(Boolean(d.ended));
      setExamStatus(d.exam.status);
      setRows(d.students);
      setError('');
    } catch {
      setError('Could not reach the server');
    } finally {
      setLoading(false);
    }
  }, [id, router]);
  useEffect(() => { load(); }, [load]);

  // ---- where grading stands ----
  const done = rows.filter((r) => r.status === 'submitted');
  const toMark = done.reduce((s, r) => s + r.toMark, 0);
  const needMark = done.filter((r) => r.toMark > 0).length;
  const undecided = done.filter((r) => needsDecision(r.serious, r.review)).length;
  const allMarked = done.length > 0 && toMark === 0;
  const shownCount = done.filter((r) => r.shown).length;
  const emailedCount = done.filter((r) => r.emailed).length;
  const avg = done.length ? done.reduce((s, r) => s + (r.score ?? 0), 0) / done.length : 0;
  // late hand-ins allowed: still writing after the deadline (not absent; they hand in, or closing the exam hands them in)
  const writing = ended ? rows.filter((r) => r.status === 'in_progress').length : 0;
  const sendBlock = writing > 0 ? `${plural(writing, 'student')} still writing (late). Wait for them, or close the exam to hand in their papers`
    : done.length === 0 ? 'Nobody has handed in yet'
    : !allMarked ? `${plural(needMark, 'student')} still need${needMark === 1 ? 's' : ''} marking`
    : !ended ? 'You can send grades once the exam has ended' : null;

  // close the exam: every paper still open is handed in (marked late), so everyone can be graded
  async function closeExam() {
    if (!confirm(`Close the exam now?

${plural(writing, 'student')} still writing will have their papers handed in with what they saved, marked late.`)) return;
    setClosing(true); setSendMsg(null);
    const res = await fetch(`/api/teacher/exams/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'closed' }) });
    const d = await res.json().catch(() => ({}));
    setClosing(false);
    if (!res.ok) { setSendMsg({ ok: false, text: d.error ?? 'Could not close the exam' }); return; }
    setSendMsg({ ok: true, text: `Exam closed.${d.handedIn ? ` ${plural(d.handedIn, 'paper')} handed in (late): mark them, then send the grades.` : ''}` });
    load();
  }

  function downloadGrades() {
    const lines: (string | number | null)[][] = [['Name', 'Email', 'Status', 'Set', 'Grading', 'Marks', 'Violation points', 'Final grade', 'Max',
      'Serious violations', 'Screenshot attempts', 'Browser / tab switches', 'Fullscreen exits', 'Technical issues', 'Decision', 'Note', 'On dashboard', 'Emailed', 'Submitted']];
    for (const r of rows) {
      lines.push([r.leftCourse ? `${r.name} (left the course)` : r.name, r.email, statusText(r), r.set,
        r.status !== 'submitted' ? '' : r.toMark ? 'mark needed' : 'marked', r.marks, r.adjust ?? 0, r.score, r.maxScore,
        r.serious, r.attempts?.screenshots ?? 0, r.attempts?.switches ?? 0, r.attempts?.fullscreen ?? 0, r.attempts?.technical ?? 0,
        !hasSerious(r) ? '' : needsDecision(r.serious, r.review) ? 'not decided' : (r.adjust ?? 0) < 0 ? 'points taken' : 'no penalty',
        r.reviewNote ?? '', r.shown ? 'yes' : '', r.emailed ? 'yes' : '', r.submittedAt ? new Date(r.submittedAt).toLocaleString() : '']);
    }
    downloadCsv(`results-${title || id}.csv`, toCsv(lines));
  }

  async function send(way: 'dashboard' | 'email') {
    const what = way === 'dashboard' ? 'Put every student\'s final grade on their dashboard?' : 'Email every student their final grade?';
    const extra = undecided ? `\n\n${plural(undecided, 'student')} with serious violations ${undecided === 1 ? 'has' : 'have'} no decision: they keep their grade (no penalty).` : '';
    if (!confirm(`${what}${extra}\n\nEach student sees only their own grade, and nobody gets it twice.`)) return;
    setSending(way); setSendMsg(null);
    const res = await fetch(`/api/teacher/exams/${id}/release`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dashboard: way === 'dashboard', email: way === 'email' }),
    });
    const d = await res.json().catch(() => ({}));
    setSending(null);
    if (!res.ok) { setSendMsg({ ok: false, text: d.error ?? 'Could not send' }); return; }
    const n = way === 'dashboard' ? d.shown : d.emailed;
    setSendMsg({ ok: true, text: `${way === 'dashboard' ? 'On the dashboard' : 'Emailed'}: ${plural(n, 'student')}${d.already ? ` · ${d.already} already had it` : ''}.` });
    load();
  }

  const sorted = [...rows].filter(sat).sort((a, b) =>
    sort === 'name' ? a.name.localeCompare(b.name)
      : sort === 'score' ? (b.score ?? -1) - (a.score ?? -1)
      // most to do first: marking needed, then serious not decided, then the most serious
      : (Number(b.toMark > 0) - Number(a.toMark > 0))
        || (Number(needsDecision(b.serious, b.review)) - Number(needsDecision(a.serious, a.review)))
        || (b.serious - a.serious) || a.name.localeCompare(b.name));
  const notSat = rows.filter((r) => !sat(r)).sort((a, b) => a.name.localeCompare(b.name)); // at the bottom
  const COLS = 7;

  return (
    <main className="page">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <Link href={`/teacher/exams/${id}`} className="underline">← Back to the exam</Link>
        <Link href={`/teacher/exams/${id}/review`} className="underline">Post-exam review</Link>
      </div>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">Results</p>
          <h1 className="page-title">{title || 'Results'}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ExamReport examId={id} title={title} />
          <button onClick={downloadGrades} disabled={!rows.length} className="btn">⬇ Grades (CSV)</button>
          <button disabled={zipping || !rows.length} className="btn" title="Every student's result, answers, violations and photos, in one zip file"
            onClick={async () => {
              if (!confirm('Photos in this download are removed from WASABI 1 day after it finishes, to save space. Keep the zip file safe.\n\nDownload now?')) return;
              setZipping(true);
              await downloadSecure(`/api/teacher/exams/${id}/export?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`, 'results.zip');
              setZipping(false);
            }}>{zipping ? 'Preparing the zip…' : '⬇ Whole exam (zip)'}</button>
        </div>
      </div>
      <p className="mt-2 text-xs text-slate-500">📦 Photos are removed from WASABI 1 day after you download them (only the downloaded ones), to save space. Marks, answers and the violation records stay.</p>

      <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="stat"><div className="stat-value">{done.length}<span className="text-base font-medium text-slate-500"> / {rows.length}</span></div><div className="stat-label">handed in{ended && notSat.length ? ` · ${notSat.length} absent` : ''}</div></div>
        <div className="stat"><div className="stat-value">{avg.toFixed(1)}</div><div className="stat-label">average grade</div></div>
        <div className="stat"><div className={`stat-value ${needMark ? 'text-amber-400' : ''}`}>{needMark}</div><div className="stat-label">mark needed</div></div>
        <div className="stat"><div className={`stat-value ${undecided ? 'text-red-400' : ''}`}>{undecided}</div><div className="stat-label">serious not decided</div></div>
      </div>
      {error && <p className="mt-4 text-sm text-red-400">{error}</p>}

      {/* ---- send the grades ---- */}
      <section className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4" style={{ background: 'var(--surface)' }}>
        <div className="text-sm">
          <p className="font-semibold">
            {sendBlock ? 'Grades not ready to send'
              : shownCount === done.length || emailedCount === done.length ? '✓ Grades sent' : 'Grades are ready to send'}
          </p>
          <p className="text-slate-400">
            {sendBlock ?? 'Every student is marked'}
            {done.length > 0 && <> · on the dashboard <b className="text-slate-200">{shownCount}/{done.length}</b> · emailed <b className="text-slate-200">{emailedCount}/{done.length}</b></>}
          </p>
          {sendMsg && <p className={`mt-1 ${sendMsg.ok ? 'text-green-300' : 'text-red-400'}`}>{sendMsg.ok ? '✓ ' : ''}{sendMsg.text}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {writing > 0 && examStatus !== 'closed' && (
            <button onClick={closeExam} disabled={closing} className="btn btn-danger" title="Hands in every paper still open, marked late">
              {closing ? 'Closing…' : `🔒 Close exam (${writing} writing)`}
            </button>
          )}
          <button onClick={() => send('dashboard')} disabled={!!sendBlock || !!sending} className="auth-button mt-0 w-auto px-5 py-2"
            title="Each student sees their own grade on their WASABI dashboard">
            {sending === 'dashboard' ? 'Submitting…' : '🎓 Submit grades'}
          </button>
          <button onClick={() => send('email')} disabled={!!sendBlock || !!sending} className="btn" title="Each student gets their own grade by email">
            {sending === 'email' ? 'Sending…' : '✉ Send by email'}
          </button>
        </div>
      </section>

      <div className="mb-3 mt-6 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Students</h2>
        <div className="seg" role="group" aria-label="Sort">
          {(['risk', 'name', 'score'] as const).map((k) => (
            <button key={k} onClick={() => setSort(k)} aria-pressed={sort === k}>
              {k === 'risk' ? 'To do first' : k === 'name' ? 'Name' : 'Grade'}
            </button>
          ))}
        </div>
      </div>

      {loading ? <p className="opacity-70">Loading…</p> : (
        <div className="dt-scroll">
          <table className="dt">
            <thead>
              <tr>
                <th className="p-2">Student</th><th className="p-2">Status</th><th className="p-2">Grading</th>
                <th className="p-2">Grade</th><th className="p-2">Serious</th>
                <th className="p-2">Sent</th><th className="p-2" />
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => {
                const submitted = r.status === 'submitted';
                const pending = needsDecision(r.serious, r.review);
                const minus = (r.adjust ?? 0) < 0;
                return (
                  <Fragment key={r.studentId}>
                    <tr onClick={() => router.push(`/teacher/attempts/${r.attemptId}`)} className="cursor-pointer hover:bg-white/[0.03]">
                      <td className="p-2">
                        <b className="text-slate-100">{r.name}</b>{r.leftCourse && <span className="badge ml-2">left the course</span>}
                        <br /><span className="text-xs opacity-60">{r.email}{r.set ? ` · set ${r.set}` : ''}</span>
                      </td>
                      <td className="p-2">{(() => { const b = statusBadge(r, ended); return <span className={`badge ${b.cls}`}>{b.text}</span>; })()}</td>
                      <td className="p-2">
                        {!submitted ? <span className="text-slate-500">—</span>
                          : r.toMark > 0 ? <span className="badge badge-warn" title="A written answer waits for your mark: open the student">✎ Mark needed ({r.toMark})</span>
                          : <span className="badge badge-ok">✓ Marked</span>}
                      </td>
                      <td className="p-2">
                        {r.score == null ? <span className="text-slate-500">—</span> : (
                          <span className="font-semibold tabular-nums">{r.score}{r.maxScore != null && <span className="font-normal text-slate-500"> / {r.maxScore}</span>}</span>
                        )}
                        {r.adjust ? <span className="block text-xs text-slate-500">marks {r.marks} {r.adjust > 0 ? '+' : '−'} {Math.abs(r.adjust)}</span> : null}
                      </td>
                      <td className="p-2" onClick={(e) => { if (submitted && hasSerious(r)) { e.stopPropagation(); setOpen(open === r.studentId ? null : r.studentId); } }}>
                        {(r.attempts?.technical ?? 0) > 0 && (
                          <span className="badge badge-info mb-1" title="Lost connection: a technical issue, not a violation">📶 technical issue</span>
                        )}
                        {!hasSerious(r) ? (r.attemptId ? <span className="block text-xs text-slate-500">none</span> : null) : (
                          <span className={`flex flex-wrap items-center gap-1 ${submitted ? 'cursor-pointer' : ''}`} title={submitted ? 'Tap to decide: no penalty or take away points' : undefined}>
                            {/* red until decided, then grey */}
                            <span className={`badge ${pending ? 'badge-bad' : 'opacity-60'}`}>{r.serious} serious</span>
                            {submitted && (pending
                              ? <span className="text-xs text-blue-300 underline">decide</span>
                              : minus ? <span className="badge badge-info" title="Violation points taken away">−{Math.abs(r.adjust ?? 0)} given</span>
                              : <span className="badge badge-ok" title="You decided: no penalty">✓ no penalty</span>)}
                          </span>
                        )}
                      </td>
                      <td className="p-2 text-xs">
                        {!submitted ? <span className="text-slate-500">—</span> : (
                          <span className="flex flex-wrap gap-1">
                            {r.shown && <span className="badge badge-ok" title="On the student's dashboard">🎓 dashboard</span>}
                            {r.emailed && <span className="badge badge-ok" title="Emailed">✉ email</span>}
                            {!r.shown && !r.emailed && <span className="text-slate-500">not yet</span>}
                          </span>
                        )}
                      </td>
                      <td className="p-2 text-right">
                        <Link href={`/teacher/attempts/${r.attemptId}`} onClick={(e) => e.stopPropagation()} className="btn">
                          {submitted && r.toMark > 0 ? 'Mark →' : 'Open →'}
                        </Link>
                      </td>
                    </tr>
                    {open === r.studentId && (
                      <tr>
                        <td colSpan={COLS} className="p-2">
                          <DecidePanel r={r} onSaved={load} onClose={() => setOpen(null)} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {notSat.length > 0 && (
                <tr className="border-t-2">
                  <td colSpan={COLS} className="p-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {ended ? `Absent (${notSat.length}): registered for this exam but did not sit it` : `Not started yet (${notSat.length})`}
                  </td>
                </tr>
              )}
              {notSat.map((r) => (
                <tr key={r.studentId} className="opacity-60">
                  <td className="p-2">
                    <b className="text-slate-300">{r.name}</b>{r.leftCourse && <span className="badge ml-2">left the course</span>}
                    <br /><span className="text-xs opacity-60">{r.email}</span>
                  </td>
                  <td className="p-2"><span className={`badge ${ended ? 'badge-bad' : STATUS_CLS[r.status] ?? ''}`}>{statusText(r)}</span></td>
                  <td className="p-2" colSpan={COLS - 2} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
