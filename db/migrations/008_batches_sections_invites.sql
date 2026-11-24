-- migrations/008_batches_sections_invites.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- Courses get batches (a run of the course from a start date to an end date, e.g. "2026 Term 1"; start the next batch later)
-- and sections inside each batch (e.g. "A", "B"). Students join a batch + section; an exam can be for a whole batch or one section.
-- Invite links (with optional automatic approval), a per-course student list, a teacher bio and a course description.

USE wasabi;

-- 1) Batches and sections
CREATE TABLE IF NOT EXISTS course_batches (
  id         VARCHAR(36)  NOT NULL,
  course_id  VARCHAR(36)  NOT NULL,
  name       VARCHAR(100) NOT NULL,
  starts_on  DATE         NULL,
  ends_on    DATE         NULL,
  status     ENUM('planned','active','ended') NOT NULL DEFAULT 'planned',   -- at most one 'active' per course (checked by the app)
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_batch_course (course_id, status),
  CONSTRAINT fk_batch_course FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS course_sections (
  id         VARCHAR(36) NOT NULL,
  batch_id   VARCHAR(36) NOT NULL,
  name       VARCHAR(50) NOT NULL,
  created_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_section_name (batch_id, name),
  CONSTRAINT fk_section_batch FOREIGN KEY (batch_id) REFERENCES course_batches (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 2) Where each student, join request and exam belongs (NULL = not limited)
ALTER TABLE course_students ADD COLUMN batch_id VARCHAR(36) NULL;
ALTER TABLE course_students ADD COLUMN section_id VARCHAR(36) NULL;
ALTER TABLE course_join_requests ADD COLUMN batch_id VARCHAR(36) NULL;
ALTER TABLE course_join_requests ADD COLUMN section_id VARCHAR(36) NULL;
ALTER TABLE exams ADD COLUMN batch_id VARCHAR(36) NULL;
ALTER TABLE exams ADD COLUMN section_id VARCHAR(36) NULL;

-- 3) Invite links. auto_approve: none = the teacher approves every request,
--    list = approved at once when the student's email is on the course's student list,
--    members = (school courses) approved at once for every active student of the school.
CREATE TABLE IF NOT EXISTS course_invites (
  id           BIGINT      NOT NULL AUTO_INCREMENT,
  course_id    VARCHAR(36) NOT NULL,
  batch_id     VARCHAR(36) NULL,
  section_id   VARCHAR(36) NULL,
  code         VARCHAR(16) NOT NULL,
  auto_approve ENUM('none','list','members') NOT NULL DEFAULT 'list',
  active       TINYINT(1)  NOT NULL DEFAULT 1,
  expires_at   DATETIME    NULL,
  uses         INT         NOT NULL DEFAULT 0,
  created_by   VARCHAR(36) NULL,
  created_at   DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_invite_code (code),
  KEY idx_invite_course (course_id),
  CONSTRAINT fk_invite_course FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 4) A course's own student list (uploaded by its teacher): listed emails joining by link are approved at once.
CREATE TABLE IF NOT EXISTS course_roster (
  id          BIGINT       NOT NULL AUTO_INCREMENT,
  course_id   VARCHAR(36)  NOT NULL,
  batch_id    VARCHAR(36)  NULL,
  section_id  VARCHAR(36)  NULL,
  email       VARCHAR(255) NOT NULL,
  name        VARCHAR(255) NOT NULL,
  student_no  VARCHAR(30)  NULL,
  uploaded_by VARCHAR(36)  NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  claimed_by  VARCHAR(36)  NULL,
  claimed_at  DATETIME     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_course_roster (course_id, email),
  CONSTRAINT fk_croster_course FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 5) Public profile and course text
ALTER TABLE users ADD COLUMN bio VARCHAR(1000) NULL;
ALTER TABLE courses ADD COLUMN description VARCHAR(1000) NULL;

-- 6) Every existing course gets one active batch (named after its term), and its students are put in it.
INSERT INTO course_batches (id, course_id, name, status)
SELECT UUID(), id, IF(semester = '' OR semester IS NULL, 'Current', semester), 'active' FROM courses;
UPDATE course_students cs JOIN course_batches b ON b.course_id = cs.course_id SET cs.batch_id = b.id WHERE cs.batch_id IS NULL;
UPDATE exams e JOIN course_batches b ON b.course_id = e.course_id SET e.batch_id = b.id WHERE e.batch_id IS NULL AND e.is_practice = 0;

-- 7) Check:
--    SELECT COUNT(*) FROM course_batches;    -- = number of courses
--    SELECT COUNT(*) FROM course_students WHERE batch_id IS NULL;   -- 0
