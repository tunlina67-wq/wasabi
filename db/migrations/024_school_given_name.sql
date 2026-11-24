-- migrations/024_school_given_name.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- When a student asks to join a school they give their name (as the school knows it), their email (the account's) and
-- their student ID. The name is shown to the school admins next to the request.

USE wasabi;

ALTER TABLE org_members ADD COLUMN given_name VARCHAR(255) NULL;

-- Check:
--   SHOW COLUMNS FROM org_members LIKE 'given_name';
