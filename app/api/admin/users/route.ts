// app/api/admin/users/route.ts   — NEW file
//   GET  ?q=&role=&status=&page=1                    → search users (admin only). Never returns password hashes.
//   POST { name, email, password, role }             → add a user; the account is active at once (but must verify its email on first login) and the action is logged
import { rangeSql } from '@/utils/dateRange';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { requireAdmin, isRole } from '@/utils/roles';
import { audit, AUDIT } from '@/utils/audit';
import { domainAcceptsMail } from '@/utils/email';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const PAGE_SIZE = 50;
const STATUSES = ['pending', 'active', 'rejected', 'disabled'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const int = (v: string | null, min: number, max: number, fallback: number) => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
// a search text is data, not a pattern: % and _ and \ are matched literally
const likeEscape = (s: string) => s.replace(/[!%_]/g, (c) => `!${c}`); // '!' is the LIKE escape (TiDB refuses a backslash)

export async function GET(req: NextRequest) {
  const session = getUserFromRequest(req);
  if (!session) return bad('Not logged in', 401);
  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;

    const sp = req.nextUrl.searchParams;
    const q = (sp.get('q') ?? '').trim().slice(0, 100);
    const role = sp.get('role');
    const status = sp.get('status');
    const page = int(sp.get('page'), 1, 100000, 1);
    const all = sp.get('all') === '1'; // a report: every matching row (up to 10 000), not one page

    // test accounts (🔑 / "View as") are never listed: they live on the Test accounts page only
    const where: string[] = ['sandbox_owner_id IS NULL'];
    const args: (string | Date)[] = [];
    if (q) {
      const like = `%${likeEscape(q.toLowerCase())}%`;
      where.push(`(LOWER(name) LIKE ? ESCAPE '!' OR LOWER(email) LIKE ? ESCAPE '!' OR LOWER(COALESCE(student_no, '')) LIKE ? ESCAPE '!' OR id = ?)`);
      args.push(like, like, like, q);
    }
    if (role && isRole(role)) { where.push('role = ?'); args.push(role); }
    if (status && STATUSES.includes(status)) {
      if (role === 'teacher') {
        // a teacher is only Active once approved to teach; an open account without approval is still Waiting
        // (or Rejected when the approval was turned down)
        const VER = `COALESCE((SELECT v.status FROM teacher_verifications v WHERE v.user_id = users.id), 'none')`;
        where.push(status === 'active' ? `status = 'active' AND ${VER} = 'approved'`
          : status === 'pending' ? `(status = 'pending' OR (status = 'active' AND ${VER} IN ('pending', 'none')))`
          : status === 'rejected' ? `(status = 'rejected' OR (status = 'active' AND ${VER} = 'rejected'))`
          : 'status = ?');
        if (status === 'disabled') args.push(status);
      } else { where.push('status = ?'); args.push(status); }
    }
    // joined between ?from and ?to (components/DateRange.tsx)
    const when = rangeSql('created_at', sp); where.push(...when.sql); args.push(...when.args);
    // students of a course (and of one section of it): components/ScopeFilter.tsx
    const courseId = sp.get('courseId'), sectionId = sp.get('sectionId');
    if (courseId) {
      where.push(`EXISTS (SELECT 1 FROM course_students cs WHERE cs.student_id = users.id AND cs.course_id = ?${sectionId ? ' AND cs.section_id = ?' : ''})`);
      args.push(courseId, ...(sectionId ? [sectionId] : []));
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const [[{ total }]]: any = await conn.execute(`SELECT COUNT(*) AS total FROM users ${clause}`, args);
    // LIMIT / OFFSET are whole numbers made above, so they can sit in the text
    const [rows]: any = await conn.execute(
      `SELECT id, name, email, role, status, status_reason, status_changed_at, created_at, sandbox_owner_id IS NOT NULL AS is_test,
              (SELECT v.status FROM teacher_verifications v WHERE v.user_id = users.id) AS verification,
              NULL AS schools,
              (SELECT COUNT(*) FROM courses c WHERE c.teacher_id = users.id) AS courses,
              email_verified_at IS NOT NULL AS email_verified, student_no,
              (SELECT COUNT(*) FROM course_students cs WHERE cs.student_id = users.id) AS joined_courses,
              (SELECT COUNT(*) FROM exam_attempts a WHERE a.student_id = users.id AND a.submitted_at IS NOT NULL) AS exams_taken
         FROM users ${clause}
        ORDER BY (status = 'pending') DESC, created_at DESC, id
        LIMIT ${all ? 10000 : PAGE_SIZE} OFFSET ${all ? 0 : (page - 1) * PAGE_SIZE}`, args);
    const [[{ pending }]]: any = await conn.execute(`SELECT COUNT(*) AS pending FROM users WHERE status = 'pending'`);

    return NextResponse.json({ users: rows, total: Number(total), pending: Number(pending), page, pageSize: PAGE_SIZE, me: auth.user.id });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest) {
  const session = getUserFromRequest(req);
  if (!session) return bad('Not logged in', 401);
  if (!req.headers.get('content-type')?.includes('application/json')) return bad('JSON only', 415);
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid JSON'); }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (name.length < 1 || name.length > 255) return bad('Enter a name (up to 255 characters)');
  if (!EMAIL.test(email) || email.length > 255) return bad('Enter a valid email address');
  if (password.length < 8 || Buffer.byteLength(password) > 72) return bad('The password needs 8 to 72 characters');
  if (!isRole(body.role)) return bad('Choose a role: student, teacher or admin');
  if (!(await domainAcceptsMail(email))) return bad('That email domain cannot receive mail. Check the address for typos.');

  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;

    // emails are compared exactly by the database, so check ignoring upper / lower case as well
    const [same]: any = await conn.execute(`SELECT id FROM users WHERE LOWER(email) = ?`, [email]);
    if (same.length) return bad('That email is already registered', 409);

    const id = crypto.randomUUID();
    const hash = await bcrypt.hash(password, 10);
    await conn.beginTransaction();
    try {
      await conn.execute(
        `INSERT INTO users (id, name, email, password_hash, role, status, status_changed_at, status_changed_by)
         VALUES (?, ?, ?, ?, ?, 'active', NOW(), ?)`, [id, name, email, hash, body.role, auth.user.id]);
      await audit(conn, { id: auth.user.id, role: 'admin' }, AUDIT.USER_CREATED, { type: 'user', id }, { email, name, role: body.role });
      await conn.commit();
    } catch (e: any) {
      await conn.rollback();
      if (e?.code === 'ER_DUP_ENTRY') return bad('That email is already registered', 409);
      console.error('admin: could not add the user', e);
      return bad('Could not save. Nothing was changed.', 500);
    }
    return NextResponse.json({ ok: true, user: { id, name, email, role: body.role, status: 'active' } }, { status: 201 });
  } finally {
    await conn.end();
  }
}
