-- migrations/032_no_warning_limit.sql — Run ONCE (npm run migrate -- db/migrations/032_no_warning_limit.sql).
-- The warning limit is gone: a warning stays a warning. Past exams are brought in line, so every count agrees
-- (results lists, "serious not decided", grade release):
--   • "Tried to select text" and "Window lost focus" were serious only because of the limit → warnings
--   • the "Reached the warning limit" rows are removed (not a violation of their own)
-- Nothing else changes; every other event keeps its level.
UPDATE exam_events SET level = 'warning' WHERE level = 'serious' AND type IN ('select_blocked', 'focus_lost');
DELETE FROM exam_events WHERE type = 'warnings_limit';
