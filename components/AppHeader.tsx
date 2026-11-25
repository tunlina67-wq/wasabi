'use client';
// components/AppHeader.tsx
// The top bar on every logged-in page (not on the exam-taking screen): brand, the links for this role, who is logged in, log out.
// Platform admins also get "View as" (teacher / school admin / student, using their own test accounts in WASABI Company);
// while a tab is in a test view, a banner shows it with "Back to admin".
import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { resetTabId } from '@/utils/tabSession';
import NotificationBell from '@/components/NotificationBell';

const NAV: Record<string, { href: string; label: string; match: RegExp }[]> = {
  student: [{ href: '/student/dashboard', label: 'My exams', match: /^\/student/ }],
  teacher: [
    { href: '/teacher/dashboard', label: 'Dashboard', match: /^\/teacher\/(dashboard|courses|exams|attempts)/ },
  ],
  admin: [
    { href: '/admin', label: 'Overview', match: /^\/admin$/ },
    { href: '/admin/students', label: 'Students', match: /^\/admin\/(students|users)/ },
    { href: '/admin/teachers', label: 'Teachers', match: /^\/admin\/(teachers|admins)/ },
    { href: '/admin/courses', label: 'Courses', match: /^\/admin\/courses|^\/teacher\/(courses|exams|attempts)/ },
  ],
};
// Prototype: "Account & plan", "Organizations", "Approvals" and the "School admin" view are hidden (next.config.ts).

const VIEWS = [
  { view: 'teacher', label: 'Teacher', hint: 'Dashboard, courses, exams, results' },
  { view: 'student', label: 'Student', hint: 'Join courses, take exams' },
] as const;

