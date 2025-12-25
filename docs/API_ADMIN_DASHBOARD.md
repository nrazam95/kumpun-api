# Kumpun API - Admin Dashboard Documentation

> **Base URL**: `https://kumpun-api.volkstech.org` (Production)  
> **Base URL**: `https://kumpun-api-staging.volkstech.org` (Staging)  
> **Base URL**: `http://localhost:8787` (Development)

This document provides complete API reference for the **Admin Dashboard** frontend application. All endpoints require authentication unless specified otherwise.

---

## Table of Contents

1. [Authentication](#authentication)
   - [Authentication Methods](#authentication-methods)
   - [Legacy Authentication](#legacy-authentication)
   - [Keycloak SSO Authentication](#keycloak-sso-authentication)
2. [Common Headers](#common-headers)
3. [Response Format](#response-format)
4. [Error Handling](#error-handling)
5. [Best Practices](#best-practices-free-tier-optimization)
6. [Endpoints](#endpoints)
   - [Auth](#auth-endpoints)
   - [Admin Info](#admin-info-endpoints)
   - [Admin Users](#admin-user-endpoints)
   - [Notifications](#notification-endpoints)
   - [FCM Tokens](#fcm-token-endpoints)
   - [Dashboard Statistics](#dashboard-statistics)

---

## Authentication

The API supports **two authentication methods**:

1. **Legacy Authentication** - Username/password login with API-issued tokens
2. **Keycloak SSO** - OpenID Connect authentication via Keycloak server

### Authentication Methods

To determine which method is active, call the `/api/dashboard/auth/info` endpoint first.

### Header Format
```
Authorization: Bearer <your_jwt_token>
```

---

### Legacy Authentication

When Keycloak is **not enabled**, the API uses built-in authentication:

1. Call `POST /api/dashboard/auth/login` with email/password
2. Receive a JWT token (valid for 24 hours)
3. Include token in `Authorization: Bearer` header

**Token Lifecycle:**
- Tokens expire after **24 hours**
- Store token securely (localStorage/sessionStorage)
- Redirect to login on 401 response

---

### Keycloak SSO Authentication

When Keycloak is **enabled** (`USE_KEYCLOAK=true`), use OpenID Connect flow:

1. Call `GET /api/dashboard/auth/info` to get Keycloak configuration
2. Initialize Keycloak JS client with received config
3. Redirect user to Keycloak login page
4. After login, Keycloak redirects back with tokens
5. Include access token in `Authorization: Bearer` header

**Token Lifecycle:**
- Access tokens are short-lived (5-15 minutes typically)
- Refresh tokens automatically using Keycloak JS
- Keycloak manages session across all Volkstech apps (SSO)

**Keycloak JS Example:**
```typescript
import Keycloak from 'keycloak-js';

// 1. Get auth info from API
const authInfo = await fetch('/api/dashboard/auth/info').then(r => r.json());

if (authInfo.data.method === 'keycloak') {
  // 2. Initialize Keycloak
  const keycloak = new Keycloak({
    url: authInfo.data.keycloak.url,
    realm: authInfo.data.keycloak.realm,
    clientId: authInfo.data.keycloak.clientId,
  });

  // 3. Login (redirects to Keycloak)
  await keycloak.init({ onLoad: 'login-required' });

  // 4. Use token for API calls
  const token = keycloak.token;
}
```

---

## Common Headers

Include these headers in **all requests**:

| Header | Value | Required | Description |
|--------|-------|----------|-------------|
| `Content-Type` | `application/json` | Yes (for POST/PUT) | Request body format |
| `Authorization` | `Bearer <token>` | Yes* | JWT authentication token |
| `Accept` | `application/json` | Optional | Expected response format |

*Not required for `/api/dashboard/auth/login` and `/api/dashboard/auth/info`

---

## Response Format

All API responses follow this structure:

### Success Response
```json
{
  "success": true,
  "data": { ... },
  "message": "Optional success message",
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 100,
    "hasMore": true
  }
}
```

### Error Response
```json
{
  "success": false,
  "error": "Error description",
  "data": null
}
```

---

## Error Handling

| HTTP Status | Meaning | Action |
|-------------|---------|--------|
| `200` | Success | Process response |
| `201` | Created | Resource created successfully |
| `400` | Bad Request | Check request body/params |
| `401` | Unauthorized | Redirect to login |
| `403` | Forbidden | Insufficient permissions |
| `404` | Not Found | Resource doesn't exist |
| `405` | Method Not Allowed | Check HTTP method |
| `500` | Server Error | Retry or contact support |

---

## Best Practices (Free Tier Optimization)

To keep API usage within Cloudflare's free tier limits:

### 1. Cache Statistics

**Don't refresh stats on every page load.**

```typescript
// Good: Cache stats for 5 minutes
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes
let statsCache: { data: Stats; timestamp: number } | null = null;

async function getStats(): Promise<Stats> {
  const now = Date.now();
  if (statsCache && now - statsCache.timestamp < CACHE_TTL) {
    return statsCache.data; // Return cached
  }
  
  const freshStats = await api.getDashboardStats();
  statsCache = { data: freshStats, timestamp: now };
  return freshStats;
}
```

### 2. Lazy Load Notifications

**Don't fetch all notifications at once.** Use pagination.

```typescript
// Good: Load first page only initially
const notifications = await api.getNotifications(1, 20);

// Load more on scroll
onScrollEnd(() => api.getNotifications(page + 1, 20));
```

### 3. Avoid Auto-Refresh Loops

**Don't poll every few seconds.**

```typescript
// ❌ Bad: Polls every 5 seconds = 720 queries/hour
setInterval(() => api.getDashboardStats(), 5000);

// ✅ Good: Manual refresh button or 5-minute minimum
setInterval(() => api.getDashboardStats(), 300000); // 5 min
```

### 4. Use Efficient Endpoints

| Task | Recommended Endpoint | Queries |
|------|---------------------|---------|
| Dashboard overview | `/stats` | 1 per 5 min |
| View notifications | `/notifications?page=1` | 1 per page |
| Database monitoring | `/stats/database` | 1 per day |
| Cleanup | `/notifications/cleanup` | 1 per month |

---

## Endpoints

---

## Auth Endpoints

### GET `/api/dashboard/auth/info`

Get authentication method information. Call this first to determine how to authenticate.

**Authentication Required**: ❌ No

#### Request

```http
GET /api/dashboard/auth/info
```

#### Response

**Legacy Auth Enabled:**
```json
{
  "success": true,
  "data": {
    "method": "legacy",
    "keycloak": null
  }
}
```

**Keycloak Enabled:**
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

| Field | Type | Description |
|-------|------|-------------|
| `method` | string | `legacy` or `keycloak` |
| `keycloak` | object \| null | Keycloak config (only when method is `keycloak`) |
| `keycloak.url` | string | Keycloak server URL |
| `keycloak.realm` | string | Keycloak realm name |
| `keycloak.clientId` | string | Keycloak client ID for dashboard |

#### Example (JavaScript/TypeScript)
```typescript
async function getAuthMethod() {
  const response = await fetch('/api/dashboard/auth/info');
  const data = await response.json();
  return data.data.method; // 'legacy' or 'keycloak'
}
```

---

### POST `/api/dashboard/auth/login`

Authenticate an admin user and receive a JWT token.

**Authentication Required**: ❌ No  
**Availability**: Only when `method` is `legacy` (Keycloak disabled)

#### Request

```http
POST /api/dashboard/auth/login
Content-Type: application/json
```

**Body:**
```json
{
  "email": "admin@example.com",
  "password": "your_password"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | string | Yes | Admin email address |
| `password` | string | Yes | Admin password |

#### Response

**Success (200):**
```json
{
  "success": true,
  "data": {
    "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "admin": {
      "id": "a1b2c3d4e5f6",
      "email": "admin@example.com",
      "name": "Admin User",
      "role": "super_admin"
    },
    "authMethod": "legacy"
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `token` | string | JWT token for authentication (valid 24h) |
| `admin.id` | string | Admin user ID |
| `admin.email` | string | Admin email |
| `admin.name` | string | Admin display name |
| `admin.role` | string | One of: `super_admin`, `admin`, `moderator` |
| `authMethod` | string | Always `legacy` for this endpoint |

**Error (401):**
```json
{
  "success": false,
  "error": "Invalid credentials"
}
```

**Error (400) - Keycloak Enabled:**
```json
{
  "success": false,
  "error": "Legacy login is disabled. Please use Keycloak authentication."
}
```

#### Example (JavaScript/TypeScript)
```typescript
async function login(email: string, password: string) {
  const response = await fetch('/api/dashboard/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  
  const data = await response.json();
  
  if (data.success) {
    localStorage.setItem('authToken', data.data.token);
    localStorage.setItem('adminUser', JSON.stringify(data.data.admin));
    return data.data;
  }
  
  throw new Error(data.error);
}
```

---

## Admin Info Endpoints

### GET `/api/dashboard/me`

Get information about the currently authenticated admin.

**Authentication Required**: ✅ Yes

#### Request

```http
GET /api/dashboard/me
Authorization: Bearer <token>
```

#### Response

**Success (200):**
```json
{
  "success": true,
  "data": {
    "id": "a1b2c3d4e5f6",
    "email": "admin@example.com",
    "name": "Admin User",
    "role": "super_admin",
    "authSource": "legacy"
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `id` | string | Admin user ID (Keycloak sub or database ID) |
| `email` | string | Admin email address |
| `name` | string \| null | Admin display name |
| `role` | string | One of: `super_admin`, `admin`, `moderator` |
| `authSource` | string | `legacy` or `keycloak` |

#### Example (JavaScript/TypeScript)
```typescript
async function getCurrentAdmin() {
  const response = await fetch('/api/dashboard/me', {
    headers: { 'Authorization': `Bearer ${getToken()}` }
  });
  
  const data = await response.json();
  
  if (data.success) {
    return data.data;
  }
  
  throw new Error(data.error);
}
```

---

## Admin User Endpoints

> **Role Required**: `super_admin` (except where noted)

These endpoints allow `super_admin` users to manage other admin accounts.

---

### GET `/api/dashboard/admins`

Retrieve a paginated list of admin users.

**Role Required**: `super_admin`

**Query Parameters**:

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `page` | number | 1 | Page number |
| `limit` | number | 20 | Items per page (max 100) |
| `role` | string | - | Filter by role (super_admin, admin, moderator) |
| `include_inactive` | boolean | false | Include deactivated admins |

**Request**:
```http
GET /api/dashboard/admins?page=1&limit=20 HTTP/1.1
Authorization: Bearer <token>
```

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "users": [
      {
        "id": "a1b2c3d4e5f6...",
        "email": "admin@example.com",
        "name": "John Admin",
        "role": "super_admin",
        "is_active": 1,
        "last_login_at": "2025-12-25T10:30:00Z",
        "created_at": "2025-01-15T08:00:00Z",
        "updated_at": "2025-12-25T10:30:00Z"
      },
      {
        "id": "b2c3d4e5f6...",
        "email": "moderator@example.com",
        "name": "Jane Mod",
        "role": "moderator",
        "is_active": 1,
        "last_login_at": "2025-12-24T14:20:00Z",
        "created_at": "2025-06-01T09:00:00Z",
        "updated_at": "2025-12-24T14:20:00Z"
      }
    ],
    "pagination": {
      "page": 1,
      "limit": 20,
      "total": 5,
      "totalPages": 1
    }
  }
}
```

---

### GET `/api/dashboard/admins/stats`

Get admin user statistics.

**Role Required**: `super_admin`

**Request**:
```http
GET /api/dashboard/admins/stats HTTP/1.1
Authorization: Bearer <token>
```

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "total": 5,
    "active": 4,
    "byRole": {
      "super_admin": 1,
      "admin": 2,
      "moderator": 2
    },
    "recentLogins": 3
  }
}
```

| Field | Description |
|-------|-------------|
| `total` | Total number of admin users |
| `active` | Number of active (non-deactivated) admins |
| `byRole` | Breakdown by role |
| `recentLogins` | Admins who logged in within the last 7 days |

---

### GET `/api/dashboard/admins/:id`

Get a specific admin user by ID.

**Role Required**: `super_admin` (or own account)

**Request**:
```http
GET /api/dashboard/admins/a1b2c3d4e5f6... HTTP/1.1
Authorization: Bearer <token>
```

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "id": "a1b2c3d4e5f6...",
    "email": "admin@example.com",
    "name": "John Admin",
    "role": "super_admin",
    "is_active": 1,
    "last_login_at": "2025-12-25T10:30:00Z",
    "created_at": "2025-01-15T08:00:00Z",
    "updated_at": "2025-12-25T10:30:00Z"
  }
}
```

---

### POST `/api/dashboard/admins`

Create a new admin user.

**Role Required**: `super_admin`

**Request Body**:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `email` | string | ✅ | Unique email address |
| `name` | string | ✅ | Display name |
| `password` | string | ✅ | Password (min 8 characters) |
| `role` | string | ❌ | Role: `super_admin`, `admin`, `moderator` (default: `admin`) |

**Request**:
```http
POST /api/dashboard/admins HTTP/1.1
Authorization: Bearer <token>
Content-Type: application/json

{
  "email": "newadmin@example.com",
  "name": "New Admin",
  "password": "securePassword123",
  "role": "admin"
}
```

**Response** (201 Created):
```json
{
  "success": true,
  "message": "Admin user created successfully",
  "data": {
    "id": "c3d4e5f6...",
    "email": "newadmin@example.com",
    "name": "New Admin",
    "role": "admin",
    "is_active": 1,
    "last_login_at": null,
    "created_at": "2025-12-25T14:35:00Z",
    "updated_at": "2025-12-25T14:35:00Z"
  }
}
```

**Errors**:

| Status | Error | Cause |
|--------|-------|-------|
| 400 | `Email, name, and password are required` | Missing fields |
| 400 | `Invalid email format` | Malformed email |
| 400 | `Password must be at least 8 characters` | Weak password |
| 409 | `Email is already registered` | Duplicate email |

---

### PUT `/api/dashboard/admins/:id`

Update an admin user.

**Role Required**: 
- `super_admin` can update any admin
- Other roles can only update their own name

**Request Body**:

| Field | Type | Description |
|-------|------|-------------|
| `name` | string | Updated display name |
| `role` | string | New role (super_admin only) |
| `is_active` | boolean | Activate/deactivate (super_admin only) |

**Request**:
```http
PUT /api/dashboard/admins/c3d4e5f6... HTTP/1.1
Authorization: Bearer <token>
Content-Type: application/json

{
  "name": "Updated Name",
  "role": "moderator"
}
```

**Response** (200 OK):
```json
{
  "success": true,
  "message": "Admin user updated successfully",
  "data": {
    "id": "c3d4e5f6...",
    "email": "newadmin@example.com",
    "name": "Updated Name",
    "role": "moderator",
    "is_active": 1,
    "last_login_at": null,
    "created_at": "2025-12-25T14:35:00Z",
    "updated_at": "2025-12-25T14:40:00Z"
  }
}
```

**Errors**:

| Status | Error | Cause |
|--------|-------|-------|
| 400 | `Cannot demote yourself from super_admin` | Self-demotion attempt |
| 403 | `You can only update your own name` | Non-super_admin updating role |
| 404 | `Admin user not found` | Invalid ID |

---

### POST `/api/dashboard/admins/:id/deactivate`

Deactivate an admin user (soft delete).

**Role Required**: `super_admin`

**Note**: Cannot deactivate your own account.

**Request**:
```http
POST /api/dashboard/admins/c3d4e5f6.../deactivate HTTP/1.1
Authorization: Bearer <token>
```

**Response** (200 OK):
```json
{
  "success": true,
  "message": "Admin user deactivated successfully",
  "data": null
}
```

**Errors**:

| Status | Error | Cause |
|--------|-------|-------|
| 400 | `Cannot deactivate your own account` | Self-deactivation attempt |
| 400 | `Admin user is already deactivated` | Already inactive |
| 404 | `Admin user not found` | Invalid ID |

---

### Usage Example: Admin Management Component

```typescript
// TypeScript - React Admin Dashboard Example
class AdminUserAPI {
  constructor(private baseUrl: string, private token: string) {}

  private async request(method: string, path: string, body?: object) {
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        'Authorization': `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return response.json();
  }

  async getAdmins(page = 1, limit = 20) {
    return this.request('GET', `/api/dashboard/admins?page=${page}&limit=${limit}`);
  }

  async getAdminStats() {
    return this.request('GET', '/api/dashboard/admins/stats');
  }

  async getAdmin(id: string) {
    return this.request('GET', `/api/dashboard/admins/${id}`);
  }

  async createAdmin(data: { email: string; name: string; password: string; role?: string }) {
    return this.request('POST', '/api/dashboard/admins', data);
  }

  async updateAdmin(id: string, data: { name?: string; role?: string; is_active?: boolean }) {
    return this.request('PUT', `/api/dashboard/admins/${id}`, data);
  }

  async deactivateAdmin(id: string) {
    return this.request('POST', `/api/dashboard/admins/${id}/deactivate`);
  }
}
```

---

## Notification Endpoints

### GET `/api/dashboard/notifications`

Retrieve a paginated list of notifications.

**Authentication Required**: ✅ Yes

#### Request

```http
GET /api/dashboard/notifications?page=1&limit=20&status=sent
Authorization: Bearer <token>
```

**Query Parameters:**

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `page` | integer | No | 1 | Page number (1-indexed) |
| `limit` | integer | No | 20 | Items per page (max: 100) |
| `status` | string | No | all | Filter by status: `draft`, `scheduled`, `sending`, `sent`, `failed`, `cancelled` |

#### Response

**Success (200):**
```json
{
  "success": true,
  "data": [
    {
      "id": "notif_abc123",
      "title": "Welcome to Kumpun!",
      "body": "Start tracking your expenses today.",
      "image_url": "https://example.com/image.png",
      "data": "{\"action\":\"open_dashboard\"}",
      "target_type": "all",
      "status": "sent",
      "scheduled_at": null,
      "sent_at": "2025-12-25T10:00:00Z",
      "total_recipients": 1500,
      "success_count": 1480,
      "failure_count": 20,
      "created_by": "admin_xyz789",
      "created_at": "2025-12-25T09:55:00Z",
      "updated_at": "2025-12-25T10:00:05Z"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 45,
    "hasMore": true
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `id` | string | Notification unique ID |
| `title` | string | Notification title |
| `body` | string | Notification body text |
| `image_url` | string \| null | Optional image URL |
| `data` | string \| null | JSON string of custom data |
| `target_type` | string | `single`, `multiple`, or `all` |
| `status` | string | Current status |
| `scheduled_at` | string \| null | ISO8601 scheduled time |
| `sent_at` | string \| null | ISO8601 when sent |
| `total_recipients` | integer | Total targeted devices |
| `success_count` | integer | Successfully delivered |
| `failure_count` | integer | Failed deliveries |
| `created_by` | string | Admin user ID who created |
| `created_at` | string | ISO8601 creation time |
| `updated_at` | string | ISO8601 last update time |

#### Example (JavaScript/TypeScript)
```typescript
async function getNotifications(page = 1, limit = 20, status?: string) {
  const params = new URLSearchParams({ 
    page: String(page), 
    limit: String(limit) 
  });
  if (status) params.append('status', status);
  
  const response = await fetch(`/api/dashboard/notifications?${params}`, {
    headers: {
      'Authorization': `Bearer ${getToken()}`
    }
  });
  
  return response.json();
}
```

---

### POST `/api/dashboard/notifications`

Create a new notification (draft or scheduled).

**Authentication Required**: ✅ Yes

#### Request

```http
POST /api/dashboard/notifications
Authorization: Bearer <token>
Content-Type: application/json
```

**Body:**
```json
{
  "title": "New Feature Available!",
  "body": "Check out our latest expense tracking features.",
  "image_url": "https://example.com/feature.png",
  "data": {
    "action": "open_screen",
    "screen": "expenses"
  },
  "target_type": "all",
  "fcm_token_ids": null,
  "scheduled_at": "2025-12-26T09:00:00Z"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `title` | string | Yes | Notification title (max 100 chars) |
| `body` | string | Yes | Notification body (max 500 chars) |
| `image_url` | string | No | URL to notification image |
| `data` | object | No | Custom key-value data for app handling |
| `target_type` | string | Yes | `single`, `multiple`, or `all` |
| `fcm_token_ids` | string[] | Conditional | Required if target_type is `single` or `multiple` |
| `scheduled_at` | string | No | ISO8601 datetime; if omitted, status = `draft` |

**Target Type Options:**

| Value | Description | `fcm_token_ids` Required |
|-------|-------------|-------------------------|
| `single` | Send to one device | Yes (1 ID) |
| `multiple` | Send to specific devices | Yes (2+ IDs) |
| `all` | Send to all active devices | No |

#### Response

**Success (201):**
```json
{
  "success": true,
  "data": {
    "id": "notif_new456",
    "title": "New Feature Available!",
    "body": "Check out our latest expense tracking features.",
    "image_url": "https://example.com/feature.png",
    "data": "{\"action\":\"open_screen\",\"screen\":\"expenses\"}",
    "target_type": "all",
    "status": "scheduled",
    "scheduled_at": "2025-12-26T09:00:00Z",
    "sent_at": null,
    "total_recipients": 0,
    "success_count": 0,
    "failure_count": 0,
    "created_by": "admin_xyz789",
    "created_at": "2025-12-25T12:00:00Z",
    "updated_at": "2025-12-25T12:00:00Z"
  },
  "message": "Notification created successfully"
}
```

**Error (400):**
```json
{
  "success": false,
  "error": "fcm_token_ids are required for single/multiple target type"
}
```

#### Examples

**Send to All Users (Scheduled):**
```typescript
await fetch('/api/dashboard/notifications', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    title: 'Happy New Year!',
    body: 'Wishing you financial success in 2026!',
    target_type: 'all',
    scheduled_at: '2026-01-01T00:00:00Z'
  })
});
```

**Send to Specific Users (Draft):**
```typescript
await fetch('/api/dashboard/notifications', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    title: 'Your Report is Ready',
    body: 'Click to view your monthly expense report.',
    target_type: 'multiple',
    fcm_token_ids: ['token_id_1', 'token_id_2', 'token_id_3'],
    data: { action: 'view_report', report_id: 'dec_2025' }
  })
});
```

---

### GET `/api/dashboard/notifications/:id`

Get a single notification by ID.

**Authentication Required**: ✅ Yes

#### Request

```http
GET /api/dashboard/notifications/notif_abc123
Authorization: Bearer <token>
```

**Path Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| `id` | string | Notification ID |

#### Response

**Success (200):**
```json
{
  "success": true,
  "data": {
    "id": "notif_abc123",
    "title": "Welcome to Kumpun!",
    "body": "Start tracking your expenses today.",
    "image_url": null,
    "data": null,
    "target_type": "all",
    "status": "sent",
    "scheduled_at": null,
    "sent_at": "2025-12-25T10:00:00Z",
    "total_recipients": 1500,
    "success_count": 1480,
    "failure_count": 20,
    "created_by": "admin_xyz789",
    "created_at": "2025-12-25T09:55:00Z",
    "updated_at": "2025-12-25T10:00:05Z"
  }
}
```

**Error (404):**
```json
{
  "success": false,
  "error": "Notification not found"
}
```

---

### POST `/api/dashboard/notifications/:id/send`

Send a notification immediately.

**Authentication Required**: ✅ Yes

#### Request

```http
POST /api/dashboard/notifications/notif_abc123/send
Authorization: Bearer <token>
```

**Path Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| `id` | string | Notification ID |

#### Response

**Success (200):**
```json
{
  "success": true,
  "data": {
    "success": true,
    "successCount": 1480,
    "failureCount": 20,
    "errors": [
      "Unregistered token",
      "Invalid registration"
    ]
  },
  "message": "Notification sent"
}
```

| Field | Type | Description |
|-------|------|-------------|
| `success` | boolean | Overall operation success |
| `successCount` | integer | Successfully sent count |
| `failureCount` | integer | Failed send count |
| `errors` | string[] | Unique error messages |

**Error (400):**
```json
{
  "success": false,
  "error": "Notification already sent"
}
```

#### Example
```typescript
async function sendNotification(notificationId: string) {
  const response = await fetch(
    `/api/dashboard/notifications/${notificationId}/send`,
    {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${getToken()}`
      }
    }
  );
  
  const result = await response.json();
  
  if (result.success) {
    console.log(`Sent: ${result.data.successCount}, Failed: ${result.data.failureCount}`);
  }
  
  return result;
}
```

---

### POST `/api/dashboard/notifications/:id/cancel`

Cancel a scheduled or draft notification.

**Authentication Required**: ✅ Yes

#### Request

```http
POST /api/dashboard/notifications/notif_abc123/cancel
Authorization: Bearer <token>
```

#### Response

**Success (200):**
```json
{
  "success": true,
  "data": null,
  "message": "Notification cancelled"
}
```

**Error (400):**
```json
{
  "success": false,
  "error": "Only scheduled or draft notifications can be cancelled"
}
```

---

### DELETE `/api/dashboard/notifications/:id`

Delete a notification permanently.

**Authentication Required**: ✅ Yes

#### Request

```http
DELETE /api/dashboard/notifications/notif_abc123
Authorization: Bearer <token>
```

#### Response

**Success (200):**
```json
{
  "success": true,
  "data": null,
  "message": "Notification deleted"
}
```

**Error (404):**
```json
{
  "success": false,
  "error": "Notification not found"
}
```

---

## FCM Token Endpoints

### GET `/api/dashboard/fcm-tokens`

List all active FCM tokens (for targeting specific devices).

**Authentication Required**: ✅ Yes

#### Request

```http
GET /api/dashboard/fcm-tokens?page=1&limit=50&device_type=android
Authorization: Bearer <token>
```

**Query Parameters:**

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `page` | integer | No | 1 | Page number |
| `limit` | integer | No | 50 | Items per page (max: 200) |
| `device_type` | string | No | all | Filter: `ios`, `android`, `web` |

#### Response

**Success (200):**
```json
{
  "success": true,
  "data": [
    {
      "id": "fcm_token_abc123",
      "fcm_token": "dK9x...<truncated>...Yz",
      "device_type": "android",
      "device_info": "{\"model\":\"Pixel 7\",\"os\":\"14\"}",
      "app_version": "1.2.3",
      "is_active": 1,
      "last_used_at": "2025-12-24T15:30:00Z",
      "expires_at": "2026-04-30T15:30:00Z",
      "created_at": "2025-12-24T15:30:00Z",
      "updated_at": "2025-12-24T15:30:00Z"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 50,
    "total": 1500,
    "hasMore": true
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `id` | string | Token ID (use this for targeting) |
| `fcm_token` | string | Actual FCM token string |
| `device_type` | string | `ios`, `android`, or `web` |
| `device_info` | string \| null | JSON device metadata |
| `app_version` | string \| null | App version when registered |
| `is_active` | integer | 1 = active, 0 = inactive |
| `last_used_at` | string | Last notification sent time |
| `expires_at` | string | Token expiration (127 days from registration) |
| `created_at` | string | Registration time |
| `updated_at` | string | Last update time |

---

### GET `/api/dashboard/fcm-tokens/stats`

Get FCM token statistics.

**Authentication Required**: ✅ Yes

#### Request

```http
GET /api/dashboard/fcm-tokens/stats
Authorization: Bearer <token>
```

#### Response

**Success (200):**
```json
{
  "success": true,
  "data": {
    "total": 5000,
    "active": 4500,
    "expiringSoon": 150,
    "byDeviceType": {
      "android": 3000,
      "ios": 1400,
      "web": 100
    }
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `total` | integer | All tokens ever registered |
| `active` | integer | Currently active and not expired |
| `expiringSoon` | integer | Expiring within 7 days |
| `byDeviceType` | object | Active count by platform |

---

### POST `/api/dashboard/fcm-tokens/cleanup`

Manually trigger cleanup of expired/inactive tokens.

**Authentication Required**: ✅ Yes  
**Role Required**: `super_admin` only

#### Request

```http
POST /api/dashboard/fcm-tokens/cleanup
Authorization: Bearer <token>
```

#### Response

**Success (200):**
```json
{
  "success": true,
  "data": {
    "deleted": 250
  },
  "message": "Deleted 250 expired tokens"
}
```

**Error (403):**
```json
{
  "success": false,
  "error": "Only super_admin can trigger cleanup"
}
```

---

## Dashboard Statistics

### GET `/api/dashboard/stats`

Get combined dashboard statistics.

**Authentication Required**: ✅ Yes

#### Request

```http
GET /api/dashboard/stats
Authorization: Bearer <token>
```

#### Response

**Success (200):**
```json
{
  "success": true,
  "data": {
    "fcmTokens": {
      "total": 5000,
      "active": 4500,
      "expiringSoon": 150,
      "byDeviceType": {
        "android": 3000,
        "ios": 1400,
        "web": 100
      }
    },
    "notifications": {
      "total": 45,
      "sent": 30,
      "scheduled": 5,
      "draft": 10,
      "totalRecipients": 50000,
      "totalSuccessful": 48500
    }
  }
}
```

#### Example (Dashboard Widget)
```typescript
async function loadDashboardStats() {
  const response = await fetch('/api/dashboard/stats', {
    headers: { 'Authorization': `Bearer ${getToken()}` }
  });
  
  const { data } = await response.json();
  
  // Update widgets
  document.getElementById('active-devices').textContent = data.fcmTokens.active;
  document.getElementById('total-sent').textContent = data.notifications.sent;
  document.getElementById('success-rate').textContent = 
    `${((data.notifications.totalSuccessful / data.notifications.totalRecipients) * 100).toFixed(1)}%`;
}
```

---

### POST `/api/dashboard/notifications/cleanup`

Manually trigger cleanup of old notifications to keep database size small (< 5GB free tier).

**Authentication Required**: ✅ Yes  
**Role Required**: `super_admin` only

#### Request

```http
POST /api/dashboard/notifications/cleanup
Authorization: Bearer <token>
Content-Type: application/json
```

**Body (optional):**
```json
{
  "retention_days": 90
}
```

| Field | Type | Required | Default | Description |
|-------|------|----------|---------|-------------|
| `retention_days` | integer | No | 90 | Days to retain notifications (7-365) |

#### Response

**Success (200):**
```json
{
  "success": true,
  "data": {
    "deletedNotifications": 150,
    "deletedRecipients": 12500,
    "retentionDays": 90
  },
  "message": "Deleted 150 notifications and 12500 recipient records older than 90 days"
}
```

**What Gets Deleted:**
- Notifications with status: `sent`, `failed`, or `cancelled`
- Older than `retention_days` (based on `updated_at`)
- Associated recipient records

**What's Preserved:**
- Notifications with status: `draft` or `scheduled`
- All notifications within retention period

**Error (403):**
```json
{
  "success": false,
  "error": "Only super_admin can trigger cleanup"
}
```

#### Example
```typescript
async function cleanupOldNotifications(retentionDays = 90) {
  const response = await fetch('/api/dashboard/notifications/cleanup', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${getToken()}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ retention_days: retentionDays })
  });
  
  const result = await response.json();
  console.log(`Cleaned up ${result.data.deletedNotifications} notifications`);
  return result;
}
```

---

### GET `/api/dashboard/stats/database`

Get detailed database size statistics for monitoring storage usage.

**Authentication Required**: ✅ Yes  
**Role Required**: `super_admin` only

#### Request

```http
GET /api/dashboard/stats/database
Authorization: Bearer <token>
```

#### Response

**Success (200):**
```json
{
  "success": true,
  "data": {
    "fcmTokens": {
      "total": 5000,
      "active": 4500,
      "expired": 200
    },
    "notifications": {
      "total": 500,
      "byStatus": {
        "draft": 10,
        "scheduled": 5,
        "sending": 0,
        "sent": 450,
        "failed": 30,
        "cancelled": 5
      },
      "oldestDate": "2025-10-01T00:00:00Z",
      "recipientRecords": 25000
    },
    "estimatedSize": {
      "bytes": 28500000,
      "megabytes": 27.18,
      "freeQuotaPercent": "0.53%"
    }
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `fcmTokens.total` | integer | Total FCM tokens in database |
| `fcmTokens.active` | integer | Active (not deactivated) tokens |
| `fcmTokens.expired` | integer | Expired tokens (past expiration date) |
| `notifications.total` | integer | Total notifications |
| `notifications.byStatus` | object | Count by notification status |
| `notifications.oldestDate` | string | ISO8601 date of oldest notification |
| `notifications.recipientRecords` | integer | Total recipient junction records |
| `estimatedSize.bytes` | integer | Rough estimate of data size |
| `estimatedSize.megabytes` | number | Size in MB |
| `estimatedSize.freeQuotaPercent` | string | Percentage of D1 5GB free tier |

**Error (403):**
```json
{
  "success": false,
  "error": "Only super_admin can view database stats"
}
```

#### Example (Monitoring Dashboard)
```typescript
async function monitorDatabaseSize() {
  const response = await fetch('/api/dashboard/stats/database', {
    headers: { 'Authorization': `Bearer ${getToken()}` }
  });
  
  const { data } = await response.json();
  
  // Show warning if approaching free tier limit
  if (data.estimatedSize.megabytes > 4000) {
    console.warn('Database size approaching 5GB limit!');
    console.warn(`Current: ${data.estimatedSize.megabytes}MB`);
    console.warn(`Consider running notification cleanup.`);
  }
  
  return data;
}
```

---

## Complete API Client Example

```typescript
// api-client.ts
const API_BASE = 'https://kumpun-api.your-subdomain.workers.dev';

class KumpunAdminAPI {
  private token: string | null = null;

  constructor() {
    this.token = localStorage.getItem('authToken');
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown
  ): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    const response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });

    if (response.status === 401) {
      localStorage.removeItem('authToken');
      window.location.href = '/login';
      throw new Error('Unauthorized');
    }

    return response.json();
  }

  // Auth
  async login(email: string, password: string) {
    const result = await this.request<{
      success: boolean;
      data: { token: string; admin: object };
    }>('POST', '/api/dashboard/auth/login', { email, password });
    
    if (result.success) {
      this.token = result.data.token;
      localStorage.setItem('authToken', this.token);
    }
    return result;
  }

  // Notifications
  async getNotifications(page = 1, limit = 20, status?: string) {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (status) params.append('status', status);
    return this.request('GET', `/api/dashboard/notifications?${params}`);
  }

  async createNotification(data: {
    title: string;
    body: string;
    target_type: 'single' | 'multiple' | 'all';
    fcm_token_ids?: string[];
    image_url?: string;
    data?: Record<string, string>;
    scheduled_at?: string;
  }) {
    return this.request('POST', '/api/dashboard/notifications', data);
  }

  async sendNotification(id: string) {
    return this.request('POST', `/api/dashboard/notifications/${id}/send`);
  }

  async cancelNotification(id: string) {
    return this.request('POST', `/api/dashboard/notifications/${id}/cancel`);
  }

  async deleteNotification(id: string) {
    return this.request('DELETE', `/api/dashboard/notifications/${id}`);
  }

  // FCM Tokens
  async getFcmTokens(page = 1, limit = 50, deviceType?: string) {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (deviceType) params.append('device_type', deviceType);
    return this.request('GET', `/api/dashboard/fcm-tokens?${params}`);
  }

  async getFcmTokenStats() {
    return this.request('GET', '/api/dashboard/fcm-tokens/stats');
  }

  async cleanupTokens() {
    return this.request('POST', '/api/dashboard/fcm-tokens/cleanup');
  }

  // Dashboard
  async getDashboardStats() {
    return this.request('GET', '/api/dashboard/stats');
  }

  // Admin Info
  async getAuthInfo() {
    // No auth required for this endpoint
    const response = await fetch(`${API_BASE}/api/dashboard/auth/info`);
    return response.json();
  }

  async getCurrentAdmin() {
    return this.request('GET', '/api/dashboard/me');
  }
}

export const api = new KumpunAdminAPI();
```

### Keycloak-Aware API Client

When using Keycloak, modify the client to handle token refresh:

```typescript
// keycloak-api-client.ts
import Keycloak from 'keycloak-js';

const API_BASE = 'https://kumpun-api.your-subdomain.workers.dev';

class KumpunAdminAPIWithKeycloak {
  private keycloak: Keycloak | null = null;

  async initialize(): Promise<boolean> {
    const authInfo = await fetch(`${API_BASE}/api/dashboard/auth/info`)
      .then(r => r.json());

    if (authInfo.data.method === 'keycloak') {
      this.keycloak = new Keycloak({
        url: authInfo.data.keycloak.url,
        realm: authInfo.data.keycloak.realm,
        clientId: authInfo.data.keycloak.clientId,
      });

      return this.keycloak.init({
        onLoad: 'login-required',
        checkLoginIframe: false,
        pkceMethod: 'S256',
      });
    }

    return false; // Using legacy auth
  }

  private async getToken(): Promise<string> {
    if (!this.keycloak) {
      throw new Error('Keycloak not initialized');
    }

    // Refresh token if expires in 60 seconds
    try {
      await this.keycloak.updateToken(60);
    } catch {
      await this.keycloak.login();
    }

    return this.keycloak.token!;
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown
  ): Promise<T> {
    const token = await this.getToken();

    const response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (response.status === 401) {
      await this.keycloak?.login();
      throw new Error('Unauthorized');
    }

    return response.json();
  }

  // All the same methods as KumpunAdminAPI...
  async getCurrentAdmin() {
    return this.request('GET', '/api/dashboard/me');
  }

  async getNotifications(page = 1, limit = 20, status?: string) {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (status) params.append('status', status);
    return this.request('GET', `/api/dashboard/notifications?${params}`);
  }

  // ... other methods
}

export const keycloakApi = new KumpunAdminAPIWithKeycloak();
```

---

## Changelog

| Version | Date | Changes |
|---------|------|---------|
| 1.3.0 | 2025-12-25 | Added admin user management endpoints (CRUD) |
| 1.2.0 | 2025-12-25 | Added notification cleanup and database stats endpoints |
| 1.1.0 | 2025-12-25 | Added Keycloak SSO support, `/auth/info` and `/me` endpoints |
| 1.0.0 | 2025-12-25 | Initial API release |
