-- migrations/004_two_step_login.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), AFTER 003 and BEFORE deploying the code.
-- Two-step login (password + emailed code) and lock-out after repeated wrong passwords.

USE wasabi;

-- 1) Accounts with two_step_exempt = 1 log in with the password only (the existing dummy / test accounts).
--    Every account created from now on starts at 0 = needs the emailed code on every login.
ALTER TABLE users ADD COLUMN two_step_exempt TINYINT(1) NOT NULL DEFAULT 0;

-- 2) Wrong-password counter: 5 wrong passwords in a row lock the account for 15 minutes.
ALTER TABLE users ADD COLUMN failed_logins INT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN locked_until DATETIME NULL;

-- 3) Exempt every account that exists right now.
--    If real people already signed up after you ran 003, add  AND created_at < '<the time you ran 003>'  so they keep two-step login.
UPDATE users SET two_step_exempt = 1;

-- 4) To require two-step login for one of the old accounts later (e.g. your admin account, once its email is real):
-- UPDATE users SET two_step_exempt = 0 WHERE email = 'you@example.com';

-- 5) Check:
--    SELECT two_step_exempt, COUNT(*) FROM users GROUP BY two_step_exempt;
