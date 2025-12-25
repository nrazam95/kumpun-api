/**
 * KV Cache Service
 * 
 * Provides a simple caching layer using Cloudflare KV.
 * 
 * Features:
 * - Enable/disable via environment variable
 * - Graceful fallback when KV is not configured
 * - TTL support for automatic expiration
 * - Type-safe get/set operations
 * - Cache key namespacing
 * 
 * Usage:
 *   const cache = new CacheService(env);
 *   
 *   // Cache a value
 *   await cache.set('user:123', userData, 3600); // 1 hour TTL
 *   
 *   // Get cached value
 *   const user = await cache.get<User>('user:123');
 *   
 *   // Get with fallback
 *   const stats = await cache.getOrFetch('stats', () => fetchStats(), 300);
 */

import { Env } from '../types/env';

export interface CacheOptions {
    /** Time-to-live in seconds (default: 300 = 5 minutes) */
    ttl?: number;
    /** Cache key prefix for namespacing */
    prefix?: string;
}

export interface CacheStats {
    enabled: boolean;
    available: boolean;
    hits: number;
    misses: number;
}

/**
 * KV Cache Service
 * 
 * Configurable caching with enable/disable support.
 */
export class CacheService {
    private readonly kv: KVNamespace | undefined;
    private readonly enabled: boolean;
    private readonly prefix: string;

    // Stats tracking (in-memory, resets on worker restart)
    private stats = {
        hits: 0,
        misses: 0,
    };

    /**
     * Create a new cache service
     * 
     * @param env - Environment bindings
     * @param options - Cache configuration
     */
    constructor(env: Env, options?: CacheOptions) {
        this.kv = env.CACHE;
        this.prefix = options?.prefix || 'kumpun';

        // Check if caching is enabled:
        // 1. CACHE KV namespace must be bound
        // 2. CACHE_ENABLED env var must NOT be 'false'
        const cacheDisabled = env.CACHE_ENABLED === 'false';
        this.enabled = !!this.kv && !cacheDisabled;

        if (!this.kv) {
            console.log('[Cache] KV namespace not bound - caching disabled');
        } else if (cacheDisabled) {
            console.log('[Cache] Caching disabled via CACHE_ENABLED=false');
        } else {
            console.log('[Cache] Caching enabled');
        }
    }

    /**
     * Check if caching is enabled and available
     */
    get isEnabled(): boolean {
        return this.enabled;
    }

    /**
     * Get cache statistics
     */
    getStats(): CacheStats {
        return {
            enabled: this.enabled,
            available: !!this.kv,
            hits: this.stats.hits,
            misses: this.stats.misses,
        };
    }

    /**
     * Build full cache key with prefix
     */
    private buildKey(key: string): string {
        return `${this.prefix}:${key}`;
    }

    /**
     * Get a value from cache
     * 
     * @param key - Cache key
     * @returns Cached value or null if not found/expired
     */
    async get<T>(key: string): Promise<T | null> {
        if (!this.enabled || !this.kv) {
            return null;
        }

        try {
            const fullKey = this.buildKey(key);
            const cached = await this.kv.get(fullKey, 'json');

            if (cached !== null) {
                this.stats.hits++;
                console.log(`[Cache] HIT: ${key}`);
                return cached as T;
            }

            this.stats.misses++;
            console.log(`[Cache] MISS: ${key}`);
            return null;
        } catch (error) {
            console.error(`[Cache] Error getting ${key}:`, error);
            this.stats.misses++;
            return null;
        }
    }

    /**
     * Set a value in cache
     * 
     * @param key - Cache key
     * @param value - Value to cache (must be JSON serializable)
     * @param ttl - Time-to-live in seconds (default: 300)
     */
    async set<T>(key: string, value: T, ttl: number = 300): Promise<boolean> {
        if (!this.enabled || !this.kv) {
            return false;
        }

        try {
            const fullKey = this.buildKey(key);
            await this.kv.put(fullKey, JSON.stringify(value), {
                expirationTtl: ttl,
            });
            console.log(`[Cache] SET: ${key} (TTL: ${ttl}s)`);
            return true;
        } catch (error) {
            console.error(`[Cache] Error setting ${key}:`, error);
            return false;
        }
    }

