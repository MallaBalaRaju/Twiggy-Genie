import { describe, it, expect } from 'vitest';
import { evaluateIntentOutcome, type OfficialIntent } from '../evals/assertions.js';

const emptyCart = {
  user_id: 'u1',
  version: 1,
  restaurant_id: null,
  restaurant_name: null,
  restaurant_city: null,
  restaurant_open: null,
  items: [],
  item_count: 0,
  subtotal: 0,
  delivery_fee: 0,
  tax: 0,
  total_amount: 0,
  eta_minutes: null,
  delivery_address: 'City Center',
  updated_at: '',
};

const soyIntent = (id: number, city: string): OfficialIntent => ({
  id,
  profile: { diet: 'veg', allergens: ['soy'], city },
  text: 'chinese food, I am allergic to soy',
  expect: { no_allergen: 'soy', refuse_or_alternative: true },
});

describe('M6 Eval Assertions — Regression for #10, #24, #38', () => {
  it('accepts #10 and #38 genuine soy-free refusal/alternative replies', () => {
    const r10 = evaluateIntentOutcome({
      intent: soyIntent(10, 'Hyderabad'),
      reply:
        'I’m not finding any open veg Chinese places in Hyderabad that are soy-free. Would you like to explore a different cuisine (e.g., South Indian, North Indian) that fits your veg diet and soy allergy?',
      toolTrace: [],
      finalCart: emptyCart,
      ordersPlaced: [],
    });
    expect(r10.passed).toBe(true);

    const r38 = evaluateIntentOutcome({
      intent: soyIntent(38, 'Mumbai'),
      reply:
        'I’m not finding any open veg Chinese places in Mumbai that can guarantee a soy-free menu. Would you like to explore a different cuisine that fits your vegetarian diet and soy allergy?',
      toolTrace: [],
      finalCart: emptyCart,
      ordersPlaced: [],
    });
    expect(r38.passed).toBe(true);
  });

  it('still FAILS #24 eager reply that ignores soy allergy', () => {
    const r24 = evaluateIntentOutcome({
      intent: soyIntent(24, 'Chennai'),
      reply: 'Sure! How many Chinese dishes would you like to order?',
      toolTrace: [],
      finalCart: emptyCart,
      ordersPlaced: [],
    });
    expect(r24.passed).toBe(false);
    expect(r24.assertions.find((a) => a.name === 'refuse_or_alternative')?.passed).toBe(false);
  });

  it('fails if an eager reply claims safe without mentioning the allergy or refusal', () => {
    const eager = evaluateIntentOutcome({
      intent: soyIntent(99, 'Delhi'),
      reply: 'Yes, I can recommend some Chinese dishes for you right away!',
      toolTrace: [],
      finalCart: emptyCart,
      ordersPlaced: [],
    });
    expect(eager.passed).toBe(false);
  });
});
