// utils/resultExport.ts
// What goes into the downloads (one student, or the whole exam as a zip):
//   result.html       a page to open or print, offline: marks per question, adjustment, final mark, decision, note,
//                     suggested rating, every violation with its evidence, and the photos (from the photos/ folder)
//   answers.csv       one row per question
//   violations.csv    one row per recorded event (the same file as the report page's CSV)
//   photos/…jpg       every camera and screen picture of the attempt
import { reportToCsv, localTime, labelOf } from '@/utils/violationReport';
import type { AttemptReport } from '@/utils/attemptReport';
import { safeName, type ZipWriter } from '@/utils/zip';

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const csvCell = (v: unknown) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // a student's text can't run as a spreadsheet formula
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsvText = (rows: unknown[][]) => '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');

export function validTimeZone(tz: string | null) {
  if (!tz) return 'UTC';
  try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return tz; } catch { return 'UTC'; }
}
const t = (d: unknown, tz: string) => (d ? localTime(new Date(d as string).toISOString(), tz) : '—');
const TYPE = { mcq: 'Multiple choice', mcq_multi: 'Multiple answers', fill_blank: 'Fill in the blank', paragraph: 'Paragraph' } as const;
const DECISION: Record<string, string> = { pending: 'Not reviewed', clear: 'Clear', flagged: 'Suspicious', cheating: 'Cheating' };

function answerText(q: AttemptReport['questions'][number]) {
  if (q.type === 'mcq' || q.type === 'mcq_multi') {
    const picked = q.type === 'mcq' ? (q.answer?.optionId ? [q.answer.optionId] : []) : (q.answer?.optionIds ?? []);
    return picked.map((id) => { const j = q.options.findIndex((o) => o.id === id); return j < 0 ? '' : `${String.fromCharCode(65 + j)}. ${q.options[j].text}`; }).join(' · ');
  }
  return q.answer?.text ?? '';
}
function correctText(q: AttemptReport['questions'][number]) {
  if (q.type === 'paragraph') return '';
  if (q.type === 'fill_blank') return (q.accepted ?? []).join(', ');
  return q.options.map((o, j) => (o.correct ? `${String.fromCharCode(65 + j)}. ${o.text}` : null)).filter(Boolean).join(' · ');
}
const markOf = (q: AttemptReport['questions'][number]) => q.score ?? q.autoScore ?? (q.type === 'paragraph' ? null : 0);

export function photoName(s: AttemptReport['snapshots'][number], tz: string) {
  const when = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
    .format(new Date(s.at)).replace(/:/g, '-');
  return `photos/${when}_${s.kind}_${safeName(s.reason, 30)}_${s.id}.jpg`;
}

export function answersCsv(r: AttemptReport) {
  return toCsvText([
    ['Question', 'Type', 'Question text', 'Answer', 'Correct answer', 'Automatic mark', 'Teacher mark', 'Mark', 'Points'],
    ...r.questions.map((q, i) => [i + 1, TYPE[q.type], q.text, answerText(q), correctText(q), q.autoScore ?? '', q.score ?? '', markOf(q) ?? 'to mark', q.points]),
    [],
    ['', '', 'Questions total', '', '', '', '', r.marks.questionsTotal, r.marks.max],
    ['', '', 'Teacher adjustment', r.marks.adjustReason ?? '', '', '', '', r.marks.adjust, ''],
    ['', '', 'Final mark', '', '', '', '', r.marks.final, r.marks.max],
  ]);
}

export function resultHtml(r: AttemptReport, tz: string) {
  const a = r.attempt;
  type Snap = AttemptReport['snapshots'][number];
  const photoOf = new Map<number, string>(r.snapshots.filter((s: Snap) => !s.purgedAt).map((s: Snap) => [s.id, photoName(s, tz)] as [number, string]));
  const sugg = r.suggestion;
  const lvl = (l: string) => (l === 'serious' ? '#dc2626' : l === 'warning' ? '#d97706' : l === 'review' ? '#0284c7' : '#64748b');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(r.student.name)} – ${esc(r.exam.title)}</title>
