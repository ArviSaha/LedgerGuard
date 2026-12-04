import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError } from 'zod';
import { AppError, NotFoundError } from '../utils/errors.js';
import type { Logger } from '../utils/logger.js';
import { getRequestId } from './request-id.js';

interface JsonSyntaxError extends SyntaxError {
  status?: number;
  type?: string;
}

function isJsonSyntaxError(err: unknown): err is JsonSyntaxError {
  return (
    err instanceof SyntaxError &&
    'status' in err &&
    (err as JsonSyntaxError).status === 400 &&
    'body' in err
  );
}

/**
 * Converts unmatched Express routes into structured 404 NotFoundError responses.
 */
export const notFoundHandler: RequestHandler = (
  req: Request,
  _res: Response,
  next: NextFunction
): void => {
  next(new NotFoundError(`Route ${req.method} ${req.originalUrl} not found`));
};

/**
 * Centralized structured JSON error handler.
 * Never exposes stack traces or sensitive diagnostics in API responses.
 */
export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const requestId = getRequestId(req);

    if (res.headersSent) {
      logger.error('Error occurred after headers were already sent', {
        requestId,
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    if (err instanceof AppError) {
      if (!err.isOperational || err.statusCode >= 500) {
        logger.error(err.message, {
          requestId,
          code: err.code,
          statusCode: err.statusCode,
        });
      }

      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          requestId,
          ...(err.details !== undefined ? { details: err.details } : {}),
        },
      });
      return;
    }

    if (isJsonSyntaxError(err)) {
      res.status(400).json({
        error: {
          code: 'INVALID_JSON',
          message: 'Malformed JSON request payload',
          requestId,
        },
      });
      return;
    }

    if (err instanceof ZodError) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          requestId,
          details: err.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
            code: issue.code,
          })),
        },
      });
      return;
    }

    const message = err instanceof Error ? err.message : 'Unknown internal error';
    logger.error('Unhandled exception in request pipeline', {
      requestId,
      error: message,
      stack: err instanceof Error ? err.stack : undefined,
    });

    res.status(500).json({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected internal error occurred',
        requestId,
      },
    });
  };
}
