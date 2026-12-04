import express, { type Router } from 'express';
import { z } from 'zod';
import type { AppEnv } from '../config/env.js';
import { tenantRegistry } from '../database/tenant-registry.js';
import { createAuthRateLimiter } from '../middleware/rate-limit.js';
import { getValidated, validateRequest } from '../middleware/validate.js';
import type { RedisProvider } from '../redis/distributed-lock.js';
import { asyncHandler } from '../utils/async-handler.js';
import { getAuthContext, createRequireAuth, requireRoles } from './auth.middleware.js';
import {
  createUser,
  getUserProfile,
  loginUser,
  refreshAccessToken,
} from './auth.service.js';
import type { JwtService } from './jwt.service.js';

const loginBodySchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(256),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/)
    .optional(),
});

const refreshBodySchema = z.object({
  refreshToken: z.string().min(1),
});

const createUserBodySchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(12, 'Password must be at least 12 characters').max(256),
  name: z.string().trim().min(2).max(120),
  role: z.enum(['super_admin', 'tenant_admin', 'operator', 'viewer']),
  tenantMemberships: z
    .array(
      z.object({
        tenantId: z.string().trim().min(1),
        role: z.enum(['tenant_admin', 'operator', 'viewer']),
      })
    )
    .optional(),
});

type LoginBody = z.infer<typeof loginBodySchema>;
type RefreshBody = z.infer<typeof refreshBodySchema>;
type CreateUserBody = z.infer<typeof createUserBodySchema>;

export interface CreateAuthRouterOptions {
  env: AppEnv;
  jwtService: JwtService;
  redisProvider?: RedisProvider;
  authRateLimitMax?: number;
  authRateLimitWindowMs?: number;
}

/**
 * Exposes RS256 authentication, token refresh, profile inspection, and admin user creation routes.
 */
export function createAuthRouter({
  env,
  jwtService,
  redisProvider,
  authRateLimitMax,
  authRateLimitWindowMs,
}: CreateAuthRouterOptions): Router {
  const router = express.Router();
  const requireAuth = createRequireAuth(jwtService);

  const authRateLimiter = createAuthRateLimiter({
    env,
    redisProvider,
    maxRequests: authRateLimitMax,
    windowMs: authRateLimitWindowMs,
  });

  router.use(authRateLimiter);

  router.post(
    '/login',
    validateRequest({ body: loginBodySchema }),
    asyncHandler(async (req, res): Promise<void> => {
      const { body } = getValidated<LoginBody>(req);
      const controlConn = tenantRegistry.getControlConnection();
      const result = await loginUser(controlConn, jwtService, body);
      res.status(200).json(result);
    })
  );

  router.post(
    '/refresh',
    validateRequest({ body: refreshBodySchema }),
    asyncHandler(async (req, res): Promise<void> => {
      const { body } = getValidated<RefreshBody>(req);
      const controlConn = tenantRegistry.getControlConnection();
      const result = await refreshAccessToken(controlConn, jwtService, body.refreshToken);
      res.status(200).json(result);
    })
  );

  router.get(
    '/me',
    requireAuth,
    asyncHandler(async (req, res): Promise<void> => {
      const auth = getAuthContext(req);
      const controlConn = tenantRegistry.getControlConnection();
      const user = await getUserProfile(controlConn, auth.userId);
      res.status(200).json({ user });
    })
  );

  router.post(
    '/users',
    requireAuth,
    requireRoles('super_admin'),
    validateRequest({ body: createUserBodySchema }),
    asyncHandler(async (req, res): Promise<void> => {
      const { body } = getValidated<CreateUserBody>(req);
      const controlConn = tenantRegistry.getControlConnection();
      const user = await createUser(controlConn, body, env.BCRYPT_ROUNDS);
      res.status(201).json({ user });
    })
  );

  return router;
}
