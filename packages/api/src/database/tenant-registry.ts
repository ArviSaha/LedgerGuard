import mongoose, { type Connection, type ConnectionStates } from 'mongoose';
import { ConfigurationError, DatabaseUnavailableError } from '../utils/errors.js';
import type { Logger } from '../utils/logger.js';

export type DatabaseConnectionStatus =
  | 'disconnected'
  | 'connected'
  | 'connecting'
  | 'disconnecting';

export type MongoTopologyType = 'replica_set' | 'mongos' | 'standalone' | 'unknown';

export interface DatabaseHealth {
  status: DatabaseConnectionStatus;
  readyState: number;
  databaseName: string | null;
  error: string | null;
}

export interface ReplicaSetVerification {
  topology: MongoTopologyType;
  replicaSetName: string | null;
  supportsTransactions: boolean;
}

interface CachedTenantConnection {
  tenantId: string;
  databaseName: string;
  connection: Connection;
  lastUsedAt: number;
}

const TENANT_DB_NAME_PATTERN = /^lg_tenant_[a-z0-9_]{2,48}$/;
const MAX_CACHED_TENANT_CONNECTIONS = 100;

const READY_STATE_LABELS: Record<number, DatabaseConnectionStatus> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
  99: 'disconnected',
};

function sanitizeMongoErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/(mongodb(?:\+srv)?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, '$1***:***@');
}

/**
 * Builds an isolated per-tenant MongoDB connection URI by replacing only the target database
 * path while preserving credentials, single/seedlist hosts, and query parameters.
 */
