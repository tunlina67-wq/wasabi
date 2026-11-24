-- 029: a school admin adding someone who already has a teacher account INVITES them: the membership waits ('invited')
-- until that teacher accepts (then 'active') or declines (then 'rejected'). Additive: one more value in the list.
ALTER TABLE org_members MODIFY COLUMN status ENUM('pending','active','rejected','removed','invited') NOT NULL DEFAULT 'pending';
