'use client';
// components/SearchSelect.tsx — a dropdown you can type into (for long lists: courses, teachers).
// Click it, type part of a code / name / term, pick with the mouse or ↑ ↓ Enter; Esc closes.
import { useEffect, useMemo, useRef, useState } from 'react';

export type Option = { value: string; label: string; hint?: string };

export default function SearchSelect({ value, onChange, options, allLabel, placeholder = 'Type to search…', label, width = '18rem', disabled }: {
  value: string; onChange: (v: string) => void; options: Option[]; allLabel: string;
  placeholder?: string; label: string; width?: string; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement | null>(null);
  const list = useRef<HTMLUListElement | null>(null);

  // close when clicking anywhere else
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  // every word typed must appear somewhere (code, name, term, email …)
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const all: Option[] = [{ value: '', label: allLabel }, ...options];
    return words.length ? all.filter((o) => o.value && words.every((w) => `${o.label} ${o.hint ?? ''}`.toLowerCase().includes(w))) : all;
  }, [q, options, allLabel]);
  useEffect(() => { setAt(0); }, [q, open]);
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: 'nearest' }); }, [at]);

  const current = options.find((o) => o.value === value);
  const pick = (v: string) => { onChange(v); setOpen(false); setQ(''); };

  return (
    <div ref={box} className="relative" style={{ width, maxWidth: '100%' }}>
      <button type="button" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-label={label}
        onClick={() => setOpen(!open)} className="date-input flex w-full items-center justify-between gap-2 text-left">
        <span className={`truncate ${current ? '' : 'text-slate-400'}`}>{current ? current.label : allLabel}</span>
        <span aria-hidden className="text-xs text-slate-400">▾</span>
      </button>
      {open && (
        <div className="search-select-pop">
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label={`Search ${label.toLowerCase()}`}
            className="search-select-input"
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(shown.length - 1, i + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
              else if (e.key === 'Enter') { e.preventDefault(); if (shown[at]) pick(shown[at].value); }
              else if (e.key === 'Escape') { setOpen(false); }
            }} />
          <ul ref={list} role="listbox" aria-label={label} className="search-select-list">
            {shown.length === 0 && <li className="px-3 py-2 text-sm text-slate-400">Nothing matches “{q}”</li>}
            {shown.map((o, i) => (
              <li key={o.value || 'all'} role="option" aria-selected={o.value === value}
                onMouseEnter={() => setAt(i)} onMouseDown={(e) => { e.preventDefault(); pick(o.value); }}
                className={`search-select-opt ${i === at ? 'search-select-at' : ''} ${o.value === value ? 'font-semibold' : ''}`}>
                <span className="block truncate">{o.value === value && '✓ '}{o.label}</span>
                {o.hint && <span className="block truncate text-xs text-slate-400">{o.hint}</span>}
              </li>
            ))}
          </ul>
          <p className="search-select-foot">{shown.filter((o) => o.value).length} of {options.length}</p>
        </div>
      )}
    </div>
  );
}
