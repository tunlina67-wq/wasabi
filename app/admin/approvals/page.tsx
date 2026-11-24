'use client';
// app/admin/approvals/page.tsx   — NEW file   (platform admins)
// Teacher verifications, Pro package requests and schools waiting for a decision. Approving a package or a school
// counts as "paid" (demo: no real payment yet). Also: give a plan directly.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { openSecure } from '@/components/SecureImg';

type Verification = {
  user_id: string; name: string; email: string; status: string; card_holder: string; card_brand: string; card_last4: string; card_exp: string;
  cert_name: string | null; has_cert: number; cv_name?: string | null; has_cv?: number; card_check?: string; same_card?: string | null; note: string | null; submitted_at: string; reason: string | null;
};
type Sub = {
  id: number; owner_type: 'user' | 'org'; owner_id: string; owner_name: string; owner_email: string | null; plan_name: string; status: string;
  requested_at: string; ends_at: string | null; request_type: 'new' | 'renew' | 'change' | 'seats'; message: string | null;
};
type Org = {
  id: string; name: string; email_domain: string | null; status: string; reason: string | null; created_at: string;
  founder_name: string | null; founder_email: string | null; members: number; active_plan: string | null; plan_ends: string | null;
};
type Plan = { code: string; name: string; audience: 'teacher' | 'school'; max_students: number | null };
type Inquiry = {
  id: number; school_name: string; website: string | null; country: string | null; student_count: number | null;
  contact_name: string; contact_title: string | null; contact_email: string; contact_phone: string | null;
  plan_interest: string | null; message: string | null; status: 'new' | 'contacted' | 'won' | 'declined';
  admin_note: string | null; org_name: string | null; created_at: string;
};
type Data = { verifications: Verification[]; subscriptions: Sub[]; organizations: Org[]; inquiries: Inquiry[]; plans: Plan[] };

const FREE_MAIL = /@(gmail|yahoo|hotmail|outlook|live|icloud|aol|proton|protonmail|gmx|yandex|mail)\./i;
const emailDomain = (email: string) => email.split('@').pop() ?? '';
const siteDomain = (url: string | null) => (url ? url.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0].toLowerCase() : '');

type SchoolForm = {
  inquiryId: number | null; name: string; emailDomain: string; planCode: string; adminName: string; adminEmail: string; adminTeaches: boolean;
  extraAdmins: { name: string; email: string; teaches: boolean }[];
};
const EMPTY_SCHOOL: SchoolForm = { inquiryId: null, name: '', emailDomain: '', planCode: 'school_1y', adminName: '', adminEmail: '', adminTeaches: false, extraAdmins: [] };

