-- migrations/022_term_record.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- When a term (batch) has ended, the teacher downloads its record: the student list with everyone's grades.
-- 1 day after that download, the term's student list (course_roster rows) is deleted, so it can never let anyone
-- into a later term. (A list only ever auto-approves into its own term and section anyway.)

USE wasabi;

ALTER TABLE course_batches ADD COLUMN record_downloaded_at DATETIME NULL;

-- Check:
--   SHOW COLUMNS FROM course_batches LIKE 'record_downloaded_at';
