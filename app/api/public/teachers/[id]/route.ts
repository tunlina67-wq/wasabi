// app/api/public/teachers/[id]/route.ts   — NEW file   (no login needed)
// A teacher's profile: name, bio, verified badge, and their OWN courses that currently have an open invite link
// (whole-batch links only). School courses are not shown here: they belong to the school. No email or student data.
// Who may open it (users.profile_visibility):
//   public → anyone with the link
//   link   → only someone arriving from one of this teacher's active course links (?via=<invite code>),
//            the teacher themselves, and platform admins
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { teacherCoursesForStudent } from '@/utils/courseJoin';
import { normalizeTeacherCode } from '@/utils/teacherCode';
import { PROTOTYPE } from '@/utils/plans';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  const { id: raw } = await params;
  // /t/T-7K3Q9M (the teacher ID: shared by the teacher, so it opens the profile like their link) or an old /t/<account id> link
  const byCode = normalizeTeacherCode(decodeURIComponent(raw));
  const isUuid = /^[0-9a-f-]{36}$/i.test(raw);
  if (!byCode && !isUuid) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const conn = await getConnection();
  try {
    const [u]: any = await conn.execute(
      `SELECT u.id, u.name, u.bio, u.created_at, u.profile_visibility, u.public_code, v.status AS verification
         FROM users u LEFT JOIN teacher_verifications v ON v.user_id = u.id
        WHERE ${byCode && !isUuid ? 'u.public_code' : 'u.id'} = ? AND u.role = 'teacher' AND u.status = 'active'`, [byCode && !isUuid ? byCode : raw]);
    if (!u[0]) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const id: string = u[0].id;

    const viewer = getUserFromRequest(req);
    if (u[0].profile_visibility !== 'public') {
      // the teacher's ID (?code=T-…) works like their link: whoever has it may see the profile
      const code = normalizeTeacherCode(req.nextUrl.searchParams.get('code') ?? '');
      let allowed = (!!viewer && (viewer.role === 'admin' || viewer.id === id)) || (!!code && code === u[0].public_code)
        || (!!byCode && !isUuid); // opened by the teacher ID itself
      const via = req.nextUrl.searchParams.get('via') ?? '';
      if (!allowed && /^[a-z0-9]{6,16}$/.test(via)) {
        const [ok]: any = await conn.execute(
          `SELECT 1 FROM course_invites i JOIN courses c ON c.id = i.course_id
            WHERE i.code = ? AND c.teacher_id = ? AND i.active = 1 AND (i.expires_at IS NULL OR i.expires_at > NOW())`, [via, id]);
        allowed = ok.length > 0;
      }
      if (!allowed) return NextResponse.json({ error: 'This profile is only shown to people who come from one of the teacher’s course links.', private: true }, { status: 403 });
    }
    const [courses]: any = await conn.execute(
      `SELECT c.code, c.name, c.description, b.name AS batch, b.starts_on, b.ends_on,
              (SELECT i.code FROM course_invites i
                WHERE i.course_id = c.id AND i.active = 1 AND i.section_id IS NULL AND (i.expires_at IS NULL OR i.expires_at > NOW())
                  AND (i.batch_id IS NULL OR i.batch_id = b.id)
                ORDER BY i.created_at DESC LIMIT 1) AS invite
         FROM courses c JOIN course_batches b ON b.course_id = c.id AND b.status IN ('active', 'planned')
        WHERE c.teacher_id = ? AND c.org_id IS NULL
        ORDER BY c.code`, [id]);
    // a signed-in student also gets the courses they can join here (with sections), including school courses of their school
    const joinable = viewer?.role === 'student' ? await teacherCoursesForStudent(conn, { id: u[0].id, name: u[0].name }, viewer.id) : null;
    return NextResponse.json({
      // read-only and public-safe: no email, no internal account id, nothing that signs anyone in
      teacher: { name: u[0].name, bio: u[0].bio, verified: PROTOTYPE || u[0].verification === 'approved', since: u[0].created_at,
                 visibility: u[0].profile_visibility, code: u[0].public_code ?? null },
      courses: courses.filter((c: any) => c.invite),
      joinable,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}
