-- ============================================
-- VOLKSTECH SCHEMA TABLES
-- ============================================

-- Admin users table for approved admin users
CREATE TABLE IF NOT EXISTS volkstech_admin_users (
    id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('super_admin', 'admin', 'moderator')),
    is_active INTEGER NOT NULL DEFAULT 1,
    last_login_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Index for admin authentication
CREATE INDEX IF NOT EXISTS idx_admin_users_email ON volkstech_admin_users(email);
CREATE INDEX IF NOT EXISTS idx_admin_users_active ON volkstech_admin_users(is_active);

-- Users table for Volkstech user data
CREATE TABLE IF NOT EXISTS volkstech_users (
    id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
    email TEXT UNIQUE,
    phone TEXT UNIQUE,
    name TEXT,
    avatar_url TEXT,
    auth_provider TEXT CHECK (auth_provider IN ('email', 'google', 'apple', 'phone')),
    auth_provider_id TEXT,
    is_verified INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Indexes for Volkstech users
CREATE INDEX IF NOT EXISTS idx_volkstech_users_email ON volkstech_users(email);
CREATE INDEX IF NOT EXISTS idx_volkstech_users_phone ON volkstech_users(phone);
CREATE INDEX IF NOT EXISTS idx_volkstech_users_auth ON volkstech_users(auth_provider, auth_provider_id);

-- ============================================
-- KUMPUN SCHEMA TABLES
-- ============================================

-- Users table for Kumpun (auto-synced from Volkstech)
CREATE TABLE IF NOT EXISTS kumpun_users (
    id TEXT PRIMARY KEY, -- Same ID as volkstech_users for easy reference
    volkstech_user_id TEXT NOT NULL UNIQUE,
    name TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (volkstech_user_id) REFERENCES volkstech_users(id) ON DELETE CASCADE
);

-- Index for Kumpun users
CREATE INDEX IF NOT EXISTS idx_kumpun_users_volkstech_id ON kumpun_users(volkstech_user_id);

-- FCM Tokens table (NOT linked to users as per requirement)
-- Stores anonymous device tokens for push notifications
CREATE TABLE IF NOT EXISTS kumpun_fcm_tokens (
    id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
    fcm_token TEXT NOT NULL UNIQUE,
    device_type TEXT CHECK (device_type IN ('ios', 'android', 'web')),
    device_info TEXT, -- JSON string for additional device metadata
    app_version TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    last_used_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL DEFAULT (datetime('now', '+127 days')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Indexes for FCM tokens - optimized for batch operations
CREATE INDEX IF NOT EXISTS idx_fcm_tokens_active ON kumpun_fcm_tokens(is_active, expires_at);
CREATE INDEX IF NOT EXISTS idx_fcm_tokens_expires ON kumpun_fcm_tokens(expires_at);
CREATE INDEX IF NOT EXISTS idx_fcm_tokens_device_type ON kumpun_fcm_tokens(device_type) WHERE is_active = 1;

-- Notifications table for storing notification campaigns/messages
CREATE TABLE IF NOT EXISTS kumpun_notifications (
    id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    image_url TEXT,
    data TEXT, -- JSON string for custom notification data
    target_type TEXT NOT NULL CHECK (target_type IN ('single', 'multiple', 'all')),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'failed', 'cancelled')),
    scheduled_at TEXT,
    sent_at TEXT,
    total_recipients INTEGER DEFAULT 0,
    success_count INTEGER DEFAULT 0,
    failure_count INTEGER DEFAULT 0,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (created_by) REFERENCES volkstech_admin_users(id)
);

-- Indexes for notifications
CREATE INDEX IF NOT EXISTS idx_notifications_status ON kumpun_notifications(status);
CREATE INDEX IF NOT EXISTS idx_notifications_scheduled ON kumpun_notifications(scheduled_at) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS idx_notifications_created_by ON kumpun_notifications(created_by);

-- Notification recipients (for single/multiple targeting)
-- Only used when target_type is 'single' or 'multiple'
CREATE TABLE IF NOT EXISTS kumpun_notification_recipients (
    id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
    notification_id TEXT NOT NULL,
    fcm_token_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
    error_message TEXT,
    sent_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (notification_id) REFERENCES kumpun_notifications(id) ON DELETE CASCADE,
    FOREIGN KEY (fcm_token_id) REFERENCES kumpun_fcm_tokens(id) ON DELETE CASCADE
);

-- Composite index for efficient recipient lookups
CREATE INDEX IF NOT EXISTS idx_notification_recipients_notification ON kumpun_notification_recipients(notification_id, status);
CREATE INDEX IF NOT EXISTS idx_notification_recipients_fcm ON kumpun_notification_recipients(fcm_token_id);

-- ============================================
-- TRIGGERS FOR AUTO-SYNC AND MAINTENANCE
-- ============================================

-- Trigger: Auto-create Kumpun user when Volkstech user is created
CREATE TRIGGER IF NOT EXISTS trg_sync_kumpun_user_insert
AFTER INSERT ON volkstech_users
BEGIN
    INSERT INTO kumpun_users (id, volkstech_user_id, name, is_active, created_at, updated_at)
    VALUES (NEW.id, NEW.id, NEW.name, NEW.is_active, datetime('now'), datetime('now'));
END;

-- Trigger: Update Kumpun user when Volkstech user is updated
CREATE TRIGGER IF NOT EXISTS trg_sync_kumpun_user_update
AFTER UPDATE ON volkstech_users
BEGIN
    UPDATE kumpun_users 
    SET name = NEW.name, 
        is_active = NEW.is_active, 
        updated_at = datetime('now')
    WHERE volkstech_user_id = NEW.id;
END;

-- Trigger: Update updated_at timestamp on FCM token modification
CREATE TRIGGER IF NOT EXISTS trg_fcm_tokens_updated_at
AFTER UPDATE ON kumpun_fcm_tokens
BEGIN
    UPDATE kumpun_fcm_tokens SET updated_at = datetime('now') WHERE id = NEW.id;
END;

-- Trigger: Update updated_at timestamp on notifications modification
CREATE TRIGGER IF NOT EXISTS trg_notifications_updated_at
AFTER UPDATE ON kumpun_notifications
BEGIN
    UPDATE kumpun_notifications SET updated_at = datetime('now') WHERE id = NEW.id;
END;
