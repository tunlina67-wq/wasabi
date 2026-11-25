// app/api/teacher/exams/[id]/review/route.ts   — NEW FILE
// Post-exam review, READ ONLY and teacher only: every student's violations, grouped by attempt, sorted by time,
// with the reason for leaving, the rejoin decision, the snapshot and the nearest camera shot.
// It opens when the exam has ended (a practice exam is always open).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { examTimes } from '@/utils/attempt';
import { isMode, resolveRules, MODE_LABEL } from '@/utils/examRules';
import { buildReport } from '@/utils/violationReport';
import { rejoinLimitFor } from '@/utils/rejoin';

import { isStaff, manageScope } from '@/utils/access';
import { knownNameSql } from '@/utils/knownName';
type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const GRACE_MS = 15000;

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { id } = await params;

  const conn = await getConnection();
  try {
    const scope = manageScope(user);
    const [e]: any = await conn.execute(
      `SELECT id, title, mode, rules, is_practice, start_time, end_time, duration_minutes
         FROM exams WHERE id = ? AND ${scope.sql}`, [id, ...scope.args]);
    if (e.length === 0) return bad('Exam not found', 404);
    const exam = e[0];
    const practice = Boolean(exam.is_practice);

    const t = examTimes(exam);
    if (!practice && t && Date.now() < t.deadline.getTime() + GRACE_MS) {
      return bad('The exam is still running. The review opens when it has ended.', 409);
    }

    const [attempts]: any = await conn.execute(
      `SELECT a.id, a.status, a.question_set, a.started_at, a.submitted_at, a.review_status, a.review_note, a.reviewed_at,
              a.reviewed_by, a.rejoin_count, a.ban_reason, ${knownNameSql('(SELECT ex.course_id FROM exams ex WHERE ex.id = a.exam_id)')} AS name, u.email
         FROM exam_attempts a JOIN users u ON u.id = a.student_id
        WHERE a.exam_id = ? ORDER BY u.name`, [id]);
    const [events]: any = await conn.execute(
      `SELECT ev.id, ev.attempt_id, ev.type, ev.level, ev.details, ev.created_at
         FROM exam_events ev JOIN exam_attempts a ON a.id = ev.attempt_id
        WHERE a.exam_id = ? ORDER BY ev.created_at, ev.id`, [id]);
    const [snaps]: any = await conn.execute(
      `SELECT s.id, s.attempt_id, s.kind, s.reason, s.taken_at
         FROM snapshots s JOIN exam_attempts a ON a.id = s.attempt_id WHERE a.exam_id = ? ORDER BY s.taken_at`, [id]);
    const [locks]: any = await conn.execute(
      `SELECT l.id, l.attempt_id, l.locked_at, l.reason, l.reason_at, l.status, l.decided_at, l.decided_by
         FROM attempt_locks l JOIN exam_attempts a ON a.id = l.attempt_id WHERE a.exam_id = ? ORDER BY l.locked_at`, [id]);

    const by = <T extends { attempt_id: string }>(rows: T[]) => {
      const m = new Map<string, T[]>();
      for (const r of rows) m.set(r.attempt_id, [...(m.get(r.attempt_id) ?? []), r]);
      return m;
    };
    const evOf = by<any>(events), snOf = by<any>(snaps), lkOf = by<any>(locks);
    const mode = isMode(exam.mode) ? exam.mode : 'light';
    const rules = resolveRules(mode, exam.rules) as unknown as Record<string, boolean | number>;

    const groups = attempts.map((a: any) => {
      const report = buildReport({
        exam: { id: exam.id, title: exam.title, mode: MODE_LABEL[mode as keyof typeof MODE_LABEL], isPractice: practice, rules },
        attempt: { id: a.id, set: a.question_set, startedAt: a.started_at, submittedAt: a.submitted_at, reviewStatus: a.review_status,
                   reviewNote: a.review_note, reviewedAt: a.reviewed_at, reviewedBy: a.reviewed_by,
                   status: a.status, rejoinCount: a.rejoin_count, banReason: a.ban_reason },
        student: { name: a.name, email: a.email }, // studentNo comes with migration 002 (roles)
        events: evOf.get(a.id) ?? [], snapshots: snOf.get(a.id) ?? [], locks: lkOf.get(a.id) ?? [],
      });
      return {
        attemptId: a.id, studentName: a.name, email: a.email, set: a.question_set, status: a.status,
        rejoinCount: Number(a.rejoin_count ?? 0), banReason: a.ban_reason, decision: report.violations[0]?.decision ?? null,
        totals: report.runSummary.totals,
        attempts: report.runSummary.attempts,   // screenshot / switch / fullscreen attempts, technical issues
        // only serious violations are listed (already sorted by time)
        violations: report.violations.filter((v) => v.level === 'serious').map(({ activeFunctions, ...v }) => v),
      };
    });

    return NextResponse.json({
      exam: { id: exam.id, title: exam.title, isPractice: practice, modeLabel: MODE_LABEL[mode as keyof typeof MODE_LABEL] },
      banner: practice ? 'DEMO – practice exam, not graded' : null,
      maxRejoins: rejoinLimitFor(mode),
      attempts: groups.filter((g: any) => g.violations.length > 0 || g.banReason),
      cleanAttempts: groups.filter((g: any) => g.violations.length === 0 && !g.banReason).length,
    });
  } finally {
    await conn.end();
  }
}
