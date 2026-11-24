// app/api/public/join/[code]/route.ts   — NEW file   (GET works without logging in)
//   GET  → what the invite link is for: course, teacher, school, batch / section, and (if logged in) whether I am already in
//   POST { studentNo? } → a logged-in student joins through the link (rules: utils/courseJoin.ts)
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { teacherCode } from '@/utils/teacherCode';
import { joinCourse } from '@/utils/courseJoin';

type Ctx = { params: Promise<{ code: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function loadInvite(conn: any, code: string) {
  if (!/^[a-z0-9]{6,16}$/.test(code)) return null;
  const [rows]: any = await conn.execute(
    `SELECT i.id, i.course_id, i.batch_id, i.section_id, i.auto_approve, i.active, i.expires_at > NOW() OR i.expires_at IS NULL AS live,
            c.code, c.name, c.description, c.org_id, c.teacher_id, u.name AS teacher_name, o.name AS school_name, o.status AS school_status,
            b.id AS term_id, b.name AS batch_name, b.status AS batch_status, s.name AS section_name
       FROM course_invites i
       JOIN courses c ON c.id = i.course_id
       JOIN users u ON u.id = c.teacher_id
       LEFT JOIN organizations o ON o.id = c.org_id
       LEFT JOIN course_batches b ON b.course_id = c.id AND (b.id = i.batch_id OR (i.batch_id IS NULL AND b.status = 'active'))
       LEFT JOIN course_sections s ON s.id = i.section_id
      WHERE i.code = ?`, [code]);
  return rows[0] ?? null;
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const { code } = await params;
  const conn = await getConnection();
  try {
    const inv = await loadInvite(conn, code);
    if (!inv) return bad('This invite link does not exist', 404);
    const open = !!Number(inv.active) && !!Number(inv.live) && inv.batch_status && inv.batch_status !== 'ended'
      && (!inv.org_id || inv.school_status === 'active');

    // only what a stranger may see: no emails, no student lists
    const out: any = {
      open,
      course: { code: inv.code, name: inv.name, description: inv.description },
      // the profile link uses the teacher ID, never the internal account id
      teacher: { name: inv.teacher_name, profile: !inv.org_id, code: !inv.org_id ? await teacherCode(conn, inv.teacher_id) : null, via: code },
      school: inv.org_id ? inv.school_name : null,
      batch: inv.batch_name, section: inv.section_name,
      approval: inv.auto_approve,
      me: null,
      // a link for all sections: the student chooses one (names only)
      sections: inv.section_id || !inv.term_id ? [] : (await conn.execute(`SELECT id, name FROM course_sections WHERE batch_id = ? ORDER BY name`, [inv.term_id]))[0],
    };
    const user = getUserFromRequest(req);
    if (user) {
      const [m]: any = await conn.execute(`SELECT batch_id FROM course_students WHERE course_id = ? AND student_id = ?`, [inv.course_id, user.id]);
      const [r]: any = await conn.execute(`SELECT status FROM course_join_requests WHERE course_id = ? AND student_id = ?`, [inv.course_id, user.id]);
      out.me = { role: user.role, member: !!m[0], request: r[0]?.status ?? null };
    }
    return NextResponse.json(out, { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Log in first', 401);
  const { code } = await params;
  let body: any = {};
  try { body = await req.json(); } catch { /* empty body is fine */ }

  const conn = await getConnection();
  try {
    const inv = await loadInvite(conn, code);
    if (!inv || !Number(inv.active) || !Number(inv.live)) return bad('This invite link is no longer valid', 410);
    // the link's own section, or (a link for all sections) the one the student chose in that term
    let sectionId: string | null = inv.section_id;
    if (!sectionId && inv.term_id) {
      const [secs]: any = await conn.execute(`SELECT id FROM course_sections WHERE batch_id = ?`, [inv.term_id]);
      const chosen = body.sectionId ? String(body.sectionId) : null;
      if (chosen && !secs.some((x: any) => x.id === chosen)) return bad('That section is not in this course term');
      if (!chosen && secs.length > 1) return bad('Choose your section');
      sectionId = chosen ?? secs[0]?.id ?? null;
    }
    const r = await joinCourse(conn, user, {
      courseId: inv.course_id, batchId: inv.batch_id, sectionId,
      studentNo: typeof body.studentNo === 'string' ? body.studentNo.slice(0, 30) : null,
      givenName: typeof body.name === 'string' ? body.name.slice(0, 255) : null, autoApprove: inv.auto_approve,
    });
    if (!r.ok) return bad(r.error, r.status);
    await conn.execute(`UPDATE course_invites SET uses = uses + 1 WHERE id = ?`, [inv.id]);
    return NextResponse.json({ ok: true, status: r.status, message: r.message });
  } finally {
    await conn.end();
  }
}
