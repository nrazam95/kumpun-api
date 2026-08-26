import { VolkstechUser, KumpunUser, UserDevice } from '../types/env';

/**
 * Get all users (paginated)
 */
export async function getUsers(
    db: D1Database,
    options?: {
        limit?: number;
        offset?: number;
        search?: string;
    }
): Promise<{ users: VolkstechUser[]; total: number }> {
    const limit = options?.limit || 20;
    const offset = options?.offset || 0;

    let query = 'SELECT * FROM volkstech_users';
    let countQuery = 'SELECT COUNT(*) as total FROM volkstech_users';
    const params: (string | number)[] = [];

    if (options?.search) {
        const searchPath = `%${options.search.toLowerCase()}%`;
        const whereClause = ' WHERE lower(email) LIKE ? OR lower(name) LIKE ?';
        query += whereClause;
        countQuery += whereClause;
        params.push(searchPath, searchPath);
    }

    query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';

    const [usersResult, countResult] = await Promise.all([
        db.prepare(query).bind(...params, limit, offset).all<VolkstechUser>(),
        db.prepare(countQuery).bind(...params).first<{ total: number }>(),
    ]);

    return {
        users: usersResult.results,
        total: countResult?.total || 0,
    };
}

/**
 * Get user by ID
 */
export async function getUserById(db: D1Database, id: string): Promise<VolkstechUser | null> {
    return db
        .prepare('SELECT * FROM volkstech_users WHERE id = ?')
        .bind(id)
        .first<VolkstechUser>();
}

/**
 * Update user
 */
export async function updateUser(
    db: D1Database,
    id: string,
    data: {
        name?: string;
        is_active?: boolean;
        is_verified?: boolean;
    }
): Promise<VolkstechUser | null> {
    const sets: string[] = [];
    const params: (string | number | boolean)[] = [];

    if (data.name !== undefined) {
        sets.push('name = ?');
        params.push(data.name);
    }
    if (data.is_active !== undefined) {
        sets.push('is_active = ?');
        params.push(data.is_active ? 1 : 0);
    }
    if (data.is_verified !== undefined) {
        sets.push('is_verified = ?');
        params.push(data.is_verified ? 1 : 0);
    }

    if (sets.length === 0) return getUserById(db, id);

    sets.push('updated_at = datetime("now")');
    params.push(id);

    const result = await db
        .prepare(`UPDATE volkstech_users SET ${sets.join(', ')} WHERE id = ? RETURNING *`)
        .bind(...params)
        .first<VolkstechUser>();

    return result;
}

/**
 * Get detailed FCM token information for a specific user
 */
export async function getFcmTokenDetailsByUserId(
    db: D1Database,
    userId: string
): Promise<UserDevice[]> {
    const result = await db
        .prepare('SELECT * FROM kumpun_user_devices WHERE user_id = ?')
        .bind(userId)
        .all<UserDevice>();

    return result.results;
}

/**
 * Get FCM tokens for a specific user
 */
export async function getFcmTokensByUserId(
    db: D1Database,
    userId: string
): Promise<string[]> {
    const result = await db
        .prepare('SELECT fcm_token FROM kumpun_user_devices WHERE user_id = ?')
        .bind(userId)
        .all<{ fcm_token: string }>();

    return result.results.map(r => r.fcm_token);
}

/**
 * Find or create a user by social provider data
 */
export async function getOrCreateSocialUser(
    db: D1Database,
    data: {
        email?: string;
        name?: string;
        avatar_url?: string;
        provider: 'google' | 'apple';
        provider_id: string;
    }
): Promise<VolkstechUser> {
    // 1. Check if user exists with this provider_id
    let user = await db
        .prepare('SELECT * FROM volkstech_users WHERE auth_provider = ? AND auth_provider_id = ?')
        .bind(data.provider, data.provider_id)
        .first<VolkstechUser>();

    if (user) return user;

    // 2. If not, check if user exists with this email (merge)
    if (data.email) {
        user = await db
            .prepare('SELECT * FROM volkstech_users WHERE email = ?')
            .bind(data.email.toLowerCase())
            .first<VolkstechUser>();

        if (user) {
            // Update existing user with provider data
            await db
                .prepare('UPDATE volkstech_users SET auth_provider = ?, auth_provider_id = ?, updated_at = datetime("now") WHERE id = ?')
                .bind(data.provider, data.provider_id, user.id)
                .run();

            return { ...user, auth_provider: data.provider, auth_provider_id: data.provider_id };
        }
    }

    // 3. Create new user
    const id = crypto.randomUUID();
    const newUser = await db
        .prepare(`
			INSERT INTO volkstech_users (id, email, name, avatar_url, auth_provider, auth_provider_id, is_verified, is_active)
			VALUES (?, ?, ?, ?, ?, ?, 1, 1)
			RETURNING *
		`)
        .bind(
            id,
            data.email ? data.email.toLowerCase() : null,
            data.name || null,
            data.avatar_url || null,
            data.provider,
            data.provider_id
        )
        .first<VolkstechUser>();

    if (!newUser) throw new Error('Failed to create user');

    // Note: The trigger trg_sync_kumpun_user_insert handles kumpun_users table
    return newUser;
}

