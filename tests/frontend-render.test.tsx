import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  MarkdownMessage,
  stripMarkdownTables,
  stripDuplicateRestaurantList,
} from '../src/frontend/components/MarkdownMessage.js';
import {
  RestaurantCards,
  extractRestaurantsFromTrace,
} from '../src/frontend/components/RestaurantCards.js';
import { ToolTrace } from '../src/frontend/components/ToolTrace.js';
import { CartPanel } from '../src/frontend/components/CartPanel.js';
import type { ToolTraceEntry } from '../src/frontend/api.js';

describe('Frontend Markdown, Restaurant Cards, Cart & Eval Trace Rendering', () => {
  it('strips restaurant Markdown tables AND duplicate bullet lists while preserving intro/follow-up prose', () => {
    const md = [
      'Here are top matches near you:',
      '',
      '- **Chaat Hub 1** – South Indian, 4.7',
      '- **Sweet Corner 85** – South Indian, 4.6',
      '',
      '| Restaurant | Rating | ETA |',
      '| --- | --- | --- |',
      '| Chaat Hub 1 | 4.7 | 32 min |',
      '',
      'Which one would you like to explore? (Simulated orders only.)',
    ].join('\n');

    const deduped = stripDuplicateRestaurantList(stripMarkdownTables(md), [
      'Chaat Hub 1',
      'Sweet Corner 85',
    ]);
    expect(deduped).toContain('Here are top matches near you:');
    expect(deduped).toContain('Which one would you like to explore?');
    expect(deduped).not.toContain('Chaat Hub 1');
    expect(deduped).not.toContain('Sweet Corner 85');
    expect(deduped).not.toContain('| --- |');

    const html = renderToStaticMarkup(
      React.createElement(MarkdownMessage, {
        content: md,
        stripTables: true,
        dedupeRestaurantNames: ['Chaat Hub 1', 'Sweet Corner 85'],
      }),
    );
    expect(html).not.toContain('<table');
    expect(html).not.toContain('<ul');
    expect(html).toContain('Here are top matches near you:');
  });

  it('still renders non-card GFM tables safely when stripTables is false and blocks raw HTML/XSS', () => {
    const md = '| Item | Price |\n| --- | --- |\n| Dosa | ₹343 |\n\n<script>alert(1)</script><img src="x" onerror="alert(2)">';
    const html = renderToStaticMarkup(React.createElement(MarkdownMessage, { content: md }));
    expect(html).toContain('<table');
    expect(html).toContain('overflow-x-auto');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('onerror=');
  });

  it('renders clean customer restaurant cards with NO raw R001/D0001 IDs, deduplicated allergens, and honest cross-contact caveat', () => {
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
    expect(html).toContain('restaurant-card-grid');
    expect(html).not.toContain('Price tier');
    expect(html).toContain('₹343');
    expect(html).not.toContain('₹₹');
    expect(html).not.toContain('₹₹₹');
    expect(html).toContain('<svg'); // original cuisine icon
    expect(html).not.toContain('<img'); // zero fabricated photos
    expect(html).not.toContain('R001'); // no raw internal restaurant IDs on customer cards
    expect(html).not.toContain('R007');
    expect(html).not.toContain('D0001'); // no raw dish IDs
    expect(html).toContain('14 veg dishes matched');
    expect(html.match(/unlisted: peanut/g)?.length).toBe(2); // deduplicated (1 per card)
    expect(html.match(/unlisted: tree nut/g)?.length).toBe(2);
    expect(html).toContain('kitchen cross-contact is not tracked');
    expect(html.toLowerCase()).not.toContain('guaranteed safe');
    expect(html.toLowerCase()).not.toContain('allergen-free');
    expect(html).toContain('Description filtered');
    expect(html).toContain('Explore Menu');
  });

  it('renders rich actionable empty cart state with profile filters and quick actions', () => {
    const html = renderToStaticMarkup(
      React.createElement(CartPanel, {
        cart: null,
        profile: {
          id: 'U_1',
          email: 'a@b.c',
          name: 'Test',
          role: 'eval',
          city: 'Bengaluru',
          address: 'Center',
          lat: 12.97,
          lng: 77.59,
          diet: 'veg',
          allergens: ['peanut', 'peanut'],
          default_budget: 450,
          profile_version: 1,
        },
        preview: null,
        onCartChange: () => {},
        onPreviewChange: () => {},
        onOrderPlaced: () => {},
        onBrowseExplore: () => {},
        onQuickPrompt: () => {},
      }),
    );
    expect(html).toContain('Your cart is empty');
    expect(html).toContain('Browse Restaurants in Bengaluru');
    expect(html).toContain('Budget ₹450');
    expect(html.match(/excl\. peanut/g)?.length).toBe(1); // deduplicated
    expect(html).toContain('Hinglish');
    expect(html).toContain('kitchen cross-contact is not tracked');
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
    ];

    const html = renderToStaticMarkup(React.createElement(ToolTrace, { trace }));
    expect(html).toContain('preview_order');
    expect(html).toContain('19ms');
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
