'use client';
// components/JoinCourse.tsx  (student dashboard)
//   <JoinCourse view="mine" />      → the courses I am in, as cards
//   <JoinCourse view="requests" />  → my join requests: waiting for the teacher, or not accepted (cancel / ask again)
//   <JoinCourse view="join" />  → find a course (by its code / name, or by the teacher's ID) and ask to join
//                                  (an invite link from the teacher is the easiest way)
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import JoinableCourses, { type JoinableCourse } from '@/components/JoinableCourses';

type Course = {
  id: string; code: string; name: string; semester: string; teacher_name: string; school_name?: string | null;
  state: 'member' | 'pending' | 'accepted' | 'rejected' | null;
  requested_at?: string | null; decided_at?: string | null; request_section?: string | null;
  org_id?: string | null; term?: string | null; section?: string | null;
};

const STATE: Record<string, { text: string; cls: string }> = {
  member: { text: 'Joined', cls: 'badge-ok' },
  accepted: { text: 'Joined', cls: 'badge-ok' },
  pending: { text: 'Waiting for teacher', cls: 'badge-warn' },
  rejected: { text: 'Not accepted', cls: 'badge-bad' },
};
// for the "mine" cards: what is next in the course, and how many of its exams are done (from the dashboard)
// what the dashboard needs to show one course on its own
export type OpenCourse = { id: string; code: string; name: string; teacher: string | null; term: string | null; section: string | null; hue: number };
export type CourseStats = { upcoming: number; done: number; next: { title: string; when: string } | null };
// a steady colour per course, from its code
const hueOf = (code: string) => [...code].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

const badge = (st: Course['state']) => (st && STATE[st] ? <span className={`badge ${STATE[st].cls}`}>{STATE[st].text}</span> : null);

