// app/api/teacher/account/route.ts
// GET → what the teacher pages need about the teacher themself: the verification state and the Teacher ID.
//       (plan / usage / schools stay in the answer with fixed values, since WASABI has no plans or schools.)
// PATCH { bio?, profileVisibility? } → my profile text, and who may open it ('public' | 'link')
import { NextRequest, NextResponse } from 'next/server';
import { teacherCode } from '@/utils/teacherCode';
import { getConnection } from '@/utils/db';
import { requireRole } from '@/utils/roles';
import { verificationOf } from '@/utils/plans';

export async function GET(req: NextRequest) {
  const auth = requireRole(req, 'teacher');
  if ('error' in auth) return auth.error;
  const user = auth.user;
  const conn = await getConnection();
  try {
    const [[me]]: any = await conn.execute(`SELECT bio, profile_visibility FROM users WHERE id = ?`, [user.id]);
    return NextResponse.json({
      id: user.id, bio: me?.bio ?? null, profileVisibility: me?.profile_visibility ?? 'link',
      publicCode: await teacherCode(conn, user.id), // profile link: /t/<teacher ID>
      role: user.role,
      verification: await verificationOf(conn, user.id),
      plan: { name: 'Verified teacher', modes: ['light', 'open_book', 'full'], advanced_rules: true, ends_at: null },
      usage: { courses: 0, exams: 0 },
      schools: [],
    }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

export async function PATCH(req: NextRequest) {
  const auth = requireRole(req, 'teacher');
  if ('error' in auth) return auth.error;
  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }); }
  const conn = await getConnection();
  try {
    if (typeof body.bio === 'string') {
      await conn.execute(`UPDATE users SET bio = ? WHERE id = ?`, [body.bio.trim().slice(0, 1000) || null, auth.user.id]);
    }
    if (body.profileVisibility === 'public' || body.profileVisibility === 'link') {
      await conn.execute(`UPDATE users SET profile_visibility = ? WHERE id = ?`, [body.profileVisibility, auth.user.id]);
    }
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}
