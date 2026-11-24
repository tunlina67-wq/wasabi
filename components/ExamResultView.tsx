// components/ExamResultView.tsx
// A student's own result for a real exam (shown when the teacher's "show score" setting allows it).
import Link from 'next/link';

export type ExamResult = {
  kind: 'exam'; title: string; course: string | null; submittedAt: string | null; showCorrect: boolean; adjust?: number;
  questions: { text: string; type: string; points: number; score: number | null; answer: string; correct: string | null }[];
};

export default function ExamResultView({ r }: { r: ExamResult }) {
  const adjust = r.adjust ?? 0;
  const got = Math.max(0, Math.round((r.questions.reduce((t, q) => t + (q.score ?? 0), 0) + adjust) * 100) / 100);
  const max = r.questions.reduce((t, q) => t + q.points, 0);
  const pending = r.questions.filter((q) => q.score === null);
  const pct = max ? Math.round((got / max) * 100) : 0;

  return (
    <main className="page max-w-3xl">
      <Link href="/student/dashboard" className="text-sm text-slate-400 hover:text-slate-200">← My exams</Link>
      <p className="mt-3 text-xs font-semibold uppercase tracking-wider text-blue-400">{r.course ?? 'Exam'} · result</p>
      <h1 className="page-title">{r.title}</h1>
      {r.submittedAt && <p className="page-sub">Submitted {new Date(r.submittedAt).toLocaleString()}</p>}

      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <div className="stat"><b className="block text-3xl">{got}<span className="text-base font-medium text-slate-500"> / {max}</span></b><span className="text-xs text-slate-400">score</span></div>
        <div className="stat"><b className="block text-3xl">{pct}%</b><span className="text-xs text-slate-400">of the points</span></div>
        <div className="stat"><b className="block text-3xl">{pending.length}</b><span className="text-xs text-slate-400">answer{pending.length === 1 ? '' : 's'} still being marked</span></div>
      </div>
      {adjust !== 0 && (
        <p className="mt-3 rounded-lg border p-3 text-sm text-slate-300">Your teacher {adjust > 0 ? 'added' : 'took away'} <b>{Math.abs(adjust)}</b> point{Math.abs(adjust) === 1 ? '' : 's'} on the whole exam. It is included in the score.</p>
      )}
      {pending.length > 0 && (
        <p className="mt-3 rounded-lg border border-amber-500/50 bg-amber-500/5 p-3 text-sm text-amber-200">
          Your teacher still marks {pending.length} written answer{pending.length === 1 ? '' : 's'} ({pending.reduce((t, q) => t + q.points, 0)} points), so the score can go up.
        </p>
      )}

      <ol className="mt-6 space-y-2.5">
        {r.questions.map((q, i) => (
          <li key={i} className={`rounded-xl border p-4 ${q.score === null ? '' : q.score >= q.points ? 'border-green-600/50' : q.score > 0 ? 'border-amber-500/50' : 'border-red-500/50'}`}
            style={{ background: 'var(--surface)' }}>
            <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
              <span className="badge">Question {i + 1}</span>
              <span className={`badge ${q.score === null ? 'badge-info' : q.score >= q.points ? 'badge-ok' : q.score > 0 ? 'badge-warn' : 'badge-bad'}`}>
                {q.score === null ? `being marked · ${q.points} pt` : `${q.score} / ${q.points} pt`}
              </span>
            </div>
            <p className="whitespace-pre-wrap text-slate-100">{q.text}</p>
            <p className="mt-2 text-sm"><span className="text-slate-400">Your answer: </span>
              {q.answer.trim() ? <span className="whitespace-pre-wrap">{q.answer}</span> : <i className="text-slate-500">no answer</i>}</p>
            {q.correct && q.score !== null && q.score < q.points && (
              <p className="mt-1 text-sm text-green-300">Correct: {q.correct}</p>
            )}
          </li>
        ))}
      </ol>
      {!r.showCorrect && <p className="mt-4 text-xs text-slate-500">Your teacher keeps the correct answers hidden for this exam.</p>}
    </main>
  );
}
