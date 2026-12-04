/**
 * Base operational error for predictable structured JSON API responses.
 */
export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isOperational: boolean;
  public readonly details?: unknown;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    options?: { isOperational?: boolean; details?: unknown; cause?: unknown }
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = options?.isOperational ?? true;
    this.details = options?.details;
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Request validation failed', details?: unknown) {
    super(400, 'VALIDATION_ERROR', message, { details });
  }
}

export class AuthenticationError extends AppError {
  constructor(message = 'Authentication required', code = 'UNAUTHENTICATED') {
    super(401, code, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Access forbidden', code = 'FORBIDDEN') {
    super(403, code, message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found', code = 'NOT_FOUND') {
    super(404, code, message);
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Resource conflict', code = 'CONFLICT') {
    super(409, code, message);
  }
}

export class LockConflictError extends AppError {
  constructor(
    message = 'Unable to acquire distributed lock for resource',
    code = 'LOCK_CONFLICT'
  ) {
    super(409, code, message);
  }
}

export class IdempotencyConflictError extends AppError {
  constructor(
    message = 'Idempotency conflict',
    code:
      | 'IDEMPOTENCY_PAYLOAD_MISMATCH'
      | 'IDEMPOTENCY_IN_PROGRESS'
      | 'IDEMPOTENCY_OWNERSHIP_LOST' = 'IDEMPOTENCY_PAYLOAD_MISMATCH'
  ) {
    super(409, code, message);
  }
}

export class UnbalancedJournalError extends AppError {
  constructor(message = 'Journal debits and credits do not balance', details?: unknown) {
    super(422, 'UNBALANCED_JOURNAL', message, { details });
  }
}

export class RedisUnavailableError extends AppError {
  constructor(message = 'Redis coordination service is unavailable', cause?: unknown) {
    super(503, 'REDIS_UNAVAILABLE', message, { cause });
  }
}

export class DatabaseUnavailableError extends AppError {
  constructor(message = 'Database connection is unavailable', cause?: unknown) {
    super(503, 'DATABASE_UNAVAILABLE', message, { cause });
  }
}

export class TransactionTimeoutError extends AppError {
  constructor(
    message = 'MongoDB transaction attempt exceeded permitted execution deadline',
    code: 'TRANSACTION_TIMEOUT' | 'TRANSACTION_DEADLINE_EXCEEDED' = 'TRANSACTION_TIMEOUT'
  ) {
    super(504, code, message);
  }
}

export class ConfigurationError extends AppError {
  constructor(message = 'Invalid application configuration', details?: unknown) {
    super(500, 'CONFIGURATION_ERROR', message, { isOperational: false, details });
  }
}
