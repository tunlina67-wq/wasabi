import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { parseExamDetails } from '@/utils/exam';
import { examTimes } from '@/utils/attempt';
import { setLabels } from '@/utils/question';
import { currentMode, isMode, resolveRules } from '@/utils/examRules';
import { appTime } from '@/utils/appTime';
import { teachingAccess, checkModeAndRules } from '@/utils/plans';
import { checkSections, setExamSections, examSectionChoices } from '@/utils/access';
import { notifyMany } from '@/utils/notify';
import { finalizeAttempt } from '@/utils/grading';
import { purgeOpenBookFiles } from '@/utils/examNotes';

import { EXAM_AUDIENCE_SQL, courseAccess, examAccess, isStaff } from '@/utils/access';
import { audit } from '@/utils/audit';
import { examPhase } from '@/utils/examPhase';
const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });
type Ctx = { params: Promise<{ id: string }> };

// finished = closed, or published and its writing time (start + duration, at most the end time) is over.
// Practice exams are the teacher's own try-outs and are never locked.
function isFinished(e: { status: string; start_time: unknown; end_time: unknown; duration_minutes: number; is_practice?: unknown }) {
  if (e.status === 'closed') return true;
  if (Number(e.is_practice)) return false;
  return examPhase({
    status: e.status, duration_minutes: Number(e.duration_minutes),
    start_time: e.start_time ? new Date(e.start_time as string).toISOString() : null,
    end_time: e.end_time ? new Date(e.end_time as string).toISOString() : null,
  }, Date.now()) === 'finished';
}

// Get one exam with its questions and options
export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id } = await params;

  const conn = await getConnection();
  try {
    const acc = await examAccess(conn, user, id, 'read');
    if ('error' in acc) return acc.error;
    const [examRows]: any = await conn.execute('SELECT * FROM exams WHERE id = ?', [id]);
    if (examRows.length === 0) return bad('Exam not found', 404);

    const [questions]: any = await conn.execute(
      `   SELECT id, type, question_text, points, position, accepted_answers, question_set, needs_review
         FROM questions WHERE exam_id = ? ORDER BY position`, [id]);
    const [options]: any = await conn.execute(
      `SELECT o.id, o.question_id, o.option_text, o.is_correct, o.position
         FROM question_options o JOIN questions q ON q.id = o.question_id
        WHERE q.exam_id = ? ORDER BY o.position`, [id]);

    const [qsec]: any = await conn.execute(
      `SELECT x.question_id, x.section_id FROM question_sections x JOIN questions q ON q.id = x.question_id WHERE q.exam_id = ?`, [id]);
    for (const q of questions) {
      q.options = options.filter((o: any) => o.question_id === q.id);
      q.section_ids = qsec.filter((x: any) => x.question_id === q.id).map((x: any) => x.section_id); // [] = every section
    }
        const exam = examRows[0];
    let course = null;
    if (exam.course_id) {
      const [c]: any = await conn.execute('SELECT id, code, name FROM courses WHERE id = ?', [exam.course_id]);
      course = c[0] ?? null;
    }
    const [secRows]: any = await conn.execute(`SELECT section_id FROM exam_sections WHERE exam_id = ?`, [id]);
    const [termSections]: any = exam.batch_id
      ? await conn.execute(`SELECT id, name FROM course_sections WHERE batch_id = ? ORDER BY name`, [exam.batch_id]) : [[]];
    return NextResponse.json({
      ...exam, course, rules: resolveRules(exam.mode, exam.rules), questions,
      sectionIds: secRows.map((r: any) => r.section_id), termSections,
      questionSections: await examSectionChoices(conn, id), // the sections a question can be limited to
    });
  } finally {
    await conn.end();
  }
}

