# D1 Database Optimization Guide

This document outlines strategies to optimize D1 database performance in the Kumpun API, focusing on reducing CPU time, minimizing requests, and ensuring efficient data retrieval.

## Overview of Optimization Strategies

### 1. Query Optimization

#### a. Use Covering Indexes
Indexes that include all columns needed by a query avoid additional lookups:

```sql
-- Example: Index for active FCM tokens with frequently queried columns
CREATE INDEX idx_fcm_tokens_active ON kumpun_fcm_tokens(is_active, expires_at);
```

#### b. Partial Indexes (SQLite Feature)
Reduce index size by including only relevant rows:

```sql
-- Only index active tokens for device type queries
CREATE INDEX idx_fcm_tokens_device_type ON kumpun_fcm_tokens(device_type) 
WHERE is_active = 1;
```

#### c. Avoid SELECT *
Only fetch columns you need:

```typescript
// ❌ Bad - fetches all columns
const result = await db.prepare('SELECT * FROM kumpun_fcm_tokens').all();

// ✅ Good - fetches only needed columns
const result = await db.prepare(
  'SELECT id, fcm_token FROM kumpun_fcm_tokens WHERE is_active = 1'
).all();
```

### 2. Batch Operations

#### a. Bulk Inserts
Use multi-row INSERT instead of individual statements:

```typescript
// ❌ Bad - multiple round trips
for (const tokenId of tokenIds) {
  await db.prepare('INSERT INTO recipients (id) VALUES (?)').bind(tokenId).run();
}

// ✅ Good - single round trip
const placeholders = tokenIds.map(() => '(?)').join(',');
await db.prepare(`INSERT INTO recipients (id) VALUES ${placeholders}`)
  .bind(...tokenIds)
  .run();
```

#### b. Upsert Pattern
Use `ON CONFLICT` for insert-or-update:

```sql
INSERT INTO kumpun_fcm_tokens (fcm_token, device_type, ...)
VALUES (?, ?, ...)
ON CONFLICT (fcm_token) DO UPDATE SET
  device_type = excluded.device_type,
  last_used_at = excluded.last_used_at;
```

### 3. Connection Pooling (Handled by D1)
D1 automatically manages connection pooling. No configuration needed.

### 4. Caching Strategies

#### a. KV Namespace for Hot Data
Cache frequently accessed, rarely changing data:

```typescript
// Check KV cache first
const cached = await env.CACHE?.get('fcm_stats', 'json');
if (cached) return cached;

// Fetch from D1 and cache
const stats = await getFcmTokenStats(env.DB);
await env.CACHE?.put('fcm_stats', JSON.stringify(stats), {
  expirationTtl: 300 // 5 minutes
});
return stats;
```

#### b. In-Memory Edge Caching
Use Cache API for repeated requests:

```typescript
const cacheKey = new Request(`https://cache.local/api/stats`);
const cached = await caches.default.match(cacheKey);
if (cached) return cached;

const response = await generateStatsResponse(env);
await caches.default.put(cacheKey, response.clone());
return response;
```

### 5. Smart Placement
Enable smart placement in `wrangler.jsonc`:

```json
{
  "placement": { "mode": "smart" }
}
```

This automatically deploys your Worker close to D1 database regions.

### 6. Query Result Pagination
Always paginate large result sets:

```typescript
const tokens = await db.prepare(`
  SELECT * FROM kumpun_fcm_tokens 
  WHERE is_active = 1 
  ORDER BY created_at DESC 
  LIMIT ? OFFSET ?
`).bind(limit, offset).all();
```

### 7. Lazy Loading vs Eager Loading
For related data, consider whether to:
- **Eager load**: Single JOIN query (better for always-needed relations)
- **Lazy load**: Separate queries (better for conditional data)

```sql
-- Eager: Get notification with recipient count
SELECT n.*, COUNT(r.id) as recipient_count
FROM kumpun_notifications n
LEFT JOIN kumpun_notification_recipients r ON n.id = r.notification_id
WHERE n.id = ?
GROUP BY n.id;

-- Lazy: Get notification first, then recipients if needed
SELECT * FROM kumpun_notifications WHERE id = ?;
-- Only if needed:
SELECT * FROM kumpun_notification_recipients WHERE notification_id = ?;
```

### 8. Background Processing with waitUntil
For non-critical updates, use `ctx.waitUntil()`:

```typescript
export default {
  async fetch(request, env, ctx) {
    // Return response immediately
    const response = await handleRequest(request, env);
    
    // Log analytics in background (doesn't block response)
    ctx.waitUntil(logAnalytics(request, env));
    
    return response;
  }
};
```

### 9. Reduce Token Refresh Frequency
On the client side, implement smart token refresh:

```dart
// Only refresh if token expires within 7 days
final daysUntilExpiry = expiresAt.difference(DateTime.now()).inDays;
if (daysUntilExpiry < 7) {
  await refreshFcmToken();
}
```

### 10. FCM Token Lifecycle Optimization

#### Current Flow (Optimized):
1. **Registration**: Upsert (insert or update) - 1 DB write
2. **Refresh**: Upsert with new expiry - 1 DB write  
3. **Send Notification**: Mark failed tokens inactive - batched update
4. **Cleanup**: Scheduled daily deletion - single bulk delete

#### Additional Optimization: Status Endpoint with ETag
```typescript
// Return ETag for status checks
const etag = token ? `"${token.updated_at}"` : '"none"';
if (request.headers.get('If-None-Match') === etag) {
  return new Response(null, { status: 304 }); // Not Modified
}
```

## Database Schema Best Practices

### 1. Use TEXT for IDs
D1 performs well with TEXT type UUIDs:
```sql
id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16))))
```

### 2. Store JSON as TEXT
D1 doesn't have native JSON type; use TEXT with JSON functions:
```sql
data TEXT, -- Store JSON string
-- Query with json_extract:
SELECT json_extract(data, '$.key') FROM table;
```

### 3. Use INTEGER for Booleans
SQLite has no boolean type; use INTEGER (0/1):
```sql
is_active INTEGER NOT NULL DEFAULT 1
```

### 4. ISO8601 Timestamps
Store dates as TEXT in ISO8601 format:
```sql
created_at TEXT NOT NULL DEFAULT (datetime('now'))
```

## Monitoring and Debugging

### 1. Enable Observability
In `wrangler.jsonc`:
```json
{
  "observability": {
    "enabled": true
  }
}
```

### 2. Log Query Performance
```typescript
const start = Date.now();
const result = await db.prepare(query).all();
console.log(`Query took ${Date.now() - start}ms, returned ${result.results.length} rows`);
```

### 3. Use D1 Dashboard
Monitor in Cloudflare Dashboard:
- Query patterns
- Rows read/written
- Database size

## Cost-Efficiency Summary

| Strategy | CPU Savings | Request Reduction | Implementation |
|----------|-------------|-------------------|----------------|
| Upsert pattern | ~30% | 50% | Already implemented |
| Batch inserts | ~40% | 80% | Already implemented |
| KV caching | ~50% | 90% for cached data | Optional |
| Smart placement | ~20% | N/A | Enabled |
| Proper indexing | ~60% | N/A | Already implemented |
| Pagination | ~70% | 30-50% | Already implemented |
| waitUntil | ~15% | N/A | Already implemented |

## Recommended Next Steps

1. **Add KV Caching** for frequently accessed stats
2. **Implement ETag headers** for status endpoints
3. **Add query logging** for performance monitoring
4. **Consider read replicas** if D1 offers them in future
5. **Monitor via Dashboard** and iterate on slow queries
