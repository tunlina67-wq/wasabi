'use client';
// app/admin/page.tsx   (platform admins' home)
// What is waiting for an admin, and how much is on WASABI: one tile per part, each opens its page.
// (Exams running now / attempts this week are on /admin/exams.)
import { useEffect, useState } from 'react';
import Link from 'next/link';

type Overview = Record<
  'students' | 'teachers' | 'admins' | 'courses' | 'exams' | 'live_exams' |
  'pending_verifications' | 'pending_admins' | 'pending_changes' | 'pending_course_deletes', number>;

// plain line icons (no emoji), drawn in the tile's colour
const Icon = ({ d }: { d: React.ReactNode }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
);
const ICONS = {
  students: <Icon d={<><path d="M22 10 12 5 2 10l10 5 10-5Z" /><path d="M6 12v5c3 2 9 2 12 0v-5" /></>} />,
  teachers: <Icon d={<><circle cx="12" cy="7" r="4" /><path d="M5 21a7 7 0 0 1 14 0" /></>} />,
  courses: <Icon d={<><path d="M4 19.5V5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2.5Z" /><path d="M8 7h8" /></>} />,
  exams: <Icon d={<><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></>} />,
  admins: <Icon d={<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6Z" />} />,
  bell: <Icon d={<><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" /></>} />,
  check: <Icon d={<path d="m5 12 5 5L20 7" />} />,
};

const hello = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };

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
    { n: o.pending_verifications, label: 'teacher verification', href: '/admin/approvals' },
    { n: o.pending_changes, label: 'account change', href: '/admin/approvals?show=changes' },
    { n: o.pending_course_deletes, label: 'course to delete', href: '/admin/approvals?show=courses' },
    { n: o.pending_admins, label: 'admin request', href: '/admin/admins' },
  ].filter((w) => w.n > 0);
  const totalWaiting = waiting.reduce((s, w) => s + w.n, 0);

  const tiles = [
    { n: o.students, label: 'Students', icon: ICONS.students, h: 217, href: '/admin/students', text: 'Accounts, courses joined, exams handed in' },
    { n: o.teachers, label: 'Teachers', icon: ICONS.teachers, h: 158, href: '/admin/teachers', text: 'Teachers and their verification' },
    { n: o.courses, label: 'Courses', icon: ICONS.courses, h: 36, href: '/admin/courses', text: 'Terms, sections and their exams' },
    { n: o.exams, label: 'Exams', icon: ICONS.exams, h: 271, href: '/admin/exams', text: o.live_exams ? `${o.live_exams} running now` : 'Exams and grades', live: o.live_exams > 0 },
    { n: o.admins, label: 'Admins', icon: ICONS.admins, h: 330, href: '/admin/admins', text: 'Who runs WASABI' },
  ];

  return (
    <main className="page space-y-6">
      <section className="ov-hero">
        <div>
          <p className="ov-hero-kicker">{new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
          <h1 className="page-title">{hello()}</h1>
          <p className="page-sub">Everything on WASABI at a glance. Your own test accounts are not counted.</p>
        </div>
        <span className="ov-hero-mark" aria-hidden>W</span>
      </section>

      <section className={`ov-waiting ${totalWaiting ? 'ov-waiting-on' : ''}`}>
        <span className="ov-waiting-icon" aria-hidden>{totalWaiting ? ICONS.bell : ICONS.check}</span>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{totalWaiting ? `${totalWaiting} thing${totalWaiting === 1 ? '' : 's'} waiting for you` : 'All caught up'}</h2>
          {totalWaiting > 0 ? (
            <ul className="mt-2 flex flex-wrap gap-2">
              {waiting.map((w) => (
                <li key={w.label}><Link href={w.href} className="badge badge-warn px-3 py-1 text-sm">{w.n} {w.label}{w.n === 1 ? '' : 's'}</Link></li>
              ))}
            </ul>
          ) : <p className="text-sm text-slate-400">No approvals or requests are waiting.</p>}
        </div>
        <Link href="/admin/approvals" className={totalWaiting ? 'auth-button w-auto px-4' : 'btn'}>Open approvals →</Link>
      </section>

      <section className="ov-tiles">
        {tiles.map((t) => (
          <Link key={t.label} href={t.href} className="ov-tile" style={{ '--h': t.h } as React.CSSProperties}>
            <span className="ov-tile-icon" aria-hidden>{t.icon}</span>
            <span className="ov-tile-n stat-value">{t.n}</span>
            <span className="ov-tile-label">{t.label}</span>
            <span className={`ov-tile-text ${t.live ? 'ov-live' : ''}`}>{t.live && <i className="ov-live-dot" aria-hidden />}{t.text}</span>
            <span className="ov-tile-go" aria-hidden>→</span>
          </Link>
        ))}
      </section>

      <p className="text-sm text-slate-400">Want to see WASABI the way users do? Open your profile menu (top right) and choose <b>View as</b>.</p>
    </main>
  );
}
