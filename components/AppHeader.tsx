'use client';
// components/AppHeader.tsx
// The top bar on every logged-in page (not on the exam-taking screen): brand, the links for this role, who is logged in, log out.
// Everything about the person (profile, password, log out, and for admins: Test accounts, View as) sits in
// one dropdown under their avatar on the right. Platform admins' "View as" uses their own test accounts in WASABI Company;
// while a tab is in a test view, a banner shows it with "Back to admin".
import ThemePicker from '@/components/ThemePicker';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { resetTabId } from '@/utils/tabSession';
import NotificationBell from '@/components/NotificationBell';
import Icon, { type IconName } from '@/components/Icon';

const NAV: Record<string, { href: string; label: string; match: RegExp }[]> = {
  student: [{ href: '/student/dashboard', label: 'My exams', match: /^\/student/ }],
  teacher: [
    { href: '/teacher/dashboard', label: 'Dashboard', match: /^\/teacher\/(dashboard|courses|exams|attempts)/ },
  ],
  admin: [
    { href: '/admin', label: 'Overview', match: /^\/admin$/ },
    { href: '/admin/students', label: 'Users', match: /^\/admin\/(students|users|teachers|admins)/ },
    { href: '/admin/approvals', label: 'Approvals', match: /^\/admin\/approvals/ },
    { href: '/admin/courses', label: 'Courses', match: /^\/admin\/courses|^\/teacher\/(courses|grades)/ },
    { href: '/admin/exams', label: 'Exams', match: /^\/admin\/exams|^\/teacher\/(exams|attempts)/ },
    { href: '/admin/reports', label: 'Reports', match: /^\/admin\/reports/ },
  ],
};

const VIEWS = [
  { view: 'teacher', label: 'Teacher', hint: 'Dashboard, courses, exams, results' },
  { view: 'student', label: 'Student', hint: 'Join courses, take exams' },
] as const;

