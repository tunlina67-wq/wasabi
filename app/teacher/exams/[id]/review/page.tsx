'use client';
// app/teacher/exams/[id]/review/page.tsx   — NEW FILE
// Post-exam review. Read only. One block per student attempt; violations in time order.
// The system records evidence; the teacher decides (on each student's own report page).
import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import SecureImg from '@/components/SecureImg';
import { ATTEMPT_COUNTERS, localTime, type AttemptCounts, type CounterKey, type Violation } from '@/utils/violationReport';

type Row = Omit<Violation, 'activeFunctions'>;
type Group = {
  attemptId: string; studentName: string; email: string; set: string | null; status: string;
  rejoinCount: number; banReason: string | null;
  totals: { serious: number; warning: number; note: number; review: number; violations: number; confirmed: number; possible: number };
  attempts?: AttemptCounts;
  violations: Row[];
};
type Data = {
  exam: { id: string; title: string; isPractice: boolean; modeLabel: string };
  banner: string | null; maxRejoins: number | null; attempts: Group[]; cleanAttempts: number;
};

const LEVEL = { note: 'opacity-80', warning: 'text-amber-500', serious: 'font-semibold text-red-500', review: 'text-sky-500' } as const;
const DECIDED: Record<string, string> = { approved: 'Rejoin allowed', denied: 'Rejoin denied', pending: 'Waiting for teacher', waiting_reason: 'No reason given' };

export default function PostExamReview() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [big, setBig] = useState<number | null>(null);
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/teacher/exams/${id}/review`);
        if (res.status === 401 || res.status === 403) { router.push('/login'); return; }
        const d = await res.json();
        if (!res.ok) { setError(d.error ?? 'Could not load the review'); return; }
        setData(d);
      } catch { setError('Could not reach the server'); }
    })();
  }, [id, router]);

  const thumb = (snapshotId: number | null, label: string) => snapshotId ? (
    <button onClick={() => setBig(snapshotId)} className="block text-left" title={label}>
      <SecureImg src={`/api/teacher/snapshots/${snapshotId}`} alt={label} loading="lazy" className="h-14 w-20 rounded border object-cover" />
    </button>
  ) : <span className="text-xs opacity-50">none</span>;

  if (!data) {
    return <main className="page"><p className={error ? 'text-red-500' : 'opacity-70'}>{error || 'Loading…'}</p></main>;
  }

  return (
    <main className="page">
      <Link href={`/teacher/exams/${id}/results`} className="text-sm underline opacity-70">← Results</Link>
      <h1 className="mb-1 mt-2 text-2xl font-bold">{data.exam.title}: post-exam review</h1>
      <p className="mb-4 text-sm opacity-70">
        Read only. Serious violations only, with each student&apos;s screenshot, switch and fullscreen attempts. Times are your local time ({tz}).
      </p>
      {data.banner && <p className="mb-4 rounded bg-amber-500 px-3 py-1 text-sm font-bold text-black">{data.banner}</p>}
      <p className="mb-6 text-sm">
        {data.attempts.length} student(s) with serious violations · {data.cleanAttempts} with none
      </p>

      {data.attempts.map((g) => (
        <section key={g.attemptId} className="mb-6 rounded-lg border p-4">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold">{g.studentName} <span className="text-sm font-normal opacity-60">{g.email}</span></h2>
              <p className="text-xs opacity-70">Set {g.set ?? '—'} · {g.status.replace('_', ' ')} · Rejoin requests: <b>{g.rejoinCount}</b>{data.maxRejoins !== null && <> of {data.maxRejoins}</>}</p>
              {g.banReason && <p className="text-sm text-red-500">Banned: {g.banReason}</p>}
            </div>
            <div className="text-right text-sm">
              <span className="text-red-500">{g.totals.serious} serious</span>
              {g.attempts && (Object.keys(ATTEMPT_COUNTERS) as CounterKey[]).map((k) => (
                <span key={k} title={ATTEMPT_COUNTERS[k].label}> · {ATTEMPT_COUNTERS[k].short} {g.attempts![k]}</span>
              ))}
              <br /><Link href={`/teacher/attempts/${g.attemptId}`} className="text-xs underline">Open full report</Link>
            </div>
          </div>

          {g.violations.length === 0 ? <p className="text-sm opacity-60">No serious violations.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs opacity-70">
                  <tr className="border-b">
                    <th className="p-1">Time</th><th className="p-1">Event</th><th className="p-1">Level</th>
                    <th className="p-1">Reason for leaving</th><th className="p-1">Rejoin</th>
                    <th className="p-1">Snapshot</th><th className="p-1">Camera shot</th><th className="p-1">Evidence</th>
                  </tr>
                </thead>
                <tbody>
                  {g.violations.map((v) => (
                    <tr key={String(v.id)} className="border-b align-top last:border-0">
                      <td className="p-1 text-xs">{localTime(v.timeUtc, tz)}</td>
                      <td className="p-1">{v.label}{v.signal && <span className="block text-xs opacity-60">{v.signal}</span>}</td>
                      <td className={`p-1 text-xs uppercase ${LEVEL[v.level]}`}>{v.level === 'review' ? 'for review' : v.level}</td>
                      <td className="max-w-xs whitespace-pre-wrap p-1 text-xs">{v.leaveReason ?? <span className="opacity-50">—</span>}</td>
                      <td className="p-1 text-xs">
                        {v.rejoin ? <>{DECIDED[v.rejoin.status] ?? v.rejoin.status}
                          {v.rejoin.decidedUtc && <span className="block opacity-60">{v.rejoin.decidedBy ? 'by teacher' : 'automatic (demo)'} · {localTime(v.rejoin.decidedUtc, tz)}</span>}</> : <span className="opacity-50">—</span>}
                      </td>
                      <td className="p-1">{thumb(v.snapshotId, `${v.snapshotKind ?? ''} snapshot`)}</td>
                      <td className="p-1">{thumb(v.cameraSnapshotId, 'nearest camera shot')}</td>
                      <td className="p-1">
                        <span className={`rounded-full border px-2 py-0.5 text-xs ${v.evidence === 'confirmed' ? 'border-red-500 text-red-500' : v.evidence === 'review' ? 'border-sky-500 text-sky-500' : 'border-amber-500 text-amber-500'}`}>{v.evidence === 'review' ? 'teacher decides' : v.evidence}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
      {data.attempts.length === 0 && <p className="opacity-60">Nothing to review.</p>}

      {big && (
        <div onClick={() => setBig(null)} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6">
          {data.exam.isPractice && <span className="absolute left-4 top-4 rounded bg-amber-500 px-2 py-1 text-sm font-bold text-black">DEMO</span>}
          <SecureImg src={`/api/teacher/snapshots/${big}`} alt="Snapshot" className="max-h-full max-w-full rounded" />
        </div>
      )}
    </main>
  );
}
