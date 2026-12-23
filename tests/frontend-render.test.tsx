import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarkdownMessage } from '../src/frontend/components/MarkdownMessage.js';
import {
  RestaurantCards,
  extractRestaurantsFromTrace,
} from '../src/frontend/components/RestaurantCards.js';
import type { ToolTraceEntry } from '../src/frontend/api.js';

describe('Frontend Markdown & Restaurant Card Rendering', () => {
  it('renders GFM tables, bold text, and lists cleanly without raw pipe syntax', () => {
    const md = [
      'Here are **highly-rated** matches:',
      '',
      '| Restaurant | Rating | ETA |',
      '| --- | --- | --- |',
      '| **Chaat Hub 1** | 4.7 | 32 min |',
      '| **Sweet Corner 85** | 4.6 | 19 min |',
      '',
      '- Orders are **simulated**',
      '- Confirm before placing',
    ].join('\n');

    const html = renderToStaticMarkup(React.createElement(MarkdownMessage, { content: md }));
    expect(html).toContain('<table');
    expect(html).toContain('<thead');
    expect(html).toContain('<th');
    expect(html).toContain('<td');
    expect(html).toContain('overflow-x-auto');
    expect(html).toContain('<strong');
    expect(html).toContain('Chaat Hub 1');
    expect(html).toContain('<ul');
    expect(html).toContain('<li');
    expect(html).not.toContain('**Chaat Hub 1**');
    expect(html).not.toContain('| --- |');
  });

  it('strips raw HTML / XSS payloads and handles partial streaming markdown', () => {
    const xss = 'Safe text <script>alert(1)</script> <img src="x" onerror="alert(2)"> **bold**';
    const html = renderToStaticMarkup(React.createElement(MarkdownMessage, { content: xss }));
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('onerror=');
    expect(html).toContain('<strong');

    const partial = '| Restaurant | Rating |\n| --- |';
    const partialHtml = renderToStaticMarkup(
      React.createElement(MarkdownMessage, { content: partial }),
    );
    expect(partialHtml).toContain('Restaurant');
  });

  it('extracts deduplicated verified restaurants from search_restaurants trace and avoids overclaims', () => {
    const trace: ToolTraceEntry[] = [
      {
        id: 't1',
        name: 'search_restaurants',
        args: { min_rating: 4 },
        ok: true,
        duration_ms: 12,
        summary: 'Found 2',
        result: {
          effective_diet: 'veg',
          excluded_allergens: ['peanut'],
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
              distance_km: 4.4,
              travel_minutes: 18,
              min_eta_minutes: 28,
              matching_dish_count: 5,
              sample_dishes: [],
            },
            // Duplicate R001 should be deduplicated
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
              distance_km: 8.7,
              travel_minutes: 35,
              min_eta_minutes: 45,
              matching_dish_count: 14,
              sample_dishes: [],
            },
          ],
        },
      },
      {
        id: 't2',
        name: 'search_restaurants',
        args: {},
        ok: false,
        duration_ms: 2,
        summary: 'Error',
        result: { restaurants: [{ id: 'R999', name: 'Bad' }] },
      },
    ];

    const extracted = extractRestaurantsFromTrace(trace);
    expect(extracted).toHaveLength(2);
    expect(extracted.map((x) => x.restaurant.id)).toEqual(['R001', 'R007']);

    const html = renderToStaticMarkup(
      React.createElement(RestaurantCards, { trace, onExploreMenu: () => {} }),
    );
    expect(html).toContain('Chaat Hub 1');
    expect(html).toContain('South Indian');
    expect(html).toContain('4.7');
    expect(html).toContain('from 45 min');
    expect(html).toContain('14 veg dishes matched');
    expect(html).toContain('excl. peanut');
    expect(html).toContain('Scrubbed'); // R007 flagged
    expect(html).toContain('Explore Menu');
    expect(html).toContain('Mysore Masala Dosa');
    expect(html).toContain('₹343');
    // Must explicitly clarify kitchen-level scope and never claim restaurant is allergen-free
    expect(html).toContain('not entire kitchens');
    expect(html.toLowerCase()).not.toContain('allergen-free restaurant');
  });

  it('renders nothing when there are no successful search_restaurants results', () => {
    const html = renderToStaticMarkup(
      React.createElement(RestaurantCards, { trace: [], onExploreMenu: () => {} }),
    );
    expect(html).toBe('');
  });
});
