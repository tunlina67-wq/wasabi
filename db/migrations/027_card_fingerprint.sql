-- 027: one card - one person. card_fp = a keyed one-way fingerprint of the card number (HMAC-SHA256 with a server
-- secret), so the same card can be recognised on another account without ever storing the number.
-- card_check = how the card was checked: 'test' (test mode: any number let through) or 'live' (real checks).
-- When the site switches to live checks, teachers verified with a 'test' card must verify again. Additive only.
ALTER TABLE teacher_verifications ADD COLUMN card_fp CHAR(64) NULL;
ALTER TABLE teacher_verifications ADD COLUMN card_check VARCHAR(10) NOT NULL DEFAULT 'test';
CREATE INDEX idx_tv_card_fp ON teacher_verifications (card_fp);
