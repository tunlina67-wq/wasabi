// app/api/teacher/courses/[courseId]/structure/route.ts   — NEW file
// Batches (a run of the course: e.g. "2026 Term 1", from a start date to an end date) and the sections inside them.
// POST { action, … }
//   add_batch      { name, startsOn?, endsOn?, start? }   start=true makes it the running batch at once
//   edit_batch     { batchId, name, startsOn?, endsOn? }
//   start_batch    { batchId }        becomes the running batch (the one running before is ended). New joins go here.
//   end_batch      { batchId }        ended: nobody new can join it; its students keep their results
//   delete_batch   { batchId }        only while it has no students and no exams
//   add_section    { batchId, name }
//   rename_section { sectionId, name }
//   delete_section { sectionId }      its students stay in the batch without a section; refused while an exam is set for it
//   move_students  { studentIds, sectionId | null }   put students into a section of their batch (null = no section)
//   section_teacher { sectionId, teacherId | null }   school courses: another teacher of the school teaches that section
//                                                     (null = the course's own teacher). Section teachers can teach the course,
//                                                     but only its teacher / school admins change terms, sections and teachers.
// Who may: the course's teacher, its school's admins, platform admins (utils/access.ts).
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { courseAccess, isStaff } from '@/utils/access';
import { notify } from '@/utils/notify';

