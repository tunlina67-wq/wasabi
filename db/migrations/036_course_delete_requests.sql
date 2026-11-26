-- migrations/036_course_delete_requests.sql — Run ONCE, before deploying the code that uses it.
-- A teacher cannot delete a big course (students took its exams, or it has many students) alone: they ask, and a
-- platform admin approves (deletes it) or rejects it. The waiting request is kept on the course's own row (no new table):
--   delete_requested_at   when the teacher asked (NULL = no request)
--   delete_reason         why, in the teacher's words
ALTER TABLE courses ADD COLUMN delete_requested_at DATETIME NULL;
ALTER TABLE courses ADD COLUMN delete_reason VARCHAR(255) NULL;
