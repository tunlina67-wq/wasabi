// utils/verificationFiles.ts
// The file a teacher sends with their verification request: their teaching certificate or credential (required).
// (Older requests also carried a CV; parseCv stays for reading what the code once accepted.)
// Checked by their first bytes, not only by their name. Max 3 MB each.
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const FILE_TYPES: Record<string, (b: Buffer) => boolean> = {
  'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  [DOCX]: (b) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04, // a .docx is a zip
};
export const MAX_FILE_BYTES = 3 * 1024 * 1024;

function parseUpload(v: unknown, what: 'certificate' | 'CV'):
  { ok: true; file: { name: string; mime: string; data: Buffer } | null } | { ok: false; error: string } {
  if (v == null || v === '') return { ok: true, file: null };
  const c = v as { name?: unknown; dataUrl?: unknown };
  const m = /^data:([a-z0-9/.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(c.dataUrl ?? ''));
  if (!m || !FILE_TYPES[m[1]]) return { ok: false, error: `The ${what} must be a PDF, Word (.docx), JPG or PNG file` };
  const data = Buffer.from(m[2], 'base64');
  if (data.length > MAX_FILE_BYTES) return { ok: false, error: `The ${what} file is larger than 3 MB` };
  if (!FILE_TYPES[m[1]](data)) return { ok: false, error: `The ${what} file is damaged or not what its name says` };
  const name = String(c.name ?? what).replace(/[^\w.\- ]/g, '_').slice(0, 200) || what;
  return { ok: true, file: { name, mime: m[1], data } };
}
export const parseCertificate = (v: unknown) => parseUpload(v, 'certificate');
export const parseCv = (v: unknown) => parseUpload(v, 'CV');
