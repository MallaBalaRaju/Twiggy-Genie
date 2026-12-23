import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { AppDb } from '../../db/connection.js';
import { createEvalUser } from '../../auth/authService.js';
import { evalTokenRequestSchema } from '../../shared/schemas.js';
import { AppError } from '../../domain/errors.js';

export function createEvalRouter(db: AppDb): Router {
  const router = Router();

  const limitPerMin = Number(process.env.EVAL_TOKEN_RATE_LIMIT_PER_MIN ?? 120);
  const limiter = rateLimit({
    windowMs: 60_000,
    max: Number.isFinite(limitPerMin) && limitPerMin > 0 ? limitPerMin : 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many eval token requests. Try again shortly.' } },
  });

  /**
   * Mandatory Contract #1:
   * POST /api/eval/token
   * Body: {"diet":"veg"|"jain"|"eggetarian"|"nonveg","allergens":[...],"city":"...","budget":500}
   * Response: {"token":"..."}
   */
  router.post('/token', limiter, async (req, res, next) => {
    try {
      const parsed = evalTokenRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Invalid eval token request payload.',
          400,
          parsed.error.flatten(),
        );
      }
      const { token } = await createEvalUser(db, parsed.data);
      // Exact mandatory response shape
      res.status(200).json({ token });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
