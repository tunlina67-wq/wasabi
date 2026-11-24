// utils/teacherCode.ts
// A teacher's short public ID, for example T-7K3Q9M (no 0/O or 1/I, so it is easy to read out and type).
// Made the first time it is needed and never changes. Students type it to find the teacher and their courses.
import crypto from 'crypto';

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const newCode = () => 'T-' + Array.from(crypto.randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join('');

// what a student typed → the stored form ("t7k3q9m", "T-7K3Q9M ", "t 7k3q9m" → "T-7K3Q9M"), or null
export function normalizeTeacherCode(raw: string): string | null {
  const s = raw.toUpperCase().replace(/[^0-9A-Z]/g, '');
  const body = s.startsWith('T') && s.length === 7 ? s.slice(1) : s;
  return /^[0-9A-Z]{6}$/.test(body) ? `T-${body}` : null;
}

export async function teacherCode(conn: any, userId: string): Promise<string> {
  const [r]: any = await conn.execute(`SELECT public_code FROM users WHERE id = ?`, [userId]);
  if (r[0]?.public_code) return r[0].public_code;
  for (let i = 0; i < 5; i++) {
    const code = newCode();
    try {
      const [u]: any = await conn.execute(`UPDATE users SET public_code = ? WHERE id = ? AND public_code IS NULL`, [code, userId]);
      if (u.affectedRows === 1) return code;
      const [again]: any = await conn.execute(`SELECT public_code FROM users WHERE id = ?`, [userId]);
      if (again[0]?.public_code) return again[0].public_code; // made at the same moment by another request
    } catch { /* that code is taken (unique): try another */ }
  }
  throw new Error('Could not make a teacher ID');
}
