'use client';
// app/admin/approvals/page.tsx   (platform admins)
// Teacher accounts to approve: each request with the teacher's teaching certificate or credential, approve or reject with a reason.
// A teacher can use WASABI only after this approval.
// Account changes (?show=changes): a new email, a new password or deleting the account, asked for on /profile.
// Courses (?show=courses): teachers asking to delete a big course (utils/courseSize.ts).
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { downloadSecure } from '@/components/SecureImg';

type Req = {
  user_id: string; name: string; email: string; joined_at: string; status: 'pending' | 'approved' | 'rejected'; note: string | null;
  submitted_at: string; decided_at: string | null; reason: string | null; cert_name: string | null; has_cert: boolean;
  cv_name: string | null; has_cv: boolean; decided_by_name: string | null;
};
type NotSent = { id: string; name: string; email: string; created_at: string };
type CourseDel = {
  id: string; code: string; name: string; semester: string | null; delete_requested_at: string; delete_reason: string | null;
  teacher_name: string; teacher_email: string; students: number; exams: number; attempts: number;
};
type Change = {
  id: string; name: string; email: string; role: string; pending_email: string | null; pw: boolean;
  change_requested_at: string | null; delete_requested_at: string | null; courses: number; attempts: number;
};
const when = (s: string | null) => (s ? new Date(s).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');

function Approvals() {
  const asked = useSearchParams().get('show');
  const first = asked === 'changes' || asked === 'courses' ? asked : 'pending';
  const [data, setData] = useState<{ verifications: Req[]; notSent: NotSent[]; changes: Change[]; courseDeletes: CourseDel[] } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [show, setShow] = useState<'pending' | 'decided' | 'changes' | 'courses'>(first);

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

  // an email / password change: approve or reject; a deletion: reject, or approve = delete the account
  async function change(c: Change, what: 'email' | 'password' | 'delete', action: 'approve' | 'reject') {
    const label = what === 'email' ? `the new email ${c.pending_email}` : what === 'password' ? 'the new password' : 'deleting the account';
    let reason: string | null = null;
    if (action === 'reject') {
      reason = prompt(`Why not ${label} for ${c.name}? They see this on their bell and by email (you can leave it empty).`);
      if (reason === null) return;
    } else if (what !== 'delete' && !confirm(`Approve ${label} for ${c.name} (${c.email})? They are logged out and log in again with it.`)) return;
    if (action === 'approve' && what === 'delete' && !confirm(`Delete ${c.name} (${c.email}) for good? This cannot be undone.`)) return;
    setBusy(c.id + what); setNotice(null);
    let r: Response | null; let d: any;
    if (action === 'approve' && what === 'delete') {
      r = await fetch(`/api/admin/users/${encodeURIComponent(c.id)}`, { method: 'DELETE' }).catch(() => null);
      d = r ? await r.json().catch(() => ({})) : {};
      if (r?.status === 409 && d.needsForce && confirm(d.error)) {
        r = await fetch(`/api/admin/users/${encodeURIComponent(c.id)}?force=1`, { method: 'DELETE' }).catch(() => null);
        d = r ? await r.json().catch(() => ({})) : {};
      }
    } else {
      r = await fetch('/api/admin/approvals', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: c.id, what, action, reason }) }).catch(() => null);
      d = r ? await r.json().catch(() => ({})) : {};
    }
    setBusy(null);
    setNotice(r?.ok
      ? { ok: true, text: action === 'reject' ? `${c.name} was told: not approved.` : what === 'delete' ? `${c.name}’s account is deleted.` : `${c.name}: ${label} is active.` }
      : { ok: false, text: d.error ?? 'Not saved' });
    load();
  }

  // a big course its teacher asked to delete: keep it (the teacher is told why), or delete it
  async function courseDecide(c: CourseDel, action: 'approve' | 'reject') {
    setNotice(null);
    let r: Response | null; let d: any;
    if (action === 'reject') {
      const reason = prompt(`Why keep ${c.code} – ${c.name}? The teacher sees this (you can leave it empty).`);
      if (reason === null) return;
      setBusy('course' + c.id);
      r = await fetch('/api/admin/approvals', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ courseId: c.id, action, reason }) }).catch(() => null);
    } else {
      if (!confirm(`Delete ${c.code} – ${c.name} for good?\n\n${c.students} students, ${c.exams} exams and ${c.attempts} exam attempts (answers, grades, evidence) are deleted with it. This cannot be undone.`)) return;
      setBusy('course' + c.id);
      r = await fetch(`/api/teacher/courses/${encodeURIComponent(c.id)}?force=1`, { method: 'DELETE' }).catch(() => null);
    }
    d = r ? await r.json().catch(() => ({})) : {};
    setBusy(null);
    setNotice(r?.ok ? { ok: true, text: action === 'reject' ? `${c.code} is kept; the teacher was told.` : `${c.code} is deleted; the teacher was told.` } : { ok: false, text: d.error ?? 'Not saved' });
    load();
  }

  if (error) return <main className="page"><p className="text-red-400">{error}</p></main>;
  if (!data) return <main className="page"><p className="text-slate-400">Loading…</p></main>;
  const pending = data.verifications.filter((v) => v.status === 'pending');
  const decided = data.verifications.filter((v) => v.status !== 'pending');
  const list = show === 'pending' ? pending : decided;
  const changes = data.changes ?? [];
  const courseDeletes = data.courseDeletes ?? [];

  return (
    <main className="page max-w-4xl">
      <h1 className="page-title">Approvals</h1>
      <p className="page-sub">{show === 'courses'
        ? 'Teachers asking to delete a course with students or results. Nothing is deleted until you approve.'
        : show === 'changes'
        ? 'People asking for a new email or password, or to delete their account. Nothing changes until you approve.'
        : 'A teacher can use WASABI only after you approve them. Open their teaching certificate, then approve, or reject with a reason they can act on.'}</p>

      <div className="seg-tabs seg-tabs-4 mt-5" role="tablist" style={{ '--at': ['pending', 'decided', 'changes', 'courses'].indexOf(show) } as React.CSSProperties}>
        <span className="seg-tabs-pill" aria-hidden />
        <button role="tab" aria-selected={show === 'pending'} onClick={() => setShow('pending')} className="seg-tab">
          Waiting <span className={pending.length ? 'seg-tab-count' : 'seg-tab-num'} style={pending.length ? { background: '#f59e0b', color: '#1c1917' } : undefined}>{pending.length}</span>
        </button>
        <button role="tab" aria-selected={show === 'decided'} onClick={() => setShow('decided')} className="seg-tab">
          Decided <span className="seg-tab-num">{decided.length}</span>
        </button>
        <button role="tab" aria-selected={show === 'changes'} onClick={() => setShow('changes')} className="seg-tab">
          Accounts <span className={changes.length ? 'seg-tab-count' : 'seg-tab-num'} style={changes.length ? { background: '#f59e0b', color: '#1c1917' } : undefined}>{changes.length}</span>
        </button>
        <button role="tab" aria-selected={show === 'courses'} onClick={() => setShow('courses')} className="seg-tab">
          Courses <span className={courseDeletes.length ? 'seg-tab-count' : 'seg-tab-num'} style={courseDeletes.length ? { background: '#f59e0b', color: '#1c1917' } : undefined}>{courseDeletes.length}</span>
        </button>
      </div>
      {notice && <p className={`mt-4 rounded-lg border px-3 py-2 text-sm ${notice.ok ? 'border-green-600/50 text-green-300' : 'border-red-500/50 text-red-300'}`}>{notice.ok ? '✓ ' : ''}{notice.text}</p>}

      {show === 'courses' ? (courseDeletes.length === 0 ? (
        <div className="empty-state mt-5">
          <span className="empty-state-icon" aria-hidden>✓</span>
          <p className="font-semibold text-slate-200">No course is waiting to be deleted</p>
          <p className="mt-1 text-sm text-slate-400">New requests also show in your 🔔.</p>
        </div>
      ) : (
        <ul className="mt-5 space-y-3">
          {courseDeletes.map((c) => (
            <li key={c.id} className="verify-card verify-no">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <span className="min-w-0">
                  <a href={`/teacher/courses/${c.id}`} className="block text-lg font-bold text-white hover:text-blue-300">{c.code} – {c.name}</a>
                  <span className="block text-sm text-slate-400">{c.teacher_name} · {c.teacher_email}</span>
                  <span className="block text-xs text-slate-500">Asked {when(c.delete_requested_at)}{c.semester ? ` · term ${c.semester}` : ''}</span>
                </span>
                <span className="flex flex-wrap gap-1.5 text-xs">
                  <span className="badge">{c.students} students</span>
                  <span className="badge">{c.exams} exams</span>
                  <span className={`badge ${c.attempts ? 'badge-warn' : ''}`}>{c.attempts} attempts</span>
                </span>
              </div>
              {c.delete_reason && <p className="mt-2 rounded-lg border px-3 py-2 text-sm text-slate-200" style={{ background: 'var(--surface-2)' }}>“{c.delete_reason}”</p>}
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                <button disabled={busy === 'course' + c.id} onClick={() => courseDecide(c, 'reject')} className="btn">Keep the course…</button>
                <button disabled={busy === 'course' + c.id} onClick={() => courseDecide(c, 'approve')} className="btn btn-danger">Delete course</button>
              </div>
            </li>
          ))}
        </ul>
      )) : show === 'changes' ? (changes.length === 0 ? (
        <div className="empty-state mt-5">
          <span className="empty-state-icon" aria-hidden>✓</span>
          <p className="font-semibold text-slate-200">No account changes waiting</p>
          <p className="mt-1 text-sm text-slate-400">New requests also show in your 🔔.</p>
        </div>
      ) : (
        <ul className="mt-5 space-y-3">
          {changes.map((c) => (
            <li key={c.id} className={`verify-card ${c.delete_requested_at ? 'verify-no' : 'verify-wait'}`}>
              <b className="block text-lg text-white">{c.name}</b>
              <span className="block text-sm text-slate-400">{c.email}</span>
              <span className="block text-xs text-slate-500">
                <span className="capitalize">{c.role}</span>
                {c.role === 'teacher' ? ` · ${c.courses} course${c.courses === 1 ? '' : 's'}` : ` · ${c.attempts} exam attempt${c.attempts === 1 ? '' : 's'}`}
              </span>
              <ul className="mt-3 space-y-2">
                {c.pending_email && (
                  <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm" style={{ background: 'var(--surface-2)' }}>
                    <span>✉️ New email: <b className="text-white">{c.pending_email}</b> <span className="text-xs text-slate-500">asked {when(c.change_requested_at)}</span></span>
                    <span className="flex gap-2">
                      <button disabled={busy === c.id + 'email'} onClick={() => change(c, 'email', 'reject')} className="btn btn-danger px-3 py-1 text-sm">Reject…</button>
                      <button disabled={busy === c.id + 'email'} onClick={() => change(c, 'email', 'approve')} className="auth-button mt-0 w-auto px-4 py-1 text-sm">✓ Approve</button>
                    </span>
                  </li>
                )}
                {c.pw && (
                  <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm" style={{ background: 'var(--surface-2)' }}>
                    <span>🔒 New password <span className="text-xs text-slate-500">asked {when(c.change_requested_at)}</span></span>
                    <span className="flex gap-2">
                      <button disabled={busy === c.id + 'password'} onClick={() => change(c, 'password', 'reject')} className="btn btn-danger px-3 py-1 text-sm">Reject…</button>
                      <button disabled={busy === c.id + 'password'} onClick={() => change(c, 'password', 'approve')} className="auth-button mt-0 w-auto px-4 py-1 text-sm">✓ Approve</button>
                    </span>
                  </li>
                )}
                {c.delete_requested_at && (
                  <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-500/40 px-3 py-2 text-sm" style={{ background: 'var(--surface-2)' }}>
                    <span>🗑️ Delete the account <span className="text-xs text-slate-500">asked {when(c.delete_requested_at)}</span>
                      {c.role === 'teacher' && c.courses > 0 && <span className="block text-xs text-amber-300">Owns {c.courses} course{c.courses === 1 ? '' : 's'}: move or delete them first (Courses).</span>}
                    </span>
                    <span className="flex gap-2">
                      <button disabled={busy === c.id + 'delete'} onClick={() => change(c, 'delete', 'reject')} className="btn px-3 py-1 text-sm">Keep the account…</button>
                      <button disabled={busy === c.id + 'delete'} onClick={() => change(c, 'delete', 'approve')} className="btn btn-danger px-3 py-1 text-sm">Delete account</button>
                    </span>
                  </li>
                )}
              </ul>
            </li>
          ))}
        </ul>
      )) : list.length === 0 ? (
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
                {x.has_cert
                  ? <button onClick={() => downloadSecure(`/api/admin/verifications/${x.user_id}/certificate`, x.cert_name ?? 'certificate')} className="btn px-3 py-1 text-sm">🎓 Certificate · {x.cert_name}</button>
                  : <span className="badge badge-warn">no certificate</span>}
                {/* requests sent before the certificate was required carried a CV */}
                {x.has_cv && <button onClick={() => downloadSecure(`/api/admin/verifications/${x.user_id}/certificate?file=cv`, x.cv_name ?? 'cv')} className="btn px-3 py-1 text-sm">📄 CV · {x.cv_name}</button>}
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

      {(show === 'pending' || show === 'decided') && data.notSent.length > 0 && (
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

export default function Page() {
  return <Suspense fallback={<main className="page"><p className="text-slate-400">Loading…</p></main>}><Approvals /></Suspense>;
}
