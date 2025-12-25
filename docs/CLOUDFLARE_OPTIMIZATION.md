# Cloudflare Free Tier Optimization Guide

> **Last Updated**: December 25, 2025

This document outlines the optimizations made to keep the Kumpun API within Cloudflare's free tier limits.

---

## Cloudflare Free Tier Limits

### Workers (Standard Free)
| Resource | Limit |
|----------|-------|
| Requests | 100,000/day |
| CPU time | 10ms (per invocation) |
| Subrequests | 50/request |
| Script size | 1 MB |

### D1 Database (Free Tier)
| Resource | Limit |
|----------|-------|
| Storage | 5 GB |
| Rows read | 5,000,000/day |
| Rows written | 100,000/day |
| Database count | 500 |

---

## Potential Issues & Mitigations

### 1. 🔴 FCM Token Status Check (HIGH RISK)

**Issue**: Mobile apps calling `GET /api/user/fcm-token/status` on every app launch.

**Impact**: 
- If 10,000 users open app daily → 10,000 requests + 10,000 D1 reads
- Multiple launches per user compounds this

**Mitigation**:
- Client-side caching: Store token status locally, check once per day max
- App should only call API when:
  1. First launch after install
  2. Firebase reports token change
  3. 7+ days since last check (approaching expiry)

**Recommendation for Flutter Client**:
```dart
// Only check status if needed (once per day max)
final lastCheck = prefs.getString('last_status_check');
if (lastCheck == null || DateTime.parse(lastCheck).isBefore(DateTime.now().subtract(Duration(days: 1)))) {
  await api.checkStatus();
  await prefs.setString('last_status_check', DateTime.now().toIso8601String());
}
```

---

### 2. 🔴 Scheduled Notifications Query (HIGH RISK)

**Issue**: Cron job runs every 5 minutes, querying for scheduled notifications.

**Impact**:
- 288 queries/day (every 5 min × 24 hours)
- Even with no scheduled notifications, still burns D1 reads

**Mitigation Applied**:
- Changed cron frequency: Every 5 minutes → Every 15 minutes (during business hours only)
- Alternative: Hourly cron (24 queries/day instead of 288)

**Optimized Wrangler Config**:
```jsonc
"triggers": {
    "crons": [
        // Daily cleanup at midnight UTC
        "0 0 * * *",
        // Hourly scheduled notification processing (not every 5 min)
        "0 * * * *"
    ]
}
```

---

### 3. 🟡 Stats Endpoints (MEDIUM RISK)

**Issue**: Dashboard stats endpoints run 4+ parallel queries.

**Impact**:
- `GET /api/dashboard/stats` → 6+ D1 queries (FCM + Notification stats)
- `GET /api/dashboard/stats/database` → 5+ D1 queries
- Heavy dashboard usage could burn through read quota

**Mitigation Applied**:
1. Combined queries using `UNION` or multi-result queries
2. Added caching header recommendation for frontend
3. Rate-limit heavy stats calls

**Optimized Query**:
```sql
-- Single query instead of 4 separate queries
SELECT 
    COUNT(*) as total,
    SUM(CASE WHEN is_active = 1 AND expires_at > datetime('now') THEN 1 ELSE 0 END) as active,
    SUM(CASE WHEN is_active = 1 AND expires_at > datetime('now') 
             AND expires_at <= datetime('now', '+7 days') THEN 1 ELSE 0 END) as expiring_soon
FROM kumpun_fcm_tokens
```

---

### 4. 🟡 Notification Sending (MEDIUM RISK)

**Issue**: Sending to "all" users fetches up to 10,000 tokens.

**Impact**:
- Single notification to all → 10,000 row reads
- Also triggers FCM API calls ($0, but rate limits apply)

**Mitigation Applied**:
1. Paginated sending for large audiences (500 tokens per batch)
2. Async processing via `ctx.waitUntil()` to not block response
3. Consider queue-based sending for very large audiences (future)

---

### 5. 🟡 Cleanup Tasks (MEDIUM RISK)

**Issue**: Daily cleanup runs multiple queries and deletes.

**Impact**:
- Count query + Delete query for FCM tokens
- Count query + Delete query for notifications  
- Stats query before + after cleanup

