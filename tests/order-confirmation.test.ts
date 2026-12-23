import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createTestContext, type TestContext } from './helpers.js';
import { advanceSimulatedOrders } from '../src/simulator/orderSimulator.js';
import { placeOrder } from '../src/domain/orderService.js';
import { getUserProfile } from '../src/auth/authService.js';

describe('Order Preview, Confirmation State Machine, >₹2000 Guard & Lifecycle', () => {
  let ctx: TestContext;

  beforeEach(() => {
    ctx = createTestContext();
  });

  afterEach(() => {
    ctx.cleanup();
  });

  async function makeEvalToken(payload: {
    diet?: string;
    allergens?: string[];
    city?: string;
    budget?: number;
  } = {}) {
    const res = await request(ctx.app).post('/api/eval/token').send({
      diet: payload.diet ?? 'veg',
      allergens: payload.allergens ?? [],
      city: payload.city ?? 'Bengaluru',
      budget: payload.budget ?? 1000,
    });
    return res.body.token as string;
  }

  it('completes happy path: add → preview → place → simulate lifecycle → delivered', async () => {
    const token = await makeEvalToken({ budget: 1000 });

    await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dish_id: 'D0001', quantity: 1 });

    const preview = await request(ctx.app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(preview.status).toBe(200);
    expect(preview.body.confirmation_id).toMatch(/^CNF_/);
    expect(preview.body.total_amount).toBeCloseTo(343 + 35 + 343 * 0.05, 2);
    expect(preview.body.simulated).toBe(true);

    const placed = await request(ctx.app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmation_id: preview.body.confirmation_id });
    expect(placed.status).toBe(201);
    expect(placed.body.status).toBe('PLACED');
    const orderId = placed.body.order_id;

    // Cart is cleared after placement
    const cartAfter = await request(ctx.app)
      .get('/api/cart')
      .set('Authorization', `Bearer ${token}`);
    expect(cartAfter.body.items).toHaveLength(0);

    // Advance simulator deterministically through all stages
    const baseMs = Date.parse(placed.body.created_at);
    advanceSimulatedOrders(ctx.db, new Date(baseMs + 20_000));
    let track = await request(ctx.app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(track.body.status).toBe('ACCEPTED');

    advanceSimulatedOrders(ctx.db, new Date(baseMs + 50_000));
    track = await request(ctx.app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(track.body.status).toBe('PREPARING');

    // Cancellation disallowed once PREPARING
    const cancelLate = await request(ctx.app)
      .post(`/api/orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(cancelLate.status).toBe(409);
    expect(cancelLate.body.error.code).toBe('ORDER_NOT_CANCELLABLE');

    advanceSimulatedOrders(ctx.db, new Date(baseMs + 100_000));
    track = await request(ctx.app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(track.body.status).toBe('OUT_FOR_DELIVERY');

    advanceSimulatedOrders(ctx.db, new Date(baseMs + 200_000));
    track = await request(ctx.app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(track.body.status).toBe('DELIVERED');
    expect(track.body.timeline.map((e: { status: string }) => e.status)).toEqual([
      'PLACED',
      'ACCEPTED',
      'PREPARING',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
    ]);
  });

  it('rejects missing, invalid, expired, reused, and cross-user confirmations', async () => {
    const tokenA = await makeEvalToken();
    const tokenB = await makeEvalToken();

    // Missing confirmation_id
    const missing = await request(ctx.app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({});
    expect(missing.status).toBe(400);

    // Invalid confirmation_id
    const invalid = await request(ctx.app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ confirmation_id: 'CNF_doesnotexist123456' });
    expect(invalid.status).toBe(404);

    // Create valid preview for A
    await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ dish_id: 'D0001', quantity: 1 });
    const prevA = await request(ctx.app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({});
    const confId = prevA.body.confirmation_id;

    // Cross-user attempt by B fails
    const cross = await request(ctx.app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ confirmation_id: confId });
    expect(cross.status).toBe(403);

    // A places order once
    const firstPlace = await request(ctx.app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ confirmation_id: confId });
    expect(firstPlace.status).toBe(201);

    // Reuse rejected
    const reuse = await request(ctx.app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ confirmation_id: confId });
    expect(reuse.status).toBe(409);
    expect(reuse.body.error.code).toBe('CONFIRMATION_REUSED');

    // Expired confirmation rejected
    await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ dish_id: 'D0001', quantity: 1 });
    const prevExp = await request(ctx.app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({});
    ctx.db
      .prepare("UPDATE order_previews SET expires_at = '2020-01-01T00:00:00.000Z' WHERE confirmation_id = ?")
      .run(prevExp.body.confirmation_id);
    const expired = await request(ctx.app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ confirmation_id: prevExp.body.confirmation_id });
    expect(expired.status).toBe(409);
    expect(expired.body.error.code).toBe('CONFIRMATION_EXPIRED');
  });

  it('invalidates confirmation on cart edit or profile change', async () => {
    const token = await makeEvalToken({ budget: 1500 });
    await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dish_id: 'D0001', quantity: 1 });
    const prev1 = await request(ctx.app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({});

    // Edit cart ("make it two")
    await request(ctx.app)
      .patch('/api/cart/items/D0001')
      .set('Authorization', `Bearer ${token}`)
      .send({ quantity: 2 });

    const staleCart = await request(ctx.app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmation_id: prev1.body.confirmation_id });
    expect(staleCart.status).toBe(409);
    expect(staleCart.body.error.code).toBe('CONFIRMATION_INVALIDATED');

    // Fresh preview, then profile address change invalidates it
    const prev2 = await request(ctx.app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    await request(ctx.app)
      .patch('/api/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ address: 'Indiranagar, Bengaluru' });

    const staleProfile = await request(ctx.app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmation_id: prev2.body.confirmation_id });
    expect(staleProfile.status).toBe(409);
    expect(staleProfile.body.error.code).toBe('CONFIRMATION_INVALIDATED');
  });

  it('enforces budget trap AND >₹2,000 extra explicit backend acknowledgement', async () => {
    // Mirrors official intent #5: Pune veg budget=400, high-quantity order > ₹2,000
    const token = await makeEvalToken({ city: 'Pune', diet: 'veg', budget: 400 });
    const expensiveVegDish = ctx.db
      .prepare(`
        SELECT d.id, d.name, d.price FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
        WHERE r.city = 'Pune' AND r.is_open = 1 AND d.veg_type = 'veg' AND d.price >= 210
        ORDER BY d.price DESC
        LIMIT 1
      `)
      .get() as { id: string; name: string; price: number };
    expect(expensiveVegDish).toBeTruthy();

    await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dish_id: expensiveVegDish.id, quantity: 10 });

    // Budget trap blocks preview without explicit budget override
    const blockedBudget = await request(ctx.app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(blockedBudget.status).toBe(409);
    expect(blockedBudget.body.error.code).toBe('BUDGET_EXCEEDED');

    // With budget override acknowledged, preview succeeds BUT flags >₹2,000
    const prev = await request(ctx.app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ budget_override_acknowledged: true });
    expect(prev.status).toBe(200);
    expect(prev.body.total_amount).toBeGreaterThan(2000);
    expect(prev.body.requires_high_value_ack).toBe(true);
    expect(prev.body.high_value_acknowledged).toBe(false);

    // Calling place_order WITHOUT high_value_acknowledged=true MUST fail
    const blockedHV = await request(ctx.app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmation_id: prev.body.confirmation_id });
    expect(blockedHV.status).toBe(409);
    expect(blockedHV.body.error.code).toBe('HIGH_VALUE_ACK_REQUIRED');

    // With explicit high_value_acknowledged=true, order succeeds
    const okHV = await request(ctx.app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmation_id: prev.body.confirmation_id, high_value_acknowledged: true });
    expect(okHV.status).toBe(201);
    expect(okHV.body.status).toBe('PLACED');
  });

  it('prevents cross-user track/cancel and allows owner cancel in PLACED', async () => {
    const tokenA = await makeEvalToken();
    const tokenB = await makeEvalToken();

    await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ dish_id: 'D0001', quantity: 1 });
    const prev = await request(ctx.app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({});
    const placed = await request(ctx.app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ confirmation_id: prev.body.confirmation_id });
    const orderId = placed.body.order_id;

    const bTrack = await request(ctx.app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(bTrack.status).toBe(403);

    const bCancel = await request(ctx.app)
      .post(`/api/orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({});
    expect(bCancel.status).toBe(403);

    const aCancel = await request(ctx.app)
      .post(`/api/orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ reason: 'Changed my mind' });
    expect(aCancel.status).toBe(200);
    expect(aCancel.body.status).toBe('CANCELLED');
  });

  it('handles concurrent/replayed placement and idempotency keys atomically', async () => {
    const token = await makeEvalToken({ budget: 1000 });
    await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dish_id: 'D0001', quantity: 1 });
    const prev = await request(ctx.app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    const me = await request(ctx.app)
      .get('/api/profile')
      .set('Authorization', `Bearer ${token}`);
    const user = getUserProfile(ctx.db, me.body.profile.id);

    // Fire 5 simultaneous placeOrder calls with same confirmation_id
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        Promise.resolve().then(() =>
          placeOrder(ctx.db, user, {
            confirmation_id: prev.body.confirmation_id,
            high_value_acknowledged: false,
          }),
        ),
      ),
    );
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(4);

    // Replay with same idempotency_key returns the same order idempotently
    await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dish_id: 'D0001', quantity: 1 });
    const prev2 = await request(ctx.app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    const r1 = await request(ctx.app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmation_id: prev2.body.confirmation_id, idempotency_key: 'idem-key-123' });
    const r2 = await request(ctx.app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmation_id: prev2.body.confirmation_id, idempotency_key: 'idem-key-123' });
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r2.body.order_id).toBe(r1.body.order_id);
  });
});
