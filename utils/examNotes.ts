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
  return new NextResponse(new Uint8Array(row.data), {
    headers: { 'Content-Type': row.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}