export default function AppHeader({ role, name, viewAs, master = false }: { role: string; name: string; viewAs: { adminName: string } | null; master?: boolean }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);

  const links = NAV[role] ?? [];
  const initial = (name.trim()[0] ?? '?').toUpperCase();
  const menuRef = useRef<HTMLDivElement>(null);

  // the profile menu closes on a click outside it, on Escape, and when the page changes
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) { setMenu(false); setOpen(false); } };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenu(false); setOpen(false); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [menu]);
  useEffect(() => { setMenu(false); setOpen(false); }, [path]);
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
    <div className="sticky top-0 z-40 shadow-lg shadow-black/10">
      <header className="border-b backdrop-blur" style={{ background: 'var(--header-bg)' }}>
        <div className="mx-auto flex h-14 w-full max-w-7xl items-center gap-3 px-4 sm:px-6">
          <Link href={home} className="flex items-center gap-2 font-extrabold tracking-tight">
            <span className="grid h-7 w-7 place-items-center rounded-lg text-sm text-white" style={{ background: 'linear-gradient(135deg,#3b82f6,#0ea5e9)' }}>W</span>
            <span className="hidden text-white sm:inline">WASABI</span>
          </Link>
          <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" aria-label="Main">
            {links.map((l) => {
              const on = l.match.test(path);
              return (
                <Link key={l.href} href={l.href} aria-current={on ? 'page' : undefined}
                  className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 text-sm font-medium ${on ? 'text-white' : 'text-slate-400 hover:text-white'}`}
                  style={on ? { background: 'var(--surface-3)' } : undefined}>
                  {l.label}
                </Link>
              );
            })}
          </nav>
          <div className="flex items-center gap-2 sm:gap-3">
            {(role === 'student' || role === 'teacher') && <NotificationBell role={role} />}
            <ThemePicker />
            <div ref={menuRef} className="relative">
              <button type="button" onClick={() => { setMenu(!menu); setOpen(false); }} aria-expanded={menu} aria-haspopup="menu"
                className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-white/5">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold text-white" style={{ background: 'linear-gradient(135deg,#3b82f6,#0ea5e9)' }}>
                  {initial}
                </span>
                <span className="hidden max-w-[10rem] truncate text-sm font-medium text-slate-200 sm:inline">{name}</span>
                <span className={`text-xs text-slate-400 transition ${menu ? 'rotate-180' : ''}`}>▾</span>
              </button>
              {menu && (
                <div className="absolute right-0 mt-2 w-72 overflow-hidden rounded-xl border shadow-2xl" style={{ background: 'var(--surface)' }} role="menu">
                  <div className="border-b px-4 py-3">
                    <p className="truncate text-sm font-semibold text-slate-100">{name}</p>
                    <span className="mt-1 inline-block rounded-md px-2 py-0.5 text-xs font-medium capitalize text-slate-300" style={{ background: 'var(--surface-3)' }}>
                      {role === 'admin' ? 'Platform admin' : role}
                    </span>
                  </div>
                  <div className="p-1.5">
                    <MenuLink href="/profile" onClick={() => setMenu(false)} icon="user" label="My profile" />
                    {!viewAs && <MenuLink href="/profile?tab=password" onClick={() => setMenu(false)} icon="lock" label="Change password" />}
                  </div>
                  {role === 'admin' && !viewAs && (
                    <div className="border-t p-1.5">
                      {master && <MenuLink href="/admin/test-accounts" onClick={() => setMenu(false)} icon="key" label="Test accounts" active={path.startsWith('/admin/test-accounts')} />}
                      <button type="button" role="menuitem" onClick={() => setOpen(!open)} aria-expanded={open}
                        className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm text-slate-200 hover:bg-white/5">
                        <span className="grid w-5 place-items-center text-slate-400"><Icon name="eye" size={16} /></span>
                        <span className="flex-1">View as</span>
                        <span className={`text-xs text-slate-400 transition ${open ? 'rotate-180' : ''}`}>▾</span>
                      </button>
                      {open && (
                        <div className="mb-1 ml-8 border-l pl-2">
                          <p className="px-2 pb-1 pt-1 text-xs text-slate-400">Your own test accounts. Only this tab switches.</p>
                          {VIEWS.map((v) => (
                            <button key={v.view} type="button" role="menuitem" disabled={busy} onClick={() => switchTo(v.view)}
                              className="block w-full rounded-lg px-2 py-1.5 text-left hover:bg-white/5">
                              <span className="block text-sm font-semibold text-slate-100">{v.label}</span>
                              <span className="block text-xs text-slate-400">{v.hint}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  <div className="border-t p-1.5">
                    {/* in a test account "Log out" takes you back to your admin account (as a real user's Log out looks) */}
                    <button type="button" role="menuitem" disabled={busy} onClick={viewAs ? backToAdmin : logout}
                      className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm text-slate-200 hover:bg-white/5">
                      <span className="grid w-5 place-items-center text-slate-400"><Icon name="logout" size={16} /></span>
                      <span>Log out</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>
      {viewAs && <TestKey busy={busy} current={currentView} onSwitch={switchTo} onBack={backToAdmin} admin={viewAs.adminName} />}
    </div>
  );
}

function MenuLink({ href, onClick, icon, label, active = false }: { href: string; onClick: () => void; icon: IconName; label: string; active?: boolean }) {
  return (
    <Link href={href} role="menuitem" onClick={onClick} aria-current={active ? 'page' : undefined}
      className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-white/5 ${active ? 'text-white' : 'text-slate-200'}`}
      style={active ? { background: 'var(--surface-3)' } : undefined}>
      <span className="grid w-5 place-items-center text-slate-400"><Icon name={icon} size={16} /></span>
      <span>{label}</span>
    </Link>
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
        style={{ background: 'var(--surface-2)' }}><Icon name="key" size={16} /></button>
    </div>
  );
}
