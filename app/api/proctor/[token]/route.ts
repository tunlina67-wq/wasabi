// app/api/proctor/[token]/route.ts
// A proctor link: a helper in the exam room, no account. The link itself is the key.
//   GET                              → the exam code and the students (only the link's section, if it has one)
//   POST { action, studentId, ... }  → give a late / reconnect code, let a paused student back in (or end their exam),
//                                      unlock a student who typed too many wrong codes. Nothing else (no ban, no results).
// A link works while the exam is published and until 2 hours after its end, unless the teacher switched it off.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { examTimes } from '@/utils/attempt';
import { liveAction, liveState, LIVE_EXAM_COLUMNS, PROCTOR_ACTIONS } from '@/utils/liveExam';

type Ctx = { params: Promise<{ token: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const AFTER_END_MS = 2 * 60 * 60 * 1000;

async function openLink(conn: any, token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return { error: bad('This proctor link is not valid', 404) };
  const [r]: any = await conn.execute(
    `SELECT p.id, p.label, p.created_by, p.revoked_at FROM proctor_links p WHERE p.token = ?`, [token]);
  const link = r[0];
  if (!link) return { error: bad('This proctor link is not valid', 404) };
  if (link.revoked_at) return { error: bad('The teacher has switched this link off', 410) };
  const [e]: any = await conn.execute(
    `SELECT ${LIVE_EXAM_COLUMNS} FROM exams WHERE id = (SELECT exam_id FROM proctor_links WHERE id = ?)`, [link.id]);
  const exam = e[0];
  if (!exam) return { error: bad('This exam no longer exists', 404) };
  if (exam.status !== 'published') return { error: bad(exam.status === 'closed' ? 'This exam is closed' : 'This exam is not published', 410) };
  if (exam.mode === 'light') return { error: bad('A Light test has no waiting room or codes, so it needs no proctor', 410) };
  // the link's sections (none = every section of the exam)
  const [secs]: any = await conn.execute(
    `SELECT s.id, s.name FROM proctor_link_sections x JOIN course_sections s ON s.id = x.section_id WHERE x.link_id = ? ORDER BY s.name`, [link.id]);
  link.sectionIds = secs.map((x: any) => x.id);
  link.sectionNames = secs.map((x: any) => x.name);
  const t = examTimes(exam);
  if (t && Date.now() > t.end.getTime() + AFTER_END_MS) return { error: bad('This exam is over, so the link no longer works', 410) };
  return { link, exam };
}

export async function GET(_req: NextRequest, { params }: Ctx) {
  const { token } = await params;
  const conn = await getConnection();
  try {
    const o = await openLink(conn, token);
    if ('error' in o) return o.error;
    await conn.execute('UPDATE proctor_links SET last_used_at = ? WHERE id = ?', [new Date(), o.link.id]);
    const st = await liveState(conn, o.exam, new Date(), o.link.sectionIds);
    const [c]: any = await conn.execute(
      `SELECT c.code, c.name FROM courses c WHERE c.id = ?`, [o.exam.course_id]);
    return NextResponse.json({
      ...st,
      proctor: { label: o.link.label, section: o.link.sectionNames.length ? o.link.sectionNames.join(', ') : null },
      course: c[0] ? `${c[0].code} – ${c[0].name}` : null,
      // a helper needs names and what to do, not the monitoring record or e-mail addresses
      students: st.students.map((s: any) => ({
        id: s.id, name: s.name, status: s.status, online: s.online, lockedOut: s.lockedOut,
        lateRequestedAt: s.lateRequestedAt, startedAt: s.startedAt, submittedAt: s.submittedAt,
        code: s.code, lock: s.lock && { status: s.lock.status, reason: s.lock.reason, lockedAt: s.lock.lockedAt, rejoin: s.lock.rejoin, maxRejoins: s.lock.maxRejoins },
        needsReconnect: s.needsReconnect,
        // what happened (kind, how often, when): helpers in the room can check, e.g. a phone seen by the camera
        warnings: s.warnings, serious: s.serious, alerts: s.alerts, lastWarning: s.lastWarning,
        secondDeviceAt: s.secondDeviceAt, // another device of this account tried to open the exam (refused)
      })),
    });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const { token } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const studentId = String(body.studentId ?? '');
  if (!studentId) return bad('Missing studentId');
  const conn = await getConnection();
  try {
    const o = await openLink(conn, token);
    if ('error' in o) return o.error;
    // a link for some sections can only act for those sections' students
    if (o.link.sectionIds.length) {
      const [m]: any = await conn.execute(
        `SELECT 1 FROM course_students WHERE course_id = ? AND student_id = ? AND section_id IN (${o.link.sectionIds.map(() => '?').join(',')})`,
        [o.exam.course_id, studentId, ...o.link.sectionIds]);
      if (!m.length) return bad('This student is not in your section(s)', 403);
    }
    await conn.execute('UPDATE proctor_links SET last_used_at = ? WHERE id = ?', [new Date(), o.link.id]);
    return await liveAction(conn, o.exam, studentId, body,
      { userId: o.link.created_by, proctor: { linkId: o.link.id, label: o.link.label } }, PROCTOR_ACTIONS);
  } finally {
    await conn.end();
  }
}
