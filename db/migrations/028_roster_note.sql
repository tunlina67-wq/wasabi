-- 028: a course's student list keeps every row (joined ones are marked by claimed_by / claimed_at instead of deleted),
-- and a short note says what happened to a row: asked for another section, details did not match, removed, rejected.
ALTER TABLE course_roster ADD COLUMN note VARCHAR(255) NULL;
