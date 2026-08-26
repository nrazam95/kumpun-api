import { Env, RegisterFcmTokenRequest } from '../types/env';
import {
    successResponse,
    createdResponse,
    errorResponse,
    notFoundResponse,
    methodNotAllowedResponse,
} from '../utils/response';
import {
    upsertFcmToken,
    getFcmTokenByToken,
    deactivateFcmTokenByToken,
    getFcmTokenStats,
} from '../repositories/fcmTokenRepository';
import {
    handleSocialAuth,
    handleRegisterEmail,
    handleVerifyEmail,
    handleVerifyPushApproval,
    handleAuthStatus
} from './userAuth';
import { handleUserDeviceRoutes } from './userDevice';
import { handleUserAccountRoutes } from './userAccount';

// Route handler for user-facing API endpoints
export async function handleUserRoutes(
    request: Request,
    env: Env,
    path: string
): Promise<Response> {
    const url = new URL(request.url);
    const pathParts = path.split('/').filter(Boolean);

    // POST /api/user/fcm-token - Register/Update FCM token
    if (path === '/fcm-token' && request.method === 'POST') {
        return handleRegisterFcmToken(request, env);
    }

    // POST /api/user/auth/social - Social login/registration
    if (path === '/auth/social' && request.method === 'POST') {
        return handleSocialAuth(request, env);
    }

    // GET /api/user/auth/status - Check available methods
    if (path === '/auth/status' && request.method === 'GET') {
        return handleAuthStatus(request, env);
    }

    // POST /api/user/auth/email/register - Send email code
    if (path === '/auth/email/register' && request.method === 'POST') {
        return handleRegisterEmail(request, env);
    }

    // POST /api/user/auth/email/verify - Verify email code
    if (path === '/auth/email/verify' && request.method === 'POST') {
        return handleVerifyEmail(request, env);
    }

    // POST /api/user/auth/approval/verify - Verify push approval status and get token
    if (path === '/auth/approval/verify' && request.method === 'POST') {
        return handleVerifyPushApproval(request, env);
    }

    // DELETE /api/user/fcm-token - Unregister FCM token
    if (path === '/fcm-token' && request.method === 'DELETE') {
        return handleUnregisterFcmToken(request, env);
    }

    // PUT /api/user/fcm-token/refresh - Refresh FCM token (called when token changes)
    if (path === '/fcm-token/refresh' && request.method === 'PUT') {
        return handleRefreshFcmToken(request, env);
    }

    // GET /api/user/fcm-token/status - Check if token is registered (lightweight)
    if (path === '/fcm-token/status' && request.method === 'GET') {
        return handleCheckFcmTokenStatus(request, env);
    }

    // Device Trust & Approvals
    if (path.startsWith('/device/') || path.startsWith('/approval/')) {
        return handleUserDeviceRoutes(request, env, path);
    }

    // Account Management (Deletion, etc)
    if (path.startsWith('/account/')) {
        return handleUserAccountRoutes(request, env, path);
    }

    return notFoundResponse('Endpoint');
}

// Register or update FCM token
// This is the main endpoint called when the app starts or token refreshes
async function handleRegisterFcmToken(
    request: Request,
    env: Env
): Promise<Response> {
    try {
        const body = await request.json() as RegisterFcmTokenRequest;

        if (!body.fcm_token || typeof body.fcm_token !== 'string') {
            return errorResponse('fcm_token is required and must be a string');
        }

        if (!body.device_type || !['ios', 'android', 'web'].includes(body.device_type)) {
            return errorResponse('device_type must be "ios", "android", or "web"');
        }

        const token = await upsertFcmToken(env.DB, {
            fcm_token: body.fcm_token,
            device_type: body.device_type,
            device_info: body.device_info,
            app_version: body.app_version,
        });

        // Return minimal response to save bandwidth
        return createdResponse(
            {
                id: token.id,
                expires_at: token.expires_at,
            },
            'FCM token registered successfully'
        );
    } catch (error) {
        console.error('Error registering FCM token:', error);
        return errorResponse(
            error instanceof Error ? error.message : 'Failed to register FCM token',
            500
        );
    }
}

// Unregister FCM token (when user opts out of notifications)
async function handleUnregisterFcmToken(
    request: Request,
    env: Env
): Promise<Response> {
    try {
        const body = await request.json() as { fcm_token: string };

        if (!body.fcm_token) {
            return errorResponse('fcm_token is required');
        }

        const deactivated = await deactivateFcmTokenByToken(env.DB, body.fcm_token);

        if (!deactivated) {
            return notFoundResponse('FCM token');
        }

        return successResponse(null, 'FCM token unregistered successfully');
    } catch (error) {
        console.error('Error unregistering FCM token:', error);
        return errorResponse(
            error instanceof Error ? error.message : 'Failed to unregister FCM token',
            500
        );
    }
}

// Refresh FCM token (when old token is invalidated and new one is generated)
// Optimization: Handles token rotation without creating duplicate entries
async function handleRefreshFcmToken(
    request: Request,
    env: Env
): Promise<Response> {
    try {
        const body = await request.json() as {
            old_fcm_token: string;
            new_fcm_token: string;
            device_type: 'ios' | 'android' | 'web';
            device_info?: Record<string, unknown>;
            app_version?: string;
        };

        if (!body.old_fcm_token || !body.new_fcm_token) {
            return errorResponse('old_fcm_token and new_fcm_token are required');
        }

        // Deactivate old token
        await deactivateFcmTokenByToken(env.DB, body.old_fcm_token);

        // Register new token
        const token = await upsertFcmToken(env.DB, {
            fcm_token: body.new_fcm_token,
            device_type: body.device_type || 'android',
            device_info: body.device_info,
            app_version: body.app_version,
        });

        return successResponse(
            {
                id: token.id,
                expires_at: token.expires_at,
            },
            'FCM token refreshed successfully'
        );
    } catch (error) {
        console.error('Error refreshing FCM token:', error);
        return errorResponse(
            error instanceof Error ? error.message : 'Failed to refresh FCM token',
            500
        );
    }
}

// Check if FCM token is registered and active
// Lightweight endpoint - just returns status, no heavy processing
async function handleCheckFcmTokenStatus(
    request: Request,
    env: Env
): Promise<Response> {
    try {
        const url = new URL(request.url);
        const fcmToken = url.searchParams.get('token');

        if (!fcmToken) {
            return errorResponse('token query parameter is required');
        }

        const token = await getFcmTokenByToken(env.DB, fcmToken);

        if (!token) {
            return successResponse({
                registered: false,
                active: false,
            });
        }

        const now = new Date();
        const expiresAt = new Date(token.expires_at);
        const isExpired = expiresAt <= now;

        return successResponse({
            registered: true,
            active: token.is_active === 1 && !isExpired,
            expires_at: token.expires_at,
            days_until_expiry: Math.ceil(
                (expiresAt.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
            ),
        });
    } catch (error) {
        console.error('Error checking FCM token status:', error);
        return errorResponse(
            error instanceof Error ? error.message : 'Failed to check FCM token status',
            500
        );
    }
}
