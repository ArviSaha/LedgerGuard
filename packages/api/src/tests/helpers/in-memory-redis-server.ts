import net, { type AddressInfo, type Socket } from 'node:net';

interface StoredEntry {
  value: string;
  expiresAtMs: number | null;
}

function encodeSimpleString(value: string): string {
  return `+${value}\r\n`;
}

function encodeError(message: string): string {
  return `-${message}\r\n`;
}

function encodeInteger(value: number): string {
  return `:${value}\r\n`;
}

function encodeBulkString(value: string | null): string {
  if (value === null) {
    return '$-1\r\n';
  }
  const byteLength = Buffer.byteLength(value, 'utf8');
  return `$${byteLength}\r\n${value}\r\n`;
}

function encodeRespArray(encodedItems: string[]): string {
  return `*${encodedItems.length}\r\n${encodedItems.join('')}`;
}

interface ParsedCommandResult {
  args: string[];
  bytesConsumed: number;
}

function tryParseRespCommand(buffer: Buffer): ParsedCommandResult | null {
  const str = buffer.toString('utf8');
  if (str.length === 0) {
    return null;
  }

  if (str[0] === '*') {
    const firstCrlf = str.indexOf('\r\n');
    if (firstCrlf === -1) {
      return null;
    }
    const argCount = Number.parseInt(str.slice(1, firstCrlf), 10);
    if (!Number.isFinite(argCount) || argCount < 0) {
      return null;
    }

    let offset = firstCrlf + 2;
    const args: string[] = [];

    for (let i = 0; i < argCount; i += 1) {
      if (offset >= buffer.length) {
        return null;
      }
      const prefix = buffer.subarray(offset, offset + 1).toString('utf8');
      if (prefix !== '$') {
        return null;
      }
      const lenEnd = buffer.indexOf('\r\n', offset);
      if (lenEnd === -1) {
        return null;
      }
      const bulkLen = Number.parseInt(buffer.subarray(offset + 1, lenEnd).toString('utf8'), 10);
      const dataStart = lenEnd + 2;
      const dataEnd = dataStart + bulkLen;
      if (buffer.length < dataEnd + 2) {
        return null;
      }
      args.push(buffer.subarray(dataStart, dataEnd).toString('utf8'));
      offset = dataEnd + 2;
    }

    return { args, bytesConsumed: offset };
  }

  // Inline command fallback
  const lineEnd = buffer.indexOf('\r\n');
  if (lineEnd === -1) {
    return null;
  }
  const line = buffer.subarray(0, lineEnd).toString('utf8').trim();
  return {
    args: line.length > 0 ? line.split(/\s+/) : [],
    bytesConsumed: lineEnd + 2,
  };
}

/**
 * In-process RESP2 TCP server test double enabling real `ioredis` TCP connections, timeouts,
 * socket drops, TTL expirations, and atomic Lua compare-and-del / compare-and-expire tests on Windows
 * when an external Redis daemon is unavailable.
 */
export class InMemoryRedisServer {
  private readonly store = new Map<string, StoredEntry>();
  private readonly sockets = new Set<Socket>();
  private readonly server: net.Server;
  private port = 0;

  constructor() {
    this.server = net.createServer((socket) => {
      this.handleSocket(socket);
    });
  }

  public get url(): string {
    if (this.port === 0) {
      throw new Error('InMemoryRedisServer has not been started');
    }
    return `redis://127.0.0.1:${this.port}`;
  }

