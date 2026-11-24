// utils/roles.ts   — NEW file
// ONE place for "who may do this". Routes call these instead of repeating `if (user.role !== 'teacher') …`.
//
//   const auth = requireRole(req, 'teacher');          // an admin passes wherever a teacher passes
//   if ('error' in auth) return auth.error;            // 401 not logged in / 403 not allowed
//   const user = auth.user;                            // { id, role }
//
//   const scope = teacherScope(user);                  // teacher: only their own records. admin: all of them.
//   conn.execute(`SELECT … WHERE a.id = ?${scope.sql}`, [id, ...scope.args]);
//
// The role in the login cookie can be up to 7 days old, so anything an admin does on /api/admin/* is checked
// against the database instead (requireAdmin): a demoted or disabled admin is stopped at once.
import { NextRequest, NextResponse } from 'next/server';
import { getUserFromRequest } from '@/utils/auth';

export type Role = 'student' | 'teacher' | 'admin';
export const ROLES: Role[] = ['student', 'teacher', 'admin'];
export const isRole = (v: unknown): v is Role => typeof v === 'string' && (ROLES as string[]).includes(v);

export type SessionUser = { id: string; role: Role };
export type Denied = { error: NextResponse };
const deny = (message: string, status: number): Denied => ({ error: NextResponse.json({ error: message }, { status }) });
const ONLY: Record<Role, string> = { student: 'Students only', teacher: 'Teachers only', admin: 'Admins only' };

export function requireRole(req: NextRequest, ...allowed: Role[]): { user: SessionUser } | Denied {
  const raw: any = getUserFromRequest(req);
  if (!raw) return deny('Not logged in', 401);
  const role = String(raw.role);
  if (!isRole(role)) return deny('Not allowed', 403);
  // an admin may do everything a teacher may; student-only routes (taking an exam) stay for students
  const ok = allowed.includes(role) || (role === 'admin' && allowed.includes('teacher'));
  if (!ok) return deny(allowed.length === 1 ? ONLY[allowed[0]] : 'Not allowed', 403);
  return { user: { id: String(raw.id), role } };
}

// For /api/admin/*: the cookie only says WHO this is. Whether they are still an active admin comes from the database.
export async function requireAdmin(session: any, conn: any): Promise<{ user: SessionUser } | Denied> {
  if (!session) return deny('Not logged in', 401);
  const [rows]: any = await conn.execute(`SELECT role, status FROM users WHERE id = ?`, [String(session.id)]);
  const row = rows[0];
  if (!row || row.role !== 'admin' || row.status !== 'active') return deny('Admins only', 403);
  return { user: { id: String(session.id), role: 'admin' } };
}

// For teacher routes whose query says "… AND e.teacher_id = ?". `column` is always a fixed name in the code, never user input.
export function teacherScope(user: SessionUser, column = 'e.teacher_id'): { sql: string; args: string[] } {
  return user.role === 'admin' ? { sql: '', args: [] } : { sql: ` AND ${column} = ?`, args: [user.id] };
}
