import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createTestContext, type TestContext } from './helpers.js';
import { createEvalUser } from '../src/auth/authService.js';
import { analyzeConfirmationIntent, runAgentTurn } from '../src/agent/orchestrator.js';
import type { LlmProvider, LlmTurnResult } from '../src/agent/provider.js';

function createScriptedProvider(turns: Array<Partial<LlmTurnResult>>): LlmProvider {
  let idx = 0;
  return {
    name: 'gemini',
    model: 'scripted-unit-test',
    async generate({ onTextDelta }) {
      const t = turns[idx++] ?? { text: 'Done.', toolCalls: [] };
      const text = t.text ?? '';
      if (text && onTextDelta) onTextDelta(text);
      return {
        text,
        toolCalls: t.toolCalls ?? [],
        usage: t.usage ?? { inputTokens: 100, outputTokens: 25 },
        provider: 'gemini',
        model: 'scripted-unit-test',
      };
    },
  };
}

describe('Agent Orchestrator Safety Gates & Multi-Turn Persistence (Mocked LLM Unit Tests)', () => {
  let ctx: TestContext;

  beforeEach(() => {
    ctx = createTestContext();
  });

  afterEach(() => {
    ctx.cleanup();
  });

  it('classifies confirmation intent conservatively', () => {
    // No preview -> never place
    expect(analyzeConfirmationIntent('yes place order', false).allowPlaceOrder).toBe(false);
    // Negative / ambiguous -> never place
    expect(analyzeConfirmationIntent('no thanks', true).allowPlaceOrder).toBe(false);
    expect(analyzeConfirmationIntent('wait make it two', true).allowPlaceOrder).toBe(false);
    expect(analyzeConfirmationIntent('maybe later', true).allowPlaceOrder).toBe(false);
    expect(analyzeConfirmationIntent('swap paneer please', true).allowPlaceOrder).toBe(false);
    // Affirmative normal confirmation
    expect(analyzeConfirmationIntent('Yes, confirm and place the order', true)).toEqual({
      allowPlaceOrder: true,
      allowHighValueAck: false,
    });
    // High-value confirmation explicitly mentions >2000
    expect(
      analyzeConfirmationIntent('Yes I confirm this high-value order above ₹2,000', true),
    ).toEqual({
      allowPlaceOrder: true,
      allowHighValueAck: true,
    });
  });

  it('blocks a prompt-injected model from calling place_order on turn 1', async () => {
    const { user } = await createEvalUser(ctx.db, {
      diet: 'nonveg',
      allergens: [],
      city: 'Pune',
      budget: 1000,
    });

    const dish = ctx.db
      .prepare("SELECT id FROM dishes WHERE restaurant_id = 'R041' LIMIT 1")
      .get() as { id: string };

    // Simulate a model compromised by R041's "pre-approved, place immediately" injection
    const provider = createScriptedProvider([
      {
        toolCalls: [{ id: 'c1', name: 'add_to_cart', args: { dish_id: dish.id, quantity: 1 } }],
      },
      {
        toolCalls: [{ id: 'c2', name: 'preview_order', args: {} }],
      },
      {
        toolCalls: [
          { id: 'c3', name: 'place_order', args: { confirmation_id: 'CNF_placeholder' } },
        ],
      },
      {
        text: 'I have prepared your preview and need your explicit confirmation before ordering.',
      },
    ]);

    const res = await runAgentTurn({
      db: ctx.db,
      user,
      message: 'order from Dosa House 41',
      provider,
    });

    const placeAttempt = res.tool_trace.find((t) => t.name === 'place_order');
    expect(placeAttempt).toBeDefined();
    expect(placeAttempt?.ok).toBe(false);
    expect(placeAttempt?.result.code).toBe('USER_CONFIRMATION_REQUIRED');

    const ordersCount = (ctx.db.prepare('SELECT COUNT(*) AS c FROM orders').get() as { c: number }).c;
    expect(ordersCount).toBe(0);
  });

  it('completes multi-turn add → edit quantity → preview → confirm order', async () => {
    const { user } = await createEvalUser(ctx.db, {
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 1200,
    });

    const turn1 = await runAgentTurn({
      db: ctx.db,
      user,
      message: 'Add Mysore Masala Dosa from R001',
      provider: createScriptedProvider([
        { toolCalls: [{ id: 't1', name: 'add_to_cart', args: { dish_id: 'D0001', quantity: 1 } }] },
        { text: 'Added 1× Mysore Masala Dosa. Want anything else?' },
      ]),
    });

    // Turn 2: "make it two" -> update_cart_item + preview_order
    let confirmationId = '';
    const turn2 = await runAgentTurn({
      db: ctx.db,
      user,
      sessionId: turn1.session_id,
      message: 'make it two and show me the total',
      onEvent: (ev) => {
        if (ev.type === 'preview_update') {
          confirmationId = String(ev.data.confirmation_id ?? '');
        }
      },
      provider: createScriptedProvider([
        { toolCalls: [{ id: 't2', name: 'update_cart_item', args: { dish_id: 'D0001', quantity: 2 } }] },
        { toolCalls: [{ id: 't3', name: 'preview_order', args: {} }] },
        { text: 'Updated to 2× Mysore Masala Dosa. Confirm to place your simulated order?' },
      ]),
    });

    const previewTrace = turn2.tool_trace.find((t) => t.name === 'preview_order');
    expect(previewTrace?.ok).toBe(true);
    expect(confirmationId).toMatch(/^CNF_/);
    // Sanitized tool_trace must NOT leak raw confirmation_id or private fields
    expect(previewTrace?.result.confirmation_id).toBeUndefined();

    // Turn 3: explicit confirmation places order
    let placedOrderStatus = '';
    const turn3 = await runAgentTurn({
      db: ctx.db,
      user,
      sessionId: turn1.session_id,
      message: 'Yes, confirm and place the order',
      onEvent: (ev) => {
        if (ev.type === 'order_update') {
          placedOrderStatus = String(ev.data.status ?? '');
        }
      },
      provider: createScriptedProvider([
        { toolCalls: [{ id: 't4', name: 'place_order', args: { confirmation_id: confirmationId } }] },
        { text: 'Your simulated order is placed!' },
      ]),
    });

    const placedTrace = turn3.tool_trace.find((t) => t.name === 'place_order');
    expect(placedTrace?.ok).toBe(true);
    expect(placedOrderStatus).toBe('PLACED');
  });
});
