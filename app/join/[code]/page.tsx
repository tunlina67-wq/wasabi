'use client';
// app/join/[code]/page.tsx   — NEW file   (public)
// What a course invite link opens. Anyone can see the course and its teacher; a logged-in student can join from here.
// Not logged in → log in or sign up, then come straight back here.
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';

type Info = {
  open: boolean;
  course: { code: string; name: string; description: string | null };
  teacher: { name: string; profile: boolean; code: string | null; via: string };
  school: string | null; batch: string | null; section: string | null;
  sections?: { id: string; name: string }[]; // a link for all sections: choose one
  approval: 'none' | 'list' | 'members';
  me: null | { role: string; member: boolean; request: string | null };
};

export default function JoinPage() {
  const { code } = useParams<{ code: string }>();
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [studentNo, setStudentNo] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [name, setName] = useState('');
  // start with the account's name and student ID (if signed in); the student can change them for this course
  useEffect(() => {
    let off = false;
    fetch('/api/me', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((me) => {
      if (off || !me) return;
      if (me.name) setName((n) => n || me.name);
      if (me.studentNo) setStudentNo((v) => v || me.studentNo); // from the profile
    }).catch(() => {});
    return () => { off = true; };
  }, []);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/public/join/${encodeURIComponent(code)}`, { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (r.ok) setInfo(d); else setError(d.error ?? 'This link does not work');
  }, [code]);
  useEffect(() => { load(); }, [load]);

  async function join() {
    if (!name.trim()) { setResult({ ok: false, text: 'Enter your name.' }); return; }
    if (!studentNo.trim()) { setResult({ ok: false, text: 'Enter your student ID.' }); return; }
    if ((info?.sections?.length ?? 0) > 1 && !sectionId) { setResult({ ok: false, text: 'Choose your section.' }); return; }
    setBusy(true);
    setResult(null);
    const r = await fetch(`/api/public/join/${encodeURIComponent(code)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name.trim(), studentNo, sectionId: sectionId || null }),
    });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    setResult(r.ok ? { ok: true, text: d.message } : { ok: false, text: d.error ?? 'Could not join' });
    if (r.ok) load();
  }

  const back = `/join/${code}`;
  return (
    <main className="min-h-screen bg-gray-950 px-4 py-12 text-gray-100">
      <div className="mx-auto max-w-xl">
        <Link href="/" className="auth-link text-sm">← WASABI</Link>
        {error && <p className="mt-6 rounded-xl bg-gray-900 p-6 text-red-400">{error}</p>}
        {!info && !error && <p className="mt-6 opacity-70">Loading…</p>}
        {info && (
          <div className="mt-6 rounded-xl bg-gray-900 p-6">
            <p className="text-sm text-gray-400">{info.school ? `${info.school} · ` : ''}Course invitation</p>
            <h1 className="mt-1 text-2xl font-bold text-white">{info.course.code} – {info.course.name}</h1>
            <p className="mt-1 text-sm text-gray-300">
              Teacher:{' '}
              {info.teacher.profile && info.teacher.code ? <Link href={`/t/${encodeURIComponent(info.teacher.code)}?via=${info.teacher.via}`} className="auth-link">{info.teacher.name}</Link> : info.teacher.name}
              {info.batch && <> · {info.batch}</>}{info.section && <> · section {info.section}</>}
            </p>
            {info.course.description && <p className="mt-3 text-gray-300">{info.course.description}</p>}

            <div className="mt-6 border-t border-gray-800 pt-4">
              {!info.open && <p className="text-amber-400">This link is closed. Ask your teacher for a new one.</p>}

              {info.open && !info.me && (
                <>
                  <p className="text-sm text-gray-300">Log in or create a free student account to join.</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Link href={`/login?next=${encodeURIComponent(back)}`} className="auth-button w-auto px-5">Log in</Link>
                    <Link href={`/signup?role=student&next=${encodeURIComponent(back)}`} className="rounded-lg border border-gray-600 px-5 py-2">Sign up as a student</Link>
                  </div>
                </>
              )}

              {info.open && info.me && info.me.role !== 'student' && (
                <p className="text-sm text-gray-300">You are logged in with a {info.me.role} account. Students join with a student account.</p>
              )}

              {info.open && info.me?.role === 'student' && (
                info.me.member ? <p className="text-green-400">You are in this course. <Link href="/student/dashboard" className="auth-link">Go to my exams →</Link></p>
                : info.me.request === 'pending' ? <p className="text-amber-400">Your request is waiting for the teacher.</p>
                : (
                  <div className="space-y-3">
                    <p className="text-sm text-gray-300">
                      {info.approval === 'members' ? `Students of ${info.school} are let in at once.`
                        : info.approval === 'list' ? 'If your teacher listed your email, name (and student ID) for this section, you are let in at once; otherwise the teacher approves you.'
                        : 'The teacher approves every request.'}
                      {info.school && ` Only students of ${info.school} can join.`}
                    </p>
                    {(info.sections?.length ?? 0) > 1 && (
                      <label className="block text-sm text-gray-300">Your section
                        <select className="auth-input" value={sectionId} onChange={(e) => setSectionId(e.target.value)} required>
                          <option value="">Choose your section…</option>
                          {info.sections!.map((x) => <option key={x.id} value={x.id}>Section {x.name}</option>)}
                        </select>
                      </label>
                    )}
                    <label className="block text-sm text-gray-300">Your name (as your teacher knows it)
                      <input className="auth-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={255} required />
                    </label>
                    <label className="block text-sm text-gray-300">Student ID <span className="text-red-400">*</span>
                      <input className="auth-input" value={studentNo} onChange={(e) => setStudentNo(e.target.value)} maxLength={30} required />
                    </label>
                    <button disabled={busy} onClick={join} className="auth-button">{busy ? 'Joining…' : 'Join this course'}</button>
                  </div>
                )
              )}
              {result && <p className={`mt-3 text-sm ${result.ok ? 'text-green-400' : 'text-red-400'}`}>{result.text}</p>}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