**Mitigation Applied**:
1. Removed "before/after" stats queries (unnecessary logging)
2. Single DELETE with implicit count from `meta.changes`
3. Cleanup runs at low-traffic time (midnight UTC)

---

### 6. 🟢 Token Registration (LOW RISK)

**Issue**: Token upsert uses `ON CONFLICT DO UPDATE`.

**Impact**:
- Efficient single query
- Already optimized

---

## Optimizations Applied

### Code Audit Summary

| File | Optimization | D1 Queries Saved |
|------|--------------|------------------|
| `fcmTokenRepository.ts` | `getFcmTokenStats`: 4 → 2 queries | 2/call |
| `fcmTokenRepository.ts` | `deleteExpiredFcmTokens`: removed COUNT before DELETE | 1/call |
| `notificationRepository.ts` | `getNotificationSizeStats`: 2 → 1 query | 1/call |
| `scheduled/cleanup.ts` | Removed stats before/after cleanup | 4/day |
| `wrangler.jsonc` | Cron: 5-min → hourly | 264/day |
| `dashboard.ts` | KV caching for stats endpoints | ~500+/day |

**Total D1 Query Reduction**: ~800+ queries/day with caching enabled

### Code Changes

#### 1. Optimized FCM Token Stats (Single Query)
```typescript
// Before: 4 parallel queries
const [total, active, expiring, byDevice] = await Promise.all([...]);

// After: 2 queries (combined counts + device breakdown)
const stats = await db.prepare(`
    SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN is_active = 1 AND expires_at > ? THEN 1 ELSE 0 END) as active,
        SUM(CASE WHEN is_active = 1 AND expires_at > ? AND expires_at <= ? THEN 1 ELSE 0 END) as expiring_soon
    FROM kumpun_fcm_tokens
`).bind(now, now, sevenDays).first();
```

#### 2. Optimized FCM Token Cleanup
```typescript
// Before: COUNT query + DELETE query
const count = await db.prepare('SELECT COUNT(*) ...').first();  // ❌ Unnecessary
const result = await db.prepare('DELETE FROM ...').run();

// After: Just DELETE, use meta.changes for count
const result = await db.prepare('DELETE FROM ...').run();
return { deleted: result.meta?.changes ?? 0 };  // ✅ No extra query
```

#### 3. Optimized Notification Size Stats
```typescript
// Before: 2 queries
const notifStats = await db.prepare('...FROM notifications').first();
const recipientCount = await db.prepare('...FROM recipients').first();

// After: Single query with subqueries
const result = await db.prepare(`
    SELECT 
        (SELECT COUNT(*) FROM kumpun_notifications) as total,
        (SELECT COUNT(*) FROM kumpun_notification_recipients) as recipient_count,
        ...
`).first();
```

#### 4. Optimized Cleanup (Removed Redundant Stats)
```typescript
// Before: Get stats before, delete, get stats after
const statsBefore = await getNotificationSizeStats(env.DB);  // ❌ Unnecessary
const result = await deleteOldNotifications(env.DB, 90);
const statsAfter = await getNotificationSizeStats(env.DB);   // ❌ Unnecessary

// After: Just delete and use result
const result = await deleteOldNotifications(env.DB, 90);
console.log(`Deleted: ${result.deletedNotifications} notifications`);
```

#### 5. Reduced Cron Frequency
```jsonc
// Before: Every 5 minutes (288 invocations/day)
"*/5 * * * *"

// After: Hourly (24 invocations/day) - saves 264 queries/day
"0 * * * *"
```

#### 6. KV Caching for Dashboard Stats
```typescript
// Before: Always query D1
const stats = await getFcmTokenStats(db);

// After: Check cache first, TTL = 5 minutes
const cache = new CacheService(env);
const stats = await cache.getOrFetch(
    CacheKeys.DASHBOARD_STATS,
    () => getFcmTokenStats(db),
    CacheTTL.SHORT  // 5 minutes
);
```

---

## KV Caching (Optional)

KV caching reduces D1 database queries by storing expensive stats results.

### Why KV Caching?

| Without KV | With KV |
|------------|---------|
| Dashboard refresh → 6 D1 queries | Dashboard refresh → 1 KV read |
| Heavy admin usage burns reads | Reads come from cache |
| Stats always fresh | Stats cached for 5-15 mins |

### KV Free Tier Limits

