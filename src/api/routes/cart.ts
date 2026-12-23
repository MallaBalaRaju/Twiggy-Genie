import { Router } from 'express';
import type { AppDb } from '../../db/connection.js';
import { createRequireAuth } from '../../auth/middleware.js';
import {
  addToCart,
  clearCart,
  removeCartItem,
  updateCartItem,
  viewCart,
} from '../../domain/cartService.js';
import {
  addToCartInputSchema,
  updateCartItemInputSchema,
} from '../../shared/schemas.js';
import { AppError } from '../../domain/errors.js';

export function createCartRouter(db: AppDb): Router {
  const router = Router();
  const requireAuth = createRequireAuth(db);

  router.get('/', requireAuth, (req, res) => {
    res.json(viewCart(db, req.authUser!));
  });

  router.post('/items', requireAuth, (req, res, next) => {
    try {
      const parsed = addToCartInputSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError('VALIDATION_ERROR', 'Invalid cart item payload.', 400, parsed.error.flatten());
      }
      res.status(200).json(addToCart(db, req.authUser!, parsed.data));
    } catch (err) {
      next(err);
    }
  });

  router.patch('/items/:dishId', requireAuth, (req, res, next) => {
    try {
      const parsed = updateCartItemInputSchema.safeParse({
        dish_id: req.params.dishId,
        quantity: req.body?.quantity,
      });
      if (!parsed.success) {
        throw new AppError('VALIDATION_ERROR', 'Invalid cart update payload.', 400, parsed.error.flatten());
      }
      res.status(200).json(updateCartItem(db, req.authUser!, parsed.data));
    } catch (err) {
      next(err);
    }
  });

  router.delete('/items/:dishId', requireAuth, (req, res, next) => {
    try {
      res.status(200).json(
        removeCartItem(db, req.authUser!, { dish_id: String(req.params.dishId) }),
      );
    } catch (err) {
      next(err);
    }
  });

  router.delete('/', requireAuth, (req, res) => {
    res.status(200).json(clearCart(db, req.authUser!));
  });

  return router;
}
