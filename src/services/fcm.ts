import { Env, FcmMessage } from '../types/env';

interface FcmResult {
    success: boolean;
    messageId?: string;
    error?: string;
}

interface BatchFcmResult {
    successCount: number;
    failureCount: number;
    results: Array<{
        token: string;
        success: boolean;
        messageId?: string;
        error?: string;
    }>;
}

// Get OAuth 2.0 access token for FCM
// Implements Google Service Account authentication flow manually
// to avoid heavy dependencies like googleapis in Cloudflare Workers
async function getAccessToken(env: Env): Promise<string> {
    // Debug: Log what credentials are available
    // console.log('=== FCM Auth Debug ===');
    // console.log('FIREBASE_CLIENT_EMAIL:', env.FIREBASE_CLIENT_EMAIL ? '✅ SET' : '❌ MISSING');
    // console.log('FIREBASE_PRIVATE_KEY:', env.FIREBASE_PRIVATE_KEY ? `✅ SET (${env.FIREBASE_PRIVATE_KEY.length} chars)` : '❌ MISSING');
    // console.log('FCM_PROJECT_ID:', env.FCM_PROJECT_ID ? `✅ SET (${env.FCM_PROJECT_ID})` : '❌ MISSING');
    // console.log('======================');

    // 1. Check for valid credentials
    if (!env.FIREBASE_CLIENT_EMAIL || !env.FIREBASE_PRIVATE_KEY) {
        throw new Error('Missing Firebase Service Account credentials (FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY)');
    }

    if (!env.FCM_PROJECT_ID) {
        throw new Error('Missing FCM_PROJECT_ID');
    }

    try {
        // 2. Prepare Private Key
        // Replace literal \n with actual newlines and remove headers if present
        let pemKey = env.FIREBASE_PRIVATE_KEY;

        // Handle both literal '\n' strings and actual newlines
        pemKey = pemKey.replace(/\\n/g, '\n');
        pemKey = pemKey.replace(/-----BEGIN PRIVATE KEY-----/g, '');
        pemKey = pemKey.replace(/-----END PRIVATE KEY-----/g, '');
        pemKey = pemKey.replace(/[\r\n\s]/g, ''); // Remove all whitespace/newlines

        // Decode Base64 to ArrayBuffer
        const binaryKey = Uint8Array.from(atob(pemKey), c => c.charCodeAt(0));

        // Import Key
        const key = await crypto.subtle.importKey(
            'pkcs8',
            binaryKey,
            {
                name: 'RSASSA-PKCS1-v1_5',
                hash: 'SHA-256',
            },
            false,
            ['sign']
        );

        // 3. Create JWT Header
        const header = {
            alg: 'RS256',
            typ: 'JWT',
        };

        // 4. Create JWT Claims
        const now = Math.floor(Date.now() / 1000);
        const claims = {
            iss: env.FIREBASE_CLIENT_EMAIL,
            scope: 'https://www.googleapis.com/auth/firebase.messaging',
            aud: 'https://oauth2.googleapis.com/token',
            exp: now + 3600, // 1 hour expiration
            iat: now,
        };

        // Helper: Base64URL encode (not regular Base64!)
        const base64UrlEncode = (str: string): string => {
            return btoa(str)
                .replace(/\+/g, '-')
                .replace(/\//g, '_')
                .replace(/=+$/, '');
        };

        // 5. Sign JWT (all parts must be Base64URL encoded)
        const encodedHeader = base64UrlEncode(JSON.stringify(header));
        const encodedClaims = base64UrlEncode(JSON.stringify(claims));
        const signatureInput = `${encodedHeader}.${encodedClaims}`;

        const signatureData = new TextEncoder().encode(signatureInput);
        const signature = await crypto.subtle.sign(
            'RSASSA-PKCS1-v1_5',
            key,
            signatureData
        );

        // Base64Url encode the signature
        const encodedSignature = base64UrlEncode(
            String.fromCharCode(...new Uint8Array(signature))
        );

        const jwt = `${encodedHeader}.${encodedClaims}.${encodedSignature}`;
        console.log('JWT generated, length:', jwt.length);

        // 6. Exchange JWT for Access Token
        console.log('Exchanging JWT for access token...');
        const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams({
                grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                assertion: jwt,
            }),
        });

        const tokenResponseBody = await tokenResponse.text();
        console.log('Token response status:', tokenResponse.status);
        console.log('Token response body:', tokenResponseBody);

        if (!tokenResponse.ok) {
            console.error('OAuth token error:', tokenResponseBody);
            throw new Error(`Failed to get access token: ${tokenResponseBody}`);
        }

        const tokenData = JSON.parse(tokenResponseBody) as { access_token: string };
        console.log('Access token obtained, length:', tokenData.access_token?.length);
        return tokenData.access_token;

    } catch (error) {
        console.error('Error generating FCM access token:', error);
        throw error;
    }
}

