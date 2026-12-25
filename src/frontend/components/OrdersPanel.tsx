import React, { useEffect, useState } from 'react';
import { PackageCheck, Radio, Star, XCircle } from 'lucide-react';
import { api, subscribeOrderStream, type OrderRecord, type UserPreferences } from '../api';

const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;

interface Props {
  orders: OrderRecord[];
  preferences: UserPreferences | null;
  onOrdersChange: (orders: OrderRecord[]) => void;
}

export function OrdersPanel({ orders, preferences, onOrdersChange }: Props) {
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // G3: Subscribe to SSE live status updates for active non-terminal orders
  const activeIds = orders
    .filter((o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED')
    .map((o) => o.order_id)
    .join(',');

  useEffect(() => {
    if (!activeIds) return;
    const unsubs = activeIds.split(',').map((id) =>
      subscribeOrderStream(id, (updated) => {
        onOrdersChange(
          orders.map((existing) => (existing.order_id === updated.order_id ? updated : existing)),
        );
      }),
    );
    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [activeIds]);

  async function handleCancel(orderId: string) {
    setCancellingId(orderId);
    setError(null);
    try {
      const updated = await api.cancelOrder(orderId);
      onOrdersChange(orders.map((o) => (o.order_id === updated.order_id ? updated : o)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cannot cancel order.');
    } finally {
      setCancellingId(null);
    }
  }

  return (
    <div className="h-full overflow-y-auto p-4 space-y-4 scrollbar-thin">
      {error && (
        <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
          {error}
        </div>
      )}

      {/* G2: Past order preference memory */}
      {preferences && preferences.total_orders > 0 && (
        <div className="bg-cream rounded-2xl p-3.5 border border-stone-line space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
            <Star className="w-3.5 h-3.5 text-spice" />
            Your Order Memory ({preferences.total_orders} past)
          </div>
          {preferences.favorite_dishes.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {preferences.favorite_dishes.map((d) => (
                <span
                  key={d.dish_id}
                  className="text-[11px] px-2.5 py-1 rounded-full bg-white border border-stone-line"
                >
                  {d.dish_name} ({d.times_ordered}×)
                </span>
              ))}
            </div>
          )}
          <p className="text-[10px] text-ink-muted">Convenience hint only — never overrides profile restrictions.</p>
        </div>
      )}

      {orders.length === 0 ? (
        <div className="text-center py-12 text-ink-muted">
          <PackageCheck className="w-10 h-10 mx-auto mb-2 opacity-60" />
          <p className="font-semibold text-sm text-ink">No simulated orders yet</p>
          <p className="text-xs mt-1">Once you confirm an order, track its live lifecycle right here.</p>
        </div>
      ) : (
        orders.map((order) => {
          const isCancelled = order.status === 'CANCELLED';
          const isActive = !isCancelled && order.status !== 'DELIVERED';
          const stageIdx = STAGES.indexOf(order.status as (typeof STAGES)[number]);
          const canCancel = order.status === 'PLACED' || order.status === 'ACCEPTED';

          return (
            <div key={order.order_id} className="bg-white rounded-2xl border border-stone-line p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-mono text-xs font-bold text-ink flex flex-wrap items-center gap-1.5 [overflow-wrap:anywhere]">
                    {order.order_id}
                    {isActive && (
                      <span className="inline-flex items-center gap-1 font-sans text-[10px] font-semibold px-2 py-0.5 rounded-full bg-cardamom-soft text-cardamom">
                        <Radio className="w-3 h-3 animate-pulse" /> Live
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-ink-muted mt-0.5">{order.restaurant_name}</div>
                </div>
                <span
                  className={`text-[11px] font-bold px-2.5 py-1 rounded-full ${
                    isCancelled
                      ? 'bg-red-50 text-red-700'
                      : order.status === 'DELIVERED'
                        ? 'bg-cardamom-soft text-cardamom'
                        : 'bg-spice-soft text-spice-dark'
                  }`}
                >
                  {order.status.replace(/_/g, ' ')}
                </span>
              </div>

              {!isCancelled && (
                <div className="flex items-center gap-1">
                  {STAGES.map((st, idx) => (
                    <div
                      key={st}
                      title={st}
                      className={`h-1.5 flex-1 rounded-full transition-colors ${
                        idx <= stageIdx ? 'bg-cardamom' : 'bg-cream-deep'
                      }`}
                    />
                  ))}
                </div>
              )}

              <div className="text-xs space-y-1 text-ink-muted">
                {order.items.map((it) => (
                  <div key={it.dish_id} className="flex justify-between gap-2">
                    <span>{it.quantity}× {it.dish_name}</span>
                    <span className="font-mono">₹{it.line_total}</span>
                  </div>
                ))}
                <div className="flex justify-between font-bold text-ink pt-1.5 border-t border-stone-line">
                  <span>Total (Simulated)</span>
                  <span className="font-mono">₹{order.total_amount.toFixed(2)}</span>
                </div>
              </div>

              <div className="text-[11px] text-ink-muted space-y-1 pt-1">
                {order.timeline.map((ev, i) => (
                  <div key={i} className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-semibold text-ink">{ev.status}</span>
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{ev.note}</span>
                    <span className="font-mono text-[10px]">
                      {new Date(ev.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                    </span>
                  </div>
                ))}
              </div>

              {canCancel && (
                <button
                  type="button"
                  disabled={cancellingId === order.order_id}
                  onClick={() => handleCancel(order.order_id)}
                  className="w-full py-2 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  {cancellingId === order.order_id ? 'Cancelling...' : 'Cancel Order'}
                </button>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
