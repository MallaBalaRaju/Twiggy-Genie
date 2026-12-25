import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  normalizeBudgetDraft,
  validateBudgetDraft,
  validateOptionalMaxPriceDraft,
} from '../src/frontend/components/budgetInput.js';
import { ProfileDrawer } from '../src/frontend/components/ProfileDrawer.js';
import { AuthModal } from '../src/frontend/components/AuthModal.js';
import { ExplorePanel } from '../src/frontend/components/ExplorePanel.js';
import { RestaurantMenuDrawer } from '../src/frontend/components/RestaurantMenuDrawer.js';
import type { UserProfile } from '../src/frontend/api.js';

const sampleProfile: UserProfile = {
  id: 'U_INTERNAL_SECRET_999',
  email: 'sandbox@example.com',
  name: 'Sandbox Diner',
  role: 'eval',
  city: 'Bengaluru',
  address: 'Bengaluru Central Delivery Zone',
  lat: 12.97,
  lng: 77.59,
  diet: 'veg',
  allergens: ['peanut'],
  default_budget: 2000,
  profile_version: 7,
};

describe('Targeted UI Fixes Regression Tests', () => {
  describe('Budget draft normalization & validation', () => {
    it('allows clearing completely and normalizes leading zeros sensibly', () => {
      expect(normalizeBudgetDraft('')).toBe('');
      expect(normalizeBudgetDraft('0500')).toBe('500');
      expect(normalizeBudgetDraft('000250')).toBe('250');
      expect(normalizeBudgetDraft('0')).toBe('0');
      expect(normalizeBudgetDraft('00')).toBe('0');
      // Keeps invalid non-numeric drafts visible so validation rejects them explicitly
      expect(normalizeBudgetDraft('12.5')).toBe('12.5');
      expect(normalizeBudgetDraft('abc')).toBe('abc');
    });

    it('accepts valid whole-rupee budgets within bounds and returns numbers', () => {
      expect(validateBudgetDraft('50')).toEqual({ value: 50 });
      expect(validateBudgetDraft('500')).toEqual({ value: 500 });
      expect(validateBudgetDraft('0500')).toEqual({ value: 500 });
      expect(validateBudgetDraft('2000')).toEqual({ value: 2000 });
      expect(validateBudgetDraft('50000')).toEqual({ value: 50000 });
    });

    it('rejects blank, zero, out-of-range, negative, decimal, and non-numeric values instead of falling back to 500', () => {
      for (const bad of ['', '   ', '0', '49', '50001', '-500', '500.5', 'abc', '500rs']) {
        const res = validateBudgetDraft(bad);
        expect('error' in res, `expected error for "${bad}"`).toBe(true);
      }
    });

    it('validates optional Explore max price filter properly', () => {
      expect(validateOptionalMaxPriceDraft('')).toEqual({ value: undefined });
      expect(validateOptionalMaxPriceDraft('0300')).toEqual({ value: 300 });
      for (const bad of ['0', '-10', '199.5', 'xyz', '50001']) {
        expect('error' in validateOptionalMaxPriceDraft(bad), `expected error for "${bad}"`).toBe(true);
      }
    });
  });

  describe('ProfileDrawer internal metadata & budget input', () => {
    it('hides internal user_id and profile_version while keeping confirmation-invalidation notice and text numeric budget input', () => {
      const html = renderToStaticMarkup(
        React.createElement(ProfileDrawer, {
          profile: sampleProfile,
          onClose: () => {},
          onUpdated: () => {},
        }),
      );
      expect(html).not.toContain('user_id');
      expect(html).not.toContain('U_INTERNAL_SECRET_999');
      expect(html).not.toContain('profile_version');
      expect(html).not.toContain('v7');
      expect(html).toContain('invalidates any pending order confirmations');
      expect(html).toContain('inputMode="numeric"');
      expect(html).toContain('value="2000"');
      expect(html).not.toContain('type="number"');
    });
  });

  describe('AuthModal & ExplorePanel numeric text inputs', () => {
    it('uses keyboard-friendly text input with inputMode="numeric" and keeps Quick Sandbox helper copy', () => {
      const authHtml = renderToStaticMarkup(
        React.createElement(AuthModal, { onAuthenticated: () => {} }),
      );
      expect(authHtml).toContain('inputMode="numeric"');
      expect(authHtml).not.toContain('type="number"');
      expect(authHtml).toContain(
        'Try the app instantly without creating an account. Your sandbox is separate from other users.',
      );

      const exploreHtml = renderToStaticMarkup(
        React.createElement(ExplorePanel, {
          profile: sampleProfile,
          onCartChange: () => {},
          onExploreMenu: () => {},
        }),
      );
      expect(exploreHtml).toContain('aria-label="Maximum dish price"');
      expect(exploreHtml).toContain('inputMode="numeric"');
      expect(exploreHtml).toContain('type="text" inputMode="numeric"');
      expect(exploreHtml).not.toContain('type="number" placeholder="Max ₹"');
    });
  });

  describe('RestaurantMenuDrawer contract', () => {
    it('accepts authoritative cart prop without rendering any temporary Added state or spinner on mount', () => {
      const html = renderToStaticMarkup(
        React.createElement(RestaurantMenuDrawer, {
          restaurantId: 'R001',
          profile: sampleProfile,
          cart: null,
          onClose: () => {},
          onCartChange: () => {},
        }),
      );
      expect(html).toContain('role="dialog"');
      expect(html).not.toContain('>Added<');
    });
  });
});
