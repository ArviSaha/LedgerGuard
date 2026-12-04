import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Logger } from '../utils/logger.js';

const requestIds = new WeakMap<Request, string>();

const SAFE_REQUEST_ID_PATTERN = /^[a-zA-Z0-9._-]{1,128}$/;

export function getRequestId(req: Request): string {
  return requestIds.get(req) ?? 'unknown';
}

/**
 * Assigns a correlation X-Request-Id header and logs structured request completion metadata.
 */
export function createRequestIdMiddleware(logger: Logger): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const incoming = req.header('x-request-id');
    const requestId =
      incoming !== undefined && SAFE_REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();

    requestIds.set(req, requestId);
    res.setHeader('X-Request-Id', requestId);

    const startedAt = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      logger.info('HTTP request completed', {
        requestId,
        method: req.method,
        path: req.originalUrl,
        statusCode: res.statusCode,
        durationMs: Number(durationMs.toFixed(2)),
      });
    });

    next();
  };
}
