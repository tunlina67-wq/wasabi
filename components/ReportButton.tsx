'use client';
// components/ReportButton.tsx — "Generate report": fetches every row that matches the list's search and filters
// (the list API with all=1, not only the page on screen) and shows it as a report sheet first.
// From there: Print (or Save as PDF in the print dialog), or Download CSV (opens in Excel / Sheets).
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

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

const show = (v: unknown) => (v == null ? '' : v instanceof Date ? v.toLocaleString() : String(v));

// "wasabi-grades-exam" → "Grades exam"
const titleOf = (name: string) => { const t = name.replace(/^wasabi-/, '').replace(/-/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };

// the filters a reader can understand from the query (ids of teachers / courses are left out)
function filtersOf(url: string): string[] {
  const sp = new URL(url, 'http://x').searchParams;
  const out: string[] = [];
  const day = (s: string) => new Date(s).toLocaleDateString('sv-SE');
  const from = sp.get('from'), to = sp.get('to');
  if (from || to) out.push(`${from ? day(from) : '…'} – ${to ? day(new Date(new Date(to).getTime() - 1).toISOString()) : 'today'}`);
  for (const k of ['status', 'phase', 'state']) { const v = sp.get(k); if (v && v !== 'all') out.push(`${k}: ${v}`); }
  if (sp.get('teacherId') || sp.get('courseId') || sp.get('sectionId')) out.push('teacher / course / section filter on');
  const q = sp.get('q'); if (q) out.push(`search “${q}”`);
  return out;
}

export default function ReportButton<T>({ url, pick, rows: given, filterNote, cols, name, title, label = 'Generate report' }: {
  url?: string;                      // the list API with the current search / filters (all=1 is added here)
  pick?: (data: any) => T[];         // the rows in its answer
  rows?: T[];                        // or: the rows themselves, already filtered on the page (the Reports tab)
  filterNote?: string;               // with rows: what they were filtered by
  cols: Col<T>[];
  name: string;                      // file name, without the date and .csv
  title?: string;                    // report heading (default: from the name)
  label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [rows, setRows] = useState<T[] | null>(null);
  const [made, setMade] = useState<Date | null>(null);

  async function generate() {
    if (given) { setRows(given); setMade(new Date()); return; }
    if (!url || !pick) return;
    setBusy(true); setErr('');
    try {
      const r = await fetch(url + (url.includes('?') ? '&' : '?') + 'all=1', { cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? 'Could not make the report');
      setRows(pick(d)); setMade(new Date());
    } catch (e: any) {
      setErr(e?.message ?? 'Could not make the report');
    } finally {
      setBusy(false);
    }
  }

  function download() {
    if (!rows) return;
    const blob = new Blob([toCsv(rows, cols)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${name}-${new Date().toLocaleDateString('sv-SE')}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // Esc closes; while open, printing shows only the report (see .report-printing in globals.css)
  useEffect(() => {
    if (!rows) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setRows(null); };
    document.addEventListener('keydown', esc);
    document.body.classList.add('report-printing');
    return () => { document.removeEventListener('keydown', esc); document.body.classList.remove('report-printing'); };
  }, [rows]);

  const heading = title ?? `${titleOf(name)} report`;
  const filters = given ? (filterNote ? [filterNote] : []) : filtersOf(url ?? '');

  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" onClick={generate} disabled={busy} className="btn" title="Every row that matches the search and filters, as a report you can print or download">
        {busy ? 'Generating the report…' : <><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="inline-block align-[-3px] mr-1.5"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></svg>{label}</>}
      </button>
      {err && <span className="text-xs text-red-400">{err}</span>}
      {rows && made && createPortal(
        <div className="report-backdrop" role="dialog" aria-modal="true" aria-label={heading} onMouseDown={(e) => { if (e.target === e.currentTarget) setRows(null); }}>
          <div className="report-box">
            <div className="report-actions">
              <b className="mr-auto">Report ready · {rows.length} row{rows.length === 1 ? '' : 's'}</b>
              <button type="button" className="btn btn-primary" onClick={() => window.print()} disabled={!rows.length}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="inline-block align-[-3px] mr-1.5"><path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><path d="M6 14h12v7H6Z" /></svg>Print / Save as PDF</button>
              <button type="button" className="btn" onClick={download} disabled={!rows.length}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="inline-block align-[-3px] mr-1.5"><path d="M12 3v12M7 10l5 5 5-5M5 21h14" /></svg>Download CSV</button>
              <button type="button" className="btn" onClick={() => setRows(null)} aria-label="Close">✕</button>
            </div>
            <div className="report-sheet">
              <header className="report-head">
                <div>
                  <h2>{heading}</h2>
                  <p>WASABI · generated {made.toLocaleString()}</p>
                </div>
                <div className="report-count"><b>{rows.length}</b><span>row{rows.length === 1 ? '' : 's'}</span></div>
              </header>
              <p className="report-filters">{filters.length ? <>Filters: {filters.join(' · ')}</> : 'All records (no filters)'}</p>
              {rows.length === 0 ? <p className="report-empty">Nothing matches these filters.</p> : (
                <table className="report-table">
                  <thead><tr><th>#</th>{cols.map(([h]) => <th key={h}>{h}</th>)}</tr></thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={i}><td>{i + 1}</td>{cols.map(([h, f]) => <td key={h}>{show(f(r))}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="report-foot">End of report · {rows.length} row{rows.length === 1 ? '' : 's'}</p>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </span>
  );
}
