-- migrations/007_school_staff_and_renewals.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- School staff roles in the uploaded list, plan requests from schools (renew / change / more seats),
-- and a record of which "your plan ends soon" reminders were already sent.

USE wasabi;

-- 1) The uploaded list can now name school admins too.
--    admin = school admin only (e.g. office / IT), admin_teacher = school admin who also teaches.
ALTER TABLE org_roster MODIFY COLUMN member_role ENUM('student','teacher','admin','admin_teacher') NOT NULL DEFAULT 'student';

-- 2) What a plan request is for. 'new' = the first plan (or a teacher's Pro package).
ALTER TABLE subscriptions ADD COLUMN request_type ENUM('new','renew','change','seats') NOT NULL DEFAULT 'new';
ALTER TABLE subscriptions ADD COLUMN message VARCHAR(500) NULL;

-- 3) Reminders sent (60, 30 and 7 days before the end, and 0 = "has ended"), so each is sent only once.
CREATE TABLE IF NOT EXISTS plan_reminders (
  subscription_id BIGINT   NOT NULL,
  days_before     INT      NOT NULL,
  sent_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (subscription_id, days_before)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 4) Check:
--    SHOW COLUMNS FROM subscriptions LIKE 'request_type';
--    SHOW CREATE TABLE plan_reminders;
