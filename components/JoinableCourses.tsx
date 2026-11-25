'use client';
// components/JoinableCourses.tsx
// A student's list of courses to join (search results, a teacher's courses): pick the section, then Join.
// Joined at once only when this term's student list has them in that section; otherwise the teacher decides.
import { useEffect, useState } from 'react';

export type JoinableCourse = {
  id: string; code: string; name: string; semester?: string | null; teacher_name?: string; school_name?: string | null;
  state: 'member' | 'pending' | 'accepted' | 'rejected' | null;
  sections?: { id: string; name: string }[];
};

const STATE: Record<string, { text: string; cls: string }> = {
  member: { text: 'Joined', cls: 'badge-ok' },
  accepted: { text: 'Joined', cls: 'badge-ok' },
  pending: { text: 'Waiting for teacher', cls: 'badge-warn' },
  rejected: { text: 'Not accepted', cls: 'badge-bad' },
};

export default function JoinableCourses({ courses, onJoined, onAsked, showTeacher = true }: {
  courses: JoinableCourse[]; onJoined?: () => void; onAsked?: (courseId: string, status: 'joined' | 'pending') => void; showTeacher?: boolean;
}) {
  const [studentNo, setStudentNo] = useState('');
  const [name, setName] = useState('');
  // start with the account's name and student ID (profile); the student can change them for this course
  useEffect(() => {
    let off = false;
    fetch('/api/me', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((me) => {
      if (off || !me) return;
      if (me.name) setName((n) => n || me.name);
      if (me.studentNo) setStudentNo((v) => v || me.studentNo); // from the profile
    }).catch(() => {});
    return () => { off = true; };
  }, []);
  const [section, setSection] = useState<Record<string, string>>({});
  const [state, setState] = useState<Record<string, JoinableCourse['state']>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function join(c: JoinableCourse) {
    const secs = c.sections ?? [];
    const sid = secs.length === 1 ? secs[0].id : section[c.id] ?? '';
    if (secs.length > 1 && !sid) { setMsg({ ok: false, text: `Choose your section of ${c.code} first.` }); return; }
    if (!name.trim()) { setMsg({ ok: false, text: 'Enter your name.' }); return; }
    if (!studentNo.trim()) { setMsg({ ok: false, text: 'Enter your student ID.' }); return; }
    setBusy(c.id); setMsg(null);
    try {
      const res = await fetch('/api/student/courses', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ courseId: c.id, name: name.trim(), studentNo, sectionId: sid || null }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setMsg({ ok: false, text: d.error ?? 'Could not send the request' }); return; }
      setMsg({ ok: true, text: d.message ?? `Request sent for ${c.code}.` });
      setState((s) => ({ ...s, [c.id]: d.status === 'joined' ? 'member' : 'pending' }));
      onAsked?.(c.id, d.status === 'joined' ? 'joined' : 'pending');
      onJoined?.();
    } catch { setMsg({ ok: false, text: 'Could not reach the server' }); }
    finally { setBusy(null); }
  }

  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block"><span className="text-xs text-slate-400">Your name (as your teacher knows it)</span>
          <input className="auth-input mt-0.5" value={name} onChange={(e) => setName(e.target.value)} maxLength={255} required />
        </label>
        <label className="block"><span className="text-xs text-slate-400">Student ID <span className="text-red-400">*</span></span>
          <input className="auth-input mt-0.5" value={studentNo} onChange={(e) => setStudentNo(e.target.value)} maxLength={30} required />
        </label>
      </div>
      {msg && <p className={`text-sm ${msg.ok ? 'text-green-400' : 'text-red-400'}`}>{msg.text}</p>}
      <ul className="divide-y overflow-hidden rounded-lg border text-sm">
        {courses.map((c) => {
          const st = state[c.id] ?? c.state;
          const done = st === 'member' || st === 'accepted' || st === 'pending';
          const secs = c.sections ?? [];
          return (
            <li key={c.id} className="space-y-2 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0"><b>{c.code}</b> · {c.name}
                  {(showTeacher || c.school_name || c.semester) && (
                    <span className="block text-xs text-slate-400">{[showTeacher && c.teacher_name, c.school_name, c.semester].filter(Boolean).join(' · ')}</span>
                  )}
                </span>
                {done && st ? <span className={`badge shrink-0 ${STATE[st].cls}`}>{STATE[st].text}</span> : null}
              </div>
              {!done && (
                <div className="flex gap-2">
                  {secs.length > 1 && (
                    <select className="auth-input mt-0 flex-1 py-1.5 text-sm" value={section[c.id] ?? ''} onChange={(e) => setSection({ ...section, [c.id]: e.target.value })} aria-label={`Section of ${c.code}`}>
                      <option value="">Choose your section…</option>
                      {secs.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}
                    </select>
                  )}
                  {secs.length === 1 && (
                    <span className="self-center text-xs text-slate-400" title="The teacher made only this section. If yours is missing, ask your teacher to add it.">
                      <span className="badge">Section {secs[0].name}</span> the only section
                    </span>
                  )}
                  <button onClick={() => join(c)} disabled={busy === c.id} className="btn btn-primary ml-auto shrink-0 px-3 py-1 text-xs">
                    {busy === c.id ? 'Sending…' : st === 'rejected' ? 'Ask again' : 'Join'}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
