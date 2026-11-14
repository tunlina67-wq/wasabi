'use client';
// components/JoinCourse.tsx  (on the student dashboard)
import { useEffect, useState } from 'react';

type Course = {
  id: string; code: string; name: string; semester: string; teacher_name: string;
  state: 'member' | 'pending' | 'accepted' | 'rejected' | null;
};

const STATE_LABEL: Record<string, { text: string; cls: string }> = {
  member: { text: 'Joined', cls: 'border-green-500 text-green-500' },
  accepted: { text: 'Joined', cls: 'border-green-500 text-green-500' },
  pending: { text: 'Waiting for teacher', cls: 'border-amber-500 text-amber-500' },
  rejected: { text: 'Not accepted', cls: 'border-red-500 text-red-500' },
};

export default function JoinCourse() {
  const [mine, setMine] = useState<Course[]>([]);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Course[]>([]);
  const [studentNo, setStudentNo] = useState('');
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  async function loadMine() {
    const res = await fetch('/api/student/courses');
    if (res.ok) setMine((await res.json()).courses);
  }
  useEffect(() => {
    loadMine();
    const t = setInterval(loadMine, 5000); // "Waiting for teacher" turns into "Joined" by itself
    return () => clearInterval(t);
  }, []);

  // search while typing, 300 ms after the last key
  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return; }
    const t = setTimeout(async () => {
      const res = await fetch(`/api/student/courses?q=${encodeURIComponent(q.trim())}`);
      if (res.ok) setFound((await res.json()).courses);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  async function ask(c: Course) {
    setError(''); setMsg('');
    if (!studentNo.trim()) { setError('Enter your student ID first, so your teacher can recognise you'); return; }
    const res = await fetch('/api/student/courses', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courseId: c.id, studentNo }),
    });
    const d = await res.json();
    if (!res.ok) { setError(d.error ?? 'Could not send the request'); return; }
    setMsg(`Request sent to ${c.teacher_name} for ${c.code}.`);
    setFound(found.map((f) => (f.id === c.id ? { ...f, state: 'pending' } : f)));
    loadMine();
  }

  const badge = (s: Course['state']) => s && STATE_LABEL[s] && (
    <span className={`rounded-full border px-2 py-0.5 text-xs ${STATE_LABEL[s].cls}`}>{STATE_LABEL[s].text}</span>
  );

  return (
    <section className="mb-8 rounded-lg border p-4">
      <h2 className="mb-2 text-lg font-semibold">My courses</h2>
      {mine.length === 0 ? <p className="mb-3 text-sm opacity-70">You are not in any course yet. Find yours below.</p> : (
        <ul className="mb-4 divide-y text-sm">
          {mine.map((c) => (
            <li key={c.id} className="flex items-center justify-between py-1.5">
              <span><b>{c.code}</b> – {c.name} <span className="opacity-60">({c.semester}) · {c.teacher_name}</span></span>
              {badge(c.state)}
            </li>
          ))}
        </ul>
      )}

      <h3 className="mb-2 font-semibold">Join a course</h3>
      <div className="mb-2 grid gap-2 sm:grid-cols-2">
        <input className="auth-input" placeholder="Course code or name, e.g. CS101" value={q} onChange={(e) => setQ(e.target.value)} />
        <input className="auth-input" placeholder="Your student ID, e.g. 6708375" value={studentNo}
          onChange={(e) => setStudentNo(e.target.value)} maxLength={30} />
      </div>
      {error && <p className="mb-2 text-sm text-red-500">{error}</p>}
      {msg && <p className="mb-2 text-sm text-green-500">{msg}</p>}

      {q.trim().length >= 2 && (
        found.length === 0 ? <p className="text-sm opacity-70">No course found.</p> : (
          <ul className="divide-y rounded border text-sm">
            {found.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 p-2">
                <span><b>{c.code}</b> – {c.name} <span className="opacity-60">({c.semester}) · {c.teacher_name}</span></span>
                {c.state === 'member' || c.state === 'pending' ? badge(c.state) : (
                  <button onClick={() => ask(c)} className="auth-button shrink-0 px-3 py-0.5 text-sm">
                    {c.state === 'rejected' ? 'Ask again' : 'Ask to join'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )
      )}
    </section>
  );
}