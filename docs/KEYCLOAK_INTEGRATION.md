# Keycloak Integration Guide

This guide explains how to integrate Keycloak SSO with the Kumpun API for centralized authentication across all Volkstech products.

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Keycloak Server Setup](#keycloak-server-setup)
4. [Realm Configuration](#realm-configuration)
5. [Client Configuration](#client-configuration)
6. [Role Mapping](#role-mapping)
7. [Worker Configuration](#worker-configuration)
8. [Frontend Integration](#frontend-integration)
9. [Flutter App Integration](#flutter-app-integration)
10. [Testing](#testing)
11. [Troubleshooting](#troubleshooting)

---

## Overview

Keycloak provides:
- **Single Sign-On (SSO)** across all Volkstech products
- **Social Login** (Google, Apple, etc.)
- **Multi-Factor Authentication (MFA)**
- **User Federation** (LDAP, Active Directory)
- **Role-Based Access Control (RBAC)**
- **OAuth 2.0 / OpenID Connect compliance**

### Auth Flow Comparison

| Feature | Legacy Auth | Keycloak Auth |
|---------|-------------|---------------|
| Login UI | Admin Dashboard API | Keycloak Login Page |
| Token Type | Custom HMAC | Standard JWT (RS256) |
| Token Storage | Dashboard stores | Keycloak manages |
| SSO | ❌ No | ✅ Yes |
| Social Login | ❌ No | ✅ Yes |
| MFA | ❌ No | ✅ Yes |
| User Management | Database only | Keycloak + Database |

---

## Architecture

```
┌─────────────────┐     ┌─────────────────┐     ┌─────────────────┐
│  Admin Dashboard│     │   Kumpun App    │     │  Other Apps     │
│     (React)     │     │   (Flutter)     │     │  (Volkstech)    │
└────────┬────────┘     └────────┬────────┘     └────────┬────────┘
         │                       │                       │
         │  1. Login Redirect    │  1. Login Redirect    │
         ▼                       ▼                       ▼
┌─────────────────────────────────────────────────────────────────┐
│                         KEYCLOAK SERVER                          │
│                     (auth.volkstech.com)                         │
│                                                                   │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────────┐  │
│  │  Realm:     │  │   Users     │  │        Clients          │  │
│  │ volkstech   │  │   Roles     │  │ - volkstech-admin       │  │
│  │             │  │   Groups    │  │ - kumpun-app            │  │
│  └─────────────┘  └─────────────┘  └─────────────────────────┘  │
│                                                                   │
└─────────────────────────────────────────────────────────────────┘
         │
         │  2. JWT Access Token (RS256 signed)
         ▼
┌─────────────────────────────────────────────────────────────────┐
│                         KUMPUN API                               │
│                 (Cloudflare Worker)                              │
│                                                                   │
│  ┌─────────────────────────────────────────────────────────────┐│
│  │  Token Validation:                                           ││
│  │  1. Fetch JWKS from Keycloak (cached 5 min)                  ││
│  │  2. Verify RS256 signature                                   ││
│  │  3. Validate claims (iss, aud, exp, roles)                   ││
│  └─────────────────────────────────────────────────────────────┘│
│                                                                   │
└─────────────────────────────────────────────────────────────────┘
```

---

## Keycloak Server Setup

### Option 1: Docker (Development)

```bash
docker run -p 8080:8080 \
  -e KEYCLOAK_ADMIN=admin \
  -e KEYCLOAK_ADMIN_PASSWORD=admin \
  quay.io/keycloak/keycloak:latest start-dev
```

### Option 2: Docker Compose (Production-like)

```yaml
# docker-compose.yml
version: '3.8'
services:
  keycloak:
    image: quay.io/keycloak/keycloak:latest
    environment:
      KC_DB: postgres
      KC_DB_URL: jdbc:postgresql://postgres:5432/keycloak
      KC_DB_USERNAME: keycloak
      KC_DB_PASSWORD: keycloak_password
      KC_HOSTNAME: auth.volkstech.com
      KEYCLOAK_ADMIN: admin
      KEYCLOAK_ADMIN_PASSWORD: your_admin_password
    command: start
    ports:
      - "8080:8080"
      - "8443:8443"
    depends_on:
      - postgres

  postgres:
    image: postgres:15
    environment:
      POSTGRES_DB: keycloak
      POSTGRES_USER: keycloak
      POSTGRES_PASSWORD: keycloak_password
    volumes:
      - postgres_data:/var/lib/postgresql/data

volumes:
  postgres_data:
```

### Option 3: Cloud Deployment

- **AWS**: ECS, EKS, or EC2
- **GCP**: Cloud Run, GKE, or Compute Engine
- **Azure**: AKS or App Service
- **Railway/Render**: Managed container hosting

---

## Realm Configuration

### 1. Create Realm

1. Login to Keycloak Admin Console (`http://localhost:8080/admin`)
2. Click dropdown next to "master" realm → "Create Realm"
3. Enter realm name: `volkstech`
4. Click "Create"

### 2. Realm Settings

Navigate to **Realm Settings** and configure:

#### General Tab
- **Display name**: Volkstech
- **HTML Display name**: `<b>Volkstech</b>`

#### Login Tab
- **User registration**: ON (if you want public signup)
- **Forgot password**: ON
- **Remember me**: ON
- **Email as username**: ON (recommended)

#### Email Tab
Configure SMTP for password reset emails:
```
Host: smtp.gmail.com
Port: 587
From: no-reply@volkstech.com
Username: your-email@gmail.com
Password: your-app-password
Enable TLS: ON
```

#### Tokens Tab
- **Access Token Lifespan**: 5 minutes
- **Refresh Token Lifespan**: 30 days
- **SSO Session Idle**: 30 minutes
- **SSO Session Max**: 10 hours

---

## Client Configuration

### Admin Dashboard Client

1. Go to **Clients** → **Create client**
2. Configure:

```
Client ID: volkstech-admin-dashboard
Name: Volkstech Admin Dashboard
Client type: OpenID Connect
Client authentication: OFF (public client for SPA)
```

3. In **Settings** tab:
```
Root URL: https://admin.volkstech.com
Home URL: https://admin.volkstech.com
Valid redirect URIs: 
  - https://admin.volkstech.com/*
  - http://localhost:3000/* (for dev)
Valid post logout redirect URIs:
  - https://admin.volkstech.com/*
  - http://localhost:3000/*
Web origins:
  - https://admin.volkstech.com
  - http://localhost:3000
```

4. In **Client scopes** tab:
   - Add `roles` to default scopes

### Kumpun Mobile App Client

1. Go to **Clients** → **Create client**
2. Configure:

```
Client ID: kumpun-app
Name: Kumpun Mobile App
Client type: OpenID Connect
Client authentication: OFF (public client for mobile)
```

3. In **Settings** tab:
```
Valid redirect URIs:
  - com.volkstech.kumpun://*
  - http://localhost:8081/* (for dev)
```

### API Client (for token introspection - optional)

```
Client ID: volkstech-api
Client type: OpenID Connect
Client authentication: ON (confidential client)
Service accounts roles: ON
```

---

## Role Mapping

### Create Realm Roles

1. Go to **Realm roles** → **Create role**
2. Create these roles:

| Role Name | Description |
|-----------|-------------|
| `volkstech-super-admin` | Full access to all Volkstech products |
| `volkstech-admin` | Admin access to Volkstech products |
| `volkstech-moderator` | Limited admin access |
| `kumpun-user` | Regular Kumpun app user |

### Role to Kumpun API Mapping

The API maps Keycloak roles to internal roles:

```typescript
// In src/types/env.ts
export function mapKeycloakRoleToAdminRole(
    realmRoles: string[]
): 'super_admin' | 'admin' | 'moderator' | undefined {
    if (realmRoles.includes('volkstech-super-admin')) return 'super_admin';
    if (realmRoles.includes('volkstech-admin')) return 'admin';
    if (realmRoles.includes('volkstech-moderator')) return 'moderator';
    return undefined;
}
```

### Assign Roles to Users

1. Go to **Users** → Select user
2. Click **Role mapping** tab
3. Click **Assign role**
4. Select realm roles to assign

---

## Worker Configuration

### 1. Update wrangler.jsonc

```jsonc
{
  "vars": {
    "ENVIRONMENT": "staging",
    
    // Enable Keycloak authentication
    "USE_KEYCLOAK": "true",
    "KEYCLOAK_URL": "https://auth.volkstech.com",
    "KEYCLOAK_REALM": "volkstech",
    "KEYCLOAK_ADMIN_CLIENT_ID": "volkstech-admin-dashboard",
    "KEYCLOAK_APP_CLIENT_ID": "kumpun-app"
  }
}
```

### 2. Set Secrets (if using token introspection)

```bash
# Only needed if using confidential client for introspection
wrangler secret put KEYCLOAK_CLIENT_SECRET
```

### 3. Deploy

```bash
npm run deploy
```

---

## Frontend Integration

### Admin Dashboard (React/Vue)

#### 1. Install Keycloak Adapter

```bash
npm install keycloak-js
```

#### 2. Initialize Keycloak

```typescript
// src/lib/keycloak.ts
import Keycloak from 'keycloak-js';

let keycloak: Keycloak | null = null;

export async function initKeycloak(): Promise<Keycloak> {
  // First, check what auth method the API expects
  const authInfo = await fetch('/api/dashboard/auth/info').then(r => r.json());
  
  if (authInfo.data.method !== 'keycloak') {
    throw new Error('Keycloak not enabled on server');
  }

  keycloak = new Keycloak({
    url: authInfo.data.keycloak.url,
    realm: authInfo.data.keycloak.realm,
    clientId: authInfo.data.keycloak.clientId,
  });

  const authenticated = await keycloak.init({
    onLoad: 'login-required',
    checkLoginIframe: false,
    pkceMethod: 'S256',
  });

  if (!authenticated) {
    throw new Error('Not authenticated');
  }

  // Set up token refresh
  setInterval(async () => {
    try {
      await keycloak?.updateToken(60); // Refresh if expires in 60 seconds
    } catch {
      keycloak?.login();
    }
  }, 30000);

  return keycloak;
}

export function getToken(): string | undefined {
  return keycloak?.token;
}

export function logout(): void {
  keycloak?.logout();
}
```

#### 3. API Client with Keycloak Token

```typescript
// src/lib/api.ts
import { getToken } from './keycloak';

async function apiRequest<T>(
  method: string,
  path: string,
  body?: unknown
): Promise<T> {
  const token = getToken();
  
  const response = await fetch(`/api/dashboard${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  return response.json();
}
```

#### 4. App Entry Point

```typescript
// src/main.tsx
import { initKeycloak } from './lib/keycloak';

async function main() {
  try {
    await initKeycloak();
    // Render app
  } catch (error) {
    // Fall back to legacy login or show error
  }
}

main();
```

---

## Flutter App Integration

### 1. Install Dependencies

```yaml
# pubspec.yaml
dependencies:
  flutter_appauth: ^6.0.0
  flutter_secure_storage: ^9.0.0
```

### 2. Keycloak Service

```dart
// lib/services/keycloak_service.dart

import 'package:flutter_appauth/flutter_appauth.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

class KeycloakService {
  static const String _keycloakUrl = 'https://auth.volkstech.com';
  static const String _realm = 'volkstech';
  static const String _clientId = 'kumpun-app';
  static const String _redirectUri = 'com.volkstech.kumpun://callback';

  final FlutterAppAuth _appAuth = const FlutterAppAuth();
  final FlutterSecureStorage _storage = const FlutterSecureStorage();

  String get _discoveryUrl => 
    '$_keycloakUrl/realms/$_realm/.well-known/openid-configuration';

  /// Login with Keycloak
  Future<AuthorizationTokenResponse?> login() async {
    try {
      final result = await _appAuth.authorizeAndExchangeCode(
        AuthorizationTokenRequest(
          _clientId,
          _redirectUri,
          discoveryUrl: _discoveryUrl,
          scopes: ['openid', 'profile', 'email', 'offline_access'],
          promptValues: ['login'],
        ),
      );

      if (result != null) {
        await _saveTokens(result);
      }

      return result;
    } catch (e) {
      print('Login error: $e');
      return null;
    }
  }

  /// Refresh access token
  Future<TokenResponse?> refreshToken() async {
    final refreshToken = await _storage.read(key: 'refresh_token');
    if (refreshToken == null) return null;

    try {
      final result = await _appAuth.token(
        TokenRequest(
          _clientId,
          _redirectUri,
          discoveryUrl: _discoveryUrl,
          refreshToken: refreshToken,
        ),
      );

      if (result != null) {
        await _saveTokens(result);
      }

      return result;
    } catch (e) {
      print('Token refresh error: $e');
      await logout(); // Clear invalid tokens
      return null;
    }
  }

  /// Get current access token (refreshes if needed)
  Future<String?> getAccessToken() async {
    final accessToken = await _storage.read(key: 'access_token');
    final expiresAt = await _storage.read(key: 'token_expires_at');

    if (accessToken == null || expiresAt == null) {
      return null;
    }

    final expiryDate = DateTime.parse(expiresAt);
    
    // Refresh if expires in next 60 seconds
    if (expiryDate.isBefore(DateTime.now().add(const Duration(seconds: 60)))) {
      final refreshed = await refreshToken();
      return refreshed?.accessToken;
    }

    return accessToken;
  }

  /// Logout and clear tokens
  Future<void> logout() async {
    await _storage.deleteAll();
    
    // Optionally, end session on Keycloak
    // await _appAuth.endSession(...);
  }

  /// Save tokens to secure storage
  Future<void> _saveTokens(TokenResponse result) async {
    await _storage.write(key: 'access_token', value: result.accessToken);
    await _storage.write(key: 'refresh_token', value: result.refreshToken);
    if (result.accessTokenExpirationDateTime != null) {
      await _storage.write(
        key: 'token_expires_at',
        value: result.accessTokenExpirationDateTime!.toIso8601String(),
      );
    }
  }

  /// Check if user is logged in
  Future<bool> isLoggedIn() async {
    final token = await getAccessToken();
    return token != null;
  }
}
```

### 3. Android Configuration

```xml
<!-- android/app/src/main/AndroidManifest.xml -->
<manifest ...>
    <application ...>
        <!-- Add intent filter for deep link -->
        <activity ...>
            <intent-filter>
                <action android:name="android.intent.action.VIEW"/>
                <category android:name="android.intent.category.DEFAULT"/>
                <category android:name="android.intent.category.BROWSABLE"/>
                <data android:scheme="com.volkstech.kumpun"/>
            </intent-filter>
        </activity>
    </application>
</manifest>
```

### 4. iOS Configuration

```xml
<!-- ios/Runner/Info.plist -->
<key>CFBundleURLTypes</key>
<array>
    <dict>
        <key>CFBundleTypeRole</key>
        <string>Editor</string>
        <key>CFBundleURLSchemes</key>
        <array>
            <string>com.volkstech.kumpun</string>
        </array>
    </dict>
</array>
```

---

## Testing

### 1. Test Token Validation

```bash
# Get token from Keycloak (using Resource Owner Password Grant for testing)
TOKEN=$(curl -X POST "https://auth.volkstech.com/realms/volkstech/protocol/openid-connect/token" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "grant_type=password" \
  -d "client_id=volkstech-admin-dashboard" \
  -d "username=testadmin@example.com" \
  -d "password=testpassword" | jq -r '.access_token')

# Test API with token
curl -X GET "https://kumpun-api.your-subdomain.workers.dev/api/dashboard/me" \
  -H "Authorization: Bearer $TOKEN"
```

### 2. Verify Auth Info Endpoint

```bash
curl "https://kumpun-api.your-subdomain.workers.dev/api/dashboard/auth/info"
```

Expected response:
```json
{
  "success": true,
  "data": {
    "method": "keycloak",
    "keycloak": {
      "url": "https://auth.volkstech.com",
      "realm": "volkstech",
      "clientId": "volkstech-admin-dashboard"
    }
  }
}
```

---

## Troubleshooting

### Token Validation Fails

1. **Check JWKS endpoint**: Visit `https://auth.volkstech.com/realms/volkstech/protocol/openid-connect/certs`
2. **Verify issuer**: Token `iss` must match `https://auth.volkstech.com/realms/volkstech`
3. **Check client ID**: Token `azp` must match configured client ID
4. **Time sync**: Ensure server time is synchronized (NTP)

### CORS Issues

Add your frontend origins to Keycloak client's "Web origins" setting.

### Login Loop

1. Check redirect URIs match exactly
2. Verify PKCE is configured correctly
3. Check browser console for errors

### Token Expired Immediately

Keycloak default access token lifespan is very short. Increase in:
**Realm Settings** → **Tokens** → **Access Token Lifespan**

---

## Migration Checklist

When switching from legacy to Keycloak auth:

- [ ] Deploy Keycloak server
- [ ] Create realm and clients
- [ ] Create roles and initial admin users
- [ ] Update wrangler.jsonc with Keycloak config
- [ ] Deploy Worker with Keycloak enabled
- [ ] Update Admin Dashboard to use Keycloak JS
- [ ] Update Flutter app to use flutter_appauth
- [ ] Test all authentication flows
- [ ] Migrate existing admin users to Keycloak
- [ ] Disable legacy login (automatic when USE_KEYCLOAK=true)
