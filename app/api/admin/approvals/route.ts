// app/api/admin/approvals/route.ts   — NEW file   (platform admins only)
//   GET   → waiting teacher verifications, package requests and schools, plus recent decisions, the plans and all schools
//   PATCH { kind: 'verification', id: userId,   action: 'approve' | 'reject', reason? }
//         { kind: 'subscription', id,           action: 'approve' | 'reject', reason? }   approve = "paid" (demo): starts now
//         { kind: 'organization', id: orgId,    action: 'approve' | 'reject' | 'suspend' | 'reactivate', reason? }
//                                                approving a school also starts the plan it asked for
//         { kind: 'grant', ownerType: 'user' | 'org', ownerId, planCode }               give a plan directly
//         { kind: 'inquiry', id, action: 'contacted' | 'declined' | 'reopen', note? }     track a school enquiry
//         { kind: 'create_school', inquiryId?, name, emailDomain?, planCode, adminName, adminEmail, adminTeaches?, extraAdmins?: [{ name, email, teaches }] }
//             after the team has checked the school OUTSIDE the app: creates the school (active), starts its plan,
//             creates or reuses the school admin's staff account and emails them a one-time "set your password" link
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { requireAdmin } from '@/utils/roles';
import { audit } from '@/utils/audit';
import { activateSubscription, getPlan, listPlans } from '@/utils/plans';
import { sendMail, runInBackground } from '@/utils/mailer';
import crypto from 'crypto';
import { isValidEmail, normalizeEmail } from '@/utils/email';
import { newJoinCode, normalizeDomains } from '@/utils/schools';
import { appUrl } from '@/utils/invites';
import { addStaff } from '@/utils/staff';
import { runPlanReminders } from '@/utils/planReminders';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  const session = getUserFromRequest(req);
  if (!session) return bad('Not logged in', 401);
  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;

    // fallback for when no daily scheduler calls /api/cron/plan-reminders: due reminders go out when an admin looks here
    await runPlanReminders(conn).catch((e) => console.error('plan reminders failed', e));

    const [verifications]: any = await conn.execute(
      `SELECT v.user_id, u.name, u.email, v.status, v.card_holder, v.card_brand, v.card_last4, v.card_exp,
              v.cert_name, v.cert_file IS NOT NULL AS has_cert, v.cv_name, v.cv_file IS NOT NULL AS has_cv, v.card_check,
              (SELECT GROUP_CONCAT(u2.email SEPARATOR ', ') FROM teacher_verifications v2 JOIN users u2 ON u2.id = v2.user_id
                WHERE v2.card_fp = v.card_fp AND v2.user_id <> v.user_id AND v2.status IN ('pending', 'approved')) AS same_card, v.note, v.submitted_at, v.decided_at, v.reason
         FROM teacher_verifications v JOIN users u ON u.id = v.user_id
        WHERE v.status = 'pending' OR v.decided_at > NOW() - INTERVAL 30 DAY
        ORDER BY v.status = 'pending' DESC, v.submitted_at DESC LIMIT 100`);
    const [subscriptions]: any = await conn.execute(
      `SELECT s.id, s.owner_type, s.owner_id, s.plan_code, p.name AS plan_name, s.status, s.requested_at, s.decided_at,
              s.starts_at, s.ends_at, s.request_type, s.message, COALESCE(u.name, o.name) AS owner_name, u.email AS owner_email
         FROM subscriptions s JOIN plans p ON p.code = s.plan_code
         LEFT JOIN users u ON s.owner_type = 'user' AND u.id = s.owner_id
         LEFT JOIN organizations o ON s.owner_type = 'org' AND o.id = s.owner_id
        WHERE s.status = 'requested' OR s.decided_at > NOW() - INTERVAL 30 DAY
        ORDER BY s.status = 'requested' DESC, s.requested_at DESC LIMIT 100`);
    const [organizations]: any = await conn.execute(
      `SELECT o.id, o.name, o.email_domain, o.status, o.reason, o.created_at, u.name AS founder_name, u.email AS founder_email,
              (SELECT COUNT(*) FROM org_members m WHERE m.org_id = o.id AND m.status = 'active') AS members,
              (SELECT p.name FROM subscriptions s JOIN plans p ON p.code = s.plan_code
                WHERE s.owner_type = 'org' AND s.owner_id = o.id AND s.status = 'active' AND (s.ends_at IS NULL OR s.ends_at > NOW())
                  AND (s.starts_at IS NULL OR s.starts_at <= NOW())
                ORDER BY s.ends_at DESC LIMIT 1) AS active_plan,
              (SELECT MAX(s.ends_at) FROM subscriptions s
                WHERE s.owner_type = 'org' AND s.owner_id = o.id AND s.status = 'active') AS plan_ends
         FROM organizations o LEFT JOIN users u ON u.id = o.created_by
        ORDER BY o.status = 'pending' DESC, o.created_at DESC LIMIT 200`);

    const [inquiries]: any = await conn.execute(
      `SELECT i.*, o.name AS org_name FROM org_inquiries i LEFT JOIN organizations o ON o.id = i.org_id
        WHERE i.status IN ('new', 'contacted') OR i.updated_at > NOW() - INTERVAL 60 DAY
        ORDER BY FIELD(i.status, 'new', 'contacted', 'won', 'declined'), i.created_at DESC LIMIT 200`);

    return NextResponse.json({ verifications, subscriptions, organizations, inquiries, plans: await listPlans(conn) },
      { headers: { 'Cache-Control': 'no-store' } });
  } finally {
    await conn.end();
  }
}

