-- 026: a teacher can attach a CV (optional) to their verification, next to the teaching certificate. Additive only.
ALTER TABLE teacher_verifications ADD COLUMN cv_name VARCHAR(255) NULL;
ALTER TABLE teacher_verifications ADD COLUMN cv_mime VARCHAR(100) NULL;
ALTER TABLE teacher_verifications ADD COLUMN cv_file MEDIUMBLOB NULL;
