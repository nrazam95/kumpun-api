import { Env } from '../types/env';
import { CreateNotificationRequest } from '../types/notification';
import {
    authenticateAdmin,
    generateLegacyToken,
    verifyPassword,
    isKeycloakEnabled,
    AdminContext,
} from '../utils/auth';
import {
    successResponse,
    createdResponse,
    errorResponse,
    notFoundResponse,
    unauthorizedResponse,
    forbiddenResponse,
} from '../utils/response';
import {
    createNotification,
    getNotifications,
    getNotificationById,
    sendNotification,
    deleteNotification,
    updateNotificationStatus,
    getNotificationStats,
    deleteOldNotifications,
    getNotificationSizeStats,
    sendNotificationToUser,
} from '../repositories/notificationRepository';
import {
    getActiveFcmTokens,
    getFcmTokenStats,
    deleteExpiredFcmTokens,
} from '../repositories/fcmTokenRepository';
import {
    getAdminUsers,
    getAdminUserById,
    createAdminUser,
    updateAdminUser,
    deactivateAdminUser,
    getAdminUserStats,
    isEmailTaken,
} from '../repositories/adminUserRepository';
import {
    getUsers,
    getUserById,
    updateUser,
    getFcmTokensByUserId,
} from '../repositories/userRepository';
import { sendEmail } from '../services/email';
import { sendSMS } from '../services/phone';
import { CacheService, CacheKeys, CacheTTL } from '../services/cache';

