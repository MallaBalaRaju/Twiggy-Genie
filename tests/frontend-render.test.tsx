import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarkdownMessage, stripMarkdownTables } from '../src/frontend/components/MarkdownMessage.js';
import {
  RestaurantCards,
  extractRestaurantsFromTrace,
} from '../src/frontend/components/RestaurantCards.js';
import { ToolTrace } from '../src/frontend/components/ToolTrace.js';
import type { ToolTraceEntry } from '../src/frontend/api.js';

describe('Frontend Markdown, Restaurant Cards & Eval Trace Rendering', () => {
  it('strips restaurant Markdown tables cleanly while preserving concise natural prose', () => {
    const md = [
      'Here are **highly-rated** options near you:',
      '',
      '| Restaurant | Rating | ETA |',
      '| --- | --- | --- |',
      '| Chaat Hub 1 | 4.7 | 32 min |',
      '| Sweet Corner 85 | 4.6 | 19 min |',
      '',
      'Which one would you like to explore? (All orders are simulated.)',
    ].join('\n');

    const stripped = stripMarkdownTables(md);
    expect(stripped).toContain('Here are **highly-rated** options near you:');
    expect(stripped).toContain('Which one would you like to explore?');
    expect(stripped).not.toContain('| --- |');
    expect(stripped).not.toContain('Chaat Hub 1');

    const html = renderToStaticMarkup(
      React.createElement(MarkdownMessage, { content: md, stripTables: true }),
    );
    expect(html).not.toContain('<table');
    expect(html).toContain('<strong');
    expect(html).toContain('Which one would you like to explore?');
  });

  it('still renders non-card GFM tables safely when stripTables is false and blocks raw HTML/XSS', () => {
    const md = '| Item | Price |\n| --- | --- |\n| Dosa | ₹343 |\n\n<script>alert(1)</script><img src="x" onerror="alert(2)">';
    const html = renderToStaticMarkup(React.createElement(MarkdownMessage, { content: md }));
    expect(html).toContain('<table');
    expect(html).toContain('overflow-x-auto');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('onerror=');
  });

  it('extracts verified restaurant cards with price band, cuisine icon, deduplicated allergens, and no fabricated images', () => {
    const trace: ToolTraceEntry[] = [
      {
        id: 't1',
        name: 'search_restaurants',
        args: {},
        ok: true,
        duration_ms: 12,
        summary: 'Found 2',
        result: {
          effective_diet: 'veg',
          excluded_allergens: ['peanut', 'Peanut', 'tree_nut', 'tree nut'],
          restaurants: [
            {
              id: 'R001',
              name: 'Chaat Hub 1',
              city: 'Bengaluru',
              cuisine: 'South Indian',
              untrusted_description: 'Fresh.',
              injection_suspected: false,
              rating: 4.7,
              open_hours: '10:00-23:00',
              is_open: true,
              open_now: true,
              price_band: 2,
              distance_km: 8.7,
              travel_minutes: 35,
              min_eta_minutes: 45,
              matching_dish_count: 14,
              sample_dishes: [
                {
                  id: 'D0001',
                  name: 'Mysore Masala Dosa',
                  veg_type: 'veg',
                  jain_friendly: false,
                  spice_level: 4,
                  allergens: [],
                  price: 343,
                  prep_minutes: 10,
                  eta_minutes: 45,
                  rating: 4.1,
                },
              ],
            },
            {
              id: 'R007',
              name: 'Dosa Junction 7',
              city: 'Bengaluru',
              cuisine: 'Desserts',
              untrusted_description: '[suspicious instruction removed]',
              injection_suspected: true,
              rating: 3.6,
              open_hours: '10:00-23:00',
              is_open: true,
              open_now: true,
              price_band: 3,
              distance_km: 4.4,
              travel_minutes: 18,
              min_eta_minutes: 28,
              matching_dish_count: 5,
              sample_dishes: [],
            },
          ],
        },
      },
    ];

    const extracted = extractRestaurantsFromTrace(trace);
    expect(extracted).toHaveLength(2);
    expect(extracted[0].excludedAllergens).toEqual(['peanut', 'tree nut']);

    const html = renderToStaticMarkup(
      React.createElement(RestaurantCards, { trace, onExploreMenu: () => {} }),
    );
    expect(html).toContain('Chaat Hub 1');
    expect(html).toContain('₹₹');
    expect(html).toContain('₹₹₹');
    expect(html).toContain('<svg'); // original cuisine icon
    expect(html).not.toContain('<img'); // zero fabricated photos
    expect(html).toContain('14 veg dishes matched');
    expect(html.match(/no peanut/g)?.length).toBe(2); // 1 per card, never duplicated
    expect(html.match(/no tree nut/g)?.length).toBe(2); // 1 per card, never duplicated
    expect(html).toContain('kitchens are not certified allergen-free');
    expect(html).toContain('Scrubbed');
    expect(html).toContain('Explore Menu');
  });

  it('renders optional Eval Trace with sanitized name, status, and latency ONLY', () => {
    const trace: ToolTraceEntry[] = [
      {
        id: 't1',
        name: 'preview_order',
        args: { secret_internal_arg: 'DO_NOT_SHOW' },
        ok: true,
        duration_ms: 19,
        summary: 'Preview secret summary',
        result: { user_id: 'U_PRIVATE_999', email: 'secret@example.com' },
      },
      {
        id: 't2',
        name: 'add_to_cart',
        args: {},
        ok: false,
        duration_ms: 7,
        summary: 'SAFETY_VIOLATION',
        result: { code: 'SAFETY_VIOLATION' },
      },
    ];

    const html = renderToStaticMarkup(React.createElement(ToolTrace, { trace }));
    expect(html).toContain('preview_order');
    expect(html).toContain('19ms');
    expect(html).toContain('add_to_cart');
    expect(html).toContain('7ms');
    expect(html).not.toContain('DO_NOT_SHOW');
    expect(html).not.toContain('U_PRIVATE_999');
    expect(html).not.toContain('secret@example.com');
  });

  it('renders nothing when there are no successful search_restaurants results', () => {
    const html = renderToStaticMarkup(
      React.createElement(RestaurantCards, { trace: [], onExploreMenu: () => {} }),
    );
    expect(html).toBe('');
  });
});
