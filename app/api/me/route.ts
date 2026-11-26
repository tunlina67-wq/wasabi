// app/api/me/route.ts   — NEW file
// GET → { id, role, name } for this tab's session, or 401. Pages call it before showing anything (components/AuthGate.tsx).
// Also checks the database, so a deleted / disabled account is sent back to the login page at once.
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { findUserById, statusBlock } from '@/utils/session';

export async function GET(req: NextRequest) {
  const session = getUserFromRequest(req);
  if (!session) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  const conn = await getConnection();
  try {
    const user = await findUserById(conn, session.id);
    if (!user || statusBlock(user.status)) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
    // "View as": tell the page which test view this is and who the admin behind it is
    let viewAs = null;
    if (session.actorId) {
      const [[a]]: any = await conn.execute(`SELECT name FROM users WHERE id = ? AND role = 'admin' AND status = 'active'`, [session.actorId]);
      if (!a) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
      viewAs = { adminName: a.name };
    }
    // the master key (owner's admin account only) shows the "Test accounts" page
    let master = false;
    if (user.role === 'admin' && !session.actorId) {
      const [m]: any = await conn.execute(`SELECT master_key FROM users WHERE id = ?`, [user.id]);
      master = !!Number(m[0]?.master_key);
    }
    // students: their own student ID (required: without one, pages send them to their profile first)
    let studentNo: string | null = null;
    if (user.role === 'student') {
      const [s]: any = await conn.execute(`SELECT student_no FROM users WHERE id = ?`, [user.id]);
      studentNo = s[0]?.student_no ?? null;
    }
    // teachers: approved by a platform admin? (until then only the verification page opens)
    let teacherApproved: boolean | null = null;
    if (user.role === 'teacher') {
      const [v]: any = await conn.execute(`SELECT status FROM teacher_verifications WHERE user_id = ?`, [user.id]);
      teacherApproved = v[0]?.status === 'approved';
    }
    // email: the signed-in person's own (shown read-only on join forms)
    return NextResponse.json({ id: user.id, role: user.role, name: user.name, email: (user as { email?: string }).email ?? null, studentNo, teacherApproved, viewAs, master },
      { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}
