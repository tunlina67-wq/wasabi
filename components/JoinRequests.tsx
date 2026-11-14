'use client';
// components/JoinRequests.tsx  (on the teacher's course page)
import { useEffect, useState } from 'react';

type Request = { id: number; student_no: string; created_at: string; name: string; email: string };

export default function JoinRequests({ courseId, onAccepted }: { courseId: string; onAccepted?: () => void }) {
  const [requests, setRequests] = useState<Request[]>([]);
  const [error, setError] = useState('');

  async function load() {
    const res = await fetch(`/api/teacher/courses/${courseId}/requests`);
    if (res.ok) setRequests((await res.json()).requests);
  }
  useEffect(() => {
    load();
        const t = setInterval(load, 5000); // new requests show up while the page is open
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId]);

  async function decide(r: Request, action: 'accept' | 'reject') {
    if (action === 'reject' && !confirm(`Reject ${r.name} (${r.student_no})?`)) return;
    setError('');
    const res = await fetch(`/api/teacher/courses/${courseId}/requests`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: r.id, action }),
    });
    const d = await res.json();
    if (!res.ok) { setError(d.error ?? 'Could not save'); return; }
    setRequests(requests.filter((x) => x.id !== r.id));
    if (action === 'accept') onAccepted?.();
  }

  if (requests.length === 0 && !error) return null; // nothing waiting: show nothing

  return (
    <section className="mb-6 rounded-lg border border-amber-500 p-4">
      <h2 className="mb-1 text-lg font-semibold">Join requests ({requests.length})</h2>
      <p className="mb-2 text-xs opacity-70">Check the student ID and name match your class list before accepting.</p>
      {error && <p className="mb-2 text-sm text-red-500">{error}</p>}
      <ul className="divide-y text-sm">
        {requests.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>
              <b className="font-mono">{r.student_no}</b> · <b>{r.name}</b> <span className="opacity-60">{r.email}</span>
              <span className="ml-2 text-xs opacity-50">{new Date(r.created_at).toLocaleString()}</span>
            </span>
            <span className="flex gap-3">
              <button onClick={() => decide(r, 'accept')} className="auth-button px-3 py-0.5 text-sm">Accept</button>
              <button onClick={() => decide(r, 'reject')} className="text-red-500 underline">Reject</button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}