export default function AppHeader({ role, name, viewAs, master = false }: { role: string; name: string; viewAs: { adminName: string } | null; master?: boolean }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);

  async function forgetDevices() {
    if (!confirm('Forget every remembered device? Each browser, this one too, will need the emailed code at the next login.')) return;
    const r = await fetch('/api/account/devices', { method: 'DELETE' });
    setMenu(false);
    alert(r.ok ? 'Done. All remembered devices are forgotten.' : 'Could not do that right now.');
  }
  const links = [...(NAV[role] ?? []), ...(master ? [{ href: '/admin/test-accounts', label: '🔑 Test accounts', match: /^\/admin\/test-accounts/ }] : [])];
  const home = links[0]?.href ?? '/';
  const currentView = role === 'student' ? 'student' : path.startsWith('/teacher/school') ? 'school_admin' : 'teacher';

  async function logout() {
    await fetch('/api/logout', { method: 'POST' }).catch(() => {});
    resetTabId();
    window.location.replace('/login');
  }

  // remember the admin page this tab was on, so "Back to admin" returns exactly there (per tab)
  const RETURN_KEY = 'wasabi.viewAsReturn';
  async function switchTo(view: string) {
    if (!viewAs) {
      try { sessionStorage.setItem(RETURN_KEY, window.location.pathname + window.location.search); } catch {}
    }
    setBusy(true);
    const r = await fetch('/api/admin/view-as', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ view }) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.ok) window.location.assign(d.go); else alert(d.error ?? 'Could not switch');
  }

  async function backToAdmin() {
    setBusy(true);
    const r = await fetch('/api/view-as/return', { method: 'POST' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setBusy(false); alert(d.error ?? 'Could not go back'); return; }
    let back: string | null = null;
    try { back = sessionStorage.getItem(RETURN_KEY); sessionStorage.removeItem(RETURN_KEY); } catch {}
    // only a page of this site that an admin can open (never a link to somewhere else)
    const adminPage = !!back && back.startsWith('/') && !back.startsWith('//') && !back.startsWith('/student')
      && !back.startsWith('/teacher/dashboard') && !back.startsWith('/teacher/account');
    window.location.assign(adminPage ? back! : d.go);
  }

  return (
    <div className="sticky top-0 z-40 shadow-lg shadow-black/30">
      <header className="border-b backdrop-blur" style={{ background: 'rgb(7 11 20 / 0.78)' }}>
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-4 px-4 sm:px-6">
          <Link href={home} className="flex items-center gap-2 font-extrabold tracking-tight">
            <span className="grid h-7 w-7 place-items-center rounded-lg text-sm text-white" style={{ background: 'linear-gradient(135deg,#3b82f6,#0ea5e9)' }}>W</span>
            <span className="hidden text-white sm:inline">WASABI</span>
          </Link>
          <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" aria-label="Main">
            {links.map((l) => {
              const on = l.match.test(path);
              return (
                <Link key={l.href} href={l.href} aria-current={on ? 'page' : undefined}
                  className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium ${on ? 'text-white' : 'text-slate-400 hover:text-white'}`}
                  style={on ? { background: 'var(--surface-3)' } : undefined}>
                  {l.label}
                </Link>
              );
            })}
          </nav>
          <div className="flex items-center gap-3">
            {(role === 'student' || role === 'teacher') && <NotificationBell role={role} />}
            {role === 'admin' && !viewAs && (
              <div className="relative">
                <button onClick={() => setOpen(!open)} aria-expanded={open} className="btn">👁 View as ▾</button>
                {open && (
                  <div className="absolute right-0 mt-2 w-72 rounded-xl border p-1.5 shadow-2xl" style={{ background: 'var(--surface)' }} role="menu">
                    <p className="px-3 pb-1 pt-2 text-xs text-slate-400">Try every part of WASABI with your own test accounts in <b>WASABI Company</b>. Only this tab switches.</p>
                    {VIEWS.map((v) => (
                      <button key={v.view} role="menuitem" disabled={busy} onClick={() => switchTo(v.view)}
                        className="block w-full rounded-lg px-3 py-2 text-left hover:bg-white/5">
                        <span className="block text-sm font-semibold text-slate-100">{v.label}</span>
                        <span className="block text-xs text-slate-400">{v.hint}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="relative hidden md:block">
              <button type="button" onClick={() => setMenu(!menu)} aria-expanded={menu} disabled={!!viewAs}
                className="rounded-lg px-2 py-1 text-right text-xs leading-tight hover:bg-white/5 disabled:cursor-default disabled:opacity-100">
                <span className="block font-medium text-slate-200">{name}{!viewAs && ' ▾'}</span>
                <span className="block capitalize text-slate-500">{role === 'admin' ? 'platform admin' : role}</span>
              </button>
              {menu && !viewAs && (
                <div className="absolute right-0 mt-2 w-64 rounded-xl border p-1.5 shadow-2xl" style={{ background: 'var(--surface)' }} role="menu">
                  <Link href="/profile" role="menuitem" onClick={() => setMenu(false)} className="block w-full rounded-lg px-3 py-2 text-left hover:bg-white/5">
                    <span className="block text-sm font-semibold text-slate-100">👤 My profile</span>
                    <span className="block text-xs text-slate-400">Name{role === 'student' ? ', student ID' : ''}</span>
                  </Link>
                  <Link href="/profile?tab=password" role="menuitem" onClick={() => setMenu(false)} className="block w-full rounded-lg px-3 py-2 text-left hover:bg-white/5">
                    <span className="block text-sm font-semibold text-slate-100">🔒 Change password</span>
                  </Link>
                  <button type="button" role="menuitem" onClick={forgetDevices} className="block w-full rounded-lg px-3 py-2 text-left hover:bg-white/5">
                    <span className="block text-sm font-semibold text-slate-100">Forget remembered devices</span>
                    <span className="block text-xs text-slate-400">Every browser will ask for the emailed code again.</span>
                  </button>
                </div>
              )}
            </div>
            <Link href="/profile" aria-current={path.startsWith('/profile') ? 'page' : undefined} aria-label="My profile" title="My profile"
              className={`btn px-2.5 ${path.startsWith('/profile') ? 'border-blue-500/60' : ''}`}>
              👤<span className="ml-1 hidden sm:inline">Profile</span>
            </Link>
            {/* in a test account "Log out" takes you back to your admin account (as a real user's Log out looks) */}
            <button disabled={busy} onClick={viewAs ? backToAdmin : logout} className="btn" title={viewAs ? 'Back to your admin account' : undefined}>Log out</button>
          </div>
        </div>
      </header>
      {viewAs && <TestKey busy={busy} current={currentView} onSwitch={switchTo} onBack={backToAdmin} admin={viewAs.adminName} />}
    </div>
  );
}

// A small key in the bottom-left corner while an admin is inside a test account: the page itself stays exactly as
// the real user sees it. Click it to go back to admin or switch to another test view.
function TestKey({ busy, current, onSwitch, onBack, admin }: {
  busy: boolean; current: string; onSwitch: (v: string) => void; onBack: () => void; admin: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="fixed bottom-4 left-4 z-[70]">
      {open && (
        <div className="mb-2 w-60 rounded-xl border p-1.5 shadow-2xl" style={{ background: 'var(--surface)' }} role="menu">
          <p className="px-3 pb-1 pt-2 text-xs text-slate-400">Test account of {admin}. Others see nothing of this.</p>
          {VIEWS.filter((v) => v.view !== current).map((v) => (
            <button key={v.view} role="menuitem" disabled={busy} onClick={() => onSwitch(v.view)} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-white/5">
              Switch to built-in {v.label.toLowerCase()}
            </button>
          ))}
          <button role="menuitem" disabled={busy} onClick={onBack} className="block w-full rounded-lg px-3 py-2 text-left text-sm font-semibold text-amber-300 hover:bg-white/5">
            ← Back to admin
          </button>
        </div>
      )}
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} title="Test account: back to admin"
        className="grid h-9 w-9 place-items-center rounded-full border text-base opacity-40 shadow-lg transition hover:opacity-100"
        style={{ background: 'var(--surface-2)' }}>🔑</button>
    </div>
  );
}
