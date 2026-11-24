-- migrations/014_exam_sections.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- An exam can be for SEVERAL sections of its term (before: all sections, or exactly one).
--   no rows for an exam = every section of the term sits it
--   rows               = only these sections sit it
-- exams.section_id is kept for old data but no longer used.

USE wasabi;

CREATE TABLE IF NOT EXISTS exam_sections (
  exam_id    VARCHAR(36) NOT NULL,
  section_id VARCHAR(36) NOT NULL,
  PRIMARY KEY (exam_id, section_id),
  KEY idx_es_section (section_id),
  CONSTRAINT fk_es_exam    FOREIGN KEY (exam_id)    REFERENCES exams (id)           ON DELETE CASCADE,
  CONSTRAINT fk_es_section FOREIGN KEY (section_id) REFERENCES course_sections (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- exams that were for one section keep exactly that
INSERT IGNORE INTO exam_sections (exam_id, section_id) SELECT id, section_id FROM exams WHERE section_id IS NOT NULL;

-- Check:
--   SELECT COUNT(*) FROM exam_sections;
