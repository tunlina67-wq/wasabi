-- migrations/002_admin_roles.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi).
-- Step 1 of the admin role: account status + an audit log. Nothing here changes how students or teachers use the site today.

-- 1) Account status. Every existing user becomes 'active' (the default), so nobody is locked out.
--    New teacher sign-ups will start as 'pending' until an admin approves them (login and sign-up are changed in step 2).
ALTER TABLE users ADD COLUMN status ENUM('pending','active','rejected','disabled') NOT NULL DEFAULT 'active';
ALTER TABLE users ADD COLUMN status_reason VARCHAR(255) NULL;
ALTER TABLE users ADD COLUMN status_changed_at DATETIME NULL;
ALTER TABLE users ADD COLUMN status_changed_by VARCHAR(36) NULL;
ALTER TABLE users ADD KEY idx_users_status_role (status, role);

-- 2) Audit log. Append-only: the site only ever INSERTs and SELECTs here.
--    No foreign key on actor_id / target_id on purpose: deleting or disabling a user must never delete the history.
--    details never holds passwords, hashes or tokens (utils/audit.ts removes them before saving).
CREATE TABLE IF NOT EXISTS audit_logs (
  id          BIGINT       NOT NULL AUTO_INCREMENT,
  actor_id    VARCHAR(36)  DEFAULT NULL,          -- NULL only for the system (the first-admin bootstrap below)
  actor_role  VARCHAR(20)  NOT NULL,
  action      VARCHAR(40)  NOT NULL,              -- e.g. role_changed, teacher_approved, user_deleted
  target_type VARCHAR(30)  NOT NULL,              -- e.g. user
  target_id   VARCHAR(64)  DEFAULT NULL,
  details     JSON         DEFAULT NULL,          -- before / after, reason
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_audit_time   (created_at),
  KEY idx_audit_actor  (actor_id, created_at),
  KEY idx_audit_target (target_type, target_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 3) Check (both should look right):
--    SELECT status, COUNT(*) FROM users GROUP BY status;        -- everything 'active'
--    SHOW CREATE TABLE audit_logs;

-- 4) FIRST ADMIN. Run by hand, once, with YOUR email (remove the two leading dashes on each line).
--    Admins are never created through sign-up. After this, log out and log in again.
-- UPDATE users SET role = 'admin' WHERE email = 'you@example.com' AND status = 'active';
-- INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details)
--   SELECT NULL, 'system', 'admin_bootstrap', 'user', id, JSON_OBJECT('email', email) FROM users WHERE email = 'you@example.com';
