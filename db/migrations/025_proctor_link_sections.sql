-- migrations/025_proctor_link_sections.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- A proctor link can cover several sections (for example A and B in one room). No rows = every section of the exam.
-- (proctor_links.section_id from 018 still works for older one-section links.)

USE wasabi;

CREATE TABLE IF NOT EXISTS proctor_link_sections (
  link_id    BIGINT      NOT NULL,
  section_id VARCHAR(36) NOT NULL,
  PRIMARY KEY (link_id, section_id),
  CONSTRAINT fk_pls_link    FOREIGN KEY (link_id)    REFERENCES proctor_links (id)    ON DELETE CASCADE,
  CONSTRAINT fk_pls_section FOREIGN KEY (section_id) REFERENCES course_sections (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- older one-section links become rows here too
INSERT IGNORE INTO proctor_link_sections (link_id, section_id) SELECT id, section_id FROM proctor_links WHERE section_id IS NOT NULL;

-- Check:
--   SELECT COUNT(*) FROM proctor_link_sections;
