'use client';
// components/OpenBookFiles.tsx
//   <OpenBookFiles examId />            the teacher's uploader (exam Settings → Materials, with "Open book" on)
//   <OpenBookViewer examId preview? />  the 📚 Files panel inside the exam (preview = the teacher's test run)
// Files are pictures: a PDF becomes one picture per page in the teacher's browser (utils/pdfPages.ts), so students
// read them inside the exam page and never leave it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { docToPicture, imageToPicture, pdfToPictures, type Picture } from '@/utils/pdfPages';

type FileRow = { id: number; name: string; bytes?: number };
const MAX = 60;

export function OpenBookFiles({ examId, canEdit }: { examId: string; canEdit: boolean }) {
  const [files, setFiles] = useState<FileRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [over, setOver] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch(`/api/teacher/exams/${examId}/files`, { cache: 'no-store' }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    setFiles(r?.ok ? d.files : []);
  }, [examId]);
  useEffect(() => { load(); }, [load]);

  async function add(list: FileList | File[] | null) {
    if (!list || !canEdit) return;
    setErr('');
    let left = MAX - (files?.length ?? 0);
    for (const f of Array.from(list)) {
      if (left <= 0) { setErr(`At most ${MAX} pages / pictures per exam.`); break; }
      try {
        let pics: Picture[];
        if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') {
          setBusy(`Reading ${f.name}…`);
          pics = await pdfToPictures(f, left, (n, t) => setBusy(`${f.name}: page ${n} of ${t}…`));
        } else if (/^image\//.test(f.type)) {
          setBusy(`Reading ${f.name}…`);
          pics = [await imageToPicture(f)];
        } else if (/\.(docx|txt|md|csv)$/i.test(f.name) || f.type === 'text/plain') {
          setBusy(`Reading ${f.name}…`);
          pics = [await docToPicture(f)];
        } else if (/\.(doc|rtf|odt|pages)$/i.test(f.name)) {
          setErr(`${f.name}: this older format can't be read here. Open it in Word and save it as .docx or PDF, then add that.`); continue;
        } else { setErr(`${f.name}: use PDF, Word (.docx), text (.txt) or pictures (PNG, JPG, WebP).`); continue; }
        for (let i = 0; i < pics.length; i++) {
          setBusy(`Uploading ${pics.length > 1 ? `page ${i + 1} of ${pics.length}` : f.name}…`);
          const r = await fetch(`/api/teacher/exams/${examId}/files`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ file: { name: pics[i].name, dataUrl: pics[i].dataUrl } }) });
          const d = await r.json().catch(() => ({}));
          if (!r.ok) { setErr(d.error ?? 'Upload failed'); break; }
          left--;
        }
      } catch (e) {
        setErr(`${f.name}: ${e instanceof Error ? e.message : 'could not read it'}`);
      }
    }
    setBusy(null);
    load();
  }
  async function remove(x: FileRow | 'all') {
    if (x === 'all' ? !confirm('Remove every open-book file of this exam?') : !confirm(`Remove “${x.name}”?`)) return;
    await fetch(`/api/teacher/exams/${examId}/files`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(x === 'all' ? { all: true } : { id: x.id }) });
    load();
  }

  return (
    <div className="rounded-xl border border-blue-500/40 p-3 sm:col-span-2" style={{ background: 'rgb(59 130 246 / 0.05)' }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          <b className="text-slate-100">📚 Open-book files</b>
          <span className="block text-xs text-slate-400">Students open them in a side panel inside the exam (📚 Files). Nothing is downloaded, and they never leave the exam page. They are deleted automatically once the exam is over.</span>
        </span>
        {files && files.length > 1 && canEdit && <button type="button" onClick={() => remove('all')} className="text-xs text-red-400 hover:underline">Remove all</button>}
      </div>
      {canEdit && (
        <label onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
          className={`mt-3 flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed p-5 text-center transition ${over ? 'border-blue-500 bg-blue-500/10' : 'hover:border-blue-500/60'}`}>
          <span className="text-2xl" aria-hidden>📄</span>
          <span className="text-sm font-semibold text-slate-100">{busy ?? 'Drop files here, or click to choose'}</span>
          <span className="text-xs text-slate-400">PDF (one page each) · Word .docx · .txt · pictures. Up to {MAX} in all. Old .doc: save as .docx or PDF first.</span>
          <input type="file" multiple accept="application/pdf,.pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.txt,text/plain,.doc,image/png,image/jpeg,image/webp" className="hidden" disabled={!!busy}
            onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
        </label>
      )}
      {err && <p className="mt-2 text-sm text-red-400">{err}</p>}
      {files === null ? <p className="mt-2 text-sm text-slate-400">Loading…</p> : files.length === 0 ? (
        <p className="mt-2 text-sm text-amber-300">No files yet: students will see an empty Files panel.</p>
      ) : (
        <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
          {files.map((x, i) => (
            <li key={x.id} className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm" style={{ background: 'var(--surface-2)' }}>
              <span className="text-xs tabular-nums text-slate-500">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-slate-200" title={x.name}>{x.name}</span>
              {x.bytes ? <span className="text-[11px] text-slate-500">{Math.round(x.bytes / 1024)} KB</span> : null}
              {canEdit && <button type="button" onClick={() => remove(x)} className="text-xs text-red-400 hover:text-red-300" aria-label={`Remove ${x.name}`}>✕</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// the 📚 Files panel inside the exam: a list of pages / pictures, one shown at a time, with zoom and ← →
export function OpenBookViewer({ examId, preview = false }: { examId: string; preview?: boolean }) {
  const [files, setFiles] = useState<FileRow[] | null>(null);
  const [at, setAt] = useState(0);
  const [url, setUrl] = useState<string | null>(null);
  const [doc, setDoc] = useState<string | null>(null); // a document's cleaned HTML
  const [err, setErr] = useState('');
  const [zoom, setZoom] = useState(1); // 1 = the page fits the panel's width
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const zoomTo = (z: number) => setZoom(Math.round(Math.min(4, Math.max(0.5, z)) * 100) / 100);
  const listUrl = preview ? `/api/teacher/exams/${examId}/files` : `/api/student/exams/${examId}/files`;
  const fileUrl = (id: number) => (preview ? `/api/teacher/exams/${examId}/notes/${id}` : `/api/student/exams/${examId}/files?id=${id}`);

  useEffect(() => {
    fetch(listUrl, { cache: 'no-store' }).then(async (r) => {
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(d.error ?? 'Could not load the files'); setFiles([]); return; }
      setFiles(d.files);
    }).catch(() => { setErr('Could not load the files'); setFiles([]); });
  }, [listUrl]);
  useEffect(() => {
    const f = files?.[at];
    if (!f) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    setUrl(null); setDoc(null);
    fetch(fileUrl(f.id), { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw new Error();
        if (r.headers.get('X-File-Kind') === 'html') { const t = await r.text(); if (!cancelled) setDoc(safeHtml(t)); return; }
        const b = await r.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(b); setUrl(objectUrl);
      })
      .catch(() => { if (!cancelled) setErr('Could not open this file'); });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, at]);

  if (files === null) return <p className="text-sm text-slate-400">Loading…</p>;
  if (!files.length) return <p className="text-sm text-slate-400">{err || 'Your teacher has not added any files to this exam.'}</p>;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <button type="button" className="btn px-2.5 py-1" disabled={at === 0} onClick={() => { setAt(at - 1); setZoom(1); }} aria-label="Previous">←</button>
        <select className="auth-input mt-0 min-w-0 flex-1 py-1.5 text-sm" value={at} onChange={(e) => { setAt(Number(e.target.value)); setZoom(1); }} aria-label="File">
          {files.map((f, i) => <option key={f.id} value={i}>{i + 1}. {f.name}</option>)}
        </select>
        <button type="button" className="btn px-2.5 py-1" disabled={at >= files.length - 1} onClick={() => { setAt(at + 1); setZoom(1); }} aria-label="Next">→</button>
      </div>
      {/* zoom: − / + / fit; a picture can then be moved in every direction (scroll, or drag it) */}
      <div className="flex items-center justify-center gap-1.5">
        <button type="button" className="ob-zoom" onClick={() => zoomTo(zoom - 0.25)} disabled={zoom <= 0.5} aria-label="Zoom out">−</button>
        <span className="w-14 text-center text-xs tabular-nums text-slate-300">{Math.round(zoom * 100)}%</span>
        <button type="button" className="ob-zoom" onClick={() => zoomTo(zoom + 0.25)} disabled={zoom >= 4} aria-label="Zoom in">+</button>
        <button type="button" className="ob-zoom px-2.5 text-xs" onClick={() => setZoom(1)} disabled={zoom === 1} title="Fit the width">Fit</button>
      </div>
      {err && <p className="text-sm text-red-400">{err}</p>}
      {doc !== null ? (
        // a text document: bigger / smaller text (selecting stays blocked, as everywhere in the exam)
        <div className="ob-box">
          <div className="open-book-doc" style={{ fontSize: `${0.9 * zoom}rem` }} dangerouslySetInnerHTML={{ __html: doc }} />
        </div>
      ) : url ? (
        // a picture / PDF page: scrolls both ways, and can be dragged around (not counted as selecting text)
        <div ref={box} className="ob-box ob-pan" data-exam-viewer
          onPointerDown={(e) => { if (e.button !== 0 || !box.current) return; pan.current = { x: e.clientX, y: e.clientY, left: box.current.scrollLeft, top: box.current.scrollTop }; e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => { if (!pan.current || !box.current) return; box.current.scrollLeft = pan.current.left - (e.clientX - pan.current.x); box.current.scrollTop = pan.current.top - (e.clientY - pan.current.y); }}
          onPointerUp={() => { pan.current = null; }} onPointerCancel={() => { pan.current = null; }}
          onWheel={(e) => { if (e.ctrlKey) { e.preventDefault(); zoomTo(zoom + (e.deltaY < 0 ? 0.1 : -0.1)); } }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={files[at].name} draggable={false} className="block max-w-none rounded-lg bg-white" style={{ width: `${zoom * 100}%` }} />
        </div>
      ) : <p className="text-sm text-slate-400">Opening…</p>}
      <p className="text-xs text-slate-500">{at + 1} of {files.length}{doc === null ? ' · drag the page or scroll to move around' : ''}</p>
    </div>
  );
}

// keep only simple formatting (the server cleaned it already; this is a second check in the browser)
const KEEP = new Set(['P', 'BR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'SUB', 'SUP', 'UL', 'OL', 'LI',
  'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'PRE', 'CODE', 'BLOCKQUOTE', 'HR', 'IMG', 'SPAN']);
function safeHtml(html: string): string {
  const d = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const root = d.body.firstElementChild as Element;
  const walk = (el: Element) => {
    for (const c of Array.from(el.children)) {
      if (!KEEP.has(c.tagName)) { c.replaceWith(...Array.from(c.childNodes)); continue; }
      for (const a of Array.from(c.attributes)) {
        const keep = (c.tagName === 'IMG' && (a.name === 'alt' || (a.name === 'src' && /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(a.value))))
          || ((c.tagName === 'TD' || c.tagName === 'TH') && (a.name === 'colspan' || a.name === 'rowspan'));
        if (!keep) c.removeAttribute(a.name);
      }
      if (c.tagName === 'IMG' && !c.getAttribute('src')) { c.remove(); continue; }
      walk(c);
    }
  };
  // twice: children moved up out of a removed tag are checked as well
  walk(root); walk(root);
  return root.innerHTML;
}
