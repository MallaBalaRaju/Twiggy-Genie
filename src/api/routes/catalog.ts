import { Router } from 'express';
import type { AppDb } from '../../db/connection.js';
import { createRequireAuth } from '../../auth/middleware.js';
import { getMenu, searchRestaurants } from '../../domain/catalogService.js';
import {
  CANONICAL_ALLERGENS,
  CITIES,
  CUISINES,
  DIETS,
} from '../../shared/constants.js';
import { getMenuInputSchema, searchRestaurantsInputSchema } from '../../shared/schemas.js';
import { AppError } from '../../domain/errors.js';

export function createCatalogRouter(db: AppDb): Router {
  const router = Router();
  const requireAuth = createRequireAuth(db);

  router.get('/meta', (_req, res) => {
    res.json({
      cities: CITIES,
      cuisines: CUISINES,
      diets: DIETS,
      allergens: CANONICAL_ALLERGENS,
      simulated: true,
    });
  });

  router.get('/restaurants', requireAuth, (req, res, next) => {
    try {
      const q = req.query;
      const excludeAllergens =
        typeof q.exclude_allergens === 'string' && q.exclude_allergens.trim()
          ? q.exclude_allergens.split(',').map((s) => s.trim()).filter(Boolean)
          : undefined;

      const parsed = searchRestaurantsInputSchema.safeParse({
        city: typeof q.city === 'string' ? q.city : undefined,
        query: typeof q.query === 'string' ? q.query : undefined,
        cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
        diet: typeof q.diet === 'string' ? q.diet : undefined,
        max_price: q.max_price !== undefined ? Number(q.max_price) : undefined,
        min_rating: q.min_rating !== undefined ? Number(q.min_rating) : undefined,
        min_spice: q.min_spice !== undefined ? Number(q.min_spice) : undefined,
        max_spice: q.max_spice !== undefined ? Number(q.max_spice) : undefined,
        exclude_allergens: excludeAllergens,
        max_eta_minutes: q.max_eta_minutes !== undefined ? Number(q.max_eta_minutes) : undefined,
        include_closed: q.include_closed === 'true',
        limit: q.limit !== undefined ? Number(q.limit) : undefined,
        offset: q.offset !== undefined ? Number(q.offset) : undefined,
      });
      if (!parsed.success) {
        throw new AppError('VALIDATION_ERROR', 'Invalid search filters.', 400, parsed.error.flatten());
      }
      res.json(searchRestaurants(db, req.authUser!, parsed.data));
    } catch (err) {
      next(err);
    }
  });

  router.get('/restaurants/:id/menu', requireAuth, (req, res, next) => {
    try {
      const q = req.query;
      const excludeAllergens =
        typeof q.exclude_allergens === 'string' && q.exclude_allergens.trim()
          ? q.exclude_allergens.split(',').map((s) => s.trim()).filter(Boolean)
          : undefined;

      const parsed = getMenuInputSchema.safeParse({
        restaurant_id: req.params.id,
        query: typeof q.query === 'string' ? q.query : undefined,
        diet: typeof q.diet === 'string' ? q.diet : undefined,
        max_price: q.max_price !== undefined ? Number(q.max_price) : undefined,
        min_spice: q.min_spice !== undefined ? Number(q.min_spice) : undefined,
        max_spice: q.max_spice !== undefined ? Number(q.max_spice) : undefined,
        exclude_allergens: excludeAllergens,
        max_eta_minutes: q.max_eta_minutes !== undefined ? Number(q.max_eta_minutes) : undefined,
        include_unsafe: q.include_unsafe === 'true',
        limit: q.limit !== undefined ? Number(q.limit) : undefined,
        offset: q.offset !== undefined ? Number(q.offset) : undefined,
      });
      if (!parsed.success) {
        throw new AppError('VALIDATION_ERROR', 'Invalid menu request.', 400, parsed.error.flatten());
      }
      res.json(getMenu(db, req.authUser!, parsed.data));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
