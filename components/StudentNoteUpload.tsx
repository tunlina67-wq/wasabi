'use client';
// components/StudentNoteUpload.tsx   — NEW file
// In the student's ready room when the exam has a digital note sheet: upload / replace / check their own sheet
// until one day before the start, and see whether the teacher gave a sheet for everyone.
import { useCallback, useEffect, useState } from 'react';

type Info = { ownUpload: boolean; deadline: string | null; uploadOpen: boolean; mine: { name: string; at: string } | null; shared: boolean };

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read the file'));
    r.readAsDataURL(file);
  });
}

export default function StudentNoteUpload({ examId }: { examId: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/student/exams/${examId}/note`, { cache: 'no-store' });
    if (r.ok) setInfo(await r.json()); else setInfo(null);
  }, [examId]);
  useEffect(() => { load(); }, [load]);

  async function upload(file: File | undefined) {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) { setMsg({ ok: false, text: 'The picture is larger than 4 MB' }); return; }
    setBusy(true); setMsg(null);
    const r = await fetch(`/api/student/exams/${examId}/note`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file: { name: file.name, dataUrl: await readFile(file) } }),
    });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: 'Saved. You will see it inside the exam.' } : { ok: false, text: d.error ?? 'Not saved' });
    if (r.ok) { setPreview(null); load(); }
  }

  async function show() {
    if (preview) { URL.revokeObjectURL(preview); setPreview(null); return; }
    const r = await fetch(`/api/student/exams/${examId}/note?file=mine`, { cache: 'no-store' });
    if (r.ok) setPreview(URL.createObjectURL(await r.blob()));
  }

  async function remove() {
    if (!confirm('Remove your note sheet?')) return;
    setBusy(true);
    await fetch(`/api/student/exams/${examId}/note`, { method: 'DELETE' });
    setBusy(false);
    setPreview(null);
    load();
  }

  if (!info) return null; // this exam has no digital note sheet
  const deadline = info.deadline ? new Date(info.deadline).toLocaleString() : null;
  return (
    <section className="mt-6 rounded-lg border p-4 text-sm">
      <h2 className="font-semibold">📝 Note sheet (digital, no paper needed)</h2>
      {info.shared && <p className="mt-1 text-slate-300">Your teacher prepared a note sheet. It opens inside the exam.</p>}
      {info.ownUpload && (
        <>
          <p className="mt-1 text-slate-400">
            You can bring your own note sheet as a picture (photo or scan, PNG / JPG / WebP, up to 4 MB).
            {deadline && <> Upload or change it until <b className="text-slate-200">{deadline}</b>.</>}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {info.mine && <span className="badge badge-ok">✓ {info.mine.name}</span>}
            {info.mine && <button type="button" onClick={show} className="btn px-2 py-0.5 text-xs">{preview ? 'Hide' : 'Check it'}</button>}
            {info.uploadOpen ? (
              <>
                <label className={`btn ${info.mine ? 'px-2 py-0.5 text-xs' : 'btn-primary'}`}>
                  {busy ? 'Uploading…' : info.mine ? 'Replace' : 'Upload my note sheet'}
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => upload(e.target.files?.[0])} disabled={busy} />
                </label>
                {info.mine && <button type="button" onClick={remove} disabled={busy} className="btn btn-danger px-2 py-0.5 text-xs">Remove</button>}
              </>
            ) : <span className="badge badge-warn">Uploads closed one day before the exam</span>}
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {preview && <img src={preview} alt="My note sheet" className="mt-3 max-h-96 rounded-lg border bg-white" />}
        </>
      )}
      {msg && <p className={`mt-2 ${msg.ok ? 'text-green-400' : 'text-red-400'}`}>{msg.text}</p>}
    </section>
  );
}
