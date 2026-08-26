/**
 * Environment and Global Type Definitions
 */



export interface Env {
    // Database binding: D1
    DB: D1Database;

    // JWT Secrets
    ADMIN_JWT_SECRET: string;
    USER_JWT_SECRET: string;

    // Email API Keys
    RESEND_API_KEY?: string;
    BREVO_API_KEY?: string;
    SENDGRID_API_KEY?: string;
    GMAIL_USER?: string;
    GMAIL_APP_PASSWORD?: string;
    EMAIL_FROM?: string;

    // Phone API Keys
    WHATSAPP_API_KEY?: string;
    WHATSAPP_PHONE_ID?: string;
    TWILIO_SID?: string;
    TWILIO_AUTH_TOKEN?: string;
    TWILIO_FROM?: string;
    FIREBASE_API_KEY?: string; // For Firebase Phone Auth SMS

    // Firebase / FCM Credentials
    FIREBASE_CLIENT_EMAIL: string;
    FIREBASE_PRIVATE_KEY: string;
    FCM_PROJECT_ID: string;

    // Environment variables
    ENVIRONMENT: 'staging' | 'production';

    // Optional: KV namespace for caching
    CACHE?: KVNamespace;
    CACHE_ENABLED?: string;

    // Feature Flags (Optional, defaults to enabled if keys present)
    ENABLE_EMAIL_AUTH?: string;
    ENABLE_PHONE_AUTH?: string;
    ENABLE_EMAIL_SENDING?: string;
    ENABLE_PHONE_SENDING?: string;

    // ============================================
    // KEYCLOAK CONFIGURATION (Optional)
    // ============================================
    KEYCLOAK_URL?: string;
    KEYCLOAK_REALM?: string;
    KEYCLOAK_ADMIN_CLIENT_ID?: string;
    KEYCLOAK_APP_CLIENT_ID?: string;
    KEYCLOAK_CLIENT_SECRET?: string;
    USE_KEYCLOAK?: string;
}

// FCM Token related types
export interface FcmToken {
    id: string;
    fcm_token: string;
    device_type: 'ios' | 'android' | 'web';
    device_info?: string;
    app_version?: string;
    is_active: number;
    last_used_at: string;
    expires_at: string;
    created_at: string;
    updated_at: string;
}

// User Device relationship
export interface UserDevice {
    id: string;
    user_id: string;
    fcm_token: string;
    device_name?: string;
    device_type: 'ios' | 'android' | 'web';
    is_trusted: number;
    trusted_at?: string;
    last_trusted_active_at?: string;
    device_metadata?: string; // JSON string
    last_active_at: string;
    created_at: string;
}

// Notification types
export interface Notification {
    id: string;
    title: string;
    body: string;
    image_url?: string;
    data?: string;
    target_type: 'single' | 'multiple' | 'all';
    status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'failed' | 'cancelled';
    scheduled_at?: string;
    sent_at?: string;
    total_recipients: number;
    success_count: number;
    failure_count: number;
    created_by: string;
    created_at: string;
    updated_at: string;
}


// Admin user types
export interface AdminUser {
    id: string;
    email: string;
    name: string;
    password_hash: string;
    role: 'super_admin' | 'admin' | 'moderator';
    is_active: number;
    last_login_at?: string;
    created_at: string;
    updated_at: string;
}

// Volkstech User types
export interface VolkstechUser {
    id: string;
    email?: string;
    phone?: string;
    name?: string;
    avatar_url?: string;
    auth_provider: 'email' | 'google' | 'apple' | 'phone';
    auth_provider_id?: string;
    is_verified: number;
    is_active: number;
    verification_code?: string;
    verification_code_expires_at?: string;
    created_at: string;
    updated_at: string;
}

// Kumpun User types
export interface KumpunUser {
    id: string;
    volkstech_user_id: string;
    name?: string;
    is_active: number;
    created_at: string;
    updated_at: string;
}

// API Request/Response types
export interface ApiResponse<T = unknown> {
    success: boolean;
    data?: T;
    error?: string;
    message?: string;
    meta?: {
        page?: number;
        limit?: number;
        total?: number;
        hasMore?: boolean;
    };
}

// Registration / Auth request types
export interface SocialAuthRequest {
    idToken: string;
    provider: 'google' | 'apple';
    deviceName?: string;
    deviceType: 'ios' | 'android' | 'web';
    fcmToken?: string;
}

export interface RegisterFcmTokenRequest {
    fcm_token: string;
    device_type: 'ios' | 'android' | 'web';
    device_info?: Record<string, unknown>;
    app_version?: string;
}

// FCM API types
export interface FcmMessage {
    message: {
        token: string;
        notification: {
            title: string;
            body: string;
            image?: string;
        };
        data?: Record<string, string>;
        android?: {
            priority: 'high' | 'normal';
            notification?: {
                click_action?: string;
                channel_id?: string;
            };
        };
        apns?: {
            headers?: {
                'apns-priority'?: '10' | '5';
            };
            payload?: {
                aps?: {
                    sound?: string;
                    badge?: number;
                };
            };
        };
    };
}

// ============================================
// KEYCLOAK TYPES
// ============================================

export interface KeycloakTokenPayload {
    exp: number;
    iat: number;
    nbf?: number;
    jti?: string;
    iss: string;
    sub: string;
    aud?: string | string[];
    azp?: string;
    typ?: string;
    session_state?: string;
    acr?: string;
    sid?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    preferred_username?: string;
    realm_access?: { roles: string[] };
    resource_access?: { [clientId: string]: { roles: string[] } };
    volkstech_user_id?: string;
    kumpun_user_id?: string;
    [key: string]: unknown;
}

export interface KeycloakJwk {
    kid: string;
    kty: string;
    alg: string;
    use?: string;
    n?: string;
    e?: string;
    x?: string;
    y?: string;
    crv?: string;
    x5c?: string[];
    x5t?: string;
    [key: string]: any;
}

export interface AuthenticatedUser {
    id: string;
    email?: string;
    name?: string;
    username?: string;
    realmRoles: string[];
    clientRoles: Record<string, string[]>;
    isAdmin: boolean;
    isSuperAdmin: boolean;
    adminRole?: 'super_admin' | 'admin' | 'moderator';
    volkstechUserId?: string;
    kumpunUserId?: string;
    tokenPayload: KeycloakTokenPayload;
}

export function mapKeycloakRoleToAdminRole(
    realmRoles: string[]
): 'super_admin' | 'admin' | 'moderator' | undefined {
    if (realmRoles.includes('volkstech-super-admin')) return 'super_admin';
    if (realmRoles.includes('volkstech-admin')) return 'admin';
    if (realmRoles.includes('volkstech-moderator')) return 'moderator';
    return undefined;
}
