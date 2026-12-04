import { Redis } from 'ioredis';
import { RedisUnavailableError } from '../utils/errors.js';
import type { Logger } from '../utils/logger.js';

export type RedisConnectionStatus =
  | 'connected'
  | 'disconnected'
  | 'not_configured'
  | 'error';

export interface RedisHealth {
  status: RedisConnectionStatus;
  configured: boolean;
  ready: boolean;
  error: string | null;
  message: string;
}

export function sanitizeRedisError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/(rediss?:\/\/)([^:@/\s]*):([^@/\s]*)@/gi, '$1***:***@');
}

/**
 * Manages the application's Redis TCP connection, health reporting, and reconnection lifecycle
 * without ever silently masking outages or leaking credentials.
 */
export class RedisClientManager {
  private client: Redis | null = null;
  private configured = false;
  private lastUrl: string | undefined = undefined;
  private lastConnectTimeoutMs = 3000;
  private lastError: string | null = null;
  private manualDisconnect = false;
  private hasConnectedOnce = false;

  public async connect(
    redisUrl: string | undefined,
    connectTimeoutMs: number,
    logger: Logger
  ): Promise<RedisHealth> {
    if (redisUrl === undefined) {
      await this.disconnect(logger);
      this.configured = false;
      this.lastUrl = undefined;
      this.lastError = null;
      return this.getHealth();
    }

    if (this.client !== null) {
      await this.disconnect(logger);
    }

    this.configured = true;
    this.lastUrl = redisUrl;
    this.lastConnectTimeoutMs = connectTimeoutMs;
    this.lastError = null;
    this.manualDisconnect = false;
    this.hasConnectedOnce = false;

    const client = new Redis(redisUrl, {
      lazyConnect: true,
      connectTimeout: connectTimeoutMs,
      commandTimeout: connectTimeoutMs,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: (times: number): number | null => {
        // After an established session drops, retry with bounded backoff until explicit disconnect().
        if (this.manualDisconnect || !this.hasConnectedOnce) {
          return null;
        }
        return Math.min(times * 100, 2000);
      },
    });

    client.on('error', (err: unknown) => {
      const sanitized = sanitizeRedisError(err);
      this.lastError = sanitized;
      logger.error('Redis client error', { error: sanitized });
    });

    client.on('close', () => {
      if (!this.manualDisconnect) {
        logger.warn('Redis TCP connection closed');
      }
    });

    client.on('ready', () => {
      this.hasConnectedOnce = true;
      this.lastError = null;
      logger.info('Redis connection ready');
    });

    this.client = client;

    try {
      await client.connect();
      const pong: string = await client.ping();
      if (pong !== 'PONG') {
        throw new Error(`Unexpected Redis PING response: ${pong}`);
      }
      this.hasConnectedOnce = true;
      this.lastError = null;
      logger.info('Redis connected and verified via PING');
    } catch (err: unknown) {
      const sanitized = sanitizeRedisError(err);
      this.lastError = sanitized;
      logger.error('Redis initial connection failed', { error: sanitized });
      this.manualDisconnect = true;
      await this.safeCloseClient(client);
      if (this.client === client) {
        this.client = null;
      }
    }

    return this.getHealth();
  }

  /**
   * Re-establishes a connection using the previously supplied URL and timeout.
   */
  public async reconnect(logger: Logger): Promise<RedisHealth> {
    return this.connect(this.lastUrl, this.lastConnectTimeoutMs, logger);
  }

  public getClient(): Redis {
    if (!this.configured) {
      throw new RedisUnavailableError('REDIS_URL is not configured');
    }
    if (this.client === null || this.client.status !== 'ready') {
      throw new RedisUnavailableError(
        this.lastError ?? `Redis connection is not ready (status=${this.client?.status ?? 'none'})`
      );
    }
    return this.client;
  }

  public async ping(): Promise<boolean> {
    if (!this.configured || this.client === null || this.client.status !== 'ready') {
      return false;
    }
    try {
      const reply: string = await this.client.ping();
      const ok = reply === 'PONG';
      if (ok) {
        this.lastError = null;
      } else {
        this.lastError = `Unexpected Redis PING response: ${reply}`;
      }
      return ok;
    } catch (err: unknown) {
      this.lastError = sanitizeRedisError(err);
      return false;
    }
  }

  public getHealth(): RedisHealth {
    if (!this.configured) {
      return {
        status: 'not_configured',
        configured: false,
        ready: false,
        error: null,
        message: 'REDIS_URL is not configured',
      };
    }

    if (this.client?.status === 'ready' && this.lastError === null) {
      return {
        status: 'connected',
        configured: true,
        ready: true,
        error: null,
        message: 'Redis connection ready',
      };
    }

    if (this.lastError !== null) {
      return {
        status: 'error',
        configured: true,
        ready: false,
        error: this.lastError,
        message: this.lastError,
      };
    }

    return {
      status: 'disconnected',
      configured: true,
      ready: false,
      error: null,
      message: `Redis client is disconnected (state=${this.client?.status ?? 'closed'})`,
    };
  }

  public async disconnect(logger?: Logger): Promise<void> {
    this.manualDisconnect = true;
    const existing = this.client;
    this.client = null;
    if (existing !== null) {
      await this.safeCloseClient(existing);
      logger?.info('Redis client disconnected');
    }
  }

  private async safeCloseClient(client: Redis): Promise<void> {
    try {
      if (client.status === 'ready' || client.status === 'connect') {
        await Promise.race([
          client.quit(),
          new Promise<void>((resolve) => {
            setTimeout(() => resolve(), 1500).unref();
          }),
        ]);
      }
    } catch {
      // Force disconnect below
    } finally {
      try {
        client.disconnect(false);
      } catch {
        // Ignore already-closed client errors
      }
    }
  }
}

export const redisManager = new RedisClientManager();
