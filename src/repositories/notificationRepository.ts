import { Env, Notification } from '../types/env';
import { CreateNotificationRequest } from '../types/notification';
import { getFcmTokensByIds, getActiveFcmTokens, markTokensAsInactive } from './fcmTokenRepository';
import { sendFcmNotification, sendBatchFcmNotifications } from '../services/fcm';

// Create a new notification
export async function createNotification(
    db: D1Database,
    data: CreateNotificationRequest,
    adminId: string
): Promise<Notification> {
    const result = await db
        .prepare(
            `
      INSERT INTO kumpun_notifications (
        title, body, image_url, data, target_type, 
        status, scheduled_at, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
      RETURNING *
      `
        )
        .bind(
            data.title,
            data.body,
            data.image_url || null,
            data.data ? JSON.stringify(data.data) : null,
            data.target_type,
            data.scheduled_at ? 'scheduled' : 'draft',
            data.scheduled_at || null,
            adminId
        )
        .first<Notification>();

    if (!result) {
        throw new Error('Failed to create notification');
    }

    // If single or multiple target, create recipient records
    if (
        (data.target_type === 'single' || data.target_type === 'multiple') &&
        data.fcm_token_ids &&
        data.fcm_token_ids.length > 0
    ) {
        await createNotificationRecipients(db, result.id, data.fcm_token_ids);
    }

    return result;
}

// Create notification recipient records
async function createNotificationRecipients(
    db: D1Database,
    notificationId: string,
    fcmTokenIds: string[]
): Promise<void> {
    // Batch insert recipients
    const placeholders = fcmTokenIds
        .map(() => "(?, ?, 'pending', datetime('now'))")
        .join(',');

    const params: string[] = [];
    for (const tokenId of fcmTokenIds) {
        params.push(notificationId, tokenId);
    }

    await db
        .prepare(
            `INSERT INTO kumpun_notification_recipients 
       (notification_id, fcm_token_id, status, created_at) 
       VALUES ${placeholders}`
        )
        .bind(...params)
        .run();
}

// Get notification by ID
export async function getNotificationById(
    db: D1Database,
    id: string
): Promise<Notification | null> {
    return db
        .prepare('SELECT * FROM kumpun_notifications WHERE id = ?')
        .bind(id)
        .first<Notification>();
}

// Get all notifications (paginated)
export async function getNotifications(
    db: D1Database,
    options?: {
        limit?: number;
        offset?: number;
        status?: string;
    }
): Promise<{ notifications: Notification[]; total: number }> {
    const limit = options?.limit || 20;
    const offset = options?.offset || 0;

    let query = 'SELECT * FROM kumpun_notifications';
    let countQuery = 'SELECT COUNT(*) as total FROM kumpun_notifications';
    const params: (string | number)[] = [];

    if (options?.status) {
        query += ' WHERE status = ?';
        countQuery += ' WHERE status = ?';
        params.push(options.status);
    }

    query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';

    const [notificationsResult, countResult] = await Promise.all([
        db.prepare(query).bind(...params, limit, offset).all<Notification>(),
        db
            .prepare(countQuery)
            .bind(...(options?.status ? [options.status] : []))
            .first<{ total: number }>(),
    ]);

    return {
        notifications: notificationsResult.results,
        total: countResult?.total || 0,
    };
}

// Update notification status
export async function updateNotificationStatus(
    db: D1Database,
    id: string,
    status: Notification['status'],
    stats?: { total_recipients?: number; success_count?: number; failure_count?: number }
): Promise<void> {
    let query = 'UPDATE kumpun_notifications SET status = ?, updated_at = datetime("now")';
    const params: (string | number)[] = [status];

    if (status === 'sent' || status === 'sending') {
        query += ', sent_at = datetime("now")';
    }

    if (stats) {
        if (stats.total_recipients !== undefined) {
            query += ', total_recipients = ?';
            params.push(stats.total_recipients);
        }
        if (stats.success_count !== undefined) {
            query += ', success_count = ?';
            params.push(stats.success_count);
        }
        if (stats.failure_count !== undefined) {
            query += ', failure_count = ?';
            params.push(stats.failure_count);
        }
    }

    query += ' WHERE id = ?';
    params.push(id);

    await db.prepare(query).bind(...params).run();
}

