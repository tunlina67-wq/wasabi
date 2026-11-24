// app/api/teacher/exams/[id]/proctors/route.ts
// The teacher's proctor links for one exam (not for a Light test: it has no waiting room or codes to hand out).
//   GET                                              → the links, the exam's sections, and whether proctors apply
//   POST   { label, sectionIds?: [], each?: true }   → a new link for those sections (none = every section);
//                                                       each = one link per chosen section (labelled "… · Section A")
//   DELETE { linkId }                                → switch a link off (it stops working at once)
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { examAccess, examSectionChoices, isStaff } from '@/utils/access';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id } = await params;
  const conn = await getConnection();
  try {
    const acc = await examAccess(conn, user, id, 'write');
    if ('error' in acc) return acc.error;
    const [[ex]]: any = await conn.execute(`SELECT mode, is_practice FROM exams WHERE id = ?`, [id]);
    const [rows]: any = await conn.execute(
      `SELECT p.id, p.token, p.label, p.created_at, p.revoked_at, p.last_used_at,
              (SELECT GROUP_CONCAT(s.name ORDER BY s.name SEPARATOR ', ') FROM proctor_link_sections x JOIN course_sections s ON s.id = x.section_id WHERE x.link_id = p.id) AS sections
         FROM proctor_links p WHERE p.exam_id = ? ORDER BY p.revoked_at IS NOT NULL, p.id DESC`, [id]);
    return NextResponse.json({
      links: rows.map((r: any) => ({
        id: r.id, token: r.token, label: r.label, sectionNames: r.sections ?? null,
        createdAt: r.created_at, revoked: Boolean(r.revoked_at), lastUsedAt: r.last_used_at,
      })),
      sections: await examSectionChoices(conn, id),
      applies: ex && ex.mode !== 'light' && !Number(ex.is_practice), // Light tests need no proctor
    });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const label = String(body.label ?? '').trim().slice(0, 80);
  if (!label) return bad('Write who the link is for, for example "Room 204 – Ms. Lin"');
  const wanted: string[] = Array.isArray(body.sectionIds) ? [...new Set(body.sectionIds.map(String))] as string[] : [];
  const each = body.each === true;

  const conn = await getConnection();
  try {
    const acc = await examAccess(conn, user, id, 'write');
    if ('error' in acc) return acc.error;
    const [[ex]]: any = await conn.execute(`SELECT mode, is_practice FROM exams WHERE id = ?`, [id]);
    if (ex?.mode === 'light') return bad('A Light test has no waiting room or codes, so it needs no proctor', 409);
    const choices = await examSectionChoices(conn, id);
    if (wanted.some((s) => !choices.some((c) => c.id === s))) return bad('A chosen section does not sit this exam');
    if (each && !wanted.length) return bad('Choose the sections to make one link each for');
    const [[{ n }]]: any = await conn.execute(`SELECT COUNT(*) AS n FROM proctor_links WHERE exam_id = ? AND revoked_at IS NULL`, [id]);
    const groups: string[][] = each ? wanted.map((s) => [s]) : [wanted];
    if (Number(n) + groups.length > 30) return bad('At most 30 active proctor links per exam');

    const made: { token: string; label: string }[] = [];
    for (const g of groups) {
      const token = crypto.randomBytes(24).toString('base64url'); // 32 characters, can't be guessed
      const name = each ? `${label} · Section ${choices.find((c) => c.id === g[0])?.name}` : label;
      const [r]: any = await conn.execute(
        `INSERT INTO proctor_links (exam_id, token, label, section_id, created_by) VALUES (?, ?, ?, ?, ?)`,
        [id, token, name.slice(0, 100), g.length === 1 ? g[0] : null, user.id]);
      for (const sid of g) await conn.execute(`INSERT INTO proctor_link_sections (link_id, section_id) VALUES (?, ?)`, [r.insertId, sid]);
      made.push({ token, label: name });
    }
    return NextResponse.json({ ok: true, links: made, token: made[0]?.token }, { status: 201 });
  } finally {
    await conn.end();
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const conn = await getConnection();
  try {
    const acc = await examAccess(conn, user, id, 'write');
    if ('error' in acc) return acc.error;
    const [r]: any = await conn.execute(
      `UPDATE proctor_links SET revoked_at = ? WHERE id = ? AND exam_id = ? AND revoked_at IS NULL`,
      [new Date(), Number(body.linkId), id]);
    if (r.affectedRows === 0) return bad('Link not found', 404);
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}
