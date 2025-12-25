import { Env, FcmToken, RegisterFcmTokenRequest } from '../types/env';

// FCM Token expiration in days
const FCM_TOKEN_EXPIRY_DAYS = 127;

// Register or update FCM token
export async function upsertFcmToken(
    db: D1Database,
    data: RegisterFcmTokenRequest
): Promise<FcmToken> {
    const now = new Date().toISOString();
    const expiresAt = new Date(
        Date.now() + FCM_TOKEN_EXPIRY_DAYS * 24 * 60 * 60 * 1000
    ).toISOString();

    // Upsert token - if exists, update last_used_at and reset expiry
    const result = await db
        .prepare(
            `
      INSERT INTO kumpun_fcm_tokens (
        fcm_token, device_type, device_info, app_version, 
        is_active, last_used_at, expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)
      ON CONFLICT (fcm_token) DO UPDATE SET
        device_type = excluded.device_type,
        device_info = excluded.device_info,
        app_version = excluded.app_version,
        is_active = 1,
        last_used_at = excluded.last_used_at,
        expires_at = excluded.expires_at,
        updated_at = excluded.updated_at
      RETURNING *
      `
        )
        .bind(
            data.fcm_token,
            data.device_type,
            data.device_info ? JSON.stringify(data.device_info) : null,
            data.app_version || null,
            now,
            expiresAt,
            now,
            now
        )
        .first<FcmToken>();

    if (!result) {
        throw new Error('Failed to upsert FCM token');
    }

    return result;
}

// Get FCM token by ID
export async function getFcmTokenById(
    db: D1Database,
    id: string
): Promise<FcmToken | null> {
    return db
        .prepare('SELECT * FROM kumpun_fcm_tokens WHERE id = ?')
        .bind(id)
        .first<FcmToken>();
}

// Get FCM token by token string
export async function getFcmTokenByToken(
    db: D1Database,
    token: string
): Promise<FcmToken | null> {
    return db
        .prepare('SELECT * FROM kumpun_fcm_tokens WHERE fcm_token = ?')
        .bind(token)
        .first<FcmToken>();
}

// Get all active FCM tokens (paginated for batch operations)
export async function getActiveFcmTokens(
    db: D1Database,
    options?: {
        limit?: number;
        offset?: number;
        deviceType?: 'ios' | 'android' | 'web';
    }
): Promise<{ tokens: FcmToken[]; total: number }> {
    const limit = options?.limit || 100;
    const offset = options?.offset || 0;
    const now = new Date().toISOString();

    let query = `
    SELECT * FROM kumpun_fcm_tokens 
    WHERE is_active = 1 AND expires_at > ?
  `;
    let countQuery = `
    SELECT COUNT(*) as total FROM kumpun_fcm_tokens 
    WHERE is_active = 1 AND expires_at > ?
  `;
    const params: (string | number)[] = [now];

    if (options?.deviceType) {
        query += ' AND device_type = ?';
        countQuery += ' AND device_type = ?';
        params.push(options.deviceType);
    }

    query += ' ORDER BY last_used_at DESC LIMIT ? OFFSET ?';

    const [tokensResult, countResult] = await Promise.all([
        db.prepare(query).bind(...params, limit, offset).all<FcmToken>(),
        db.prepare(countQuery).bind(...params).first<{ total: number }>(),
    ]);

    return {
        tokens: tokensResult.results,
        total: countResult?.total || 0,
    };
}

// Get FCM tokens by IDs
export async function getFcmTokensByIds(
    db: D1Database,
    ids: string[]
): Promise<FcmToken[]> {
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => '?').join(',');
    const result = await db
        .prepare(
            `SELECT * FROM kumpun_fcm_tokens 
       WHERE id IN (${placeholders}) AND is_active = 1`
        )
        .bind(...ids)
        .all<FcmToken>();

    return result.results;
}