// Route handler for admin dashboard API endpoints
export async function handleDashboardRoutes(
    request: Request,
    env: Env,
    path: string
): Promise<Response> {
    // Auth routes (no authentication required)
    if (path === '/auth/login' && request.method === 'POST') {
        return handleAdminLogin(request, env);
    }

    // Keycloak info endpoint (for frontend to know auth method)
    if (path === '/auth/info' && request.method === 'GET') {
        return handleAuthInfo(env);
    }

    // All other routes require authentication
    const authResult = await authenticateAdmin(request, env);
    if (authResult instanceof Response) {
        return authResult;
    }
    const { admin } = authResult;

    // Notification routes
    if (path === '/notifications' && request.method === 'GET') {
        return handleGetNotifications(request, env);
    }

    if (path === '/notifications' && request.method === 'POST') {
        return handleCreateNotification(request, env, admin.sub);
    }

    if (path.startsWith('/notifications/') && request.method === 'GET') {
        const id = path.split('/')[2];
        return handleGetNotification(id, env);
    }

    if (path.startsWith('/notifications/') && path.endsWith('/send') && request.method === 'POST') {
        const id = path.split('/')[2];
        return handleSendNotification(id, env);
    }

    if (path.startsWith('/notifications/') && path.endsWith('/cancel') && request.method === 'POST') {
        const id = path.split('/')[2];
        return handleCancelNotification(id, env);
    }

    if (path.startsWith('/notifications/') && request.method === 'DELETE') {
        const id = path.split('/')[2];
        return handleDeleteNotification(id, env);
    }

    // FCM Token routes
    if (path === '/fcm-tokens' && request.method === 'GET') {
        return handleGetFcmTokens(request, env);
    }

    if (path === '/fcm-tokens/stats' && request.method === 'GET') {
        return handleGetFcmTokenStats(env);
    }

    if (path === '/fcm-tokens/cleanup' && request.method === 'POST') {
        // Only super_admin can trigger cleanup
        if (admin.role !== 'super_admin') {
            return forbiddenResponse('Only super_admin can trigger cleanup');
        }
        return handleCleanupFcmTokens(env);
    }

    // Notification cleanup (removes old sent/failed/cancelled notifications)
    if (path === '/notifications/cleanup' && request.method === 'POST') {
        // Only super_admin can trigger cleanup
        if (admin.role !== 'super_admin') {
            return forbiddenResponse('Only super_admin can trigger cleanup');
        }
        return handleCleanupNotifications(request, env);
    }

    // Dashboard statistics
    if (path === '/stats' && request.method === 'GET') {
        return handleGetDashboardStats(env);
    }

    // Database size monitoring (for tracking storage usage)
    if (path === '/stats/database' && request.method === 'GET') {
        // Only super_admin can view database stats
        if (admin.role !== 'super_admin') {
            return forbiddenResponse('Only super_admin can view database stats');
        }
        return handleGetDatabaseStats(env);
    }

    // Admin info (current user)
    if (path === '/me' && request.method === 'GET') {
        return handleGetCurrentAdmin(admin);
    }

    // ========================================
    // Regular User Management Routes
    // ========================================

    // List users
    if (path === '/users' && request.method === 'GET') {
        return handleGetUsers(request, env);
    }

    // Get specific user
    if (path.startsWith('/users/') && request.method === 'GET') {
        const id = path.split('/')[2];
        return handleGetUser(id, env);
    }

    // Update user
    if (path.startsWith('/users/') && request.method === 'PUT') {
        const id = path.split('/')[2];
        return handleUpdateUser(id, request, env);
    }

    // Send Email to user (or arbitrary email)
    if (path === '/email/send' && request.method === 'POST') {
        return handleSendEmail(request, env);
    }

    // Send SMS to user (or arbitrary phone)
    if (path === '/phone/send' && request.method === 'POST') {
        return handleSendPhone(request, env);
    }

    // Send push notification to a specific user
    if (path.startsWith('/users/') && path.endsWith('/notify') && request.method === 'POST') {
        const id = path.split('/')[2];
        return handleSendUserNotification(id, request, env, admin.sub);
    }

    // ========================================
    // Admin User Management Routes
    // ========================================

    // List all admin users
    if (path === '/admins' && request.method === 'GET') {
        // Only super_admin can view admin list
        if (admin.role !== 'super_admin') {
            return forbiddenResponse('Only super_admin can view admin users');
        }
        return handleGetAdminUsers(request, env);
    }

    // Get admin user stats
    if (path === '/admins/stats' && request.method === 'GET') {
        // Only super_admin can view admin stats
        if (admin.role !== 'super_admin') {
            return forbiddenResponse('Only super_admin can view admin stats');
        }
        return handleGetAdminUserStats(env);
    }

    // Create new admin user
    if (path === '/admins' && request.method === 'POST') {
        // Only super_admin can create admins
        if (admin.role !== 'super_admin') {
            return forbiddenResponse('Only super_admin can create admin users');
        }
        return handleCreateAdminUser(request, env);
    }

    // Get specific admin user
    if (path.startsWith('/admins/') && request.method === 'GET') {
        const id = path.split('/')[2];
        if (!id || id === 'stats') return notFoundResponse('Admin');
        // Only super_admin can view other admins
        if (admin.role !== 'super_admin' && admin.sub !== id) {
            return forbiddenResponse('Only super_admin can view other admin users');
        }
        return handleGetAdminUser(id, env);
    }

    // Update admin user
    if (path.startsWith('/admins/') && request.method === 'PUT') {
        const id = path.split('/')[2];
        if (!id) return notFoundResponse('Admin');
        // Only super_admin can update other admins
        if (admin.role !== 'super_admin' && admin.sub !== id) {
            return forbiddenResponse('Only super_admin can update other admin users');
        }
        return handleUpdateAdminUser(id, request, env, admin);
    }

    // Deactivate admin user
    if (path.startsWith('/admins/') && path.endsWith('/deactivate') && request.method === 'POST') {
        const id = path.split('/')[2];
        if (!id) return notFoundResponse('Admin');
        // Only super_admin can deactivate admins
        if (admin.role !== 'super_admin') {
            return forbiddenResponse('Only super_admin can deactivate admin users');
        }
        // Cannot deactivate self
        if (admin.sub === id) {
            return errorResponse('Cannot deactivate your own account');
        }
        return handleDeactivateAdminUser(id, env);
    }

    return notFoundResponse('Endpoint');
}

// Get auth info (for frontend to know how to authenticate)
function handleAuthInfo(env: Env): Response {
    const useKeycloak = isKeycloakEnabled(env);

    return successResponse({
        method: useKeycloak ? 'keycloak' : 'legacy',
        keycloak: useKeycloak ? {
            url: env.KEYCLOAK_URL,
            realm: env.KEYCLOAK_REALM,
            clientId: env.KEYCLOAK_ADMIN_CLIENT_ID,
        } : null,
    });
}

// Get current admin info
function handleGetCurrentAdmin(admin: AdminContext): Response {
    return successResponse({
        id: admin.sub,
        email: admin.email,
        name: admin.name,
        role: admin.role,
        authSource: admin.authSource,
    });
}

