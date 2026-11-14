import jwt from 'jsonwebtoken';
import { NextRequest } from 'next/server';

export type Role = 'student' | 'teacher' | 'admin';
export interface SessionUser { id: string; role: Role }

export function getUserFromRequest(req: NextRequest): SessionUser | null {
  const token = req.cookies.get('token')?.value;
  if (!token) return null;
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET!) as jwt.JwtPayload;
    const id = payload.id ?? payload.userId ?? payload.sub;
    if (!id || !payload.role) return null;
    return { id: String(id), role: payload.role as Role };
  } catch {
    return null; // expired, or signed with a different secret (tampered)
  }
}