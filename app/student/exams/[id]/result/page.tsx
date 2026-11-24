'use client';
// app/student/exams/[id]/result/page.tsx   — REPLACES the old file   (practice / DEMO exam: the tester's own full report)
// Shows everything the system recorded: score, what was detected, every violation with its evidence, the reason given
// for leaving, every photo and screenshot, the timeline and the answers. None of it is kept: it is all deleted
// when the tester starts the practice exam again.
import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import SecureImg from '@/components/SecureImg';
import { PRACTICE_CHECKS } from '@/utils/practice';
import { REVIEW_TYPES, labelOf, localTime, reportToCsv, type Report } from '@/utils/violationReport';
import ExamResultView, { type ExamResult } from '@/components/ExamResultView';

type Result = {
  title: string; startedAt: string | null; submittedAt: string | null;
  status: string; banReason: string | null; rejoinCount: number; maxRejoins: number | null;
  questions: { text: string; type: string; points: number; score: number | null; answered: boolean }[];
  events: { id: number; type: string; level: 'note' | 'warning' | 'serious'; details: any; at: string }[];
  snapshots: { id: number; kind: string; reason: string; at: string }[];
  report: Report;
};
type Shade = 'note' | 'warning' | 'serious' | 'review';
const LEVEL: Record<Shade, string> = {
  note: 'opacity-70', warning: 'text-amber-500', serious: 'font-semibold text-red-500', review: 'text-sky-500',
};
const DECIDED: Record<string, string> = {
  approved: 'Rejoin allowed (automatic in the practice exam)', denied: 'Rejoin denied',
  pending: 'Waiting for teacher', waiting_reason: 'No reason given',
};
const PHOTO_REASON: Record<string, string> = {
  random: 'Random check', multiple_faces: 'Several faces', phone_seen: 'Phone seen', camera_covered: 'Camera covered',
  left_page: 'Left the exam page', fullscreen_exit: 'Left fullscreen', suspicious_activity: 'Head down, no keyboard or mouse',
  print_screen: 'PrintScreen pressed', system_key: 'System key pressed', copy_attempt: 'Tried to copy / cut / paste',
  right_click: 'Right click blocked', talking: 'Talking heard',
};
const hms = (d: string) => new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export default function PracticeResult() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [r, setR] = useState<Result | null>(null);
  const [exam, setExam] = useState<ExamResult | null>(null); // a real exam (not the practice)
  const [error, setError] = useState('');
  const [big, setBig] = useState<number | null>(null);
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);

  useEffect(() => {
    fetch(`/api/student/exams/${id}/result`).then(async (res) => {
      if (res.status === 401) { router.push('/login'); return; }
      const d = await res.json();
      if (!res.ok) setError(d.error ?? 'Could not load the result');
      else if (d.kind === 'exam') setExam(d);
      else setR(d);
    }).catch(() => setError('Could not reach the server'));
  }, [id, router]);

  async function restart() {
    if (!confirm('Start the practice exam again? This result, and every photo and screenshot, will be deleted.')) return;
    await fetch(`/api/student/exams/${id}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'practice_restart' }),
    });
    router.push(`/student/exams/${id}`);
  }

  function download() {
    if (!r) return;
    const csv = '﻿' + reportToCsv(r.report, tz); // the mark at the start makes Excel read accents correctly
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'DEMO-violations.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  if (exam) return <ExamResultView r={exam} />;
  if (!r) return (
    <main className="page">
      <p className={error ? 'text-amber-300' : 'opacity-70'}>{error || 'Loading…'}</p>
      {error && <Link href="/student/dashboard" className="btn mt-4 inline-flex">Back to my exams</Link>}
    </main>
  );

  const types = new Set(r.events.map((e) => e.type));
  const score = r.questions.reduce((s, q) => s + (q.score ?? 0), 0);
  const max = r.questions.reduce((s, q) => s + q.points, 0);
  const totals = r.report.runSummary.totals;
  const shade = (type: string, level: 'note' | 'warning' | 'serious'): Shade => (REVIEW_TYPES.has(type) ? 'review' : level);
  const idPhotos = r.snapshots.filter((s) => s.reason.startsWith('id_'));
  const examPhotos = r.snapshots.filter((s) => !s.reason.startsWith('id_'));
  const thumb = (snapshotId: number | null, label: string) => snapshotId == null
    ? <span className="text-xs opacity-50">—</span>
    : (
      <button onClick={() => setBig(snapshotId)} title={label} className="block">
        <SecureImg src={`/api/student/snapshots/${snapshotId}`} alt={label} loading="lazy" className="h-14 w-auto rounded border" />
      </button>
    );

  return (
    <main className="page">
      <Link href="/student/dashboard" className="text-sm underline opacity-70">← My exams</Link>
      <h1 className="mt-2 text-2xl font-bold">Practice result</h1>
      <p className="mb-3 rounded bg-amber-500 px-3 py-1 text-sm font-bold text-black">
        DEMO – practice exam, not graded. Everything on this page is deleted when you start the practice again.
      </p>
      <p className="mb-6 text-sm opacity-70">This is what your teacher would see after a real exam. Nothing here counts.</p>

      {r.status === 'banned' && (
        <p className="mb-6 rounded border border-red-500 p-3 text-sm text-red-500">
          This attempt was ended: {r.banReason ?? 'removed from the exam'}.
        </p>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="stat"><div className="stat-value">{score}<span className="text-base font-medium text-slate-500"> / {max}</span></div><div className="stat-label">score</div></div>
        <div className="stat"><div className="stat-value text-amber-400">{totals.warning}</div><div className="stat-label">warnings</div></div>
        <div className="stat"><div className="stat-value text-red-400">{totals.serious}</div><div className="stat-label">serious</div></div>
        <div className="stat"><div className="stat-value text-sky-400">{totals.review}</div><div className="stat-label">for teacher review</div></div>
      </div>
      <p className="mb-6 text-sm">Rejoin requests: <b>{r.rejoinCount}</b>{r.maxRejoins !== null && <> of {r.maxRejoins}</>}</p>

      <section className="mb-6 rounded-lg border p-4">
        <h2 className="mb-2 font-semibold">Did the system detect what you tried?</h2>
        <ul className="grid gap-1 text-sm sm:grid-cols-2">
          {PRACTICE_CHECKS.map((c) => {
            const ok = c.events.some((e) => types.has(e));
            return <li key={c.text} className={ok ? 'text-green-500' : 'opacity-60'}>{ok ? '✔' : '○'} {c.text}</li>;
          })}
        </ul>
      </section>

      {/* every violation with its evidence */}
      <section className="mb-6 rounded-lg border p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Violations and evidence</h2>
          <button onClick={download} disabled={r.report.violations.length === 0} className="btn">
            Download CSV
          </button>
        </div>
        <p className="mb-2 text-xs opacity-70">
          Times are shown in your time zone ({tz}). Blue rows are things the system cannot judge: the teacher looks at the picture and decides.
        </p>
        {r.report.violations.length === 0 ? <p className="text-sm opacity-60">Nothing was recorded.</p> : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th className="p-1">Time</th><th className="p-1">Event</th><th className="p-1">Level</th>
                  <th className="p-1">Reason for leaving</th><th className="p-1">Snapshot</th><th className="p-1">Camera shot</th><th className="p-1">Evidence</th>
                </tr>
              </thead>
              <tbody>
                {r.report.violations.map((v) => (
                  <tr key={String(v.id)} className="border-b align-top last:border-0">
                    <td className="p-1 text-xs">{localTime(v.timeUtc, tz)}</td>
                    <td className="p-1">{v.label}{v.signal && <span className="block text-xs opacity-60">{v.signal}</span>}</td>
                    <td className={`p-1 text-xs uppercase ${LEVEL[v.level]}`}>{v.level === 'review' ? 'for review' : v.level}</td>
                    <td className="max-w-xs whitespace-pre-wrap p-1 text-xs">
                      {v.leaveReason ?? <span className="opacity-50">—</span>}
                      {v.rejoin && <span className="block opacity-60">{DECIDED[v.rejoin.status] ?? v.rejoin.status}</span>}
                    </td>
                    <td className="p-1">{thumb(v.snapshotId, `${v.snapshotKind ?? ''} snapshot`)}</td>
                    <td className="p-1">{thumb(v.cameraSnapshotId, 'nearest camera shot')}</td>
                    <td className="p-1">
                      <span className={`badge ${v.evidence === 'confirmed' ? 'badge-bad' : v.evidence === 'review' ? 'badge-info' : 'badge-warn'}`}>
                        {v.evidence === 'review' ? 'teacher decides' : v.evidence}
                      </span>
                      <p className="mt-0.5 max-w-xs text-xs opacity-60">{v.evidenceWhy}</p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* every picture that was taken */}
      <section className="mb-6 rounded-lg border p-4">
        <h2 className="mb-2 font-semibold">Photos and screenshots ({r.snapshots.length})</h2>
        {r.snapshots.length === 0 ? <p className="text-sm opacity-60">No picture was taken.</p> : (
          <>
            {idPhotos.length > 0 && (
              <>
                <h3 className="mb-1 text-sm font-semibold">Identity photos</h3>
                <div className="mb-4 flex flex-wrap gap-3">
                  {idPhotos.map((p) => (
                    <figure key={p.id} className="w-40 text-xs">
                      <button onClick={() => setBig(p.id)} className="block w-full">
                        <SecureImg src={`/api/student/snapshots/${p.id}`} alt="Identity photo" loading="lazy" className="rounded border" />
                      </button>
                      <figcaption className="opacity-70">{p.reason === 'id_join' ? 'When joining' : 'When entering'} · {hms(p.at)}</figcaption>
                    </figure>
                  ))}
                </div>
              </>
            )}
            {examPhotos.length > 0 && (
              <>
                <h3 className="mb-1 text-sm font-semibold">During the exam</h3>
                <div className="flex flex-wrap gap-3">
                  {examPhotos.map((p) => (
                    <figure key={p.id} className="w-44 text-xs">
                      <button onClick={() => setBig(p.id)} className="block w-full">
                        <SecureImg src={`/api/student/snapshots/${p.id}`} alt={`${p.kind} snapshot`} loading="lazy" className="rounded border" />
                      </button>
                      <figcaption className="opacity-70">
                        {p.kind === 'screen' ? 'Screen' : 'Camera'} · {PHOTO_REASON[p.reason] ?? p.reason} · {hms(p.at)}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-lg border p-4">
          <h2 className="mb-2 font-semibold">Your timeline</h2>
          <ol className="max-h-[60vh] space-y-1 overflow-y-auto text-sm">
            {r.events.map((e) => {
              const sh = shade(e.type, e.level);
              return (
                <li key={e.id} className={`flex gap-2 ${LEVEL[sh]}`}>
                  <span className="w-20 shrink-0 font-mono text-xs opacity-60">{hms(e.at)}</span>
                  <span>{sh !== 'note' && <b className="mr-1 uppercase">{sh === 'review' ? 'for review' : sh}</b>}{labelOf(e.type)}
                    {e.details?.seconds != null && <span className="opacity-70"> · {e.details.seconds} s</span>}</span>
                </li>
              );
            })}
          </ol>
        </section>
        <section className="rounded-lg border p-4">
          <h2 className="mb-2 font-semibold">Answers</h2>
          <ol className="space-y-2 text-sm">
            {r.questions.map((q, i) => (
              <li key={i}>
                <p>Q{i + 1}. {q.text}</p>
                <p className="text-xs opacity-70">
                  {!q.answered ? 'Not answered' : q.score == null ? 'Marked by the teacher' : `${q.score} / ${q.points}`}
                </p>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <button onClick={restart} className="auth-button mt-6 px-6 py-2">Try the practice exam again</button>
      <p className="mt-1 text-xs opacity-60">This deletes this result, every photo and screenshot, and everything recorded with it.</p>

      {big !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={() => setBig(null)}>
          <div className="relative max-h-full max-w-full">
            <SecureImg src={`/api/student/snapshots/${big}`} alt="Snapshot" className="max-h-[90vh] max-w-full rounded" />
            <span className="absolute left-2 top-2 rounded bg-amber-500 px-2 py-0.5 text-xs font-bold text-black">DEMO</span>
          </div>
        </div>
      )}
    </main>
  );
}
