// utils/sandbox.ts
// "View as" for platform admins. Every admin gets their OWN test accounts:
//   • test teacher  — an approved teacher
//   • test student  — a student
// They are made on first use and reused afterwards. They have no usable password and a non-deliverable email,
// so the only way in is "View as" from the owning admin's session.
import bcrypt from 'bcryptjs';
import crypto from 'crypto';

export type View = 'teacher' | 'student';

// an approved teacher verification for a test account (no CV: made by a platform admin)
async function approve(conn: any, userId: string, adminId: string, note: string) {
  await conn.execute(
    `INSERT INTO teacher_verifications (user_id, status, note, submitted_at, decided_at, decided_by)
     VALUES (?, 'approved', ?, NOW(), NOW(), ?)
     ON DUPLICATE KEY UPDATE status = 'approved', decided_at = NOW(), decided_by = VALUES(decided_by), reason = NULL`, [userId, note, adminId]);
}

async function ensureAccount(conn: any, admin: { id: string; name: string }, role: 'teacher' | 'student'): Promise<string> {
  // the two default "View as" accounts are found by their fixed email (extra master-key test accounts have other emails)
  const email = `test-${role}.${admin.id.slice(0, 8)}@wasabi-sandbox.invalid`; // .invalid: no email can ever be delivered there
  const [rows]: any = await conn.execute(
    `SELECT id FROM users WHERE sandbox_owner_id = ? AND role = ? AND email = ? LIMIT 1`, [admin.id, role, email]);
  if (rows[0]) {
    await conn.execute(`UPDATE users SET status = 'active', student_no = CASE WHEN role = 'student' THEN COALESCE(student_no, 'TEST-001') ELSE student_no END WHERE id = ?`, [rows[0].id]);
    if (role === 'teacher') await approve(conn, rows[0].id, admin.id, 'Platform admin test account');
    return rows[0].id;
  }
  const id = crypto.randomUUID();
  const unusable = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
  await conn.execute(
    `INSERT INTO users (id, name, email, password_hash, role, status, email_verified_at, two_step_exempt, sandbox_owner_id, student_no)
     VALUES (?, ?, ?, ?, ?, 'active', NOW(), 1, ?, ?)`,
    [id, role === 'teacher' ? 'Demo Teacher' : 'Demo Student', email, unusable, role, admin.id, role === 'student' ? 'TEST-001' : null]);
  if (role === 'teacher') await approve(conn, id, admin.id, 'Platform admin test account');
  return id;
}

// Makes sure this admin's test account exists; returns the account to switch into and where to go.
export async function prepareView(conn: any, admin: { id: string; name: string }, view: View) {
  if (view === 'student') {
    const id = await ensureAccount(conn, admin, 'student');
    return { userId: id, role: 'student', go: '/student/dashboard' };
  }
  const id = await ensureAccount(conn, admin, 'teacher');
  return { userId: id, role: 'teacher', go: '/teacher/dashboard' };
}

// ------------------------------------------------------------------ master key (one owner account only)

// Is this the owner's admin account with the master key? Checked in the database every time (no page or API sets the flag).
export async function isMasterKey(conn: any, userId: string): Promise<boolean> {
  const [r]: any = await conn.execute(
    `SELECT 1 FROM users WHERE id = ? AND role = 'admin' AND status = 'active' AND master_key = 1`, [userId]);
  return r.length > 0;
}

export type NewTestAccount = { role: 'teacher' | 'student'; name: string; studentNo?: string | null; verified?: boolean };

// An extra test account of the master-key admin: no password, a non-deliverable email, reachable only by "Sign in as".
export async function createTestAccount(conn: any, admin: { id: string; name: string }, a: NewTestAccount) {
  const id = crypto.randomUUID();
  const unusable = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
  const slug = a.name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '').slice(0, 30) || a.role;
  const email = `${slug}.${id.slice(0, 6)}@wasabi-sandbox.invalid`;
  await conn.execute(
    `INSERT INTO users (id, name, email, password_hash, role, status, email_verified_at, two_step_exempt, sandbox_owner_id, student_no)
     VALUES (?, ?, ?, ?, ?, 'active', NOW(), 1, ?, ?)`,
    [id, a.name.slice(0, 255), email, unusable, a.role, admin.id, a.role === 'student' ? (a.studentNo?.trim() || `TEST-${id.slice(0, 4).toUpperCase()}`) : null]);
  // a test teacher is approved straight away, unless asked to try the verification step
  if (a.role === 'teacher' && a.verified !== false) await approve(conn, id, admin.id, 'Master-key test account');
  return { id, email };
}

// where a test account lands after "Sign in as"
export async function landingFor(_conn: unknown, _userId: string, role: string): Promise<string> {
  void _conn; void _userId;
  return role === 'student' ? '/student/dashboard' : '/teacher/dashboard';
}
