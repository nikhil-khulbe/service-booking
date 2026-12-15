import type { RequestHandler } from 'express';
import type { Role } from '@fixo/shared';
import type { Env } from '../config/env';
import { Errors } from '../lib/errors';
import { verifyAccessToken } from '../modules/auth/tokens';

export interface AuthContext {
  userId: string;
  role: Role;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}

/** Requires `Authorization: Bearer <access token>` and sets `req.auth`. */
export function authenticate(env: Env): RequestHandler {
  return async (req, _res, next) => {
    const header = req.header('authorization') ?? '';
    const [scheme, token] = header.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      return next(Errors.unauthorized());
    }
    try {
      req.auth = await verifyAccessToken(env, token);
    } catch {
      return next(Errors.unauthorized('Invalid or expired token'));
    }
    next();
  };
}

/** Use after `authenticate`. Responds 403 unless the caller has one of the roles. */
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) return next(Errors.unauthorized());
    if (!roles.includes(req.auth.role)) return next(Errors.forbidden());
    next();
  };
}
