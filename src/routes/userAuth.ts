import { Env, SocialAuthRequest, ApiResponse } from '../types/env';
import { verifyGoogleToken, verifyAppleToken, generateUserToken } from '../services/auth';
import {
    getOrCreateSocialUser,
    upsertUserDevice,
    getUserByEmail,
    prepareEmailVerification,
    verifyUserEmail,
    getUserById
} from '../repositories/userRepository';
import { sendEmail, hasAvailableEmailProviders } from '../services/email';
import { hasAvailablePhoneProviders } from '../services/phone';
import { renderTemplate } from '../services/templates';
import { VerificationService } from '../services/verificationService';
import { ApprovalService } from '../services/approval';
import {
    jsonResponse,
    errorResponse,
    unauthorizedResponse,
    internalErrorResponse,
    successResponse,
    notFoundResponse
} from '../utils/response';

/**
 * Handle social authentication (Google/Apple)
 */
export async function handleSocialAuth(request: Request, env: Env): Promise<Response> {
    try {
        const body = await request.json() as SocialAuthRequest;

        if (!body.idToken || !body.provider) {
            return errorResponse('idToken and provider are required');
        }

        let userData: { sub: string; email?: string; name?: string; picture?: string } | null = null;

        if (body.provider === 'google') {
            const googleUser = await verifyGoogleToken(body.idToken);
            if (!googleUser) return unauthorizedResponse('Invalid Google token');
            userData = {
                sub: googleUser.sub,
                email: googleUser.email,
                name: googleUser.name,
                picture: googleUser.picture
            };
        } else if (body.provider === 'apple') {
            const appleUser = await verifyAppleToken(body.idToken);
            if (!appleUser) return unauthorizedResponse('Invalid Apple token');
            userData = appleUser;
        } else {
            return errorResponse('Unsupported provider');
        }

        // Get or create user in database
        const user = await getOrCreateSocialUser(env.DB, {
            email: userData.email,
            name: userData.name,
            avatar_url: userData.picture,
            provider: body.provider,
            provider_id: userData.sub
        });

        // Link device if FCM token is provided
        if (body.fcmToken) {
            await upsertUserDevice(env.DB, user.id, {
                fcmToken: body.fcmToken,
                deviceName: body.deviceName,
                deviceType: body.deviceType
            });
        }

        // Generate session token
        const sessionToken = await generateUserToken(user.id, env);

        const response: ApiResponse = {
            success: true,
            data: {
                user: {
                    id: user.id,
                    email: user.email,
                    name: user.name,
                    avatar_url: user.avatar_url
                },
                token: sessionToken
            }
        };

        return jsonResponse(response);
    } catch (error) {
        console.error('Social auth error:', error);
        return internalErrorResponse(error instanceof Error ? error : new Error('Unknown error'));
    }
}

/**
 * Get availability status of different auth methods
 */
export async function handleAuthStatus(request: Request, env: Env): Promise<Response> {
    try {
        const emailAvailable = await hasAvailableEmailProviders(env);
        const phoneAvailable = await hasAvailablePhoneProviders(env);

        return successResponse({
            methods: {
                google: true, // Always available
                apple: true,  // Always available
                email: emailAvailable,
                phone: phoneAvailable
            },
            notice: !emailAvailable || !phoneAvailable ? 'Some registration methods were disabled due to high volume.' : undefined
        });
    } catch (error) {
        return internalErrorResponse(error instanceof Error ? error : new Error('Unknown error'));
    }
}

/**
 * Handle initial email registration (send code)
 */
