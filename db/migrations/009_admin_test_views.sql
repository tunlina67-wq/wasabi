-- migrations/009_admin_test_views.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- "View as" for platform admins: each admin gets private TEST accounts (a teacher who is also school admin, and a student)
-- inside an internal school, "WASABI Company", so every part of the system can be tried as every kind of user.
-- The rows are created automatically the first time an admin uses "View as".

USE wasabi;

-- 1) A test account belongs to the platform admin who uses it. It can never log in with a password:
--    it is only reachable through "View as" from that admin's session.
ALTER TABLE users ADD COLUMN sandbox_owner_id VARCHAR(36) NULL;
ALTER TABLE users ADD KEY idx_users_sandbox (sandbox_owner_id);

-- 2) The internal school (WASABI Company) is marked so it can be told apart from customer schools.
ALTER TABLE organizations ADD COLUMN is_internal TINYINT(1) NOT NULL DEFAULT 0;

-- 3) Check:
--    SHOW COLUMNS FROM users LIKE 'sandbox_owner_id';
--    SHOW COLUMNS FROM organizations LIKE 'is_internal';
