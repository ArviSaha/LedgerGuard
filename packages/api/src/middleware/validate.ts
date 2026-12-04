import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ZodType, ZodTypeDef } from 'zod';
import { ValidationError } from '../utils/errors.js';

export interface ValidationSchemas<
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
> {
  body?: ZodType<TBody, ZodTypeDef, unknown>;
  query?: ZodType<TQuery, ZodTypeDef, unknown>;
  params?: ZodType<TParams, ZodTypeDef, unknown>;
}

interface ValidationIssueDetail {
  target: 'body' | 'query' | 'params';
  path: string;
  message: string;
  code: string;
}

export interface ValidatedData<TBody = unknown, TQuery = unknown, TParams = unknown> {
  body: TBody;
  query: TQuery;
  params: TParams;
}

const validatedStore = new WeakMap<Request, ValidatedData<unknown, unknown, unknown>>();

export function getValidated<TBody = unknown, TQuery = unknown, TParams = unknown>(
  req: Request
): ValidatedData<TBody, TQuery, TParams> {
  const stored = validatedStore.get(req);
  if (stored === undefined) {
    throw new ValidationError('Request validation context is unavailable');
  }
  return stored as ValidatedData<TBody, TQuery, TParams>;
}

/**
 * Validates incoming request body, query, and params against Zod schemas.
 * Rejects malformed payloads with a structured 400 VALIDATION_ERROR response.
 */
export function validateRequest<TBody = unknown, TQuery = unknown, TParams = unknown>(
  schemas: ValidationSchemas<TBody, TQuery, TParams>
): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const issues: ValidationIssueDetail[] = [];

    let parsedBody: unknown = undefined;
    let parsedQuery: unknown = undefined;
    let parsedParams: unknown = undefined;

    if (schemas.body !== undefined) {
      const result = schemas.body.safeParse(req.body);
      if (!result.success) {
        for (const issue of result.error.issues) {
          issues.push({
            target: 'body',
            path: issue.path.join('.') || 'body',
            message: issue.message,
            code: issue.code,
          });
        }
      } else {
        parsedBody = result.data;
        req.body = result.data;
      }
    }

    if (schemas.query !== undefined) {
      const result = schemas.query.safeParse(req.query);
      if (!result.success) {
        for (const issue of result.error.issues) {
          issues.push({
            target: 'query',
            path: issue.path.join('.') || 'query',
            message: issue.message,
            code: issue.code,
          });
        }
      } else {
        parsedQuery = result.data;
      }
    }

    if (schemas.params !== undefined) {
      const result = schemas.params.safeParse(req.params);
      if (!result.success) {
        for (const issue of result.error.issues) {
          issues.push({
            target: 'params',
            path: issue.path.join('.') || 'params',
            message: issue.message,
            code: issue.code,
          });
        }
      } else {
        parsedParams = result.data;
      }
    }

    if (issues.length > 0) {
      next(new ValidationError('Request validation failed', issues));
      return;
    }

    validatedStore.set(req, {
      body: parsedBody,
      query: parsedQuery,
      params: parsedParams,
    });
    next();
  };
}
