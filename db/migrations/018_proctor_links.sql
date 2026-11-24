-- migrations/018_proctor_links.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- Proctor links: the teacher shares a link with a helper in the exam room (no account needed, phone or computer).
-- The helper sees the exam code and the students asking to enter late or to rejoin, and can give codes / let them back in.
-- A link works while the exam is published, until 2 hours after its end, unless the teacher switches it off (revoked_at).
-- section_id: the link shows that section's students only (NULL = every section of the exam).

USE wasabi;

CREATE TABLE IF NOT EXISTS proctor_links (
  id           BIGINT       NOT NULL AUTO_INCREMENT,
  exam_id      VARCHAR(36)  NOT NULL,
  token        VARCHAR(64)  NOT NULL,
  label        VARCHAR(100) NOT NULL,
  section_id   VARCHAR(36)  NULL,
  created_by   VARCHAR(36)  NOT NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at   DATETIME     NULL,
  last_used_at DATETIME     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_proctor_token (token),
  KEY idx_proctor_exam (exam_id),
  CONSTRAINT fk_proctor_exam FOREIGN KEY (exam_id) REFERENCES exams (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Check:
--   SHOW CREATE TABLE proctor_links;
