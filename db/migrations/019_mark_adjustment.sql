-- migrations/019_mark_adjustment.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- The teacher's plus / minus points on a student's exam (for example −5 for a confirmed violation, +1 bonus),
-- with the reason. Final mark = the questions' marks + mark_adjust (never below 0).

USE wasabi;

ALTER TABLE exam_attempts ADD COLUMN mark_adjust DECIMAL(6,2) NULL;
ALTER TABLE exam_attempts ADD COLUMN adjust_reason VARCHAR(500) NULL;

-- Check:
--   SHOW COLUMNS FROM exam_attempts LIKE '%adjust%';