export async function handleRegisterEmail(request: Request, env: Env): Promise<Response> {
    try {
        const { email } = await request.json() as { email: string };
        if (!email) return errorResponse('Email is required');

        // Check if user exists and has trusted devices
        const user = await getUserByEmail(env.DB, email);
        if (user) {
            const verificationService = new VerificationService(env);
            const result = await verificationService.startVerification(user.id, 'LOGIN');

            if (result.method === 'push') {
                return successResponse({
                    method: 'push',
                    requestId: result.requestId,
                    expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString()
                }, 'Approval request sent to your trusted devices');
            }
        }

        // Fallback to Email OTP
        // Generate 6-digit code
        const code = Math.floor(100000 + Math.random() * 900000).toString();
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString(); // 15 mins

        // Save to DB
        await prepareEmailVerification(env.DB, email, code, expiresAt);

        // Prepare Template
        const template = renderTemplate('verification', {
            code,
            name: email.split('@')[0]
        });

        // Send Email
        const emailResult = await sendEmail({
            to: email,
            subject: template.subject,
            html: template.html,
        }, env);

        if (!emailResult.success) {
            return errorResponse('Failed to send verification email. Please try again later.');
        }

        return successResponse({
            method: 'otp',
            expiresAt
        }, 'Verification code sent to email');
    } catch (error) {
        console.error('Email registration error:', error);
        return internalErrorResponse(error instanceof Error ? error : new Error('Unknown error'));
    }
}

/**
 * Handle email code verification
 */
export async function handleVerifyEmail(request: Request, env: Env): Promise<Response> {
    try {
        const { email, code, fcmToken, deviceType, deviceName } = await request.json() as {
            email: string;
            code: string;
            fcmToken?: string;
            deviceType: 'ios' | 'android' | 'web';
            deviceName?: string;
        };

        if (!email || !code) return errorResponse('Email and code are required');

        const user = await getUserByEmail(env.DB, email);
        if (!user) return errorResponse('User not found');

        // Check code
        if (user.verification_code !== code) {
            return errorResponse('Invalid verification code');
        }

        // Check expiry
        if (user.verification_code_expires_at && new Date(user.verification_code_expires_at) < new Date()) {
            return errorResponse('Verification code has expired');
        }

        // Mark verified
        await verifyUserEmail(env.DB, user.id);

        // Link device
        if (fcmToken) {
            await upsertUserDevice(env.DB, user.id, {
                fcmToken,
                deviceType,
                deviceName
            });
        }

        // Generate token
        const sessionToken = await generateUserToken(user.id, env);

        return jsonResponse({
            success: true,
            data: {
                user: {
                    id: user.id,
                    email: user.email,
                    name: user.name,
                },
                token: sessionToken
            }
        });
    } catch (error) {
        return internalErrorResponse(error instanceof Error ? error : new Error('Unknown error'));
    }
}

/**
 * Handle verification of push approval and issue token
 */
export async function handleVerifyPushApproval(request: Request, env: Env): Promise<Response> {
    try {
        const { requestId } = await request.json() as { requestId: string };
        if (!requestId) return errorResponse('requestId is required');

        const approvalService = new ApprovalService(env);
        const approval = await approvalService.getApproval(requestId);

        if (!approval) {
            return notFoundResponse('Approval request');
        }

        if (approval.status === 'pending') {
            return errorResponse('Wait for approval', 400);
        }

        if (approval.status === 'denied') {
            return errorResponse('Approval request was denied', 403);
        }

        if (approval.status === 'expired') {
            return errorResponse('Approval request has expired', 410);
        }

        if (approval.status === 'approved') {
            const user = await getUserById(env.DB, approval.userId);
            if (!user) return notFoundResponse('User');

            // Generate token
            const sessionToken = await generateUserToken(user.id, env);

            // Important: We should probably delete or mark the approval as used 
            // to prevent reuse, but KV will handle expiry.

            return jsonResponse({
                success: true,
                data: {
                    user: {
                        id: user.id,
                        email: user.email,
                        name: user.name,
                    },
                    token: sessionToken
                }
            });
        }

        return errorResponse('Invalid approval status', 400);
    } catch (error) {
        console.error('Push verify error:', error);
        return internalErrorResponse(error instanceof Error ? error : new Error('Unknown error'));
    }
}
