-- 030: one course, a different teacher per section. course_sections.teacher_id = the teacher of that section
-- (NULL = the course's own teacher). A section teacher can open and teach the course (school courses).
ALTER TABLE course_sections ADD COLUMN teacher_id VARCHAR(36) NULL;
CREATE INDEX idx_section_teacher ON course_sections (teacher_id);
