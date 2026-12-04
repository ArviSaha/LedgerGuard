export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LOG_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_PATTERN =
  /^(password|pass|token|secret|authorization|cookie|uri|connectionstring|privatekey)$/i;

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) {
    return '[Truncated]';
  }
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return value.replace(/(mongodb(?:\+srv)?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, '$1***:***@');
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        output[key] = '[REDACTED]';
      } else {
        output[key] = sanitizeValue(val, depth + 1);
      }
    }
    return output;
  }
  return value;
}

export interface Logger {
  debug(message: string, context?: Record<string, unknown>): void;
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
}

/**
 * Creates a structured single-line JSON logger with automatic secret redaction.
 */
export function createLogger(minLevel: LogLevel = 'info', silent = false): Logger {
  function emit(level: LogLevel, message: string, context?: Record<string, unknown>): void {
    if (silent || LOG_WEIGHT[level] < LOG_WEIGHT[minLevel]) {
      return;
    }

    const sanitizedContext =
      context !== undefined ? (sanitizeValue(context) as Record<string, unknown>) : undefined;

    const entry: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      level,
      service: '@ledgerguard/api',
      message,
      ...(sanitizedContext ?? {}),
    };

    const line = `${JSON.stringify(entry)}\n`;
    if (level === 'error' || level === 'warn') {
      process.stderr.write(line);
    } else {
      process.stdout.write(line);
    }
  }

  return {
    debug: (message, context) => emit('debug', message, context),
    info: (message, context) => emit('info', message, context),
    warn: (message, context) => emit('warn', message, context),
    error: (message, context) => emit('error', message, context),
  };
}
