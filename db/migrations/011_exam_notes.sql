-- migrations/011_exam_notes.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- Digital note sheets for exams that allow a note sheet:
--   student_id NULL = the teacher's one note sheet for every student of the exam
--   student_id set  = a student's own note sheet (uploaded until one day before the exam starts)
-- Shown inside the exam page during the exam, so nobody has to bring paper.

USE wasabi;

CREATE TABLE IF NOT EXISTS exam_notes (
  id          BIGINT       NOT NULL AUTO_INCREMENT,
  exam_id     VARCHAR(36)  NOT NULL,
  student_id  VARCHAR(36)  NULL,
  file_name   VARCHAR(255) NOT NULL,
  mime        VARCHAR(40)  NOT NULL,
  data        MEDIUMBLOB   NOT NULL,
  uploaded_by VARCHAR(36)  NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_note_exam (exam_id, student_id),
  CONSTRAINT fk_note_exam    FOREIGN KEY (exam_id)    REFERENCES exams (id) ON DELETE CASCADE,
  CONSTRAINT fk_note_student FOREIGN KEY (student_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Check:
--   SHOW CREATE TABLE exam_notes;
