import { Env } from '../types/env';
import {
    successResponse,
    errorResponse,
    notFoundResponse,
    unauthorizedResponse,
    forbiddenResponse
} from '../utils/response';
import { authenticateUser } from '../utils/auth';
import { deleteUser, getTrustedDevices, getUserById } from '../repositories/userRepository';
import { VerificationService } from '../services/verificationService';
import { ApprovalService } from '../services/approval';

/**
 * Handle user account routes (Deletion, etc.)
 */
export async function handleUserAccountRoutes(
    request: Request,
    env: Env,
    path: string
): Promise<Response> {
    const user = await authenticateUser(request, env);
    if (!user) {
        return unauthorizedResponse('Authentication required');
    }

    const userId = user.kumpunUserId || user.volkstechUserId || user.id;

    // POST /api/user/account/delete/request
    if (path === '/account/delete/request' && request.method === 'POST') {
        return handleAccountDeletionRequest(env, userId);
    }

    // POST /api/user/account/delete/confirm
    if (path === '/account/delete/confirm' && request.method === 'POST') {
        return handleAccountDeletionConfirm(request, env, userId);
    }

    // GET /api/user/account/profile
    if (path === '/account/profile' && request.method === 'GET') {
        return handleGetProfile(env, userId);
    }

    return notFoundResponse('Endpoint');
}

/**
 * Request account deletion - Triggers push verification
 */
async function handleAccountDeletionRequest(
    env: Env,
    userId: string
): Promise<Response> {
    try {
        // 1. Verify user has a trusted device
        const trustedDevices = await getTrustedDevices(env.DB, userId);
        if (trustedDevices.length === 0) {
            return forbiddenResponse('A trusted device is required to perform account deletion for security reasons.');
        }

        // 2. Start verification (Push)
        const verificationService = new VerificationService(env);
        const result = await verificationService.startVerification(userId, 'ACCOUNT_DELETION');

        if (result.method !== 'push') {
            return errorResponse('Failed to send push verification. Please ensure your trusted device is online.');
        }

        return successResponse({
            requestId: result.requestId,
            expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString()
        }, 'Account deletion request initiated. Please approve on your trusted device.');
    } catch (error) {
        console.error('Account deletion request error:', error);
        return errorResponse('Internal server error', 500);
    }
}

/**
 * Confirm account deletion - Finalizes the deletion after approval
 */
async function handleAccountDeletionConfirm(
    request: Request,
    env: Env,
    userId: string
): Promise<Response> {
    try {
        const { requestId } = await request.json() as { requestId: string };
        if (!requestId) return errorResponse('requestId is required');

        // 1. Verify approval status in KV
        const approvalService = new ApprovalService(env);
        const approval = await approvalService.getApproval(requestId);

        if (!approval || approval.userId !== userId || approval.action !== 'ACCOUNT_DELETION') {
            return notFoundResponse('Valid deletion request');
        }

        if (approval.status !== 'approved') {
            return errorResponse(`Request is in status: ${approval.status}. Please approve on your trusted device first.`, 400);
        }

        // 2. Execute deletion
        const success = await deleteUser(env.DB, userId);

        if (!success) {
            return errorResponse('Failed to delete user data', 500);
        }

        return successResponse(null, 'Your account and all associated data have been permanently deleted.');
    } catch (error) {
        console.error('Account deletion confirm error:', error);
        return errorResponse('Internal server error', 500);
    }
}

/**
 * Get user profile and account details including trusted device info
 */
async function handleGetProfile(
    env: Env,
    userId: string
): Promise<Response> {
    try {
        // 1. Get user data
        const user = await getUserById(env.DB, userId);
        if (!user) return notFoundResponse('User');

        // 2. Get trusted device info
        const trustedDevices = await getTrustedDevices(env.DB, userId);
        const trustedDevice = trustedDevices.length > 0 ? {
            id: trustedDevices[0].id,
            deviceName: trustedDevices[0].device_name,
            deviceType: trustedDevices[0].device_type,
            trustedAt: trustedDevices[0].trusted_at,
            lastActiveAt: trustedDevices[0].last_trusted_active_at,
            metadata: trustedDevices[0].device_metadata ? JSON.parse(trustedDevices[0].device_metadata) : null
        } : null;

        return successResponse({
            user: {
                id: user.id,
                email: user.email,
                phone: user.phone,
                name: user.name,
                avatarUrl: user.avatar_url,
                isVerified: user.is_verified === 1,
                isActive: user.is_active === 1,
                createdAt: user.created_at
            },
            security: {
                hasTrustedDevice: !!trustedDevice,
                trustedDevice
            }
        });
    } catch (error) {
        console.error('Get profile error:', error);
        return errorResponse('Internal server error', 500);
    }
}
