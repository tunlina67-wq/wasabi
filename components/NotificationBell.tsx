'use client';
// components/NotificationBell.tsx — the bell in the top bar. Tap it: the exams ahead with a live countdown (students),
// then every notification (All / Exams / Courses). New ones arrive by themselves (and by email).
import { useCallback, useEffect, useRef, useState } from 'react';
import Icon, { type IconName } from '@/components/Icon';
import Link from 'next/link';

type Note = { id: number; type: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string };
type Ahead = { id: string; title: string; code: string; school: string | null; startTime: string; endTime: string | null; durationMinutes: number; light: boolean };

const ICON: Record<string, IconName> = {
  exam_published: 'doc', exam_reminder_day: 'clock', exam_reminder_soon: 'hourglass', grade_sent: 'cap', grade_published: 'cap',
  course_accepted: 'checkCircle', course_rejected: 'xCircle', course_moved: 'move', course_removed: 'leave', section_changed: 'shuffle', course_assigned: 'book', auto_joined: 'users', school_invite: 'building', school_invite_yes: 'checkCircle', school_invite_no: 'xCircle', auto_section: 'shuffle', list_mismatch: 'warning', join_request: 'userPlus', exam_started: 'play', exam_ended: 'flag',
  school_accepted: 'building', school_rejected: 'xCircle', school_removed: 'leave',
};
const iconOf = (t: string): IconName => (t.startsWith('exam_time_') ? 'calendar' : ICON[t] ?? 'bell');
const isExamNote = (t: string) => t.startsWith('exam_') || t.startsWith('grade_');

