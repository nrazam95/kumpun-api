import { Env, AdminUser, KeycloakTokenPayload, AuthenticatedUser, mapKeycloakRoleToAdminRole } from '../types/env';
import { unauthorizedResponse, forbiddenResponse } from './response';
import { validateKeycloakToken, extractRoles } from '../services/keycloak';

// ============================================
// TOKEN PAYLOAD TYPES
// ============================================

/**
 * Legacy token payload (when using built-in auth)
 */
export interface LegacyTokenPayload {
    sub: string; // admin user id
    email: string;
    role: string;
    exp: number;
}

/**
 * Unified admin context returned by authentication
 */
export interface AdminContext {
    // User identifier
    sub: string;
    email: string;
    name?: string;

    // Role information
    role: 'super_admin' | 'admin' | 'moderator';

    // Auth source
    authSource: 'legacy' | 'keycloak';

    // Keycloak-specific (only when authSource is 'keycloak')
    keycloakPayload?: KeycloakTokenPayload;

    // Database IDs (when linked)
    adminUserId?: string;
    volkstechUserId?: string;
}

// ============================================
// TOKEN EXTRACTION
// ============================================

/**
 * Extract Bearer token from Authorization header
 */
export function extractBearerToken(request: Request): string | null {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return null;
    }
    return authHeader.slice(7);
}

// ============================================
// LEGACY AUTH (Built-in HMAC tokens)
// ============================================

/**
 * Verify and decode legacy admin token
 * Used when Keycloak is not configured
 */
export async function verifyLegacyToken(
    token: string,
    env: Env
): Promise<LegacyTokenPayload | null> {
    try {
        const [encodedPayload, signature] = token.split('.');

        if (!encodedPayload || !signature) {
            return null;
        }

        // Verify signature using HMAC
        const encoder = new TextEncoder();
        const key = await crypto.subtle.importKey(
            'raw',
            encoder.encode(env.ADMIN_JWT_SECRET),
            { name: 'HMAC', hash: 'SHA-256' },
            false,
            ['sign', 'verify']
        );

        const expectedSignature = await crypto.subtle.sign(
            'HMAC',
            key,
            encoder.encode(encodedPayload)
        );

        const expectedSigBase64 = btoa(
            String.fromCharCode(...new Uint8Array(expectedSignature))
        )
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/, '');

        if (signature !== expectedSigBase64) {
            return null;
        }

        // Decode payload
        const payloadJson = atob(
            encodedPayload.replace(/-/g, '+').replace(/_/g, '/')
        );
        const payload: LegacyTokenPayload = JSON.parse(payloadJson);

        // Check expiration
        if (payload.exp && Date.now() > payload.exp * 1000) {
            return null;
        }

        return payload;
    } catch (error) {
        console.error('Legacy token verification error:', error);
        return null;
    }
}

/**
 * Generate legacy admin token
 * Used when Keycloak is not configured
 */
export async function generateLegacyToken(
    admin: AdminUser,
    env: Env,
    expiresInHours = 24
): Promise<string> {
    const payload: LegacyTokenPayload = {
        sub: admin.id,
        email: admin.email,
        role: admin.role,
        exp: Math.floor(Date.now() / 1000) + expiresInHours * 3600,
    };

    const encoder = new TextEncoder();
    const payloadBase64 = btoa(JSON.stringify(payload))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');

    const key = await crypto.subtle.importKey(
        'raw',
        encoder.encode(env.ADMIN_JWT_SECRET),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
    );

    const signature = await crypto.subtle.sign(
        'HMAC',
        key,
        encoder.encode(payloadBase64)
    );

    const signatureBase64 = btoa(
        String.fromCharCode(...new Uint8Array(signature))
    )
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');

    return `${payloadBase64}.${signatureBase64}`;
}

// Backward compatibility aliases
export const verifyAdminToken = verifyLegacyToken;
export const generateAdminToken = generateLegacyToken;

// ============================================
// UNIFIED AUTHENTICATION
// ============================================

/**
 * Check if Keycloak authentication is enabled
 */
export function isKeycloakEnabled(env: Env): boolean {
    return env.USE_KEYCLOAK === 'true' &&
        !!env.KEYCLOAK_URL &&
        !!env.KEYCLOAK_REALM;
}

/**
 * Unified authentication middleware for admin requests
 * 
 * Supports both legacy (built-in) and Keycloak authentication.
 * Use Keycloak when USE_KEYCLOAK=true and Keycloak is configured.
 * 
 * @param request - Incoming request
 * @param env - Environment with configuration
 * @param options - Optional configuration
 * @returns AdminContext on success, Response on failure
 */
export async function authenticateAdmin(
    request: Request,
    env: Env,
    options?: {
        requiredRoles?: ('super_admin' | 'admin' | 'moderator')[];
    }
): Promise<{ admin: AdminContext } | Response> {
    const token = extractBearerToken(request);

    if (!token) {
        return unauthorizedResponse('No authorization token provided');
    }

    // Try Keycloak authentication first if enabled
    if (isKeycloakEnabled(env)) {
        const keycloakResult = await authenticateWithKeycloak(token, env, options);
        if (keycloakResult) {
            return keycloakResult;
        }
        // If Keycloak fails, don't fall back to legacy for security
        return unauthorizedResponse('Invalid or expired token');
    }

    // Use legacy authentication
    const legacyResult = await authenticateWithLegacy(token, env, options);
    if (legacyResult) {
        return legacyResult;
    }

    return unauthorizedResponse('Invalid or expired token');
}

/**
 * Authenticate using Keycloak token
 */
