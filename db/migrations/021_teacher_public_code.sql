-- migrations/021_teacher_public_code.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- A short, unique teacher ID (for example T-7K3Q9M) that a teacher can tell students. A student types it to find the teacher
-- and ask to join their courses. Made by the app the first time it is needed (utils/teacherCode.ts).

USE wasabi;

ALTER TABLE users ADD COLUMN public_code VARCHAR(12) NULL;
ALTER TABLE users ADD UNIQUE INDEX uq_users_public_code (public_code);

-- Check:
--   SHOW COLUMNS FROM users LIKE 'public_code';
