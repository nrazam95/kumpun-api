-- ============================================
-- TRUSTED DEVICE SUPPORT
-- ============================================

-- Add trusted device columns to kumpun_user_devices
ALTER TABLE kumpun_user_devices ADD COLUMN is_trusted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE kumpun_user_devices ADD COLUMN trusted_at TEXT;
ALTER TABLE kumpun_user_devices ADD COLUMN last_trusted_active_at TEXT;
ALTER TABLE kumpun_user_devices ADD COLUMN device_metadata TEXT; -- Store JSON string with OS version, model, hardware ID, etc.

-- Index for trusted devices
CREATE INDEX IF NOT EXISTS idx_user_devices_trusted ON kumpun_user_devices(user_id, is_trusted) WHERE is_trusted = 1;
