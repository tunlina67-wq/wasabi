'use client';
// components/ExamTools.tsx   — NEW file
// Tools inside the exam page, when the teacher allowed them, so students bring nothing:
//   • Note sheet      (rules.digitalNotes)   the teacher's sheet for everyone and/or the student's own uploaded sheet
//   • Calculator      (rules.calculator)     basic: + − × ÷, %, ±
//   • Scratch paper   (rules.digitalScratch) type or draw; kept only on this computer, never sent or marked
// Everything opens in a side panel of THIS page (no new window, no embedded viewer), so fullscreen and focus are kept.
import { useCallback, useEffect, useRef, useState } from 'react';
import { OpenBookViewer } from '@/components/OpenBookFiles';

type Tool = 'files' | 'notes' | 'calc' | 'scratch';
type Rules = { allowFiles?: boolean; digitalNotes?: boolean; calculator?: boolean; digitalScratch?: boolean };

export function ExamToolButtons({ rules, open, onOpen }: { rules: Rules; open: Tool | null; onOpen: (t: Tool | null) => void }) {
  const tools: { id: Tool; label: string; on?: boolean }[] = [
    { id: 'files', label: '📚 Files', on: rules.allowFiles },
    { id: 'notes', label: '📝 Note sheet', on: rules.digitalNotes },
    { id: 'calc', label: '🧮 Calculator', on: rules.calculator },
    { id: 'scratch', label: '✏️ Scratch paper', on: rules.digitalScratch },
  ];
  const shown = tools.filter((t) => t.on);
  if (!shown.length) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {shown.map((t) => (
        <button key={t.id} type="button" onClick={() => onOpen(open === t.id ? null : t.id)} aria-pressed={open === t.id}
          className={`btn px-2.5 py-1 text-xs ${open === t.id ? 'border-blue-500 text-white' : ''}`}>{t.label}</button>
      ))}
    </span>
  );
}

export function ExamToolPanel({ examId, tool, onClose, preview = false }: { examId: string; tool: Tool | null; onClose: () => void; preview?: boolean }) {
  if (!tool) return null;
  const title = tool === 'files' ? 'Open-book files' : tool === 'notes' ? 'Note sheet' : tool === 'calc' ? 'Calculator' : 'Scratch paper';
  return (
    <aside className={`fixed bottom-0 right-0 top-0 z-[44] flex w-full flex-col border-l shadow-2xl ${tool === 'files' ? 'sm:w-[min(640px,55vw)]' : 'sm:w-[420px]'}`} style={{ background: 'var(--surface)' }}
      aria-label={title}>
      <div className="flex items-center justify-between border-b px-4 py-3">
        <h2 className="font-semibold">{title}</h2>
        <button type="button" onClick={onClose} className="btn">Close</button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {/* each tool stays mounted while its panel is open; scratch work is also kept on this computer */}
        {tool === 'files' && <OpenBookViewer examId={examId} preview={preview} />}
        {tool === 'notes' && (preview ? <TeacherNotesViewer examId={examId} /> : <NotesViewer examId={examId} />)}
        {tool === 'calc' && <Calculator />}
        {tool === 'scratch' && <ScratchPaper examId={examId} />}
      </div>
    </aside>
  );
}

// ------------------------------------------------------------------ note sheet

