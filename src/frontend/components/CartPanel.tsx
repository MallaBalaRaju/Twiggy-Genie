import React, { useState } from 'react';
import { Minus, Plus, ShoppingBag, Trash2, AlertTriangle, Clock, MapPin, ShieldAlert, CheckCircle2 } from 'lucide-react';
import { api, ApiClientError, type CartView, type OrderPreview, type OrderRecord, type UserProfile } from '../api';

interface Props {
  cart: CartView | null;
  profile: UserProfile;
  preview: OrderPreview | null;
  onCartChange: (cart: CartView) => void;
  onPreviewChange: (preview: OrderPreview | null) => void;
  onOrderPlaced: (order: OrderRecord) => void;
}

export function CartPanel({ cart, profile, preview, onCartChange, onPreviewChange, onOrderPlaced }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [budgetOverrideNeeded, setBudgetOverrideNeeded] = useState(false);
  const [highValueChecked, setHighValueChecked] = useState(false);

  const items = cart?.items ?? [];
  const total = cart?.total_amount ?? 0;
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
    return (
      <div className="h-full flex flex-col items-center justify-center text-center p-8 text-ink-muted">
        <div className="w-14 h-14 rounded-2xl bg-cream border border-stone-line flex items-center justify-center mb-3">
          <ShoppingBag className="w-6 h-6" />
        </div>
        <p className="font-semibold text-ink text-sm">Your cart is empty</p>
        <p className="text-xs mt-1 max-w-[240px]">
          Ask Genie for something spicy, Jain, or under ₹300 — or browse the Explore tab to add safe dishes.
        </p>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      <div className="flex-1 overflow-y-auto p-4 space-y-3 scrollbar-thin">
        {/* Restaurant header */}
        <div className="bg-cream rounded-2xl p-3.5 border border-stone-line">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-bold text-sm">{cart?.restaurant_name}</div>
              <div className="text-xs text-ink-muted flex items-center gap-3 mt-1">
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" /> {cart?.eta_minutes} min ETA
                </span>
                <span className="font-mono text-[11px]">{cart?.restaurant_id}</span>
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
              className="text-xs text-ink-muted hover:text-red-700 inline-flex items-center gap-1"
            >
              <Trash2 className="w-3.5 h-3.5" /> Clear
            </button>
          </div>
          <div className="mt-2 pt-2 border-t border-stone-line/80 text-xs text-ink-muted flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{cart?.delivery_address}</span>
          </div>
        </div>

        {/* Items */}
        <div className="space-y-2">
          {items.map((it) => (
            <div
              key={it.dish_id}
              className="bg-white rounded-2xl p-3 border border-stone-line flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      it.veg_type === 'veg'
                        ? 'bg-cardamom'
                        : it.veg_type === 'egg'
                          ? 'bg-amber-500'
                          : 'bg-red-600'
                    }`}
                  />
                  <span className="font-semibold text-sm truncate">{it.dish_name}</span>
                </div>
                <div className="text-[11px] text-ink-muted mt-0.5 font-mono">
                  {it.dish_id} · ₹{it.unit_price} each{it.jain_friendly ? ' · Jain' : ''}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="inline-flex items-center rounded-xl border border-stone-line bg-cream">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => mutateQty(it.dish_id, it.quantity - 1)}
                    aria-label={`Decrease quantity of ${it.dish_name}`}
                    className="p-1.5 hover:bg-cream-deep rounded-l-xl"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-2.5 text-xs font-mono font-semibold">{it.quantity}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => mutateQty(it.dish_id, it.quantity + 1)}
                    aria-label={`Increase quantity of ${it.dish_name}`}
                    className="p-1.5 hover:bg-cream-deep rounded-r-xl"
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

        {/* Budget bar */}
        <div className="bg-white rounded-2xl p-3.5 border border-stone-line space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-ink-muted">Budget check</span>
            <span className={`font-mono font-semibold ${overBudget ? 'text-amber-700' : 'text-cardamom'}`}>
              ₹{total.toFixed(2)} / ₹{profile.default_budget}
            </span>
          </div>
          <div className="h-2 rounded-full bg-cream overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${overBudget ? 'bg-amber-500' : 'bg-cardamom'}`}
              style={{ width: `${budgetPct}%` }}
            />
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
              <CheckCircle2 className="w-4 h-4" />
              Ready to Confirm (Simulated)
            </div>
            <div className="font-mono text-[11px] bg-white/80 rounded-lg px-2.5 py-1.5 border border-spice/20">
              confirmation_id: {preview.confirmation_id}
            </div>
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
              className="w-full py-2.5 rounded-xl bg-spice hover:bg-spice-dark text-white font-bold text-sm disabled:opacity-50"
            >
              {busy ? 'Placing...' : `Confirm & Place Simulated Order · ₹${preview.total_amount.toFixed(2)}`}
            </button>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <div>{error}</div>
              {budgetOverrideNeeded && (
                <button
                  type="button"
                  onClick={() => requestPreview(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-700 text-white font-semibold hover:bg-amber-800"
                >
                  <ShieldAlert className="w-3.5 h-3.5" /> Approve Exceeding Budget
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
            className="w-full py-3 rounded-xl bg-[#1F1A17] hover:bg-black text-white font-semibold text-sm disabled:opacity-60"
          >
            {busy ? 'Validating guardrails...' : 'Preview Order to Confirm'}
          </button>
        </div>
      )}
    </div>
  );
}