// space: show only personal courses ('personal') or one school's (its id); none = all
// findBy: fix the join view to one way of finding (course search / teacher ID); then its own switch is hidden
export default function JoinCourse({ view, refreshKey = 0, onJoined, space, findBy, stats, onOpen }: { view: 'mine' | 'requests' | 'join'; refreshKey?: number; onJoined?: () => void; space?: string; findBy?: 'course' | 'teacher'; stats?: Record<string, CourseStats>; onOpen?: (c: OpenCourse) => void }) {
  const inSpace = (c: Course) => !space || (space === 'personal' ? !c.org_id : c.org_id === space);
  const [mine, setMine] = useState<Course[] | null>(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<JoinableCourse[]>([]);
  const [byOwn, setBy] = useState<'course' | 'teacher'>('course');   // search by course, or by the teacher's ID
  const by = findBy ?? byOwn;
  const [tcode, setTcode] = useState('');
  const [teacher, setTeacher] = useState<{ name: string; code: string; verified: boolean } | null>(null);
  const [tError, setTError] = useState('');
  const joinedRef = useRef(onJoined);
  useEffect(() => { joinedRef.current = onJoined; });
  const [waitingFor, setWaitingFor] = useState<string[]>([]); // courses asked from this search, still waiting
  const [answered, setAnswered] = useState<string | null>(null);
  const resetSearch = useCallback(() => {
    setQ(''); setFound([]); setTcode(''); setTeacher(null); setTError(''); setWaitingFor([]);
  }, []);
  useEffect(() => {
    if (view !== 'join' || !waitingFor.length) return;
    const t = setInterval(async () => {
      const res = await fetch('/api/student/courses', { cache: 'no-store' });
      if (!res.ok) return;
      const list: Course[] = (await res.json()).courses;
      const done = waitingFor.map((id) => list.find((c) => c.id === id) ?? { id, code: '', state: null } as unknown as Course)
        .filter((c) => c.state !== 'pending');
      if (!done.length) return;
      const c = done[0];
      setAnswered(c.state === 'member' || c.state === 'accepted' ? `✓ You were accepted into ${c.code}.`
        : c.state === 'rejected' ? `Your request for ${c.code} was not accepted: see My requests and your 🔔 notifications. You can search and ask again.`
        : 'Your request was cancelled. You can search and ask again.');
      resetSearch();
      joinedRef.current?.();
    }, 10000);
    return () => clearInterval(t);
  }, [view, waitingFor, resetSearch]);

  const loadMine = useCallback(async () => {
    const res = await fetch('/api/student/courses', { cache: 'no-store' });
    if (res.ok) setMine((await res.json()).courses);
  }, []);
  useEffect(() => {
    if (view !== 'mine' && view !== 'requests') return;
    loadMine();
    const t = setInterval(loadMine, 10000); // "Waiting for teacher" turns into "Joined" by itself
    return () => clearInterval(t);
  }, [view, loadMine, refreshKey]);

  // search while typing, 300 ms after the last key
  useEffect(() => {
    if (view !== 'join' || q.trim().length < 2) return;
    const t = setTimeout(async () => {
      const res = await fetch(`/api/student/courses?q=${encodeURIComponent(q.trim())}`);
      if (res.ok) setFound((await res.json()).courses);
    }, 300);
    return () => clearTimeout(t);
  }, [view, q]);

  // look the teacher up once the ID is complete (T-XXXXXX)
  useEffect(() => {
    if (view !== 'join' || by !== 'teacher') return;
    const clean = tcode.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^T(?=.{6}$)/, '');
    if (clean.length !== 6) return;
    const t = setTimeout(async () => {
      const res = await fetch(`/api/student/teachers?code=${encodeURIComponent(clean)}`);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setTeacher(null); setFound([]); setTError(d.error ?? 'Not found'); return; }
      setTError(''); setTeacher(d.teacher); setFound(d.courses);
    }, 300);
    return () => clearTimeout(t);
  }, [view, by, tcode]);

  if (view === 'requests') {
    const reqs = (mine ?? []).filter((c) => (c.state === 'pending' || c.state === 'rejected') && inSpace(c));
    if (!reqs.length) return null; // nothing waiting: the section hides
    const cancel = async (c: Course) => {
      if (c.state === 'pending' && !confirm(`Cancel your request to join ${c.code}?`)) return;
      const r = await fetch('/api/student/courses', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ courseId: c.id }) });
      if (r.ok) { loadMine(); onJoined?.(); } else alert((await r.json().catch(() => ({}))).error ?? 'Could not cancel');
    };
    return (
      <section>
        <h2 className="mb-3 text-lg font-semibold">My requests <span className="badge ml-1">{reqs.length}</span></h2>
        <ul className="divide-y overflow-hidden rounded-xl border" style={{ background: 'var(--surface)' }}>
          {reqs.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <span className="min-w-0">
                <b className="text-slate-100">{c.code}</b> · {c.name}
                <span className="block text-xs text-slate-400">
                  {[c.teacher_name, c.request_section && `section ${c.request_section}`,
                    c.state === 'pending' && c.requested_at && `asked ${new Date(c.requested_at).toLocaleDateString()}`,
                    c.state === 'rejected' && c.decided_at && `answered ${new Date(c.decided_at).toLocaleDateString()}`].filter(Boolean).join(' · ')}
                </span>
              </span>
              <span className="flex items-center gap-2">
                {badge(c.state)}
                <button onClick={() => cancel(c)} className="btn px-2.5 py-1 text-xs">{c.state === 'pending' ? 'Cancel request' : 'Remove'}</button>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-1.5 text-xs text-slate-500">Not accepted by mistake? Remove it, then ask again from Join (check your name, student ID and section).</p>
      </section>
    );
  }

  if (view === 'mine') {
    if (mine === null) return <p className="text-sm text-slate-400">Loading…</p>;
    const joined = mine.filter((c) => (c.state === 'member' || c.state === 'accepted') && inSpace(c));
    if (joined.length === 0) return (
      <p className="rounded-xl border border-dashed p-6 text-center text-sm text-slate-400">
        {mine.some((c) => c.state === 'pending' && inSpace(c))
          ? 'Not in a course yet: your request is waiting for the teacher (see My requests below).'
          : 'You are not in any course yet. Open your teacher’s invite link, or use “Join” on the right.'}
      </p>
    );
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        {joined.map((c, i) => {
          const st = stats?.[c.id];
          return (
            <article key={c.id} className={`course-card ${onOpen ? 'cursor-pointer' : ''}`} style={{ '--h': hueOf(c.code), '--i': i } as React.CSSProperties}
              {...(onOpen ? {
                role: 'button', tabIndex: 0, 'aria-label': `Open ${c.code} – ${c.name}`,
                onClick: () => onOpen({ id: c.id, code: c.code, name: c.name, teacher: c.teacher_name || null, term: c.term ?? null, section: c.section ?? null, hue: hueOf(c.code) }),
                onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); (e.currentTarget as HTMLElement).click(); } },
              } : {})}>
              {/* the coloured top: the course code, big */}
              <div className="course-card-top">
                <span className="course-card-mark" aria-hidden>{c.code}</span>
                <span className="relative flex items-start justify-between gap-2">
                  <span className="course-card-code">{c.code}</span>
                  <span className="flex flex-wrap justify-end gap-1">
                    {c.term && <span className="course-chip">{c.term}</span>}
                    {c.section && <span className="course-chip">Section {c.section}</span>}
                  </span>
                </span>
                <h3 className="relative mt-3 text-lg font-bold leading-snug text-white">{c.name}</h3>
              </div>
              <div className="px-5 pb-4 pt-3">
                <p className="flex items-center gap-2 text-sm text-slate-300">
                  <span className="course-avatar" aria-hidden>{initials(c.teacher_name || '?')}</span>
                  <span className="min-w-0 truncate">{c.teacher_name}{c.school_name ? <span className="text-slate-500"> · {c.school_name}</span> : null}</span>
                </p>
                {st && (
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t pt-3 text-xs text-slate-400" style={{ borderColor: 'var(--line)' }}>
                    {st.next
                      ? <span className="min-w-0 truncate">⏭ Next: <b className="text-slate-200">{st.next.title}</b> · {st.next.when}</span>
                      : <span>No exam coming up</span>}
                    <span className="ml-auto shrink-0">{st.done} done{onOpen && <span className="ml-2 text-blue-300">Open →</span>}</span>
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {answered && (
        <p className="flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-sm text-slate-200" style={{ background: 'var(--surface-2)' }}>
          <span>{answered}</span>
          <button onClick={() => setAnswered(null)} className="text-slate-400 hover:text-slate-200" aria-label="Hide">✕</button>
        </p>
      )}
      {/* (with findBy the page already says how to join: only the teacher-ID hint is kept) */}
      {(by === 'teacher' || !findBy) && <p className="text-xs text-slate-400">{by === 'teacher' ? 'Type the teacher ID your teacher gave you (for example T-7K3Q9M) to see their courses.' : 'Got an invite link from your teacher? Just open it. Otherwise find the course by its code or name.'}</p>}
      {!findBy && <div className="seg" role="group" aria-label="Find by">
        <button type="button" aria-pressed={by === 'course'} onClick={() => { setBy('course'); setFound([]); setTeacher(null); }}>Course</button>
        <button type="button" aria-pressed={by === 'teacher'} onClick={() => { setBy('teacher'); setFound([]); setQ(''); }}>Teacher ID</button>
      </div>}
      {by === 'course' ? (
        <label className="search-field">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input placeholder="Course code or name, e.g. CS101" value={q} onChange={(e) => { setQ(e.target.value); setAnswered(null); if (e.target.value.trim().length < 2) setFound([]); }} aria-label="Find a course" />
          {q && <button type="button" className="search-field-clear" aria-label="Clear" onClick={() => { setQ(''); setFound([]); }}>✕</button>}
        </label>
      ) : (
        <>
          <label className="search-field">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="12" r="2.5" /><path d="M14 10h4M14 14h3" /></svg>
            <input className="font-mono uppercase tracking-wider" placeholder="Teacher ID, e.g. T-7K3Q9M" value={tcode} maxLength={10}
              onChange={(e) => { setTcode(e.target.value); setTeacher(null); setFound([]); setTError(''); }} aria-label="Teacher ID" />
          </label>
          {tError && <p className="text-sm text-amber-300">{tError}</p>}
          {teacher && (
            <p className="text-sm">
              <Link href={`/t/${encodeURIComponent(teacher.code)}`} className="font-semibold text-slate-100 underline decoration-slate-500 underline-offset-2 hover:text-blue-300"
                title="Open the teacher's profile">{teacher.name} →</Link>
              {teacher.verified && <span className="badge badge-ok ml-1.5">✓ verified teacher</span>}
              <span className="block text-xs text-slate-400">{found.length ? 'Their open courses:' : 'No course of theirs is open for joining right now.'}</span></p>
          )}
        </>
      )}
      {((by === 'course' && q.trim().length >= 2) || (by === 'teacher' && teacher && found.length > 0)) && (
        found.length === 0
          ? <p className="text-sm text-slate-400">No course found.</p>
          : <JoinableCourses courses={found} onJoined={onJoined} showTeacher={by === 'course'}
              onAsked={(id, st) => { if (st === 'pending') setWaitingFor((w) => [...new Set([...w, id])]); }} />
      )}
    </div>
  );
}