  public async start(listenPort = this.port): Promise<string> {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(listenPort, '127.0.0.1', () => {
        const address = this.server.address() as AddressInfo | null;
        this.port = address?.port ?? 0;
        resolve();
      });
    });
    return this.url;
  }

  public async stop(): Promise<void> {
    for (const sock of this.sockets) {
      sock.destroy();
    }
    this.sockets.clear();

    await new Promise<void>((resolve) => {
      if (!this.server.listening) {
        resolve();
        return;
      }
      this.server.close(() => resolve());
    });
  }

  public inspectRaw(key: string): string | null {
    return this.getLiveEntry(key)?.value ?? null;
  }

  public clear(): void {
    this.store.clear();
  }

  private getLiveEntry(key: string): StoredEntry | null {
    const entry = this.store.get(key);
    if (entry === undefined) {
      return null;
    }
    if (entry.expiresAtMs !== null && Date.now() >= entry.expiresAtMs) {
      this.store.delete(key);
      return null;
    }
    return entry;
  }

  private handleSocket(socket: Socket): void {
    this.sockets.add(socket);
    let buffer = Buffer.alloc(0);

    socket.on('close', () => {
      this.sockets.delete(socket);
    });

    socket.on('error', () => {
      this.sockets.delete(socket);
    });

    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);

      while (buffer.length > 0) {
        const parsed = tryParseRespCommand(buffer);
        if (parsed === null) {
          break;
        }
        buffer = buffer.subarray(parsed.bytesConsumed);
        if (parsed.args.length === 0) {
          continue;
        }
        const reply = this.executeCommand(parsed.args, socket);
        if (reply !== null && !socket.destroyed) {
          socket.write(reply);
        }
      }
    });
  }

  private executeCommand(args: string[], socket: Socket): string | null {
    const cmd = (args[0] ?? '').toUpperCase();

    switch (cmd) {
      case 'PING':
        return args[1] !== undefined ? encodeBulkString(args[1]) : encodeSimpleString('PONG');
      case 'INFO':
        return encodeBulkString('# Server\r\nredis_version:7.2.0\r\nloading:0\r\n');
      case 'SELECT':
      case 'CLIENT':
        return encodeSimpleString('OK');
      case 'COMMAND':
        return '*0\r\n';
      case 'QUIT':
        socket.end(encodeSimpleString('OK'));
        return null;
      case 'GET': {
        const key = args[1] ?? '';
        const live = this.getLiveEntry(key);
        return encodeBulkString(live?.value ?? null);
      }
      case 'PTTL': {
        const key = args[1] ?? '';
        const live = this.getLiveEntry(key);
        if (live === null) {
          return encodeInteger(-2);
        }
        if (live.expiresAtMs === null) {
          return encodeInteger(-1);
        }
        return encodeInteger(Math.max(1, live.expiresAtMs - Date.now()));
      }
      case 'DEL': {
        let count = 0;
        for (let i = 1; i < args.length; i += 1) {
          const key = args[i];
          if (key !== undefined && this.getLiveEntry(key) !== null) {
            this.store.delete(key);
            count += 1;
          }
        }
        return encodeInteger(count);
      }
      case 'SET':
        return this.executeSet(args.slice(1));
      case 'INCR':
        return this.executeCounterDelta(args[1] ?? '', 1).reply;
      case 'DECR':
        return this.executeCounterDelta(args[1] ?? '', -1).reply;
      case 'PEXPIRE': {
        const key = args[1] ?? '';
        const ms = Number.parseInt(args[2] ?? '0', 10);
        const live = this.getLiveEntry(key);
        if (live === null) {
          return encodeInteger(0);
        }
        live.expiresAtMs = Date.now() + ms;
        return encodeInteger(1);
      }
      case 'EVAL':
        return this.executeEval(args.slice(1));
      default:
        return encodeError(`ERR unknown command '${cmd}'`);
    }
  }

  private executeCounterDelta(key: string, delta: number, defaultWindowMs?: number): {
    reply: string;
    value?: number;
    remainingTtlMs?: number;
  } {
    const live = this.getLiveEntry(key);
    let current = 0;
    let expiresAtMs: number | null = live?.expiresAtMs ?? null;

    if (live !== null) {
      if (!/^-?\d+$/.test(live.value)) {
        return { reply: encodeError('ERR value is not an integer or out of range') };
      }
      current = Number.parseInt(live.value, 10);
    }

    const nextValue = current + delta;
    const now = Date.now();
    if (defaultWindowMs !== undefined && (live === null || expiresAtMs === null || nextValue === 1)) {
      expiresAtMs = now + defaultWindowMs;
    }

    this.store.set(key, {
      value: String(nextValue),
      expiresAtMs,
    });

    const remainingTtlMs =
      expiresAtMs !== null ? Math.max(1, expiresAtMs - now) : -1;

    return {
      reply: encodeInteger(nextValue),
      value: nextValue,
      remainingTtlMs,
    };
  }

  private executeSet(params: string[]): string {
    const key = params[0];
    const value = params[1];
    if (key === undefined || value === undefined) {
      return encodeError("ERR wrong number of arguments for 'set' command");
    }

    let onlyIfAbsent = false;
    let onlyIfPresent = false;
    let expiresAtMs: number | null = null;

    for (let i = 2; i < params.length; i += 1) {
      const opt = (params[i] ?? '').toUpperCase();
      if (opt === 'NX') {
        onlyIfAbsent = true;
      } else if (opt === 'XX') {
        onlyIfPresent = true;
      } else if (opt === 'PX') {
        const ms = Number.parseInt(params[i + 1] ?? '', 10);
        i += 1;
        expiresAtMs = Date.now() + ms;
      } else if (opt === 'EX') {
        const sec = Number.parseInt(params[i + 1] ?? '', 10);
        i += 1;
        expiresAtMs = Date.now() + sec * 1000;
      }
    }

    const existing = this.getLiveEntry(key);
    if (onlyIfAbsent && existing !== null) {
      return encodeBulkString(null);
    }
    if (onlyIfPresent && existing === null) {
      return encodeBulkString(null);
    }

    this.store.set(key, { value, expiresAtMs });
    return encodeSimpleString('OK');
  }

  private executeEval(params: string[]): string {
    const script = (params[0] ?? '').replace(/\s+/g, ' ').trim();
    const numKeys = Number.parseInt(params[1] ?? '0', 10);
    if (numKeys !== 1) {
      return encodeError('ERR test server EVAL expects NUMKEYS=1');
    }

    const key = params[2] ?? '';
    const token = params[3] ?? '';
    const ttlArg = params[4];

    const live = this.getLiveEntry(key);

    if (script.includes('redis.call("DEL", KEYS[1])')) {
      if (live !== null && live.value === token) {
        this.store.delete(key);
        return encodeInteger(1);
      }
      return encodeInteger(0);
    }

    if (script.includes('redis.call("INCR", KEYS[1])')) {
      const windowMs = Number.parseInt(token, 10);
      if (!Number.isSafeInteger(windowMs) || windowMs <= 0) {
        return encodeError('ERR invalid rate limit window');
      }
      const outcome = this.executeCounterDelta(key, 1, windowMs);
      if (outcome.value === undefined || outcome.remainingTtlMs === undefined) {
        return outcome.reply;
      }
      return encodeRespArray([
        encodeInteger(outcome.value),
        encodeInteger(outcome.remainingTtlMs),
      ]);
    }

    if (script.includes('redis.call("PEXPIRE", KEYS[1], ARGV[2])')) {
      if (live !== null && live.value === token && ttlArg !== undefined) {
        live.expiresAtMs = Date.now() + Number.parseInt(ttlArg, 10);
        return encodeInteger(1);
      }
      return encodeInteger(0);
    }

    return encodeError('ERR unsupported Lua script in test Redis server');
  }
}
