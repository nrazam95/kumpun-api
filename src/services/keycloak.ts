import { Env, KeycloakTokenPayload, KeycloakJwk } from '../types/env';

/**
 * Keycloak Authentication Service
 * 
 * This service handles JWT validation against a Keycloak server.
 * It supports RS256 (RSA) signed tokens which is Keycloak's default.
 * 
 * SETUP REQUIRED:
 * 1. Deploy Keycloak server
 * 2. Create realm (e.g., "volkstech")
 * 3. Create clients:
 *    - "volkstech-admin-dashboard" (public client for admin SPA)
 *    - "kumpun-app" (public client for mobile app)
 * 4. Set environment variables in wrangler.jsonc
 */

// Cache for JWKS (JSON Web Key Set) - refreshed every 5 minutes
let jwksCache: { keys: KeycloakJwk[]; fetchedAt: number } | null = null;
const JWKS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Fetch public keys from Keycloak's JWKS endpoint
 */
async function getPublicKeys(env: Env): Promise<KeycloakJwk[]> {
    // Check cache
    if (jwksCache && Date.now() - jwksCache.fetchedAt < JWKS_CACHE_TTL_MS) {
        return jwksCache.keys;
    }

    const jwksUrl = `${env.KEYCLOAK_URL}/realms/${env.KEYCLOAK_REALM}/protocol/openid-connect/certs`;

    const response = await fetch(jwksUrl, {
        headers: { 'Accept': 'application/json' },
    });

    if (!response.ok) {
        throw new Error(`Failed to fetch JWKS from Keycloak: ${response.status}`);
    }

    const jwks = await response.json() as { keys: KeycloakJwk[] };

    // Update cache
    jwksCache = {
        keys: jwks.keys,
        fetchedAt: Date.now(),
    };

    return jwks.keys;
}

/**
 * Find the correct public key by key ID (kid)
 */
async function findPublicKey(kid: string, env: Env): Promise<CryptoKey | null> {
    const keys = await getPublicKeys(env);

    const jwk = keys.find((key) => key.kid === kid);
    if (!jwk) {
        return null;
    }

    // Import the JWK as a CryptoKey for verification
    return crypto.subtle.importKey(
        'jwk',
        jwk,
        {
            name: 'RSASSA-PKCS1-v1_5',
            hash: 'SHA-256',
        },
        false,
        ['verify']
    );
}

/**
 * Decode JWT header without verification
 */
function decodeJwtHeader(token: string): { kid?: string; alg?: string } | null {
    try {
        const [headerB64] = token.split('.');
        if (!headerB64) return null;

        const headerJson = atob(headerB64.replace(/-/g, '+').replace(/_/g, '/'));
        return JSON.parse(headerJson);
    } catch {
        return null;
    }
}

/**
 * Decode JWT payload without verification
 */
function decodeJwtPayload(token: string): KeycloakTokenPayload | null {
    try {
        const [, payloadB64] = token.split('.');
        if (!payloadB64) return null;

        const payloadJson = atob(payloadB64.replace(/-/g, '+').replace(/_/g, '/'));
        return JSON.parse(payloadJson);
    } catch {
        return null;
    }
}

/**
 * Verify Keycloak JWT token signature
 */
async function verifySignature(
    token: string,
    publicKey: CryptoKey
): Promise<boolean> {
    const [headerB64, payloadB64, signatureB64] = token.split('.');

    if (!headerB64 || !payloadB64 || !signatureB64) {
        return false;
    }

    const encoder = new TextEncoder();
    const data = encoder.encode(`${headerB64}.${payloadB64}`);

    // Convert base64url signature to ArrayBuffer
    const signatureStr = signatureB64.replace(/-/g, '+').replace(/_/g, '/');
    const signaturePadded = signatureStr + '='.repeat((4 - signatureStr.length % 4) % 4);
    const signatureBytes = Uint8Array.from(atob(signaturePadded), c => c.charCodeAt(0));

    return crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        publicKey,
        signatureBytes,
        data
    );
}

/**
 * Validate Keycloak access token
 * 
 * @param token - Bearer token from Authorization header
 * @param env - Environment with Keycloak configuration
 * @param options - Validation options
 * @returns Decoded token payload if valid, null otherwise
 */