// Send single FCM notification
export async function sendFcmNotification(
    token: string,
    title: string,
    body: string,
    env: Env,
    options?: {
        imageUrl?: string;
        data?: Record<string, string>;
    }
): Promise<FcmResult> {
    try {
        const accessToken = await getAccessToken(env);
        // console.log('=== FCM Auth Debug ===');
        // console.log('Access Token:', accessToken);
        // console.log('======================');

        const message: FcmMessage = {
            message: {
                token,
                notification: {
                    title,
                    body,
                    image: options?.imageUrl,
                },
                data: options?.data,
                android: {
                    priority: 'high',
                    notification: {
                        channel_id: 'kumpun_notifications',
                    },
                },
                apns: {
                    headers: {
                        'apns-priority': '10',
                    },
                    payload: {
                        aps: {
                            sound: 'default',
                        },
                    },
                },
            },
        };

        const fcmUrl = `https://fcm.googleapis.com/v1/projects/${env.FCM_PROJECT_ID}/messages:send`;
        const authHeader = `Bearer ${accessToken}`;

        // console.log('=== FCM Request Debug ===');
        // console.log('URL:', fcmUrl);
        // console.log('Auth header length:', authHeader.length);
        // console.log('Auth header starts with:', authHeader.substring(0, 20) + '...');
        // console.log('Message:', JSON.stringify(message, null, 2));
        // console.log('=========================');

        const response = await fetch(
            fcmUrl,
            {
                method: 'POST',
                headers: {
                    Authorization: authHeader,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(message),
            }
        );

        // Console log response from FCM
        const responseClone = response.clone();
        const responseBody = await responseClone.text();
        // console.log('=== FCM Response Debug ===');
        // console.log('Status:', response.status, response.statusText);
        // console.log('Body:', responseBody);
        // console.log('==========================');

        if (!response.ok) {
            const errorData = JSON.parse(responseBody) as { error?: { message?: string } };
            return {
                success: false,
                error: errorData.error?.message || `HTTP ${response.status}`,
            };
        }

        const result = await response.json() as { name?: string };
        return {
            success: true,
            messageId: result.name,
        };
    } catch (error) {
        console.log('=== FCM Auth Debug ===');
        console.log(error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Unknown error',
        };
    }
}

// Send batch FCM notifications (optimized for multiple tokens)
// Processes in parallel with concurrency limit to save CPU time
export async function sendBatchFcmNotifications(
    tokens: string[],
    title: string,
    body: string,
    env: Env,
    options?: {
        imageUrl?: string;
        data?: Record<string, string>;
        concurrencyLimit?: number;
    }
): Promise<BatchFcmResult> {
    const concurrencyLimit = options?.concurrencyLimit || 10;
    const results: BatchFcmResult['results'] = [];
    let successCount = 0;
    let failureCount = 0;

    // Process tokens in batches to avoid overwhelming the API
    for (let i = 0; i < tokens.length; i += concurrencyLimit) {
        const batch = tokens.slice(i, i + concurrencyLimit);

        const batchPromises = batch.map(async (token) => {
            const result = await sendFcmNotification(
                token,
                title,
                body,
                env,
                options
            );

            return {
                token,
                ...result,
            };
        });

        const batchResults = await Promise.all(batchPromises);

        for (const result of batchResults) {
            results.push(result);
            if (result.success) {
                successCount++;
            } else {
                failureCount++;
            }
        }
    }

    return {
        successCount,
        failureCount,
        results,
    };
}

// Check if FCM token is valid (by attempting a dry-run send)
export async function validateFcmToken(
    token: string,
    env: Env
): Promise<boolean> {
    try {
        const accessToken = await getAccessToken(env);

        const message: FcmMessage = {
            message: {
                token,
                notification: {
                    title: 'Validation',
                    body: 'Token validation',
                },
            },
        };

        const response = await fetch(
            `https://fcm.googleapis.com/v1/projects/${env.FCM_PROJECT_ID}/messages:send?validate_only=true`,
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(message),
            }
        );

        return response.ok;
    } catch {
        return false;
    }
}
