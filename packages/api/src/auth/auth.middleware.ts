import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { AuthenticationError, ForbiddenError } from '../utils/errors.js';
import type { JwtService } from './jwt.service.js';
import type { UserRole } from './user.model.js';

export interface AuthContext {
  userId: string;
  email: string;
  role: UserRole;
  globalRole: UserRole;
  tenantId: string | null;
  tokenId: string;
}

const authContexts = new WeakMap<Request, AuthContext>();

export function getAuthContext(req: Request): AuthContext {
  const context = authContexts.get(req);
  if (context === undefined) {
    throw new AuthenticationError('Authenticated caller context is missing');
  }
  return context;
}

function extractBearerToken(req: Request): string {
  const header = req.header('authorization');
  if (header === undefined || header.trim().length === 0) {
    throw new AuthenticationError('Authorization header is required', 'UNAUTHENTICATED');
  }

  const parts = header.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0]?.toLowerCase() !== 'bearer' || !parts[1]) {
    throw new AuthenticationError(
      'Authorization header must follow "Bearer <token>" format',
      'INVALID_TOKEN'
    );
  }

  return parts[1];
}

/**
 * Verifies RS256 Bearer access token, issuer, audience, and expiration before attaching AuthContext.
 */
export function createRequireAuth(jwtService: JwtService): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      const rawToken = extractBearerToken(req);
      const claims = jwtService.verifyAccessToken(rawToken);

      authContexts.set(req, {
        userId: claims.sub,
        email: claims.email,
        role: claims.role,
        globalRole: claims.globalRole,
        tenantId: claims.tenantId,
        tokenId: claims.jti,
      });
      next();
    } catch (err: unknown) {
      next(err);
    }
  };
}

/**
 * Enforces role-based access control on authenticated routes.
 */
export function requireRoles(...allowedRoles: UserRole[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      const auth = getAuthContext(req);
      if (!allowedRoles.includes(auth.role)) {
        next(
          new ForbiddenError(
            `Role "${auth.role}" is not permitted to perform this operation`,
            'FORBIDDEN'
          )
        );
        return;
      }
      next();
    } catch (err: unknown) {
      next(err);
    }
  };
}
