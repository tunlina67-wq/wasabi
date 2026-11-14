'use client';
// app/teacher/exams/[id]/results/page.tsx

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';

type Row = {
  studentId: string; name: string; email: string; attemptId: string | null; status: string; set: string | null;
  startedAt: string | null; submittedAt: string | null; score: number | null; maxScore: number | null;
  toMark: number; warnings: number; serious: number; review: string | null; reviewNote: string | null;
};

const REVIEW_LABEL: Record<string, { text: string; cls: string }> = {
  pending: { text: 'Not reviewed', cls: 'opacity-60' },
  clear: { text: 'Clear', cls: 'border-green-500 text-green-500' },
  flagged: { text: 'Suspicious', cls: 'border-amber-500 text-amber-500' },
  cheating: { text: 'Cheating', cls: 'border-red-500 text-red-500' },
};

export default function Results() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<'risk' | 'name' | 'score'>('risk');

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/teacher/exams/${id}/results`);
        if (res.status === 401 || res.status === 403) { router.push('/login'); return; }
        const d = await res.json();
        if (!res.ok) { setError(d.error ?? 'Could not load results'); return; }
        setTitle(d.exam.title);
        setRows(d.students);
      } catch {
        setError('Could not reach the server');
      } finally {
        setLoading(false);
      }
    })();
  }, [id, router]);

  const sorted = [...rows].sort((a, b) =>
    sort === 'name' ? a.name.localeCompare(b.name)
      : sort === 'score' ? (b.score ?? -1) - (a.score ?? -1)
      : (b.serious - a.serious) || (b.warnings - a.warnings) || a.name.localeCompare(b.name));

  const done = rows.filter((r) => r.status === 'submitted');
  const avg = done.length ? done.reduce((s, r) => s + (r.score ?? 0), 0) / done.length : 0;
  const toReview = rows.filter((r) => r.attemptId && (r.serious > 0 || r.warnings > 0) && (!r.review || r.review === 'pending')).length;
  const toMark = rows.reduce((s, r) => s + r.toMark, 0);

  return (
    <main className="mx-auto max-w-5xl p-6">
      <Link href={`/teacher/exams/${id}`} className="text-sm underline opacity-70">← Back to the exam</Link>
      <h1 className="mb-1 mt-2 text-2xl font-bold">{title || 'Results'}</h1>
      <p className="mb-6 text-sm opacity-70">
        {done.length} submitted · average {avg.toFixed(1)} · {toMark} paragraph answer(s) to mark · {toReview} student(s) with warnings to review
      </p>
      {error && <p className="mb-4 text-sm text-red-500">{error}</p>}

      <div className="mb-3 flex gap-2 text-sm">
        Sort:
        {(['risk', 'name', 'score'] as const).map((s) => (
          <button key={s} onClick={() => setSort(s)} className={`rounded border px-2 ${sort === s ? 'font-semibold' : 'opacity-60'}`}>
            {s === 'risk' ? 'Most serious first' : s === 'name' ? 'Name' : 'Score'}
          </button>
        ))}
      </div>

      {loading ? <p className="opacity-70">Loading…</p> : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="text-left text-xs opacity-70">
              <tr className="border-b">
                <th className="p-2">Student</th><th className="p-2">Status</th><th className="p-2">Set</th>
                <th className="p-2">Score</th><th className="p-2">Warnings</th><th className="p-2">Decision</th><th className="p-2" />
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => (
                <tr key={r.studentId} className="border-b last:border-0">
                  <td className="p-2"><b>{r.name}</b><br /><span className="text-xs opacity-60">{r.email}</span></td>
                  <td className="p-2">{r.status.replace('_', ' ')}</td>
                  <td className="p-2">{r.set ?? '—'}</td>
                  <td className="p-2">
                    {r.score == null ? '—' : `${r.score}${r.maxScore != null ? ` / ${r.maxScore}` : ''}`}
                    {r.toMark > 0 && <span className="ml-1 text-xs text-amber-500">({r.toMark} to mark)</span>}
                  </td>
                  <td className="p-2">
                    {r.serious > 0 && <span className="mr-1 rounded border border-red-500 px-1 text-xs text-red-500">{r.serious} serious</span>}
                    {r.warnings > 0 && <span className="rounded border border-amber-500 px-1 text-xs text-amber-500">{r.warnings}</span>}
                    {r.serious === 0 && r.warnings === 0 && r.attemptId && <span className="text-xs opacity-50">none</span>}
                  </td>
                  <td className="p-2">
                    {r.review && <span className={`rounded-full border px-2 py-0.5 text-xs ${REVIEW_LABEL[r.review]?.cls ?? ''}`}>{REVIEW_LABEL[r.review]?.text ?? r.review}</span>}
                  </td>
                  <td className="p-2 text-right">
                    {r.attemptId && <Link href={`/teacher/attempts/${r.attemptId}`} className="underline">Open report</Link>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}