function CreateSchool({ form, setForm, plans, busy, onCreate }:
  { form: SchoolForm; setForm: (f: SchoolForm) => void; plans: Plan[]; busy: boolean; onCreate: () => void }) {
  const field = (k: keyof SchoolForm, label: string, placeholder = '') => (
    <label className="text-sm">{label}<br />
      <input className="auth-input" value={String(form[k] ?? '')} placeholder={placeholder}
        onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
    </label>
  );
  return (
    <div className="mt-3 rounded border border-blue-600 p-3">
      <div className="mb-2 font-semibold">Create the school {form.inquiryId ? `(from enquiry #${form.inquiryId})` : ''}</div>
      <p className="mb-2 text-xs opacity-70">
        Only after the team has confirmed the school outside the app (call the number on its official website) and agreed the plan.
        The school starts as active, its plan starts today, and the admin gets an invitation email.
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('name', 'School name')}
        {field('emailDomain', 'School email domain(s) (optional, several: school.edu, old-school.ac.th)', 'school.edu')}
        <label className="text-sm">Plan<br />
          <select className="auth-input" value={form.planCode} onChange={(e) => setForm({ ...form, planCode: e.target.value })}>
            {plans.filter((p) => p.audience === 'school').map((p) => <option key={p.code} value={p.code}>{p.name}{p.max_students ? ` · ${p.max_students} students` : ''}</option>)}
          </select>
        </label>
        <div />
        {field('adminName', 'First school admin: name')}
        {field('adminEmail', 'First school admin: email', 'principal@school.edu')}
        <label className="flex items-center gap-1 text-sm sm:col-span-2">
          <input type="checkbox" checked={form.adminTeaches} onChange={(e) => setForm({ ...form, adminTeaches: e.target.checked })} /> also teaches
        </label>
      </div>
      {form.extraAdmins.map((a, i) => (
        <div key={i} className="mt-2 flex flex-wrap items-end gap-2 text-sm">
          <label>More admin: name<br /><input className="auth-input" value={a.name}
            onChange={(e) => setForm({ ...form, extraAdmins: form.extraAdmins.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} /></label>
          <label>email<br /><input className="auth-input" value={a.email}
            onChange={(e) => setForm({ ...form, extraAdmins: form.extraAdmins.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)) })} /></label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={a.teaches}
            onChange={(e) => setForm({ ...form, extraAdmins: form.extraAdmins.map((x, j) => (j === i ? { ...x, teaches: e.target.checked } : x)) })} /> also teaches</label>
          <button type="button" onClick={() => setForm({ ...form, extraAdmins: form.extraAdmins.filter((_, j) => j !== i) })} className="rounded border px-2 py-1">Remove</button>
        </div>
      ))}
      {form.extraAdmins.length < 5 && (
        <button type="button" onClick={() => setForm({ ...form, extraAdmins: [...form.extraAdmins, { name: '', email: '', teaches: false }] })}
          className="mt-2 text-sm underline">+ another school admin</button>
      )}
      <p className="mt-2 text-xs opacity-70">Each admin gets an invitation (new people) or a notice (existing teacher accounts). They can add more staff themselves later.</p>
      <div className="mt-3 flex gap-2">
        <button disabled={busy || !form.name || !form.adminName || !form.adminEmail} onClick={onCreate} className="auth-button w-auto px-4">Create school + send invitation</button>
        <button onClick={() => setForm(EMPTY_SCHOOL)} className="rounded border px-3 text-sm">Cancel</button>
      </div>
    </div>
  );
}

function InquiryCard({ q, busy, onAct, onCreate }: { q: Inquiry; busy: boolean; onAct: (b: object) => void; onCreate: () => void }) {
  const [note, setNote] = useState(q.admin_note ?? '');
  const free = FREE_MAIL.test(q.contact_email);
  const site = siteDomain(q.website);
  const mismatch = !free && site && !emailDomain(q.contact_email).endsWith(site.replace(/^[^.]+\.(?=.*\.)/, ''));
  return (
    <li className="rounded border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="font-semibold">#{q.id} · {q.school_name}</div>
        <span className={`text-xs ${q.status === 'new' ? 'text-amber-500' : q.status === 'won' ? 'text-green-500' : 'opacity-70'}`}>
          {q.status}{q.org_name ? ` → ${q.org_name}` : ''} · {new Date(q.created_at).toLocaleString()}
        </span>
      </div>
      <div className="text-sm opacity-80">
        {q.website ? <a href={/^https?:/i.test(q.website) ? q.website : `https://${q.website}`} target="_blank" rel="noopener noreferrer" className="auth-link">{q.website}</a> : 'no website'}
        {q.country ? ` · ${q.country}` : ''} · {q.student_count ?? '?'} students · plan: {q.plan_interest ?? '—'}
      </div>
      <div className="text-sm opacity-80">
        {q.contact_name}{q.contact_title ? `, ${q.contact_title}` : ''} · {q.contact_email}{q.contact_phone ? ` · ${q.contact_phone}` : ''}
      </div>
      {free && <div className="text-xs text-amber-500">⚠ Personal email address, not a school one: confirm by phone through the school&apos;s official number.</div>}
      {mismatch && <div className="text-xs text-amber-500">⚠ The email domain does not match the website.</div>}
      {q.message && <p className="mt-1 whitespace-pre-wrap text-sm opacity-90">“{q.message}”</p>}
      {q.status !== 'won' && (
        <div className="mt-2 space-y-2">
          <textarea className="auth-input h-16 text-sm" value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="Team notes: who called, what was confirmed, contract / invoice number…" aria-label="Team notes" />
          <div className="flex flex-wrap gap-2">
            {q.status === 'new' && <button disabled={busy} onClick={() => onAct({ kind: 'inquiry', id: q.id, action: 'contacted', note })} className="rounded border px-3 py-1 text-sm">Mark contacted</button>}
            {q.status === 'contacted' && <button disabled={busy} onClick={() => onAct({ kind: 'inquiry', id: q.id, action: 'contacted', note })} className="rounded border px-3 py-1 text-sm">Save notes</button>}
            {(q.status === 'new' || q.status === 'contacted') && <button disabled={busy} onClick={onCreate} className="auth-button w-auto px-3 py-1 text-sm">Confirmed · create school…</button>}
            {(q.status === 'new' || q.status === 'contacted') && <button disabled={busy} onClick={() => onAct({ kind: 'inquiry', id: q.id, action: 'declined', note })} className="rounded border px-3 py-1 text-sm text-red-500">Decline</button>}
            {q.status === 'declined' && <button disabled={busy} onClick={() => onAct({ kind: 'inquiry', id: q.id, action: 'reopen' })} className="rounded border px-3 py-1 text-sm">Reopen</button>}
          </div>
        </div>
      )}
      {q.admin_note && q.status === 'won' && <p className="mt-1 text-xs opacity-70">Notes: {q.admin_note}</p>}
    </li>
  );
}