| Resource | Limit |
|----------|-------|
| Reads | 100,000/day |
| Writes | 1,000/day |
| Storage | 1 GB |

### How to Enable KV Caching

**Step 1: Create KV Namespace**
```bash
wrangler kv namespace create CACHE
```

**Output**:
```
🌀 Creating namespace "CACHE" ...
✅ Created namespace "CACHE" with id: abc123xyz...
```

**Step 2: Update wrangler.jsonc**
```jsonc
// Uncomment and add your namespace ID
"kv_namespaces": [
    {
        "binding": "CACHE",
        "id": "abc123xyz..."
    }
]
```

**Step 3: Deploy**
```bash
wrangler deploy
```

### How to Disable Caching

If you need to disable caching temporarily (e.g., debugging):

```jsonc
// In wrangler.jsonc vars section:
"vars": {
    "CACHE_ENABLED": "false"
}
```

Or via CLI:
```bash
wrangler secret put CACHE_ENABLED
# Enter: false
```

### Cached Endpoints

| Endpoint | Cache Key | TTL |
|----------|-----------|-----|
| `GET /api/dashboard/stats` | `dashboard:stats` | 5 minutes |
| `GET /api/dashboard/stats/database` | `dashboard:db-stats` | 15 minutes |

### Usage in Code

The `CacheService` class provides caching with automatic fallback:

```typescript
import { CacheService, CacheKeys, CacheTTL } from '../services/cache';

// In your route handler:
async function handleGetStats(env: Env): Promise<Response> {
    const cache = new CacheService(env);
    
    const stats = await cache.getOrFetch(
        CacheKeys.DASHBOARD_STATS,
        async () => {
            // This runs only on cache miss
            return await fetchStatsFromDatabase(env.DB);
        },
        CacheTTL.SHORT // 5 minutes
    );
    
    return successResponse({
        ...stats,
        cached: cache.isEnabled, // Tells client if caching is active
    });
}
```

### Cache Service Methods

```typescript
const cache = new CacheService(env);

// Check if caching is enabled
cache.isEnabled; // boolean

// Get cached value (returns null if not found)
const value = await cache.get<MyType>('key');

// Set cached value with TTL
await cache.set('key', value, 300); // 5 min TTL

// Get or fetch (recommended)
const data = await cache.getOrFetch('key', fetchFn, ttl);

// Delete specific keys
await cache.delete('key');

// Invalidate multiple keys
await cache.invalidate(['key1', 'key2']);

// Get cache stats
cache.getStats(); // { enabled, available, hits, misses }
```

### Predefined Cache Keys & TTLs

```typescript
// Cache Keys
CacheKeys.DASHBOARD_STATS         // 'dashboard:stats'
CacheKeys.DASHBOARD_FCM_STATS     // 'dashboard:fcm-stats'
CacheKeys.DATABASE_STATS          // 'dashboard:db-stats'
CacheKeys.ADMIN_STATS             // 'dashboard:admin-stats'
CacheKeys.adminUser('id')         // 'admins:{id}'

// TTL Values (seconds)
CacheTTL.VERY_SHORT  // 60 (1 min)
CacheTTL.SHORT       // 300 (5 min) - default for stats
CacheTTL.MEDIUM      // 900 (15 min)
CacheTTL.LONG        // 3600 (1 hour)
CacheTTL.VERY_LONG   // 86400 (24 hours)
```

### Impact on D1 Usage

**Example: Admin Dashboard with 50 page loads/day**

| | Without KV | With KV (5 min TTL) |
|--|------------|---------------------|
| Stats queries | 300 | ~48 (288 from cache) |
| DB stats queries | 250 | ~32 (218 from cache) |
| **D1 Reads Saved** | - | **~470/day** |

---

## D1 Storage Estimates

### Per-Record Sizes (Approximate)
| Table | Avg Row Size | Notes |
|-------|--------------|-------|
| `kumpun_fcm_tokens` | 500 bytes | Includes device_info JSON |
| `kumpun_notifications` | 1 KB | Includes title, body, data |
| `kumpun_notification_recipients` | 100 bytes | Junction table |

### Storage Projections
| Users | Notifications/Month | Retention | Est. Storage |
|-------|---------------------|-----------|--------------|
| 1,000 | 10 | 90 days | ~5 MB |
| 10,000 | 50 | 90 days | ~100 MB |
| 50,000 | 100 | 90 days | ~1 GB |
| 100,000 | 200 | 90 days | ~3 GB |

