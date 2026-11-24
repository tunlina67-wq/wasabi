-- migrations/006_school_enquiries.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- Schools no longer sign themselves up. They send an enquiry ("Contact us"), the WASABI team checks the school
-- outside the app (calls the number on the school's official website, agrees the contract), then a platform admin
-- creates the school and invites its first school admin by email.

USE wasabi;

-- 1) Enquiries from the "Contact us for your school" form. No account is created.
CREATE TABLE IF NOT EXISTS org_inquiries (
  id             BIGINT       NOT NULL AUTO_INCREMENT,
  school_name    VARCHAR(255) NOT NULL,
  website        VARCHAR(255) NULL,
  country        VARCHAR(100) NULL,
  student_count  INT          NULL,
  contact_name   VARCHAR(255) NOT NULL,
  contact_title  VARCHAR(100) NULL,               -- e.g. principal, IT manager
  contact_email  VARCHAR(255) NOT NULL,
  contact_phone  VARCHAR(40)  NULL,
  plan_interest  VARCHAR(30)  NULL,
  message        TEXT         NULL,
  status         ENUM('new','contacted','won','declined') NOT NULL DEFAULT 'new',
  admin_note     TEXT         NULL,               -- what the team found out (call notes, contract number …)
  org_id         VARCHAR(36)  NULL,               -- the school created from this enquiry
  handled_by     VARCHAR(36)  NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_inq_status (status, created_at),
  KEY idx_inq_email (contact_email, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 2) One-time links: "set your password" invitations for school admins created by the WASABI team.
--    Only a hash of the link's secret is stored. A link works once and expires.
CREATE TABLE IF NOT EXISTS invite_tokens (
  token_hash  CHAR(64)    NOT NULL,
  user_id     VARCHAR(36) NOT NULL,
  org_id      VARCHAR(36) NULL,
  created_by  VARCHAR(36) NULL,
  created_at  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at  DATETIME    NOT NULL,
  used_at     DATETIME    NULL,
  PRIMARY KEY (token_hash),
  KEY idx_invite_user (user_id),
  CONSTRAINT fk_invite_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 3) Check:
--    SHOW CREATE TABLE org_inquiries;
--    SHOW CREATE TABLE invite_tokens;
