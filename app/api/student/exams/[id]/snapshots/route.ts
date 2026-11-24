// app/api/student/exams/[id]/snapshots/route.ts   
//   POST { kind: 'camera' | 'screen', reason, image: 'data:image/jpeg;base64,...' }
//   reason: 'random' | 'multiple_faces' | 'phone_seen' | 'camera_covered'   (during the exam)
//           'id_join' | 'id_entry'                                          (identity photos)
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { isMode, resolveRules } from '@/utils/examRules';
import { hashToken, logEvent, sessionCookie } from '@/utils/attempt';

type Ctx = { params: Promise<{ id: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

const MAX_BYTES = { camera: 150_000, screen: 400_000 };
const MAX_PER_ATTEMPT = 60;        // per kind
const MAX_PER_REASON = 12;         // per reason, so one kind of event cannot use up all the pictures
const MAX_ID_PHOTOS = 3;           // per step (allows a couple of retakes)
const EXAM_REASONS = ['random', 'multiple_faces', 'phone_seen', 'camera_covered', 'left_page', 'fullscreen_exit', 'suspicious_activity',
  'print_screen', 'system_key', 'copy_attempt', 'right_click', 'talking'];
const ID_REASONS = ['id_join', 'id_entry'];

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (user.role !== 'student') return bad('Students only', 403);
  const { id } = await params;

  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }
  const kind = body.kind === 'screen' ? 'screen' : body.kind === 'camera' ? 'camera' : null;
  if (!kind) return bad('Unknown kind');
  const isId = ID_REASONS.includes(body.reason);
  const reason = isId || EXAM_REASONS.includes(body.reason) ? body.reason : 'random';
  if (isId && kind !== 'camera') return bad('Identity photos come from the camera');

  const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.image ?? ''));
  if (!match) return bad('Image must be a JPEG');
  const image = Buffer.from(match[1], 'base64');
  if (image.length > MAX_BYTES[kind]) return bad('Image too large');
  if (image[0] !== 0xff || image[1] !== 0xd8 || image[2] !== 0xff) return bad('Not a real JPEG');

  const conn = await getConnection();
  try {
    const [r]: any = await conn.execute(
      `SELECT a.id, a.status, a.session_token, e.mode, e.rules
         FROM exam_attempts a JOIN exams e ON e.id = a.exam_id
        WHERE a.exam_id = ? AND a.student_id = ?`, [id, user.id]);
    const attempt = r[0];
    if (!attempt) return bad('Not in this exam', 409);
    const rules: Record<string, any> = resolveRules(isMode(attempt.mode) ? attempt.mode : 'light', attempt.rules);

    if (isId) {
      // identity photos are taken in the waiting room (join) and right after entering (entry)
      if (!['ready', 'late_waiting', 'in_progress'].includes(attempt.status)) return bad('Not in this exam', 409);
      if (!rules.identityPhotos) return bad('Identity photos are off for this exam', 403);
    } else {
      let allowed = attempt.status === 'in_progress';
      if (!allowed && attempt.status === 'banned' && kind === 'screen' && ['fullscreen_exit', 'left_page'].includes(reason)) {
        // the 4th exit bans the attempt a moment BEFORE its picture arrives: accept that one picture
        const [[{ n: justBanned }]]: any = await conn.execute(
          `SELECT COUNT(*) AS n FROM exam_events WHERE attempt_id = ? AND type = 'rejoin_limit' AND TIMESTAMPDIFF(SECOND, created_at, NOW()) <= 120`,
          [attempt.id]);
        allowed = Number(justBanned) > 0;
      }
      if (!allowed) return bad('Not in this exam', 409);
      if (!rules[kind === 'camera' ? 'cameraSnapshots' : 'screenSnapshots']) return bad('Snapshots are off for this exam', 403);
    }
    // once inside the exam, only the browser that entered with the code may send pictures
    if (attempt.status === 'in_progress') {
      const token = req.cookies.get(sessionCookie(id))?.value;
      if (!token || hashToken(token) !== attempt.session_token) return bad('Not in this exam', 403);
    }

    const [[{ n }]]: any = await conn.execute(
      isId ? 'SELECT COUNT(*) AS n FROM snapshots WHERE attempt_id = ? AND reason = ?'
           : `SELECT COUNT(*) AS n FROM snapshots WHERE attempt_id = ? AND kind = ? AND reason NOT LIKE 'id\\_%'`,
      [attempt.id, isId ? reason : kind]);
    if (Number(n) >= (isId ? MAX_ID_PHOTOS : MAX_PER_ATTEMPT)) return bad('Photo limit reached', 429);
    if (!isId) {
      const [[{ r: sameReason }]]: any = await conn.execute(
        'SELECT COUNT(*) AS r FROM snapshots WHERE attempt_id = ? AND reason = ?', [attempt.id, reason]);
      if (Number(sameReason) >= MAX_PER_REASON) return bad('Photo limit reached', 429);
    }

    const [ins]: any = await conn.execute(
      'INSERT INTO snapshots (attempt_id, kind, reason, image) VALUES (?, ?, ?, ?)', [attempt.id, kind, reason, image]);
    const snapshotId = Number(ins.insertId);
    if (isId) await logEvent(conn, attempt.id, 'identity_photo', 'note', { snapshotId, reason });
    else await logEvent(conn, attempt.id, `${kind}_snapshot`, 'note', { snapshotId, reason });
    return NextResponse.json({ ok: true, snapshotId });
  } finally {
    await conn.end();
  }
}