export async function validateKeycloakToken(
    token: string,
    env: Env,
    options?: {
        requiredRoles?: string[];
        requiredClientId?: string;
    }
): Promise<KeycloakTokenPayload | null> {
    try {
        // Check if Keycloak is configured
        if (!env.KEYCLOAK_URL || !env.KEYCLOAK_REALM) {
            console.warn('Keycloak not configured, skipping validation');
            return null;
        }

        // Decode header to get key ID
        const header = decodeJwtHeader(token);
        if (!header?.kid) {
            console.error('Token missing kid in header');
            return null;
        }

        // Get public key
        const publicKey = await findPublicKey(header.kid, env);
        if (!publicKey) {
            console.error(`Public key not found for kid: ${header.kid}`);
            return null;
        }

        // Verify signature
        const isValid = await verifySignature(token, publicKey);
        if (!isValid) {
            console.error('Token signature verification failed');
            return null;
        }

        // Decode payload
        const payload = decodeJwtPayload(token);
        if (!payload) {
            console.error('Failed to decode token payload');
            return null;
        }

        // Validate expiration
        const now = Math.floor(Date.now() / 1000);
        if (payload.exp && payload.exp < now) {
            console.error('Token expired');
            return null;
        }

        // Validate not-before
        if (payload.nbf && payload.nbf > now) {
            console.error('Token not yet valid');
            return null;
        }

        // Validate issuer
        const expectedIssuer = `${env.KEYCLOAK_URL}/realms/${env.KEYCLOAK_REALM}`;
        if (payload.iss !== expectedIssuer) {
            console.error(`Invalid issuer: ${payload.iss}, expected: ${expectedIssuer}`);
            return null;
        }

        // Validate audience/client if specified
        if (options?.requiredClientId) {
            const validAudience =
                payload.azp === options.requiredClientId ||
                (Array.isArray(payload.aud) && payload.aud.includes(options.requiredClientId)) ||
                payload.aud === options.requiredClientId;

            if (!validAudience) {
                console.error(`Token not intended for client: ${options.requiredClientId}`);
                return null;
            }
        }

        // Validate required roles if specified
        if (options?.requiredRoles && options.requiredRoles.length > 0) {
            const userRoles = extractRoles(payload, options.requiredClientId);
            const hasRequiredRole = options.requiredRoles.some(role =>
                userRoles.includes(role)
            );

            if (!hasRequiredRole) {
                console.error(`User missing required roles: ${options.requiredRoles.join(', ')}`);
                return null;
            }
        }

        return payload;
    } catch (error) {
        console.error('Keycloak token validation error:', error);
        return null;
    }
}

/**
 * Extract roles from Keycloak token
 * 
 * Keycloak can include roles in multiple places:
 * - realm_access.roles: Realm-level roles
 * - resource_access[client_id].roles: Client-specific roles
 */
export function extractRoles(
    payload: KeycloakTokenPayload,
    clientId?: string
): string[] {
    const roles: string[] = [];

    // Realm roles
    if (payload.realm_access?.roles) {
        roles.push(...payload.realm_access.roles);
    }

    // Client-specific roles
    if (clientId && payload.resource_access?.[clientId]?.roles) {
        roles.push(...payload.resource_access[clientId].roles);
    }

    // Also check if there's a generic "account" client
    if (payload.resource_access?.account?.roles) {
        roles.push(...payload.resource_access.account.roles);
    }

    return roles;
}

/**
 * Check if user has a specific role
 */
export function hasRole(
    payload: KeycloakTokenPayload,
    role: string,
    clientId?: string
): boolean {
    const roles = extractRoles(payload, clientId);
    return roles.includes(role);
}

/**
 * Check if user has any of the specified roles
 */
export function hasAnyRole(
    payload: KeycloakTokenPayload,
    roles: string[],
    clientId?: string
): boolean {
    const userRoles = extractRoles(payload, clientId);
    return roles.some(role => userRoles.includes(role));
}

/**
 * Check if user has all of the specified roles
 */
export function hasAllRoles(
    payload: KeycloakTokenPayload,
    roles: string[],
    clientId?: string
): boolean {
    const userRoles = extractRoles(payload, clientId);
    return roles.every(role => userRoles.includes(role));
}

/**
 * Get user info from Keycloak userinfo endpoint
 * 
 * Use this when you need additional user details not in the token
 */
export async function getUserInfo(
    token: string,
    env: Env
): Promise<Record<string, unknown> | null> {
    if (!env.KEYCLOAK_URL || !env.KEYCLOAK_REALM) {
        return null;
    }

    const userinfoUrl = `${env.KEYCLOAK_URL}/realms/${env.KEYCLOAK_REALM}/protocol/openid-connect/userinfo`;

    const response = await fetch(userinfoUrl, {
        headers: {
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/json',
        },
    });

    if (!response.ok) {
        return null;
    }

    return response.json() as Promise<Record<string, unknown>>;
}

/**
 * Introspect token using Keycloak's token introspection endpoint
 * 
 * This is more reliable but requires client credentials
 */
export async function introspectToken(
    token: string,
    env: Env
): Promise<{ active: boolean;[key: string]: unknown } | null> {
    if (!env.KEYCLOAK_URL || !env.KEYCLOAK_REALM || !env.KEYCLOAK_CLIENT_SECRET) {
        return null;
    }

    const introspectUrl = `${env.KEYCLOAK_URL}/realms/${env.KEYCLOAK_REALM}/protocol/openid-connect/token/introspect`;

    const response = await fetch(introspectUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
            token,
            client_id: env.KEYCLOAK_ADMIN_CLIENT_ID || 'volkstech-api',
            client_secret: env.KEYCLOAK_CLIENT_SECRET,
        }),
    });

    if (!response.ok) {
        return null;
    }

    return response.json() as Promise<{ active: boolean;[key: string]: unknown }>;
}
