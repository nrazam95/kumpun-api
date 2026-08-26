import { Env } from '../types/env';
import { getTrustedDevices } from '../repositories/userRepository';
import { ApprovalService } from './approval';
import { NotificationService } from './notificationService';

export class VerificationService {
    private env: Env;
    private approvalService: ApprovalService;
    private notificationService: NotificationService;

    constructor(env: Env) {
        this.env = env;
        this.approvalService = new ApprovalService(env);
        this.notificationService = new NotificationService(env);
    }

    /**
     * Start a verification process for a user.
     * If user has trusted devices, it sends a Push Notification.
     * Otherwise, it returns that Push is not available.
     */
    async startVerification(
        userId: string,
        action: string,
        payload?: any
    ): Promise<{
        method: 'push' | 'otp';
        requestId?: string;
        deviceCount?: number
    }> {
        // 1. Check for trusted devices
        const trustedDevices = await getTrustedDevices(this.env.DB, userId);

        if (trustedDevices.length > 0) {
            // 2. Create approval request in KV
            const requestId = await this.approvalService.createApproval(
                userId,
                action,
                payload
            );

            // 3. Send Push Notifications
            const { sent, deviceCount } = await this.notificationService.sendApprovalNotification(
                userId,
                requestId,
                action
            );

            if (sent) {
                return {
                    method: 'push',
                    requestId,
                    deviceCount
                };
            }
        }

        // Default to OTP if no trusted devices or push failed
        return { method: 'otp' };
    }
}
