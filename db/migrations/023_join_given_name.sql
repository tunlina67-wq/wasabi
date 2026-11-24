-- migrations/023_join_given_name.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- When asking to join a course, a student gives their name (and their student ID if they have one).
-- The name is what the teacher sees on the request and what is compared with the teacher's student list
-- (together with the account's verified email).

USE wasabi;

ALTER TABLE course_join_requests ADD COLUMN given_name VARCHAR(255) NULL;

-- Check:
--   SHOW COLUMNS FROM course_join_requests LIKE 'given_name';
