-- migrations/017_question_sections.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- One exam paper for several sections, with some questions changed per section.
--   no rows for a question = every section of the exam gets it (the default)
--   rows                   = only students of these sections get it
-- Works together with question sets: a student gets the questions of their set AND their section.

USE wasabi;

CREATE TABLE IF NOT EXISTS question_sections (
  question_id VARCHAR(36) NOT NULL,
  section_id  VARCHAR(36) NOT NULL,
  PRIMARY KEY (question_id, section_id),
  KEY idx_qs_section (section_id),
  CONSTRAINT fk_qs_question FOREIGN KEY (question_id) REFERENCES questions (id)       ON DELETE CASCADE,
  CONSTRAINT fk_qs_section  FOREIGN KEY (section_id)  REFERENCES course_sections (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Check:
--   SHOW CREATE TABLE question_sections;
