import { Redis } from 'ioredis';

/**
 * System-wide Redis cache with automatic in-memory TTL fallback when REDIS_URL
 * is unset or unreachable in local preview.
 */
interface MemoryEntry {
  value: string;
  expiresAt: number;
}

class SystemCache {
  private redis: Redis | null = null;
  private redisHealthy = false;
  private memory = new Map<string, MemoryEntry>();
  private namespaces = new Map<string, Set<string>>();

  constructor() {
    const redisUrl = process.env.REDIS_URL?.trim();
    if (redisUrl) {
      try {
        const client = new Redis(redisUrl, {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
          connectTimeout: 3000,
        });
        client.on('ready', () => {
          this.redisHealthy = true;
        });
        client.on('error', () => {
          this.redisHealthy = false;
        });
        client.on('end', () => {
          this.redisHealthy = false;
        });
        client.connect().catch(() => {
          this.redisHealthy = false;
        });
        this.redis = client;
      } catch {
        this.redis = null;
        this.redisHealthy = false;
      }
    }
  }

  private pruneExpiredKey(key: string): void {
    const entry = this.memory.get(key);
    if (entry && entry.expiresAt <= Date.now()) {
      this.memory.delete(key);
    }
  }

  private trackNamespaceKey(namespace: string, fullKey: string): void {
    let set = this.namespaces.get(namespace);
    if (!set) {
      set = new Set<string>();
      this.namespaces.set(namespace, set);
    }
    set.add(fullKey);
  }

  async getJson<T>(namespace: string, key: string): Promise<T | null> {
    const fullKey = `dg:${namespace}:${key}`;
    if (this.redis && this.redisHealthy) {
      try {
        const raw = await this.redis.get(fullKey);
        if (raw) return JSON.parse(raw) as T;
      } catch {
        this.redisHealthy = false;
      }
    }
    this.pruneExpiredKey(fullKey);
    const local = this.memory.get(fullKey);
    if (!local) return null;
    try {
      return JSON.parse(local.value) as T;
    } catch {
      return null;
    }
  }

  async setJson<T>(namespace: string, key: string, value: T, ttlSeconds = 30): Promise<void> {
    const fullKey = `dg:${namespace}:${key}`;
    const serialized = JSON.stringify(value);
    const safeTtl = Math.max(1, Math.floor(ttlSeconds));
    this.trackNamespaceKey(namespace, fullKey);

    // Bounded in-memory cache eviction to prevent unbounded growth
    if (this.memory.size > 2000) {
      const oldestKey = this.memory.keys().next().value;
      if (oldestKey) this.memory.delete(oldestKey);
    }
    this.memory.set(fullKey, {
      value: serialized,
      expiresAt: Date.now() + safeTtl * 1000,
    });

    if (this.redis && this.redisHealthy) {
      try {
        await this.redis.set(fullKey, serialized, 'EX', safeTtl);
      } catch {
        this.redisHealthy = false;
      }
    }
  }

  async del(namespace: string, key: string): Promise<void> {
    const fullKey = `dg:${namespace}:${key}`;
    this.memory.delete(fullKey);
    this.namespaces.get(namespace)?.delete(fullKey);
    if (this.redis && this.redisHealthy) {
      try {
        await this.redis.del(fullKey);
      } catch {
        this.redisHealthy = false;
      }
    }
  }

  invalidateNamespaceMemorySync(namespace: string): void {
    const tracked = this.namespaces.get(namespace);
    if (tracked) {
      for (const k of tracked) {
        this.memory.delete(k);
      }
      tracked.clear();
    }
    for (const k of Array.from(this.memory.keys())) {
      if (k.startsWith(`dg:${namespace}:`)) {
        this.memory.delete(k);
      }
    }
  }

  invalidateAllDataCachesSync(): void {
    this.invalidateNamespaceMemorySync('public');
    this.invalidateNamespaceMemorySync('super');
    this.invalidateNamespaceMemorySync('boss');
    this.invalidateNamespaceMemorySync('manager');
    this.invalidateNamespaceMemorySync('auth_meta');
  }

  async invalidateNamespace(namespace: string): Promise<void> {
    this.invalidateNamespaceMemorySync(namespace);
    if (this.redis && this.redisHealthy) {
      try {
        let cursor = '0';
        do {
          const [nextCursor, keys] = await this.redis.scan(
            cursor,
            'MATCH',
            `dg:${namespace}:*`,
            'COUNT',
            100
          );
          cursor = nextCursor;
          if (keys.length > 0) {
            await this.redis.del(...keys);
          }
        } while (cursor !== '0');
      } catch {
        this.redisHealthy = false;
      }
    }
  }

  async invalidateAllDataCaches(): Promise<void> {
    this.invalidateAllDataCachesSync();
    await Promise.all([
      this.invalidateNamespace('public'),
      this.invalidateNamespace('super'),
      this.invalidateNamespace('boss'),
      this.invalidateNamespace('manager'),
      this.invalidateNamespace('auth_meta'),
    ]);
  }

  // Session & JWT revocation tracking
  async registerSession(jti: string, userId: string, tokenVersion: number, ttlSeconds: number): Promise<void> {
    await this.setJson(
      'session',
      jti,
      { userId, tokenVersion, active: true, issuedAt: Date.now() },
      ttlSeconds
    );
  }

  async revokeSession(jti: string, ttlSeconds = 43200): Promise<void> {
    await this.setJson('revoked_jti', jti, { revokedAt: Date.now() }, ttlSeconds);
    await this.del('session', jti);
  }

  async isSessionRevoked(jti?: string): Promise<boolean> {
    if (!jti) return false;
    const hit = await this.getJson<{ revokedAt: number }>('revoked_jti', jti);
    return Boolean(hit);
  }

  isSessionRevokedSync(jti?: string): boolean {
    if (!jti) return false;
    const fullKey = `dg:revoked_jti:${jti}`;
    this.pruneExpiredKey(fullKey);
    return this.memory.has(fullKey);
  }

  registerSessionSync(jti: string, userId: string, tokenVersion: number, ttlSeconds: number): void {
    void this.registerSession(jti, userId, tokenVersion, ttlSeconds);
  }

  revokeSessionSync(jti: string, ttlSeconds = 43200): void {
    const fullKey = `dg:revoked_jti:${jti}`;
    this.memory.set(fullKey, {
      value: JSON.stringify({ revokedAt: Date.now() }),
      expiresAt: Date.now() + Math.max(60, ttlSeconds) * 1000,
    });
    void this.revokeSession(jti, ttlSeconds);
  }
}

export const cacheStore = new SystemCache();
