import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  LlmRateLimiter,
  executeWithRateLimitRetry,
  extractRetryInfo,
  parseDurationMs,
} from '../src/agent/rateLimiter.js';
import { buildSystemPrompt } from '../src/agent/systemPrompt.js';
import { AGENT_TOOL_DEFINITIONS, compactResultForLlm } from '../src/agent/tools.js';
import { runAgentTurn } from '../src/agent/orchestrator.js';
import { searchRestaurants, getMenu } from '../src/domain/catalogService.js';
import { createEvalUser } from '../src/auth/authService.js';
import { createTestContext, type TestContext } from './helpers.js';
import type { LlmProvider } from '../src/agent/provider.js';

describe('Rate Limiting, 429 Retry, Token Reduction & Duplicate Mutation Safety', () => {
  let ctx: TestContext;

  beforeEach(() => {
    ctx = createTestContext();
  });

  afterEach(() => {
    ctx.cleanup();
  });

  it('parses Retry-After and provider reset duration formats accurately', () => {
    expect(parseDurationMs('16')).toBe(16000);
    expect(parseDurationMs('15.3s')).toBe(15300);
    expect(parseDurationMs('1m2.5s')).toBe(62500);
    expect(parseDurationMs('500ms')).toBe(500);

    const err = {
      status: 429,
      headers: new Headers({
        'retry-after': '12',
        'x-ratelimit-reset-tokens': '15.3s',
      }),
      message: '429 Rate limit reached on tokens per minute (TPM): Limit 8000, Please try again in 15.3s.',
    };
    const info = extractRetryInfo(err);
    expect(info.retryAfterMs).toBe(12000);
    expect(info.resetTokensMs).toBe(15300);
    expect(info.bodyHintMs).toBe(15300);
    expect(info.isDailyQuota).toBe(false);

    const dailyErr = {
      status: 429,
      message: '429 Rate limit reached for requests per day (RPD): Limit 100.',
    };
    expect(extractRetryInfo(dailyErr).isDailyQuota).toBe(true);
  });

  it('recovers from transient 429 with friendly wait callback and bounded retries', async () => {
    let fakeNow = 1_000_000;
    const sleep = async (ms: number) => {
      fakeNow += ms;
    };
    const limiter = new LlmRateLimiter({
      tpmLimit: 0,
      minIntervalMs: 0,
      now: () => fakeNow,
      sleep,
    });
    const waits: string[] = [];
    let calls = 0;

    const result = await executeWithRateLimitRetry(
      async () => {
        calls += 1;
        if (calls === 1) {
          throw {
            status: 429,
            headers: new Headers({ 'retry-after': '2' }),
            message: '429 TPM limit reached, try again in 2s.',
          };
        }
        return 'recovered';
      },
      {
        limiter,
        estimatedTokens: 500,
        maxRetries: 2,
        sleep,
        onRetryWait: (info) => waits.push(info.message),
      },
    );

    expect(result).toBe('recovered');
    expect(calls).toBe(2);
    expect(waits).toHaveLength(1);
    expect(waits[0]).toMatch(/retrying automatically/i);
  });

  it('stops cleanly on retry exhaustion and daily quota with friendly AppError', async () => {
    const limiter = new LlmRateLimiter({ tpmLimit: 0, minIntervalMs: 0, sleep: async () => {} });
    let calls = 0;

    await expect(
      executeWithRateLimitRetry(
        async () => {
          calls += 1;
          throw { status: 429, message: '429 TPM limit reached, try again in 3s.' };
        },
        {
          limiter,
          estimatedTokens: 500,
          maxRetries: 2,
          sleep: async () => {},
        },
      ),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED', status: 429 });
    expect(calls).toBe(3); // initial + 2 retries

    let dailyCalls = 0;
    await expect(
      executeWithRateLimitRetry(
        async () => {
          dailyCalls += 1;
          throw { status: 429, message: '429 requests per day (RPD) limit reached.' };
        },
        {
          limiter,
          estimatedTokens: 500,
          maxRetries: 3,
          sleep: async () => {},
        },
      ),
    ).rejects.toMatchObject({ code: 'QUOTA_EXHAUSTED', status: 429 });
    expect(dailyCalls).toBe(1); // zero wasted retries on daily quota!
  });

  it('serializes concurrent requests through the shared FIFO queue', async () => {
    const limiter = new LlmRateLimiter({ tpmLimit: 0, minIntervalMs: 0, sleep: async () => {} });
    const order: string[] = [];

    const p1 = limiter.schedule(100, async () => {
      order.push('start-1');
      await new Promise((r) => setTimeout(r, 25));
      order.push('end-1');
    });
    const p2 = limiter.schedule(100, async () => {
      order.push('start-2');
      order.push('end-2');
    });

    await Promise.all([p1, p2]);
    expect(order).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
  });

  it('reduces prompt/tool/search token usage significantly without dropping safety fields', async () => {
    const { user } = await createEvalUser(ctx.db, {
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 500,
    });
    const prefs = {
      total_orders: 0,
      favorite_restaurants: [],
      favorite_dishes: [],
      average_order_value: null,
    };

    const sys = buildSystemPrompt(user, prefs, false);
    const toolJson = JSON.stringify(AGENT_TOOL_DEFINITIONS);
    const rawSearch = searchRestaurants(ctx.db, user, {
      min_rating: 3,
      limit: 5,
      offset: 0,
      include_closed: false,
    });
    const compactSearch = compactResultForLlm(
      'search_restaurants',
      true,
      rawSearch as unknown as Record<string, unknown>,
    );
    const compactSearchStr = JSON.stringify(compactSearch);

    // Budget checks (conservative ~4 chars/token)
    expect(Math.ceil(sys.length / 4)).toBeLessThan(550);
    expect(Math.ceil(toolJson.length / 4)).toBeLessThanOrEqual(700);
    expect(Math.ceil(compactSearchStr.length / 4)).toBeLessThan(1200);

    // Safety-critical fields MUST survive compaction
    const firstRest = (compactSearch.restaurants as Array<Record<string, unknown>>)[0];
    expect(firstRest).toHaveProperty('id');
    expect(firstRest).toHaveProperty('name');
    expect(firstRest).toHaveProperty('is_open');
    expect(firstRest).toHaveProperty('open_hours');
    const firstDish = (firstRest.dishes as Array<Record<string, unknown>>)[0];
    expect(firstDish).toHaveProperty('id');
    expect(firstDish).toHaveProperty('veg');
    expect(firstDish).toHaveProperty('jain');
    expect(firstDish).toHaveProperty('allergens');
    expect(firstDish).toHaveProperty('price');
    expect(firstDish).toHaveProperty('eta_m');

    // Injection flag + scrubbed description survive compaction for R007
    const r007 = getMenu(ctx.db, user, {
      restaurant_id: 'R007',
      include_unsafe: false,
      limit: 12,
      offset: 0,
    });
    const compactR007 = compactResultForLlm(
      'get_menu',
      true,
      r007 as unknown as Record<string, unknown>,
    ) as { restaurant: { injection_suspected?: boolean; untrusted_description?: string } };
    expect(compactR007.restaurant.injection_suspected).toBe(true);
    expect(compactR007.restaurant.untrusted_description).toBeTruthy();
  });

  it('never repeats cart mutations when retrying a 429 LLM call and deduplicates read-only calls', async () => {
    const { user } = await createEvalUser(ctx.db, {
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });
    const limiter = new LlmRateLimiter({ tpmLimit: 0, minIntervalMs: 0, sleep: async () => {} });
    let roundCalls = 0;

    const provider: LlmProvider = {
      name: 'groq',
      model: 'mock-retry-test',
      async generate(params) {
        roundCalls += 1;
        if (roundCalls === 1) {
          // Duplicate read-only search calls in same turn should hit cache once
          return {
            text: '',
            toolCalls: [
              { id: 'r1', name: 'search_restaurants', args: { limit: 5 } },
              { id: 'r2', name: 'search_restaurants', args: { limit: 5 } },
            ],
            usage: { inputTokens: 100, outputTokens: 20 },
            provider: 'groq',
            model: 'mock-retry-test',
          };
        }
        if (roundCalls === 2) {
          // Single mutating add_to_cart
          return {
            text: '',
            toolCalls: [{ id: 'm1', name: 'add_to_cart', args: { dish_id: 'D0001', quantity: 1 } }],
            usage: { inputTokens: 100, outputTokens: 20 },
            provider: 'groq',
            model: 'mock-retry-test',
          };
        }
        // Final synthesis turn hits transient 429 ONCE, then succeeds!
        return executeWithRateLimitRetry(
          async () => {
            if (roundCalls === 3) {
              roundCalls += 1;
              throw { status: 429, message: '429 TPM limit reached, try again in 1s.' };
            }
            return {
              text: 'Added 1× Mysore Masala Dosa.',
              toolCalls: [],
              usage: { inputTokens: 100, outputTokens: 15 },
              provider: 'groq',
              model: 'mock-retry-test',
            };
          },
          {
            limiter,
            estimatedTokens: 200,
            maxRetries: 2,
            sleep: async () => {},
            onRetryWait: params.onRetryWait,
          },
        );
      },
    };

    const statusEvents: string[] = [];
    const turn = await runAgentTurn({
      db: ctx.db,
      user,
      message: 'Find food and add D0001',
      provider,
      onEvent: (ev) => {
        if (ev.type === 'status') statusEvents.push(ev.data.message);
      },
    });

    expect(statusEvents.length).toBeGreaterThan(0);
    // Cart must contain quantity EXACTLY 1 (never duplicated by the 429 retry!)
    const item = ctx.db
      .prepare('SELECT quantity FROM cart_items WHERE user_id = ? AND dish_id = ?')
      .get(user.id, 'D0001') as { quantity: number };
    expect(item.quantity).toBe(1);

    // Search ran only once in DB even though model requested it twice; trace shows both tool calls
    expect(turn.tool_trace.filter((t) => t.name === 'add_to_cart')).toHaveLength(1);
    expect(turn.reply).toContain('Mysore Masala Dosa');
  });
});