function notify(to: string | null | undefined, subject: string, text: string) {
  if (!to) return;
  runInBackground(() => sendMail({ to, subject, text }), 'approvals: email failed');
}

export async function PATCH(req: NextRequest) {
  const session = getUserFromRequest(req);
  if (!session) return bad('Not logged in', 401);
  let body: any;
  try { body = await req.json(); } catch { return bad('Invalid request'); }
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 255) || null : null;

  const conn = await getConnection();
  try {
    const auth = await requireAdmin(session, conn);
    if ('error' in auth) return auth.error;
    const admin = auth.user;
    const actor = { id: admin.id, role: 'admin' };
    const mail: { to: string; subject: string; text: string }[] = [];

    await conn.beginTransaction();
    try {
      switch (body.kind) {
        case 'verification': {
          const id = String(body.id ?? '');
          const [rows]: any = await conn.execute(
            `SELECT v.status, u.email, u.name FROM teacher_verifications v JOIN users u ON u.id = v.user_id WHERE v.user_id = ? FOR UPDATE`, [id]);
          const v = rows[0];
          if (!v) throw new Error('404:Verification not found');
          if (v.status !== 'pending') throw new Error('409:This verification was already decided');
          if (body.action === 'approve') {
            await conn.execute(`UPDATE teacher_verifications SET status = 'approved', decided_by = ?, decided_at = NOW(), reason = NULL WHERE user_id = ?`, [admin.id, id]);
            mail.push({ to: v.email, subject: 'Your teacher account is verified', text: `Hi ${v.name},\n\nYour teacher account is verified. You can now create courses and exams on the Free plan, or request a Pro package.` });
          } else if (body.action === 'reject') {
            if (!reason) throw new Error('400:Write a reason so the teacher knows what to fix');
            await conn.execute(`UPDATE teacher_verifications SET status = 'rejected', decided_by = ?, decided_at = NOW(), reason = ? WHERE user_id = ?`, [admin.id, reason, id]);
            mail.push({ to: v.email, subject: 'Your teacher verification needs another look', text: `Hi ${v.name},\n\nYour teacher verification was not approved: ${reason}\nYou can send it again from the Account & plan page.` });
          } else throw new Error('400:Unknown action');
          await audit(conn, actor, `teacher_verification_${body.action}`, { type: 'user', id }, { email: v.email, reason });
          break;
        }

        case 'subscription': {
          const id = Number(body.id);
          const [rows]: any = await conn.execute(
            `SELECT s.*, p.duration_months, p.name AS plan_name FROM subscriptions s JOIN plans p ON p.code = s.plan_code WHERE s.id = ? FOR UPDATE`, [id]);
          const s = rows[0];
          if (!s) throw new Error('404:Request not found');
          if (s.status !== 'requested') throw new Error('409:This request was already decided');
          if (s.owner_type === 'org') {
            const [[o]]: any = await conn.execute(`SELECT status FROM organizations WHERE id = ?`, [s.owner_id]);
            if (o?.status !== 'active' && body.action === 'approve') throw new Error('409:Approve the school first');
          }
          // renew: starts when the current plan ends (no paid time lost). change / seats: starts today, replacing the current plan
          const startMode = body.startMode === 'now' || body.startMode === 'after' ? body.startMode
            : s.request_type === 'change' || s.request_type === 'seats' ? 'now' : 'after';
          if (body.action === 'approve') await activateSubscription(conn, id, admin.id, startMode);
          else if (body.action === 'reject') {
            await conn.execute(`UPDATE subscriptions SET status = 'rejected', decided_by = ?, decided_at = NOW(), note = ? WHERE id = ?`, [admin.id, reason, id]);
          } else throw new Error('400:Unknown action');
          if (s.owner_type === 'user') {
            const [[u]]: any = await conn.execute(`SELECT email, name FROM users WHERE id = ?`, [s.owner_id]);
            if (u) mail.push({ to: u.email, subject: `Your ${s.plan_name} request was ${body.action === 'approve' ? 'approved' : 'declined'}`,
              text: `Hi ${u.name},\n\n${body.action === 'approve' ? `${s.plan_name} is approved.` : `Your ${s.plan_name} request was declined${reason ? `: ${reason}` : '.'}`}` });
          } else {
            const [[o]]: any = await conn.execute(`SELECT name FROM organizations WHERE id = ?`, [s.owner_id]);
            const [heads]: any = await conn.execute(
              `SELECT u.email, u.name FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND m.is_admin = 1 AND m.status = 'active'`, [s.owner_id]);
            for (const h of heads) mail.push({ to: h.email, subject: `${o?.name}: plan request ${body.action === 'approve' ? 'approved' : 'declined'}`,
              text: `Hi ${h.name},\n\n${body.action === 'approve' ? `${s.plan_name} is approved${startMode === 'after' ? ' and starts when the current plan ends' : ' and starts today'}.` : `The request for ${s.plan_name} was declined${reason ? `: ${reason}` : '.'}`}` });
          }
          await audit(conn, actor, `package_${body.action}`, { type: s.owner_type, id: s.owner_id }, { plan: s.plan_code, reason });
          break;
        }

        case 'organization': {
          const id = String(body.id ?? '');
          const [rows]: any = await conn.execute(
            `SELECT o.*, u.email AS founder_email, u.name AS founder_name FROM organizations o LEFT JOIN users u ON u.id = o.created_by
              WHERE o.id = ? FOR UPDATE`, [id]);
          const o = rows[0];
          if (!o) throw new Error('404:School not found');
          const next: Record<string, [string[], string]> = {
            approve: [['pending', 'rejected'], 'active'], reject: [['pending'], 'rejected'],
            suspend: [['active'], 'suspended'], reactivate: [['suspended'], 'active'],
          };
          const step = next[body.action];
          if (!step) throw new Error('400:Unknown action');
          if (!step[0].includes(o.status)) throw new Error(`409:A ${o.status} school cannot be changed that way`);
          if ((body.action === 'reject' || body.action === 'suspend') && !reason) throw new Error('400:Write a reason');
          await conn.execute(`UPDATE organizations SET status = ?, decided_by = ?, decided_at = NOW(), reason = ? WHERE id = ?`,
            [step[1], admin.id, body.action === 'approve' || body.action === 'reactivate' ? null : reason, id]);

          if (body.action === 'approve') {
            // "payment" for the plan the school chose at sign-up (demo)
            const [subs]: any = await conn.execute(
              `SELECT s.id, p.duration_months FROM subscriptions s JOIN plans p ON p.code = s.plan_code
                WHERE s.owner_type = 'org' AND s.owner_id = ? AND s.status = 'requested'`, [id]);
            for (const s of subs) await activateSubscription(conn, Number(s.id), admin.id, 'now');
            mail.push({ to: o.founder_email, subject: `${o.name} is approved`,
              text: `Hi ${o.founder_name},\n\n${o.name} is approved and its plan is active. Log in and open "My school" to add teachers and students.` });
          } else if (body.action === 'reject') {
            await conn.execute(`UPDATE subscriptions SET status = 'rejected', decided_by = ?, decided_at = NOW() WHERE owner_type = 'org' AND owner_id = ? AND status = 'requested'`, [admin.id, id]);
            mail.push({ to: o.founder_email, subject: `${o.name} was not approved`, text: `Hi ${o.founder_name},\n\nYour school request was not approved: ${reason}` });
          }
          await audit(conn, actor, `school_${body.action}`, { type: 'org', id }, { name: o.name, reason });
          break;
        }

        case 'grant': {
          const ownerType = body.ownerType === 'org' ? 'org' : 'user';
          const ownerId = String(body.ownerId ?? '');
          const plan = await getPlan(conn, String(body.planCode ?? ''));
          if (!plan || plan.code === 'teacher_free') throw new Error('400:Choose a paid plan');
          if ((ownerType === 'org') !== (plan.audience === 'school')) throw new Error('400:That plan is not for this kind of account');
          const [exists]: any = await conn.execute(
            ownerType === 'org' ? `SELECT id FROM organizations WHERE id = ?` : `SELECT id FROM users WHERE id = ? AND role = 'teacher'`, [ownerId]);
          if (!exists.length) throw new Error('404:Not found');
          const [ins]: any = await conn.execute(
            `INSERT INTO subscriptions (owner_type, owner_id, plan_code, status, requested_by, note) VALUES (?, ?, ?, 'requested', ?, 'given by an admin')`,
            [ownerType, ownerId, plan.code, admin.id]);
          await activateSubscription(conn, Number(ins.insertId), admin.id, body.startMode === 'now' ? 'now' : 'after');
          await audit(conn, actor, 'package_granted', { type: ownerType, id: ownerId }, { plan: plan.code });
          break;
        }

        case 'inquiry': {
          const id = Number(body.id);
          const next: Record<string, string> = { contacted: 'contacted', declined: 'declined', reopen: 'new' };
          if (!next[body.action]) throw new Error('400:Unknown action');
          const note = typeof body.note === 'string' ? body.note.trim().slice(0, 3000) : null;
          const [r]: any = await conn.execute(
            `UPDATE org_inquiries SET status = ?, admin_note = COALESCE(?, admin_note), handled_by = ? WHERE id = ? AND status <> 'won'`,
            [next[body.action], note || null, admin.id, id]);
          if (r.affectedRows !== 1) throw new Error('404:Enquiry not found, or a school was already created from it');
          await audit(conn, actor, `enquiry_${body.action}`, { type: 'inquiry', id: String(id) });
          break;
        }

        case 'create_school': {
          const name = typeof body.name === 'string' ? body.name.trim() : '';
          const nd = normalizeDomains(body.emailDomain);
          if (!nd.ok) throw new Error(`400:${nd.error}`);
          const domain = nd.value;
          const plan = await getPlan(conn, String(body.planCode ?? ''));
          if (name.length < 2 || name.length > 255) throw new Error('400:Enter the school name');
          if (!plan || plan.audience !== 'school') throw new Error('400:Choose a school plan');

          // the first school admin(s): the main contact plus up to 5 more agreed in the deal (e.g. vice-principal, IT manager)
          const admins: { name: string; email: string; isTeacher: boolean }[] = [];
          const pushAdmin = (n: unknown, e: unknown, t: unknown) => {
            const nm = typeof n === 'string' ? n.trim() : '';
            const em = normalizeEmail(e);
            if (nm.length < 2) throw new Error("400:Enter each school admin's name");
            if (!isValidEmail(em)) throw new Error(`400:"${String(e ?? '')}" is not a valid email`);
            if (admins.some((a) => a.email === em)) throw new Error(`400:${em} is listed twice`);
            admins.push({ name: nm, email: em, isTeacher: !!t });
          };
          pushAdmin(body.adminName, body.adminEmail, body.adminTeaches);
          for (const x of (Array.isArray(body.extraAdmins) ? body.extraAdmins : []).slice(0, 5)) pushAdmin(x?.name, x?.email, x?.teaches);

          const inquiryId = body.inquiryId ? Number(body.inquiryId) : null;
          if (inquiryId) {
            const [[q]]: any = await conn.execute(`SELECT status FROM org_inquiries WHERE id = ? FOR UPDATE`, [inquiryId]);
            if (!q) throw new Error('404:Enquiry not found');
            if (q.status === 'won') throw new Error('409:A school was already created from this enquiry');
          }

          const site = appUrl(req);
          const orgId = crypto.randomUUID();
          await conn.execute(
            `INSERT INTO organizations (id, name, email_domain, join_code, status, created_by, decided_by, decided_at)
             VALUES (?, ?, ?, ?, 'active', NULL, ?, NOW())`, [orgId, name, domain, newJoinCode(), admin.id]);
          const created: string[] = [];
          for (const a of admins) {
            const r = await addStaff(conn, { orgId, orgName: name, name: a.name, email: a.email, isAdmin: true, isTeacher: a.isTeacher, actorId: admin.id, site });
            if (!r.ok) throw new Error(`409:${r.error}`);
            if (!created.length) await conn.execute(`UPDATE organizations SET created_by = ? WHERE id = ?`, [r.userId, orgId]);
            created.push(`${a.email}${r.isNew ? ' (new)' : ' (existing)'}`);
            mail.push(r.mail);
          }
          const [sub]: any = await conn.execute(
            `INSERT INTO subscriptions (owner_type, owner_id, plan_code, status, requested_by, note)
             VALUES ('org', ?, ?, 'requested', ?, ?)`, [orgId, plan.code, admin.id, inquiryId ? `enquiry #${inquiryId}` : 'created by an admin']);
          await activateSubscription(conn, Number(sub.insertId), admin.id, 'now');
          if (inquiryId) {
            await conn.execute(`UPDATE org_inquiries SET status = 'won', org_id = ?, handled_by = ? WHERE id = ?`, [orgId, admin.id, inquiryId]);
          }
          await audit(conn, actor, 'school_created', { type: 'org', id: orgId }, { name, plan: plan.code, admins: created, inquiryId });
          break;
        }

        default:
          throw new Error('400:Unknown request');
      }
      await conn.commit();
    } catch (e: any) {
      await conn.rollback().catch(() => {});
      const m = /^(\d{3}):(.*)$/.exec(String(e?.message ?? ''));
      if (m) return bad(m[2], Number(m[1]));
      console.error('approvals failed', e);
      return bad('Could not save. Nothing was changed.', 500);
    }

    for (const x of mail) notify(x.to, x.subject, x.text);
    return NextResponse.json({ ok: true });
  } finally {
    await conn.end();
  }
}