function NotesViewer({ examId }: { examId: string }) {
  const [meta, setMeta] = useState<{ shared: boolean; mine: { name: string } | null } | null>(null);
  const [which, setWhich] = useState<'shared' | 'mine'>('shared');
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(false);

  useEffect(() => {
    fetch(`/api/student/exams/${examId}/note`, { cache: 'no-store' }).then((r) => r.json()).then((d) => {
      setMeta({ shared: !!d.shared, mine: d.mine ?? null });
      setWhich(d.shared ? 'shared' : 'mine');
    }).catch(() => setError('Could not load the note sheet'));
  }, [examId]);

  useEffect(() => {
    if (!meta || (which === 'shared' ? !meta.shared : !meta.mine)) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    fetch(`/api/student/exams/${examId}/note?file=${which}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.blob() : r.json().then((d) => Promise.reject(new Error(d.error)))))
      .then((b) => { if (cancelled) return; objectUrl = URL.createObjectURL(b); setUrl(objectUrl); })
      .catch((e) => { if (!cancelled) setError(e.message || 'Could not open the note sheet'); });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); setUrl(null); };
  }, [examId, meta, which]);

  if (error) return <p className="text-sm text-red-400">{error}</p>;
  if (!meta) return <p className="text-sm text-slate-400">Loading…</p>;
  if (!meta.shared && !meta.mine) return <p className="text-sm text-slate-400">There is no note sheet for this exam.</p>;
  return (
    <div>
      {meta.shared && meta.mine && (
        <div className="seg mb-3" role="group" aria-label="Which note sheet">
          <button type="button" aria-pressed={which === 'shared'} onClick={() => setWhich('shared')}>Teacher’s sheet</button>
          <button type="button" aria-pressed={which === 'mine'} onClick={() => setWhich('mine')}>My sheet</button>
        </div>
      )}
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={which === 'shared' ? 'Teacher’s note sheet' : 'My note sheet'} onClick={() => setZoom(!zoom)}
          className={`rounded-lg border bg-white ${zoom ? 'max-w-none cursor-zoom-out' : 'w-full cursor-zoom-in'}`} draggable={false} />
      ) : <p className="text-sm text-slate-400">Opening…</p>}
      <p className="mt-2 text-xs text-slate-500">Click the picture to zoom.</p>
    </div>
  );
}

// the teacher's test run: the sheet for everyone, as students will see it
function TeacherNotesViewer({ examId }: { examId: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'none' | 'error' | 'ok'>('loading');
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    fetch(`/api/teacher/exams/${examId}/notes`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        const sid = d?.shared?.id;
        if (!sid) { if (!cancelled) setState('none'); return; }
        return fetch(`/api/teacher/exams/${examId}/notes/${sid}`, { cache: 'no-store' })
          .then((r) => (r.ok ? r.blob() : Promise.reject(new Error())))
          .then((b) => { if (cancelled) return; objectUrl = URL.createObjectURL(b); setUrl(objectUrl); setState('ok'); });
      })
      .catch(() => { if (!cancelled) setState('error'); });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [examId]);
  if (state === 'loading') return <p className="text-sm text-slate-400">Loading…</p>;
  if (state === 'error') return <p className="text-sm text-red-400">Could not open the note sheet</p>;
  if (state === 'none') return <p className="text-sm text-slate-400">No note sheet uploaded for everyone yet. Upload it in 🗓 Details &amp; notes. (Students&apos; own sheets appear here for them.)</p>;
  return (
    <div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url!} alt="Note sheet" onClick={() => setZoom(!zoom)}
        className={`rounded-lg border bg-white ${zoom ? 'max-w-none cursor-zoom-out' : 'w-full cursor-zoom-in'}`} draggable={false} />
      <p className="mt-2 text-xs text-slate-500">Click the picture to zoom.</p>
    </div>
  );
}

// ------------------------------------------------------------------ calculator (no eval: a small state machine)

const fmt = (n: number) => {
  if (!Number.isFinite(n)) return 'Error';
  const s = String(Number(n.toPrecision(12)));
  return s.length > 16 ? n.toExponential(8) : s;
};
const apply = (a: number, op: string, b: number) => (op === '+' ? a + b : op === '−' ? a - b : op === '×' ? a * b : b === 0 ? NaN : a / b);

// one calculator key (outside Calculator, so React keeps the same buttons between presses)
function K({ label, onClick, cls = '' }: { label: string; onClick: () => void; cls?: string }) {
  return (
    <button type="button" onClick={onClick} className={`rounded-xl border py-3 text-lg font-semibold transition hover:brightness-125 ${cls}`}
      style={cls ? undefined : { background: 'var(--surface-2)' }}>{label}</button>
  );
}

function Calculator() {
  const [display, setDisplay] = useState('0');
  const [acc, setAcc] = useState<number | null>(null);
  const [op, setOp] = useState<string | null>(null);
  const [fresh, setFresh] = useState(true);

  const digit = (d: string) => {
    if (display === 'Error' || fresh) { setDisplay(d === '.' ? '0.' : d); setFresh(false); return; }
    if (d === '.' && display.includes('.')) return;
    if (display.replace(/[-.]/g, '').length >= 14) return;
    setDisplay(display === '0' && d !== '.' ? d : display + d);
  };
  const operator = (o: string) => {
    const cur = Number(display);
    if (acc !== null && op && !fresh) { const r = apply(acc, op, cur); setAcc(Number.isFinite(r) ? r : null); setDisplay(fmt(r)); }
    else setAcc(cur);
    setOp(o); setFresh(true);
  };
  const equals = () => {
    if (acc === null || !op) return;
    setDisplay(fmt(apply(acc, op, Number(display)))); setAcc(null); setOp(null); setFresh(true);
  };
  const clear = () => { setDisplay('0'); setAcc(null); setOp(null); setFresh(true); };
  const back = () => { if (fresh || display === 'Error') return; setDisplay(display.length > 1 && display !== '-0' ? display.slice(0, -1) : '0'); };
  const percent = () => { setDisplay(fmt(Number(display) / 100)); setFresh(true); };
  const sign = () => { if (display !== '0' && display !== 'Error') setDisplay(display.startsWith('-') ? display.slice(1) : '-' + display); };

  return (
    <div className="mx-auto max-w-xs">
      <div className="mb-3 rounded-xl border px-4 py-3 text-right" style={{ background: 'var(--surface-2)' }}>
        <div className="h-4 text-xs text-slate-500">{acc !== null && op ? `${fmt(acc)} ${op}` : ''}</div>
        <div className="truncate font-mono text-3xl font-bold tabular-nums text-white" aria-live="polite">{display}</div>
      </div>
      <div className="grid grid-cols-4 gap-2">
        <K label="C" onClick={clear} cls="bg-red-500/20 text-red-300" /><K label="⌫" onClick={back} /><K label="%" onClick={percent} /><K label="÷" onClick={() => operator('÷')} cls="bg-blue-600/30 text-blue-200" />
        <K label="7" onClick={() => digit('7')} /><K label="8" onClick={() => digit('8')} /><K label="9" onClick={() => digit('9')} /><K label="×" onClick={() => operator('×')} cls="bg-blue-600/30 text-blue-200" />
        <K label="4" onClick={() => digit('4')} /><K label="5" onClick={() => digit('5')} /><K label="6" onClick={() => digit('6')} /><K label="−" onClick={() => operator('−')} cls="bg-blue-600/30 text-blue-200" />
        <K label="1" onClick={() => digit('1')} /><K label="2" onClick={() => digit('2')} /><K label="3" onClick={() => digit('3')} /><K label="+" onClick={() => operator('+')} cls="bg-blue-600/30 text-blue-200" />
        <K label="±" onClick={sign} /><K label="0" onClick={() => digit('0')} /><K label="." onClick={() => digit('.')} /><K label="=" onClick={equals} cls="bg-blue-600 text-white" />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ scratch paper

function ScratchPaper({ examId }: { examId: string }) {
  const key = `wasabi.scratch.${examId}`;
  const [mode, setMode] = useState<'type' | 'draw'>('type');
  const [text, setText] = useState(() => { try { return localStorage.getItem(`${key}.text`) ?? ''; } catch { return ''; } });
  useEffect(() => { try { localStorage.setItem(`${key}.text`, text); } catch {} }, [key, text]);

  return (
    <div>
      <div className="seg mb-3" role="group" aria-label="Scratch paper mode">
        <button type="button" aria-pressed={mode === 'type'} onClick={() => setMode('type')}>Type</button>
        <button type="button" aria-pressed={mode === 'draw'} onClick={() => setMode('draw')}>Draw</button>
      </div>
      {mode === 'type'
        ? <textarea value={text} onChange={(e) => setText(e.target.value)} className="auth-input mt-0 h-[60vh] font-mono text-sm"
            placeholder="Work things out here. This is not handed in and nobody marks it." aria-label="Scratch paper" spellCheck={false} />
        : <DrawPad storageKey={`${key}.draw`} />}
      <p className="mt-2 text-xs text-slate-500">Only on this computer: not sent to your teacher and not marked.</p>
    </div>
  );
}

function DrawPad({ storageKey }: { storageKey: string }) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);
  const [erase, setErase] = useState(false);
  const [askClear, setAskClear] = useState(false); // our own yes / no: a browser confirm() would leave fullscreen

  // restore what was drawn before (kept on this computer only)
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.clientWidth * ratio;
    c.height = c.clientHeight * ratio;
    const ctx = c.getContext('2d')!;
    ctx.scale(ratio, ratio);
    let saved: string | null = null;
    try { saved = localStorage.getItem(storageKey); } catch {}
    if (saved) { const img = new Image(); img.onload = () => ctx.drawImage(img, 0, 0, c.clientWidth, c.clientHeight); img.src = saved; }
  }, [storageKey]);

  const save = useCallback(() => { try { localStorage.setItem(storageKey, canvas.current!.toDataURL('image/png')); } catch {} }, [storageKey]);
  const pos = (e: React.PointerEvent) => { const r = canvas.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const down = (e: React.PointerEvent) => {
    drawing.current = true;
    canvas.current!.setPointerCapture(e.pointerId);
    const ctx = canvas.current!.getContext('2d')!; const p = pos(e);
    ctx.beginPath(); ctx.moveTo(p.x, p.y);
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const ctx = canvas.current!.getContext('2d')!; const p = pos(e);
    ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    ctx.strokeStyle = '#e5e9f0'; ctx.lineWidth = erase ? 18 : 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.lineTo(p.x, p.y); ctx.stroke();
  };
  const up = () => { if (drawing.current) { drawing.current = false; save(); } };
  const clear = () => { const c = canvas.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); save(); };

  return (
    <div>
      <div className="mb-2 flex gap-2">
        <button type="button" onClick={() => setErase(false)} aria-pressed={!erase} className={`btn ${!erase ? 'border-blue-500 text-white' : ''}`}>✏️ Pen</button>
        <button type="button" onClick={() => setErase(true)} aria-pressed={erase} className={`btn ${erase ? 'border-blue-500 text-white' : ''}`}>🧽 Eraser</button>
        {askClear ? (
          <span className="ml-auto flex items-center gap-1.5 text-sm">
            Clear everything?
            <button type="button" onClick={() => { clear(); setAskClear(false); }} className="btn btn-danger px-2.5">Yes, clear</button>
            <button type="button" onClick={() => setAskClear(false)} className="btn px-2.5">No</button>
          </span>
        ) : (
          <button type="button" onClick={() => setAskClear(true)} className="btn btn-danger ml-auto">Clear</button>
        )}
      </div>
      <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        className="h-[55vh] w-full touch-none rounded-lg border" style={{ background: 'var(--surface-2)', cursor: erase ? 'cell' : 'crosshair' }}
        aria-label="Drawing area" />
    </div>
  );
}
