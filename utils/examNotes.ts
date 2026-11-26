// utils/examNotes.ts   — NEW file
// Digital note sheets (rules.digitalNotes). Images only (PNG / JPEG / WebP, max 4 MB): they are shown directly inside the
// exam page. A PDF would need an embedded viewer, and clicking into one takes focus away from the exam page, which the
// exam records as leaving the exam.

export const MAX_NOTE_BYTES = 4 * 1024 * 1024;
export const STUDENT_UPLOAD_CLOSES_HOURS = 24; // students upload until one day before the exam starts

const TYPES: Record<string, (b: Buffer) => boolean> = {
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
};

export function parseNoteImage(v: unknown): { ok: true; name: string; mime: string; data: Buffer } | { ok: false; error: string } {
  const f = v as { name?: unknown; dataUrl?: unknown } | null;
  const m = /^data:([a-z/]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(f?.dataUrl ?? ''));
  if (!m || !TYPES[m[1]]) return { ok: false, error: 'The note sheet must be a picture: PNG, JPG or WebP (a photo or scan of the sheet)' };
  const data = Buffer.from(m[2], 'base64');
  if (data.length > MAX_NOTE_BYTES) return { ok: false, error: 'The picture is larger than 4 MB' };
  if (!TYPES[m[1]](data)) return { ok: false, error: 'The file is damaged or not what its name says' };
  const name = String(f?.name ?? 'note').replace(/[^\w.\- ]/g, '_').slice(0, 200) || 'note';
  return { ok: true, name, mime: m[1], data };
}

// When students can no longer upload or change their own note sheet (null = the exam has no start time yet: still open)
export function studentUploadDeadline(startTime: string | Date | null): Date | null {
  if (!startTime) return null;
  return new Date(new Date(startTime).getTime() - STUDENT_UPLOAD_CLOSES_HOURS * 3600_000);
}

export function noteFileResponse(row: { mime: string; data: Buffer }, NextResponse: any) {
  // a document is sent as plain text (never run as a page on this site); the viewer shows it as cleaned HTML
  if (row.mime === 'text/html') {
    return new NextResponse(new Uint8Array(row.data), {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-File-Kind': 'html', 'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'" },
    });
  }
  return new NextResponse(new Uint8Array(row.data), {
    headers: { 'Content-Type': row.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

// ---- open-book files that are documents (a Word .docx or a .txt), kept as simple HTML ----
// Turned into HTML in the teacher's browser (utils/pdfPages.ts), cleaned again here, and shown inside the exam page.
// Only plain formatting survives: no scripts, styles, frames, event handlers or outside links / pictures.
export function cleanDocHtml(html: string): string {
  return html
    .replace(/<(script|style|iframe|object|embed|form|textarea|select|svg|math|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?(script|style|iframe|object|embed|link|meta|form|input|button|textarea|select|svg|math)\b[^>]*>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(style|class|id|srcset)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\shref\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    // pictures only from inside the document itself
    .replace(/<img\b[^>]*>/gi, (tag) => (/\ssrc\s*=\s*"data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+"/i.test(tag) ? tag.replace(/\s(?!src|alt)[\w-]+\s*=\s*("[^"]*"|'[^']*')/gi, '') : ''));
}

// an open-book file: a picture (as for note sheets) or a document (text/html)
export function parseOpenBookFile(v: unknown): { ok: true; name: string; mime: string; data: Buffer } | { ok: false; error: string } {
  const f = v as { name?: unknown; dataUrl?: unknown } | null;
  const m = /^data:text\/html;base64,([A-Za-z0-9+/=]+)$/.exec(String(f?.dataUrl ?? ''));
  if (!m) return parseNoteImage(v);
  const html = cleanDocHtml(Buffer.from(m[1], 'base64').toString('utf8'));
  const data = Buffer.from(html, 'utf8');
  if (data.length > MAX_NOTE_BYTES) return { ok: false, error: 'This document is larger than 4 MB (with its pictures). Save it as a PDF instead.' };
  const name = String(f?.name ?? 'document').replace(/[^\w.\- ]/g, '_').slice(0, 200) || 'document';
  return { ok: true, name, mime: 'text/html', data };
}

// ---- open-book files are only for the exam itself: deleted once it is over ----
// "Over": closed (by the teacher, or by itself after the late hand-in period), or its writing time (and late hand-in
// period, if any) has passed. Students' answers and results are not touched. Runs with the overdue sweep (utils/overdue.ts)
// and when the teacher closes an exam. Drafts are left alone (the teacher may still be preparing them, even with past dates).
export async function purgeOpenBookFiles(conn: any, examIds?: string[]): Promise<number> {
  const { examTimes, lateUntil } = await import('@/utils/attempt');
  const [rows]: any = await conn.execute(
    `SELECT e.id, e.status, e.start_time, e.end_time, e.duration_minutes, e.rules, e.mode, e.is_practice
       FROM exams e WHERE e.is_practice = 0 AND e.status <> 'draft' AND EXISTS (SELECT 1 FROM exam_notes n WHERE n.exam_id = e.id AND n.student_id IS NULL)
       ${examIds?.length ? `AND e.id IN (${examIds.map(() => '?').join(',')})` : ''} LIMIT 500`, examIds ?? []);
  let purged = 0;
  for (const e of rows) {
    const t = examTimes(e);
    const until = lateUntil(e) ?? t?.deadline ?? null;
    const over = e.status === 'closed' || (until !== null && Date.now() > until.getTime() + 60_000);
    if (!over) continue;
    const [r]: any = await conn.execute(`DELETE FROM exam_notes WHERE exam_id = ? AND student_id IS NULL`, [e.id]);
    purged += Number(r.affectedRows ?? 0);
  }
  return purged;
}
