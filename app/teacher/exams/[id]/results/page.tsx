'use client';
// app/teacher/exams/[id]/results/page.tsx

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { downloadCsv, toCsv } from '@/utils/csvExport';
import { downloadSecure } from '@/components/SecureImg';

type Row = {
  studentId: string; name: string; email: string; attemptId: string | null; status: string; set: string | null;
  startedAt: string | null; submittedAt: string | null; score: number | null; maxScore: number | null;
  toMark: number; warnings: number; serious: number; review: string | null; reviewNote: string | null;
  leftCourse?: boolean; adjust?: number;
};

const REVIEW_LABEL: Record<string, { text: string; cls: string }> = {
  pending: { text: 'Not reviewed', cls: '' },
  clear: { text: 'Clear', cls: 'badge-ok' },
  flagged: { text: 'Suspicious', cls: 'badge-warn' },
  cheating: { text: 'Cheating', cls: 'badge-bad' },
};
const STATUS_CLS: Record<string, string> = {
  submitted: 'badge-ok', in_progress: 'badge-accent', ready: 'badge-info', late_waiting: 'badge-warn', banned: 'badge-bad', not_joined: '',
};

export default function Results() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<'risk' | 'name' | 'score'>('risk');
  const [mailMsg, setMailMsg] = useState<string | null>(null);
  const [zipping, setZipping] = useState(false);
  const [ended, setEnded] = useState(false); // the exam time is over: students who never started are absent
  // sat the exam (started), or not (absent once the time is over)
  const sat = (r: Row) => Boolean(r.attemptId && r.startedAt);
  const statusText = (r: Row) => (sat(r) || !ended ? r.status.replace('_', ' ') : r.status === 'banned' ? 'removed' : 'absent');

  function downloadGrades() {
    const lines: (string | number | null)[][] = [['Name', 'Email', 'Status', 'Set', 'Score', 'Max', 'To mark', 'Warnings', 'Serious', 'Review', 'Review note', 'Submitted']];
    for (const r of rows) {
      lines.push([r.leftCourse ? `${r.name} (left the course)` : r.name, r.email, statusText(r), r.set, r.score, r.maxScore, r.toMark, r.warnings, r.serious, r.review ?? '', r.reviewNote ?? '',
        r.submittedAt ? new Date(r.submittedAt).toLocaleString() : '']);
    }
    downloadCsv(`results-${title || id}.csv`, toCsv(lines));
  }

  async function emailGrades() {
    if (!confirm('Email every student who handed in their own score? Students with answers still to mark are skipped; nobody is emailed twice.')) return;
    setMailMsg('Sending…');
    const r = await fetch(`/api/teacher/exams/${id}/email-grades`, { method: 'POST' });
    const d = await r.json().catch(() => ({}));
    setMailMsg(r.ok ? `Sent ${d.sent} · ${d.waiting} waiting for marking · ${d.already} already sent before` : d.error ?? 'Could not send');
  }

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/teacher/exams/${id}/results`);
        if (res.status === 401 || res.status === 403) { router.push('/login'); return; }
        const d = await res.json();
        if (!res.ok) { setError(d.error ?? 'Could not load results'); return; }
        setTitle(d.exam.title);
        setEnded(Boolean(d.ended));
        setRows(d.students);
      } catch {
        setError('Could not reach the server');
      } finally {
        setLoading(false);
      }
    })();
  }, [id, router]);

  const sorted = [...rows].filter(sat).sort((a, b) =>
    sort === 'name' ? a.name.localeCompare(b.name)
      : sort === 'score' ? (b.score ?? -1) - (a.score ?? -1)
      : (b.serious - a.serious) || (b.warnings - a.warnings) || a.name.localeCompare(b.name));

  const notSat = rows.filter((r) => !sat(r)).sort((a, b) => a.name.localeCompare(b.name)); // at the bottom
  const done = rows.filter((r) => r.status === 'submitted');
  const avg = done.length ? done.reduce((s, r) => s + (r.score ?? 0), 0) / done.length : 0;
  const toReview = rows.filter((r) => r.attemptId && (r.serious > 0 || r.warnings > 0) && (!r.review || r.review === 'pending')).length;
  const toMark = rows.reduce((s, r) => s + r.toMark, 0);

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
          <button onClick={downloadGrades} disabled={!rows.length} className="btn">⬇ Grades (CSV)</button>
          <button disabled={zipping || !rows.length} className="btn" title="Every student's result, answers, violations and photos, in one zip file"
            onClick={async () => {
              if (!confirm('Photos in this download are removed from WASABI 1 day after it finishes, to save space. Keep the zip file safe.\n\nDownload now?')) return;
              setZipping(true);
              await downloadSecure(`/api/teacher/exams/${id}/export?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`, 'results.zip');
              setZipping(false);
            }}>{zipping ? 'Preparing the zip…' : '⬇ Whole exam (zip)'}</button>
          <button onClick={emailGrades} disabled={!done.length} className="btn">✉ Email students their grade</button>
        </div>
      </div>
      {mailMsg && <p className="mt-2 text-sm text-slate-300">{mailMsg}</p>}
      <p className="mt-2 text-xs text-slate-500">📦 Photos are removed from WASABI 1 day after you download them (only the downloaded ones), to save space. Marks, answers and the violation records stay.</p>

      <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="stat"><div className="stat-value">{done.length}<span className="text-base font-medium text-slate-500"> / {rows.length}</span></div><div className="stat-label">handed in{ended && notSat.length ? ` · ${notSat.length} absent` : ''}</div></div>
        <div className="stat"><div className="stat-value">{avg.toFixed(1)}</div><div className="stat-label">average score</div></div>
        <div className="stat"><div className={`stat-value ${toMark ? 'text-amber-400' : ''}`}>{toMark}</div><div className="stat-label">answers to mark</div></div>
        <div className="stat"><div className={`stat-value ${toReview ? 'text-red-400' : ''}`}>{toReview}</div><div className="stat-label">to review (warnings)</div></div>
      </div>
      {error && <p className="mt-4 text-sm text-red-400">{error}</p>}

      <div className="mb-3 mt-6 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Students</h2>
        <div className="seg" role="group" aria-label="Sort">
          {(['risk', 'name', 'score'] as const).map((k) => (
            <button key={k} onClick={() => setSort(k)} aria-pressed={sort === k}>
              {k === 'risk' ? 'Most serious first' : k === 'name' ? 'Name' : 'Score'}
            </button>
          ))}
        </div>
      </div>

      {loading ? <p className="opacity-70">Loading…</p> : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="p-2">Student</th><th className="p-2">Status</th><th className="p-2">Set</th>
                <th className="p-2">Score</th><th className="p-2">Warnings</th><th className="p-2">Decision</th><th className="p-2" />
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => (
                <tr key={r.studentId} onClick={() => router.push(`/teacher/attempts/${r.attemptId}`)}
                  className={`cursor-pointer hover:bg-white/[0.03] ${r.serious > 0 ? 'bg-red-500/[0.04]' : ''}`}>
                  <td className="p-2">
                    <b className="text-slate-100">{r.name}</b>{r.leftCourse && <span className="badge ml-2">left the course</span>}
                    <br /><span className="text-xs opacity-60">{r.email}</span>
                  </td>
                  <td className="p-2"><span className={`badge ${STATUS_CLS[r.status] ?? ''}`}>{r.status.replace('_', ' ')}</span></td>
                  <td className="p-2">{r.set ?? '—'}</td>
                  <td className="p-2">
                    {r.score == null ? <span className="text-slate-500">—</span> : (
                      <span className="font-semibold tabular-nums">{r.score}{r.maxScore != null && <span className="font-normal text-slate-500"> / {r.maxScore}</span>}</span>
                    )}
                    {r.adjust ? <span className={`badge ml-2 ${r.adjust > 0 ? 'badge-ok' : 'badge-bad'}`} title="Your plus / minus points (included)">{r.adjust > 0 ? '+' : ''}{r.adjust}</span> : null}
                    {r.toMark > 0 && <span className="badge badge-warn ml-2">{r.toMark} to mark</span>}
                  </td>
                  <td className="p-2">
                    <span className="flex flex-wrap gap-1">
                      {r.serious > 0 && <span className="badge badge-bad">{r.serious} serious</span>}
                      {r.warnings > 0 && <span className="badge badge-warn">{r.warnings} warning{r.warnings === 1 ? '' : 's'}</span>}
                      {r.serious === 0 && r.warnings === 0 && r.attemptId && <span className="text-xs text-slate-500">none</span>}
                    </span>
                  </td>
                  <td className="p-2">
                    {r.review && <span className={`badge ${REVIEW_LABEL[r.review]?.cls ?? ''}`}>{REVIEW_LABEL[r.review]?.text ?? r.review}</span>}
                  </td>
                  <td className="p-2 text-right">
                    <Link href={`/teacher/attempts/${r.attemptId}`} onClick={(e) => e.stopPropagation()} className="btn">Mark & review →</Link>
                  </td>
                </tr>
              ))}
              {notSat.length > 0 && (
                <tr className="border-t-2">
                  <td colSpan={7} className="p-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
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
                  <td className="p-2">—</td><td className="p-2 text-slate-500">—</td><td className="p-2" /><td className="p-2" /><td className="p-2" />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}