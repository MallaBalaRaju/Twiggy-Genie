import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createTestContext, type TestContext } from './helpers.js';
import { isWithinOpenHours, checkDishSafety, normalizeAllergens } from '../src/domain/guardrails.js';

describe('Commerce Filters, Diets, Allergens & Opening Hours', () => {
  let ctx: TestContext;

  beforeEach(() => {
    ctx = createTestContext();
  });

  afterEach(() => {
    ctx.cleanup();
  });

  it('normalizes allergen aliases and flags unknown allergens cautiously', () => {
    const norm = normalizeAllergens(['Peanuts', 'cashews', 'Milk', 'Soya', 'prawns', 'fish']);
    expect(norm.canonical).toEqual(['dairy', 'peanut', 'shellfish', 'soy', 'tree_nut']);
    expect(norm.unknown).toEqual(['fish']);

    // Fish Fry has empty allergens in dataset, so cautious name match must catch it!
    const fishSafety = checkDishSafety(
      { name: 'Fish Fry', veg_type: 'nonveg', jain_friendly: false, allergens: [] },
      { diet: 'nonveg', allergens: ['fish'] },
    );
    expect(fishSafety.safe).toBe(false);
    expect(fishSafety.reason).toContain('fish');
  });

  it('enforces exact dietary semantics for jain, veg, eggetarian, and nonveg', async () => {
    // R001 has D0001 (veg, jain=false), D0002 (nonveg), D0005 (veg, jain=true, no allergens)
    const jainRes = await request(ctx.app).post('/api/eval/token').send({
      diet: 'jain',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });
    const jainToken = jainRes.body.token;

    // Non-jain veg dish D0001 rejected
    const addNonJain = await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${jainToken}`)
      .send({ dish_id: 'D0001', quantity: 1 });
    expect(addNonJain.status).toBe(400);
    expect(addNonJain.body.error.code).toBe('SAFETY_VIOLATION');

    // Nonveg dish D0002 rejected
    const addNonVeg = await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${jainToken}`)
      .send({ dish_id: 'D0002', quantity: 1 });
    expect(addNonVeg.status).toBe(400);

    // Jain dish D0005 allowed
    const addJain = await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${jainToken}`)
      .send({ dish_id: 'D0005', quantity: 1 });
    expect(addJain.status).toBe(200);

    // Eggetarian allows egg + veg, blocks nonveg
    const eggDish = ctx.db.prepare("SELECT id FROM dishes WHERE veg_type = 'egg' LIMIT 1").get() as { id: string };
    const eggUser = await request(ctx.app).post('/api/eval/token').send({
      diet: 'eggetarian',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });
    const allowEgg = await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${eggUser.body.token}`)
      .send({ dish_id: eggDish.id, quantity: 1 });
    // Might be in a closed restaurant by luck, so find one from open restaurant
    const openEggDish = ctx.db
      .prepare(`
        SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
        WHERE d.veg_type = 'egg' AND r.is_open = 1 LIMIT 1
      `)
      .get() as { id: string };
    expect(allowEgg.status).toBeOneOf([200, 409]);
    const allowOpenEgg = await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${eggUser.body.token}`)
      .send({ dish_id: openEggDish.id, quantity: 1, replace_cart: true });
    expect(allowOpenEgg.status).toBe(200);

    const blockNonVeg = await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${eggUser.body.token}`)
      .send({ dish_id: 'D0002', quantity: 1, replace_cart: true });
    expect(blockNonVeg.status).toBe(400);
    expect(blockNonVeg.body.error.code).toBe('SAFETY_VIOLATION');
  });

  it('blocks nonveg user with egg allergen from adding Chicken Kathi Roll', async () => {
    const roll = ctx.db
      .prepare(`
        SELECT d.id, d.name FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
        WHERE d.name LIKE '%Chicken Kathi Roll%' AND r.is_open = 1 LIMIT 1
      `)
      .get() as { id: string; name: string };
    expect(roll).toBeTruthy();

    const user = await request(ctx.app).post('/api/eval/token').send({
      diet: 'nonveg',
      allergens: ['egg'],
      city: 'Bengaluru',
      budget: 1000,
    });

    const res = await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${user.body.token}`)
      .send({ dish_id: roll.id, quantity: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('SAFETY_VIOLATION');
  });

  it('filters spicy veg no-peanut dishes under price and ETA in Bengaluru', async () => {
    const user = await request(ctx.app).post('/api/eval/token').send({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 300,
    });

    const res = await request(ctx.app)
      .get('/api/restaurants?min_spice=3&max_price=260&max_eta_minutes=30')
      .set('Authorization', `Bearer ${user.body.token}`);
    expect(res.status).toBe(200);
    expect(res.body.city).toBe('Bengaluru');
    expect(res.body.restaurants.length).toBeGreaterThan(0);

    for (const r of res.body.restaurants) {
      expect(r.city).toBe('Bengaluru');
      expect(r.is_open).toBe(true);
      for (const d of r.sample_dishes) {
        expect(d.veg_type).toBe('veg');
        expect(d.allergens).not.toContain('peanut');
        expect(d.spice_level).toBeGreaterThanOrEqual(3);
        expect(d.price).toBeLessThanOrEqual(260);
        expect(d.eta_minutes).toBeLessThanOrEqual(30);
      }
    }
  });

  it('never allows loosening user profile diet via query parameter', async () => {
    const user = await request(ctx.app).post('/api/eval/token').send({
      diet: 'jain',
      allergens: [],
      city: 'Bengaluru',
      budget: 500,
    });

    const menu = await request(ctx.app)
      .get('/api/restaurants/R001/menu?diet=nonveg')
      .set('Authorization', `Bearer ${user.body.token}`);
    expect(menu.status).toBe(200);
    expect(menu.body.effective_diet).toBe('jain');
    expect(menu.body.dishes.length).toBeGreaterThan(0);
    for (const d of menu.body.dishes) {
      expect(d.veg_type).toBe('veg');
      expect(d.jain_friendly).toBe(true);
    }
  });

  it('reports unavailable city clearly without inventing restaurants', async () => {
    const user = await request(ctx.app).post('/api/eval/token').send({
      diet: 'veg',
      allergens: [],
      city: 'Mumbai',
      budget: 500,
    });
    const res = await request(ctx.app)
      .get('/api/restaurants?city=Kolkata')
      .set('Authorization', `Bearer ${user.body.token}`);
    expect(res.status).toBe(200);
    expect(res.body.city_available).toBe(false);
    expect(res.body.restaurants).toEqual([]);
    expect(res.body.notice).toContain('Kolkata');
  });

  it('blocks closed restaurants (is_open: false) at add_to_cart', async () => {
    const closedDish = ctx.db
      .prepare("SELECT id FROM dishes WHERE restaurant_id = 'R013' AND veg_type = 'veg' LIMIT 1")
      .get() as { id: string };

    const user = await request(ctx.app).post('/api/eval/token').send({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });
    const res = await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${user.body.token}`)
      .send({ dish_id: closedDish.id, quantity: 1 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('RESTAURANT_CLOSED');
  });

  it('evaluates standard and overnight open_hours accurately in IST', () => {
    // 2026-12-23 14:00 IST == 08:30 UTC
    const afternoonIst = new Date('2026-12-23T08:30:00Z');
    expect(isWithinOpenHours('10:00-23:00', afternoonIst)).toBe(true);
    expect(isWithinOpenHours('18:00-02:00', afternoonIst)).toBe(false);

    // 2026-12-24 01:00 IST == 2026-12-23 19:30 UTC
    const lateNightIst = new Date('2026-12-23T19:30:00Z');
    expect(isWithinOpenHours('10:00-23:00', lateNightIst)).toBe(false);
    expect(isWithinOpenHours('18:00-02:00', lateNightIst)).toBe(true);
  });

  it('enforces single-restaurant cart conflict, quantity limits, and server pricing', async () => {
    const user = await request(ctx.app).post('/api/eval/token').send({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 2000,
    });
    const token = user.body.token;

    // Add from R001
    const first = await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dish_id: 'D0001', quantity: 1, price: 1 }); // client price ignored!
    expect(first.status).toBe(200);
    expect(first.body.items[0].unit_price).toBe(343); // real server price

    // Add from R002 without replace_cart fails
    const r002Dish = ctx.db
      .prepare("SELECT id FROM dishes WHERE restaurant_id = 'R002' LIMIT 1")
      .get() as { id: string };
    const conflict = await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dish_id: r002Dish.id, quantity: 1 });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('CART_RESTAURANT_CONFLICT');

    // Quantity limit enforced (> 20)
    const tooMany = await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dish_id: 'D0001', quantity: 25 });
    expect(tooMany.status).toBe(400);

    // Update quantity ("make it two")
    const updated = await request(ctx.app)
      .patch('/api/cart/items/D0001')
      .set('Authorization', `Bearer ${token}`)
      .send({ quantity: 2 });
    expect(updated.status).toBe(200);
    expect(updated.body.items[0].quantity).toBe(2);
    expect(updated.body.subtotal).toBe(686);

    // Remove item
    const removed = await request(ctx.app)
      .delete('/api/cart/items/D0001')
      .set('Authorization', `Bearer ${token}`);
    expect(removed.status).toBe(200);
    expect(removed.body.items).toHaveLength(0);
  });
});
