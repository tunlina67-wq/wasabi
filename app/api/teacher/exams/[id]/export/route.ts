// app/api/teacher/exams/[id]/export/route.ts
//   GET ?tz=Asia/Bangkok → the whole exam as one zip:
//     summary.csv           every student (absent ones too): status, marks, adjustment, final mark, decision, note
//     index.html            the same list, with a link to each student's page
//     <Student>/…           each student who sat it: result.html, answers.csv, violations.csv, photos/
// Kept for the teacher's records: the photos and recordings on WASABI can be deleted later to save space.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { examTimes } from '@/utils/attempt';
import { isStaff, manageScope } from '@/utils/access';
import { attemptReport } from '@/utils/attemptReport';
import { addStudent, toCsvText, validTimeZone } from '@/utils/resultExport';
import { createZip, safeName, zipHeaders } from '@/utils/zip';
import { markDownloaded, purgeDownloadedPhotos } from '@/utils/photoRetention';
import { knownNameSql, withKnownNames } from '@/utils/knownName';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const DECISION: Record<string, string> = { pending: 'Not reviewed', clear: 'Clear', flagged: 'Suspicious', cheating: 'Cheating' };
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id } = await params;
  const tz = validTimeZone(req.nextUrl.searchParams.get('tz'));

  const conn = await getConnection();
  let started = false;
  try {
    const scope = manageScope(user, 'e.teacher_id', 'e.course_id');
    const [e]: any = await conn.execute(
      `SELECT e.id, e.title, e.course_id, e.batch_id, e.start_time, e.end_time, e.duration_minutes, c.code AS course_code
         FROM exams e LEFT JOIN courses c ON c.id = e.course_id WHERE e.id = ? AND ${scope.sql}`,
      [id, ...scope.args]);
    const exam = e[0];
    if (!exam) return bad('Exam not found', 404);
    const t = examTimes(exam);
    const ended = t ? Date.now() > t.deadline.getTime() : false;

    // every student who sits it (absent ones too), as on the results page
    const [rows]: any = await conn.execute(
      `SELECT u.id AS student_id, u.name, u.email, a.id AS attempt_id, a.status, a.started_at
         FROM users u
         LEFT JOIN course_students cs ON cs.course_id = ? AND cs.student_id = u.id
         LEFT JOIN exam_attempts a ON a.exam_id = ? AND a.student_id = u.id
        WHERE (u.id IN (SELECT student_id FROM course_students WHERE course_id = ?)
               OR u.id IN (SELECT student_id FROM exam_attempts WHERE exam_id = ?))
          AND ((cs.student_id IS NOT NULL AND (? IS NULL OR cs.batch_id = ?) AND (NOT EXISTS (SELECT 1 FROM exam_sections xs WHERE xs.exam_id = ?) OR cs.section_id IN (SELECT xs.section_id FROM exam_sections xs WHERE xs.exam_id = ?))) OR a.id IS NOT NULL)
        ORDER BY u.name`,
      [exam.course_id, id, exam.course_id, id, exam.batch_id, exam.batch_id, id, id]);
    await withKnownNames(conn, exam.course_id, rows);

    await purgeDownloadedPhotos(conn);
    const { stream, zip } = createZip();
    started = true;
    (async () => {
      const added: number[] = [];
      let complete = false;
      try {
        const summary: unknown[][] = [['Student', 'Email', 'Status', 'Set', 'Questions', 'Adjustment', 'Adjustment reason', 'Final mark', 'Out of',
          'Not marked yet', 'Serious', 'Warnings', 'Suggested', 'Decision', 'Note', 'Folder']];
        const index: string[] = [];
        for (const s of rows) {
          if (!s.attempt_id || !s.started_at) {
            const status = ended ? 'absent' : String(s.status ?? 'not joined').replace('_', ' ');
            summary.push([s.name, s.email, status, '', '', '', '', '', '', '', '', '', '', '', '', '']);
            index.push(`<tr class="absent"><td>${esc(s.name)}</td><td>${esc(status)}</td><td colspan="4"></td></tr>`);
            continue;
          }
          // the attempt row in the shape the report builder reads (one student at a time, so memory stays small)
          const [ar]: any = await conn.execute(
            `SELECT a.*, e.title AS exam_title, e.id AS exam_id, c.code AS course_code, c.name AS course_name, c.semester,
                    ${knownNameSql('e.course_id')} AS student_name, u.email AS student_email, e.is_practice, e.mode, e.rules
               FROM exam_attempts a JOIN exams e ON e.id = a.exam_id LEFT JOIN courses c ON c.id = e.course_id
               JOIN users u ON u.id = a.student_id WHERE a.id = ?`, [s.attempt_id]);
          const r = await attemptReport(conn, ar[0]);
          const folder = `${safeName(s.name, 50)} (${safeName(String(s.email).split('@')[0], 30)})/`;
          await addStudent(zip, conn, r, folder, tz, added);
          const tot = r.report.runSummary.totals;
          summary.push([s.name, s.email, r.attempt.status.replace('_', ' '), r.attempt.set ?? '', r.marks.questionsTotal, r.marks.adjust,
            r.marks.adjustReason ?? '', r.marks.final, r.marks.max, r.marks.toMark, tot.serious, tot.warning,
            DECISION[r.suggestion.rating], DECISION[r.attempt.review ?? 'pending'] ?? r.attempt.review, r.attempt.reviewNote ?? '', folder]);
          index.push(`<tr><td><a href="${esc(encodeURI(folder))}result.html">${esc(s.name)}</a></td><td>${esc(r.attempt.status.replace('_', ' '))}</td>
<td><b>${r.marks.final}</b> / ${r.marks.max}${r.marks.adjust ? ` <small>(${r.marks.adjust > 0 ? '+' : ''}${r.marks.adjust})</small>` : ''}</td>
<td style="color:#dc2626">${tot.serious}</td><td style="color:#d97706">${tot.warning}</td><td>${esc(DECISION[r.attempt.review ?? 'pending'])}</td></tr>`);
        }
        await zip.add('summary.csv', toCsvText(summary));
        await zip.add('index.html', `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(exam.title)} – results</title>
<style>body{font:14px/1.5 system-ui,sans-serif;padding:24px;max-width:900px}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #e2e8f0;padding:6px;text-align:left}th{background:#f8fafc}.absent{color:#94a3b8}</style></head>
<body><p style="color:#64748b">${esc(exam.course_code ?? '')}</p><h1>${esc(exam.title)}</h1><p>${rows.length} students. Open a name for the full result, violations and photos.</p>
<table><thead><tr><th>Student</th><th>Status</th><th>Final mark</th><th>Serious</th><th>Warnings</th><th>Decision</th></tr></thead><tbody>
${index.join('\n')}</tbody></table></body></html>`);
        complete = true;
      } catch (err) {
        await zip.add('EXPORT-ERROR.txt', `The export stopped early: ${err instanceof Error ? err.message : err}`).catch(() => {});
      } finally {
        // only a zip that went out in full counts as downloaded (a cancelled download fails while writing)
        const sent = await zip.close().then(() => true, () => false);
        if (complete && sent) await markDownloaded(conn, added).catch(() => {});
        await conn.end();
      }
    })();
    return new Response(stream, { headers: zipHeaders(`${safeName(exam.course_code ?? 'exam', 20)} - ${safeName(exam.title, 50)} - results.zip`) });
  } finally {
    if (!started) await conn.end();
  }
}
