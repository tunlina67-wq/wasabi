'use client';
// components/ReportButton.tsx — "⬇ Download report": fetches every row that matches the list's search and filters
// (the list API with all=1, not only the page on screen) and saves it as a CSV file that opens in Excel / Sheets.
import { useState } from 'react';

export type Col<T> = [header: string, value: (row: T) => unknown];

// one CSV cell: quoted when needed; a value starting with = + - @ is prefixed with ' so a spreadsheet never runs it
function cell(v: unknown): string {
  if (v == null) return '';
  let s = v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?%?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv<T>(rows: T[], cols: Col<T>[]): string {
  const lines = [cols.map(([h]) => cell(h)).join(',')];
  for (const r of rows) lines.push(cols.map(([, f]) => cell(f(r))).join(','));
  return '﻿' + lines.join('\r\n'); // the BOM: Excel reads the names (Thai, accents …) correctly
}

export const dateCell = (s: string | null | undefined) => (s ? new Date(s).toLocaleString('sv-SE').slice(0, 16) : ''); // 2026-11-26 14:05

export default function ReportButton<T>({ url, pick, cols, name, label = 'Download report' }: {
  url: string;                       // the list API with the current search / filters (all=1 is added here)
  pick: (data: any) => T[];          // the rows in its answer
  cols: Col<T>[];
  name: string;                      // file name, without the date and .csv
  label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function go() {
    setBusy(true); setErr('');
    try {
      const r = await fetch(url + (url.includes('?') ? '&' : '?') + 'all=1', { cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? 'Could not make the report');
      const blob = new Blob([toCsv(pick(d), cols)], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${name}-${new Date().toLocaleDateString('sv-SE')}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (e: any) {
      setErr(e?.message ?? 'Could not make the report');
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" onClick={go} disabled={busy} className="btn" title="Every row that matches the search and filters, as a CSV file (Excel, Google Sheets)">
        {busy ? 'Making the report…' : `⬇ ${label}`}
      </button>
      {err && <span className="text-xs text-red-400">{err}</span>}
    </span>
  );
}