/**
 * Find user by email
 */
export async function getUserByEmail(db: D1Database, email: string): Promise<VolkstechUser | null> {
    return db
        .prepare('SELECT * FROM volkstech_users WHERE email = ?')
        .bind(email.toLowerCase())
        .first<VolkstechUser>();
}

/**
 * Prepare user for verification (create if not exists, set code)
 */
export async function prepareEmailVerification(
    db: D1Database,
    email: string,
    code: string,
    expiresAt: string
): Promise<void> {
    const user = await getUserByEmail(db, email);

    if (user) {
        await db
            .prepare('UPDATE volkstech_users SET verification_code = ?, verification_code_expires_at = ?, updated_at = datetime("now") WHERE id = ?')
            .bind(code, expiresAt, user.id)
            .run();
    } else {
        // Create a "pending" user
        const id = crypto.randomUUID();
        await db
            .prepare(`
				INSERT INTO volkstech_users (id, email, auth_provider, is_verified, is_active, verification_code, verification_code_expires_at)
				VALUES (?, ?, 'email', 0, 1, ?, ?)
			`)
            .bind(id, email.toLowerCase(), code, expiresAt)
            .run();
    }
}

/**
 * Verify user and clear code
 */
export async function verifyUserEmail(db: D1Database, userId: string): Promise<void> {
    await db
        .prepare(`
			UPDATE volkstech_users 
			SET is_verified = 1, verification_code = NULL, verification_code_expires_at = NULL, updated_at = datetime("now")
			WHERE id = ?
		`)
        .bind(userId)
        .run();
}

/**
 * Register a device and link it to a user
 */
export async function upsertUserDevice(
    db: D1Database,
    userId: string,
    data: {
        fcmToken: string;
        deviceName?: string;
        deviceType: 'ios' | 'android' | 'web';
    }
): Promise<UserDevice> {
    const result = await db
        .prepare(`
			INSERT INTO kumpun_user_devices (user_id, fcm_token, device_name, device_type, last_active_at)
			VALUES (?, ?, ?, ?, datetime("now"))
			ON CONFLICT (fcm_token) DO UPDATE SET
				user_id = excluded.user_id,
				device_name = excluded.device_name,
				device_type = excluded.device_type,
				last_active_at = excluded.last_active_at
			RETURNING *
		`)
        .bind(userId, data.fcmToken, data.deviceName || null, data.deviceType)
        .first<UserDevice>();

    if (!result) throw new Error('Failed to upsert user device');
    return result;
}

/**
 * Mark a device as trusted (enforcing one trusted device per user)
 */
export async function trustUserDevice(
    db: D1Database,
    userId: string,
    fcmToken: string,
    metadata: any
): Promise<UserDevice | null> {
    // 1. Untrust all existing devices for this user
    // 2. Trust the new device
    const batch = await db.batch([
        db.prepare('UPDATE kumpun_user_devices SET is_trusted = 0 WHERE user_id = ?').bind(userId),
        db.prepare(`
            UPDATE kumpun_user_devices 
            SET is_trusted = 1, 
                trusted_at = datetime("now"),
                last_trusted_active_at = datetime("now"),
                device_metadata = ?,
                last_active_at = datetime("now")
            WHERE user_id = ? AND fcm_token = ?
            RETURNING *
        `).bind(JSON.stringify(metadata), userId, fcmToken)
    ]);

    // The second statement returns the updated device
    const result = batch[1].results[0] as UserDevice | undefined;
    return result || null;
}

/**
 * Remove trust from a device
 */
export async function untrustUserDevice(
    db: D1Database,
    userId: string,
    fcmToken: string
): Promise<boolean> {
    const result = await db
        .prepare(`
            UPDATE kumpun_user_devices 
            SET is_trusted = 0, 
                trusted_at = NULL,
                last_trusted_active_at = NULL
            WHERE user_id = ? AND fcm_token = ?
        `)
        .bind(userId, fcmToken)
        .run();

    return (result.meta?.changes ?? 0) > 0;
}

/**
 * Get all trusted devices for a user
 */
export async function getTrustedDevices(
    db: D1Database,
    userId: string
): Promise<UserDevice[]> {
    const result = await db
        .prepare('SELECT * FROM kumpun_user_devices WHERE user_id = ? AND is_trusted = 1')
        .bind(userId)
        .all<UserDevice>();

    return result.results;
}

/**
 * Find a device by its FCM token
 */
export async function getDeviceByToken(
    db: D1Database,
    fcmToken: string
): Promise<UserDevice | null> {
    return db
        .prepare('SELECT * FROM kumpun_user_devices WHERE fcm_token = ?')
        .bind(fcmToken)
        .first<UserDevice>();
}

/**
 * Delete a user and all linked data
 * Note: FCM tokens in kumpun_fcm_tokens are preserved as they are not directly linked by FK
 * but user-specific device mappings in kumpun_user_devices will be removed by ON DELETE CASCADE
 */
export async function deleteUser(
    db: D1Database,
    userId: string
): Promise<boolean> {
    const result = await db
        .prepare('DELETE FROM volkstech_users WHERE id = ?')
        .bind(userId)
        .run();

    return (result.meta?.changes ?? 0) > 0;
}
