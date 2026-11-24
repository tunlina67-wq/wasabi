// utils/attemptReport.ts
// One student's full result: answers with marks, the teacher's adjustment and final mark, the violation report,
// the suggested rating, timeline and snapshot list. Used by the teacher's report page and by the downloads (zip).
import { parseOrder, pickedOptions } from '@/utils/grading';
import { isMode, resolveRules, MODE_LABEL } from '@/utils/examRules';
import { buildReport, suggestRating } from '@/utils/violationReport';
import { manageScope } from '@/utils/access';
import { knownNameSql } from '@/utils/knownName';

// the attempt, only if it belongs to one of this teacher's exams
export async function loadOwnAttempt(conn: any, attemptId: string, user: { id: string; role: string }) {
  const scope = manageScope(user, 'e.teacher_id', 'e.course_id');
  const [r]: any = await conn.execute(
    `SELECT a.*, e.title AS exam_title, e.id AS exam_id, c.code AS course_code, c.name AS course_name,
            c.semester, ${knownNameSql('e.course_id')} AS student_name, u.email AS student_email, e.is_practice, e.mode, e.rules
       FROM exam_attempts a
       JOIN exams e   ON e.id = a.exam_id
       LEFT JOIN courses c ON c.id = e.course_id
       JOIN users u   ON u.id = a.student_id
      WHERE a.id = ? AND ${scope.sql}`, [attemptId, ...scope.args]);
  return r[0] ?? null;
}

const parse = (v: any) => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return v; } };
const round2 = (n: number) => Math.round(n * 100) / 100;

export async function attemptReport(conn: any, a: any) {
  const order = parseOrder(a.question_order);
  const ids = order?.questions ?? [];
  const marks = ids.map(() => '?').join(',');

  const [qs]: any = ids.length ? await conn.execute(
    `SELECT id, type, question_text, points, accepted_answers FROM questions WHERE id IN (${marks})`, ids) : [[]];
  const [opts]: any = ids.length ? await conn.execute(
    `SELECT id, question_id, option_text, is_correct FROM question_options WHERE question_id IN (${marks})`, ids) : [[]];
  const [ans]: any = await conn.execute(
    'SELECT question_id, option_id, option_ids, answer_text, auto_score, score, updated_at FROM attempt_answers WHERE attempt_id = ?', [a.id]);
  const [events]: any = await conn.execute(
    'SELECT id, type, level, details, created_at FROM exam_events WHERE attempt_id = ? ORDER BY created_at, id', [a.id]);
  const [snaps]: any = await conn.execute(
    'SELECT id, kind, reason, taken_at, downloaded_at, purged_at FROM snapshots WHERE attempt_id = ? ORDER BY taken_at', [a.id]);
  const [locks]: any = await conn.execute(
    `SELECT id, locked_at, reason, reason_at, status, decided_at, decided_by FROM attempt_locks WHERE attempt_id = ? ORDER BY locked_at`, [a.id]);

  const qById = new Map<string, any>(qs.map((q: any) => [q.id, q]));
  const optById = new Map<string, any>(opts.map((o: any) => [o.id, o]));
  const ansById = new Map<string, any>(ans.map((x: any) => [x.question_id, x]));
  const mode = isMode(a.mode) ? a.mode : 'light';
  const report = buildReport({
    exam: { id: a.exam_id, title: a.exam_title, mode: MODE_LABEL[mode as keyof typeof MODE_LABEL], isPractice: Boolean(a.is_practice),
            rules: resolveRules(mode, a.rules) as unknown as Record<string, boolean | number> },
    attempt: { id: a.id, set: a.question_set, startedAt: a.started_at, submittedAt: a.submitted_at,
               reviewStatus: a.review_status, reviewNote: a.review_note, reviewedAt: a.reviewed_at, reviewedBy: a.reviewed_by,
               status: a.status, rejoinCount: a.rejoin_count, banReason: a.ban_reason },
    student: { name: a.student_name, email: a.student_email },
    events: events.map((e: any) => ({ id: e.id, type: e.type, level: e.level, details: e.details, created_at: e.created_at })),
    snapshots: snaps.map((s: any) => ({ id: s.id, kind: s.kind, reason: s.reason, taken_at: s.taken_at })),
    locks,
  });

  const questions = ids.filter((id) => qById.has(id)).map((id) => {
    const q = qById.get(id);
    const x = ansById.get(id);
    return {
      id, type: q.type as 'mcq' | 'mcq_multi' | 'fill_blank' | 'paragraph', text: q.question_text as string, points: Number(q.points),
      // options in the order THIS student saw them
      options: (order!.options[id] ?? []).filter((o) => optById.has(o)).map((o) => ({
        id: o, text: optById.get(o).option_text as string, correct: Boolean(optById.get(o).is_correct),
      })),
      accepted: q.type === 'fill_blank' ? (parse(q.accepted_answers) as string[] | null) : null,
      answer: x ? { optionId: x.option_id as string | null, optionIds: pickedOptions(x.option_ids), text: x.answer_text as string | null, updatedAt: x.updated_at } : null,
      autoScore: x?.auto_score == null ? null : Number(x.auto_score),
      score: x?.score == null ? null : Number(x.score),
    };
  });

  // the final mark: every question (teacher's mark, else the automatic one) + the teacher's adjustment, never below 0
  const questionsTotal = round2(questions.reduce((t, q) => t + (q.score ?? q.autoScore ?? 0), 0));
  const max = round2(questions.reduce((t, q) => t + q.points, 0));
  const adjust = a.mark_adjust == null ? 0 : Number(a.mark_adjust);
  const toMark = questions.filter((q) => q.type === 'paragraph' && q.score == null && q.answer?.text?.trim()).length;

  return {
    attempt: {
      id: a.id, status: a.status as string, set: a.question_set as string | null, joinedReadyAt: a.joined_ready_at,
      lateRequestedAt: a.late_requested_at, startedAt: a.started_at, submittedAt: a.submitted_at,
      banReason: a.ban_reason as string | null, review: a.review_status as string | null, reviewNote: a.review_note as string | null,
      reviewedAt: a.reviewed_at, trapWord: order?.trap ?? null,
    },
    student: { name: a.student_name as string, email: a.student_email as string },
    exam: { id: a.exam_id as string, title: a.exam_title as string, course: a.course_code ? `${a.course_code} - ${a.course_name}` : 'Practice exam', semester: (a.semester ?? '') as string, mode: MODE_LABEL[mode as keyof typeof MODE_LABEL] },
    questions,
    marks: { questionsTotal, max, adjust, adjustReason: (a.adjust_reason ?? null) as string | null, final: Math.max(0, round2(questionsTotal + adjust)), toMark },
    events: (events as any[]).map((e: any) => ({ id: e.id as number, type: e.type as string, level: e.level as 'note' | 'warning' | 'serious', details: parse(e.details), at: e.created_at })),
    snapshots: (snaps as any[]).map((s: any) => ({ downloadedAt: (s.downloaded_at ?? null) as string | null, purgedAt: (s.purged_at ?? null) as string | null, id: s.id as number, kind: s.kind as 'camera' | 'screen', reason: s.reason as string, at: s.taken_at })),
    report,
    suggestion: suggestRating(report),
  };
}
export type AttemptReport = Awaited<ReturnType<typeof attemptReport>>;
