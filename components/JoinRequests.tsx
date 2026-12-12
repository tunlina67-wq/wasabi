'use client';
// components/JoinRequests.tsx  (on the teacher's course page)
// Each request shows how it compares with the course's student list: students who fully match (email + name + ID)
// join by themselves, so what waits here is "not on the list" or "on the list but something differs".
import { useEffect, useState } from 'react';

type Check = { listed: boolean; nameOk: boolean; idOk: boolean; sectionOk?: boolean; listName: string | null; listNo: string | null; listSection?: string | null; match: boolean };
type Request = {
  id: number; student_no: string; created_at: string; name: string; account_name?: string; email: string;
  section_name?: string | null; batch_name?: string | null; check?: Check; sameIdAs?: string[];
};

function CheckBadge({ c, hasList }: { c?: Check; hasList: boolean }) {
  if (!c || !hasList) return null;
  if (!c.listed) return <span className="badge">Not on this term’s list</span>;
  if (c.match) return <span className="badge badge-ok">✓ Matches your list</span>;
  return (
    <span className="badge badge-warn" title="The email is on your list, but this differs">
      On your list, but {[
        !c.nameOk && `name differs (list: “${c.listName}”)`,
        !c.idOk && `student ID differs (list: ${c.listNo})`,
        c.sectionOk === false && `asked for another section (list: section ${c.listSection ?? '?'})`,
      ].filter(Boolean).join(' and ')}
    </span>
  );
}

// always: also show the empty state and a search (the Students tab's "Join requests" part); otherwise only when someone waits
export default function JoinRequests({ courseId, onAccepted, always = false }: { courseId: string; onAccepted?: () => void; always?: boolean }) {
  const [q, setQ] = useState('');
  const [requests, setRequests] = useState<Request[]>([]);
  const [hasList, setHasList] = useState(false);
  const [error, setError] = useState('');

  async function load() {
    const res = await fetch(`/api/teacher/courses/${courseId}/requests`);
    if (res.ok) { const d = await res.json(); setRequests(d.requests); setHasList(Boolean(d.hasList)); }
  }
  useEffect(() => {
    load();
    const t = setInterval(load, 5000); // new requests show up while the page is open
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId]);

  async function decide(r: Request, action: 'accept' | 'reject') {
    if (action === 'reject' && !confirm(`Reject ${r.name}${r.student_no ? ` (${r.student_no})` : ''}?`)) return;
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

  if (requests.length === 0 && !error && !always) return null; // nothing waiting: show nothing
  const shown = requests.filter((r) => `${r.name} ${r.account_name ?? ''} ${r.email} ${r.student_no}`.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <section className={`rounded-xl border p-4 ${requests.length ? 'border-amber-500/60' : ''}`} style={{ background: 'var(--surface)' }}>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Join requests ({requests.length})</h2>
        {requests.length > 0 && (
          <label className="search-field max-w-xs">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input placeholder="Search name, email or ID" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search join requests" />
          </label>
        )}
      </div>
      <p className="mb-2 text-xs text-slate-400">
        {hasList
          ? 'Students who match your list (email, name and student ID) join by themselves. These need you: check them, then accept or reject.'
          : 'Check the student ID and name before accepting. Tip: upload a student list and matching students join by themselves.'}
      </p>
      {error && <p className="mb-2 text-sm text-red-400">{error}</p>}
      {requests.length === 0 && <p className="py-4 text-center text-sm text-slate-400">✓ Nobody is waiting. New requests show up here by themselves (and in your notifications).</p>}
      {requests.length > 0 && shown.length === 0 && <p className="py-3 text-sm text-slate-400">No request matches.</p>}
      <ul className="divide-y text-sm">
        {shown.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <span className="min-w-0">
              <b className="text-slate-100">{r.name}</b> <span className="text-slate-400">{r.email}</span>
              {r.account_name && r.account_name !== r.name && <span className="ml-1 text-xs text-slate-500">(account name: {r.account_name})</span>}
              <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="badge font-mono">{r.student_no ? `ID ${r.student_no}` : 'no student ID'}</span>
                {!!r.sameIdAs?.length && <span className="badge badge-bad" title="In one course and term a student ID belongs to one student: only one of them can be accepted">same ID as {r.sameIdAs.join(', ')} this term</span>}
                <CheckBadge c={r.check} hasList={hasList} />
                {(r.batch_name || r.section_name) && <span className="badge">{[r.batch_name, r.section_name && `section ${r.section_name}`].filter(Boolean).join(' · ')}</span>}
                <span className="text-slate-500">{new Date(r.created_at).toLocaleString()}</span>
              </span>
            </span>
            <span className="flex gap-2">
              <button onClick={() => decide(r, 'accept')} className="auth-button mt-0 w-auto px-3 py-1 text-sm">{r.check?.listed && r.check.nameOk && r.check.idOk && r.check.sectionOk === false ? `Accept into section ${r.check.listSection ?? '?'}` : r.check?.listed && !r.check.match ? 'Accept anyway' : 'Accept'}</button>
              <button onClick={() => decide(r, 'reject')} className="btn btn-danger px-3 py-1 text-sm">Reject</button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
