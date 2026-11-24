-- migrations/020_photo_retention.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- Photos are deleted from WASABI 1 day after the teacher downloaded them (in a result zip), to save storage.
--   downloaded_at  when a zip containing this photo finished downloading (the first time)
--   purged_at      when the picture itself was removed; the row stays (time, camera / screen, reason) for the record
-- Photos that were never downloaded are kept.

USE wasabi;

ALTER TABLE snapshots ADD COLUMN downloaded_at DATETIME NULL;
ALTER TABLE snapshots ADD COLUMN purged_at DATETIME NULL;
ALTER TABLE snapshots ADD INDEX idx_snap_downloaded (downloaded_at);

-- Check:
--   SHOW COLUMNS FROM snapshots LIKE '%_at';
