'use client';
// components/EvidenceReport.tsx
// The teacher's evidence report for one attempt: the serious violations grouped by kind (how many times, at what times,
// with the screen / camera picture of each moment), the warnings folded below, and the counts of screenshot / switch /
// fullscreen attempts and technical issues. Times are the teacher's local time. The system only records evidence:
// "confirmed" means the evidence is solid (a picture, or seen directly), not that the student cheated. The teacher decides.
import { useMemo } from 'react';
import { ATTEMPT_COUNTERS, reportToCsv, type CounterKey, type Report, type Violation } from '@/utils/violationReport';

type Group = { type: string; label: string; items: Violation[]; confirmed: number };

function groupByKind(list: Violation[]): Group[] {
  const map = new Map<string, Group>();
  for (const v of list) {
    const g = map.get(v.type) ?? { type: v.type, label: v.label, items: [], confirmed: 0 };
    g.items.push(v);
    if (v.evidence === 'confirmed') g.confirmed++;
    map.set(v.type, g);
  }
  // the most frequent first; ties: the earliest first
  return [...map.values()].sort((a, b) => b.items.length - a.items.length || a.items[0].timeUtc.localeCompare(b.items[0].timeUtc));
}

export default function EvidenceReport({ report, onView }: { report: Report; onView: (snapshotId: number) => void }) {
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);
  const { runSummary: s, header: h } = report;
  const serious = useMemo(() => groupByKind(report.violations.filter((v) => v.level === 'serious')), [report]);
  const warnings = useMemo(() => groupByKind(report.violations.filter((v) => v.level === 'warning' || v.level === 'review')), [report]);
  const nSerious = serious.reduce((n, g) => n + g.items.length, 0);
  const nWarn = warnings.reduce((n, g) => n + g.items.length, 0);
  const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: tz });
  const watched = s.functions.filter((f) => f.on);

  function download() {
    const csv = '﻿' + reportToCsv(report, tz); // the mark at the start makes Excel read accents correctly
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${report.demo ? 'DEMO-' : ''}violations-${h.studentName.replace(/[^\w-]+/g, '_')}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  // one kind of violation: how many, and each moment (a picture where there is one)
  const KindCard = ({ g, tone }: { g: Group; tone: 'bad' | 'warn' }) => (
    <li className={`ev-kind ev-kind-${tone}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <span className={`ev-count ev-count-${tone}`}>×{g.items.length}</span>
          <b className={tone === 'bad' ? 'text-red-200' : 'text-amber-200'}>{g.label}</b>
        </span>
        {tone === 'bad' && (
          <span className={`badge ${g.confirmed ? 'badge-bad' : 'badge-warn'}`}
            title={g.confirmed ? 'A picture was taken, or the system saw it directly' : 'No picture or second signal: it can happen innocently'}>
            {g.confirmed ? `${g.confirmed} confirmed` : 'possible'}
          </span>
        )}
      </div>
      <p className="mt-2 flex flex-wrap gap-1.5">
        {g.items.map((v) => v.snapshotId ? (
          <button key={String(v.id)} type="button" onClick={() => onView(v.snapshotId!)} className="ev-time ev-time-pic" title={`${v.signal || v.label} · open the ${v.snapshotKind} picture`}>
            🖼 {clock(v.timeUtc)}
          </button>
        ) : (
          <span key={String(v.id)} className="ev-time" title={v.signal || v.evidenceWhy}>{clock(v.timeUtc)}</span>
        ))}
      </p>
    </li>
  );

  return (
    <section className="ev-report">
      {report.banner && <p className="mb-4 rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-bold text-black">{report.banner}</p>}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">Evidence report</p>
          <h2 className="text-xl font-bold">{h.studentName}</h2>
          <p className="mt-0.5 text-sm text-slate-400">ID {h.studentNo ?? '—'} · Set {h.set ?? '—'} · {h.mode}</p>
          <p className="mt-2 flex flex-wrap gap-1.5">
            {h.rejoinCount > 0 && <span className={`badge ${h.rejoinCount >= 3 ? 'badge-bad' : 'badge-warn'}`}>Rejoin requests {h.rejoinCount} / 3</span>}
            {h.banReason && <span className="badge badge-bad">Removed: {h.banReason}</span>}
            <span className="badge">🕒 your time ({tz})</span>
          </p>
        </div>
        <button onClick={download} disabled={report.violations.length === 0} className="btn">⬇ CSV</button>
      </div>

      {/* the counts */}
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <div className={`ev-stat ${nSerious ? 'ev-stat-bad' : ''}`}><b>{nSerious}</b><span>serious</span></div>
        <div className={`ev-stat ${nWarn ? 'ev-stat-warn' : ''}`}><b>{nWarn}</b><span>warnings</span></div>
        {(Object.keys(ATTEMPT_COUNTERS) as CounterKey[]).map((k) => (
          <div key={k} className={`ev-stat ${k === 'technical' && s.attempts?.[k] ? 'ev-stat-info' : ''}`}>
            <b>{s.attempts?.[k] ?? 0}</b><span>{ATTEMPT_COUNTERS[k].label}</span>
          </div>
        ))}
      </div>

      {/* serious violations: one card per kind, with every moment */}
      <h3 className="mb-2 mt-5 flex items-center gap-2 text-sm font-semibold">🔴 Serious violations</h3>
      {serious.length === 0 ? (
        <p className="rounded-xl border border-dashed p-5 text-center text-sm text-slate-400">✓ No serious violations.</p>
      ) : (
        <ul className="grid gap-2 md:grid-cols-2">{serious.map((g) => <KindCard key={g.type} g={g} tone="bad" />)}</ul>
      )}

      {/* warnings: never serious, folded */}
      {warnings.length > 0 && (
        <details className="ev-fold mt-3">
          <summary>🟡 Warnings <span className="ev-fold-n">{nWarn}</span> <span className="text-xs font-normal text-slate-500">· recorded, never serious</span></summary>
          <ul className="mt-2 grid gap-2 md:grid-cols-2">{warnings.map((g) => <KindCard key={g.type} g={g} tone="warn" />)}</ul>
        </details>
      )}

      {/* what was being watched, folded */}
      <details className="ev-fold mt-3">
        <summary>👁 What was being watched <span className="ev-fold-n">{watched.length}</span></summary>
        <p className="mb-2 mt-2 text-xs text-slate-400">A check that was on and recorded nothing is a clean result; a check that was off was not watching.</p>
        <ul className="flex flex-wrap gap-1.5">
          {s.functions.map((f) => (
            <li key={f.key} className={`badge ${!f.on ? 'opacity-40' : f.events > 0 ? 'badge-warn' : 'badge-ok'}`}>
              {f.on ? (f.events > 0 ? '●' : '✓') : '○'} {f.label}{f.on ? ` · ${f.events}` : ' · off'}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
