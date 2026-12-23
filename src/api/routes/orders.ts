import { Router } from 'express';
import type { AppDb } from '../../db/connection.js';
import { createRequireAuth } from '../../auth/middleware.js';
import {
  cancelOrder,
  listUserOrders,
  placeOrder,
  previewOrder,
  trackOrder,
} from '../../domain/orderService.js';
import { advanceSimulatedOrders } from '../../simulator/orderSimulator.js';
import {
  cancelOrderInputSchema,
  placeOrderInputSchema,
  previewOrderInputSchema,
} from '../../shared/schemas.js';
import { AppError } from '../../domain/errors.js';

const MAX_SSE_STREAMS_PER_USER = 10;

export function createOrdersRouter(db: AppDb): Router {
  const router = Router();
  const requireAuth = createRequireAuth(db);
  const activeStreamsByUser = new Map<string, number>();

  router.get('/', requireAuth, (req, res) => {
    advanceSimulatedOrders(db);
    res.json({ orders: listUserOrders(db, req.authUser!) });
  });

  router.post('/preview', requireAuth, (req, res, next) => {
    try {
      const parsed = previewOrderInputSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new AppError('VALIDATION_ERROR', 'Invalid preview payload.', 400, parsed.error.flatten());
      }
      res.status(200).json(previewOrder(db, req.authUser!, parsed.data));
    } catch (err) {
      next(err);
    }
  });

  router.post('/', requireAuth, (req, res, next) => {
    try {
      const parsed = placeOrderInputSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError('VALIDATION_ERROR', 'Invalid order placement payload.', 400, parsed.error.flatten());
      }
      const order = placeOrder(db, req.authUser!, parsed.data);
      res.status(201).json(order);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', requireAuth, (req, res, next) => {
    try {
      advanceSimulatedOrders(db);
      res.json(trackOrder(db, req.authUser!, { order_id: String(req.params.id) }));
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/cancel', requireAuth, (req, res, next) => {
    try {
      advanceSimulatedOrders(db);
      const parsed = cancelOrderInputSchema.safeParse({
        order_id: req.params.id,
        reason: req.body?.reason,
      });
      if (!parsed.success) {
        throw new AppError('VALIDATION_ERROR', 'Invalid cancel payload.', 400, parsed.error.flatten());
      }
      res.json(cancelOrder(db, req.authUser!, parsed.data));
    } catch (err) {
      next(err);
    }
  });

  /**
   * G3: Live order status stream via Server-Sent Events (SSE).
   * Pushes updated order state every 3s until terminal status (DELIVERED/CANCELLED).
   */
  router.get('/:id/stream', requireAuth, (req, res, next) => {
    try {
      const userId = req.authUser!.id;
      const openCount = activeStreamsByUser.get(userId) ?? 0;
      if (openCount >= MAX_SSE_STREAMS_PER_USER) {
        throw new AppError(
          'TOO_MANY_STREAMS',
          'Too many concurrent live order streams open. Close unused tabs and retry.',
          429,
        );
      }

      advanceSimulatedOrders(db);
      const orderId = String(req.params.id);
      const initial = trackOrder(db, req.authUser!, { order_id: orderId });

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders();

      let lastFingerprint = `${initial.status}:${initial.timeline.length}`;
      res.write(`event: order_update\ndata: ${JSON.stringify(initial)}\n\n`);

      if (initial.status === 'DELIVERED' || initial.status === 'CANCELLED') {
        res.end();
        return;
      }

      activeStreamsByUser.set(userId, openCount + 1);
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        clearInterval(timer);
        const cur = activeStreamsByUser.get(userId) ?? 1;
        if (cur <= 1) activeStreamsByUser.delete(userId);
        else activeStreamsByUser.set(userId, cur - 1);
      };

      const timer = setInterval(() => {
        try {
          advanceSimulatedOrders(db);
          const current = trackOrder(db, req.authUser!, { order_id: orderId });
          const fp = `${current.status}:${current.timeline.length}`;
          if (fp !== lastFingerprint) {
            lastFingerprint = fp;
            res.write(`event: order_update\ndata: ${JSON.stringify(current)}\n\n`);
          } else {
            res.write(`: heartbeat\n\n`);
          }
          if (current.status === 'DELIVERED' || current.status === 'CANCELLED') {
            cleanup();
            res.end();
          }
        } catch {
          cleanup();
          res.end();
        }
      }, 3000);

      req.on('close', cleanup);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
