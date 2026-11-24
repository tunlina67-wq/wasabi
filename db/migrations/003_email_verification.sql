-- migrations/003_email_verification.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- Email verification for every account created from now on.

USE wasabi;

-- 1) When the email address was confirmed. NULL = not verified yet (cannot log in until a code is entered).
ALTER TABLE users ADD COLUMN email_verified_at DATETIME NULL;

-- 2) Every account that exists today (the dummy / test accounts) is treated as already verified,
--    so nobody who can log in now gets locked out. Only accounts created after this point need a code.
UPDATE users SET email_verified_at = NOW() WHERE email_verified_at IS NULL;

-- 3) One active code per user. Only a keyed hash of the code is stored, never the code itself.
--    A new code replaces the old one. Deleting a user deletes their code.
CREATE TABLE IF NOT EXISTS email_verifications (
  user_id    VARCHAR(36) NOT NULL,
  code_hash  CHAR(64)    NOT NULL,
  expires_at DATETIME    NOT NULL,
  attempts   INT         NOT NULL DEFAULT 0,
  sent_at    DATETIME    NOT NULL,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_ev_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 4) Check:
--    SELECT email_verified_at IS NOT NULL AS verified, COUNT(*) FROM users GROUP BY verified;   -- all existing rows verified
--    SHOW CREATE TABLE email_verifications;