// Change exam status: draft → published, published → draft / closed
// A) change status, or B) edit title / duration / dates (also used to postpone)
// A) change status, B) edit title / duration / dates (also postpone), C) sets, mode, rules & course
export async function PATCH(req: NextRequest, { params }: Ctx) {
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
    const [rows]: any = await conn.execute(
      'SELECT status, start_time, end_time, duration_minutes, set_count, mode, rules, is_practice, course_id, teacher_id FROM exams WHERE id = ?', [id]);
    if (rows.length === 0) return bad('Exam not found', 404);
    const exam = rows[0];

    // A) status change
    if (body.status !== undefined) {
      // a finished exam (closed, or its writing time is over) is a record: only its data can be seen, for everyone
      if (isFinished(exam)) return bad('This exam is finished, so it can no longer be changed. Its results stay available.', 409);
      // closed → published: "Reopen", for an exam closed by mistake (answers already handed in are kept)
      const allowed: Record<string, string[]> = { draft: ['published'], published: ['draft', 'closed'], closed: ['published'] };
      if (!allowed[exam.status]?.includes(body.status))
        return bad(`Cannot change from ${exam.status} to ${body.status}`, 409);
      // closing cuts off everyone still writing: only once the writing time is over (everyone stops at the deadline)
      if (body.status === 'closed' && exam.status === 'published') {
        const t = examTimes(exam);
        if (t && Date.now() < t.deadline.getTime())
          return bad(`The exam can be closed after the writing time ends (${appTime(t.deadline)}), so nobody is cut off.`, 409);
      }
      if (body.status === 'published') {
        if (!exam.course_id && !exam.is_practice) return bad('Choose a course for this exam before publishing');
        const [[{ n }]]: any = await conn.execute('SELECT COUNT(*) AS n FROM questions WHERE exam_id = ?', [id]);
        if (Number(n) === 0) return bad('Add at least one question before publishing');
        const [[{ r }]]: any = await conn.execute(
          'SELECT COUNT(*) AS r FROM questions WHERE exam_id = ? AND needs_review = TRUE', [id]);
        if (Number(r) > 0) return bad(`${r} question(s) are unfinished drafts or need an answer. Finish them before publishing.`);
        for (const label of setLabels(Number(exam.set_count))) {
          const [[{ c }]]: any = await conn.execute(
            'SELECT COUNT(*) AS c FROM questions WHERE exam_id = ? AND (question_set IS NULL OR question_set = ?)',
            [id, label]);
          if (Number(c) === 0) return bad(`Set ${label} has no questions`);
        }
        for (const sec of await examSectionChoices(conn, id)) {
          for (const label of setLabels(Number(exam.set_count))) {
            const [[{ c }]]: any = await conn.execute(
              `SELECT COUNT(*) AS c FROM questions q WHERE q.exam_id = ? AND (q.question_set IS NULL OR q.question_set = ?)
                 AND (NOT EXISTS (SELECT 1 FROM question_sections x WHERE x.question_id = q.id)
                      OR EXISTS (SELECT 1 FROM question_sections x WHERE x.question_id = q.id AND x.section_id = ?))`,
              [id, label, sec.id]);
            const setName = Number(exam.set_count) > 1 ? ` (Set ${label})` : '';
            if (Number(c) === 0) return bad(`Section ${sec.name}${setName} has no questions`);
          }
        }
      }
      await conn.execute('UPDATE exams SET status = ? WHERE id = ?', [body.status, id]);

      // closing hands in every paper still open (students allowed to hand in late who had not yet): now, marked late,
      // with what they saved. Then every student can be graded.
      let handedIn = 0;
      if (body.status === 'closed') {
        const [open]: any = await conn.execute(
          `SELECT id, question_order FROM exam_attempts WHERE exam_id = ? AND status = 'in_progress'`, [id]);
        for (const a of open) { await finalizeAttempt(conn, a, new Date(), true); handedIn++; }
        await purgeOpenBookFiles(conn, [id]); // open-book files were for the exam only
      }

      // tell every student in the course (once per exam; re-publishing doesn't send it again)
      let notified = 0;
      if (body.status === 'published') {
        const [who]: any = await conn.execute(
          `SELECT cs.student_id, e.title, e.start_time, c.code, c.name
             FROM exams e
             JOIN courses c          ON c.id = e.course_id
             JOIN course_students cs ON cs.course_id = e.course_id
            WHERE e.id = ? AND ${EXAM_AUDIENCE_SQL}`, [id]);
        if (who.length) {
          const w = who[0];
          const when = w.start_time ? appTime(w.start_time) : 'time to be announced';
          notified = await notifyMany(conn, who.map((x: any) => x.student_id), {
            type: 'exam_published', examId: id, title: `New exam: ${w.title}`,
            body: `${w.code} – ${w.name} · starts ${when}`, link: `/student/exams/${id}`,
          });
        }
      }
      return NextResponse.json({ status: body.status, notified, handedIn });
    }

    // C) sets, shuffle, mode, rules and course (draft only)
    if (body.settings !== undefined) {
      if (exam.status !== 'draft') return bad('Settings can only be changed in draft', 409);
      const s = body.settings;
      const setCount = Number(s.setCount);
      if (!Number.isInteger(setCount) || setCount < 1 || setCount > 5) return bad('Number of sets must be 1–5');

      // don't silently lose questions that belong to a set being removed
      const keep = setLabels(setCount);
      const [[{ orphan }]]: any = await conn.execute(
        `SELECT COUNT(*) AS orphan FROM questions
          WHERE exam_id = ? AND question_set IS NOT NULL AND question_set NOT IN (${keep.map(() => '?').join(',')})`,
        [id, ...keep]);
      if (Number(orphan) > 0)
        return bad(`${orphan} question(s) belong to a set you are removing. Move them to another set first.`);

      const asked = s.mode ?? exam.mode;
      if (!isMode(asked)) return bad('Unknown exam mode');
      const mode = currentMode(asked); // an old 'Notes allowed' exam is saved as Open book
      const rules = resolveRules(mode, s.rules ?? exam.rules);

      let courseId = exam.course_id;
      if (s.courseId) {
        const ca = await courseAccess(conn, user, String(s.courseId), 'write');
        if ('error' in ca) return ca.error;
        courseId = s.courseId;
      }

      // the plan of the course's place (personal or school) decides which modes and camera / mic checks may be used.
      // Practice exams are the student's equipment check and are not limited.
      if (!exam.is_practice) {
        const access = await teachingAccess(conn, user.role === 'admin' ? user : { id: exam.teacher_id, role: 'teacher' });
        if (!access.ok) return bad(access.error, access.status);
        const problem = checkModeAndRules(access.plan, mode, rules);
        if (problem) return bad(problem, 402);
      }

      // who sits it: { sectionIds: [...] } those sections, { sectionIds: [] } every section of the term; omitted = unchanged
      let audienceSql = '';
      const audienceArgs: (string | null)[] = [];
      let newSections: string[] | null = null;
      if (Array.isArray(s.sectionIds) && !exam.is_practice) {
        const chosen: string[] = s.sectionIds.map(String).slice(0, 50);
        newSections = chosen;
        if (chosen.length) {
          // a question limited only to sections that no longer sit the exam would reach nobody
          const [lim]: any = await conn.execute(
            `SELECT x.question_id, x.section_id FROM question_sections x JOIN questions q ON q.id = x.question_id WHERE q.exam_id = ?`, [id]);
          const byQ = new Map<string, string[]>();
          for (const r of lim) byQ.set(r.question_id, [...(byQ.get(r.question_id) ?? []), r.section_id]);
          const lost = [...byQ.values()].filter((secs) => !secs.some((x) => chosen.includes(x))).length;
          if (lost) return bad(`${lost} question(s) are only for a section you are removing. Change their sections first.`);
          const chk = await checkSections(conn, String(courseId), chosen);
          if ('error' in chk) return bad(chk.error);
          audienceSql = ', batch_id = ?';
          audienceArgs.push(chk.batchId);
        }
      }
      // moved to another course: the old course's term and sections mean nothing there.
      // It goes to every section of the new course's running (or latest) term; section-only questions become shared.
      let note: string | null = null;
      const movedCourse = Boolean(courseId && courseId !== exam.course_id) && !exam.is_practice;
      if (movedCourse && !newSections) {
        const [nb]: any = await conn.execute(
          `SELECT id FROM course_batches WHERE course_id = ? ORDER BY status = 'active' DESC, starts_on DESC, created_at DESC LIMIT 1`, [courseId]);
        audienceSql = ', batch_id = ?';
        audienceArgs.length = 0;
        audienceArgs.push(nb[0]?.id ?? null);
        newSections = [];
        const [[lim]]: any = await conn.execute(
          `SELECT COUNT(DISTINCT x.question_id) AS n FROM question_sections x JOIN questions q ON q.id = x.question_id WHERE q.exam_id = ?`, [id]);
        if (Number(lim.n)) note = `${lim.n} question(s) were only for sections of the old course; they now go to every section.`;
      }
      await conn.execute(
        `UPDATE exams SET set_count = ?, shuffle_questions = ?, shuffle_options = ?,
                mode = ?, rules = ?, course_id = ?${audienceSql} WHERE id = ?`,
        [setCount, !!s.shuffleQuestions, !!s.shuffleOptions, mode, JSON.stringify(rules), courseId, ...audienceArgs, id]);
      if (movedCourse) {
        await conn.execute(`DELETE x FROM question_sections x JOIN questions q ON q.id = x.question_id WHERE q.exam_id = ?`, [id]);
        await conn.execute(`UPDATE proctor_links SET revoked_at = ? WHERE exam_id = ? AND section_id IS NOT NULL AND revoked_at IS NULL`, [new Date(), id]);
      }
      if (newSections) {
        await setExamSections(conn, id, newSections);
        // tidy: drop question limits that point at sections no longer sitting the exam
        if (newSections.length) await conn.execute(
          `DELETE x FROM question_sections x JOIN questions q ON q.id = x.question_id
            WHERE q.exam_id = ? AND x.section_id NOT IN (${newSections.map(() => '?').join(',')})`, [id, ...newSections]);
      }
      return NextResponse.json({ ok: true, note });
    }

    // B) edit details
    if (exam.status === 'closed') return bad('A closed exam cannot be edited', 409);
    const started = exam.start_time && new Date(exam.start_time) <= new Date();
    if (exam.status === 'published' && started)
      return bad('This exam has already started, so its details are locked', 409);

    const parsed = parseExamDetails(body);
    if ('error' in parsed) return bad(parsed.error);
    const { title, description, duration, start, end } = parsed.value;
    if (exam.status === 'published' && start && start <= new Date())
      return bad('For a published exam, the new start time must be in the future');

    await conn.execute(
      `UPDATE exams SET title = ?, description = ?, duration_minutes = ?, start_time = ?, end_time = ?
        WHERE id = ?`,
      [title, description, duration, start, end, id]);

    // a published exam got a new date / time: tell every student who sits it (dashboard + email)
    const ms = (d: unknown) => (d ? new Date(d as string).getTime() : null);
    let notified = 0;
    if (exam.status === 'published' && !exam.is_practice && ms(exam.start_time) !== ms(start)) {
      const [who]: any = await conn.execute(
        `SELECT cs.student_id, c.code, c.name FROM exams e JOIN courses c ON c.id = e.course_id
           JOIN course_students cs ON cs.course_id = e.course_id WHERE e.id = ? AND ${EXAM_AUDIENCE_SQL}`, [id]);
      if (who.length) {
        const fmt = (d: Date | null) => (d ? appTime(d) : 'to be announced');
        // a new type each time (the same type is only sent once per exam), so every change is told
        notified = await notifyMany(conn, who.map((x: any) => x.student_id), {
          type: `exam_time_${Date.now().toString(36)}`, examId: id, title: `New date: ${title}`,
          body: `${who[0].code} – ${who[0].name} · was ${fmt(exam.start_time ? new Date(exam.start_time) : null)}, now ${fmt(start)}`,
          link: `/student/exams/${id}`,
        });
      }
    }
    return NextResponse.json({ ok: true, notified });
  } finally {
    await conn.end();
  }
}

