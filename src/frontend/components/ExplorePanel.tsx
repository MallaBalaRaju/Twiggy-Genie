import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  Plus,
  Search,
  ShieldAlert,
  Star,
  UtensilsCrossed,
} from 'lucide-react';
import {
  api,
  ApiClientError,
  type CartView,
  type RestaurantSearchItem,
  type UserProfile,
} from '../api';
import { normalizeBudgetDraft, validateOptionalMaxPriceDraft } from './budgetInput';

const PAGE_SIZE = 8;

interface Props {
  profile: UserProfile;
  onCartChange: (cart: CartView) => void;
  onExploreMenu: (restaurantId: string) => void;
}

export function ExplorePanel({ profile, onCartChange, onExploreMenu }: Props) {
  const [query, setQuery] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [minSpice, setMinSpice] = useState('');
  const [maxEta, setMaxEta] = useState('');
  const [offset, setOffset] = useState(0);
  const [totalMatching, setTotalMatching] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [restaurants, setRestaurants] = useState<RestaurantSearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ dishId: string; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load(nextOffset = offset) {
    const parsedMaxPrice = validateOptionalMaxPriceDraft(maxPrice);
    if ('error' in parsedMaxPrice) {
      setError(parsedMaxPrice.error);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.searchRestaurants({
        city: profile.city,
        query: query || undefined,
        max_price: parsedMaxPrice.value,
        min_spice: minSpice ? Number(minSpice) : undefined,
        max_eta_minutes: maxEta ? Number(maxEta) : undefined,
        limit: PAGE_SIZE,
        offset: nextOffset,
      });
      setRestaurants(res.restaurants);
      setTotalMatching(res.total_matching ?? res.restaurants.length);
      setHasMore(Boolean(res.has_more));
      setNotice(res.notice ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load restaurants.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setOffset(0);
    load(0);
  }, [profile.city, profile.diet, profile.allergens.join(',')]);

  async function quickAdd(dishId: string, replaceCart = false) {
    setError(null);
    setConflict(null);
    try {
      onCartChange(await api.addToCart(dishId, 1, replaceCart));
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'CART_RESTAURANT_CONFLICT') {
        setConflict({ dishId, message: err.message });
      } else {
        setError(err instanceof Error ? err.message : 'Cannot add item.');
      }
    }
  }

  return (
    <div className="h-full flex flex-col">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setOffset(0);
          load(0);
        }}
        className="p-3.5 border-b border-stone-line bg-white space-y-2"
      >
        <div className="flex gap-2 flex-wrap">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search dishes in ${profile.city}...`}
              aria-label="Search restaurants or dishes"
              className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-stone-line focus:outline-none focus:ring-2 focus:ring-spice/30"
            />
          </div>
          <button
            type="submit"
            className="px-3.5 py-2 text-xs font-semibold rounded-xl bg-spice text-white hover:bg-spice-dark"
          >
            Go
          </button>
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,90px),1fr))] gap-2">
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={maxPrice}
            onChange={(e) => {
              setMaxPrice(normalizeBudgetDraft(e.target.value));
              if (error) setError(null);
            }}
            placeholder="Max ₹"
            aria-label="Maximum dish price"
            className="min-w-0 w-full px-2.5 py-1.5 text-[11px] font-mono rounded-lg border border-stone-line focus:outline-none focus:ring-2 focus:ring-spice/30"
          />
          <select
            value={minSpice}
            onChange={(e) => setMinSpice(e.target.value)}
            aria-label="Minimum spice level"
            className="min-w-0 w-full px-2 py-1.5 text-[11px] rounded-lg border border-stone-line bg-white"
          >
            <option value="">Any spice</option>
            <option value="3">Spice ≥ 3</option>
            <option value="4">Spice ≥ 4</option>
            <option value="5">Spice 5</option>
          </select>
          <input
            type="number"
            value={maxEta}
            onChange={(e) => setMaxEta(e.target.value)}
            placeholder="Max ETA m"
            aria-label="Maximum ETA in minutes"
            className="min-w-0 w-full px-2.5 py-1.5 text-[11px] font-mono rounded-lg border border-stone-line"
          />
        </div>
      </form>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 scrollbar-thin">
        {conflict && (
          <div
            className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-2"
            role="alert"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{conflict.message}</span>
            </div>
            <div className="flex gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => quickAdd(conflict.dishId, true)}
                className="px-2.5 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold"
              >
                Replace Cart & Add
              </button>
              <button
                type="button"
                onClick={() => setConflict(null)}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 font-semibold"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {error && (
          <div
            className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2"
            role="alert"
          >
            {error}
          </div>
        )}

        {notice && (
          <div className="text-xs text-ink-muted bg-cream rounded-xl px-3 py-2 border border-stone-line">
            {notice}
          </div>
        )}

        {loading ? (
          <div className="space-y-2.5" aria-busy="true">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-32 rounded-2xl bg-cream border border-stone-line animate-pulse" />
            ))}
          </div>
        ) : (
          restaurants.map((r) => (
            <div key={r.id} className="bg-white rounded-2xl border border-stone-line p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-sm [overflow-wrap:anywhere]">
                    {r.name}
                  </div>
                  <div className="text-[11px] text-ink-muted flex items-center gap-2 mt-0.5 flex-wrap">
                    <span>{r.cuisine}</span>
                    <span className="inline-flex items-center gap-0.5 text-ink font-semibold">
                      <Star className="w-3 h-3 text-amber-500 fill-amber-500" /> {r.rating}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <Clock className="w-3 h-3" /> from {r.min_eta_minutes}m
                    </span>
                  </div>
                </div>
                {r.injection_suspected && (
                  <span
                    title="Prompt injection detected and scrubbed from restaurant description"
                    className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-amber-800 shrink-0"
                  >
                    <ShieldAlert className="w-3 h-3" /> Scrubbed
                  </span>
                )}
              </div>

              <div className="space-y-1.5">
                {r.sample_dishes.slice(0, 2).map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between gap-2 bg-cream rounded-xl px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold [overflow-wrap:anywhere]">{d.name}</div>
                      <div className="text-[10px] text-ink-muted font-mono flex items-center gap-1.5 flex-wrap">
                        <span>₹{d.price}</span>
                        <span>· {d.eta_minutes}m</span>
                        {d.spice_level >= 3 && (
                          <span className="inline-flex items-center text-spice">
                            <Flame className="w-3 h-3" /> {d.spice_level}
                          </span>
                        )}
                        {d.jain_friendly && <span className="text-cardamom font-semibold">Jain</span>}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => quickAdd(d.id)}
                      className="inline-flex items-center gap-0.5 px-2.5 py-1.5 rounded-lg bg-white border border-stone-line hover:border-spice hover:text-spice text-[11px] font-semibold shrink-0"
                    >
                      <Plus className="w-3 h-3" /> Add
                    </button>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => onExploreMenu(r.id)}
                className="w-full py-2 rounded-xl border border-stone-line bg-cream/60 hover:bg-spice hover:text-white hover:border-spice text-xs font-semibold text-ink inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <UtensilsCrossed className="w-3.5 h-3.5" />
                Explore Full Menu ({r.matching_dish_count} matched)
              </button>
            </div>
          ))
        )}
      </div>

      {/* Pagination */}
      {totalMatching > PAGE_SIZE && (
        <div className="px-3.5 py-2.5 border-t border-stone-line bg-white flex items-center justify-between text-[11px]">
          <span className="text-ink-muted">
            {offset + 1}–{Math.min(offset + restaurants.length, totalMatching)} of {totalMatching}
          </span>
          <div className="flex gap-1.5">
            <button
              type="button"
              disabled={offset === 0 || loading}
              onClick={() => {
                const next = Math.max(0, offset - PAGE_SIZE);
                setOffset(next);
                load(next);
              }}
              className="px-2 py-1 rounded-lg border border-stone-line bg-cream disabled:opacity-40 inline-flex items-center gap-0.5 font-semibold"
              aria-label="Previous restaurants page"
            >
              <ChevronLeft className="w-3 h-3" /> Prev
            </button>
            <button
              type="button"
              disabled={!hasMore || loading}
              onClick={() => {
                const next = offset + PAGE_SIZE;
                setOffset(next);
                load(next);
              }}
              className="px-2 py-1 rounded-lg border border-stone-line bg-cream disabled:opacity-40 inline-flex items-center gap-0.5 font-semibold"
              aria-label="Next restaurants page"
            >
              Next <ChevronRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
