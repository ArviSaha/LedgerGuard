import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createErrorHandler } from '../middleware/error-handler.js';
import { createRequestIdMiddleware } from '../middleware/request-id.js';
import { getValidated, validateRequest } from '../middleware/validate.js';
import { createLogger } from '../utils/logger.js';

function createValidationTestApp() {
  const logger = createLogger('error', true);
  const app = express();
  app.use(express.json());
  app.use(createRequestIdMiddleware(logger));

  const bodySchema = z.object({
    amountMinor: z.number().int().positive(),
    currency: z.enum(['USD', 'EUR']),
  });

  const querySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
  });

  const paramsSchema = z.object({
    tenantSlug: z.string().regex(/^[a-z0-9-]+$/),
  });

  app.post(
    '/test/:tenantSlug',
    validateRequest({ body: bodySchema, query: querySchema, params: paramsSchema }),
    (req, res) => {
      const validated = getValidated<
        z.infer<typeof bodySchema>,
        z.infer<typeof querySchema>,
        z.infer<typeof paramsSchema>
      >(req);

      res.status(200).json({
        body: validated.body,
        query: validated.query,
        params: validated.params,
      });
    }
  );

  app.get('/test-unhandled-crash', () => {
    throw new Error('Simulated internal database driver panic');
  });

  app.use(createErrorHandler(logger));
  return app;
}

describe('Zod validation and centralized error handling middleware', () => {
  it('accepts valid body, query, and params and passes typed output', async () => {
    const app = createValidationTestApp();

    const response = await request(app)
      .post('/test/acme-corp?limit=50')
      .send({ amountMinor: 12500, currency: 'USD' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      body: { amountMinor: 12500, currency: 'USD' },
      query: { limit: 50 },
      params: { tenantSlug: 'acme-corp' },
    });
  });

  it('rejects invalid body, query, and params with structured 400 VALIDATION_ERROR details', async () => {
    const app = createValidationTestApp();

    const response = await request(app)
      .post('/test/INVALID_SLUG?limit=500')
      .send({ amountMinor: 12.5, currency: 'XYZ' });

    expect(response.status).toBe(400);
    const body = response.body as {
      error: {
        code: string;
        details: Array<{ target: string; path: string }>;
      };
    };

    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details.some((d) => d.target === 'body' && d.path === 'amountMinor')).toBe(true);
    expect(body.error.details.some((d) => d.target === 'body' && d.path === 'currency')).toBe(true);
    expect(body.error.details.some((d) => d.target === 'query' && d.path === 'limit')).toBe(true);
    expect(body.error.details.some((d) => d.target === 'params' && d.path === 'tenantSlug')).toBe(true);
  });

  it('sanitizes unexpected errors to generic 500 JSON without leaking internals or stack traces', async () => {
    const app = createValidationTestApp();

    const response = await request(app).get('/test-unhandled-crash');

    expect(response.status).toBe(500);
    const body = response.body as {
      error: { code: string; message: string; stack?: string };
    };
    expect(body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(body.error.message).toBe('An unexpected internal error occurred');
    expect(body.error.message).not.toContain('panic');
    expect(body.error.stack).toBeUndefined();
  });
});