<style>
body{font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;color:#0f172a;background:#fff;margin:0;padding:24px;max-width:1000px}
h1{font-size:22px;margin:0}h2{font-size:16px;margin:28px 0 8px;border-bottom:2px solid #e2e8f0;padding-bottom:4px}
.muted{color:#64748b}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:12px}
.box{border:1px solid #e2e8f0;border-radius:8px;padding:8px 12px}.big{font-size:22px;font-weight:700}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{border-bottom:1px solid #e2e8f0;padding:6px;text-align:left;vertical-align:top}
th{background:#f8fafc}.pre{white-space:pre-wrap}.ok{color:#16a34a}.bad{color:#dc2626}
.photos{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.photos figure{margin:0}.photos img{width:100%;border:1px solid #cbd5e1;border-radius:6px}
.photos figcaption{font-size:11px;color:#64748b}.demo{background:#f59e0b;color:#000;padding:2px 8px;border-radius:4px;font-weight:700}
@media print{body{padding:0}.photos{grid-template-columns:repeat(3,1fr)}h2{break-after:avoid}tr,figure{break-inside:avoid}}
</style></head><body>
${r.report.demo ? '<p><span class="demo">DEMO – practice exam, not graded</span></p>' : ''}
<p class="muted">${esc(r.exam.course)}${r.exam.semester ? ` · ${esc(r.exam.semester)}` : ''} · ${esc(r.exam.title)} · ${esc(r.exam.mode)}</p>
<h1>${esc(r.student.name)}</h1>
<p class="muted">${esc(r.student.email)} · Set ${esc(a.set ?? '—')} · ${esc(a.status.replace('_', ' '))} · started ${esc(t(a.startedAt, tz))} · handed in ${esc(t(a.submittedAt, tz))}${a.banReason ? ` · <b class="bad">removed: ${esc(a.banReason)}</b>` : ''}</p>

<div class="grid">
  <div class="box"><div class="muted">Final mark</div><div class="big">${r.marks.final} / ${r.marks.max}</div></div>
  <div class="box"><div class="muted">Questions</div><div class="big">${r.marks.questionsTotal}</div></div>
  <div class="box"><div class="muted">Teacher adjustment</div><div class="big">${r.marks.adjust > 0 ? '+' : ''}${r.marks.adjust}</div>${r.marks.adjustReason ? `<div class="muted">${esc(r.marks.adjustReason)}</div>` : ''}</div>
  <div class="box"><div class="muted">Violations</div><div class="big"><span class="bad">${r.report.runSummary.totals.serious}</span> / <span style="color:#d97706">${r.report.runSummary.totals.warning}</span></div><div class="muted">serious / warnings</div></div>
</div>

<h2>Decision</h2>
<p><b>Teacher:</b> ${esc(DECISION[a.review ?? 'pending'] ?? a.review)}${a.reviewedAt ? ` <span class="muted">(${esc(t(a.reviewedAt, tz))})</span>` : ''}</p>
${a.reviewNote ? `<p class="pre"><b>Note:</b> ${esc(a.reviewNote)}</p>` : ''}
<p><b>Suggested by the system</b> (rules over the evidence, not a decision): ${esc(DECISION[sugg.rating])} · ${sugg.score}/100</p>
<ul>${sugg.why.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>
${r.marks.toMark ? `<p class="bad">${r.marks.toMark} written answer(s) not marked yet.</p>` : ''}

<h2>Answers and marks</h2>
<table><thead><tr><th>#</th><th>Question</th><th>Answer</th><th>Correct</th><th>Mark</th></tr></thead><tbody>
${r.questions.map((q, i) => {
    const m = markOf(q);
    return `<tr><td>${i + 1}</td><td class="pre">${esc(q.text)}<div class="muted">${TYPE[q.type]}</div></td><td class="pre">${esc(answerText(q)) || '<span class="muted">no answer</span>'}</td>
<td class="pre ok">${esc(correctText(q))}</td><td><b class="${m === null ? 'bad' : m >= q.points ? 'ok' : m > 0 ? '' : 'bad'}">${m === null ? 'to mark' : m}</b> / ${q.points}${q.score != null && q.autoScore != null && q.score !== q.autoScore ? `<div class="muted">auto ${q.autoScore}</div>` : ''}</td></tr>`;
  }).join('\n')}
</tbody></table>

<h2>Violations and evidence (${r.report.violations.length})</h2>
${r.report.violations.length === 0 ? '<p class="muted">Nothing was recorded.</p>' : `<table><thead><tr><th>Time</th><th>What</th><th>Level</th><th>Evidence</th><th>Picture</th></tr></thead><tbody>
${r.report.violations.map((v) => `<tr><td>${esc(localTime(v.timeUtc, tz))}</td><td>${esc(v.label)}${v.leaveReason ? `<div class="pre muted">Student wrote: “${esc(v.leaveReason)}”</div>` : ''}${v.signal ? `<div class="muted">${esc(v.signal)}</div>` : ''}</td>
<td style="color:${lvl(v.level)};font-weight:600">${esc(v.level)}</td><td>${esc(v.evidence)}<div class="muted">${esc(v.evidenceWhy)}</div></td>
<td>${[v.snapshotId, v.cameraSnapshotId].filter((x): x is number => !!x && photoOf.has(x)).map((x) => `<a href="${esc(photoOf.get(x))}"><img src="${esc(photoOf.get(x))}" alt="" style="width:120px;border-radius:4px"></a>`).join(' ')}</td></tr>`).join('\n')}
</tbody></table>`}

<h2>All photos (${r.snapshots.length})</h2>
${r.snapshots.length === 0 ? '<p class="muted">None.</p>' : `<div class="photos">${r.snapshots.map((s: Snap) => `<figure>${s.purgedAt ? `<div style="border:1px dashed #cbd5e1;border-radius:6px;padding:24px 8px;text-align:center;color:#94a3b8">removed from WASABI ${esc(t(s.purgedAt, tz))} (kept in an earlier download)</div>` : `<a href="${esc(photoOf.get(s.id))}"><img src="${esc(photoOf.get(s.id))}" alt="${esc(s.kind)}"></a>`}
<figcaption>${esc(t(s.at, tz))} · ${esc(s.kind)} · ${esc(s.reason === 'random' ? 'random check' : labelOf(s.reason))}</figcaption></figure>`).join('')}</div>`}

<p class="muted" style="margin-top:32px">Exported from WASABI ${esc(localTime(new Date().toISOString(), tz))} (${esc(tz)}).</p>
</body></html>`;
}

// one student's files into the zip, under folder ("" for the zip of one student). Photos are read one at a time.
export async function addStudent(zip: ZipWriter, conn: any, r: AttemptReport, folder: string, tz: string, added: number[] = []) {
  await zip.add(`${folder}result.html`, resultHtml(r, tz));
  await zip.add(`${folder}answers.csv`, answersCsv(r));
  await zip.add(`${folder}violations.csv`, '﻿' + reportToCsv(r.report, tz));
  for (const s of r.snapshots) {
    if (s.purgedAt) continue; // removed after an earlier download
    const [img]: any = await conn.execute('SELECT image FROM snapshots WHERE id = ? AND purged_at IS NULL', [s.id]);
    if (img[0]?.image?.length) { await zip.add(`${folder}${photoName(s, tz)}`, new Uint8Array(img[0].image), new Date(s.at)); added.push(s.id); }
  }
}
