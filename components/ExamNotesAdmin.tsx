'use client';
// components/ExamNotesAdmin.tsx   — NEW file
// On the teacher's exam page when the exam uses a digital note sheet: upload ONE sheet for every student,
// and see the sheets students uploaded themselves (if the exam lets them).
import { useCallback, useEffect, useState } from 'react';
import { openSecure } from '@/components/SecureImg';

type Info = {
  shared: { id: number; name: string; at: string; bytes: number } | null;
  students: { id: number; studentName: string; studentEmail: string; name: string; at: string }[];
};

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read the file'));
    r.readAsDataURL(file);
  });
}

export default function ExamNotesAdmin({ examId, studentUpload, startTime }: { examId: string; studentUpload: boolean; startTime: string | null }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/teacher/exams/${examId}/notes`, { cache: 'no-store' });
    if (r.ok) setInfo(await r.json());
  }, [examId]);
  useEffect(() => { load(); }, [load]);

  async function upload(file: File | undefined) {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) { setMsg({ ok: false, text: 'The picture is larger than 4 MB' }); return; }
    setBusy(true); setMsg(null);
    const r = await fetch(`/api/teacher/exams/${examId}/notes`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file: { name: file.name, dataUrl: await readFile(file) } }),
    });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: 'Note sheet saved. Every student sees it inside the exam.' } : { ok: false, text: d.error ?? 'Not saved' });
    if (r.ok) load();
  }

  async function remove() {
    if (!confirm('Remove the note sheet for everyone?')) return;
    setBusy(true);
    await fetch(`/api/teacher/exams/${examId}/notes`, { method: 'DELETE' });
    setBusy(false);
    load();
  }

  const closes = startTime ? new Date(new Date(startTime).getTime() - 24 * 3600_000) : null;
  return (
    <section className="mb-6 rounded-lg border p-4">
      <h2 className="text-lg font-semibold">📝 Digital note sheet</h2>
      <p className="mt-1 text-sm text-slate-400">
        Students open it inside the exam, so nobody brings paper. A picture (PNG, JPG or WebP, up to 4 MB): a photo or scan of the sheet works.
      </p>

      <div className="mt-3 rounded-lg border p-3" style={{ background: 'var(--surface-2)' }}>
        <p className="text-sm font-medium">Note sheet for every student</p>
        {info?.shared ? (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
            <span className="badge badge-ok">✓ {info.shared.name}</span>
            <button type="button" onClick={() => openSecure(`/api/teacher/exams/${examId}/notes/${info.shared!.id}`)} className="btn px-2 py-0.5 text-xs">View</button>
            <label className="btn px-2 py-0.5 text-xs">Replace<input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => upload(e.target.files?.[0])} disabled={busy} /></label>
            <button type="button" onClick={remove} disabled={busy} className="btn btn-danger px-2 py-0.5 text-xs">Remove</button>
          </div>
        ) : (
          <label className="btn btn-primary mt-2 w-fit">{busy ? 'Uploading…' : 'Upload a note sheet'}
            <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => upload(e.target.files?.[0])} disabled={busy} />
          </label>
        )}
        {!info?.shared && !studentUpload && <p className="mt-2 text-xs text-amber-300">Upload a sheet, or let students upload their own (exam settings): otherwise there is nothing to show.</p>}
      </div>

      {studentUpload && (
        <div className="mt-3">
          <p className="text-sm font-medium">Students’ own note sheets {info ? `(${info.students.length})` : ''}</p>
          <p className="text-xs text-slate-400">Students can upload until {closes ? closes.toLocaleString() : 'one day before the start (no start time set yet)'}.</p>
          {info && info.students.length > 0 && (
            <ul className="mt-2 divide-y overflow-hidden rounded-lg border text-sm">
              {info.students.map((n) => (
                <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span>{n.studentName} <span className="text-xs text-slate-400">{n.studentEmail} · {new Date(n.at).toLocaleString()}</span></span>
                  <button type="button" onClick={() => openSecure(`/api/teacher/exams/${examId}/notes/${n.id}`)} className="btn px-2 py-0.5 text-xs">View</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {msg && <p className={`mt-2 text-sm ${msg.ok ? 'text-green-400' : 'text-red-400'}`}>{msg.text}</p>}
    </section>
  );
}
