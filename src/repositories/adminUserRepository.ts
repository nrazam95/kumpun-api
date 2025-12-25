import { Env, AdminUser } from '../types/env';
import { hashPassword } from '../utils/auth';

// Admin User type for internal use (without password hash)
export interface SafeAdminUser {
    id: string;
    email: string;
    name: string;
    role: 'super_admin' | 'admin' | 'moderator';
    is_active: number;
    last_login_at: string | null;
    created_at: string;
    updated_at: string;
}

// Get all admin users (paginated)
export async function getAdminUsers(
    db: D1Database,
    options?: {
        limit?: number;
        offset?: number;
        role?: string;
        includeInactive?: boolean;
    }
): Promise<{ users: SafeAdminUser[]; total: number }> {
    const limit = options?.limit || 20;
    const offset = options?.offset || 0;

    let query = `
        SELECT id, email, name, role, is_active, last_login_at, created_at, updated_at 
        FROM volkstech_admin_users
    `;
    let countQuery = 'SELECT COUNT(*) as total FROM volkstech_admin_users';
    const params: (string | number)[] = [];
    const conditions: string[] = [];

    // Filter by role
    if (options?.role) {
        conditions.push('role = ?');
        params.push(options.role);
    }

    // Filter inactive by default
    if (!options?.includeInactive) {
        conditions.push('is_active = 1');
    }

    if (conditions.length > 0) {
        const whereClause = ' WHERE ' + conditions.join(' AND ');
        query += whereClause;
        countQuery += whereClause;
    }

    query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';

    const [usersResult, countResult] = await Promise.all([
        db.prepare(query).bind(...params, limit, offset).all<SafeAdminUser>(),
        db.prepare(countQuery).bind(...params).first<{ total: number }>(),
    ]);

    return {
        users: usersResult.results,
        total: countResult?.total || 0,
    };
}

// Get admin user by ID
export async function getAdminUserById(
    db: D1Database,
    id: string
): Promise<SafeAdminUser | null> {
    return db
        .prepare(
            `SELECT id, email, name, role, is_active, last_login_at, created_at, updated_at 
             FROM volkstech_admin_users WHERE id = ?`
        )
        .bind(id)
        .first<SafeAdminUser>();
}

// Get admin user by email (includes password_hash for auth)
export async function getAdminUserByEmail(
    db: D1Database,
    email: string
): Promise<AdminUser | null> {
    return db
        .prepare('SELECT * FROM volkstech_admin_users WHERE email = ?')
        .bind(email.toLowerCase())
        .first<AdminUser>();
}

// Create new admin user
export async function createAdminUser(
    db: D1Database,
    data: {
        email: string;
        name: string;
        password: string;
        role?: 'super_admin' | 'admin' | 'moderator';
    }
): Promise<SafeAdminUser> {
    const passwordHash = await hashPassword(data.password);

    const result = await db
        .prepare(
            `INSERT INTO volkstech_admin_users (email, name, password_hash, role, created_at, updated_at)
             VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))
             RETURNING id, email, name, role, is_active, last_login_at, created_at, updated_at`
        )
        .bind(
            data.email.toLowerCase(),
            data.name,
            passwordHash,
            data.role || 'admin'
        )
        .first<SafeAdminUser>();

    if (!result) {
        throw new Error('Failed to create admin user');
    }

    return result;
}

// Update admin user
export async function updateAdminUser(
    db: D1Database,
    id: string,
    data: {
        name?: string;
        role?: 'super_admin' | 'admin' | 'moderator';
        is_active?: boolean;
    }
): Promise<SafeAdminUser | null> {
    const updates: string[] = [];
    const params: (string | number)[] = [];

    if (data.name !== undefined) {
        updates.push('name = ?');
        params.push(data.name);
    }

    if (data.role !== undefined) {
        updates.push('role = ?');
        params.push(data.role);
    }

    if (data.is_active !== undefined) {
        updates.push('is_active = ?');
        params.push(data.is_active ? 1 : 0);
    }

    if (updates.length === 0) {
        return getAdminUserById(db, id);
    }

    updates.push("updated_at = datetime('now')");
    params.push(id);

    const result = await db
        .prepare(
            `UPDATE volkstech_admin_users 
             SET ${updates.join(', ')} 
             WHERE id = ?
             RETURNING id, email, name, role, is_active, last_login_at, created_at, updated_at`
        )
        .bind(...params)
        .first<SafeAdminUser>();

    return result;
}

// Update admin password
export async function updateAdminPassword(
    db: D1Database,
    id: string,
    newPassword: string
): Promise<boolean> {
    const passwordHash = await hashPassword(newPassword);

    const result = await db
        .prepare(
            `UPDATE volkstech_admin_users 
             SET password_hash = ?, updated_at = datetime('now')
             WHERE id = ?`
        )
        .bind(passwordHash, id)
        .run();

    return (result.meta?.changes ?? 0) > 0;
}

// Update last login timestamp
export async function updateAdminLastLogin(
    db: D1Database,
    id: string
): Promise<void> {
    await db
        .prepare(
            `UPDATE volkstech_admin_users 
             SET last_login_at = datetime('now'), updated_at = datetime('now')
             WHERE id = ?`
        )
        .bind(id)
        .run();
}

// Delete admin user (deactivate instead of hard delete)
export async function deactivateAdminUser(
    db: D1Database,
    id: string
): Promise<boolean> {
    const result = await db
        .prepare(
            `UPDATE volkstech_admin_users 
             SET is_active = 0, updated_at = datetime('now')
             WHERE id = ?`
        )
        .bind(id)
        .run();

    return (result.meta?.changes ?? 0) > 0;
}

// Hard delete admin user (use with caution)
export async function deleteAdminUser(
    db: D1Database,
    id: string
): Promise<boolean> {
    const result = await db
        .prepare('DELETE FROM volkstech_admin_users WHERE id = ?')
        .bind(id)
        .run();

    return (result.meta?.changes ?? 0) > 0;
}

// Get admin user stats
export async function getAdminUserStats(
    db: D1Database
): Promise<{
    total: number;
    active: number;
    byRole: Record<string, number>;
    recentLogins: number;
}> {
    const result = await db
        .prepare(`
            SELECT 
                COUNT(*) as total,
                SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) as active,
                SUM(CASE WHEN role = 'super_admin' THEN 1 ELSE 0 END) as super_admin_count,
                SUM(CASE WHEN role = 'admin' THEN 1 ELSE 0 END) as admin_count,
                SUM(CASE WHEN role = 'moderator' THEN 1 ELSE 0 END) as moderator_count,
                SUM(CASE WHEN last_login_at > datetime('now', '-7 days') THEN 1 ELSE 0 END) as recent_logins
            FROM volkstech_admin_users
        `)
        .first<{
            total: number;
            active: number;
            super_admin_count: number;
            admin_count: number;
            moderator_count: number;
            recent_logins: number;
        }>();

    return {
        total: result?.total || 0,
        active: result?.active || 0,
        byRole: {
            super_admin: result?.super_admin_count || 0,
            admin: result?.admin_count || 0,
            moderator: result?.moderator_count || 0,
        },
        recentLogins: result?.recent_logins || 0,
    };
}

// Check if email is already taken
export async function isEmailTaken(
    db: D1Database,
    email: string,
    excludeId?: string
): Promise<boolean> {
    let query = 'SELECT 1 FROM volkstech_admin_users WHERE email = ?';
    const params: string[] = [email.toLowerCase()];

    if (excludeId) {
        query += ' AND id != ?';
        params.push(excludeId);
    }

    const result = await db.prepare(query).bind(...params).first();
    return result !== null;
}