// Send notification (main function for triggering push)
export async function sendNotification(
    db: D1Database,
    env: Env,
    notificationId: string
): Promise<{ success: boolean; successCount: number; failureCount: number; errors?: string[] }> {
    const notification = await getNotificationById(db, notificationId);

    if (!notification) {
        throw new Error('Notification not found');
    }

    if (notification.status === 'sent') {
        throw new Error('Notification already sent');
    }

    // Update status to sending
    await updateNotificationStatus(db, notificationId, 'sending');

    try {
        let tokens: Array<{ id: string; fcm_token: string }> = [];

        if (notification.target_type === 'all') {
            // Get all active tokens
            const result = await getActiveFcmTokens(db, { limit: 10000 });
            tokens = result.tokens.map((t) => ({ id: t.id, fcm_token: t.fcm_token }));
        } else {
            // Get specific recipients
            const recipients = await db
                .prepare(
                    `SELECT fcm.id, fcm.fcm_token 
           FROM kumpun_notification_recipients nr
           JOIN kumpun_fcm_tokens fcm ON nr.fcm_token_id = fcm.id
           WHERE nr.notification_id = ? AND fcm.is_active = 1`
                )
                .bind(notificationId)
                .all<{ id: string; fcm_token: string }>();

            tokens = recipients.results;
        }

        if (tokens.length === 0) {
            await updateNotificationStatus(db, notificationId, 'sent', {
                total_recipients: 0,
                success_count: 0,
                failure_count: 0,
            });
            return { success: true, successCount: 0, failureCount: 0 };
        }

        // Send notifications in batches
        const fcmTokenStrings = tokens.map((t) => t.fcm_token);
        const result = await sendBatchFcmNotifications(
            fcmTokenStrings,
            notification.title,
            notification.body,
            env,
            {
                imageUrl: notification.image_url || undefined,
                data: notification.data ? JSON.parse(notification.data) : undefined,
            }
        );

        // Mark failed tokens as inactive (optimization: prevents future failed sends)
        const failedTokenIds: string[] = [];
        for (const sendResult of result.results) {
            if (!sendResult.success) {
                const tokenData = tokens.find((t) => t.fcm_token === sendResult.token);
                if (tokenData) {
                    // Check if it's an unregistered token error
                    if (
                        sendResult.error?.includes('Unregistered') ||
                        sendResult.error?.includes('NotRegistered') ||
                        sendResult.error?.includes('InvalidRegistration')
                    ) {
                        failedTokenIds.push(tokenData.id);
                    }
                }
            }
        }

        if (failedTokenIds.length > 0) {
            await markTokensAsInactive(db, failedTokenIds);
        }

        // Update notification status
        await updateNotificationStatus(db, notificationId, 'sent', {
            total_recipients: tokens.length,
            success_count: result.successCount,
            failure_count: result.failureCount,
        });

        return {
            success: true,
            successCount: result.successCount,
            failureCount: result.failureCount,
            errors: result.results.filter((r) => !r.success).map((r) => r.error || 'Unknown error'),
        };
    } catch (error) {
        await updateNotificationStatus(db, notificationId, 'failed');
        throw error;
    }
}

// Delete notification
export async function deleteNotification(
    db: D1Database,
    id: string
): Promise<boolean> {
    // First delete recipients
    await db
        .prepare('DELETE FROM kumpun_notification_recipients WHERE notification_id = ?')
        .bind(id)
        .run();

    // Then delete notification
    const result = await db
        .prepare('DELETE FROM kumpun_notifications WHERE id = ?')
        .bind(id)
        .run();

    return (result.meta?.changes ?? 0) > 0;
}

// Get notification statistics
export async function getNotificationStats(
    db: D1Database
): Promise<{
    total: number;
    sent: number;
    scheduled: number;
    draft: number;
    totalRecipients: number;
    totalSuccessful: number;
}> {
    const result = await db
        .prepare(
            `SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) as sent,
        SUM(CASE WHEN status = 'scheduled' THEN 1 ELSE 0 END) as scheduled,
        SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END) as draft,
        SUM(total_recipients) as total_recipients,
        SUM(success_count) as total_successful
       FROM kumpun_notifications`
        )
        .first<{
            total: number;
            sent: number;
            scheduled: number;
            draft: number;
            total_recipients: number;
            total_successful: number;
        }>();

    return {
        total: result?.total || 0,
        sent: result?.sent || 0,
        scheduled: result?.scheduled || 0,
        draft: result?.draft || 0,
        totalRecipients: result?.total_recipients || 0,
        totalSuccessful: result?.total_successful || 0,
    };
}

/**
 * Delete old notifications to keep database size manageable
 * 
 * Deletes notifications that are:
 * - Status: 'sent', 'failed', or 'cancelled' (not draft or scheduled)
 * - Older than the specified number of days
 * 
 * Also deletes associated recipient records (cascade delete via FK)
 * 
 * @param db - D1 Database instance
 * @param retentionDays - Number of days to retain notifications (default: 90)
 * @returns Object with count of deleted notifications and recipients
 */
