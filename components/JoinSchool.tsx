'use client';
// components/JoinSchool.tsx   — NEW file
// Students: find a school by its code (or name) and apply with name + student ID; a school admin approves (unless the
// school already listed their email). Teachers (account page): join with the code. Students see their schools here too.
import { useEffect, useState, type FormEvent } from 'react';

type School = { id: string; name: string; status: string; orgStatus: string; studentNo: string | null };

export default function JoinSchool({ asTeacher = false, formOnly = false, onJoined }: { asTeacher?: boolean; formOnly?: boolean; onJoined?: () => void }) {
  const [code, setCode] = useState('');
  const [studentNo, setStudentNo] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  // start with the account's name; the email is the account's (the verified part, it can't be changed here)
  useEffect(() => {
    if (asTeacher) return;
    let off = false;
    fetch('/api/me', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((me) => {
      if (off || !me) return;
      setName((n) => n || me.name || ''); setEmail(me.email ?? '');
      if (me.studentNo) setStudentNo((v) => v || me.studentNo); // from the profile
    }).catch(() => {});
    return () => { off = true; };
  }, [asTeacher]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [schools, setSchools] = useState<School[]>([]);
  const [tick, setTick] = useState(0);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ id: string; name: string; byCode?: boolean; myStatus?: string | null }[]>([]);
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const [searched, setSearched] = useState(false);

  // find a school by name (when you have no join code): the request then waits for a school admin,
  // unless your email is on the school's list (or, for students, on its email domain)
  useEffect(() => {
    if (formOnly || q.trim().length < 2) return;
    const t = setTimeout(() => {
      fetch(`/api/schools?q=${encodeURIComponent(q.trim())}`).then((r) => r.json()).then((d) => setFound(d.results ?? [])).catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [q, formOnly]);

  async function ask(orgId: string, name: string) {
    if (!asTeacher && (!name.trim() || !studentNo.trim())) { setMsg({ ok: false, text: 'Enter your name and student ID first' }); return; }
    setBusy(true);
    setMsg(null);
    const res = await fetch('/api/schools', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId, studentNo: asTeacher ? undefined : studentNo, name: asTeacher ? undefined : name.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    setMsg(res.ok ? { ok: true, text: data.message } : { ok: false, text: data.error ?? `Could not ask to join ${name}` });
    if (res.ok) { setQ(''); setFound([]); setPicked(null); setSearched(false); setTick((t) => t + 1); onJoined?.(); }
  }

  useEffect(() => {
    if (asTeacher) return; // the teacher account page lists schools itself
    fetch('/api/schools', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setSchools(d.schools ?? []))
      .catch(() => {});
  }, [asTeacher, tick]);

  async function join(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const res = await fetch('/api/schools', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, studentNo: asTeacher ? undefined : studentNo, name: asTeacher ? undefined : name.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    setMsg(res.ok ? { ok: true, text: data.message } : { ok: false, text: data.error ?? 'Could not join' });
    if (res.ok) { setCode(''); setTick((t) => t + 1); onJoined?.(); }
  }

  if (formOnly) {
    // 1) find the school by its code (or name)  2) pick it  3) apply with name + ID → a school admin approves
    const findNow = (e: FormEvent) => {
      e.preventDefault();
      if (q.trim().length < 2) return;
      fetch(`/api/schools?q=${encodeURIComponent(q.trim())}`).then((r) => r.json()).then((d) => { setFound(d.results ?? []); setSearched(true); }).catch(() => {});
    };
    return (
      <div className="space-y-3">
        {schools.length > 0 && (
          <ul className="space-y-1.5 text-sm">
            {schools.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2" style={{ background: 'var(--surface-2)' }}>
                <span>🏫 <b className="text-slate-100">{s.name}</b>{s.studentNo ? <span className="text-slate-400"> · {s.studentNo}</span> : null}</span>
                <span className={`badge ${s.status === 'active' ? 'badge-ok' : 'badge-warn'}`}>{s.status === 'active' ? 'member' : 'waiting for the school admin'}</span>
              </li>
            ))}
          </ul>
        )}
        {!picked ? (
          <>
            <form onSubmit={findNow} className="flex gap-2">
              <label className="search-field flex-1">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3 21h18M5 21V10l7-5 7 5v11" /><path d="M10 21v-5h4v5" /></svg>
                <input placeholder="School code (or school name)" value={q}
                  onChange={(e) => { setQ(e.target.value); setSearched(false); if (e.target.value.trim().length < 2) setFound([]); }} aria-label="School code or name" />
                <button disabled={q.trim().length < 2} className="search-field-go">Find</button>
              </label>
            </form>
            <p className="text-xs text-slate-400">Ask your school for its code. You apply, and a school admin approves you.</p>
            {found.length > 0 && (
              <ul className="divide-y overflow-hidden rounded-lg border text-sm">
                {found.map((o) => (
                  <li key={o.id} className="flex items-center justify-between gap-2 p-2.5">
                    <span>🏫 {o.name} {o.byCode && <span className="badge badge-info ml-1">code matches</span>}</span>
                    {o.myStatus === 'active' ? <span className="badge badge-ok">member</span>
                      : o.myStatus === 'pending' ? <span className="badge badge-warn">applied</span>
                      : <button onClick={() => { setPicked(o); setMsg(null); }} className="btn px-2.5 py-0.5 text-xs">Apply →</button>}
                  </li>
                ))}
              </ul>
            )}
            {searched && found.length === 0 && <p className="text-sm text-slate-400">No school found. Check the code with your school.</p>}
          </>
        ) : (
          <div className="space-y-2 rounded-lg border p-3" style={{ background: 'var(--surface-2)' }}>
            <div className="flex items-center justify-between gap-2">
              <b>Apply to {picked.name}</b>
              <button onClick={() => setPicked(null)} className="text-xs text-slate-400 hover:text-slate-200">← Other school</button>
            </div>
            <p className="text-xs text-slate-400">The school checks these against its own records. Use the email your school knows (often your school Gmail).</p>
            <label className="block"><span className="text-xs text-slate-400">Your name (as your school knows it)</span>
              <input className="auth-input mt-0.5" value={name} onChange={(e) => setName(e.target.value)} maxLength={255} required />
            </label>
            <label className="block"><span className="text-xs text-slate-400">Email (your account)</span>
              <input className="auth-input mt-0.5 opacity-70" value={email} readOnly aria-readonly="true" />
            </label>
            <label className="block"><span className="text-xs text-slate-400">Student ID</span>
              <input className="auth-input mt-0.5" value={studentNo} onChange={(e) => setStudentNo(e.target.value)} required maxLength={30} />
            </label>
            <button disabled={busy || !name.trim() || !studentNo.trim()} onClick={() => ask(picked.id, picked.name)} className="auth-button mt-1 w-auto px-5">
              {busy ? 'Sending…' : 'Send application'}
            </button>
          </div>
        )}
        {msg && <p className={`text-sm ${msg.ok ? 'text-green-400' : 'text-red-400'}`}>{msg.text}</p>}
      </div>
    );
  }

  return (
    <div className={asTeacher ? '' : 'rounded-lg border p-4'} style={asTeacher ? undefined : { background: 'var(--surface)' }}>
      {!asTeacher && <h2 className="mb-2 font-semibold">My schools</h2>}
      {!asTeacher && schools.length === 0 && <p className="mb-2 text-sm text-slate-400">Not in a school yet.</p>}
      {!asTeacher && schools.length > 0 && (
        <ul className="mb-3 space-y-1 text-sm">
          {schools.map((s) => (
            <li key={s.id}>
              <span className="flex flex-wrap items-center justify-between gap-2">
                <b className="text-slate-100">{s.name}</b>
                <span className={`badge ${s.status === 'active' ? 'badge-ok' : s.status === 'pending' ? 'badge-warn' : ''}`}>
                  {s.status === 'active' ? `member${s.studentNo ? ` · ${s.studentNo}` : ''}` : s.status === 'pending' ? 'waiting' : s.status}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={join} className="flex flex-wrap items-center gap-2">
        <input className="auth-input max-w-44 uppercase" placeholder="School join code" value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} required maxLength={12} aria-label="School join code" />
        {!asTeacher && (
          <input className="auth-input max-w-44" placeholder="Student ID" value={studentNo}
            onChange={(e) => setStudentNo(e.target.value)} required maxLength={30} aria-label="Student ID" />
        )}
        <button disabled={busy} className="auth-button max-w-40">{busy ? 'Joining…' : 'Join school'}</button>
      </form>
      <p className="mt-1 text-xs opacity-60">Get the code from your school. If your email is on the school&apos;s list, you are let in at once.</p>
      <div className="mt-3">
        <input className="auth-input max-w-72" placeholder="No code? Find your school by name" value={q}
          onChange={(e) => { setQ(e.target.value); if (e.target.value.trim().length < 2) setFound([]); }} aria-label="Find a school by name" />
        {found.length > 0 && (
          <ul className="mt-1 max-w-md divide-y rounded border text-sm">
            {found.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-2 p-2">
                <span>{o.name}</span>
                <button disabled={busy} onClick={() => ask(o.id, o.name)} className="rounded border px-2 py-0.5 text-xs">Ask to join</button>
              </li>
            ))}
          </ul>
        )}
        {q.trim().length >= 2 && found.length === 0 && <p className="mt-1 text-xs opacity-60">No school found with that name.</p>}
      </div>
      {msg && <p className={`mt-2 text-sm ${msg.ok ? 'text-green-500' : 'text-red-500'}`}>{msg.text}</p>}
    </div>
  );
}