function countdown(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600);
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0'), sec = String(s % 60).padStart(2, '0');
  if (d) return `${d} d ${String(h).padStart(2, '0')}:${m}:${sec}`;
  return h ? `${String(h).padStart(2, '0')}:${m}:${sec}` : `${m}:${sec}`;
}
function ago(iso: string, now: number) {
  const m = Math.round((now - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : new Date(iso).toLocaleDateString();
}
const when = (d: string) => new Date(d).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function NotificationBell({ role = 'student' }: { role?: string }) {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const [ahead, setAhead] = useState<Ahead[]>([]);
  const [tab, setTab] = useState<'all' | 'auto' | 'exams' | 'courses'>('all');
  const [now, setNow] = useState(() => Date.now());
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const r = await fetch('/api/notifications', { cache: 'no-store' }).catch(() => null);
    if (!r?.ok) return;
    const d = await r.json();
    setNotes(d.notifications ?? []); setAhead(d.ahead ?? []);
  }, []);
  useEffect(() => {
    load();
    const poll = setInterval(load, 30_000);
    return () => clearInterval(poll);
  }, [load]);
  // the countdown ticks only while the list is open
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [open]);
  // close on a tap outside or Escape
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  async function markRead(ids?: number[]) {
    await fetch('/api/notifications', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ids ? { ids } : {}) });
    const stamp = new Date().toISOString();
    setNotes((ns) => ns.map((n) => (!n.read_at && (!ids || ids.includes(n.id)) ? { ...n, read_at: stamp } : n)));
  }

  const unread = notes.filter((n) => !n.read_at).length;
  const isAuto = (t: string) => t === 'auto_joined' || t === 'auto_section' || t === 'list_mismatch';
  const groups = {
    all: notes,
    auto: notes.filter((n) => isAuto(n.type)),
    exams: notes.filter((n) => isExamNote(n.type)),
    courses: notes.filter((n) => !isExamNote(n.type) && !isAuto(n.type)),
  };
  const list = groups[tab];
  // teachers get their own tab for students who joined by themselves (matched the list, school students)
  const tabs: ['all' | 'auto' | 'exams' | 'courses', string, Note[]][] = role === 'teacher'
    ? [['all', 'All', groups.all], ['auto', 'Auto-join', groups.auto], ['exams', 'Exams', groups.exams], ['courses', 'Courses', groups.courses]]
    : [['all', 'All', groups.all], ['exams', 'Exams', groups.exams], ['courses', 'Courses', groups.courses]];

  return (
    <div className="relative" ref={box}>
      <button type="button" onClick={() => { setOpen(!open); setNow(Date.now()); if (!open) load(); }} aria-expanded={open}
        aria-label={`Notifications${unread ? `, ${unread} new` : ''}`} title="Notifications"
        className="relative grid h-9 w-9 place-items-center rounded-lg text-lg hover:bg-white/5">
        <Icon name="bell" size={19} />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-red-500 px-1 text-[11px] font-bold text-white">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed inset-x-2 top-16 z-50 overflow-hidden rounded-xl border shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-[380px]"
          style={{ background: 'var(--surface)' }} role="dialog" aria-label="Notifications">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <b>Notifications</b>
            {unread > 0 && <button onClick={() => markRead()} className="text-xs text-blue-300 hover:underline">Mark all read</button>}
          </div>
          <div className="max-h-[70vh] overflow-y-auto">
            {ahead.length > 0 && (
              <div className="border-b px-4 py-3">
                <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Exams ahead</p>
                <ul className="space-y-1">
                  {ahead.map((e) => {
                    const start = new Date(e.startTime).getTime();
                    const live = now >= start;
                    return (
                      <li key={e.id}>
                        <Link href={`/student/exams/${e.id}`} onClick={() => setOpen(false)}
                          className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 hover:bg-white/[0.04]">
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium text-slate-100">{e.title}</span>
                            <span className="block text-xs text-slate-400">{e.code}{e.school ? ` · ${e.school}` : ''} · {when(e.startTime)}</span>
                          </span>
                          <span className={`shrink-0 font-mono text-sm tabular-nums ${live ? 'text-green-300' : start - now < 3600_000 ? 'text-amber-300' : 'text-blue-300'}`}>
                            {live ? 'open now' : countdown(start - now)}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            <div className={`grid ${tabs.length === 4 ? 'grid-cols-4' : 'grid-cols-3'} gap-1 border-b p-1.5`} role="tablist">
              {tabs.map(([k, label, l]) => {
                const u = l.filter((n) => !n.read_at).length;
                return (
                  <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                    className={`rounded-md px-2 py-1.5 text-xs font-semibold ${tab === k ? 'bg-blue-500/15 text-slate-100' : 'text-slate-400 hover:text-slate-200'}`}>
                    {label}{u > 0 && <span className="ml-1 text-red-300">{u}</span>}
                  </button>
                );
              })}
            </div>
            {tab === 'auto' && groups.auto.some((n) => !n.read_at) && (
              <div className="flex justify-end border-b px-4 py-1.5">
                <button onClick={() => markRead(groups.auto.filter((n) => !n.read_at).map((n) => n.id))} className="text-xs text-blue-300 hover:underline">Mark these read</button>
              </div>
            )}
            {list.length === 0 ? <p className="p-4 text-sm text-slate-400">{tab === 'auto'
              ? 'No automatic joins yet. When a student matches your list (or is a school student), they join at once and show up here.'
              : 'Nothing here yet. News arrive here and by email.'}</p> : (
              <ul className="divide-y text-sm">
                {list.map((n) => {
                  const inner = (
                    <div className="flex gap-2.5">
                      <Icon name={iconOf(n.type)} size={16} className="mt-0.5 text-slate-400" />
                      <span className="min-w-0 flex-1">
                        <span className={`block ${n.read_at ? 'text-slate-300' : 'font-semibold text-slate-100'}`}>{n.title}</span>
                        {n.body && <span className="block text-xs text-slate-400">{n.body}</span>}
                        <span className="block text-[11px] text-slate-500">{ago(n.created_at, now)}</span>
                      </span>
                      {!n.read_at && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-blue-500" aria-label="unread" />}
                    </div>
                  );
                  const touch = () => { if (!n.read_at) markRead([n.id]); };
                  return (
                    <li key={n.id} className={n.read_at ? '' : 'bg-blue-500/[0.06]'}>
                      {n.link
                        ? <Link href={n.link} onClick={() => { touch(); setOpen(false); }} className="block px-4 py-2.5 hover:bg-white/[0.03]">{inner}</Link>
                        : <button onClick={touch} className="block w-full px-4 py-2.5 text-left hover:bg-white/[0.03]">{inner}</button>}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
