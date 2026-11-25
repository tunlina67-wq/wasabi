-- 031: a profile for every account. users.student_no = the student's own student ID (required for students:
-- asked at sign-up, and students without one are sent to their profile page first). Course and school joins still
-- keep their own copy (course_join_requests.student_no, org_members.student_no), filled from here by default.
ALTER TABLE users ADD COLUMN student_no VARCHAR(30) NULL;