// Admin login (legacy auth only - Keycloak uses standard OIDC flow)
async function handleAdminLogin(request: Request, env: Env): Promise<Response> {
    // If Keycloak is enabled, legacy login is disabled
    if (isKeycloakEnabled(env)) {
        return errorResponse(
            'Legacy login is disabled. Please use Keycloak authentication.',
            400
        );
    }

    try {
        const body = await request.json() as { email: string; password: string };

        if (!body.email || !body.password) {
            return errorResponse('Email and password are required');
        }

        const admin = await env.DB.prepare(
            'SELECT * FROM volkstech_admin_users WHERE email = ? AND is_active = 1'
        )
            .bind(body.email)
            .first<{
                id: string;
                email: string;
                name: string;
                password_hash: string;
                role: string;
                is_active: number;
            }>();

        if (!admin) {
            return unauthorizedResponse('Invalid credentials');
        }

        const passwordValid = await verifyPassword(body.password, admin.password_hash);
        if (!passwordValid) {
            return unauthorizedResponse('Invalid credentials');
        }

        // Update last login
        await env.DB.prepare(
            'UPDATE volkstech_admin_users SET last_login_at = datetime("now") WHERE id = ?'
        )
            .bind(admin.id)
            .run();

        const token = await generateLegacyToken(
            {
                id: admin.id,
                email: admin.email,
                name: admin.name,
                password_hash: admin.password_hash,
                role: admin.role as 'super_admin' | 'admin' | 'moderator',
                is_active: admin.is_active,
                created_at: '',
                updated_at: '',
            },
            env
        );

        return successResponse({
            token,
            admin: {
                id: admin.id,
                email: admin.email,
                name: admin.name,
                role: admin.role,
            },
            authMethod: 'legacy',
        });
    } catch (error) {
        console.error('Login error:', error);
        return errorResponse('Login failed', 500);
    }
}

// Get all notifications (paginated)
async function handleGetNotifications(
    request: Request,
    env: Env
): Promise<Response> {
    try {
        const url = new URL(request.url);
        const page = parseInt(url.searchParams.get('page') || '1');
        const limit = Math.min(parseInt(url.searchParams.get('limit') || '20'), 100);
        const status = url.searchParams.get('status') || undefined;
        const offset = (page - 1) * limit;

        const { notifications, total } = await getNotifications(env.DB, {
            limit,
            offset,
            status,
        });

        return successResponse(notifications, undefined, {
            page,
            limit,
            total,
            hasMore: offset + notifications.length < total,
        });
    } catch (error) {
        console.error('Error fetching notifications:', error);
        return errorResponse('Failed to fetch notifications', 500);
    }
}

// Create notification
async function handleCreateNotification(
    request: Request,
    env: Env,
    adminId: string
): Promise<Response> {
    try {
        const body = await request.json() as CreateNotificationRequest;

        if (!body.title || !body.body) {
            return errorResponse('title and body are required');
        }

        if (!['single', 'multiple', 'all'].includes(body.target_type)) {
            return errorResponse('target_type must be "single", "multiple", or "all"');
        }

        if (
            (body.target_type === 'single' || body.target_type === 'multiple') &&
            (!body.fcm_token_ids || body.fcm_token_ids.length === 0)
        ) {
            return errorResponse('fcm_token_ids are required for single/multiple target type');
        }

        const notification = await createNotification(env.DB, body, adminId);

        return createdResponse(notification, 'Notification created successfully');
    } catch (error) {
        console.error('Error creating notification:', error);
        return errorResponse(
            error instanceof Error ? error.message : 'Failed to create notification',
            500
        );
    }
}

// Get single notification
async function handleGetNotification(id: string, env: Env): Promise<Response> {
    try {
        const notification = await getNotificationById(env.DB, id);

        if (!notification) {
            return notFoundResponse('Notification');
        }

        return successResponse(notification);
    } catch (error) {
        console.error('Error fetching notification:', error);
        return errorResponse('Failed to fetch notification', 500);
    }
}

// Send notification
async function handleSendNotification(id: string, env: Env): Promise<Response> {
    try {
        const result = await sendNotification(env.DB, env, id);

        return successResponse(result, 'Notification sent');
    } catch (error) {
        console.error('Error sending notification:', error);
        return errorResponse(
            error instanceof Error ? error.message : 'Failed to send notification',
            500
        );
    }
}

