// app/api/admin/reports/route.ts   (platform admins only)
// The rows of the Reports tab (app/admin/reports/page.tsx). Every row is returned; the page filters them as you type.
//   ?type=courses                  one row per course and term: code, name, term, teacher, exams, students
//   ?type=exams[&courseId=]        one row per exam and section: title, course, teacher, term, date, section,
//                                  handed in / students of that section, status
//   ?type=results&examId=          one row per student of the exam: student ID, name, course - section, mark / full
//                                  mark, handed in, time taken, violations
// Test accounts ("View as") and practice exams are left out, as on the other admin lists.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { requireAdmin } from '@/utils/roles';
import { paperMaxOf } from '@/utils/grading';
import { examPhase } from '@/utils/examPhase';

const REAL = `(SELECT t.id FROM users t WHERE t.sandbox_owner_id IS NULL)`; // accounts that are not test accounts
const STATUS: Record<string, string> = { draft: 'Draft', upcoming: 'Upcoming', ongoing: 'Ongoing', finished: 'Finished', unscheduled: 'Time not set' };
const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);

export async function GET(req: NextRequest) {
  const session = getUserFromRequest(req);
  if (!session) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;
    const sp = req.nextUrl.searchParams;
    const type = sp.get('type');
    const json = (body: object) => NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });

    // ---------- courses: one row per course and term ----------
    if (type === 'courses') {
      const [rows]: any = await conn.execute(
        `SELECT c.id AS course_id, c.code, c.name, c.semester, u.name AS teacher, b.id AS term_id, b.name AS term, b.status AS term_status,
                (SELECT COUNT(*) FROM exams e WHERE e.course_id = c.id AND e.is_practice = 0 AND (b.id IS NULL OR e.batch_id = b.id)) AS exams,
                (SELECT COUNT(*) FROM course_students cs WHERE cs.course_id = c.id AND (b.id IS NULL OR cs.batch_id = b.id)
                    AND cs.student_id IN ${REAL}) AS students
           FROM courses c JOIN users u ON u.id = c.teacher_id
           LEFT JOIN course_batches b ON b.course_id = c.id
          WHERE u.sandbox_owner_id IS NULL
          ORDER BY c.code, c.name, b.starts_on DESC, b.created_at DESC`);
      return json({
        rows: rows.map((r: any) => ({
          courseId: r.course_id, code: r.code, name: r.name, teacher: r.teacher,
          term: r.term ?? r.semester ?? '—', running: r.term_status === 'active',
          exams: Number(r.exams), students: Number(r.students),
        })),
      });
    }

    // ---------- exams: one row per exam and section ----------
    if (type === 'exams') {
      const courseId = sp.get('courseId');
      const [exams]: any = await conn.execute(
        `SELECT e.id, e.title, e.status, e.start_time, e.end_time, e.duration_minutes, e.batch_id, e.course_id,
                b.name AS term, c.code, c.name AS course_name, c.semester, u.name AS teacher
           FROM exams e LEFT JOIN courses c ON c.id = e.course_id
           JOIN users u ON u.id = COALESCE(c.teacher_id, e.teacher_id)
           LEFT JOIN course_batches b ON b.id = e.batch_id
          WHERE e.is_practice = 0 AND u.sandbox_owner_id IS NULL ${courseId ? 'AND e.course_id = ?' : ''}
          ORDER BY COALESCE(e.start_time, e.created_at) DESC`, courseId ? [courseId] : []);

      // the sections each exam is for (none chosen = every section of its term)
      const [chosen]: any = await conn.execute(
        `SELECT xs.exam_id, s.id, s.name FROM exam_sections xs JOIN course_sections s ON s.id = xs.section_id ORDER BY s.name`);
      const [termSecs]: any = await conn.execute(`SELECT id, batch_id, name FROM course_sections ORDER BY name`);
      // students per course, term and section; handed-in papers per exam and section
      const [enrolled]: any = await conn.execute(
        `SELECT course_id, batch_id, section_id, COUNT(*) AS n FROM course_students
          WHERE student_id IN ${REAL} GROUP BY course_id, batch_id, section_id`);
      const [handed]: any = await conn.execute(
        `SELECT a.exam_id, cs.section_id, COUNT(*) AS n
           FROM exam_attempts a JOIN exams e ON e.id = a.exam_id
           LEFT JOIN course_students cs ON cs.course_id = e.course_id AND cs.student_id = a.student_id
          WHERE a.submitted_at IS NOT NULL AND a.student_id IN ${REAL}
          GROUP BY a.exam_id, cs.section_id`);

      const group = <T,>(list: T[], key: (x: T) => string) => {
        const m = new Map<string, T[]>();
        for (const x of list) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
        return m;
      };
      const chosenBy = group<any>(chosen, (x) => x.exam_id);
      const secsBy = group<any>(termSecs, (x) => x.batch_id);
      const handedBy = group<any>(handed, (x) => x.exam_id);
      // students of an exam's course (and term), in one section ('' = no section; undefined = every section)
      const studentsIn = (e: any, sectionId?: string | null) => enrolled
        .filter((x: any) => x.course_id === e.course_id && (!e.batch_id || x.batch_id === e.batch_id)
          && (sectionId === undefined || (x.section_id ?? null) === sectionId))
        .reduce((s: number, x: any) => s + Number(x.n), 0);
      const handedIn = (e: any, sectionId?: string | null) => (handedBy.get(e.id) ?? [])
        .filter((x: any) => sectionId === undefined || (x.section_id ?? null) === sectionId)
        .reduce((s: number, x: any) => s + Number(x.n), 0);

      const now = Date.now();
      const rows: any[] = [];
      for (const e of exams) {
        const status = STATUS[examPhase({ status: e.status, start_time: iso(e.start_time), end_time: iso(e.end_time), duration_minutes: Number(e.duration_minutes) }, now)];
        const base = {
          examId: e.id, title: e.title, courseId: e.course_id, code: e.code, courseName: e.course_name, teacher: e.teacher,
          term: e.term ?? e.semester ?? '—', date: e.start_time, status,
        };
        const limited = chosenBy.get(e.id);
        const secs: { id: string | null; name: string }[] = limited ?? (e.batch_id ? secsBy.get(e.batch_id) ?? [] : []);
        if (!secs.length) {
          rows.push({ ...base, section: '—', handedIn: handedIn(e), students: Math.max(studentsIn(e), handedIn(e)) });
          continue;
        }
        for (const s of secs) {
          const h = handedIn(e, s.id), n = studentsIn(e, s.id);
          rows.push({ ...base, section: s.name, handedIn: h, students: Math.max(n, h) });
        }
        // an exam for every section: students not placed in a section yet get their own row
        if (!limited) {
          const h = handedIn(e, null), n = studentsIn(e, null);
          if (n || h) rows.push({ ...base, section: 'No section', handedIn: h, students: Math.max(n, h) });
        }
      }
      return json({ rows });
    }

    // ---------- results: one row per student of one exam ----------
    if (type === 'results') {
      const examId = sp.get('examId') ?? '';
      const [[exam]]: any = await conn.execute(
        `SELECT e.id, e.title, e.course_id, e.batch_id, c.code, c.name AS course_name FROM exams e
           LEFT JOIN courses c ON c.id = e.course_id WHERE e.id = ?`, [examId]);
      if (!exam) return NextResponse.json({ error: 'Exam not found' }, { status: 404 });
      // everyone the exam is for (its course, term and sections), and anyone else who wrote it
      const [rows]: any = await conn.execute(
        `SELECT u.name, u.student_no, s.name AS section, a.id AS attempt_id, a.started_at, a.submitted_at, a.mark_adjust,
                (SELECT COALESCE(SUM(COALESCE(aa.score, aa.auto_score)), 0) FROM attempt_answers aa WHERE aa.attempt_id = a.id) AS total,
                (SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.level = 'warning') AS warnings,
                (SELECT COUNT(*) FROM exam_events ev WHERE ev.attempt_id = a.id AND ev.level = 'serious') AS serious
           FROM users u
           LEFT JOIN course_students cs ON cs.course_id = ? AND cs.student_id = u.id
           LEFT JOIN course_sections s ON s.id = cs.section_id
           LEFT JOIN exam_attempts a ON a.exam_id = ? AND a.student_id = u.id
          WHERE u.sandbox_owner_id IS NULL
            AND (a.id IS NOT NULL OR (cs.student_id IS NOT NULL AND (? IS NULL OR cs.batch_id = ?)
                 AND (NOT EXISTS (SELECT 1 FROM exam_sections xs WHERE xs.exam_id = ?)
                      OR cs.section_id IN (SELECT xs.section_id FROM exam_sections xs WHERE xs.exam_id = ?))))
          ORDER BY s.name, u.name`,
        [exam.course_id, examId, exam.batch_id, exam.batch_id, examId, examId]);
      const max = await paperMaxOf(conn, [examId]);
      return json({
        exam: { id: exam.id, title: exam.title, code: exam.code, courseName: exam.course_name },
        rows: rows.map((r: any) => {
          const done = !!r.submitted_at;
          return {
            studentNo: r.student_no, name: r.name, code: exam.code, section: r.section ?? 'No section',
            score: done ? Math.max(0, Math.round((Number(r.total) + Number(r.mark_adjust ?? 0)) * 100) / 100) : null,
            max: r.attempt_id ? max.get(r.attempt_id) ?? null : null,
            startedAt: r.started_at, submittedAt: r.submitted_at,
            state: done ? 'handed in' : r.attempt_id ? 'not handed in' : 'absent',
            warnings: Number(r.warnings ?? 0), serious: Number(r.serious ?? 0),
          };
        }),
      });
    }

    return NextResponse.json({ error: 'Unknown report' }, { status: 400 });
  } finally {
    await conn.end();
  }
}
