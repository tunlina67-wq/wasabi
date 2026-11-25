// app/api/student/dashboard/route.ts
// Everything the student dashboard needs in one request: exams, notifications, and the practice exam.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { resolveRules, RULE_GROUPS, MODE_LABEL, isMode } from '@/utils/examRules';

import { EXAM_AUDIENCE_SQL } from '@/utils/access';
import { sendExamReminders } from '@/utils/examReminders';
import { parseOrder } from '@/utils/grading';
import { closeOverdueAttempts } from '@/utils/overdue';
import { SHOWN_TYPES_SQL, VISIBLE_NOTE_SQL } from '@/utils/gradeRelease';
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);

  const conn = await getConnection();
  try {
    // reminders for my exams starting a day and 1 hour before (once each; also by email)
    await sendExamReminders(conn, user.id).catch(() => {});
    // an exam whose time is over is handed in, so it never shows "Continue exam"
    await closeOverdueAttempts(conn, { studentId: user.id });

    // Published and closed exams of every course the student is in. Drafts stay hidden.
    const [exams]: any = await conn.execute(
      `SELECT e.id, e.title, e.description, e.duration_minutes, e.start_time, e.end_time,
              e.status, e.mode, e.rules, c.code AS course_code, c.name AS course_name, c.id AS course_id, c.org_id,
              (SELECT o.name FROM organizations o WHERE o.id = c.org_id) AS school_name,
              (SELECT a.status FROM exam_attempts a WHERE a.exam_id = e.id AND a.student_id = cs.student_id) AS my_status,
              (SELECT a.id FROM exam_attempts a WHERE a.exam_id = e.id AND a.student_id = cs.student_id) AS my_attempt,
              EXISTS (SELECT 1 FROM notifications g WHERE g.user_id = cs.student_id AND g.exam_id = e.id
                         AND g.type IN ${SHOWN_TYPES_SQL}) AS grade_shown
         FROM course_students cs
         JOIN exams e   ON e.course_id = cs.course_id
         JOIN courses c ON c.id = e.course_id
        WHERE cs.student_id = ? AND e.status IN ('published', 'closed') AND ${EXAM_AUDIENCE_SQL}
        ORDER BY e.start_time IS NULL, e.start_time`,
      [user.id]);

    // Newest 30 notifications. Skip ones whose exam was moved back to draft.
    const [notifications]: any = await conn.execute(
      `SELECT n.id, n.type, n.title, n.body, n.link, n.read_at, n.created_at
         FROM notifications n
         LEFT JOIN exams e ON e.id = n.exam_id
        WHERE n.user_id = ? AND (n.exam_id IS NULL OR e.status <> 'draft') AND ${VISIBLE_NOTE_SQL}
        ORDER BY n.created_at DESC, n.id DESC
        LIMIT 30`,
      [user.id]);

    // the built-in practice exam (anyone can take it)
    const [practice]: any = await conn.execute(
      `SELECT id, title FROM exams WHERE is_practice = TRUE AND status = 'published' ORDER BY created_at LIMIT 1`);

    const allRules = RULE_GROUPS.flatMap((g) => g.rules);

    // my final grade (questions + the teacher's plus / minus points) for exams whose grades the teacher has sent
    const graded = exams.filter((e: any) => e.my_status === 'submitted' && Number(e.grade_shown) && e.my_attempt);
    const gradeOf = new Map<string, { score: number; max: number }>();
    if (graded.length) {
      const ids = graded.map((e: any) => e.my_attempt);
      const marks = ids.map(() => '?').join(',');
      const [at]: any = await conn.execute(
        `SELECT a.id, a.question_order, a.mark_adjust,
                (SELECT COALESCE(SUM(COALESCE(aa.score, aa.auto_score)), 0) FROM attempt_answers aa WHERE aa.attempt_id = a.id) AS total
           FROM exam_attempts a WHERE a.id IN (${marks})`, ids);
      const qids = [...new Set(at.flatMap((a: any) => parseOrder(a.question_order)?.questions ?? []))] as string[];
      const [qs]: any = qids.length
        ? await conn.execute(`SELECT id, points FROM questions WHERE id IN (${qids.map(() => '?').join(',')})`, qids) : [[]];
      const pts = new Map<string, number>(qs.map((q: any) => [q.id, Number(q.points)]));
      for (const a of at) {
        const max = (parseOrder(a.question_order)?.questions ?? []).reduce((s, q) => s + (pts.get(q) ?? 0), 0);
        const score = Math.max(0, Math.round((Number(a.total) + Number(a.mark_adjust ?? 0)) * 100) / 100);
        gradeOf.set(a.id, { score, max: Math.round(max * 100) / 100 });
      }
    }

    return NextResponse.json({
      exams: exams.map((e: any) => {
        const mode = isMode(e.mode) ? e.mode : 'light';
        const rules = resolveRules(mode, e.rules);
        return {
          id: e.id,
          title: e.title,
          description: e.description,
          durationMinutes: Number(e.duration_minutes),
          startTime: e.start_time,
          endTime: e.end_time,
          status: e.status,
          course: { id: e.course_id, code: e.course_code, name: e.course_name },
          // personal course, or a school's (the dashboard shows them in separate tabs)
          space: e.org_id ?? 'personal', school: e.school_name ?? null,
          light: mode === 'light',             // a Light test: no waiting room and no code
          myStatus: e.my_status ?? null,       // ready / in_progress / submitted / … (null = not started)
          grade: e.my_attempt ? gradeOf.get(e.my_attempt) ?? null : null,   // sent by the teacher
          // the result page opens: grades sent, or the exam shows the score right after submitting
          resultOpen: e.my_status === 'submitted' && (gradeOf.has(e.my_attempt) || rules.showScore === 'immediate'),
          modeLabel: MODE_LABEL[mode as keyof typeof MODE_LABEL],
          phoneAllowed: Boolean(rules.allowPhone),
          // what the student should know before the exam (phone is shown separately)
          rulesOn: allRules
            .filter((r) => r.key !== 'allowPhone' && Boolean((rules as any)[r.key]))
            .map((r) => r.label),
        };
      }),
      notifications,
      unread: notifications.filter((n: any) => !n.read_at).length,
      practice: practice[0] ?? null,
    });
  } finally {
    await conn.end();
  }
}