// Cancel scheduled notification
async function handleCancelNotification(id: string, env: Env): Promise<Response> {
    try {
        const notification = await getNotificationById(env.DB, id);

        if (!notification) {
            return notFoundResponse('Notification');
        }

        if (notification.status !== 'scheduled' && notification.status !== 'draft') {
            return errorResponse('Only scheduled or draft notifications can be cancelled');
        }

        await updateNotificationStatus(env.DB, id, 'cancelled');

        return successResponse(null, 'Notification cancelled');
    } catch (error) {
        console.error('Error cancelling notification:', error);
        return errorResponse('Failed to cancel notification', 500);
    }
}

// Delete notification
async function handleDeleteNotification(id: string, env: Env): Promise<Response> {
    try {
        const deleted = await deleteNotification(env.DB, id);

        if (!deleted) {
            return notFoundResponse('Notification');
        }

        return successResponse(null, 'Notification deleted');
    } catch (error) {
        console.error('Error deleting notification:', error);
        return errorResponse('Failed to delete notification', 500);
    }
}

// Get FCM tokens (paginated)
async function handleGetFcmTokens(request: Request, env: Env): Promise<Response> {
    try {
        const url = new URL(request.url);
        const page = parseInt(url.searchParams.get('page') || '1');
        const limit = Math.min(parseInt(url.searchParams.get('limit') || '50'), 200);
        const deviceType = url.searchParams.get('device_type') as 'ios' | 'android' | 'web' | null;
        const offset = (page - 1) * limit;

        const { tokens, total } = await getActiveFcmTokens(env.DB, {
            limit,
            offset,
            deviceType: deviceType || undefined,
        });

        return successResponse(tokens, undefined, {
            page,
            limit,
            total,
            hasMore: offset + tokens.length < total,
        });
    } catch (error) {
        console.error('Error fetching FCM tokens:', error);
        return errorResponse('Failed to fetch FCM tokens', 500);
    }
}

// Get FCM token statistics
async function handleGetFcmTokenStats(env: Env): Promise<Response> {
    try {
        const stats = await getFcmTokenStats(env.DB);
        return successResponse(stats);
    } catch (error) {
        console.error('Error fetching FCM token stats:', error);
        return errorResponse('Failed to fetch FCM token stats', 500);
    }
}

// Cleanup expired FCM tokens
async function handleCleanupFcmTokens(env: Env): Promise<Response> {
    try {
        const result = await deleteExpiredFcmTokens(env.DB);
        return successResponse(result, `Deleted ${result.deleted} expired tokens`);
    } catch (error) {
        console.error('Error cleaning up FCM tokens:', error);
        return errorResponse('Failed to cleanup FCM tokens', 500);
    }
}

// Get dashboard statistics (with optional KV caching)
async function handleGetDashboardStats(env: Env): Promise<Response> {
    try {
        const cache = new CacheService(env);

        // Use cache.getOrFetch for expensive stats queries
        const stats = await cache.getOrFetch(
            CacheKeys.DASHBOARD_STATS,
            async () => {
                const [fcmStats, notificationStats] = await Promise.all([
                    getFcmTokenStats(env.DB),
                    getNotificationStats(env.DB),
                ]);
                return { fcmTokens: fcmStats, notifications: notificationStats };
            },
            CacheTTL.SHORT // 5 minutes
        );

        return successResponse({
            ...stats,
            cached: cache.isEnabled,
        });
    } catch (error) {
        console.error('Error fetching dashboard stats:', error);
        return errorResponse('Failed to fetch dashboard stats', 500);
    }
}

// Cleanup old notifications (sent/failed/cancelled older than retention period)
async function handleCleanupNotifications(request: Request, env: Env): Promise<Response> {
    try {
        // Allow optional retention_days parameter
        let retentionDays = 90; // Default: 90 days

        try {
            const body = await request.json() as { retention_days?: number };
            if (body.retention_days && typeof body.retention_days === 'number') {
                retentionDays = Math.max(7, Math.min(365, body.retention_days)); // 7-365 days
            }
        } catch {
            // No body or invalid JSON, use default
        }

        const result = await deleteOldNotifications(env.DB, retentionDays);

        return successResponse(
            {
                deletedNotifications: result.deletedNotifications,
                deletedRecipients: result.deletedRecipients,
                retentionDays,
            },
            `Deleted ${result.deletedNotifications} notifications and ${result.deletedRecipients} recipient records older than ${retentionDays} days`
        );
    } catch (error) {
        console.error('Error cleaning up notifications:', error);
        return errorResponse('Failed to cleanup notifications', 500);
    }
}

