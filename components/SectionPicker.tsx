'use client';
// components/SectionPicker.tsx — choose a course's sections by tapping: A B C D E F (+ your own name, e.g. "Morning").
// The value stays a comma list ("A, B, C") as the course APIs expect. At least one section is always kept.
import { useState } from 'react';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const split = (v: string) => [...new Set(v.split(/[,\n]/).map((x) => x.trim()).filter(Boolean))];

export default function SectionPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const picked = split(value);
  const [extra, setExtra] = useState('');
  const set = (list: string[]) => {
    const order = (x: string) => (LETTERS.includes(x) ? LETTERS.indexOf(x) : 100);
    onChange([...list].sort((a, b) => order(a) - order(b) || a.localeCompare(b)).join(', '));
  };
  const toggle = (s: string) => {
    if (picked.includes(s)) { if (picked.length > 1) set(picked.filter((x) => x !== s)); }
    else set([...picked, s]);
  };
  const addOwn = () => {
    const n = extra.trim().slice(0, 50);
    if (n && !picked.includes(n)) set([...picked, n]);
    setExtra('');
  };
  const custom = picked.filter((x) => !LETTERS.includes(x));
  const chip = (on: boolean) => `h-8 min-w-8 rounded-md border px-2 text-sm font-semibold ${on ? 'border-blue-500 bg-blue-500/20 text-slate-100' : 'text-slate-400 hover:text-slate-200'}`;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Sections">
        {LETTERS.map((s) => (
          <button key={s} type="button" aria-pressed={picked.includes(s)} onClick={() => toggle(s)} className={chip(picked.includes(s))}>{s}</button>
        ))}
        {custom.map((s) => (
          <button key={s} type="button" aria-pressed onClick={() => toggle(s)} className={chip(true)} title="Tap to remove">{s} ✕</button>
        ))}
        <input className="auth-input mt-0 h-8 w-28 py-0 text-sm" placeholder="+ other name" value={extra} maxLength={50}
          onChange={(e) => setExtra(e.target.value.replace(/,/g, ''))}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOwn(); } }} onBlur={addOwn} aria-label="Add a section with another name" />
      </div>
      <p className="mt-1 text-xs text-slate-400">{picked.length} section{picked.length === 1 ? '' : 's'}: {picked.join(', ')} · tap to add or remove; more can be added later</p>
    </div>
  );
}
