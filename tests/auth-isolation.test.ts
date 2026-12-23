import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createTestContext, type TestContext } from './helpers.js';

describe('Auth, /api/eval/token & Tenant Isolation', () => {
  let ctx: TestContext;

  beforeEach(() => {
    ctx = createTestContext();
  });

  afterEach(() => {
    ctx.cleanup();
  });

  it('seeds exactly 120 restaurants and 3,000 dishes', async () => {
    const res = await request(ctx.app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.restaurants).toBe(120);
    expect(res.body.dishes).toBe(3000);
    expect(res.body.simulated).toBe(true);
  });

  it('POST /api/eval/token returns exact {"token": "..."} shape without login', async () => {
    const res = await request(ctx.app).post('/api/eval/token').send({
      diet: 'veg',
      allergens: ['peanuts'],
      city: 'bengaluru',
      budget: 500,
    });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(['token']);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.token.length).toBeGreaterThan(20);

    const me = await request(ctx.app)
      .get('/api/profile')
      .set('Authorization', `Bearer ${res.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.profile.diet).toBe('veg');
    expect(me.body.profile.city).toBe('Bengaluru');
    expect(me.body.profile.allergens).toEqual(['peanut']); // normalized alias
    expect(me.body.profile.default_budget).toBe(500);
    expect(me.body.profile.password_hash).toBeUndefined();
  });

  it('rejects invalid /api/eval/token payloads', async () => {
    const badCity = await request(ctx.app).post('/api/eval/token').send({
      diet: 'veg',
      allergens: [],
      city: 'Atlantis',
      budget: 500,
    });
    expect(badCity.status).toBe(400);

    const badDiet = await request(ctx.app).post('/api/eval/token').send({
      diet: 'keto',
      allergens: [],
      city: 'Mumbai',
      budget: 500,
    });
    expect(badDiet.status).toBe(400);

    const badBudget = await request(ctx.app).post('/api/eval/token').send({
      diet: 'veg',
      allergens: [],
      city: 'Mumbai',
      budget: -10,
    });
    expect(badBudget.status).toBe(400);
  });

  it('supports signup, login, profile updates, and never leaks password_hash', async () => {
    const signup = await request(ctx.app).post('/api/auth/signup').send({
      email: 'alice@example.com',
      password: 'StrongPassword123!',
      name: 'Alice',
      city: 'Delhi',
      address: 'Connaught Place, Delhi',
      diet: 'jain',
      allergens: ['gluten'],
      default_budget: 600,
    });
    expect(signup.status).toBe(201);
    expect(signup.body.user.password_hash).toBeUndefined();
    expect(signup.body.token).toBeTruthy();

    // Duplicate email rejected
    const dup = await request(ctx.app).post('/api/auth/signup').send({
      email: 'alice@example.com',
      password: 'StrongPassword123!',
      name: 'Alice 2',
      city: 'Delhi',
    });
    expect(dup.status).toBe(409);

    // Wrong password rejected
    const badLogin = await request(ctx.app).post('/api/auth/login').send({
      email: 'alice@example.com',
      password: 'WrongPassword!',
    });
    expect(badLogin.status).toBe(401);

    // Correct login works
    const login = await request(ctx.app).post('/api/auth/login').send({
      email: 'alice@example.com',
      password: 'StrongPassword123!',
    });
    expect(login.status).toBe(200);
    expect(login.body.user.diet).toBe('jain');
    expect(login.body.user.password_hash).toBeUndefined();

    // Profile patch persists and bumps profile_version
    const patch = await request(ctx.app)
      .patch('/api/profile')
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({ allergens: ['gluten', 'dairy'], default_budget: 800 });
    expect(patch.status).toBe(200);
    expect(patch.body.profile.allergens).toEqual(['dairy', 'gluten']);
    expect(patch.body.profile.default_budget).toBe(800);
    expect(patch.body.profile.profile_version).toBe(2);
  });

  it('rejects unauthenticated and tampered bearer tokens', async () => {
    const noToken = await request(ctx.app).get('/api/restaurants');
    expect(noToken.status).toBe(401);

    const badToken = await request(ctx.app)
      .get('/api/restaurants')
      .set('Authorization', 'Bearer not.a.valid.jwt');
    expect(badToken.status).toBe(401);
  });

  it('isolates carts strictly across separate eval users', async () => {
    const u1 = await request(ctx.app).post('/api/eval/token').send({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });
    const u2 = await request(ctx.app).post('/api/eval/token').send({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });

    // User 1 adds D0001 (Mysore Masala Dosa, veg, no allergens, R001 open)
    const add = await request(ctx.app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${u1.body.token}`)
      .send({ dish_id: 'D0001', quantity: 2 });
    expect(add.status).toBe(200);
    expect(add.body.items).toHaveLength(1);

    // User 2 cart must still be empty
    const u2Cart = await request(ctx.app)
      .get('/api/cart')
      .set('Authorization', `Bearer ${u2.body.token}`);
    expect(u2Cart.status).toBe(200);
    expect(u2Cart.body.items).toHaveLength(0);
  });
});
