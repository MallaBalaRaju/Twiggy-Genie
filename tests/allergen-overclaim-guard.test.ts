import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { sanitizeAllergenOverclaims } from '../src/shared/safetyCopy.js';
import { MarkdownMessage } from '../src/frontend/components/MarkdownMessage.js';
import { runAgentTurn } from '../src/agent/orchestrator.js';
import { createEvalUser } from '../src/auth/authService.js';
import { createTestContext, type TestContext } from './helpers.js';
import type { LlmProvider } from '../src/agent/provider.js';

describe('Deterministic Allergen & Kitchen-Safety Overclaim Guard', () => {
  let ctx: TestContext;

  beforeEach(() => {
    ctx = createTestContext();
  });

  afterEach(() => {
    ctx.cleanup();
  });

  it('rewrites observed "all safe from peanuts." and similar misleading assurances', () => {
    const cases = [
      'Here are top veg spots near you — all safe from peanuts.',
      'These dishes are all safe for your peanut allergy!',
      'This restaurant has a 100% allergen-free menu.',
      'Everything here is guaranteed safe and free from dairy.',
      'Certified allergen-free kitchen ready to deliver.',
    ];

    for (const input of cases) {
      const res = sanitizeAllergenOverclaims(input);
      expect(res.modified).toBe(true);
      expect(res.text.toLowerCase()).not.toContain('all safe from');
      expect(res.text.toLowerCase()).not.toContain('safe for your');
      expect(res.text.toLowerCase()).not.toContain('100% allergen-free');
      expect(res.text.toLowerCase()).not.toContain('guaranteed safe');
      expect(res.text.toLowerCase()).not.toContain('certified allergen-free');
      expect(res.text.toLowerCase()).toContain('cross-contact');
    }
  });

  it('leaves honest, neutral replies untouched', () => {
    const clean =
      'These dishes match your veg profile and do not list peanuts; kitchen cross-contact is not tracked. (Simulated orders only.)';
    const res = sanitizeAllergenOverclaims(clean);
    expect(res.modified).toBe(false);
    expect(res.text).toBe(clean);
  });

  it('sanitizes previously saved messages when rendered through MarkdownMessage', () => {
    const html = renderToStaticMarkup(
      React.createElement(MarkdownMessage, {
        content: 'Top veg matches nearby — all safe from peanuts.',
      }),
    );
    expect(html.toLowerCase()).not.toContain('all safe from peanuts');
    expect(html.toLowerCase()).toContain('not listing peanuts');
    expect(html.toLowerCase()).toContain('cross-contact');
  });

  it('sanitizes fresh LLM replies before storing in chat_messages and returning done payload', async () => {
    const { user } = await createEvalUser(ctx.db, {
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 500,
    });
    const overclaimingProvider: LlmProvider = {
      name: 'groq',
      model: 'mock-overclaim',
      async generate({ onTextDelta }) {
        const text = 'Here are matches, all safe from peanuts.';
        onTextDelta?.(text);
        return {
          text,
          toolCalls: [],
          usage: { inputTokens: 20, outputTokens: 10 },
          provider: 'groq',
          model: 'mock-overclaim',
        };
      },
    };

    const turn = await runAgentTurn({
      db: ctx.db,
      user,
      message: 'Find veg food',
      provider: overclaimingProvider,
    });

    expect(turn.reply.toLowerCase()).not.toContain('all safe from peanuts');
    expect(turn.reply.toLowerCase()).toContain('not listing peanuts');
    expect(turn.reply.toLowerCase()).toContain('cross-contact');

    const saved = ctx.db
      .prepare("SELECT content FROM chat_messages WHERE session_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1")
      .get(turn.session_id) as { content: string };
    expect(saved.content).toBe(turn.reply);
  });
});