export function buildTenantDatabaseUri(controlUri: string, databaseName: string): string {
  if (!TENANT_DB_NAME_PATTERN.test(databaseName)) {
    throw new ConfigurationError(
      `Invalid tenant database name "${databaseName}"; must match ${TENANT_DB_NAME_PATTERN.source}`
    );
  }

  const uriMatch = /^((?:mongodb(?:\+srv)?):\/\/[^/?#]+)(?:\/[^?#]*)?(\?[^#]*)?$/i.exec(
    controlUri.trim()
  );
  if (uriMatch === null) {
    throw new ConfigurationError('Control MongoDB URI format is invalid for tenant routing');
  }

  const authority = uriMatch[1];
  const query = uriMatch[2] ?? '';
  return `${authority}/${databaseName}${query}`;
}

/**
 * Central database connection manager (sole module permitted to open or close Mongoose connections).
 * Manages both the control-plane connection and isolated per-tenant database connection pools.
 */
class TenantConnectionRegistry {
  private controlConnection: Connection | null = null;
  private controlUri: string | null = null;
  private connectTimeoutMs = 3000;
  private lastError: string | null = null;

  private readonly tenantConnections = new Map<string, CachedTenantConnection>();
  private readonly inFlightTenantConnects = new Map<string, Promise<Connection>>();

  public async connectControlDatabase(
    uri: string,
    serverSelectionTimeoutMS: number,
    logger: Logger
  ): Promise<DatabaseHealth> {
    if (
      this.controlConnection !== null &&
      this.controlConnection.readyState === mongoose.ConnectionStates.connected &&
      this.controlUri === uri
    ) {
      return this.getControlDatabaseHealth();
    }

    if (this.controlConnection !== null) {
      await this.disconnectAll(logger);
    }

    this.controlUri = uri;
    this.connectTimeoutMs = serverSelectionTimeoutMS;
    this.lastError = null;

    const connection = mongoose.createConnection(uri, {
      serverSelectionTimeoutMS,
      maxPoolSize: 10,
    });

    connection.on('error', (err: unknown) => {
      const sanitized = sanitizeMongoErrorMessage(err);
      this.lastError = sanitized;
      logger.error('Control database connection error', { error: sanitized });
    });

    connection.on('disconnected', () => {
      logger.warn('Control database disconnected');
    });

    try {
      await connection.asPromise();
      this.controlConnection = connection;
      this.lastError = null;

      const health = this.getControlDatabaseHealth();
      logger.info('Control database connected', {
        databaseName: health.databaseName,
      });
      return health;
    } catch (err: unknown) {
      const sanitized = sanitizeMongoErrorMessage(err);
      this.lastError = sanitized;
      await this.closeConnectionSafe(connection);
      this.controlConnection = null;
      logger.warn('Control database unavailable at startup', { error: sanitized });
      return this.getControlDatabaseHealth();
    }
  }

  public getControlDatabaseHealth(): DatabaseHealth {
    const state: ConnectionStates =
      this.controlConnection?.readyState ?? mongoose.ConnectionStates.disconnected;
    const readyState = Number(state);
    const status = READY_STATE_LABELS[readyState] ?? 'disconnected';
    const databaseName =
      state === mongoose.ConnectionStates.connected && this.controlConnection?.name
        ? this.controlConnection.name
        : null;

    return {
      status,
      readyState,
      databaseName,
      error: status === 'connected' ? null : this.lastError,
    };
  }

  public getControlConnection(): Connection {
    if (
      this.controlConnection === null ||
      this.controlConnection.readyState !== mongoose.ConnectionStates.connected
    ) {
      throw new DatabaseUnavailableError(
        'Control database connection is not established',
        this.lastError ?? undefined
      );
    }
    return this.controlConnection;
  }

  /**
   * Probes actual MongoDB deployment topology to determine whether multi-document ACID
   * transactions are supported (replica set or mongos sharded cluster).
   */
  public async verifyReplicaSetSupport(): Promise<ReplicaSetVerification> {
    if (
      this.controlConnection === null ||
      this.controlConnection.readyState !== mongoose.ConnectionStates.connected ||
      this.controlConnection.db === undefined
    ) {
      return {
        topology: 'unknown',
        replicaSetName: null,
        supportsTransactions: false,
      };
    }

    try {
      const helloResult = await this.controlConnection.db.admin().command({ hello: 1 });
      const setName =
        typeof helloResult['setName'] === 'string' ? helloResult['setName'] : null;
      const isMongos = helloResult['msg'] === 'isdbgrid';

      if (setName !== null) {
        return {
          topology: 'replica_set',
          replicaSetName: setName,
          supportsTransactions: true,
        };
      }

      if (isMongos) {
        return {
          topology: 'mongos',
          replicaSetName: null,
          supportsTransactions: true,
        };
      }

      return {
        topology: 'standalone',
        replicaSetName: null,
        supportsTransactions: false,
      };
    } catch {
      return {
        topology: 'unknown',
        replicaSetName: null,
        supportsTransactions: false,
      };
    }
  }

  /**
   * Lazily retrieves or creates an isolated Mongoose connection to the tenant's dedicated DB.
   * Server-side callers must only pass validated registry metadata, never client strings.
   */
  public async getTenantConnection(
    tenantId: string,
    databaseName: string,
    logger?: Logger
  ): Promise<Connection> {
    if (
      this.controlConnection === null ||
      this.controlConnection.readyState !== mongoose.ConnectionStates.connected ||
      this.controlUri === null
    ) {
      throw new DatabaseUnavailableError('Control database must be connected before opening tenant DBs');
    }

    if (!TENANT_DB_NAME_PATTERN.test(databaseName)) {
      throw new ConfigurationError(`Refusing connection to invalid tenant database "${databaseName}"`);
    }

    const existing = this.tenantConnections.get(databaseName);
    if (existing !== undefined) {
      if (existing.connection.readyState === mongoose.ConnectionStates.connected) {
        existing.lastUsedAt = Date.now();
        return existing.connection;
      }
      await this.closeConnectionSafe(existing.connection);
      this.tenantConnections.delete(databaseName);
    }

    const pending = this.inFlightTenantConnects.get(databaseName);
    if (pending !== undefined) {
      return pending;
    }

    const connectPromise = this.openAndCacheTenantConnection(tenantId, databaseName, logger);
    this.inFlightTenantConnects.set(databaseName, connectPromise);

    try {
      return await connectPromise;
    } finally {
      this.inFlightTenantConnects.delete(databaseName);
    }
  }

  public async disconnectTenant(databaseName: string, logger?: Logger): Promise<boolean> {
    const cached = this.tenantConnections.get(databaseName);
    if (cached === undefined) {
      return false;
    }

    this.tenantConnections.delete(databaseName);
    await this.closeConnectionSafe(cached.connection);
    logger?.info('Tenant database connection closed', {
      tenantId: cached.tenantId,
      databaseName,
    });
    return true;
  }

  public getTenantPoolStats(): { cachedCount: number; databases: string[] } {
    return {
      cachedCount: this.tenantConnections.size,
      databases: Array.from(this.tenantConnections.keys()),
    };
  }

  public async disconnectAll(logger?: Logger): Promise<void> {
    const tenantEntries = Array.from(this.tenantConnections.entries());
    this.tenantConnections.clear();
    this.inFlightTenantConnects.clear();

    await Promise.all(
      tenantEntries.map(async ([databaseName, entry]) => {
        await this.closeConnectionSafe(entry.connection);
        logger?.info('Tenant database connection closed', {
          tenantId: entry.tenantId,
          databaseName,
        });
      })
    );

    if (this.controlConnection !== null) {
      await this.closeConnectionSafe(this.controlConnection);
      this.controlConnection = null;
      this.controlUri = null;
      logger?.info('Control database connection closed');
    }
  }

  private async openAndCacheTenantConnection(
    tenantId: string,
    databaseName: string,
    logger?: Logger
  ): Promise<Connection> {
    if (this.controlUri === null) {
      throw new DatabaseUnavailableError('Control URI is missing');
    }

    if (this.tenantConnections.size >= MAX_CACHED_TENANT_CONNECTIONS) {
      await this.evictLeastRecentlyUsedTenant(logger);
    }

    const tenantUri = buildTenantDatabaseUri(this.controlUri, databaseName);
    const tenantConn = mongoose.createConnection(tenantUri, {
      serverSelectionTimeoutMS: this.connectTimeoutMs,
      maxPoolSize: 10,
    });

    tenantConn.on('error', (err: unknown) => {
      logger?.error('Tenant database connection error', {
        tenantId,
        databaseName,
        error: sanitizeMongoErrorMessage(err),
      });
    });

    try {
      await tenantConn.asPromise();
      const actualDb = tenantConn.db?.databaseName ?? tenantConn.name;
      if (actualDb !== databaseName) {
        await this.closeConnectionSafe(tenantConn);
        throw new ConfigurationError(
          `Database isolation mismatch: expected ${databaseName}, connected to ${actualDb}`
        );
      }

      this.tenantConnections.set(databaseName, {
        tenantId,
        databaseName,
        connection: tenantConn,
        lastUsedAt: Date.now(),
      });

      logger?.info('Tenant database connection established', { tenantId, databaseName });
      return tenantConn;
    } catch (err: unknown) {
      await this.closeConnectionSafe(tenantConn);
      if (err instanceof ConfigurationError) {
        throw err;
      }
      throw new DatabaseUnavailableError(
        `Failed to connect to isolated tenant database ${databaseName}`,
        sanitizeMongoErrorMessage(err)
      );
    }
  }

  private async evictLeastRecentlyUsedTenant(logger?: Logger): Promise<void> {
    let oldestKey: string | null = null;
    let oldestTime = Number.POSITIVE_INFINITY;

    for (const [key, entry] of this.tenantConnections.entries()) {
      if (entry.lastUsedAt < oldestTime) {
        oldestTime = entry.lastUsedAt;
        oldestKey = key;
      }
    }

    if (oldestKey !== null) {
      await this.disconnectTenant(oldestKey, logger);
    }
  }

  private async closeConnectionSafe(connection: Connection): Promise<void> {
    try {
      await connection.close();
    } catch {
      // Closing an already-faulted connection may emit secondary errors; ignore safely during cleanup.
    }
  }
}

export const tenantRegistry = new TenantConnectionRegistry();