// Delete an exam in any status. Its questions, options and enrollments go too (ON DELETE CASCADE).
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id } = await params;

  const conn = await getConnection();
  try {
    const acc = await examAccess(conn, user, id, 'write');
    if ('error' in acc) return acc.error;
    // an exam students have taken holds grades and evidence: only a platform admin may delete it, and only on purpose
    const [[a]]: any = await conn.execute('SELECT COUNT(*) AS n FROM exam_attempts WHERE exam_id = ?', [id]);
    const force = req.nextUrl.searchParams.get('force') === '1';
    // a finished exam is a record: nobody deletes it (teacher or admin)
    const [[ex]]: any = await conn.execute('SELECT status, start_time, end_time, duration_minutes, is_practice FROM exams WHERE id = ?', [id]);
    if (!ex) return bad('Exam not found', 404);
    if (isFinished(ex)) return bad('This exam is finished, so it is kept as a record and cannot be deleted.', 409);
    if (Number(a.n) > 0 && !(acc.level === 'platform_admin' && force)) {
      return bad(acc.level === 'platform_admin'
        ? `${a.n} student(s) took this exam. Deleting it also deletes their answers, grades and evidence. Confirm to delete anyway.`
        : `${a.n} student(s) took this exam, so it cannot be deleted (their grades and evidence are kept).`, 409);
    }
    const [result]: any = await conn.execute('DELETE FROM exams WHERE id = ?', [id]);
    if (result.affectedRows === 0) return bad('Exam not found', 404);
    if (acc.level !== 'owner') {
      await audit(conn, { id: user.id, role: acc.level }, 'exam_deleted', { type: 'exam', id }, { title: acc.exam.title, attempts: Number(a.n) });
    }
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}