async function authenticateWithKeycloak(
    token: string,
    env: Env,
    options?: {
        requiredRoles?: ('super_admin' | 'admin' | 'moderator')[];
    }
): Promise<{ admin: AdminContext } | null> {
    try {
        // Map our roles to Keycloak realm roles
        const keycloakRoles = options?.requiredRoles?.map(role => {
            switch (role) {
                case 'super_admin': return 'volkstech-super-admin';
                case 'admin': return 'volkstech-admin';
                case 'moderator': return 'volkstech-moderator';
                default: return role;
            }
        });

        const payload = await validateKeycloakToken(token, env, {
            requiredClientId: env.KEYCLOAK_ADMIN_CLIENT_ID,
            requiredRoles: keycloakRoles,
        });

        if (!payload) {
            return null;
        }

        // Extract roles and map to our admin roles
        const realmRoles = extractRoles(payload);
        const adminRole = mapKeycloakRoleToAdminRole(realmRoles);

        if (!adminRole) {
            console.error('User does not have any admin role');
            return null;
        }

        const adminContext: AdminContext = {
            sub: payload.sub,
            email: payload.email || '',
            name: payload.name || payload.preferred_username,
            role: adminRole,
            authSource: 'keycloak',
            keycloakPayload: payload,
            volkstechUserId: payload.volkstech_user_id as string | undefined,
        };

        return { admin: adminContext };
    } catch (error) {
        console.error('Keycloak authentication error:', error);
        return null;
    }
}

/**
 * Authenticate using legacy token
 */
async function authenticateWithLegacy(
    token: string,
    env: Env,
    options?: {
        requiredRoles?: ('super_admin' | 'admin' | 'moderator')[];
    }
): Promise<{ admin: AdminContext } | null> {
    const payload = await verifyLegacyToken(token, env);

    if (!payload) {
        return null;
    }

    // Check required roles
    if (options?.requiredRoles && options.requiredRoles.length > 0) {
        const hasRole = options.requiredRoles.includes(
            payload.role as 'super_admin' | 'admin' | 'moderator'
        );
        if (!hasRole) {
            return null;
        }
    }

    const adminContext: AdminContext = {
        sub: payload.sub,
        email: payload.email,
        role: payload.role as 'super_admin' | 'admin' | 'moderator',
        authSource: 'legacy',
        adminUserId: payload.sub,
    };

    return { admin: adminContext };
}

// ============================================
// USER AUTHENTICATION (For Mobile App)
// ============================================

/**
 * Authenticate user requests from mobile app
 * 
 * Only used when Keycloak is enabled for user authentication.
 * Returns the authenticated user context or null.
 */
export async function authenticateUser(
    request: Request,
    env: Env
): Promise<AuthenticatedUser | null> {
    if (!isKeycloakEnabled(env)) {
        // User auth requires Keycloak
        return null;
    }

    const token = extractBearerToken(request);
    if (!token) {
        return null;
    }

    try {
        const payload = await validateKeycloakToken(token, env, {
            requiredClientId: env.KEYCLOAK_APP_CLIENT_ID,
        });

        if (!payload) {
            return null;
        }

        const realmRoles = extractRoles(payload, env.KEYCLOAK_APP_CLIENT_ID);
        const adminRole = mapKeycloakRoleToAdminRole(realmRoles);

        const user: AuthenticatedUser = {
            id: payload.sub,
            email: payload.email,
            name: payload.name || payload.preferred_username,
            username: payload.preferred_username,
            realmRoles: payload.realm_access?.roles || [],
            clientRoles: Object.fromEntries(
                Object.entries(payload.resource_access || {}).map(
                    ([client, access]) => [client, access.roles]
                )
            ),
            isAdmin: !!adminRole,
            isSuperAdmin: adminRole === 'super_admin',
            adminRole,
            volkstechUserId: payload.volkstech_user_id as string | undefined,
            kumpunUserId: payload.kumpun_user_id as string | undefined,
            tokenPayload: payload,
        };

        return user;
    } catch (error) {
        console.error('User authentication error:', error);
        return null;
    }
}

// ============================================
// PASSWORD UTILITIES (for legacy auth)
// ============================================

/**
 * Hash password using Web Crypto API
 */
export async function hashPassword(password: string): Promise<string> {
    const encoder = new TextEncoder();
    const data = encoder.encode(password);
    const hash = await crypto.subtle.digest('SHA-256', data);
    return btoa(String.fromCharCode(...new Uint8Array(hash)));
}

/**
 * Verify password against hash
 */
export async function verifyPassword(
    password: string,
    hash: string
): Promise<boolean> {
    const computedHash = await hashPassword(password);
    return computedHash === hash;
}

// ============================================
// ROLE CHECKING UTILITIES
// ============================================

/**
 * Check if admin has required role (or higher)
 * Role hierarchy: super_admin > admin > moderator
 */
export function hasAdminRole(
    admin: AdminContext,
    requiredRole: 'super_admin' | 'admin' | 'moderator'
): boolean {
    const roleHierarchy = {
        'super_admin': 3,
        'admin': 2,
        'moderator': 1,
    };

    return roleHierarchy[admin.role] >= roleHierarchy[requiredRole];
}

/**
 * Require specific admin role middleware helper
 */
export function requireRole(
    admin: AdminContext,
    requiredRole: 'super_admin' | 'admin' | 'moderator'
): Response | null {
    if (!hasAdminRole(admin, requiredRole)) {
        return forbiddenResponse(`Requires ${requiredRole} role or higher`);
    }
    return null;
}
