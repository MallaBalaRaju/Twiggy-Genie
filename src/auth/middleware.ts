import type { Request, Response, NextFunction } from 'express';
import type { AppDb } from '../db/connection.js';
import { getUserProfile } from './authService.js';
import { extractBearerToken, verifyAccessToken } from './tokens.js';
import { AppError } from '../domain/errors.js';
import type { UserProfile } from '../shared/schemas.js';

declare global {
  namespace Express {
    interface Request {
      authUser?: UserProfile;
    }
  }
}

export function createRequireAuth(db: AppDb) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      if (!token) {
        throw new AppError('UNAUTHORIZED', 'Authorization: Bearer <token> header is required.', 401);
      }
      const payload = await verifyAccessToken(token);
      req.authUser = getUserProfile(db, payload.sub);
      next();
    } catch (err) {
      next(err);
    }
  };
}
