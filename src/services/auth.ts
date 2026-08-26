import { Env } from '../types/env';

export interface GoogleUserInfo {
    sub: string;
    email: string;
    email_verified: boolean;
    name: string;
    picture: string;
}

/**
 * Verify Google ID Token
 */
export async function verifyGoogleToken(idToken: string): Promise<GoogleUserInfo | null> {
    try {
        const response = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${idToken}`);
        if (!response.ok) return null;

        const data = await response.json() as GoogleUserInfo;
        return data;
    } catch (error) {
        console.error('Google token verification error:', error);
        return null;
    }
}

/**
 * Verify Apple ID Token
 * Note: Apple requires a more complex JWT verification with their public keys.
 * For this implementation, we will mock the verification or use a simplified version.
 */
export async function verifyAppleToken(idToken: string): Promise<{ sub: string; email?: string } | null> {
    // Simplified verification or placeholder for now
    // Real implementation would use something like `jose` or `apple-signin-auth`
    // but we want to avoid heavy dependencies on Workers.
    try {
        const parts = idToken.split('.');
        if (parts.length !== 3) return null;

        const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));

        // In production, you MUST verify the signature against Apple's JWKs
        // and check the 'iss', 'aud', and 'exp' claims.

        return {
            sub: payload.sub,
            email: payload.email,
        };
    } catch (error) {
        console.error('Apple token verification error:', error);
        return null;
    }
}

/**
 * Generate User JWT
 */
export async function generateUserToken(userId: string, env: Env): Promise<string> {
    const payload = {
        sub: userId,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + (30 * 24 * 60 * 60), // 30 days
    };

    const header = { alg: 'HS256', typ: 'JWT' };

    const encoder = new TextEncoder();
    const headerBase64 = btoa(JSON.stringify(header)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const payloadBase64 = btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

    const data = encoder.encode(`${headerBase64}.${payloadBase64}`);
    const key = await crypto.subtle.importKey(
        'raw',
        encoder.encode(env.USER_JWT_SECRET),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
    );

    const signature = await crypto.subtle.sign('HMAC', key, data);
    const signatureBase64 = btoa(String.fromCharCode(...new Uint8Array(signature)))
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

    return `${headerBase64}.${payloadBase64}.${signatureBase64}`;
}