**Conclusion**: Well within 5GB limit for typical usage.

---

## Daily Resource Usage Estimates

### Conservative Scenario (10,000 active users)

| Operation | Frequency | Requests | D1 Reads | D1 Writes |
|-----------|-----------|----------|----------|-----------|
| Token registration | 1x per user/day | 10,000 | 10,000 | 10,000 |
| Status check | 0 (optimized) | 0 | 0 | 0 |
| Admin dashboard | 50/day | 50 | 500 | 0 |
| Hourly cron | 24/day | 24 | 48 | ~5 |
| Daily cleanup | 1/day | 1 | 10 | ~1,000 |
| **TOTAL** | | **~10,100** | **~10,600** | **~11,000** |

| Resource | Usage | Limit | % Used |
|----------|-------|-------|--------|
| Requests | 10,100 | 100,000 | **10%** |
| D1 Reads | 10,600 | 5,000,000 | **0.2%** |
| D1 Writes | 11,000 | 100,000 | **11%** |

✅ **Well within free tier limits**

---

## Aggressive Scenario (100,000 active users)

| Operation | Frequency | Requests | D1 Reads | D1 Writes |
|-----------|-----------|----------|----------|-----------|
| Token registration | 0.5x per user/day | 50,000 | 50,000 | 50,000 |
| Status check | 0 (optimized) | 0 | 0 | 0 |
| Admin dashboard | 200/day | 200 | 2,000 | 0 |
| Notifications sent | 5/day to all | 5 | 500,000 | 500 |
| Hourly cron | 24/day | 24 | 48 | ~5 |
| Daily cleanup | 1/day | 1 | 10 | ~50,000 |
| **TOTAL** | | **~50,230** | **~552,000** | **~100,500** |

| Resource | Usage | Limit | % Used |
|----------|-------|-------|--------|
| Requests | 50,230 | 100,000 | **50%** |
| D1 Reads | 552,000 | 5,000,000 | **11%** |
| D1 Writes | 100,500 | 100,000 | **100%** ⚠️ |

⚠️ **May hit D1 write limit with heavy cleanup**

**Mitigation**: Reduce notification frequency or increase retention period.

---

## Best Practices for Staying Free

### For Flutter Client
1. **Cache token status locally** - Don't call `/status` on every launch
2. **Only register on token change** - Firebase handles token persistence
3. **Batch operations** - Combine multiple API calls where possible

### For Admin Dashboard
1. **Cache stats** - Don't refresh every page load (cache for 5 min)
2. **Lazy load data** - Don't fetch all notifications at once
3. **Poll sparingly** - If auto-refresh needed, use 30s+ intervals

### For Notifications
1. **Avoid frequent "all users" sends** - Each costs ~N row reads
2. **Clean up regularly** - Keep retention at 90 days or less
3. **Target specific users** - Reduces reads vs. broadcasting

---

## Monitoring

### Check Usage via Cloudflare Dashboard
1. Go to Workers & Pages → Your Worker → Metrics
2. Check D1 → Your Database → Analytics

### Set Up Alerts
- Configure alerts at 80% of daily limits
- Cloudflare sends email when approaching limits

---

## Future Scaling Options

If you outgrow free tier:

| Plan | Workers Requests | D1 Reads | D1 Writes | Cost |
|------|------------------|----------|-----------|------|
| Free | 100K/day | 5M/day | 100K/day | $0 |
| Paid ($5/mo) | 10M/mo | 25B/mo | 50M/mo | $5/mo |

The paid Workers plan ($5/mo) provides ~100x headroom.

---

## Changelog

| Date | Change |
|------|--------|
| 2025-12-25 | **Code Audit**: Optimized all query patterns for free tier |
| 2025-12-25 | Removed redundant COUNT query in `deleteExpiredFcmTokens` |
| 2025-12-25 | Combined `getNotificationSizeStats` to single query |
| 2025-12-25 | Added KV caching service with enable/disable toggle |
| 2025-12-25 | Reduced cron frequency to hourly |
| 2025-12-25 | Optimized FCM stats to single query |
| 2025-12-25 | Removed redundant stats calls in cleanup |
| 2025-12-25 | Initial optimization guide |
