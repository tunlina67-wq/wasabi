// utils/audit.ts   — NEW file
// Writes one row to audit_logs. Call it with the SAME connection, inside the SAME transaction as the change it describes,
// so either both are saved or neither is (an admin action without a log entry cannot happen).
// It does not catch errors on purpose: if the log cannot be written, the change must not happen either.

export type AuditActor = { id: string | null; role: string };
export type AuditTarget = { type: string; id?: string | null };

// what the admin pages record (kept in one list so the names stay the same everywhere)
export const AUDIT = {
  USER_CREATED: 'user_created',
  ROLE_CHANGED: 'role_changed',
  TEACHER_APPROVED: 'teacher_approved',
  TEACHER_REJECTED: 'teacher_rejected',
  ADMIN_APPROVED: 'admin_approved',
  ADMIN_REJECTED: 'admin_rejected',
  USER_DISABLED: 'user_disabled',
  USER_ENABLED: 'user_enabled',
  USER_DELETED: 'user_deleted',
  ADMIN_DENIED: 'admin_action_denied',   // a refused attempt: demote yourself, remove the last admin …
} as const;

const SECRET_KEY = /pass|hash|token|secret|cookie|authoriz/i;   // never saved, whatever the caller passes
const MAX_JSON = 4000;

function clean(value: unknown, depth = 0): unknown {
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.slice(0, 300);
  if (depth >= 2) return undefined;
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => clean(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 20)) {
      if (SECRET_KEY.test(k)) continue;
      const c = clean(v, depth + 1);
      if (c !== undefined) out[k.slice(0, 40)] = c;
    }
    return out;
  }
  return undefined;
}

export async function audit(conn: any, actor: AuditActor, action: string, target: AuditTarget, details?: Record<string, unknown>) {
  let json: string | null = null;
  if (details) {
    json = JSON.stringify(clean(details));
    if (json.length > MAX_JSON) json = JSON.stringify({ truncated: true });
  }
  await conn.execute(
    `INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)`,
    [actor.id, actor.role.slice(0, 20), action.slice(0, 40), target.type.slice(0, 30), target.id ? String(target.id).slice(0, 64) : null, json],
  );
}
