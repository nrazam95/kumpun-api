import { Env } from '../types/env';
import { ApprovalRequest } from '../types/approval';

const APPROVAL_PREFIX = 'approval:';
const DEFAULT_EXPIRY_SECONDS = 300; // 5 minutes

export class ApprovalService {
    private env: Env;

    constructor(env: Env) {
        this.env = env;
    }

    private get cache(): KVNamespace | undefined {
        return this.env.CACHE;
    }

    /**
     * Create a new approval request in KV
     */
    async createApproval(
        userId: string,
        action: string,
        payload?: any,
        expirySeconds: number = DEFAULT_EXPIRY_SECONDS
    ): Promise<string> {
        if (!this.cache) {
            throw new Error('KV Cache not enabled');
        }

        const requestId = crypto.randomUUID();
        const now = Math.floor(Date.now() / 1000);

        const request: ApprovalRequest = {
            userId,
            action,
            status: 'pending',
            payload,
            timestamp: now,
            expires_at: now + expirySeconds
        };

        await this.cache.put(
            `${APPROVAL_PREFIX}${requestId}`,
            JSON.stringify(request),
            { expirationTtl: expirySeconds }
        );

        return requestId;
    }

    /**
     * Get approval request status from KV
     */
    async getApproval(requestId: string): Promise<ApprovalRequest | null> {
        if (!this.cache) return null;

        const data = await this.cache.get(`${APPROVAL_PREFIX}${requestId}`);
        if (!data) return null;

        return JSON.parse(data) as ApprovalRequest;
    }

    /**
     * Resolve (Approve/Deny) an approval request
     */
    async resolveApproval(
        requestId: string,
        status: 'approved' | 'denied',
        userId: string
    ): Promise<boolean> {
        if (!this.cache) return false;

        const request = await this.getApproval(requestId);
        if (!request) return false;

        // Security check: Ensure the resolver is the correct user
        if (request.userId !== userId) {
            throw new Error('Unauthorized resolution');
        }

        if (request.status !== 'pending') {
            throw new Error('Request already resolved or expired');
        }

        request.status = status;

        // Keep the resolved status for a short time so the polling client can see it
        await this.cache.put(
            `${APPROVAL_PREFIX}${requestId}`,
            JSON.stringify(request),
            { expirationTtl: 60 } // Keep for 1 minute after resolution
        );

        return true;
    }
}