// Mark FCM token as inactive (soft delete)
export async function deactivateFcmToken(
    db: D1Database,
    tokenId: string
): Promise<boolean> {
    const result = await db
        .prepare(
            'UPDATE kumpun_fcm_tokens SET is_active = 0, updated_at = datetime("now") WHERE id = ?'
        )
        .bind(tokenId)
        .run();

    return (result.meta?.changes ?? 0) > 0;
}

// Mark FCM token as inactive by token string
export async function deactivateFcmTokenByToken(
    db: D1Database,
    token: string
): Promise<boolean> {
    const result = await db
        .prepare(
            'UPDATE kumpun_fcm_tokens SET is_active = 0, updated_at = datetime("now") WHERE fcm_token = ?'
        )
        .bind(token)
        .run();

    return (result.meta?.changes ?? 0) > 0;
}

// Delete expired FCM tokens (for scheduled cleanup)
// Optimized: Single DELETE query, uses meta.changes for count
export async function deleteExpiredFcmTokens(
    db: D1Database
): Promise<{ deleted: number }> {
    const now = new Date().toISOString();

    // Delete expired and inactive tokens (no pre-count needed)
    const result = await db
        .prepare(
            'DELETE FROM kumpun_fcm_tokens WHERE expires_at <= ? OR is_active = 0'
        )
        .bind(now)
        .run();

    return { deleted: result.meta?.changes ?? 0 };
}

// Update last_used_at timestamp (called when notification is sent)
export async function touchFcmToken(
    db: D1Database,
    tokenId: string
): Promise<void> {
    await db
        .prepare(
            'UPDATE kumpun_fcm_tokens SET last_used_at = datetime("now") WHERE id = ?'
        )
        .bind(tokenId)
        .run();
}

// Batch update tokens as inactive (for failed deliveries)
export async function markTokensAsInactive(
    db: D1Database,
    tokenIds: string[]
): Promise<void> {
    if (tokenIds.length === 0) return;

    const placeholders = tokenIds.map(() => '?').join(',');
    await db
        .prepare(
            `UPDATE kumpun_fcm_tokens 
       SET is_active = 0, updated_at = datetime("now") 
       WHERE id IN (${placeholders})`
        )
        .bind(...tokenIds)
        .run();
}

// Get FCM token statistics (optimized single query)
export async function getFcmTokenStats(
    db: D1Database
): Promise<{
    total: number;
    active: number;
    expiringSoon: number;
    byDeviceType: Record<string, number>;
}> {
    const now = new Date().toISOString();
    const sevenDaysFromNow = new Date(
        Date.now() + 7 * 24 * 60 * 60 * 1000
    ).toISOString();

    // Optimized: Single query for counts instead of 4 parallel queries
    // This reduces D1 row reads from 4+ to just 2 per call
    const [statsResult, deviceTypeResult] = await Promise.all([
        db.prepare(`
            SELECT 
                COUNT(*) as total,
                SUM(CASE WHEN is_active = 1 AND expires_at > ? THEN 1 ELSE 0 END) as active,
                SUM(CASE WHEN is_active = 1 AND expires_at > ? AND expires_at <= ? THEN 1 ELSE 0 END) as expiring_soon
            FROM kumpun_fcm_tokens
        `).bind(now, now, sevenDaysFromNow).first<{
            total: number;
            active: number;
            expiring_soon: number;
        }>(),
        db.prepare(`
            SELECT device_type, COUNT(*) as count 
            FROM kumpun_fcm_tokens 
            WHERE is_active = 1 AND expires_at > ? 
            GROUP BY device_type
        `).bind(now).all<{ device_type: string; count: number }>(),
    ]);

    const byDeviceType: Record<string, number> = {};
    for (const row of deviceTypeResult.results) {
        byDeviceType[row.device_type] = row.count;
    }

    return {
        total: statsResult?.total || 0,
        active: statsResult?.active || 0,
        expiringSoon: statsResult?.expiring_soon || 0,
        byDeviceType,
    };
}
