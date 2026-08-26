-- ============================================
-- USER REGISTRATION & MULTI-DEVICE SUPPORT
-- ============================================

-- Add verification status to users if not already present
-- (Note: 0001 already has email, phone, is_verified)

-- Create user devices table to link FCM tokens to users
CREATE TABLE IF NOT EXISTS kumpun_user_devices (
    id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
    user_id TEXT NOT NULL,
    fcm_token TEXT NOT NULL UNIQUE,
    device_name TEXT,
    device_type TEXT CHECK (device_type IN ('ios', 'android', 'web')),
    last_active_at TEXT NOT NULL DEFAULT (datetime('now')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES kumpun_users(id) ON DELETE CASCADE
);

-- Index for user devices
CREATE INDEX IF NOT EXISTS idx_user_devices_user_id ON kumpun_user_devices(user_id);
CREATE INDEX IF NOT EXISTS idx_user_devices_token ON kumpun_user_devices(fcm_token);

-- Update volkstech_users to support verification codes (for email/sms)
ALTER TABLE volkstech_users ADD COLUMN verification_code TEXT;
ALTER TABLE volkstech_users ADD COLUMN verification_code_expires_at TEXT;
