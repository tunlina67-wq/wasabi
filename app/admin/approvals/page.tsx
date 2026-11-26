'use client';
// app/admin/approvals/page.tsx   (platform admins)
// Teacher accounts to approve: each request with the teacher's CV (and certificate), approve or reject with a reason.
// A teacher can use WASABI only after this approval.
import { useCallback, useEffect, useState } from 'react';
import { downloadSecure } from '@/components/SecureImg';

type Req = {
  user_id: string; name: string; email: string; joined_at: string; status: 'pending' | 'approved' | 'rejected'; note: string | null;
  submitted_at: string; decided_at: string | null; reason: string | null; cert_name: string | null; has_cert: boolean;
  cv_name: string | null; has_cv: boolean; decided_by_name: string | null;
};
type NotSent = { id: string; name: string; email: string; created_at: string };
const when = (s: string | null) => (s ? new Date(s).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');

export default function Approvals() {
  const [data, setData] = useState<{ verifications: Req[]; notSent: NotSent[] } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [show, setShow] = useState<'pending' | 'decided'>('pending');

  const load = useCallback(async () => {
    const r = await fetch('/api/admin/approvals', { cache: 'no-store' }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok) { setError(d.error ?? 'Could not load'); return; }
    setData(d); setError('');
  }, []);
  useEffect(() => { load(); }, [load]);

  async function decide(x: Req, action: 'approve' | 'reject') {
    let reason: string | null = null;
    if (action === 'reject') {
      reason = prompt(`Why is ${x.name} not approved? The teacher sees this and can send the request again.`);
      if (!reason?.trim()) return;
    } else if (!confirm(`Approve ${x.name} (${x.email}) as a teacher?`)) return;
    setBusy(x.user_id); setNotice(null);
    const r = await fetch('/api/admin/approvals', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: x.user_id, action, reason }) });
    const d = await r.json().catch(() => ({}));
    setBusy(null);
    setNotice(r.ok ? { ok: true, text: `${x.name} ${action === 'approve' ? 'is approved' : 'was told why not'}.` } : { ok: false, text: d.error ?? 'Not saved' });
    load();
  }

  if (error) return <main className="page"><p className="text-red-400">{error}</p></main>;
  if (!data) return <main className="page"><p className="text-slate-400">Loading…</p></main>;
  const pending = data.verifications.filter((v) => v.status === 'pending');
  const decided = data.verifications.filter((v) => v.status !== 'pending');
  const list = show === 'pending' ? pending : decided;

  return (
    <main className="page max-w-4xl">
      <h1 className="page-title">Teacher approvals</h1>
      <p className="page-sub">A teacher can use WASABI only after you approve them. Open their CV, then approve, or reject with a reason they can act on.</p>

      <div className="seg-tabs seg-tabs-2 mt-5" role="tablist" style={{ '--at': show === 'pending' ? 0 : 1 } as React.CSSProperties}>
        <span className="seg-tabs-pill" aria-hidden />
        <button role="tab" aria-selected={show === 'pending'} onClick={() => setShow('pending')} className="seg-tab">
          Waiting <span className={pending.length ? 'seg-tab-count' : 'seg-tab-num'} style={pending.length ? { background: '#f59e0b', color: '#1c1917' } : undefined}>{pending.length}</span>
        </button>
        <button role="tab" aria-selected={show === 'decided'} onClick={() => setShow('decided')} className="seg-tab">
          Decided <span className="seg-tab-num">{decided.length}</span>
        </button>
      </div>
      {notice && <p className={`mt-4 rounded-lg border px-3 py-2 text-sm ${notice.ok ? 'border-green-600/50 text-green-300' : 'border-red-500/50 text-red-300'}`}>{notice.ok ? '✓ ' : ''}{notice.text}</p>}

      {list.length === 0 ? (
        <div className="empty-state mt-5">
          <span className="empty-state-icon" aria-hidden>✓</span>
          <p className="font-semibold text-slate-200">{show === 'pending' ? 'Nobody is waiting' : 'Nothing decided in the last 60 days'}</p>
          <p className="mt-1 text-sm text-slate-400">New requests also show in your 🔔.</p>
        </div>
      ) : (
        <ul className="mt-5 space-y-3">
          {list.map((x) => (
            <li key={x.user_id} className={`verify-card ${x.status === 'pending' ? 'verify-wait' : x.status === 'approved' ? 'verify-ok' : 'verify-no'}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <span className="min-w-0">
                  <b className="block text-lg text-white">{x.name}</b>
                  <span className="block text-sm text-slate-400">{x.email}</span>
                  <span className="block text-xs text-slate-500">Sent {when(x.submitted_at)} · account made {when(x.joined_at)}</span>
                </span>
                <span className={`badge ${x.status === 'pending' ? 'badge-warn' : x.status === 'approved' ? 'badge-ok' : 'badge-bad'}`}>
                  {x.status === 'pending' ? 'waiting' : x.status}
                </span>
              </div>
              {x.note && <p className="mt-2 rounded-lg border px-3 py-2 text-sm text-slate-200" style={{ background: 'var(--surface-2)' }}>“{x.note}”</p>}
              <p className="mt-3 flex flex-wrap gap-2">
                {x.has_cv
                  ? <button onClick={() => downloadSecure(`/api/admin/verifications/${x.user_id}/certificate?file=cv`, x.cv_name ?? 'cv')} className="btn px-3 py-1 text-sm">📄 CV · {x.cv_name}</button>
                  : <span className="badge badge-warn">no CV</span>}
                {x.has_cert && <button onClick={() => downloadSecure(`/api/admin/verifications/${x.user_id}/certificate`, x.cert_name ?? 'certificate')} className="btn px-3 py-1 text-sm">🎓 {x.cert_name}</button>}
              </p>
              {x.status === 'pending' ? (
                <div className="mt-3 flex flex-wrap justify-end gap-2">
                  <button disabled={busy === x.user_id} onClick={() => decide(x, 'reject')} className="btn btn-danger">Reject…</button>
                  <button disabled={busy === x.user_id} onClick={() => decide(x, 'approve')} className="auth-button mt-0 w-auto px-6">✓ Approve</button>
                </div>
              ) : (
                <p className="mt-3 text-xs text-slate-400">
                  {x.status === 'approved' ? 'Approved' : 'Rejected'} {when(x.decided_at)}{x.decided_by_name ? ` by ${x.decided_by_name}` : ''}{x.reason ? ` · “${x.reason}”` : ''}
                  {x.status === 'approved' && <button onClick={() => decide(x, 'reject')} className="ml-3 text-red-300 hover:underline">Withdraw approval…</button>}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      {data.notSent.length > 0 && (
        <details className="ev-fold mt-6">
          <summary>Teachers who have not sent a request yet <span className="ev-fold-n">{data.notSent.length}</span></summary>
          <ul className="mt-2 divide-y text-sm">
            {data.notSent.map((t) => (
              <li key={t.id} className="flex flex-wrap justify-between gap-2 py-2"><span><b className="text-slate-200">{t.name}</b> <span className="text-slate-500">{t.email}</span></span><span className="text-xs text-slate-500">joined {when(t.created_at)}</span></li>
            ))}
          </ul>
        </details>
      )}
    </main>
  );
}
