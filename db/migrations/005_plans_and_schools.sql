-- migrations/005_plans_and_schools.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- Plans (free / pro / school), teacher verification, schools (organizations) with members and an uploaded roster.
-- Payments are NOT real yet: a platform admin approving a request = "paid" (demo).

USE wasabi;

-- 1) What each plan allows. NULL limit = no limit.
CREATE TABLE IF NOT EXISTS plans (
  code            VARCHAR(30)  NOT NULL,
  name            VARCHAR(80)  NOT NULL,
  audience        ENUM('teacher','school') NOT NULL,
  duration_months INT          NULL,               -- NULL = never ends (the free plan)
  max_courses     INT          NULL,               -- personal courses (teacher plans)
  max_exams       INT          NULL,               -- personal exams, practice exams not counted
  max_students    INT          NULL,               -- school plans: student seats in the school
  modes           JSON         NOT NULL,           -- exam modes that may be used
  advanced_rules  TINYINT(1)   NOT NULL DEFAULT 0, -- camera, microphone, snapshots, identity photos
  price_label     VARCHAR(60)  NOT NULL DEFAULT '',
  sort_order      INT          NOT NULL DEFAULT 0,
  PRIMARY KEY (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

INSERT INTO plans (code, name, audience, duration_months, max_courses, max_exams, max_students, modes, advanced_rules, price_label, sort_order) VALUES
  ('teacher_free',    'Free',                     'teacher', NULL, 1,    3,    NULL, '["light"]',                              0, 'Free',             1),
  ('teacher_pro_1m',  'Pro · 1 month',            'teacher', 1,    NULL, NULL, NULL, '["light","open_book","notes","full"]',   1, 'Paid (demo)',      2),
  ('teacher_pro_12m', 'Pro · 1 year',             'teacher', 12,   NULL, NULL, NULL, '["light","open_book","notes","full"]',   1, 'Paid (demo)',      3),
  ('school_1y',       'School · 1 academic year', 'school',  12,   NULL, NULL, 500,  '["light","open_book","notes","full"]',   1, 'Paid (demo)',     10),
  ('school_2y',       'School · 2 years',         'school',  24,   NULL, NULL, 1500, '["light","open_book","notes","full"]',   1, 'Paid (demo)',     11),
  ('school_3y',       'School · 3 years',         'school',  36,   NULL, NULL, 3000, '["light","open_book","notes","full"]',   1, 'Paid (demo)',     12);

-- 2) Teacher verification. The full card number and CVV are NEVER stored: only holder, brand, last 4 digits, expiry.
CREATE TABLE IF NOT EXISTS teacher_verifications (
  user_id      VARCHAR(36)  NOT NULL,
  status       ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  card_holder  VARCHAR(100) NOT NULL,
  card_brand   VARCHAR(20)  NOT NULL,
  card_last4   CHAR(4)      NOT NULL,
  card_exp     CHAR(5)      NOT NULL,              -- MM/YY
  cert_name    VARCHAR(255) NULL,                  -- optional teaching certificate
  cert_mime    VARCHAR(60)  NULL,
  cert_file    MEDIUMBLOB   NULL,
  note         VARCHAR(500) NULL,
  submitted_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at   DATETIME     NULL,
  decided_by   VARCHAR(36)  NULL,
  reason       VARCHAR(255) NULL,
  PRIMARY KEY (user_id),
  KEY idx_tv_status (status, submitted_at),
  CONSTRAINT fk_tv_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 3) Schools.
CREATE TABLE IF NOT EXISTS organizations (
  id           VARCHAR(36)  NOT NULL,
  name         VARCHAR(255) NOT NULL,
  email_domain VARCHAR(255) NULL,                  -- e.g. school.edu: students with that email are approved automatically
  join_code    VARCHAR(12)  NOT NULL,
  status       ENUM('pending','active','rejected','suspended') NOT NULL DEFAULT 'pending',
  created_by   VARCHAR(36)  NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_by   VARCHAR(36)  NULL,
  decided_at   DATETIME     NULL,
  reason       VARCHAR(255) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_org_code (join_code),
  KEY idx_org_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- One row per person per school. A person can be admin AND teacher (staff accounts), or a student.
CREATE TABLE IF NOT EXISTS org_members (
  org_id      VARCHAR(36) NOT NULL,
  user_id     VARCHAR(36) NOT NULL,
  is_admin    TINYINT(1)  NOT NULL DEFAULT 0,
  is_teacher  TINYINT(1)  NOT NULL DEFAULT 0,
  is_student  TINYINT(1)  NOT NULL DEFAULT 0,
  status      ENUM('pending','active','rejected','removed') NOT NULL DEFAULT 'pending',
  student_no  VARCHAR(30) NULL,
  joined_via  ENUM('founder','roster','domain','request','added') NOT NULL DEFAULT 'request',
  created_at  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_by  VARCHAR(36) NULL,
  decided_at  DATETIME    NULL,
  PRIMARY KEY (org_id, user_id),
  KEY idx_om_user (user_id, status),
  KEY idx_om_org_status (org_id, status),
  CONSTRAINT fk_om_org  FOREIGN KEY (org_id)  REFERENCES organizations (id) ON DELETE CASCADE,
  CONSTRAINT fk_om_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- The uploaded list. A row whose email signs up later (and verifies it) joins the school automatically.
CREATE TABLE IF NOT EXISTS org_roster (
  id          BIGINT       NOT NULL AUTO_INCREMENT,
  org_id      VARCHAR(36)  NOT NULL,
  email       VARCHAR(255) NOT NULL,
  name        VARCHAR(255) NOT NULL,
  student_no  VARCHAR(30)  NULL,
  member_role ENUM('student','teacher') NOT NULL DEFAULT 'student',
  uploaded_by VARCHAR(36)  NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  claimed_by  VARCHAR(36)  NULL,
  claimed_at  DATETIME     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_roster_email (org_id, email),
  KEY idx_roster_email (email),
  CONSTRAINT fk_roster_org FOREIGN KEY (org_id) REFERENCES organizations (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 4) Plan requests and active plans, for a teacher (owner_type 'user') or a school (owner_type 'org').
CREATE TABLE IF NOT EXISTS subscriptions (
  id           BIGINT      NOT NULL AUTO_INCREMENT,
  owner_type   ENUM('user','org') NOT NULL,
  owner_id     VARCHAR(36) NOT NULL,
  plan_code    VARCHAR(30) NOT NULL,
  status       ENUM('requested','active','rejected','cancelled') NOT NULL DEFAULT 'requested',
  requested_by VARCHAR(36) NULL,
  requested_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_by   VARCHAR(36) NULL,
  decided_at   DATETIME    NULL,
  starts_at    DATETIME    NULL,
  ends_at      DATETIME    NULL,
  note         VARCHAR(255) NULL,
  PRIMARY KEY (id),
  KEY idx_sub_owner (owner_type, owner_id, status),
  KEY idx_sub_status (status, requested_at),
  CONSTRAINT fk_sub_plan FOREIGN KEY (plan_code) REFERENCES plans (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 5) Courses can belong to a school (NULL = the teacher's own course).
ALTER TABLE courses ADD COLUMN org_id VARCHAR(36) NULL;
ALTER TABLE courses ADD KEY idx_course_org (org_id);

-- 6) Existing teacher and admin accounts (the dummy accounts) count as verified, so nothing they do today breaks.
INSERT INTO teacher_verifications (user_id, status, card_holder, card_brand, card_last4, card_exp, note, decided_at)
SELECT id, 'approved', name, 'none', '0000', '--/--', 'Existing account, verified automatically by migration 005', NOW()
  FROM users WHERE role IN ('teacher', 'admin');

-- 7) Check:
--    SELECT code, name, audience FROM plans ORDER BY sort_order;
--    SELECT status, COUNT(*) FROM teacher_verifications GROUP BY status;
