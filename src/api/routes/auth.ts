import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { AppDb } from '../../db/connection.js';
import {
  loginUser,
  signupUser,
  updateUserProfile,
} from '../../auth/authService.js';
import { createRequireAuth } from '../../auth/middleware.js';
import { getUserPreferences } from '../../domain/preferenceService.js';
import {
  loginRequestSchema,
  signupRequestSchema,
  updateProfileSchema,
} from '../../shared/schemas.js';
import { AppError } from '../../domain/errors.js';

export function createAuthRouter(db: AppDb): Router {
  const router = Router();
  const requireAuth = createRequireAuth(db);

  const authLimitMax = Number(process.env.AUTH_RATE_LIMIT_PER_MIN ?? 20);
  const authLimiter = rateLimit({
    windowMs: 60_000,
    max: Number.isFinite(authLimitMax) && authLimitMax > 0 ? authLimitMax : 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many authentication attempts. Please wait a minute and try again.',
      },
    },
  });

  router.post('/auth/signup', authLimiter, async (req, res, next) => {
    try {
      const parsed = signupRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError('VALIDATION_ERROR', 'Invalid signup payload.', 400, parsed.error.flatten());
      }
      const result = await signupUser(db, parsed.data);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/login', authLimiter, async (req, res, next) => {
    try {
      const parsed = loginRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError('VALIDATION_ERROR', 'Invalid login payload.', 400, parsed.error.flatten());
      }
      const result = await loginUser(db, parsed.data);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/auth/me', requireAuth, (req, res) => {
    const user = req.authUser!;
    res.json({
      user,
      preferences: getUserPreferences(db, user),
    });
  });

  router.get('/profile', requireAuth, (req, res) => {
    const user = req.authUser!;
    res.json({
      profile: user,
      preferences: getUserPreferences(db, user),
    });
  });

  router.patch('/profile', requireAuth, (req, res, next) => {
    try {
      const parsed = updateProfileSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError('VALIDATION_ERROR', 'Invalid profile update payload.', 400, parsed.error.flatten());
      }
      const updated = updateUserProfile(db, req.authUser!.id, parsed.data);
      res.json({
        profile: updated,
        preferences: getUserPreferences(db, updated),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
