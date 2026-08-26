import { Env } from '../types/env';
import { TrustDeviceRequest } from '../types/approval';
import {
    successResponse,
    errorResponse,
    notFoundResponse,
    unauthorizedResponse,
    forbiddenResponse
} from '../utils/response';
import { authenticateUser } from '../utils/auth';
import {
    trustUserDevice,
    untrustUserDevice,
    getDeviceByToken
} from '../repositories/userRepository';
import { ApprovalService } from '../services/approval';

/**
 * Handle user device and approval routes
 */
export async function handleUserDeviceRoutes(
    request: Request,
    env: Env,
    path: string
): Promise<Response> {
    // All these routes require user authentication
    const user = await authenticateUser(request, env);
    if (!user) {
        return unauthorizedResponse('Authentication required');
    }

    // Resolve userId - use kumpunUserId if available, otherwise volkstechUserId
    const userId = user.kumpunUserId || user.volkstechUserId || user.id;

    // POST /api/user/device/trust
    if (path === '/device/trust' && request.method === 'POST') {
        return handleTrustDevice(request, env, userId);
    }

    // POST /api/user/device/untrust
    if (path === '/device/untrust' && request.method === 'POST') {
        return handleUntrustDevice(request, env, userId);
    }

    // GET /api/user/approval/status/:id
    if (path.startsWith('/approval/status/') && request.method === 'GET') {
        const requestId = path.split('/').pop() || '';
        return handleGetApprovalStatus(env, requestId);
    }

    // POST /api/user/approval/resolve
    if (path === '/approval/resolve' && request.method === 'POST') {
        return handleResolveApproval(request, env, userId);
    }

    return notFoundResponse('Endpoint');
}

/**
 * Trust a device
 */
async function handleTrustDevice(
    request: Request,
    env: Env,
    userId: string
): Promise<Response> {
    try {
        const body = await request.json() as TrustDeviceRequest;

        if (!body.fcm_token) {
            return errorResponse('fcm_token is required');
        }

        // 1. Verify device exists and belongs to user
        const device = await getDeviceByToken(env.DB, body.fcm_token);
        if (!device || device.user_id !== userId) {
            return forbiddenResponse('Device not registered to this user');
        }

        // 2. Update trust status
        const updated = await trustUserDevice(
            env.DB,
            userId,
            body.fcm_token,
            body.device_info || {}
        );

        if (!updated) {
            return errorResponse('Failed to trust device');
        }

        return successResponse(updated, 'Device trusted successfully');
    } catch (error) {
        console.error('Error trusting device:', error);
        return errorResponse('Internal server error', 500);
    }
}

/**
 * Untrust a device
 */
async function handleUntrustDevice(
    request: Request,
    env: Env,
    userId: string
): Promise<Response> {
    try {
        const body = await request.json() as { fcm_token: string };

        if (!body.fcm_token) {
            return errorResponse('fcm_token is required');
        }

        const success = await untrustUserDevice(env.DB, userId, body.fcm_token);

        if (!success) {
            return notFoundResponse('Device or trust record');
        }

        return successResponse(null, 'Device trust revoked');
    } catch (error) {
        console.error('Error untrusting device:', error);
        return errorResponse('Internal server error', 500);
    }
}

/**
 * Check approval status
 */
async function handleGetApprovalStatus(
    env: Env,
    requestId: string
): Promise<Response> {
    try {
        const approvalService = new ApprovalService(env);
        const approval = await approvalService.getApproval(requestId);

        if (!approval) {
            return notFoundResponse('Approval request');
        }

        // Check if expired
        const now = Math.floor(Date.now() / 1000);
        if (approval.status === 'pending' && now > approval.expires_at) {
            approval.status = 'expired';
        }

        return successResponse({
            id: requestId,
            status: approval.status,
            action: approval.action,
            timestamp: approval.timestamp
        });
    } catch (error) {
        console.error('Error getting approval status:', error);
        return errorResponse('Internal server error', 500);
    }
}

/**
 * Resolve an approval request
 */
async function handleResolveApproval(
    request: Request,
    env: Env,
    userId: string
): Promise<Response> {
    try {
        const body = await request.json() as {
            requestId: string;
            status: 'approved' | 'denied';
            fcm_token: string;
        };

        if (!body.requestId || !body.status || !body.fcm_token) {
            return errorResponse('requestId, status, and fcm_token are required');
        }

        // 1. Verify this device is actually trusted
        const device = await getDeviceByToken(env.DB, body.fcm_token);
        if (!device || device.user_id !== userId || device.is_trusted !== 1) {
            return forbiddenResponse('Only trusted devices can resolve approvals');
        }

        // 2. Resolve in KV
        const approvalService = new ApprovalService(env);
        const success = await approvalService.resolveApproval(
            body.requestId,
            body.status,
            userId
        );

        if (!success) {
            return errorResponse('Approval request not found, expired, or already resolved');
        }

        // 3. Update last active trust timestamp
        await env.DB
            .prepare('UPDATE kumpun_user_devices SET last_trusted_active_at = datetime("now") WHERE id = ?')
            .bind(device.id)
            .run();

        return successResponse(null, `Approval ${body.status}`);
    } catch (error) {
        console.error('Error resolving approval:', error);
        return errorResponse(
            error instanceof Error ? error.message : 'Internal server error',
            500
        );
    }
}