const when = (s?: string | null) => (s ? new Date(s).toLocaleString() : '');
const day = (s?: string | null) => (s ? new Date(s).toLocaleDateString() : '');

function Decide({ busy, onApprove, onReject, approveLabel = 'Approve', needReason = true }:
  { busy: boolean; onApprove: () => void; onReject: (reason: string) => void; approveLabel?: string; needReason?: boolean }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button disabled={busy} onClick={onApprove} className="auth-button w-auto px-3 py-1 text-sm">{approveLabel}</button>
      {!rejecting ? (
        <button disabled={busy} onClick={() => setRejecting(true)} className="rounded border px-3 py-1 text-sm">Reject…</button>
      ) : (
        <>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" maxLength={255} className="auth-input max-w-56 text-sm" aria-label="Reason" />
          <button disabled={busy || (needReason && reason.trim().length < 3)} onClick={() => onReject(reason.trim())} className="rounded border border-red-500 px-3 py-1 text-sm text-red-500">Confirm reject</button>
        </>
      )}
    </div>
  );
}

export default function ApprovalsPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [school, setSchool] = useState<SchoolForm>(EMPTY_SCHOOL);
  const [schoolOpen, setSchoolOpen] = useState(false);
  const [grant, setGrant] = useState<{ ownerType: 'user' | 'org'; ownerId: string; planCode: string }>({ ownerType: 'org', ownerId: '', planCode: '' });

  const load = useCallback(async () => {
    const res = await fetch('/api/admin/approvals', { cache: 'no-store' });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error ?? 'Could not load'); return; }
    setData(d);
  }, []);
  useEffect(() => { load(); }, [load]);
  // /admin/approvals?create=1 (from "+ Create organization") opens the create-a-school form straight away
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('create') !== '1') return;
    setSchool(EMPTY_SCHOOL);
    setSchoolOpen(true);
    setTimeout(() => document.getElementById('create-school')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 400);
  }, []);

  async function act(body: object) {
    setBusy(true); setNotice(null);
    const res = await fetch('/api/admin/approvals', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    setNotice(res.ok ? { ok: true, text: 'Done and logged.' } : { ok: false, text: d.error ?? 'Not done' });
    if (res.ok) load();
  }

  if (error) return <main className="page  text-red-500">{error}</main>;
  if (!data) return <main className="page  opacity-70">Loading…</main>;

  const pendingV = data.verifications.filter((v) => v.status === 'pending');
  const pendingS = data.subscriptions.filter((s) => s.status === 'requested' && s.owner_type === 'user');
  const pendingSchoolReq = data.subscriptions.filter((s) => s.status === 'requested' && s.owner_type === 'org'
    && !data.organizations.some((o) => o.id === s.owner_id && o.status === 'pending'));
  const pendingO = data.organizations.filter((o) => o.status === 'pending');
  const openQ = data.inquiries.filter((q) => q.status === 'new' || q.status === 'contacted');
  const closedQ = data.inquiries.filter((q) => q.status === 'won' || q.status === 'declined');

  function startSchool(q: Inquiry | null) {
    setSchool(q ? {
      inquiryId: q.id, name: q.school_name, emailDomain: FREE_MAIL.test(q.contact_email) ? siteDomain(q.website) : emailDomain(q.contact_email),
      planCode: ['school_1y', 'school_2y', 'school_3y'].includes(q.plan_interest ?? '') ? q.plan_interest! : 'school_1y',
      adminName: q.contact_name, adminEmail: q.contact_email, adminTeaches: false, extraAdmins: [],
    } : EMPTY_SCHOOL);
    setSchoolOpen(true);
  }

  async function createSchool() {
    setBusy(true); setNotice(null);
    const res = await fetch('/api/admin/approvals', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'create_school', ...school }) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setNotice({ ok: false, text: d.error ?? 'Not created' }); return; }
    setNotice({ ok: true, text: `${school.name} is created and an invitation was emailed to ${school.adminEmail}.` });
    setSchool(EMPTY_SCHOOL);
    setSchoolOpen(false);
    load();
  }
  const grantPlans = data.plans.filter((p) => p.code !== 'teacher_free' && (grant.ownerType === 'org' ? p.audience === 'school' : p.audience === 'teacher'));

  return (
    <main className="page space-y-6 ">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Admin · Approvals</h1>
        <Link href="/admin" className="rounded border px-3 py-1 text-sm">← Overview</Link>
      </div>
      <p className="text-sm opacity-70">Payments are not connected yet: approving a package or a school starts its plan as if it was paid.</p>
      {notice && <div role="alert" className={`rounded-lg border p-3 text-sm ${notice.ok ? 'text-green-500' : 'text-red-500'}`}>{notice.text}</div>}

      <section className="rounded-lg border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">School enquiries ({openQ.length} open)</h2>
          <button onClick={() => startSchool(null)} className="rounded border px-3 py-1 text-sm">Create a school without an enquiry</button>
        </div>
        <p className="text-sm opacity-70">
          Steps: contact the school (use the phone number on its <b>official website</b>, not only the one in the form) → confirm the person
          and agree the plan and contract → <b>Confirmed · create school</b>.
        </p>
        <div id="create-school" />
        {schoolOpen && <CreateSchool form={school} setForm={setSchool} plans={data.plans} busy={busy} onCreate={createSchool} />}
        {openQ.length === 0 && <p className="mt-2 text-sm opacity-70">No open enquiries.</p>}
        <ul className="mt-2 space-y-3">
          {openQ.map((q) => <InquiryCard key={q.id + q.status} q={q} busy={busy} onAct={act} onCreate={() => startSchool(q)} />)}
        </ul>
        {closedQ.length > 0 && (
          <details className="mt-3">
            <summary className="cursor-pointer text-sm opacity-80">Closed enquiries ({closedQ.length})</summary>
            <ul className="mt-2 space-y-3">{closedQ.map((q) => <InquiryCard key={q.id + q.status} q={q} busy={busy} onAct={act} onCreate={() => startSchool(q)} />)}</ul>
          </details>
        )}
      </section>

      {pendingO.length > 0 && <section className="rounded-lg border p-4">
        <h2 className="text-lg font-semibold">Schools waiting from the old self sign-up ({pendingO.length})</h2>
        <ul className="mt-2 space-y-3">
          {pendingO.map((o) => {
            const req = data.subscriptions.find((s) => s.owner_type === 'org' && s.owner_id === o.id && s.status === 'requested');
            return (
              <li key={o.id} className="rounded border p-3">
                <div className="font-semibold">{o.name}</div>
                <div className="text-sm opacity-80">
                  Admin: {o.founder_name} ({o.founder_email}) · domain: {o.email_domain ?? '—'} · plan asked: {req?.plan_name ?? '—'} · {when(o.created_at)}
                </div>
                <div className="mt-2">
                  <Decide busy={busy} approveLabel="Approve school + start plan"
                    onApprove={() => act({ kind: 'organization', id: o.id, action: 'approve' })}
                    onReject={(reason) => act({ kind: 'organization', id: o.id, action: 'reject', reason })} />
                </div>
              </li>
            );
          })}
        </ul>
      </section>}

      <section className="rounded-lg border p-4">
        <h2 className="text-lg font-semibold">Teacher verifications ({pendingV.length})</h2>
        {pendingV.length === 0 && <p className="text-sm opacity-70">None waiting.</p>}
        <ul className="mt-2 space-y-3">
          {pendingV.map((v) => (
            <li key={v.user_id} className="rounded border p-3">
              <div className="font-semibold">{v.name} <span className="text-sm font-normal opacity-70">{v.email}</span></div>
              <div className="text-sm opacity-80">
                Card: {v.card_brand} •••• {v.card_last4} · exp {v.card_exp} · holder “{v.card_holder}”
                {v.card_holder.trim().toLowerCase() !== v.name.trim().toLowerCase() && <span className="text-amber-500"> (name differs from the account)</span>}
                {v.card_check !== 'live' && <span className="badge badge-warn ml-1">test mode: card not checked</span>}
              </div>
              {v.same_card && <div className="text-sm font-semibold text-red-400">⚠ Same card as: {v.same_card}. One card should verify one person.</div>}
              <div className="text-sm opacity-80">
                Certificate: {Number(v.has_cert)
                  ? <button onClick={() => openSecure(`/api/admin/verifications/${v.user_id}/certificate`)} className="auth-link">{v.cert_name ?? 'open'}</button>
                  : 'none'} · CV: {Number(v.has_cv)
                  ? <button onClick={() => openSecure(`/api/admin/verifications/${v.user_id}/certificate?file=cv`)} className="auth-link">{v.cv_name ?? 'open'}</button>
                  : 'none'} · sent {when(v.submitted_at)}
              </div>
              {v.note && <div className="text-sm opacity-80">Note: {v.note}</div>}
              <div className="mt-2">
                <Decide busy={busy}
                  onApprove={() => act({ kind: 'verification', id: v.user_id, action: 'approve' })}
                  onReject={(reason) => act({ kind: 'verification', id: v.user_id, action: 'reject', reason })} />
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-lg border p-4">
        <h2 className="text-lg font-semibold">School plan requests ({pendingSchoolReq.length})</h2>
        <p className="text-sm opacity-70">Renewals start when the current plan ends (no paid time lost). Changes and extra seats start today and replace the current plan.</p>
        {pendingSchoolReq.length === 0 && <p className="text-sm opacity-70">None waiting.</p>}
        <ul className="mt-2 space-y-3">
          {pendingSchoolReq.map((s) => (
            <li key={s.id} className="rounded border p-3">
              <div className="font-semibold">{s.owner_name}: {s.request_type === 'renew' ? 'renewal' : s.request_type === 'seats' ? 'more seats' : s.request_type === 'change' ? 'change plan' : 'plan'} → {s.plan_name}</div>
              <div className="text-sm opacity-70">{when(s.requested_at)}{s.message ? ` · “${s.message}”` : ''}</div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button disabled={busy} onClick={() => act({ kind: 'subscription', id: s.id, action: 'approve', startMode: 'after' })} className="auth-button w-auto px-3 py-1 text-sm">Approve · start after current plan</button>
                <button disabled={busy} onClick={() => act({ kind: 'subscription', id: s.id, action: 'approve', startMode: 'now' })} className="rounded border px-3 py-1 text-sm">Approve · start today</button>
                <button disabled={busy} onClick={() => { const r = prompt('Reason for declining?'); if (r !== null) act({ kind: 'subscription', id: s.id, action: 'reject', reason: r }); }} className="rounded border px-3 py-1 text-sm text-red-500">Decline</button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-lg border p-4">
        <h2 className="text-lg font-semibold">Teacher package requests ({pendingS.length})</h2>
        {pendingS.length === 0 && <p className="text-sm opacity-70">None waiting.</p>}
        <ul className="mt-2 space-y-3">
          {pendingS.map((s) => (
            <li key={s.id} className="rounded border p-3">
              <div className="font-semibold">{s.plan_name} <span className="text-sm font-normal opacity-70">for {s.owner_name} ({s.owner_email}) · {when(s.requested_at)}</span></div>
              <div className="mt-2">
                <Decide busy={busy} approveLabel="Approve (mark as paid)" needReason={false}
                  onApprove={() => act({ kind: 'subscription', id: s.id, action: 'approve' })}
                  onReject={(reason) => act({ kind: 'subscription', id: s.id, action: 'reject', reason })} />
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-lg border p-4">
        <h2 className="text-lg font-semibold">All schools</h2>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase opacity-60"><tr><th className="p-2">School</th><th className="p-2">Status</th><th className="p-2">Plan</th><th className="p-2">Members</th><th className="p-2"></th></tr></thead>
            <tbody>
              {data.organizations.map((o) => (
                <tr key={o.id} className="border-t align-top">
                  <td className="p-2"><div className="font-semibold">{o.name}</div><div className="text-xs opacity-70">{o.founder_email}</div></td>
                  <td className="p-2">{o.status}{o.reason ? <div className="text-xs opacity-60">“{o.reason}”</div> : null}</td>
                  <td className="p-2">{o.active_plan ? `${o.active_plan} · until ${day(o.plan_ends)}` : <span className="opacity-60">none</span>}</td>
                  <td className="p-2">{o.members}</td>
                  <td className="p-2">
                    <span className="flex flex-wrap gap-2">
                      <Link href={`/teacher/school/${o.id}`} className="auth-link">Open</Link>
                      {o.status === 'active' && <button disabled={busy} onClick={() => { const r = prompt('Reason for suspending?'); if (r) act({ kind: 'organization', id: o.id, action: 'suspend', reason: r }); }} className="text-red-500 underline">Suspend</button>}
                      {o.status === 'suspended' && <button disabled={busy} onClick={() => act({ kind: 'organization', id: o.id, action: 'reactivate' })} className="underline">Reactivate</button>}
                    </span>
                  </td>
                </tr>
              ))}
              {data.organizations.length === 0 && <tr><td colSpan={5} className="p-3 text-center opacity-70">No schools yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <details className="rounded-lg border p-4">
        <summary className="cursor-pointer font-semibold">Give a plan directly</summary>
        <div className="mt-3 flex flex-wrap items-end gap-2 text-sm">
          <label>For<br />
            <select className="auth-input" value={grant.ownerType} onChange={(e) => setGrant({ ownerType: e.target.value as 'user' | 'org', ownerId: '', planCode: '' })}>
              <option value="org">a school</option><option value="user">a teacher (user id)</option>
            </select>
          </label>
          <label>{grant.ownerType === 'org' ? 'School' : 'Teacher user id'}<br />
            {grant.ownerType === 'org' ? (
              <select className="auth-input" value={grant.ownerId} onChange={(e) => setGrant({ ...grant, ownerId: e.target.value })}>
                <option value="">Choose…</option>
                {data.organizations.filter((o) => o.status === 'active').map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            ) : (
              <input className="auth-input w-80" value={grant.ownerId} onChange={(e) => setGrant({ ...grant, ownerId: e.target.value.trim() })} placeholder="from Admin · Users" />
            )}
          </label>
          <label>Plan<br />
            <select className="auth-input" value={grant.planCode} onChange={(e) => setGrant({ ...grant, planCode: e.target.value })}>
              <option value="">Choose…</option>
              {grantPlans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
            </select>
          </label>
          <button disabled={busy || !grant.ownerId || !grant.planCode} onClick={() => act({ kind: 'grant', ...grant })} className="auth-button w-auto px-4">Give plan</button>
        </div>
      </details>
    </main>
  );
}
