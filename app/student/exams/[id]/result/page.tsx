'use client';
// app/student/exams/[id]/result/page.tsx   (practice exam: the tester's own report)

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { EVENT_LABEL } from '@/utils/eventLabels';
import { PRACTICE_CHECKS } from '@/utils/practice';

type Result = {
  title: string; startedAt: string | null; submittedAt: string | null;
  questions: { text: string; type: string; points: number; score: number | null; answered: boolean }[];
  events: { id: number; type: string; level: 'note' | 'warning' | 'serious'; details: any; at: string }[];
  snapshots: { id: number; kind: string; reason: string; at: string }[];
};
const LEVEL = { note: 'opacity-70', warning: 'text-amber-500', serious: 'font-semibold text-red-500' };
const hms = (d: string) => new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export default function PracticeResult() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [r, setR] = useState<Result | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`/api/student/exams/${id}/result`).then(async (res) => {
      if (res.status === 401) { router.push('/login'); return; }
      const d = await res.json();
      if (!res.ok) setError(d.error ?? 'Could not load the result');
      else setR(d);
    }).catch(() => setError('Could not reach the server'));
  }, [id, router]);

  async function restart() {
    if (!confirm('Start the practice exam again? This result will be deleted.')) return;
    await fetch(`/api/student/exams/${id}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'practice_restart' }),
    });
    router.push(`/student/exams/${id}`);
  }

  if (!r) return <main className="mx-auto max-w-4xl p-6"><p className={error ? 'text-red-500' : 'opacity-70'}>{error || 'Loading…'}</p></main>;

  const types = new Set(r.events.map((e) => e.type));
  const score = r.questions.reduce((s, q) => s + (q.score ?? 0), 0);
  const max = r.questions.reduce((s, q) => s + q.points, 0);
  const count = (l: string) => r.events.filter((e) => e.level === l).length;
  const photos = r.snapshots.filter((s) => s.reason.startsWith('id_'));
  const others = r.snapshots.filter((s) => !s.reason.startsWith('id_'));

  return (
    <main className="mx-auto max-w-4xl p-6">
      <Link href="/student/dashboard" className="text-sm underline opacity-70">← My exams</Link>
      <h1 className="mt-2 text-2xl font-bold">Practice result</h1>
      <p className="mb-6 text-sm opacity-70">
        This is what your teacher would see after a real exam. Nothing here counts.
      </p>

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <div className="rounded-lg border p-4 text-center"><p className="text-3xl font-bold">{score} / {max}</p><p className="text-xs opacity-70">score (paragraph marked by teacher)</p></div>
        <div className="rounded-lg border p-4 text-center"><p className="text-3xl font-bold text-amber-500">{count('warning')}</p><p className="text-xs opacity-70">warnings</p></div>
        <div className="rounded-lg border p-4 text-center"><p className="text-3xl font-bold text-red-500">{count('serious')}</p><p className="text-xs opacity-70">serious</p></div>
      </div>

      <section className="mb-6 rounded-lg border p-4">
        <h2 className="mb-2 font-semibold">Did the system detect what you tried?</h2>
        <ul className="grid gap-1 text-sm sm:grid-cols-2">
          {PRACTICE_CHECKS.map((c) => {
            const ok = c.events.some((e) => types.has(e));
            return <li key={c.text} className={ok ? 'text-green-500' : 'opacity-60'}>{ok ? '✔' : '○'} {c.text}</li>;
          })}
        </ul>
      </section>

      {photos.length > 0 && (
        <section className="mb-6 rounded-lg border p-4">
          <h2 className="mb-2 font-semibold">Identity photos</h2>
          <div className="flex flex-wrap gap-3">
            {photos.map((p) => (
              <figure key={p.id} className="w-40 text-xs">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/student/snapshots/${p.id}`} alt="Identity photo" className="rounded border" />
                <figcaption className="opacity-70">{p.reason === 'id_join' ? 'When joining' : 'When entering'} · {hms(p.at)}</figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-lg border p-4">
          <h2 className="mb-2 font-semibold">Your timeline</h2>
          <ol className="max-h-[60vh] space-y-1 overflow-y-auto text-sm">
            {r.events.map((e) => (
              <li key={e.id} className={`flex gap-2 ${LEVEL[e.level]}`}>
                <span className="w-20 shrink-0 font-mono text-xs opacity-60">{hms(e.at)}</span>
                <span>{e.level !== 'note' && <b className="mr-1 uppercase">{e.level}</b>}{EVENT_LABEL[e.type] ?? e.type}
                  {e.details?.seconds != null && <span className="opacity-70"> · {e.details.seconds} s</span>}</span>
              </li>
            ))}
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
          {others.length > 0 && <p className="mt-3 text-xs opacity-70">{others.length} camera/screen snapshot(s) were also taken.</p>}
        </section>
      </div>

      <button onClick={restart} className="auth-button mt-6 px-6 py-2">Try the practice exam again</button>
    </main>
  );
}