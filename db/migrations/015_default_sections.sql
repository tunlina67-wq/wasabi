-- migrations/015_default_sections.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- Every term (course batch) has at least one section from now on. Terms made before sections existed get "A",
-- and their students who have no section are put into it.

USE wasabi;

INSERT INTO course_sections (id, batch_id, name)
SELECT UUID(), b.id, 'A' FROM course_batches b
 WHERE NOT EXISTS (SELECT 1 FROM course_sections s WHERE s.batch_id = b.id);

-- students without a section, in a term that has exactly one section, go into that section
UPDATE course_students cs JOIN course_sections s ON s.batch_id = cs.batch_id
   SET cs.section_id = s.id
 WHERE cs.section_id IS NULL
   AND (SELECT COUNT(*) FROM course_sections s2 WHERE s2.batch_id = cs.batch_id) = 1;

-- Check:
--   SELECT COUNT(*) FROM course_batches b WHERE NOT EXISTS (SELECT 1 FROM course_sections s WHERE s.batch_id = b.id);  -- 0
