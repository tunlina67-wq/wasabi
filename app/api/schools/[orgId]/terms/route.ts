// app/api/schools/[orgId]/terms/route.ts — a school admin runs the semester for the school's courses (all, or chosen ones)
//   POST { action: 'prepare', name, startsOn?, endsOn?, courseIds? } → a PLANNED term in each course, with the same sections
//        as its latest term (students can be imported into it before it starts)
//   POST { action: 'start', name, courseIds? }  → that planned term becomes the running term (a course without it gets it
//        now); the term that was running ends (results stay)
//   POST { action: 'end', courseIds? }          → the running term of each course ends (invite links stop)
import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { schoolAdminCheck } from '@/utils/schools';

type Ctx = { params: Promise<{ orgId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  const { orgId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const action = String(body.action ?? '');
  const name = String(body.name ?? '').trim().slice(0, 100);
  const want: string[] = Array.isArray(body.courseIds) ? body.courseIds.map(String) : [];

  const conn = await getConnection();
  try {
    const no = await schoolAdminCheck(conn, user, orgId, true);
    if (no) return bad(no, 403);
    const [all]: any = await conn.execute(`SELECT id, code FROM courses WHERE org_id = ?`, [orgId]);
    const courses = want.length ? all.filter((c: any) => want.includes(c.id)) : all;
    if (!courses.length) return bad('No school course chosen');

    // a new term in a course with the sections of its latest term (or "A")
    const newTerm = async (courseId: string, status: 'planned' | 'active') => {
      const id = randomUUID();
      const [[latest]]: any = await conn.execute(
        `SELECT id FROM course_batches WHERE course_id = ? ORDER BY created_at DESC LIMIT 1`, [courseId]);
      await conn.execute(`INSERT INTO course_batches (id, course_id, name, status, starts_on, ends_on) VALUES (?, ?, ?, ?, ?, ?)`,
        [id, courseId, name, status, day(body.startsOn) ?? (status === 'active' ? new Date().toISOString().slice(0, 10) : null), day(body.endsOn)]);
      const [secs]: any = latest ? await conn.execute(`SELECT name, teacher_id FROM course_sections WHERE batch_id = ? ORDER BY name`, [latest.id]) : [[]];
      for (const x of secs.length ? secs : [{ name: 'A', teacher_id: null }]) {
        await conn.execute(`INSERT INTO course_sections (id, batch_id, name, teacher_id) VALUES (?, ?, ?, ?)`, [randomUUID(), id, x.name, x.teacher_id ?? null]);
      }
      return id;
    };

    let done = 0;
    if (action === 'prepare') {
      if (!name) return bad('Name the term, for example "2/2026"');
      for (const c of courses) {
        const [has]: any = await conn.execute(`SELECT 1 FROM course_batches WHERE course_id = ? AND name = ? AND status <> 'ended'`, [c.id, name]);
        if (has.length) continue;
        await newTerm(c.id, 'planned');
        await conn.execute(`UPDATE courses SET semester = ? WHERE id = ? AND (semester IS NULL OR semester = '')`, [name.slice(0, 20), c.id]);
        done++;
      }
      return NextResponse.json({ ok: true, done, message: `Term ${name} prepared in ${done} course(s). Import students into it, then start it.` });
    }
    if (action === 'start') {
      if (!name) return bad('Which term starts? Give its name');
      for (const c of courses) {
        await conn.beginTransaction();
        try {
          const [[planned]]: any = await conn.execute(
            `SELECT id FROM course_batches WHERE course_id = ? AND name = ? AND status = 'planned' ORDER BY created_at DESC LIMIT 1`, [c.id, name]);
          const [[running]]: any = await conn.execute(`SELECT id, name FROM course_batches WHERE course_id = ? AND status = 'active' LIMIT 1`, [c.id]);
          if (running?.name === name) { await conn.commit(); continue; } // already running
          if (running) {
            await conn.execute(`UPDATE course_batches SET status = 'ended', ends_on = COALESCE(ends_on, CURDATE()) WHERE id = ?`, [running.id]);
            await conn.execute(`UPDATE course_invites SET active = 0 WHERE batch_id = ?`, [running.id]);
          }
          if (planned) await conn.execute(`UPDATE course_batches SET status = 'active', starts_on = COALESCE(starts_on, CURDATE()) WHERE id = ?`, [planned.id]);
          else await newTerm(c.id, 'active');
          await conn.execute(`UPDATE courses SET semester = ? WHERE id = ?`, [name.slice(0, 20), c.id]);
          await conn.commit();
          done++;
        } catch (e) { await conn.rollback().catch(() => {}); throw e; }
      }
      return NextResponse.json({ ok: true, done, message: `Term ${name} is running in ${done} course(s). The terms before it ended; their results are kept.` });
    }
    if (action === 'end') {
      for (const c of courses) {
        const [r]: any = await conn.execute(
          `UPDATE course_batches SET status = 'ended', ends_on = COALESCE(ends_on, CURDATE()) WHERE course_id = ? AND status = 'active'`, [c.id]);
        if (r.affectedRows) {
          await conn.execute(`UPDATE course_invites i JOIN course_batches b ON b.id = i.batch_id SET i.active = 0 WHERE b.course_id = ? AND b.status = 'ended'`, [c.id]);
          done++;
        }
      }
      return NextResponse.json({ ok: true, done, message: `The running term ended in ${done} course(s). Results are kept; download each term's record from the course.` });
    }
    return bad('Unknown action');
  } finally {
    await conn.end();
  }
}
