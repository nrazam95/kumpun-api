import { Env } from '../types/env';
import { getTrustedDevices } from '../repositories/userRepository';
import { sendBatchFcmNotifications } from './fcm';

export class NotificationService {
    private env: Env;

    constructor(env: Env) {
        this.env = env;
    }

    /**
     * Send an approval notification to all trusted devices of a user
     */
    async sendApprovalNotification(
        userId: string,
        requestId: string,
        action: string
    ): Promise<{ sent: boolean; deviceCount: number }> {
        // 1. Get trusted devices for the user
        const devices = await getTrustedDevices(this.env.DB, userId);

        if (devices.length === 0) {
            return { sent: false, deviceCount: 0 };
        }

        const tokens = devices.map(d => d.fcm_token);

        // 2. Send high-priority FCM data message
        const result = await sendBatchFcmNotifications(
            tokens,
            'Security Approval Required',
            `New approval request for ${action.replace(/_/g, ' ').toLowerCase()}`,
            this.env,
            {
                data: {
                    type: 'APPROVAL_REQUIRED',
                    requestId: requestId,
                    action: action,
                }
            }
        );

        return {
            sent: result.successCount > 0,
            deviceCount: devices.length
        };
    }
}
