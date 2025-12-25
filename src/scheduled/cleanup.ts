import { Env } from '../types/env';
import { deleteExpiredFcmTokens } from '../repositories/fcmTokenRepository';
import {
    sendNotification,
    updateNotificationStatus,
    deleteOldNotifications,
    getNotificationSizeStats,
} from '../repositories/notificationRepository';

/**
 * Scheduled job handler for cron triggers
 *
 * Configured cron jobs in wrangler.jsonc:
 * - Daily at midnight UTC: cleanup tasks (FCM tokens + old notifications)
 * - Hourly: process scheduled notifications (reduced from every 5 min for free tier)
 * 
 * D1 Query Savings:
 * - Hourly vs 5-min: 24 queries/day instead of 288 (saves ~264 queries/day)
 */
export async function handleScheduled(
    controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext
): Promise<void> {
    // Run cleanup tasks in the background
    ctx.waitUntil(runScheduledTasks(controller, env));
}

async function runScheduledTasks(
    controller: ScheduledController,
    env: Env
): Promise<void> {
    const now = new Date(controller.scheduledTime);
    const hour = now.getUTCHours();

    console.log(`Running scheduled tasks at ${now.toISOString()}`);

    try {
        // Task 1: Daily cleanup at midnight UTC (hour === 0)
        if (hour === 0) {
            // 1a: Delete expired FCM tokens
            await cleanupExpiredTokens(env);

            // 1b: Delete old notifications (90 days retention)
            await cleanupOldNotifications(env);
        }

        // Task 2: Process scheduled notifications (every 5 minutes)
        await processScheduledNotifications(env);

        console.log('Scheduled tasks completed successfully');
    } catch (error) {
        console.error('Error in scheduled tasks:', error);
    }
}

/**
 * Cleanup expired FCM tokens
 * Runs daily to remove tokens older than 127 days
 */
async function cleanupExpiredTokens(env: Env): Promise<void> {
    console.log('Starting FCM token cleanup...');

    try {
        const result = await deleteExpiredFcmTokens(env.DB);
        console.log(`FCM token cleanup completed: ${result.deleted} tokens deleted`);
    } catch (error) {
        console.error('Error in FCM token cleanup:', error);
        throw error;
    }
}

/**
 * Cleanup old notifications
 * Runs daily to remove sent/failed/cancelled notifications older than 90 days
 * 
 * This helps keep the D1 database size under 5GB (free tier limit)
 * 
 * Retention Policy:
 * - 90 days for sent/failed/cancelled notifications
 * - Draft and scheduled notifications are NOT deleted automatically
 */
async function cleanupOldNotifications(env: Env): Promise<void> {
    console.log('Starting notification cleanup...');

    try {
        // Delete notifications older than 90 days
        // Optimized: No before/after stats queries - just delete and use meta.changes
        const retentionDays = 90;
        const result = await deleteOldNotifications(env.DB, retentionDays);

        console.log(
            `Notification cleanup completed: ${result.deletedNotifications} notifications, ` +
            `${result.deletedRecipients} recipients deleted (retention: ${retentionDays} days)`
        );
    } catch (error) {
        console.error('Error in notification cleanup:', error);
        throw error;
    }
}

/**
 * Process scheduled notifications
 * Checks for any notifications with status='scheduled' and scheduled_at <= now
 */
async function processScheduledNotifications(env: Env): Promise<void> {
    console.log('Processing scheduled notifications...');

    try {
        const now = new Date().toISOString();

        // Find notifications that need to be sent
        const result = await env.DB.prepare(
            `SELECT id FROM kumpun_notifications 
       WHERE status = 'scheduled' AND scheduled_at <= ?
       LIMIT 10`
        )
            .bind(now)
            .all<{ id: string }>();

        if (result.results.length === 0) {
            console.log('No scheduled notifications to process');
            return;
        }

        console.log(`Found ${result.results.length} scheduled notifications to send`);

        // Process each notification
        for (const notification of result.results) {
            try {
                const sendResult = await sendNotification(env.DB, env, notification.id);
                console.log(
                    `Notification ${notification.id} sent: ${sendResult.successCount} success, ${sendResult.failureCount} failed`
                );
            } catch (error) {
                console.error(`Error sending notification ${notification.id}:`, error);
                // Mark as failed
                await updateNotificationStatus(env.DB, notification.id, 'failed');
            }
        }

        console.log('Scheduled notifications processing completed');
    } catch (error) {
        console.error('Error processing scheduled notifications:', error);
        throw error;
    }
}

/**
 * Run token cleanup on-demand (triggered by admin or via API)
 */
export async function runTokenCleanupOnDemand(env: Env): Promise<{
    deleted: number;
    success: boolean;
}> {
    try {
        const result = await deleteExpiredFcmTokens(env.DB);
        return {
            deleted: result.deleted,
            success: true,
        };
    } catch (error) {
        console.error('On-demand token cleanup failed:', error);
        return {
            deleted: 0,
            success: false,
        };
    }
}

/**
 * Run notification cleanup on-demand (triggered by admin or via API)
 * 
 * @param env - Environment bindings
 * @param retentionDays - Number of days to retain notifications (default: 90)
 */
export async function runNotificationCleanupOnDemand(
    env: Env,
    retentionDays: number = 90
): Promise<{
    deletedNotifications: number;
    deletedRecipients: number;
    success: boolean;
}> {
    try {
        const result = await deleteOldNotifications(env.DB, retentionDays);
        return {
            deletedNotifications: result.deletedNotifications,
            deletedRecipients: result.deletedRecipients,
            success: true,
        };
    } catch (error) {
        console.error('On-demand notification cleanup failed:', error);
        return {
            deletedNotifications: 0,
            deletedRecipients: 0,
            success: false,
        };
    }
}

/**
 * Get database size statistics for monitoring
 */
export async function getDatabaseStats(env: Env): Promise<{
    fcmTokens: {
        total: number;
        active: number;
    };
    notifications: {
        total: number;
        byStatus: Record<string, number>;
        oldestDate: string | null;
        recipientRecords: number;
    };
}> {
    try {
        // Get FCM token stats
        const fcmStats = await env.DB
            .prepare(
                `SELECT 
                    COUNT(*) as total,
                    SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) as active
                 FROM kumpun_fcm_tokens`
            )
            .first<{ total: number; active: number }>();

        // Get notification stats
        const notifStats = await getNotificationSizeStats(env.DB);

        return {
            fcmTokens: {
                total: fcmStats?.total || 0,
                active: fcmStats?.active || 0,
            },
            notifications: {
                total: notifStats.totalNotifications,
                byStatus: notifStats.notificationsByStatus,
                oldestDate: notifStats.oldestNotification,
                recipientRecords: notifStats.totalRecipients,
            },
        };
    } catch (error) {
        console.error('Error getting database stats:', error);
        throw error;
    }
}
