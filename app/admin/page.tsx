'use client';
// app/admin/page.tsx   — NEW file   (platform admins' home)
// What is on WASABI and what is waiting for an admin, with a way into every part.
import { useEffect, useState } from 'react';
import Link from 'next/link';

type Overview = Record<
  'students' | 'teachers' | 'admins' | 'schools' | 'courses' | 'exams' | 'live_exams' | 'attempts_week' |
  'pending_verifications' | 'pending_packages' | 'pending_school_plans' | 'open_enquiries' | 'pending_admins', number>;

export default function AdminHome() {
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch('/api/admin/overview', { cache: 'no-store' })
      .then(async (r) => { const d = await r.json().catch(() => ({})); if (r.ok) setO(d); else setError(d.error ?? 'Could not load'); })
      .catch(() => setError('Could not reach the server'));
  }, []);

  if (error) return <main className="page text-red-400">{error}</main>;
  if (!o) return <main className="page text-slate-400">Loading…</main>;

  const waiting = [
    { n: o.open_enquiries, label: 'school enquiries to answer', href: '/admin/approvals' },
    { n: o.pending_verifications, label: 'teacher verifications', href: '/admin/approvals' },
    { n: o.pending_packages, label: 'teacher package requests', href: '/admin/approvals' },
    { n: o.pending_school_plans, label: 'school plan requests', href: '/admin/approvals' },
    { n: o.pending_admins, label: 'admin requests', href: '/admin/admins' },
  ];
  const totalWaiting = waiting.reduce((s, w) => s + w.n, 0);
  const tiles = [
    { n: o.students, label: 'students', href: '/admin/students' },
    { n: o.teachers, label: 'teachers', href: '/admin/teachers' },
    { n: o.schools, label: 'schools', href: '/admin/organizations' },
    { n: o.courses, label: 'courses', href: '/admin/courses' },
    { n: o.exams, label: 'exams', href: '/admin/courses' },
    { n: o.live_exams, label: 'exams running now', href: '/admin/courses', cls: o.live_exams ? 'text-green-400' : '' },
    { n: o.attempts_week, label: 'exam attempts this week', href: '/admin/courses' },
    { n: o.admins, label: 'platform admins', href: '/admin/admins' },
  ];

  return (
    <main className="page space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Admin overview</h1>
          <p className="page-sub">Everything on WASABI. Your own test accounts and WASABI Company are not counted.</p>
        </div>
        <Link href="/admin/approvals?create=1" className="auth-button w-auto px-4">+ Create organization</Link>
      </div>

      <section className={`rounded-xl border p-5 ${totalWaiting ? 'border-amber-500/60' : ''}`} style={{ background: totalWaiting ? 'linear-gradient(120deg, rgb(245 158 11 / 0.10), var(--surface))' : 'var(--surface)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{totalWaiting ? `${totalWaiting} thing${totalWaiting === 1 ? '' : 's'} waiting for you` : 'Nothing is waiting for you ✓'}</h2>
          <Link href="/admin/approvals" className={totalWaiting ? 'auth-button w-auto px-4' : 'btn'}>Open approvals →</Link>
        </div>
        {totalWaiting > 0 && (
          <ul className="mt-3 flex flex-wrap gap-2">
            {waiting.filter((w) => w.n > 0).map((w) => (
              <li key={w.label}><Link href={w.href} className="badge badge-warn px-3 py-1 text-sm">{w.n} {w.label}</Link></li>
            ))}
          </ul>
        )}
      </section>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.map((t) => (
          <Link key={t.label} href={t.href} className="stat transition hover:border-blue-500/60">
            <div className={`stat-value ${t.cls ?? ''}`}>{t.n}</div>
            <div className="stat-label">{t.label}</div>
          </Link>
        ))}
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[
          { href: '/admin/students', title: 'Students', text: 'Find, disable or delete student accounts.' },
          { href: '/admin/teachers', title: 'Teachers', text: 'Individual teachers and school staff; verification and schools.' },
          { href: '/admin/organizations', title: 'Organizations', text: 'Schools: status, plans, members. Open one to manage it.' },
          { href: '/admin/courses', title: 'Courses', text: 'Every course; open it for its terms, sections and exams.' },
          { href: '/admin/approvals', title: 'Approvals', text: 'Enquiries, new schools, teacher checks, packages, plans.' },
          { href: '/admin/admins', title: 'Platform admins', text: 'Who runs WASABI, and admin requests.' },
        ].map((c) => (
          <Link key={c.href} href={c.href} className="group rounded-xl border p-4 transition hover:border-blue-500/60" style={{ background: 'var(--surface)' }}>
            <p className="font-semibold text-slate-100 group-hover:text-white">{c.title} <span className="text-blue-400 transition group-hover:translate-x-0.5">→</span></p>
            <p className="mt-1 text-sm text-slate-400">{c.text}</p>
          </Link>
        ))}
      </section>
      <p className="text-sm text-slate-400">Want to see WASABI the way users do? Use <b>👁 View as</b> in the top bar.</p>
    </main>
  );
}
