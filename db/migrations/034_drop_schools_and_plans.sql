-- migrations/034_drop_schools_and_plans.sql — Run ONCE, AFTER the code without schools and plans is deployed.
-- WASABI has no schools (organizations), plans, packages or subscriptions any more. Their tables go, and so does
-- courses.org_id (no course belonged to a school). invite_tokens only invited school admins. plan_reminders and
-- org_inquiries belonged to plans and school enquiries.
DROP TABLE IF EXISTS org_roster;
DROP TABLE IF EXISTS org_members;
DROP TABLE IF EXISTS org_inquiries;
DROP TABLE IF EXISTS invite_tokens;
DROP TABLE IF EXISTS plan_reminders;
DROP TABLE IF EXISTS subscriptions;
DROP TABLE IF EXISTS plans;
DROP TABLE IF EXISTS organizations;
ALTER TABLE courses DROP INDEX idx_course_org;
ALTER TABLE courses DROP COLUMN org_id;
