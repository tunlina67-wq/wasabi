'use client';
// app/teacher/dashboard/page.tsx
// Kept short on purpose: a Courses card (→ the Courses page: list, search, new, edit, delete), an Exams card
// (→ the Exams page), and the exams running and coming up, with their date and time.
// Only when something needs the teacher: a school invitation, or verifying the account.
// One tab per place the teacher teaches (their own courses, each school); parts are never mixed.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { MODE_LABEL } from '@/utils/examRules';
import { examPhase, PHASE_BADGE } from '@/utils/examPhase';
import { SpaceTabs, useTeacherSpace, whenText, type TSchool } from '@/components/TeacherSpace';

// "School X invites you as teacher": accept (you join; its courses get their own tab) or decline
function InviteCard({ school, onDone }: { school: TSchool; onDone: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const roles = [school.isAdmin && 'school admin', school.isTeacher && 'teacher'].filter(Boolean).join(' and ');
  async function answer(action: 'accept' | 'decline') {
    setBusy(true); setErr(null);
    const r = await fetch(`/api/schools/${school.id}/invitation`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.ok) onDone(d.message); else setErr(d.error ?? 'Could not answer');
  }
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-500/50 px-4 py-3" style={{ background: 'rgb(37 99 235 / 0.08)' }}>
      <span className="min-w-0 text-sm">
        🏫 <b className="text-slate-100">{school.name}</b> invites you to join as <b>{roles}</b>.
        <span className="block text-xs text-slate-400">If you accept, its courses get their own tab here and use the school&apos;s plan. Your own courses stay as they are.</span>
        {err && <span className="block text-xs text-red-400">{err}</span>}
      </span>
      <span className="flex gap-2">
        <button disabled={busy} onClick={() => answer('decline')} className="btn">Decline</button>
        <button disabled={busy} onClick={() => answer('accept')} className="auth-button mt-0 w-auto px-4">Accept</button>
      </span>
    </div>
  );
}

export default function TeacherDashboard() {
  const t = useTeacherSpace();
  const [inviteMsg, setInviteMsg] = useState<string | null>(null);
  // the clock for Upcoming / Ongoing (moves on by itself, so an exam leaves the list when it is over)
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(i); }, []);

  const ORDER = ['ongoing', 'upcoming'];
  const upcoming = t.spaceExams
    .filter((x) => ORDER.includes(examPhase(x, now)))
    .sort((a, b) => ORDER.indexOf(examPhase(a, now)) - ORDER.indexOf(examPhase(b, now)) || (a.start_time ?? '').localeCompare(b.start_time ?? ''));

  return (
    <main className="page">
      <h1 className="page-title mb-5">Teacher dashboard</h1>

      {/* only when something needs an answer */}
      {(t.account?.schools ?? []).filter((s) => s.status === 'invited').map((s) => (
        <InviteCard key={s.id} school={s} onDone={(text) => { setInviteMsg(text); t.reload(); }} />
      ))}
      {inviteMsg && <p className="mb-4 rounded-lg border px-3 py-2 text-sm text-green-400">{inviteMsg}</p>}
      {t.account && !t.school && !t.verified && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/60 px-4 py-3 text-sm" style={{ background: 'var(--surface)' }}>
          {t.account.verification?.status === 'pending'
            ? <p className="text-amber-300">Your teacher verification is waiting for approval.</p>
            : <><p><b>Verify your teacher account</b> to create your own courses and exams.</p><Link href="/teacher/account" className="auth-button mt-0 w-auto px-4 py-1.5">Verify now</Link></>}
        </div>
      )}

      <SpaceTabs space={t.space} schools={t.schools} onPick={t.setSpace} />

      {/* 1 + 2: the two cards */}
      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        <Link href={`/teacher/courses${t.spaceQuery}`} className="group rounded-2xl border p-5 transition hover:border-blue-500/60" style={{ background: 'var(--surface)' }}>
          <span className="flex items-center justify-between">
            <span className="text-3xl">📚</span>
            <span className="text-blue-400 transition group-hover:translate-x-0.5">→</span>
          </span>
          <span className="mt-3 block text-3xl font-bold tabular-nums">{t.spaceCourses.length}</span>
          <span className="block font-semibold text-slate-100">Courses</span>
          <span className="block text-xs text-slate-400">Open, search, add, edit or delete your courses</span>
        </Link>
        <Link href={`/teacher/exams${t.spaceQuery}`} className="group rounded-2xl border p-5 transition hover:border-blue-500/60" style={{ background: 'var(--surface)' }}>
          <span className="flex items-center justify-between">
            <span className="text-3xl">📝</span>
            <span className="text-blue-400 transition group-hover:translate-x-0.5">→</span>
          </span>
          <span className="mt-3 block text-3xl font-bold tabular-nums">{t.spaceExams.length}</span>
          <span className="block font-semibold text-slate-100">Exams</span>
          <span className="block text-xs text-slate-400">Every exam: upcoming, running, finished and drafts</span>
        </Link>
      </div>
      {t.error && <p className="mb-4 text-sm text-red-400">{t.error}</p>}

      {/* 3: what is running and coming up, with date and time */}
      <section className="overflow-hidden rounded-2xl border" style={{ background: 'var(--surface)' }}>
        <h2 className="border-b px-5 py-3 font-semibold">Upcoming exams</h2>
        {t.loading ? <p className="px-5 py-6 text-sm text-slate-400">Loading…</p>
          : upcoming.length === 0 ? <p className="px-5 py-6 text-sm text-slate-400">No exams coming up. Add exams from inside a course.</p>
          : (
            <ul className="divide-y">
              {upcoming.map((x) => {
                const ph = PHASE_BADGE[examPhase(x, now)];
                return (
                  <li key={x.id}>
                    <Link href={`/teacher/exams/${x.id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 hover:bg-white/[0.02]">
                      <span className="min-w-0">
                        <span className="block font-medium text-slate-100">{x.title}</span>
                        <span className="block text-xs text-slate-400">{x.course_code}{x.section_name ? ` · section ${x.section_name}` : ''} · {MODE_LABEL[x.mode]}</span>
                      </span>
                      <span className="flex items-center gap-3">
                        <span className="text-right text-sm">
                          <span className="block font-medium tabular-nums text-slate-200">{whenText(x.start_time)}</span>
                          <span className="block text-xs text-slate-400">{x.duration_minutes} min</span>
                        </span>
                        <span className={`badge ${ph.cls}`}>{ph.text}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
      </section>
    </main>
  );
}
