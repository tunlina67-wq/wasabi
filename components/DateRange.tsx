'use client';
// components/DateRange.tsx — "when": All time · Today · Last 7 days · Last 30 days · This month · This year, or From–To.
// The admin lists (students, teachers, courses, exams, grades) filter by it, and their Download report uses the same range.
// The days are the admin's own (local) days; the server gets exact instants (?from=…&to=…, utils/dateRange.ts).
import { useState } from 'react';
import Icon from '@/components/Icon';

export type Range = { from: string; to: string }; // 'YYYY-MM-DD' or '' (open)
export const ALL_TIME: Range = { from: '', to: '' };

const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function preset(k: string): Range {
  const now = new Date();
  const back = (n: number) => { const d = new Date(now); d.setDate(d.getDate() - n); return d; };
  if (k === 'today') return { from: day(now), to: day(now) };
  if (k === '7') return { from: day(back(6)), to: day(now) };
  if (k === '30') return { from: day(back(29)), to: day(now) };
  if (k === 'month') return { from: day(new Date(now.getFullYear(), now.getMonth(), 1)), to: day(now) };
  if (k === 'year') return { from: day(new Date(now.getFullYear(), 0, 1)), to: day(now) };
  return ALL_TIME;
}
const PRESETS: [string, string][] = [['all', 'All time'], ['today', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['month', 'This month'], ['year', 'This year']];

// the query string part for the API: from = the start of the first day, to = the end of the last day (local time)
export function rangeQuery(r: Range): string {
  const sp = new URLSearchParams();
  if (r.from) sp.set('from', new Date(`${r.from}T00:00:00`).toISOString());
  if (r.to) { const t = new Date(`${r.to}T00:00:00`); t.setDate(t.getDate() + 1); sp.set('to', t.toISOString()); }
  const s = sp.toString();
  return s ? `&${s}` : '';
}
// "1 Nov 2026 – today", for the line above a list
export function rangeText(r: Range): string {
  const f = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  const today = day(new Date());
  if (!r.from && !r.to) return 'all time';
  if (r.from && r.from === r.to) return r.from === today ? 'today' : f(r.from);
  return `${r.from ? f(r.from) : 'the start'} – ${!r.to || r.to === today ? 'today' : f(r.to)}`;
}

export default function DateRange({ value, onChange, label = 'Joined' }: { value: Range; onChange: (r: Range) => void; label?: string }) {
  const [custom, setCustom] = useState(false);
  const which = PRESETS.find(([k]) => { const p = preset(k); return p.from === value.from && p.to === value.to; })?.[0];
  return (
    <div className="date-range">
      <span className="date-range-label">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map(([k, t]) => (
          <button key={k} type="button" aria-pressed={!custom && which === k} onClick={() => { setCustom(false); onChange(preset(k)); }} className="chip-filter">{t}</button>
        ))}
        <button type="button" aria-pressed={custom || (!which && !!(value.from || value.to))} onClick={() => setCustom(true)} className="chip-filter"><Icon name="calendar" size={14} className="mr-1.5" />From – to</button>
      </div>
      {(custom || (!which && !!(value.from || value.to))) && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="flex items-center gap-1.5">From <input type="date" value={value.from} max={value.to || undefined} onChange={(e) => onChange({ ...value, from: e.target.value })} className="date-input" /></label>
          <label className="flex items-center gap-1.5">to <input type="date" value={value.to} min={value.from || undefined} onChange={(e) => onChange({ ...value, to: e.target.value })} className="date-input" /></label>
          {(value.from || value.to) && <button type="button" onClick={() => { setCustom(false); onChange(ALL_TIME); }} className="text-xs text-slate-400 hover:text-slate-200">clear</button>}
        </div>
      )}
    </div>
  );
}
