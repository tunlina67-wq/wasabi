'use client';
// components/EvidenceReport.tsx   — NEW FILE
// The teacher's evidence report for one attempt: DEMO banner, the "full run" summary (every function,
// on or off, with how many events it recorded) and one row per violation. The system only records
// evidence: "confirmed" means the evidence is solid, not that the student cheated. The teacher decides.
import { useMemo } from 'react';
import { localTime, reportToCsv, type Report } from '@/utils/violationReport';

const LEVEL_CLS = { note: 'opacity-80', warning: 'text-amber-500', serious: 'font-semibold text-red-500', review: 'text-sky-500' } as const;

export default function EvidenceReport({ report, onView }: { report: Report; onView: (snapshotId: number) => void }) {
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);
  const { runSummary: s, header: h } = report;

  function download() {
    const csv = '﻿' + reportToCsv(report, tz); // the mark at the start makes Excel read accents correctly
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${report.demo ? 'DEMO-' : ''}violations-${h.studentName.replace(/[^\w-]+/g, '_')}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const EVIDENCE_CLS: Record<string, string> = { confirmed: 'badge-bad', review: 'badge-info', possible: 'badge-warn' };
  const LEVEL_BADGE: Record<string, string> = { serious: 'badge-bad', warning: 'badge-warn', review: 'badge-info', note: '' };

  return (
    <section className="mb-6 rounded-lg border p-4">
      {report.banner && (
        <p className="mb-4 rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-bold text-black">{report.banner}</p>
      )}

      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">Evidence report</p>
          <h2 className="text-xl font-bold">{h.studentName}</h2>
          <p className="mt-1 text-sm text-slate-400">
            Student no. {h.studentNo ?? 'not recorded'} · {h.exam} · Set {h.set ?? '—'} · {h.mode}
          </p>
          <p className="mt-1 flex flex-wrap gap-1.5">
            <span className={`badge ${h.rejoinCount >= 3 ? 'badge-bad' : h.rejoinCount > 0 ? 'badge-warn' : ''}`}>Rejoin requests {h.rejoinCount} / 3</span>
            {h.banReason && <span className="badge badge-bad">Removed: {h.banReason}</span>}
            <span className="badge">Times: UTC + {tz}</span>
          </p>
        </div>
        <button onClick={download} disabled={report.violations.length === 0} className="btn">⬇ Download CSV</button>
      </div>

      {/* totals */}
      <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-5">
        <div className="stat"><div className="stat-value">{s.totals.violations}</div><div className="stat-label">to review</div></div>
        <div className="stat"><div className="stat-value text-red-400">{s.totals.serious}</div><div className="stat-label">serious</div></div>
        <div className="stat"><div className="stat-value text-amber-400">{s.totals.warning}</div><div className="stat-label">warnings</div></div>
        <div className="stat"><div className="stat-value text-sky-400">{s.totals.review}</div><div className="stat-label">teacher decides</div></div>
        <div className="stat"><div className="stat-value text-slate-300">{s.totals.note}</div><div className="stat-label">notes</div></div>
      </div>

      {/* full run: every function, on or off */}
      <h3 className="mb-1 text-sm font-semibold">What was being watched</h3>
      <p className="mb-2 text-xs text-slate-400">
        A function that was on and recorded nothing is a clean result. A function that was off was not watching.
        {s.warningLimit != null && ` Warnings before an event counts as serious: ${s.warningLimit}.`}
        {' '}{s.totals.confirmed} confirmed · {s.totals.possible} possible.
      </p>
      <ul className="mb-5 flex flex-wrap gap-1.5">
        {s.functions.map((f) => (
          <li key={f.key} className={`badge ${!f.on ? 'opacity-40' : f.events > 0 ? 'badge-warn' : 'badge-ok'}`}>
            {f.on ? (f.events > 0 ? '●' : '✓') : '○'} {f.label}{f.on ? ` · ${f.events}` : ' · off'}
          </li>
        ))}
      </ul>

      {/* one row per violation */}
      <h3 className="mb-2 text-sm font-semibold">Violations</h3>
      {report.violations.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-slate-400">✓ Nothing to review.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Time (UTC)</th><th>Local</th><th>Event</th><th>Level</th><th>Signal</th><th>Snapshot</th><th>Evidence</th></tr>
            </thead>
            <tbody>
              {report.violations.map((v) => (
                <tr key={String(v.id)} className="align-top">
                  <td className="font-mono text-xs text-slate-400">{v.timeUtc.replace('T', ' ').slice(0, 19)}</td>
                  <td className="whitespace-nowrap text-xs">{localTime(v.timeUtc, tz)}</td>
                  <td className="font-medium text-slate-100">{v.label}</td>
                  <td><span className={`badge uppercase ${LEVEL_BADGE[v.level] ?? ''} ${LEVEL_CLS[v.level] && v.level === 'note' ? 'opacity-80' : ''}`}>{v.level === 'review' ? 'for review' : v.level}</span></td>
                  <td className="text-xs text-slate-400">{v.signal || '—'}</td>
                  <td>
                    {v.snapshotId
                      ? <button onClick={() => onView(v.snapshotId!)} className="btn px-2 py-0.5 text-xs">🖼 {v.snapshotKind}</button>
                      : <span className="text-xs text-slate-500">none</span>}
                  </td>
                  <td>
                    <span className={`badge ${EVIDENCE_CLS[v.evidence] ?? 'badge-warn'}`}>{v.evidence === 'review' ? 'teacher decides' : v.evidence}</span>
                    <p className="mt-1 max-w-xs text-xs text-slate-400">{v.evidenceWhy}</p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
