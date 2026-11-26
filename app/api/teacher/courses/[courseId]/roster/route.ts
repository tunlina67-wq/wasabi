// app/api/teacher/courses/[courseId]/roster/route.ts   — NEW file
//   GET                      → the course's student list
//   POST { csv, batchId? }   → upload: columns name, email, student_no, section (the class code, e.g. "A")
//        Nobody is put into the course by the upload alone: a student is in only after THEY asked to join.
//        • they already asked (waiting) and match the row exactly → accepted now, into the list's section
//        • they asked for another section → noted on the row; accept them (into your section) in Students
//        • otherwise they join by themselves when they ask (invite link, search, teacher ID) and match the row
//        Rows stay on the list after joining ("Joined"). A changed row (name, ID, section) of someone not in the course is updated.
//        Sections named in the file are created in the batch if they do not exist yet.
//   DELETE { email }         → take one email off the list (does not remove someone who already joined)
//   DELETE { batchId, all }  → delete the whole list of a term that has ended
//   PATCH { email, name?, studentNo?, sectionId? } → edit one row (someone who already joined keeps their place)
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { courseAccess, defaultSection, isStaff } from '@/utils/access';
import { parseCsv } from '@/utils/csv';
import { isValidEmail, normalizeEmail } from '@/utils/email';
import { sameName } from '@/utils/rosterMatch';
import { acceptJoinRequest, studentIdTaken } from '@/utils/courseJoin';
import { checkRoster } from '@/utils/rosterMatch';

