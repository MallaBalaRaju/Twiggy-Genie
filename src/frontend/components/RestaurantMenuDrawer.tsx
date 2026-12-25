import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  Minus,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Star,
  X,
} from 'lucide-react';
import {
  api,
  ApiClientError,
  type CartView,
  type RestaurantSearchItem,
  type UserProfile,
} from '../api';
import { DEFAULT_MAX_ITEM_QUANTITY } from '../../shared/constants';

const PAGE_SIZE = 10;

interface Props {
  restaurantId: string;
  profile: UserProfile;
  cart: CartView | null;
  onClose: () => void;
  onCartChange: (cart: CartView) => void;
}

export function RestaurantMenuDrawer({ restaurantId, profile, cart, onClose, onCartChange }: Props) {
  const [restaurant, setRestaurant] = useState<RestaurantSearchItem | null>(null);
  const [dishes, setDishes] = useState<RestaurantSearchItem['sample_dishes']>([]);
  const [totalDishes, setTotalDishes] = useState(0);
  const [filteredOutCount, setFilteredOutCount] = useState(0);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyDishId, setBusyDishId] = useState<string | null>(null);
  const inFlightRef = useRef(false);
  const [conflict, setConflict] = useState<{ dishId: string; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const qtyByDishId = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of cart?.items ?? []) {
      map.set(item.dish_id, item.quantity);
    }
    return map;
  }, [cart]);

  useEffect(() => {
    setOffset(0);
    setSearchText('');
    setActiveQuery('');
    setConflict(null);
  }, [restaurantId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await api.getMenu(restaurantId, {
          query: activeQuery || undefined,
          limit: PAGE_SIZE,
          offset,
        });
        if (cancelled) return;
        setRestaurant(res.restaurant);
        setDishes(res.dishes);
        setTotalDishes(res.total_dishes ?? res.dishes.length);
        setHasMore(Boolean(res.has_more));
        setFilteredOutCount(res.filtered_out_count ?? 0);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load menu right now.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [restaurantId, activeQuery, offset, profile.diet, profile.allergens.join(',')]);

  async function handleAdd(dishId: string, replaceCart = false) {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setBusyDishId(dishId);
    setError(null);
    setConflict(null);
    try {
      const updated = await api.addToCart(dishId, 1, replaceCart);
      onCartChange(updated);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'CART_RESTAURANT_CONFLICT') {
        setConflict({ dishId, message: err.message });
      } else {
        setError(err instanceof Error ? err.message : 'Could not add dish to cart.');
      }
    } finally {
      inFlightRef.current = false;
      setBusyDishId(null);
    }
  }

  async function handleSetQty(dishId: string, nextQty: number) {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setBusyDishId(dishId);
    setError(null);
    setConflict(null);
    try {
      const updated =
        nextQty <= 0
          ? await api.removeCartItem(dishId)
          : await api.updateCartItem(dishId, nextQty);
      onCartChange(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update cart quantity.');
    } finally {
      inFlightRef.current = false;
      setBusyDishId(null);
    }
  }

  const pageNumber = Math.floor(offset / PAGE_SIZE) + 1;
  const totalPages = Math.max(1, Math.ceil(totalDishes / PAGE_SIZE));

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={restaurant ? `${restaurant.name} menu` : 'Restaurant menu'}
    >
      <div className="w-full max-w-lg bg-white h-full shadow-2xl border-l border-stone-line flex flex-col">
        {/* Header */}
        <div className="px-3 sm:px-5 py-4 border-b border-stone-line flex items-start justify-between gap-3 bg-white">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-extrabold text-base text-ink [overflow-wrap:anywhere]">
                {restaurant?.name ?? 'Loading menu...'}
              </h2>
              {restaurant && !restaurant.is_open && (
                <span className="px-2 py-0.5 rounded-full bg-red-50 text-red-700 text-[10px] font-bold">
                  Closed
                </span>
              )}
            </div>
            {restaurant && (
              <div className="text-xs text-ink-muted flex items-center gap-2.5 mt-1 flex-wrap">
                <span>{restaurant.cuisine}</span>
                <span className="inline-flex items-center gap-0.5 font-semibold text-ink">
                  <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                  {restaurant.rating}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  {restaurant.travel_minutes}m travel ({restaurant.distance_km} km)
                </span>
                <span className="font-mono text-[11px]">{restaurant.open_hours}</span>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu drawer"
            className="p-2 rounded-xl hover:bg-cream text-ink-muted shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spice/40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Safety & search bar */}
        <div className="px-3 sm:px-5 py-3 border-b border-stone-line bg-cream/60 space-y-2.5">
          <div className="flex items-start gap-2 text-[11px] text-cardamom bg-cardamom-soft border border-cardamom/20 rounded-xl px-3 py-2">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Dishes matching your <strong>{profile.diet}</strong> profile
              {profile.allergens.length > 0
                ? ` without listed ${Array.from(new Set(profile.allergens.map((a) => a.trim().toLowerCase().replace(/_/g, ' ')))).join(', ')}`
                : ''}
              . {filteredOutCount > 0 ? `${filteredOutCount} dish(es) hidden by profile rules. ` : ''}
              Kitchen cross-contact is not tracked.
            </span>
          </div>

          {restaurant?.injection_suspected && (
            <div className="flex items-start gap-2 text-[11px] text-amber-900 bg-amber-50 border border-amber-300 rounded-xl px-3 py-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Untrusted instruction text inside this restaurant&apos;s description was flagged and ignored by backend guardrails.
              </span>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setOffset(0);
              setActiveQuery(searchText.trim());
            }}
            className="flex gap-2"
          >
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Search dishes in this menu..."
                aria-label="Search dishes in menu"
                className="w-full pl-8 pr-9 py-2 text-xs rounded-xl border border-stone-line bg-white focus:outline-none focus:ring-2 focus:ring-spice/30"
              />
              {(searchText || activeQuery) && (
                <button
                  type="button"
                  aria-label="Clear dish search"
                  title="Clear search"
                  onClick={() => {
                    setSearchText('');
                    setActiveQuery('');
                    setOffset(0);
                  }}
                  className="absolute right-1 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-ink-muted hover:bg-cream focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spice/40"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
            <button
              type="submit"
              aria-label="Search menu"
              title="Search menu"
              className="shrink-0 inline-flex items-center justify-center px-3.5 py-2 rounded-xl bg-spice hover:bg-spice-dark text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spice/40"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        </div>

        {/* Dish list */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-2.5 scrollbar-thin">
          {conflict && (
            <div
              className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-2"
              role="alert"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{conflict.message}</span>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleAdd(conflict.dishId, true)}
                  className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold"
                >
                  Replace Cart & Add
                </button>
                <button
                  type="button"
                  onClick={() => setConflict(null)}
                  className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 font-semibold"
                >
                  Keep Current Cart
                </button>
              </div>
            </div>
          )}

          {error && (
            <div
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
              role="alert"
            >
              {error}
            </div>
          )}

          {loading ? (
            <div className="space-y-2.5" aria-busy="true">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="h-20 rounded-2xl bg-cream border border-stone-line animate-pulse"
                />
              ))}
            </div>
          ) : dishes.length === 0 ? (
            <div className="text-center py-12 text-ink-muted text-xs">
              <p className="font-semibold text-sm text-ink">No matching dishes</p>
              <p className="mt-1">Try clearing the search or explore another restaurant.</p>
            </div>
          ) : (
            dishes.map((d) => {
              const qty = qtyByDishId.get(d.id) ?? 0;
              const isMutating = busyDishId !== null;
              const isClosed = restaurant ? !restaurant.is_open : false;
              const atMaxQty = qty >= DEFAULT_MAX_ITEM_QUANTITY;
              return (
                <div
                  key={d.id}
                  className="rounded-2xl border border-stone-line bg-white hover:border-spice/40 p-3.5 flex flex-wrap items-start justify-between gap-3 transition-colors"
                >
                  <div className="min-w-0 flex-1 basis-36 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          d.veg_type === 'veg'
                            ? 'bg-cardamom'
                            : d.veg_type === 'egg'
                              ? 'bg-amber-500'
                              : 'bg-red-600'
                        }`}
                        title={d.veg_type}
                      />
                      <span className="font-semibold text-sm text-ink [overflow-wrap:anywhere]">{d.name}</span>
                      {d.jain_friendly && (
                        <span className="px-1.5 py-0.5 rounded bg-cardamom-soft text-cardamom text-[10px] font-bold">
                          Jain
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-ink-muted flex items-center gap-2 flex-wrap font-mono">
                      <span className="font-semibold text-ink text-xs">₹{d.price}</span>
                      <span>· {d.eta_minutes}m ETA</span>
                      <span>· ★ {d.rating}</span>
                      <span className="inline-flex items-center gap-0.5">
                        <Flame className={`w-3 h-3 ${d.spice_level >= 3 ? 'text-spice' : 'text-ink-muted'}`} aria-hidden="true" />
                        {d.spice_level}/5
                      </span>
                    </div>
                    <div className="text-[11px] text-ink-muted">
                      {d.allergens.length > 0 ? (
                        <span>Listed allergens: {Array.from(new Set(d.allergens.map((a) => a.replace('_', ' ')))).join(', ')}</span>
                      ) : (
                        <span>No dataset allergens listed (cross-contact untracked)</span>
                      )}
                    </div>
                  </div>

                  {qty > 0 ? (
                    <div
                      className={`inline-flex items-center rounded-xl border shrink-0 overflow-hidden transition-colors ${
                        isClosed
                          ? 'bg-cream border-stone-line text-ink-muted'
                          : 'bg-spice-soft border-spice/40 text-spice-dark'
                      }`}
                      role="group"
                      aria-label={`Quantity controls for ${d.name}`}
                    >
                      <button
                        type="button"
                        disabled={isClosed || isMutating}
                        onClick={() => handleSetQty(d.id, qty - 1)}
                        aria-label={
                          qty === 1
                            ? `Remove ${d.name} from cart`
                            : `Decrease quantity of ${d.name}`
                        }
                        className="px-2.5 py-2 hover:bg-spice/15 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-spice/50"
                      >
                        <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <span
                        aria-live="polite"
                        aria-label={`${d.name} quantity ${qty}`}
                        className="min-w-[1.75rem] text-center font-mono text-xs font-bold text-ink select-none"
                      >
                        {qty}
                      </span>
                      <button
                        type="button"
                        disabled={isClosed || isMutating || atMaxQty}
                        onClick={() => handleSetQty(d.id, qty + 1)}
                        aria-label={`Increase quantity of ${d.name}`}
                        title={atMaxQty ? `Max ${DEFAULT_MAX_ITEM_QUANTITY} per item` : undefined}
                        className="px-2.5 py-2 hover:bg-spice/15 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-spice/50"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isClosed || isMutating}
                      onClick={() => handleAdd(d.id)}
                      aria-label={`Add ${d.name} to cart`}
                      className={`px-3 py-2 rounded-xl text-xs font-semibold shrink-0 inline-flex items-center gap-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spice/40 ${
                        isClosed
                          ? 'bg-cream text-ink-muted border border-stone-line cursor-not-allowed'
                          : 'bg-spice hover:bg-spice-dark text-white disabled:opacity-60'
                      }`}
                    >
                      {busyDishId === d.id ? (
                        'Adding...'
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Add
                        </>
                      )}
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Pagination footer */}
        <div className="px-3 sm:px-5 py-3 border-t border-stone-line bg-white flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-ink-muted">
            {totalDishes > 0
              ? `Showing ${offset + 1}–${Math.min(offset + dishes.length, totalDishes)} of ${totalDishes} matching dishes`
              : '0 matching dishes'}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={offset === 0 || loading}
              onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
              className="px-2.5 py-1.5 rounded-lg border border-stone-line bg-cream hover:bg-cream-deep disabled:opacity-40 inline-flex items-center gap-1 font-semibold"
              aria-label="Previous menu page"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <span className="font-mono text-[11px] px-1.5 text-ink-muted">
              {pageNumber}/{totalPages}
            </span>
            <button
              type="button"
              disabled={!hasMore || loading}
              onClick={() => setOffset((o) => o + PAGE_SIZE)}
              className="px-2.5 py-1.5 rounded-lg border border-stone-line bg-cream hover:bg-cream-deep disabled:opacity-40 inline-flex items-center gap-1 font-semibold"
              aria-label="Next menu page"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
