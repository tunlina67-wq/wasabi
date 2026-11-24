// app/api/teacher/account/route.ts   — NEW file
// GET → everything the "Account & plan" page and the dashboard banner need:
//   verification state, personal plan + usage, package requests, schools I belong to (with their plans), packages on offer.
import { NextRequest, NextResponse } from 'next/server';
import { teacherCode } from '@/utils/teacherCode';
import { getConnection } from '@/utils/db';
import { requireRole } from '@/utils/roles';
import { activeSubscription, listPlans, personalPlan, verificationOf } from '@/utils/plans';

export async function GET(req: NextRequest) {
  const auth = requireRole(req, 'teacher');
  if ('error' in auth) return auth.error;
  const user = auth.user;

  const conn = await getConnection();
  try {
    const verification = await verificationOf(conn, user.id);
    const { plan, ends_at } = await personalPlan(conn, user.id);
    const [[usage]]: any = await conn.execute(
      `SELECT (SELECT COUNT(*) FROM courses WHERE teacher_id = ? AND org_id IS NULL) AS courses,
              (SELECT COUNT(*) FROM exams e LEFT JOIN courses c ON c.id = e.course_id
                WHERE e.teacher_id = ? AND e.is_practice = 0 AND c.org_id IS NULL) AS exams`, [user.id, user.id]);
    const [requests]: any = await conn.execute(
      `SELECT s.id, s.plan_code, p.name AS plan_name, s.status, s.requested_at, s.decided_at, s.starts_at, s.ends_at, s.note
         FROM subscriptions s JOIN plans p ON p.code = s.plan_code
        WHERE s.owner_type = 'user' AND s.owner_id = ? ORDER BY s.requested_at DESC LIMIT 10`, [user.id]);

    const [orgRows]: any = await conn.execute(
      `SELECT o.id, o.name, o.status AS org_status, m.is_admin, m.is_teacher, m.status
         FROM org_members m JOIN organizations o ON o.id = m.org_id
        WHERE m.user_id = ? AND m.status IN ('active', 'pending', 'invited') ORDER BY o.name`, [user.id]);
    const schools = [];
    for (const o of orgRows) {
      const sub = o.org_status === 'active' ? await activeSubscription(conn, 'org', o.id) : null;
      schools.push({
        id: o.id, name: o.name, orgStatus: o.org_status, status: o.status,
        isAdmin: !!Number(o.is_admin), isTeacher: !!Number(o.is_teacher),
        plan: sub ? { ...sub.plan, ends_at: sub.ends_at } : null,
      });
    }

    const [[me]]: any = await conn.execute(`SELECT bio, profile_visibility FROM users WHERE id = ?`, [user.id]);
    return NextResponse.json({
      id: user.id, bio: me?.bio ?? null, profileVisibility: me?.profile_visibility ?? 'link',
      publicCode: user.role === 'teacher' ? await teacherCode(conn, user.id) : null, // profile link: /t/<teacher ID>
      role: user.role,
      verification,
      plan: { ...plan, ends_at },
      usage: { courses: Number(usage.courses), exams: Number(usage.exams) },
      requests,
      schools,
      packages: (await listPlans(conn, 'teacher')).filter((p) => p.code !== 'teacher_free'),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

// PATCH { bio?, profileVisibility? } → my profile text, and who may open it ('public' | 'link')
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
