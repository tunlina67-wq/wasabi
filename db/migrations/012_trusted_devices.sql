-- migrations/012_trusted_devices.sql   — NEW file. Run ONCE in the TiDB SQL Editor (database: wasabi), BEFORE deploying the code.
-- "Remember this device": after one successful emailed code, that browser can skip the code for 30 days
-- (the password is still needed every time). Only a hash of the device's secret is stored.

USE wasabi;

CREATE TABLE IF NOT EXISTS trusted_devices (
  token_hash   CHAR(64)     NOT NULL,
  user_id      VARCHAR(36)  NOT NULL,
  user_agent   VARCHAR(255) NULL,       -- shown to the person in "remembered devices"
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at DATETIME     NULL,
  expires_at   DATETIME     NOT NULL,
  PRIMARY KEY (token_hash),
  KEY idx_trusted_user (user_id),
  CONSTRAINT fk_trusted_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Check:
--   SHOW CREATE TABLE trusted_devices;
