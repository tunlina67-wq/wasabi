-- migrations/033_teacher_cv_only.sql — Run ONCE, BEFORE deploying the code that has no plans or schools.
-- Teacher verification is now: the teacher sends a CV (and optionally a certificate), a platform admin approves.
-- No card check any more, so the card columns go. Teachers who already teach (own courses) are approved now,
-- so nobody is locked out of their own courses by the new rule.
ALTER TABLE teacher_verifications DROP INDEX idx_tv_card_fp;
ALTER TABLE teacher_verifications DROP COLUMN card_holder;
ALTER TABLE teacher_verifications DROP COLUMN card_brand;
ALTER TABLE teacher_verifications DROP COLUMN card_last4;
ALTER TABLE teacher_verifications DROP COLUMN card_exp;
ALTER TABLE teacher_verifications DROP COLUMN card_fp;
ALTER TABLE teacher_verifications DROP COLUMN card_check;
INSERT INTO teacher_verifications (user_id, status, note, submitted_at, decided_at)
  SELECT u.id, 'approved', 'Approved automatically: already teaching on WASABI when approvals started', NOW(), NOW()
    FROM users u
   WHERE u.role = 'teacher'
     AND EXISTS (SELECT 1 FROM courses c WHERE c.teacher_id = u.id)
     AND NOT EXISTS (SELECT 1 FROM teacher_verifications v WHERE v.user_id = u.id);
