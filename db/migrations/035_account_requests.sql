-- migrations/035_account_requests.sql — Run ONCE, before deploying the code that uses it.
-- A person asks to change their email or password, or to delete their account; a platform admin approves it.
-- The waiting request is kept on the person's own row (no new table):
--   pending_email          the new email they asked for (NULL = no email request)
--   pending_password_hash  their new password, hashed (NULL = no password request); never the password itself
--   change_requested_at    when the email / password request was sent
--   delete_requested_at    when they asked to delete their account (NULL = no request)
ALTER TABLE users ADD COLUMN pending_email VARCHAR(255) NULL;
ALTER TABLE users ADD COLUMN pending_password_hash VARCHAR(255) NULL;
ALTER TABLE users ADD COLUMN change_requested_at DATETIME NULL;
ALTER TABLE users ADD COLUMN delete_requested_at DATETIME NULL;