export async function deleteOldNotifications(
    db: D1Database,
    retentionDays: number = 90
): Promise<{
    deletedNotifications: number;
    deletedRecipients: number;
}> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - retentionDays);
    const cutoffIso = cutoffDate.toISOString();

    // First, delete associated recipient records
    // (In case FK cascade delete is not set up, we handle it manually)
    const recipientResult = await db
        .prepare(
            `DELETE FROM kumpun_notification_recipients 
             WHERE notification_id IN (
                 SELECT id FROM kumpun_notifications 
                 WHERE status IN ('sent', 'failed', 'cancelled')
                 AND updated_at < ?
             )`
        )
        .bind(cutoffIso)
        .run();

    const deletedRecipients = recipientResult.meta?.changes ?? 0;

    // Then delete the notifications themselves
    const notificationResult = await db
        .prepare(
            `DELETE FROM kumpun_notifications 
             WHERE status IN ('sent', 'failed', 'cancelled')
             AND updated_at < ?`
        )
        .bind(cutoffIso)
        .run();

    const deletedNotifications = notificationResult.meta?.changes ?? 0;

    return {
        deletedNotifications,
        deletedRecipients,
    };
}

/**
 * Get database size statistics for monitoring
 * 
 * Useful for tracking if cleanup is effective
 * Optimized: Single query with subquery instead of 2 queries
 */
export async function getNotificationSizeStats(
    db: D1Database
): Promise<{
    totalNotifications: number;
    notificationsByStatus: Record<string, number>;
    oldestNotification: string | null;
    totalRecipients: number;
}> {
    // Combined query: notification stats + recipient count in one call
    const result = await db
        .prepare(
            `SELECT 
                (SELECT COUNT(*) FROM kumpun_notifications) as total,
                (SELECT SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END) FROM kumpun_notifications) as draft,
                (SELECT SUM(CASE WHEN status = 'scheduled' THEN 1 ELSE 0 END) FROM kumpun_notifications) as scheduled,
                (SELECT SUM(CASE WHEN status = 'sending' THEN 1 ELSE 0 END) FROM kumpun_notifications) as sending,
                (SELECT SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) FROM kumpun_notifications) as sent,
                (SELECT SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) FROM kumpun_notifications) as failed,
                (SELECT SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) FROM kumpun_notifications) as cancelled,
                (SELECT MIN(created_at) FROM kumpun_notifications) as oldest,
                (SELECT COUNT(*) FROM kumpun_notification_recipients) as recipient_count`
        )
        .first<{
            total: number;
            draft: number;
            scheduled: number;
            sending: number;
            sent: number;
            failed: number;
            cancelled: number;
            oldest: string | null;
            recipient_count: number;
        }>();

    return {
        totalNotifications: result?.total || 0,
        notificationsByStatus: {
            draft: result?.draft || 0,
            scheduled: result?.scheduled || 0,
            sending: result?.sending || 0,
            sent: result?.sent || 0,
            failed: result?.failed || 0,
            cancelled: result?.cancelled || 0,
        },
        oldestNotification: result?.oldest || null,
        totalRecipients: result?.recipient_count || 0,
    };
}

/**
 * Send a notification directly to a user's devices
 * This creates a notification record and sends it immediately
 */
export async function sendNotificationToUser(
    db: D1Database,
    env: Env,
    adminId: string,
    userId: string,
    data: { title: string; body: string; image_url?: string; custom_data?: any }
): Promise<{ success: boolean; successCount: number; failureCount: number; notificationId: string }> {
    // 1. Get tokens for user
    const tokens = await db
        .prepare('SELECT id, fcm_token FROM kumpun_user_devices WHERE user_id = ?')
        .bind(userId)
        .all<{ id: string; fcm_token: string }>();

    if (tokens.results.length === 0) {
        throw new Error('User has no registered devices');
    }

    const tokenIds = tokens.results.map(t => t.id);

    // 2. Create notification record
    const notification = await createNotification(db, {
        title: data.title,
        body: data.body,
        image_url: data.image_url,
        data: data.custom_data,
        target_type: tokenIds.length === 1 ? 'single' : 'multiple',
        fcm_token_ids: tokenIds
    }, adminId);

    // 3. Send it
    const result = await sendNotification(db, env, notification.id);

    return {
        ...result,
        notificationId: notification.id
    };
}