// Get database size statistics for monitoring (with caching)
async function handleGetDatabaseStats(env: Env): Promise<Response> {
    try {
        const cache = new CacheService(env);

        const stats = await cache.getOrFetch(
            CacheKeys.DATABASE_STATS,
            async () => {
                // Get FCM token counts
                const fcmResult = await env.DB
                    .prepare(
                        `SELECT 
                            COUNT(*) as total,
                            SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) as active,
                            SUM(CASE WHEN expires_at < datetime('now') THEN 1 ELSE 0 END) as expired
                         FROM kumpun_fcm_tokens`
                    )
                    .first<{ total: number; active: number; expired: number }>();

                // Get notification size stats
                const notifStats = await getNotificationSizeStats(env.DB);

                // Estimate database size (rough calculation)
                // Average row sizes: FCM token ~500 bytes, Notification ~1KB, Recipient ~100 bytes
                const estimatedSizeBytes =
                    (fcmResult?.total || 0) * 500 +
                    notifStats.totalNotifications * 1000 +
                    notifStats.totalRecipients * 100;

                const estimatedSizeMB = (estimatedSizeBytes / (1024 * 1024)).toFixed(2);

                return {
                    fcmTokens: {
                        total: fcmResult?.total || 0,
                        active: fcmResult?.active || 0,
                        expired: fcmResult?.expired || 0,
                    },
                    notifications: {
                        total: notifStats.totalNotifications,
                        byStatus: notifStats.notificationsByStatus,
                        oldestDate: notifStats.oldestNotification,
                        recipientRecords: notifStats.totalRecipients,
                    },
                    estimatedSize: {
                        bytes: estimatedSizeBytes,
                        megabytes: parseFloat(estimatedSizeMB),
                        freeQuotaPercent: ((estimatedSizeBytes / (5 * 1024 * 1024 * 1024)) * 100).toFixed(2) + '%',
                    },
                };
            },
            CacheTTL.MEDIUM // 15 minutes - database size doesn't change frequently
        );

        return successResponse({
            ...stats,
            cached: cache.isEnabled,
        });
    } catch (error) {
        console.error('Error fetching database stats:', error);
        return errorResponse('Failed to fetch database stats', 500);
    }
}

// ========================================
// Admin User Management Handlers
// ========================================

// Get all admin users (paginated)
async function handleGetAdminUsers(request: Request, env: Env): Promise<Response> {
    try {
        const url = new URL(request.url);
        const page = parseInt(url.searchParams.get('page') || '1', 10);
        const limit = parseInt(url.searchParams.get('limit') || '20', 10);
        const role = url.searchParams.get('role') || undefined;
        const includeInactive = url.searchParams.get('include_inactive') === 'true';

        const offset = (page - 1) * limit;

        const result = await getAdminUsers(env.DB, {
            limit,
            offset,
            role,
            includeInactive,
        });

        return successResponse({
            users: result.users,
            pagination: {
                page,
                limit,
                total: result.total,
                totalPages: Math.ceil(result.total / limit),
            },
        });
    } catch (error) {
        console.error('Error fetching admin users:', error);
        return errorResponse('Failed to fetch admin users', 500);
    }
}

// Get admin user stats
async function handleGetAdminUserStats(env: Env): Promise<Response> {
    try {
        const stats = await getAdminUserStats(env.DB);
        return successResponse(stats);
    } catch (error) {
        console.error('Error fetching admin user stats:', error);
        return errorResponse('Failed to fetch admin user stats', 500);
    }
}

// Get single admin user
async function handleGetAdminUser(id: string, env: Env): Promise<Response> {
    try {
        const user = await getAdminUserById(env.DB, id);

        if (!user) {
            return notFoundResponse('Admin user');
        }

        return successResponse(user);
    } catch (error) {
        console.error('Error fetching admin user:', error);
        return errorResponse('Failed to fetch admin user', 500);
    }
}

