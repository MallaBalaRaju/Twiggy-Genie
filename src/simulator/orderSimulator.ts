import type { AppDb } from '../db/connection.js';
import type { OrderStatus } from '../shared/constants.js';

const STAGE_SEQUENCE: Array<{
  from: OrderStatus;
  to: OrderStatus;
  afterSeconds: number;
  note: string;
}> = [
  { from: 'PLACED', to: 'ACCEPTED', afterSeconds: 15, note: 'Restaurant accepted simulated order.' },
  { from: 'ACCEPTED', to: 'PREPARING', afterSeconds: 45, note: 'Kitchen is preparing your order.' },
  {
    from: 'PREPARING',
    to: 'OUT_FOR_DELIVERY',
    afterSeconds: 90,
    note: 'Simulated delivery partner picked up the order.',
  },
  {
    from: 'OUT_FOR_DELIVERY',
    to: 'DELIVERED',
    afterSeconds: 150,
    note: 'Simulated order delivered.',
  },
];

/**
 * Advances active orders deterministically based on persisted `created_at` timestamps.
 * Safe across server restarts — never corrupts or skips historical events.
 */
export function advanceSimulatedOrders(db: AppDb, now: Date = new Date()): number {
  const activeOrders = db
    .prepare(
      "SELECT id, status, created_at FROM orders WHERE status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')",
    )
    .all() as Array<{ id: string; status: OrderStatus; created_at: string }>;

  let advancedCount = 0;
  const nowMs = now.getTime();

  const tx = db.transaction(() => {
    for (const order of activeOrders) {
      const createdMs = Date.parse(order.created_at);
      if (Number.isNaN(createdMs)) continue;
      const elapsedSec = (nowMs - createdMs) / 1000;

      let currentStatus = order.status;
      for (const step of STAGE_SEQUENCE) {
        if (currentStatus === step.from && elapsedSec >= step.afterSeconds) {
          const eventTime = new Date(createdMs + step.afterSeconds * 1000).toISOString();
          const res = db
            .prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ? AND status = ?')
            .run(step.to, eventTime, order.id, step.from);
          if (res.changes === 1) {
            db.prepare(
              'INSERT INTO order_status_events (order_id, status, note, timestamp) VALUES (?, ?, ?, ?)',
            ).run(order.id, step.to, step.note, eventTime);
            currentStatus = step.to;
            advancedCount += 1;
          }
        }
      }
    }
  });

  tx();
  return advancedCount;
}

export function startOrderSimulator(
  db: AppDb,
  intervalMs?: number,
): { stop: () => void } {
  const ms =
    intervalMs ??
    (process.env.SIMULATOR_TICK_MS !== undefined ? Number(process.env.SIMULATOR_TICK_MS) : 5000);
  if (!Number.isFinite(ms) || ms <= 0) {
    return { stop: () => {} };
  }
  const timer = setInterval(() => {
    try {
      advanceSimulatedOrders(db);
    } catch (err) {
      console.error('[simulator] Failed to advance simulated orders:', err);
    }
  }, ms);
  timer.unref();
  return { stop: () => clearInterval(timer) };
}
