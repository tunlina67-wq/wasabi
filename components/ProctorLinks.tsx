'use client';
// components/ProctorLinks.tsx
// Links for helpers in the exam room (no account needed, works on a phone). From the waiting room (30 minutes before
// the start) a proctor sees the waiting students, then the exam code, lets late students in, lets paused students back
// in, and gives reconnect codes after a lost connection. A link is for every section, some sections, or one link per section.
// A Light test has no waiting room or codes, so it needs no proctor.
import { useCallback, useEffect, useState } from 'react';
import { siteUrl } from '@/utils/siteUrl';
import { copyText } from '@/utils/copyText';
import ShareLink from '@/components/ShareLink';

type Link_ = { id: number; token: string; label: string; sectionNames: string | null; revoked: boolean; lastUsedAt: string | null };

export default function ProctorLinks({ examId, startOpen = false, bare = false, onMade }: {
  examId: string; startOpen?: boolean; bare?: boolean; onMade?: () => void;
}) {
  const [links, setLinks] = useState<Link_[]>([]);
  const [sections, setSections] = useState<{ id: string; name: string }[]>([]);
  const [applies, setApplies] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [label, setLabel] = useState('');
  const [picked, setPicked] = useState<string[]>([]); // [] = every section
  const [each, setEach] = useState(false);            // one link per ticked section
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [open, setOpen] = useState(startOpen);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch(`/api/teacher/exams/${examId}/proctors`, { cache: 'no-store' });
    if (!r.ok) return;
    const d = await r.json();
    setLinks(d.links); setSections(d.sections); setApplies(d.applies !== false); setLoaded(true);
  }, [examId]);
  useEffect(() => { load(); }, [load]);

  const urlOf = (token: string) => `${siteUrl()}/proctor/${token}`;

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null); setBusy(true);
    const r = await fetch(`/api/teacher/exams/${examId}/proctors`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label, sectionIds: picked, each: each && picked.length > 0 }),
    });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: d.error ?? 'Could not make the link' }); return; }
    setLabel(''); setPicked([]); setEach(false);
    const n = d.links?.length ?? 1;
    const copied = n === 1 && (await copyText(urlOf(d.token)));
    setMsg({ ok: true, text: n > 1 ? `${n} links made (one per section). Share each one below.` : copied ? 'Link made and copied. Share it below too.' : 'Link made. Share it below.' });
    onMade?.();
    load();
  }

  async function revoke(l: Link_) {
    if (!confirm(`Switch off the link for "${l.label}"? It stops working at once.`)) return;
    await fetch(`/api/teacher/exams/${examId}/proctors`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ linkId: l.id }) });
    load();
  }

  if (loaded && !applies) {
    return bare ? <p className="text-sm text-slate-400">This is a Light test: no waiting room or codes, so no proctor is needed.</p> : null;
  }

  const active = links.filter((l) => !l.revoked);
  const body = (
    <div className="space-y-3">
      <form onSubmit={create} className="space-y-2">
        <label className="block"><span className="text-xs text-slate-400">Who is it for</span>
          <input className="auth-input" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} placeholder="Room 204 – Ms. Lin" required />
        </label>
        {sections.length > 1 && (
          <fieldset>
            <legend className="text-xs text-slate-400">Students of</legend>
            <div className="mt-1 flex flex-wrap gap-1.5">
              <label className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm ${picked.length === 0 ? 'border-blue-500 bg-blue-500/10' : ''}`}>
                <input type="checkbox" checked={picked.length === 0} onChange={() => { setPicked([]); setEach(false); }} /> All sections
              </label>
              {sections.map((s) => {
                const on = picked.includes(s.id);
                return (
                  <label key={s.id} className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm ${on ? 'border-blue-500 bg-blue-500/10' : ''}`}>
                    <input type="checkbox" checked={on} onChange={() => {
                      const next = on ? picked.filter((x) => x !== s.id) : [...picked, s.id];
                      setPicked(next.length === sections.length && !each ? [] : next);
                    }} /> Section {s.name}
                  </label>
                );
              })}
            </div>
            {picked.length > 1 && (
              <label className="mt-1.5 flex items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" checked={each} onChange={(e) => setEach(e.target.checked)} />
                One link per section ({picked.length} links, for one proctor in each room)
              </label>
            )}
            {picked.length === 0 && sections.length > 1 && (
              <button type="button" className="mt-1.5 text-xs text-blue-300 hover:underline" onClick={() => { setPicked(sections.map((s) => s.id)); setEach(true); }}>
                Make one link for each section →
              </button>
            )}
          </fieldset>
        )}
        <button className="auth-button mt-0 w-auto px-4" disabled={busy || !label.trim()}>{busy ? 'Making…' : each && picked.length > 1 ? `+ Make ${picked.length} links` : '+ Make a link'}</button>
      </form>
      {msg && <p className={`text-sm ${msg.ok ? 'text-green-300' : 'text-red-400'}`}>{msg.text}</p>}
      {links.length > 0 && (
        <ul className="space-y-2">
          {links.map((l) => (
            <li key={l.id} className={`rounded-lg border p-2.5 text-sm ${l.revoked ? 'opacity-50' : ''}`} style={{ background: 'var(--surface-2)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0">
                  <b>{l.label}</b> <span className="badge">{l.sectionNames ? `Section ${l.sectionNames}` : 'All sections'}</span>
                  <span className="block text-xs text-slate-400">
                    {l.revoked ? 'Switched off' : l.lastUsedAt ? `Last opened ${new Date(l.lastUsedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Not opened yet'}
                  </span>
                </span>
                {!l.revoked && (
                  <span className="flex gap-1.5">
                    <a href={`/proctor/${l.token}`} target="_blank" rel="noopener noreferrer" className="btn px-2 py-0.5 text-xs">Open</a>
                    <button onClick={() => revoke(l)} className="btn btn-danger px-2 py-0.5 text-xs">Switch off</button>
                  </span>
                )}
              </div>
              {!l.revoked && (
                <div className="mt-2">
                  <ShareLink url={urlOf(l.token)} title={`Proctor link: ${l.label}`} text={`WASABI proctor link (${l.label}). Open it on your phone from 30 minutes before the exam:`} compact />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-slate-500">
        A proctor sees the waiting room from 30 minutes before, then the exam code; lets late students in; lets paused students
        back in; gives reconnect codes after a lost connection. They can&apos;t remove students, see e-mails, warnings or
        results. A link works while the exam is published, until 2 hours after it ends. Only send it to the proctor.
      </p>
    </div>
  );

  if (bare) return body;
  return (
    <section className="mb-6 rounded-xl border" style={{ background: 'var(--surface)' }}>
      <button onClick={() => setOpen(!open)} className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left">
        <span>
          <b>🧑‍🏫 Proctor links</b> <span className="badge ml-1">{active.length} active</span>
          <span className="block text-xs text-slate-400">Optional helpers in the exam room (no account, on a phone): exam code, late entry, rejoins, reconnect codes.</span>
        </span>
        <span>{open ? '▾' : '▸'}</span>
      </button>
      {open && <div className="border-t p-4">{body}</div>}
    </section>
  );
}