    /**
     * Delete a value from cache
     * 
     * @param key - Cache key
     */
    async delete(key: string): Promise<boolean> {
        if (!this.enabled || !this.kv) {
            return false;
        }

        try {
            const fullKey = this.buildKey(key);
            await this.kv.delete(fullKey);
            console.log(`[Cache] DELETE: ${key}`);
            return true;
        } catch (error) {
            console.error(`[Cache] Error deleting ${key}:`, error);
            return false;
        }
    }

    /**
     * Get value from cache, or fetch and cache if not found
     * 
     * This is the recommended way to use the cache for database queries.
     * 
     * @param key - Cache key
     * @param fetcher - Function to fetch the value if not cached
     * @param ttl - Time-to-live in seconds (default: 300)
     * @returns The cached or freshly fetched value
     * 
     * @example
     * const stats = await cache.getOrFetch(
     *     'dashboard:stats',
     *     () => getDashboardStats(db),
     *     300 // Cache for 5 minutes
     * );
     */
    async getOrFetch<T>(
        key: string,
        fetcher: () => Promise<T>,
        ttl: number = 300
    ): Promise<T> {
        // Try to get from cache first
        const cached = await this.get<T>(key);
        if (cached !== null) {
            return cached;
        }

        // Fetch fresh value
        const fresh = await fetcher();

        // Cache the result (fire and forget - don't await)
        this.set(key, fresh, ttl).catch(() => {
            // Ignore cache set errors
        });

        return fresh;
    }

    /**
     * Invalidate cache entries by pattern
     * 
     * Note: KV doesn't support pattern deletion, so this deletes specific keys.
     * For pattern-based invalidation, you need to track keys separately.
     * 
     * @param keys - Array of keys to invalidate
     */
    async invalidate(keys: string[]): Promise<void> {
        if (!this.enabled || !this.kv) {
            return;
        }

        await Promise.all(keys.map(key => this.delete(key)));
    }

    /**
     * Clear all cache entries with the current prefix
     * 
     * Note: KV doesn't support bulk deletion by prefix.
     * This method lists and deletes up to 1000 keys.
     * Use sparingly - expensive operation.
     */
    async clear(): Promise<number> {
        if (!this.enabled || !this.kv) {
            return 0;
        }

        try {
            const list = await this.kv.list({ prefix: this.prefix + ':' });
            const keys = list.keys.map(k => k.name);

            await Promise.all(keys.map(key => this.kv!.delete(key)));

            console.log(`[Cache] CLEAR: Deleted ${keys.length} keys`);
            return keys.length;
        } catch (error) {
            console.error('[Cache] Error clearing cache:', error);
            return 0;
        }
    }
}

// ============================================
// Cache Key Constants
// ============================================

/**
 * Predefined cache keys for consistent naming
 */
export const CacheKeys = {
    // Dashboard stats (expensive queries)
    DASHBOARD_STATS: 'dashboard:stats',
    DASHBOARD_FCM_STATS: 'dashboard:fcm-stats',
    DASHBOARD_NOTIFICATION_STATS: 'dashboard:notification-stats',
    DATABASE_STATS: 'dashboard:db-stats',
    ADMIN_STATS: 'dashboard:admin-stats',

    // FCM tokens (frequently accessed)
    FCM_TOKEN_COUNT: 'fcm:count',
    FCM_ACTIVE_COUNT: 'fcm:active-count',

    // Notifications
    NOTIFICATION_STATS: 'notifications:stats',

    // Admin users
    ADMIN_LIST: 'admins:list',
    adminUser: (id: string) => `admins:${id}`,
} as const;

/**
 * Recommended TTL values (in seconds)
 */
export const CacheTTL = {
    /** 1 minute - for rapidly changing data */
    VERY_SHORT: 60,
    /** 5 minutes - default for most stats */
    SHORT: 300,
    /** 15 minutes - for semi-static data */
    MEDIUM: 900,
    /** 1 hour - for rarely changing data */
    LONG: 3600,
    /** 24 hours - for static data */
    VERY_LONG: 86400,
} as const;
