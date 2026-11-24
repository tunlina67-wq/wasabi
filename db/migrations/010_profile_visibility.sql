-- migrations/010_profile_visibility.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- Who may open a teacher's profile page (/t/<id>):
--   public = anyone with the profile link
--   link   = only people who arrive from one of the teacher's course invite links (the default: private unless chosen)
-- Platform admins and the teacher themselves can always open it.

USE wasabi;

ALTER TABLE users ADD COLUMN profile_visibility ENUM('public','link') NOT NULL DEFAULT 'link';

-- Check:
--   SHOW COLUMNS FROM users LIKE 'profile_visibility';
