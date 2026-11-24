-- 001_rejoin_count.sql
-- How many times the student asked to rejoin (left fullscreen and paused) in this attempt.
-- Run once in the TiDB SQL Editor. Safe to run only once: a second run fails with "duplicate column".
USE wasabi;
ALTER TABLE exam_attempts ADD COLUMN rejoin_count INT NOT NULL DEFAULT 0 AFTER code_fails;