// Create new admin user
async function handleCreateAdminUser(request: Request, env: Env): Promise<Response> {
    try {
        const body = await request.json() as {
            email?: string;
            name?: string;
            password?: string;
            role?: 'super_admin' | 'admin' | 'moderator';
        };

        // Validate required fields
        if (!body.email || !body.name || !body.password) {
            return errorResponse('Email, name, and password are required');
        }

        // Validate email format
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(body.email)) {
            return errorResponse('Invalid email format');
        }

        // Validate password strength
        if (body.password.length < 8) {
            return errorResponse('Password must be at least 8 characters');
        }

        // Validate role
        if (body.role && !['super_admin', 'admin', 'moderator'].includes(body.role)) {
            return errorResponse('Invalid role. Must be super_admin, admin, or moderator');
        }

        // Check if email is already taken
        const emailExists = await isEmailTaken(env.DB, body.email);
        if (emailExists) {
            return errorResponse('Email is already registered', 409);
        }

        const user = await createAdminUser(env.DB, {
            email: body.email,
            name: body.name,
            password: body.password,
            role: body.role,
        });

        return createdResponse(user, 'Admin user created successfully');
    } catch (error) {
        console.error('Error creating admin user:', error);
        return errorResponse('Failed to create admin user', 500);
    }
}

// Update admin user
async function handleUpdateAdminUser(
    id: string,
    request: Request,
    env: Env,
    currentAdmin: AdminContext
): Promise<Response> {
    try {
        const body = await request.json() as {
            name?: string;
            role?: 'super_admin' | 'admin' | 'moderator';
            is_active?: boolean;
        };

        // Non-super_admin can only update their own name
        if (currentAdmin.role !== 'super_admin' && currentAdmin.sub === id) {
            // Only allow name update for self
            if (body.role !== undefined || body.is_active !== undefined) {
                return forbiddenResponse('You can only update your own name');
            }
        }

        // Validate role if provided
        if (body.role && !['super_admin', 'admin', 'moderator'].includes(body.role)) {
            return errorResponse('Invalid role. Must be super_admin, admin, or moderator');
        }

        // Check if user exists
        const existingUser = await getAdminUserById(env.DB, id);
        if (!existingUser) {
            return notFoundResponse('Admin user');
        }

        // Cannot demote self from super_admin
        if (currentAdmin.sub === id && currentAdmin.role === 'super_admin' && body.role && body.role !== 'super_admin') {
            return errorResponse('Cannot demote yourself from super_admin');
        }

        const user = await updateAdminUser(env.DB, id, {
            name: body.name,
            role: body.role,
            is_active: body.is_active,
        });

        if (!user) {
            return errorResponse('Failed to update admin user', 500);
        }

        return successResponse(user, 'Admin user updated successfully');
    } catch (error) {
        console.error('Error updating admin user:', error);
        return errorResponse('Failed to update admin user', 500);
    }
}

// Deactivate admin user
async function handleDeactivateAdminUser(id: string, env: Env): Promise<Response> {
    try {
        // Check if user exists
        const existingUser = await getAdminUserById(env.DB, id);
        if (!existingUser) {
            return notFoundResponse('Admin user');
        }

        // Check if already deactivated
        if (existingUser.is_active === 0) {
            return errorResponse('Admin user is already deactivated');
        }

        const deactivated = await deactivateAdminUser(env.DB, id);

        if (!deactivated) {
            return errorResponse('Failed to deactivate admin user', 500);
        }

        return successResponse(null, 'Admin user deactivated successfully');
    } catch (error) {
        console.error('Error deactivating admin user:', error);
        return errorResponse('Failed to deactivate admin user', 500);
    }
}

// ========================================
// Regular User Management Handlers
// ========================================

// Get all users
async function handleGetUsers(request: Request, env: Env): Promise<Response> {
    try {
        const url = new URL(request.url);
        const page = parseInt(url.searchParams.get('page') || '1', 10);
        const limit = parseInt(url.searchParams.get('limit') || '20', 10);
        const search = url.searchParams.get('search') || undefined;

        const offset = (page - 1) * limit;

        const result = await getUsers(env.DB, {
            limit,
            offset,
            search,
        });

        return successResponse({
            users: result.users,
            pagination: {
                page,
                limit,
                total: result.total,
                totalPages: Math.ceil(result.total / limit),
            },
        });
    } catch (error) {
        console.error('Error fetching users:', error);
        return errorResponse('Failed to fetch users', 500);
    }
}

