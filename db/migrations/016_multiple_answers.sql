-- migrations/016_multiple_answers.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- A fourth question type: multiple choice with SEVERAL correct answers ("select all correct answers").
-- The student's ticked options are kept in attempt_answers.option_ids (a JSON list).
-- Marking: full points only when the ticked options are exactly the correct ones.

USE wasabi;

ALTER TABLE questions MODIFY COLUMN type ENUM('mcq','mcq_multi','fill_blank','paragraph') NOT NULL;
ALTER TABLE attempt_answers ADD COLUMN option_ids JSON NULL;

-- Check:
--   SHOW COLUMNS FROM questions LIKE 'type';
--   SHOW COLUMNS FROM attempt_answers LIKE 'option_ids';
