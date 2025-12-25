# Kumpun API

A Cloudflare Worker-based API for multi-schema D1 database operations supporting Volkstech and Kumpun applications.

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                        Cloudflare Worker                         │
│                         (kumpun-api)                             │
├─────────────────────────────────────────────────────────────────┤
│                                                                   │
│  ┌─────────────────┐    ┌──────────────────────────────────────┐│
│  │   User API      │    │          Dashboard API                ││
│  │  /api/user/*    │    │        /api/dashboard/*               ││
│  │                 │    │                                        ││
│  │ - FCM Register  │    │ - Auth (Login)                        ││
│  │ - FCM Refresh   │    │ - Notifications CRUD                  ││
│  │ - FCM Status    │    │ - Send Notifications                  ││
│  │ - FCM Unregister│    │ - FCM Token Management                ││
│  └─────────────────┘    │ - Dashboard Statistics                ││
│                         └──────────────────────────────────────┘│
│                                                                   │
│  ┌─────────────────────────────────────────────────────────────┐│
│  │                    Scheduled Jobs (Cron)                      ││
│  │  - Daily: Cleanup expired FCM tokens (127 days)              ││
│  │  - Every 5 min: Process scheduled notifications              ││
│  └─────────────────────────────────────────────────────────────┘│
│                                                                   │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                     D1 Database (SQLite)                         │
│         volkstech-staging (staging) / volkstech (prod)           │
├─────────────────────────────────────────────────────────────────┤
│                                                                   │
│  VOLKSTECH SCHEMA                  KUMPUN SCHEMA                 │
│  ┌───────────────────┐           ┌───────────────────┐          │
│  │ volkstech_admin_  │           │ kumpun_users      │          │
│  │ users             │           │ (auto-synced)     │          │
│  │ - id              │ triggers  │ - id              │          │
│  │ - email           │ ───────►  │ - volkstech_user_ │          │
│  │ - password_hash   │           │   id              │          │
│  │ - role            │           │ - name            │          │
│  └───────────────────┘           └───────────────────┘          │
│                                                                   │
│  ┌───────────────────┐           ┌───────────────────┐          │
│  │ volkstech_users   │           │ kumpun_fcm_tokens │          │
│  │ - id              │           │ (NOT linked to    │          │
│  │ - email           │           │  users)           │          │
│  │ - phone           │           │ - fcm_token       │          │
│  │ - auth_provider   │           │ - device_type     │          │
│  └───────────────────┘           │ - expires_at      │          │
│                                   └───────────────────┘          │
│                                                                   │
│                                   ┌───────────────────┐          │
│                                   │ kumpun_           │          │
│                                   │ notifications     │          │
│                                   │ - title           │          │
│                                   │ - body            │          │
│                                   │ - target_type     │          │
│                                   │ - status          │          │
│                                   └───────────────────┘          │
│                                                                   │
│                                   ┌───────────────────┐          │
│                                   │ kumpun_           │          │
│                                   │ notification_     │          │
│                                   │ recipients        │          │
│                                   │ (for targeted)    │          │
│                                   └───────────────────┘          │
│                                                                   │
└─────────────────────────────────────────────────────────────────┘
```

## Setup Instructions

### 1. Create D1 Databases

```bash
# Create staging database
wrangler d1 create volkstech-staging

# Create production database
wrangler d1 create volkstech
```

After creation, update the `database_id` values in `wrangler.jsonc`.

### 2. Run Migrations

```bash
# Staging environment
wrangler d1 execute volkstech-staging --file=./migrations/0001_initial_schema.sql

# Production environment
wrangler d1 execute volkstech --file=./migrations/0001_initial_schema.sql --env production
```

### 3. Set Secrets

```bash
# FCM credentials
wrangler secret put FCM_SERVER_KEY
wrangler secret put FCM_PROJECT_ID

# Admin JWT secret
wrangler secret put ADMIN_JWT_SECRET
```

### 4. Create Initial Admin User

```bash
# Generate password hash (use the hashPassword function or a separate script)
# Then insert directly into D1

wrangler d1 execute volkstech-staging --command "
INSERT INTO volkstech_admin_users (id, email, name, password_hash, role, is_active, created_at, updated_at)
VALUES (
  lower(hex(randomblob(16))),
  'admin@example.com',
  'Admin User',
  '<your-password-hash>',
  'super_admin',
  1,
  datetime('now'),
  datetime('now')
);
"
```

### 5. Development

```bash
# Start local development server
npm run dev

# Run tests
npm test

# Deploy to staging
npm run deploy

# Deploy to production
npm run deploy -- --env production
```

## API Reference

### User API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/user/fcm-token` | Register/update FCM token |
| DELETE | `/api/user/fcm-token` | Unregister FCM token |
| PUT | `/api/user/fcm-token/refresh` | Refresh FCM token |
| GET | `/api/user/fcm-token/status?token=xxx` | Check token status |

### Dashboard API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/dashboard/auth/login` | Admin login |
| GET | `/api/dashboard/notifications` | List notifications |
| POST | `/api/dashboard/notifications` | Create notification |
| GET | `/api/dashboard/notifications/:id` | Get notification |
| POST | `/api/dashboard/notifications/:id/send` | Send notification |
| POST | `/api/dashboard/notifications/:id/cancel` | Cancel scheduled notification |
| DELETE | `/api/dashboard/notifications/:id` | Delete notification |
| GET | `/api/dashboard/fcm-tokens` | List FCM tokens |
| GET | `/api/dashboard/fcm-tokens/stats` | Get FCM token stats |
| POST | `/api/dashboard/fcm-tokens/cleanup` | Trigger manual cleanup |
| GET | `/api/dashboard/stats` | Get dashboard statistics |

## Optimization Strategies

### CPU Time Optimization

1. **Upsert Operations**: FCM token registration uses `ON CONFLICT ... DO UPDATE` to reduce database writes
2. **Batch Processing**: Notifications are sent in parallel with concurrency limits (default: 10)
3. **Smart Placement**: Worker is automatically deployed closest to D1 database
4. **Minimal Response Payloads**: User API returns only essential data
5. **Indexed Queries**: All frequent queries use optimized indexes

### Request Reduction

1. **Token Expiry Extension**: Each token refresh resets 127-day expiry
2. **Automatic Token Invalidation**: Failed FCM sends mark tokens inactive
3. **Scheduled Cleanup**: Expired tokens are batch-deleted daily
4. **Status Caching**: Consider adding KV cache for token status checks

### D1 Optimization Tips

1. **Use Transactions**: For multi-table operations, wrap in D1 transactions
2. **Limit Result Sets**: Always use pagination (LIMIT/OFFSET)
3. **Avoid N+1 Queries**: Use JOINs or batch fetching
4. **Index Strategy**: 
   - Composite indexes for frequent filters
   - Partial indexes where applicable (e.g., `WHERE is_active = 1`)

## FCM Token Expiry Management

FCM tokens expire after ~127 days by default. This system handles expiry:

1. **On Registration**: `expires_at` is set to `now + 127 days`
2. **On Refresh**: `expires_at` is reset to `now + 127 days`
3. **On Send Failure**: Tokens with registration errors are marked inactive
4. **Daily Cleanup**: Scheduled job deletes expired/inactive tokens

## Environment Variables

| Variable | Description | Example |
|----------|-------------|---------|
| `ENVIRONMENT` | `staging` or `production` | `staging` |
| `FCM_SERVER_KEY` | Firebase server key or OAuth token | (secret) |
| `FCM_PROJECT_ID` | Firebase project ID | `my-firebase-project` |
| `ADMIN_JWT_SECRET` | Secret for admin JWT tokens | (secret) |

## Directory Structure

```
kumpun-api/
├── migrations/
│   └── 0001_initial_schema.sql    # D1 database schema
├── src/
│   ├── index.ts                   # Main worker entry point
│   ├── types/
│   │   └── env.ts                 # TypeScript type definitions
│   ├── routes/
│   │   ├── user.ts                # User API routes
│   │   └── dashboard.ts           # Admin dashboard routes
│   ├── repositories/
│   │   ├── fcmTokenRepository.ts  # FCM token database operations
│   │   └── notificationRepository.ts # Notification database operations
│   ├── services/
│   │   └── fcm.ts                 # Firebase Cloud Messaging service
│   ├── scheduled/
│   │   └── cleanup.ts             # Cron job handlers
│   └── utils/
│       ├── auth.ts                # Authentication utilities
│       └── response.ts            # Response helpers
├── test/
├── wrangler.jsonc                 # Wrangler configuration
├── tsconfig.json
└── package.json
```

## License

Proprietary - All rights reserved
