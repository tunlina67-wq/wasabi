// utils/studentNo.ts   (safe in the browser)
// A student ID: required for students. Letters, digits, and - / . _ spaces between them; 1 to 30 characters.
export const STUDENT_NO_MAX = 30;

export function cleanStudentNo(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const v = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  if (!v) return { ok: false, error: 'Enter your student ID' };
  if (v.length > STUDENT_NO_MAX) return { ok: false, error: `A student ID can have at most ${STUDENT_NO_MAX} characters` };
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._/-]*$/u.test(v)) return { ok: false, error: 'A student ID can only have letters, digits and - / . _' };
  return { ok: true, value: v };
}
