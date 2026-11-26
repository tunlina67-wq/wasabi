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

// small line icons
const Icon = ({ d }: { d: string[] }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {d.map((x) => <path key={x} d={x} />)}
  </svg>
);
const ICON = {
  courses: ['M4 19.5A2.5 2.5 0 0 1 6.5 17H20', 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z', 'M9 7h7', 'M9 11h5'],
  exams: ['M9 3h6a1 1 0 0 1 1 1v1H8V4a1 1 0 0 1 1-1z', 'M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2', 'm9 14 2 2 4-4'],
  calendar: ['M8 2v4', 'M16 2v4', 'M3 10h18', 'M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z'],
};

export default function TeacherDashboard() {
  const t = useTeacherSpace();
  const [inviteMsg, setInviteMsg] = useState<string | null>(null);
  // the clock for Upcoming / Ongoing (moves on by itself, so an exam leaves the list when it is over)
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(i); }, []);

  // for the cards' small lines
  const students = t.spaceCourses.reduce((n, c) => n + Number(c.student_count ?? 0), 0);
  const running = t.spaceCourses.filter((c) => c.active_batch).length;
  const waiting = t.spaceCourses.reduce((n, c) => n + Number(c.pending_requests ?? 0), 0);
  const phaseCount = { ongoing: 0, upcoming: 0, finished: 0, draft: 0, unscheduled: 0 };
  for (const x of t.spaceExams) phaseCount[examPhase(x, now)]++;

  const ORDER = ['ongoing', 'upcoming'];
  const upcoming = t.spaceExams
    .filter((x) => ORDER.includes(examPhase(x, now)))
    .sort((a, b) => ORDER.indexOf(examPhase(a, now)) - ORDER.indexOf(examPhase(b, now)) || (a.start_time ?? '').localeCompare(b.start_time ?? ''));

  return (
    <main className="page">
      <div className="mb-6">
        <p className="text-sm text-slate-400">{new Date(now).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        <h1 className="page-title">Teacher dashboard</h1>
      </div>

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
      <div className="mb-7 grid gap-4 sm:grid-cols-2">
        <Link href={`/teacher/courses${t.spaceQuery}`} className="hero-card" style={{ '--h1': '199', '--h2': '230' } as React.CSSProperties}>
          <span className="hero-card-mark" aria-hidden><Icon d={ICON.courses} /></span>
          <span className="flex items-start justify-between">
            <span className="hero-card-icon"><Icon d={ICON.courses} /></span>
            <span className="hero-card-arrow" aria-hidden>→</span>
          </span>
          <span className="mt-4 flex items-baseline gap-2">
            <span className="text-4xl font-extrabold tabular-nums text-white">{t.spaceCourses.length}</span>
            <span className="text-lg font-semibold text-slate-100">Course{t.spaceCourses.length === 1 ? '' : 's'}</span>
          </span>
          <span className="mt-1 block text-sm text-slate-300/80">Open, search, add, edit or delete your courses</span>
          <span className="mt-4 flex flex-wrap gap-1.5">
            <span className="hero-chip">👥 {students} student{students === 1 ? '' : 's'}</span>
            <span className="hero-chip">● {running} running term{running === 1 ? '' : 's'}</span>
            {waiting > 0 && <span className="hero-chip hero-chip-warn">{waiting} waiting to join</span>}
          </span>
        </Link>
        <Link href={`/teacher/exams${t.spaceQuery}`} className="hero-card" style={{ '--h1': '262', '--h2': '320' } as React.CSSProperties}>
          <span className="hero-card-mark" aria-hidden><Icon d={ICON.exams} /></span>
          <span className="flex items-start justify-between">
            <span className="hero-card-icon"><Icon d={ICON.exams} /></span>
            <span className="hero-card-arrow" aria-hidden>→</span>
          </span>
          <span className="mt-4 flex items-baseline gap-2">
            <span className="text-4xl font-extrabold tabular-nums text-white">{t.spaceExams.length}</span>
            <span className="text-lg font-semibold text-slate-100">Exam{t.spaceExams.length === 1 ? '' : 's'}</span>
          </span>
          <span className="mt-1 block text-sm text-slate-300/80">Every exam: upcoming, running, finished and drafts</span>
          <span className="mt-4 flex flex-wrap gap-1.5">
            {phaseCount.ongoing > 0 && <span className="hero-chip hero-chip-live">● {phaseCount.ongoing} running now</span>}
            <span className="hero-chip">{phaseCount.upcoming} upcoming</span>
            <span className="hero-chip">{phaseCount.finished} finished</span>
            {phaseCount.draft > 0 && <span className="hero-chip">{phaseCount.draft} draft{phaseCount.draft === 1 ? '' : 's'}</span>}
          </span>
        </Link>
      </div>
      {t.error && <p className="mb-4 text-sm text-red-400">{t.error}</p>}

      {/* 3: what is running and coming up, with date and time */}
      <section>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2.5 text-lg font-semibold">
            <span className="section-icon"><Icon d={ICON.calendar} /></span> Upcoming exams
            {upcoming.length > 0 && <span className="seg-tab-num">{upcoming.length}</span>}
          </h2>
          <span className="flex items-center gap-2 text-xs text-slate-400">soon <span className="urgency-scale h-1.5 w-14 rounded-full" /> later</span>
        </div>
        {t.loading ? <p className="text-sm text-slate-400">Loading…</p>
          : upcoming.length === 0 ? (
            <div className="empty-state">
              <span className="empty-state-icon"><Icon d={ICON.calendar} /></span>
              <p className="font-semibold text-slate-200">No exams coming up</p>
              <p className="mt-1 text-sm text-slate-400">Add an exam from inside a course. It shows here with its date and time.</p>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {upcoming.map((x, i) => {
                const phase = examPhase(x, now);
                const ph = PHASE_BADGE[phase];
                const d = x.start_time ? new Date(x.start_time) : null;
                const hrs = d ? (d.getTime() - now) / 3_600_000 : 0;
                // red when running or close, through yellow, to green when far (like the students' cards)
                const hue = phase === 'ongoing' ? 0 : Math.round(120 * Math.min(1, Math.max(0, (hrs - 12) / (240 - 12))));
                return (
                  <li key={x.id} style={{ '--h': hue, '--i': i } as React.CSSProperties} className="up-row" data-live={phase === 'ongoing'}>
                    <Link href={`/teacher/exams/${x.id}${phase === 'ongoing' && x.mode !== 'light' ? '/live' : ''}`} className="flex items-center gap-4 p-3 pr-4">
                      <span className="date-tile" aria-hidden>
                        <span className="date-tile-month">{d ? d.toLocaleDateString([], { month: 'short' }) : '—'}</span>
                        <span className="date-tile-day">{d ? d.getDate() : '?'}</span>
                        <span className="date-tile-wd">{d ? d.toLocaleDateString([], { weekday: 'short' }) : ''}</span>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-slate-100">{x.title}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                          <span className="course-chip-sm">{x.course_code}</span>
                          {x.section_name && <span>section {x.section_name}</span>}
                          <span>· {MODE_LABEL[x.mode]}</span>
                        </span>
                      </span>
                      <span className="text-right">
                        <span className="block font-mono text-base font-semibold tabular-nums text-slate-100">{d ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--'}</span>
                        <span className="block text-xs text-slate-400">{x.duration_minutes} min</span>
                      </span>
                      <span className={`badge ${ph.cls} hidden sm:inline-flex`}>{ph.text}</span>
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