type Ctx = { params: Promise<{ courseId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const date = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : '';
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }

  const conn = await getConnection();
  try {
    const acc = await courseAccess(conn, user, courseId, 'write');
    if ('error' in acc) return acc.error;
    if (acc.level === 'section_teacher' && body.action !== 'move_students' && body.action !== 'record_downloaded') {
      return bad("Only the course's teacher or a school admin can change terms, sections and their teachers", 403);
    }

    const batchOf = async (id: unknown) => {
      const [r]: any = await conn.execute(`SELECT * FROM course_batches WHERE id = ? AND course_id = ?`, [String(id ?? ''), courseId]);
      return r[0] ?? null;
    };
    const sectionOf = async (id: unknown) => {
      const [r]: any = await conn.execute(
        `SELECT s.* FROM course_sections s JOIN course_batches b ON b.id = s.batch_id WHERE s.id = ? AND b.course_id = ?`, [String(id ?? ''), courseId]);
      return r[0] ?? null;
    };
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const startsOn = date(body.startsOn);
    const endsOn = date(body.endsOn);
    if (startsOn && endsOn && endsOn < startsOn) return bad('The end date is before the start date');

    switch (body.action) {
      case 'add_batch': {
        if (name.length < 1 || name.length > 100) return bad('Name the batch, e.g. "2026 Term 1"');
        const id = crypto.randomUUID();
        await conn.beginTransaction();
        try {
          if (body.start) await conn.execute(`UPDATE course_batches SET status = 'ended' WHERE course_id = ? AND status = 'active'`, [courseId]);
          await conn.execute(`INSERT INTO course_batches (id, course_id, name, starts_on, ends_on, status) VALUES (?, ?, ?, ?, ?, ?)`,
            [id, courseId, name, startsOn, endsOn, body.start ? 'active' : 'planned']);
          // its sections: the ones typed in, else the same as the latest term, else "A" (a term always has a section)
          let names = String(body.sections ?? '').split(/[,\n]/).map((x: string) => x.trim().slice(0, 50)).filter(Boolean);
          if (!names.length) {
            const [prev]: any = await conn.execute(
              `SELECT s.name FROM course_sections s JOIN course_batches b ON b.id = s.batch_id
                WHERE b.course_id = ? AND b.id <> ? AND b.created_at = (SELECT MAX(b2.created_at) FROM course_batches b2 WHERE b2.course_id = ? AND b2.id <> ?)
                ORDER BY s.name`, [courseId, id, courseId, id]);
            names = prev.map((r: any) => r.name);
          }
          for (const n of (names.length ? [...new Set(names)] : ['A']).slice(0, 30)) {
            await conn.execute(`INSERT INTO course_sections (id, batch_id, name) VALUES (?, ?, ?)`, [crypto.randomUUID(), id, n]);
          }
          await conn.commit();
        } catch (e) { await conn.rollback().catch(() => {}); throw e; }
        return NextResponse.json({ ok: true, id }, { status: 201 });
      }
      case 'edit_batch': {
        const b = await batchOf(body.batchId);
        if (!b) return bad('Batch not found', 404);
        if (name.length < 1 || name.length > 100) return bad('Name the batch');
        await conn.execute(`UPDATE course_batches SET name = ?, starts_on = ?, ends_on = ? WHERE id = ?`, [name, startsOn, endsOn, b.id]);
        return NextResponse.json({ ok: true });
      }
      case 'start_batch': {
        const b = await batchOf(body.batchId);
        if (!b) return bad('Batch not found', 404);
        await conn.beginTransaction();
        try {
          await conn.execute(`UPDATE course_batches SET status = 'ended' WHERE course_id = ? AND status = 'active' AND id <> ?`, [courseId, b.id]);
          await conn.execute(`UPDATE course_batches SET status = 'active', starts_on = COALESCE(starts_on, CURDATE()) WHERE id = ?`, [b.id]);
          await conn.commit();
        } catch (e) { await conn.rollback().catch(() => {}); throw e; }
        return NextResponse.json({ ok: true });
      }
      case 'end_batch': {
        const b = await batchOf(body.batchId);
        if (!b) return bad('Batch not found', 404);
        await conn.execute(`UPDATE course_batches SET status = 'ended', ends_on = COALESCE(ends_on, CURDATE()) WHERE id = ?`, [b.id]);
        await conn.execute(`UPDATE course_invites SET active = 0 WHERE batch_id = ?`, [b.id]); // its invite links stop working
        return NextResponse.json({ ok: true });
      }
      case 'record_downloaded': {
        const b = await batchOf(body.batchId);
        if (!b) return bad('Batch not found', 404);
        await conn.execute(
          `UPDATE course_batches SET record_downloaded_at = ? WHERE id = ? AND status = 'ended' AND record_downloaded_at IS NULL`, [new Date(), b.id]);
        return NextResponse.json({ ok: true });
      }
      case 'delete_batch': {
        const b = await batchOf(body.batchId);
        if (!b) return bad('Batch not found', 404);
        const [[n]]: any = await conn.execute(
          `SELECT (SELECT COUNT(*) FROM course_students WHERE batch_id = ?) AS s, (SELECT COUNT(*) FROM exams WHERE batch_id = ?) AS e`, [b.id, b.id]);
        if (Number(n.s) || Number(n.e)) return bad('This batch has students or exams. End it instead of deleting it.', 409);
        await conn.execute(`DELETE FROM course_invites WHERE batch_id = ?`, [b.id]);
        await conn.execute(`DELETE FROM course_batches WHERE id = ?`, [b.id]);
        return NextResponse.json({ ok: true });
      }
      case 'add_section': {
        const b = await batchOf(body.batchId);
        if (!b) return bad('Batch not found', 404);
        if (name.length < 1 || name.length > 50) return bad('Name the section, e.g. "A"');
        try {
          await conn.execute(`INSERT INTO course_sections (id, batch_id, name) VALUES (?, ?, ?)`, [crypto.randomUUID(), b.id, name]);
        } catch (e: any) {
          if (e?.code === 'ER_DUP_ENTRY') return bad('That batch already has a section with this name', 409);
          throw e;
        }
        return NextResponse.json({ ok: true }, { status: 201 });
      }
      case 'rename_section': {
        const s = await sectionOf(body.sectionId);
        if (!s) return bad('Section not found', 404);
        if (name.length < 1 || name.length > 50) return bad('Name the section');
        try {
          await conn.execute(`UPDATE course_sections SET name = ? WHERE id = ?`, [name, s.id]);
        } catch (e: any) {
          if (e?.code === 'ER_DUP_ENTRY') return bad('That batch already has a section with this name', 409);
          throw e;
        }
        return NextResponse.json({ ok: true });
      }
      case 'delete_section': {
        const s = await sectionOf(body.sectionId);
        if (!s) return bad('Section not found', 404);
        const [[left]]: any = await conn.execute(`SELECT COUNT(*) AS n FROM course_sections WHERE batch_id = ?`, [s.batch_id]);
        if (Number(left.n) <= 1) return bad('A term needs at least one section. Rename this one instead, or add another first.', 409);
        const [[e]]: any = await conn.execute(`SELECT COUNT(*) AS n FROM exam_sections WHERE section_id = ?`, [s.id]);
        if (Number(e.n)) return bad('Exams are set for this section. Change those exams to the whole batch first.', 409);
        // questions made only for this section would silently go to every section (the database drops the link)
        const [[qn]]: any = await conn.execute(`SELECT COUNT(*) AS n FROM question_sections WHERE section_id = ?`, [s.id]);
        if (Number(qn.n)) return bad(`${qn.n} exam question(s) are only for this section. Change or delete them in the exam first.`, 409);
        await conn.beginTransaction();
        try {
          // proctor links for this section would show nobody: switch them off
          await conn.execute(`UPDATE proctor_links SET revoked_at = ? WHERE section_id = ? AND revoked_at IS NULL`, [new Date(), s.id]);
          await conn.execute(`UPDATE course_students SET section_id = NULL WHERE section_id = ?`, [s.id]);
          await conn.execute(`UPDATE course_join_requests SET section_id = NULL WHERE section_id = ?`, [s.id]);
          await conn.execute(`UPDATE course_roster SET section_id = NULL WHERE section_id = ?`, [s.id]);
          await conn.execute(`DELETE FROM course_invites WHERE section_id = ?`, [s.id]);
          await conn.execute(`DELETE FROM course_sections WHERE id = ?`, [s.id]);
          await conn.commit();
        } catch (er) { await conn.rollback().catch(() => {}); throw er; }
        return NextResponse.json({ ok: true });
      }
      case 'section_teacher': {
        const s = await sectionOf(body.sectionId);
        if (!s) return bad('Section not found', 404);
        const orgId = acc.course.org_id;
        if (!orgId) return bad('Only school courses can have a teacher per section');
        const tid = body.teacherId ? String(body.teacherId) : null;
        if (tid && tid !== acc.course.teacher_id) {
          const [t]: any = await conn.execute(
            `SELECT 1 FROM org_members WHERE org_id = ? AND user_id = ? AND is_teacher = 1 AND status = 'active'`, [orgId, tid]);
          if (!t.length) return bad('Choose an active teacher of this school');
        }
        const value = tid && tid !== acc.course.teacher_id ? tid : null; // the course's own teacher = no extra teacher
        await conn.execute(`UPDATE course_sections SET teacher_id = ? WHERE id = ?`, [value, s.id]);
        if (value && value !== s.teacher_id && value !== user.id) {
          await notify(conn, value, {
            type: 'section_assigned', title: `You teach ${acc.course.code} section ${s.name}`,
            body: `${acc.course.code} – ${acc.course.name}. It is on your dashboard: add exams and see your section's students.`,
            link: `/teacher/courses/${courseId}`,
          });
        }
        return NextResponse.json({ ok: true, message: value ? `Section ${s.name} has its own teacher now.` : `Section ${s.name} is taught by the course's teacher.` });
      }
      case 'move_students': {
        const ids: string[] = Array.isArray(body.studentIds) ? body.studentIds.map(String).slice(0, 1000) : [];
        if (!ids.length) return bad('Choose students');
        let sectionId: string | null = null;
        let batchId: string | null = null;
        if (body.sectionId) {
          const s = await sectionOf(body.sectionId);
          if (!s) return bad('Section not found', 404);
          sectionId = s.id;
          batchId = s.batch_id;
        }
        const marks = ids.map(() => '?').join(',');
        const [r]: any = sectionId
          ? await conn.execute(`UPDATE course_students SET section_id = ?, batch_id = ? WHERE course_id = ? AND student_id IN (${marks})`,
              [sectionId, batchId, courseId, ...ids])
          : await conn.execute(`UPDATE course_students SET section_id = NULL WHERE course_id = ? AND student_id IN (${marks})`, [courseId, ...ids]);
        // tell each student their new section (only the ones really in this course)
        const [[c]]: any = await conn.execute(`SELECT code, name FROM courses WHERE id = ?`, [courseId]);
        const [[sec]]: any = sectionId ? await conn.execute(`SELECT name FROM course_sections WHERE id = ?`, [sectionId]) : [[null]];
        const [inCourse]: any = await conn.execute(`SELECT student_id FROM course_students WHERE course_id = ? AND student_id IN (${marks})`, [courseId, ...ids]);
        for (const x of inCourse) {
          await notify(conn, x.student_id, { type: 'section_changed', title: `${c.code}: your section is now ${sec ? sec.name : 'not set'}`,
            body: `${c.code} – ${c.name}. Your teacher ${sec ? `moved you to section ${sec.name}` : 'took you out of your section'}. Your exams follow your section.`,
            link: '/student/dashboard' });
        }
        return NextResponse.json({ ok: true, moved: Number(r.affectedRows) });
      }
      default:
        return bad('Unknown action');
    }
  } finally {
    await conn.end();
  }
}
