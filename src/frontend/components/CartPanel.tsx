import React, { useState } from 'react';
import {
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
  AlertTriangle,
  Clock,
  MapPin,
  ShieldAlert,
  CheckCircle2,
  Compass,
  Sparkles,
  User,
} from 'lucide-react';
import { api, ApiClientError, type CartView, type OrderPreview, type OrderRecord, type UserProfile } from '../api';

interface Props {
  cart: CartView | null;
  profile: UserProfile;
  preview: OrderPreview | null;
  onCartChange: (cart: CartView) => void;
  onPreviewChange: (preview: OrderPreview | null) => void;
  onOrderPlaced: (order: OrderRecord) => void;
  onBrowseExplore?: () => void;
  onQuickPrompt?: (prompt: string) => void;
}

export function CartPanel({
  cart,
  profile,
  preview,
  onCartChange,
  onPreviewChange,
  onOrderPlaced,
  onBrowseExplore,
  onQuickPrompt,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [budgetOverrideNeeded, setBudgetOverrideNeeded] = useState(false);
  const [highValueChecked, setHighValueChecked] = useState(false);

  const items = cart?.items ?? [];
  const total = cart?.total_amount ?? 0;
  const budgetRemaining = profile.default_budget - total;
  const budgetPct = Math.min(100, Math.round((total / Math.max(1, profile.default_budget)) * 100));
  const overBudget = total > profile.default_budget;

  async function mutateQty(dishId: string, qty: number) {
    setBusy(true);
    setError(null);
    setBudgetOverrideNeeded(false);
    setHighValueChecked(false);
    try {
      const updated = qty <= 0 ? await api.removeCartItem(dishId) : await api.updateCartItem(dishId, qty);
      onCartChange(updated);
      onPreviewChange(null); // cart edit invalidates pending confirmation
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update cart.');
    } finally {
      setBusy(false);
    }
  }

  async function requestPreview(budgetOverride = false) {
    setBusy(true);
    setError(null);
    setHighValueChecked(false);
    try {
      const prev = await api.previewOrder({ budget_override_acknowledged: budgetOverride });
      onPreviewChange(prev);
      setBudgetOverrideNeeded(false);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'BUDGET_EXCEEDED') {
        setBudgetOverrideNeeded(true);
      }
      setError(err instanceof Error ? err.message : 'Preview failed.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmPlaceOrder() {
    if (!preview) return;
    if (preview.requires_high_value_ack && !highValueChecked) {
      setError('Please check the high-value (>₹2,000) acknowledgement box before placing this order.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const order = await api.placeOrder(
        preview.confirmation_id,
        preview.requires_high_value_ack ? highValueChecked : false,
      );
      onOrderPlaced(order);
      onPreviewChange(null);
      setHighValueChecked(false);
      const refreshed = await api.getCart();
      onCartChange(refreshed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not place order.');
    } finally {
      setBusy(false);
    }
  }

  if (items.length === 0) {
    const dedupAllergens = Array.from(
      new Set(profile.allergens.map((a) => a.trim().toLowerCase().replace(/_/g, ' '))),
    );
    return (
      <div className="h-full overflow-y-auto p-5 flex flex-col justify-center gap-4 scrollbar-thin">
        <div className="text-center space-y-2">
          <div className="w-13 h-13 rounded-2xl bg-spice-soft border border-spice/15 text-spice flex items-center justify-center mx-auto">
            <ShoppingBag className="w-6 h-6" aria-hidden="true" />
          </div>
          <h3 className="font-bold text-ink text-base">Your cart is empty</h3>
          <p className="text-xs text-ink-muted leading-relaxed max-w-[260px] mx-auto">
            Pick dishes that match your profile from Explore, or ask Genie to find something fast and within budget.
          </p>
        </div>

        {/* Active profile & budget snapshot */}
        <div className="rounded-2xl bg-cream border border-stone-line p-3.5 text-xs space-y-1.5">
          <div className="flex items-center gap-1.5 font-semibold text-ink">
            <User className="w-3.5 h-3.5 text-spice" aria-hidden="true" />
            Active profile filters
          </div>
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            <span className="px-2 py-0.5 rounded-full bg-white border border-stone-line font-medium text-ink">
              {profile.city}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-cardamom-soft text-cardamom font-semibold capitalize">
              {profile.diet}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-white border border-stone-line font-mono text-ink">
              Budget ₹{profile.default_budget}
            </span>
            {dedupAllergens.map((a) => (
              <span
                key={a}
                className="px-2 py-0.5 rounded-full bg-red-50 border border-red-200 text-red-700 font-medium"
              >
                excl. {a}
              </span>
            ))}
          </div>
          <p className="text-[10.5px] text-ink-muted pt-1">
            Filters match dataset dish labels only; kitchen cross-contact is not tracked.
          </p>
        </div>

        {/* Actionable quick starts */}
        <div className="space-y-2">
          {onBrowseExplore && (
            <button
              type="button"
              onClick={onBrowseExplore}
              className="w-full py-2.5 px-4 rounded-xl bg-spice hover:bg-spice-dark text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spice/40"
            >
              <Compass className="w-4 h-4" aria-hidden="true" />
              Browse Restaurants in {profile.city}
            </button>
          )}
          {onQuickPrompt && (
            <div className="grid grid-cols-1 gap-1.5">
              <button
                type="button"
                onClick={() => onQuickPrompt(`Suggest something tasty under ₹${Math.min(350, profile.default_budget)}`)}
                className="w-full py-2 px-3 rounded-xl bg-white hover:bg-cream border border-stone-line text-xs font-medium text-ink inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5 text-spice" aria-hidden="true" />
                Ask Genie for a pick under ₹{Math.min(350, profile.default_budget)}
              </button>
              <button
                type="button"
                onClick={() => onQuickPrompt('Kuch spicy aur quick batao under ₹300')}
                className="w-full py-2 px-3 rounded-xl bg-white hover:bg-cream border border-stone-line text-xs font-medium text-ink-muted hover:text-ink transition-colors"
              >
                Try Hinglish: “Kuch spicy aur quick batao under ₹300”
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      <div className="flex-1 overflow-y-auto p-4 space-y-3 scrollbar-thin">
        {/* Restaurant header (no internal ID shown) */}
        <div className="bg-cream rounded-2xl p-3.5 border border-stone-line">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1 basis-28">
              <div className="font-bold text-sm [overflow-wrap:anywhere]">{cart?.restaurant_name}</div>
              <div className="text-xs text-ink-muted flex items-center gap-1.5 mt-1">
                <Clock className="w-3.5 h-3.5 text-spice" aria-hidden="true" />
                <span>Est. {cart?.eta_minutes} min delivery</span>
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  onCartChange(await api.clearCart());
                  onPreviewChange(null);
                } finally {
                  setBusy(false);
                }
              }}
              className="text-xs text-ink-muted hover:text-red-700 inline-flex items-center gap-1 shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" /> Clear
            </button>
          </div>
          <div className="mt-2 pt-2 border-t border-stone-line/80 text-xs text-ink-muted flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{cart?.delivery_address}</span>
          </div>
        </div>

        {/* Items (no raw dish IDs) */}
        <div className="space-y-2">
          {items.map((it) => (
            <div
              key={it.dish_id}
              className="bg-white rounded-2xl p-3 border border-stone-line flex flex-wrap items-center justify-between gap-3"
            >
              <div className="min-w-0 flex-1 basis-28">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      it.veg_type === 'veg'
                        ? 'bg-cardamom'
                        : it.veg_type === 'egg'
                          ? 'bg-amber-500'
                          : 'bg-red-600'
                    }`}
                    aria-label={it.veg_type}
                  />
                  <span className="font-semibold text-sm [overflow-wrap:anywhere]">{it.dish_name}</span>
                </div>
                <div className="text-[11px] text-ink-muted mt-0.5">
                  ₹{it.unit_price} each{it.jain_friendly ? ' · Jain' : ''}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <div className="inline-flex items-center rounded-xl border border-stone-line bg-cream">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => mutateQty(it.dish_id, it.quantity - 1)}
                    aria-label={`Decrease quantity of ${it.dish_name}`}
                    className="p-1.5 hover:bg-cream-deep rounded-l-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spice/40"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-2.5 text-xs font-mono font-semibold">{it.quantity}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => mutateQty(it.dish_id, it.quantity + 1)}
                    aria-label={`Increase quantity of ${it.dish_name}`}
                    className="p-1.5 hover:bg-cream-deep rounded-r-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spice/40"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
                <span className="font-mono font-semibold text-sm w-14 text-right">
                  ₹{it.line_total}
                </span>
              </div>
            </div>
          ))}
        </div>

        {/* Budget bar with clear remaining amount */}
        <div className="bg-white rounded-2xl p-3.5 border border-stone-line space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-ink-muted">Budget</span>
            <span className={`font-mono font-semibold ${overBudget ? 'text-amber-700' : 'text-cardamom'}`}>
              {overBudget
                ? `₹${Math.abs(budgetRemaining).toFixed(2)} over`
                : `₹${budgetRemaining.toFixed(2)} left`}
            </span>
          </div>
          <div className="h-2 rounded-full bg-cream overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${overBudget ? 'bg-amber-500' : 'bg-cardamom'}`}
              style={{ width: `${budgetPct}%` }}
            />
          </div>
          <div className="text-[10.5px] text-ink-muted font-mono flex justify-between">
            <span>₹{total.toFixed(2)} total</span>
            <span>₹{profile.default_budget} limit</span>
          </div>
        </div>

        {/* Bill breakdown */}
        <div className="bg-white rounded-2xl p-3.5 border border-stone-line text-xs space-y-1.5">
          <div className="flex justify-between text-ink-muted">
            <span>Subtotal</span>
            <span className="font-mono">₹{cart?.subtotal.toFixed(2)}</span>
          </div>
          <div className="flex justify-between text-ink-muted">
            <span>Delivery fee</span>
            <span className="font-mono">₹{cart?.delivery_fee.toFixed(2)}</span>
          </div>
          <div className="flex justify-between text-ink-muted">
            <span>Taxes (5% GST)</span>
            <span className="font-mono">₹{cart?.tax.toFixed(2)}</span>
          </div>
          <div className="flex justify-between font-bold text-sm text-ink pt-2 border-t border-stone-line">
            <span>Total (Simulated)</span>
            <span className="font-mono">₹{total.toFixed(2)}</span>
          </div>
        </div>

        {/* Active Confirmation Preview Card */}
        {preview && (
          <div className="rounded-2xl border-2 border-spice bg-spice-soft/50 p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-spice-dark uppercase tracking-wide">
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              Confirm Simulated Order
            </div>
            <p className="text-xs text-ink-muted leading-relaxed">
              Review your items, ₹{preview.total_amount.toFixed(2)} total, delivery address, and ~{preview.eta_minutes} min ETA. No real payment is charged.
            </p>
            {preview.requires_high_value_ack && (
              <label className="flex items-start gap-2.5 bg-amber-50 border border-amber-300 rounded-xl p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={highValueChecked}
                  onChange={(e) => setHighValueChecked(e.target.checked)}
                  className="mt-0.5 accent-amber-700"
                />
                <span className="text-xs text-amber-900 leading-snug">
                  <strong>High-value confirmation (&gt; ₹{preview.high_value_threshold}):</strong> I explicitly acknowledge placing this simulated order for <strong>₹{preview.total_amount.toFixed(2)}</strong>.
                </span>
              </label>
            )}
            <button
              type="button"
              disabled={busy || (preview.requires_high_value_ack && !highValueChecked)}
              onClick={confirmPlaceOrder}
              className="w-full py-2.5 rounded-xl bg-spice hover:bg-spice-dark text-white font-bold text-sm disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spice/40"
            >
              {busy ? 'Placing...' : `Confirm & Place Order · ₹${preview.total_amount.toFixed(2)}`}
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1.5">
              <div>{error}</div>
              {budgetOverrideNeeded && (
                <button
                  type="button"
                  onClick={() => requestPreview(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-700 text-white font-semibold hover:bg-amber-800"
                >
                  <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" /> Approve Exceeding Budget
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {!preview && (
        <div className="p-4 border-t border-stone-line bg-white">
          <button
            type="button"
            disabled={busy}
            onClick={() => requestPreview(false)}
            className="w-full py-3 rounded-xl bg-[#1F1A17] hover:bg-black text-white font-semibold text-sm disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spice/40"
          >
            {busy ? 'Checking cart...' : 'Preview Order to Confirm'}
          </button>
        </div>
      )}
    </div>
  );
}
