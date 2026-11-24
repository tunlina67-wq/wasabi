-- migrations/013_master_key.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- The "master key": ONE platform admin account (the owner's) may create any number of TEST accounts of any role, put them
-- into any organization, and sign in as them (a tab switches, with a banner and "Back to admin"). Test accounts have
-- non-deliverable emails and no password, so no real mailbox is needed for testing.
-- No page or API can set this flag: it is switched on here, by hand, for the owner's account only.

USE wasabi;

ALTER TABLE users ADD COLUMN master_key TINYINT(1) NOT NULL DEFAULT 0;

-- Give the master key to the owner's admin account (replace the email; run once):
-- UPDATE users SET master_key = 1 WHERE email = 'owner@example.com' AND role = 'admin' AND status = 'active';

-- Check:
--   SELECT email FROM users WHERE master_key = 1;