// Get single user
async function handleGetUser(id: string, env: Env): Promise<Response> {
    try {
        const user = await getUserById(env.DB, id);

        if (!user) {
            return notFoundResponse('User');
        }

        // Also get their FCM tokens
        const tokens = await getFcmTokensByUserId(env.DB, user.id);

        return successResponse({
            ...user,
            fcm_tokens: tokens, // Helpful for sending specific notifications
        });
    } catch (error) {
        console.error('Error fetching user:', error);
        return errorResponse('Failed to fetch user', 500);
    }
}

// Update user
async function handleUpdateUser(id: string, request: Request, env: Env): Promise<Response> {
    try {
        const body = await request.json() as {
            name?: string;
            is_active?: boolean;
            is_verified?: boolean;
        };

        const existingUser = await getUserById(env.DB, id);
        if (!existingUser) {
            return notFoundResponse('User');
        }

        const user = await updateUser(env.DB, id, body);

        if (!user) {
            return errorResponse('Failed to update user', 500);
        }

        return successResponse(user, 'User updated successfully');
    } catch (error) {
        console.error('Error updating user:', error);
        return errorResponse('Failed to update user', 500);
    }
}

// Send Email
async function handleSendEmail(request: Request, env: Env): Promise<Response> {
    try {
        if (env.ENABLE_EMAIL_SENDING === 'false') {
            return errorResponse('Email sending is currently disabled in system settings.', 403);
        }

        const body = await request.json() as {
            userId?: string;
            to?: string;
            subject: string;
            html: string;
        };

        let emailTo = body.to;

        // If userId provided, look up email
        if (body.userId) {
            const user = await getUserById(env.DB, body.userId);
            if (!user) {
                return notFoundResponse('User for email lookup');
            }
            if (!user.email) {
                return errorResponse('User does not have an email address');
            }
            emailTo = user.email;
        }

        if (!emailTo) {
            return errorResponse('Recipient email (to) or userId is required');
        }

        if (!body.subject || !body.html) {
            return errorResponse('subject and html content are required');
        }

        const result = await sendEmail({
            to: emailTo,
            subject: body.subject,
            html: body.html,
        }, env);

        if (!result.success) {
            return errorResponse(result.error || 'Failed to send email', 500);
        }

        return successResponse({ success: true, provider: result.provider }, 'Email sent successfully');
    } catch (error) {
        console.error('Error sending email:', error);
        return errorResponse('Failed to send email', 500);
    }
}

// Send Phone/SMS
async function handleSendPhone(request: Request, env: Env): Promise<Response> {
    try {
        if (env.ENABLE_PHONE_SENDING === 'false') {
            return errorResponse('Phone sending is currently disabled in system settings.', 403);
        }

        const body = await request.json() as {
            userId?: string;
            to?: string;
            message: string;
        };

        let phoneTo = body.to;

        // Future: Lookup phone from user profile if available
        // if (body.userId) { ... }

        if (!phoneTo) {
            return errorResponse('Recipient phone number (to) is required');
        }

        if (!body.message) {
            return errorResponse('message content is required');
        }

        const result = await sendSMS({
            to: phoneTo,
            message: body.message,
        }, env);

        if (!result.success) {
            return errorResponse(result.error || 'Failed to send SMS', 500);
        }

        return successResponse({ success: true, provider: result.provider }, 'SMS sent successfully');
    } catch (error) {
        console.error('Error sending SMS:', error);
        return errorResponse('Failed to send SMS', 500);
    }
}

// Send direct notification to a user
async function handleSendUserNotification(
    id: string,
    request: Request,
    env: Env,
    adminId: string
): Promise<Response> {
    try {
        const body = await request.json() as {
            title: string;
            body: string;
            image_url?: string;
            data?: any;
        };

        if (!body.title || !body.body) {
            return errorResponse('title and body are required');
        }

        const result = await sendNotificationToUser(env.DB, env, adminId, id, {
            title: body.title,
            body: body.body,
            image_url: body.image_url,
            custom_data: body.data,
        });

        return successResponse(result, 'Notification sent to user');
    } catch (error) {
        console.error('Error sending user notification:', error);
        return errorResponse(
            error instanceof Error ? error.message : 'Failed to send notification to user',
            500
        );
    }
}