type Ctx = { params: Promise<{ courseId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;
  const conn = await getConnection();
  try {
    const acc = await courseAccess(conn, user, courseId, 'read');
    if ('error' in acc) return acc.error;
    // each listed student, and where they are now: in the course (this term), asked and waiting, or not yet
    const [rows]: any = await conn.execute(
      `SELECT r.email, r.name, r.student_no, r.claimed_at, r.note, r.batch_id, r.section_id, s.name AS section, b.name AS batch, b.status AS batch_status,
              u.id AS account_id,
              (SELECT cs.section_id FROM course_students cs WHERE cs.course_id = r.course_id AND cs.student_id = u.id AND cs.batch_id <=> r.batch_id) AS in_section,
              (SELECT jr.status FROM course_join_requests jr WHERE jr.course_id = r.course_id AND jr.student_id = u.id) AS request_status
         FROM course_roster r
         LEFT JOIN course_sections s ON s.id = r.section_id
         LEFT JOIN course_batches b  ON b.id = r.batch_id
         LEFT JOIN users u           ON LOWER(u.email) = r.email AND u.role = 'student'
        WHERE r.course_id = ? ORDER BY b.created_at DESC, s.name, r.name LIMIT 2000`, [courseId]);
    return NextResponse.json({
      roster: rows.map((r: any) => ({
        email: r.email, name: r.name, student_no: r.student_no, claimed_at: r.claimed_at, batch_id: r.batch_id,
        section_id: r.section_id, section: r.section, batch: r.batch, batch_status: r.batch_status,
        status: r.in_section !== null && r.in_section !== undefined && r.account_id ? 'joined'
          : r.request_status === 'pending' ? 'waiting'
          : r.account_id ? 'has_account' : 'no_account',
        otherSection: !!(r.in_section && r.section_id && r.in_section !== r.section_id),
        note: r.note ?? null,
      })),
    });
  } finally {
    await conn.end();
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const csv = typeof body.csv === 'string' ? body.csv : '';
  if (!csv.trim()) return bad('The file is empty');
  if (Buffer.byteLength(csv) > 1024 * 1024) return bad('The file is larger than 1 MB');
  const { headers, rows } = parseCsv(csv);
  if (!headers.includes('email') || !headers.includes('name')) return bad('The first row must name the columns: name, email, student_no, section');
  if (!rows.length) return bad('No rows found under the header');
  if (rows.length > 1000) return bad('At most 1000 rows per upload');

  const conn = await getConnection();
  try {
    const acc = await courseAccess(conn, user, courseId, 'write');
    if ('error' in acc) return acc.error;
    const orgId: string | null = acc.course.org_id ?? null;

    let batchId: string | null = body.batchId ? String(body.batchId) : null;
    if (!batchId) {
      const [b]: any = await conn.execute(`SELECT id FROM course_batches WHERE course_id = ? AND status = 'active' LIMIT 1`, [courseId]);
      batchId = b[0]?.id ?? null;
    }
    if (!batchId) return bad('Start a batch of the course first (Batches & sections)');
    const [bs]: any = await conn.execute(`SELECT status FROM course_batches WHERE id = ? AND course_id = ?`, [batchId, courseId]);
    if (!bs[0] || bs[0].status === 'ended') return bad('That batch has ended');

    const sectionIds = new Map<string, string>();
    const [existingSections]: any = await conn.execute(`SELECT id, name FROM course_sections WHERE batch_id = ?`, [batchId]);
    for (const s of existingSections) sectionIds.set(String(s.name).toLowerCase(), s.id);
    const sectionFor = async (name: string): Promise<string | null> => {
      const n = name.trim().slice(0, 50);
      if (!n) return null;
      const key = n.toLowerCase();
      if (!sectionIds.has(key)) {
        const id = crypto.randomUUID();
        await conn.execute(`INSERT INTO course_sections (id, batch_id, name) VALUES (?, ?, ?)`, [id, batchId, n]);
        sectionIds.set(key, id);
      }
      return sectionIds.get(key)!;
    };

    // Testing exception: the admin who owns this sandbox (the uploader, or the admin behind the uploader's test account)
    // may put their OWN admin email on the list; it stands for their test student, so the whole flow can be tried.
    const [[me]]: any = await conn.execute(`SELECT sandbox_owner_id FROM users WHERE id = ?`, [user.id]);
    const ownerAdminId: string | null = user.role === 'admin' ? user.id : me?.sandbox_owner_id ?? null;
    // which test student: the one whose name is the name on the list ("Student Sushi"), else the default one, else the first
    const testStudentOf = async (adminId: string, listName: string) => {
      const [t]: any = await conn.execute(
        `SELECT id, email, name FROM users WHERE sandbox_owner_id = ? AND role = 'student' AND status = 'active'
          ORDER BY email LIKE 'test-student.%' DESC, created_at`, [adminId]);
      return t.find((x: any) => sameName(x.name, listName)) ?? t[0] ?? null;
    };
    const notes: { row: number; email: string; note: string }[] = [];

    // Duplicates: a student is in a course once. Someone already in the course, or already on this course's list, is left
    // as they are (reported, not changed); to move them, change their section in Students, or remove them first.
    const result = { joined: 0, preApproved: 0, updated: 0, needYou: 0, sectionsMade: 0, skipped: [] as { row: number; email: string; reason: string }[],
      duplicates: [] as { row: number; email: string; reason: string }[] };
    const [memberRows]: any = await conn.execute(
      `SELECT LOWER(u.email) AS email, s.name AS section, r.student_no FROM course_students cs JOIN users u ON u.id = cs.student_id
         LEFT JOIN course_sections s ON s.id = cs.section_id
         LEFT JOIN course_join_requests r ON r.course_id = cs.course_id AND r.student_id = cs.student_id
        WHERE cs.course_id = ?`, [courseId]);
    const members = new Map<string, { section: string | null; studentNo: string | null }>(
      memberRows.map((m: any) => [m.email, { section: m.section ?? null, studentNo: m.student_no || null }]));
    const [listRows]: any = await conn.execute(
      `SELECT r.email, r.name, r.student_no, s.name AS section FROM course_roster r LEFT JOIN course_sections s ON s.id = r.section_id WHERE r.course_id = ?`, [courseId]);
    const listed = new Map<string, { name: string; section: string | null; studentNo: string | null }>(
      listRows.map((l: any) => [String(l.email).toLowerCase(), { name: l.name, section: l.section ?? null, studentNo: l.student_no || null }]));
    const before = sectionIds.size;
    const seen = new Set<string>();
    // one student ID per person in a course term: not twice in this file, not someone else's already on this term's list
    const idKey = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s\-_.]/g, '');
    const idsInFile = new Map<string, string>(); // ID → email that has it in this file
    const [termList]: any = await conn.execute(`SELECT email, student_no FROM course_roster WHERE course_id = ? AND batch_id = ? AND student_no IS NOT NULL AND student_no <> ''`, [courseId, batchId]);
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const line = i + 2;
      let email = normalizeEmail(r.email);
      const name = (r.name ?? '').slice(0, 255);
      // a blank cell means "no student ID" (NULL, -, N/A, none written by a spreadsheet count as blank too)
      const rawNo = String(r.student_no ?? r.student_id ?? '').trim();
      const studentNo = /^(null|-+|n\/?a|none|nil)$/i.test(rawNo) ? null : rawNo.slice(0, 30) || null;
      const skip = (reason: string) => result.skipped.push({ row: line, email: r.email ?? '', reason });
      if (!isValidEmail(email)) { skip('not a valid email'); continue; }
      if (ownerAdminId) {
        const [own]: any = await conn.execute(`SELECT id FROM users WHERE LOWER(email) = ? AND id = ? AND role = 'admin'`, [email, ownerAdminId]);
        if (own.length) {
          const ts = await testStudentOf(ownerAdminId, name);
          if (!ts) { skip('this is your admin email: make a test student first (🔑 Test accounts), then upload again'); continue; }
          notes.push({ row: line, email: r.email ?? '', note: `your admin email: listed as your test student "${ts.name}" (for testing)` });
          await conn.execute(`DELETE FROM course_roster WHERE course_id = ? AND email = ?`, [courseId, email]); // an older row under the admin email
          email = String(ts.email).toLowerCase();
        }
      }
      if (seen.has(email)) { result.duplicates.push({ row: line, email: r.email ?? '', reason: 'listed twice in this file (the first row is used)' }); continue; }
      seen.add(email);
      if (!name) { skip('name is missing'); continue; }
      const wantSection = String(r.section ?? r.class ?? r.class_code ?? '').trim();
      const sec = (x: string | null) => (x ? `section ${x}` : 'no section');
      const inCourse = members.get(email);
      if (inCourse) {
        const same = !wantSection || (inCourse.section ?? '').toLowerCase() === wantSection.toLowerCase();
        result.duplicates.push({ row: line, email: r.email ?? '', reason: same
          ? `already in the course (${sec(inCourse.section)}): not changed`
          : `already in the course in ${sec(inCourse.section)}: not moved to ${wantSection}. Change the section in Students, or remove them first` });
        continue;
      }
      // already on the list (not in the course): the same row → left as it is; changed → that row is updated
      const onListAlready = listed.get(email);
      const changed = !!onListAlready && (
        (!!wantSection && (onListAlready.section ?? '').toLowerCase() !== wantSection.toLowerCase())
        || !sameName(onListAlready.name, name) || (onListAlready.studentNo ?? '') !== (studentNo ?? ''));
      if (onListAlready && !changed) {
        result.duplicates.push({ row: line, email: r.email ?? '', reason: `already on the list (${sec(onListAlready.section)}): not changed` });
        continue;
      }
      if (studentNo) {
        const k = idKey(studentNo);
        if (idsInFile.has(k) && idsInFile.get(k) !== email) { skip(`student ID ${studentNo} is already given to ${idsInFile.get(k)} in this file`); continue; }
        const onList = termList.find((t: any) => idKey(String(t.student_no)) === k && String(t.email).toLowerCase() !== email);
        if (onList) { skip(`student ID ${studentNo} already belongs to ${onList.email} on this term's list`); continue; }
        idsInFile.set(k, email);
      }
      const [acct]: any = await conn.execute(`SELECT id, role FROM users WHERE LOWER(email) = ?`, [email]);
      if (acct[0] && acct[0].role !== 'student') { skip(`this email belongs to a ${acct[0].role} account (not saved on the list)`); continue; }
      if (studentNo) {
        const other = await studentIdTaken(conn, courseId, batchId, studentNo, acct[0]?.id ?? '');
        if (other) { skip(`student ID ${studentNo} already belongs to ${other} in this course this term`); continue; }
      }
      const sectionId = (await sectionFor(wantSection)) ?? await defaultSection(conn, batchId);

      await conn.execute(
        `INSERT INTO course_roster (course_id, batch_id, section_id, email, name, student_no, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE batch_id = VALUES(batch_id), section_id = VALUES(section_id), name = VALUES(name),
                                 student_no = VALUES(student_no), uploaded_by = VALUES(uploaded_by), claimed_by = NULL, claimed_at = NULL, note = NULL`,
        [courseId, batchId, sectionId, email, name, studentNo, user.id]);
      if (onListAlready) result.updated++; else result.preApproved++;
      if (!acct[0]) continue;

      // they already asked to join (waiting): settle it with this row
      const [[waiting]]: any = await conn.execute(
        `SELECT j.id, j.student_id, j.student_no, j.batch_id, j.section_id, COALESCE(NULLIF(j.given_name, ''), u.name) AS name
           FROM course_join_requests j JOIN users u ON u.id = j.student_id
          WHERE j.course_id = ? AND j.student_id = ? AND j.status = 'pending'`, [courseId, acct[0].id]);
      if (!waiting) continue;
      if (orgId) {
        const [m]: any = await conn.execute(
          `SELECT 1 FROM org_members WHERE org_id = ? AND user_id = ? AND is_student = 1 AND status = 'active'`, [orgId, acct[0].id]);
        if (!m.length) continue;
      }
      const [[secName]]: any = sectionId ? await conn.execute(`SELECT name FROM course_sections WHERE id = ?`, [sectionId]) : [[null]];
      const chk = checkRoster({ name, student_no: studentNo, section_id: sectionId, section_name: secName?.name ?? null },
        { name: waiting.name, studentNo: waiting.student_no || null, sectionId: waiting.section_id });
      if (chk.match) {
        await acceptJoinRequest(conn, { id: courseId, code: acc.course.code, name: acc.course.name }, waiting, user.id);
        result.joined++;
      } else {
        const [[asked]]: any = waiting.section_id ? await conn.execute(`SELECT name FROM course_sections WHERE id = ?`, [waiting.section_id]) : [[null]];
        const note = chk.nameOk && chk.idOk
          ? `Asked for section ${asked?.name ?? '?'}; your list says ${secName?.name ?? '?'}. Accept to put them in ${secName?.name ?? 'your section'}.`
          : `Asked to join, but their ${[!chk.nameOk && 'name', !chk.idOk && 'student ID', !chk.sectionOk && 'section'].filter(Boolean).join(' and ')} did not match this row.`;
        await conn.execute(`UPDATE course_roster SET note = ? WHERE course_id = ? AND email = ?`, [note.slice(0, 255), courseId, email]);
        result.needYou++;
      }
    }
    result.sectionsMade = sectionIds.size - before;
    return NextResponse.json({ ok: true, ...result, notes });
  } finally {
    await conn.end();
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const conn = await getConnection();
  try {
    const acc = await courseAccess(conn, user, courseId, 'write');
    if ('error' in acc) return acc.error;
    // the whole list of a term that has ended (its record is kept in the grades and the term's download)
    if (body.batchId && body.all === true) {
      const [b]: any = await conn.execute(`SELECT status FROM course_batches WHERE id = ? AND course_id = ?`, [String(body.batchId), courseId]);
      if (!b[0]) return bad('Term not found', 404);
      if (b[0].status !== 'ended') return bad('The list can be deleted once its term has ended', 409);
      const [r]: any = await conn.execute(`DELETE FROM course_roster WHERE course_id = ? AND batch_id = ?`, [courseId, String(body.batchId)]);
      return NextResponse.json({ ok: true, deleted: r.affectedRows });
    }
    await conn.execute(`DELETE FROM course_roster WHERE course_id = ? AND email = ?`, [courseId, normalizeEmail(body.email)]);
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { courseId } = await params;
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const email = normalizeEmail(String(body.email ?? ''));
  const conn = await getConnection();
  try {
    const acc = await courseAccess(conn, user, courseId, 'write');
    if ('error' in acc) return acc.error;
    const [rows]: any = await conn.execute(`SELECT id, batch_id FROM course_roster WHERE course_id = ? AND email = ?`, [courseId, email]);
    const row = rows[0];
    if (!row) return bad('Not on the list', 404);
    const sets: string[] = []; const args: unknown[] = [];
    if (typeof body.name === 'string') {
      const name = body.name.trim().slice(0, 255);
      if (!name) return bad('Enter a name');
      sets.push('name = ?'); args.push(name);
    }
    if (typeof body.studentNo === 'string') { sets.push('student_no = ?'); args.push(body.studentNo.trim().slice(0, 30) || null); }
    if (body.sectionId !== undefined) {
      const sid = body.sectionId ? String(body.sectionId) : null;
      if (sid) {
        const [s]: any = await conn.execute(`SELECT id FROM course_sections WHERE id = ? AND batch_id <=> ?`, [sid, row.batch_id]);
        if (!s[0]) return bad('That section is not in this term');
      }
      sets.push('section_id = ?'); args.push(sid);
    }
    if (!sets.length) return bad('Nothing to change');
    await conn.execute(`UPDATE course_roster SET ${sets.join(', ')}, note = NULL WHERE id = ?`, [...args, row.id]);
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}
