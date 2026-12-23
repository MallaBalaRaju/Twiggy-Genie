import React, { useEffect, useState } from 'react';
import { Clock, Flame, Plus, Search, ShieldAlert, Star } from 'lucide-react';
import { api, ApiClientError, type CartView, type RestaurantSearchItem, type UserProfile } from '../api';

interface Props {
  profile: UserProfile;
  onCartChange: (cart: CartView) => void;
}

export function ExplorePanel({ profile, onCartChange }: Props) {
  const [query, setQuery] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [minSpice, setMinSpice] = useState('');
  const [maxEta, setMaxEta] = useState('');
  const [restaurants, setRestaurants] = useState<RestaurantSearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.searchRestaurants({
        city: profile.city,
        query: query || undefined,
        max_price: maxPrice ? Number(maxPrice) : undefined,
        min_spice: minSpice ? Number(minSpice) : undefined,
        max_eta_minutes: maxEta ? Number(maxEta) : undefined,
        limit: 12,
      });
      setRestaurants(res.restaurants);
      setNotice(res.notice ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load restaurants.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [profile.city, profile.diet, profile.allergens.join(',')]);

  async function quickAdd(dishId: string) {
    setError(null);
    try {
      onCartChange(await api.addToCart(dishId, 1));
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'CART_RESTAURANT_CONFLICT') {
        const replace = window.confirm(`${err.message}\n\nReplace current cart?`);
        if (replace) {
          onCartChange(await api.addToCart(dishId, 1, true));
        }
      } else {
        setError(err instanceof Error ? err.message : 'Cannot add item.');
      }
    }
  }

  return (
    <div className="h-full flex flex-col">
      <div className="p-3.5 border-b border-stone-line bg-white space-y-2">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && load()}
              placeholder={`Search safe dishes in ${profile.city}...`}
              className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-stone-line focus:outline-none focus:ring-2 focus:ring-spice/30"
            />
          </div>
          <button
            type="button"
            onClick={load}
            className="px-3 py-2 text-xs font-semibold rounded-xl bg-spice text-white hover:bg-spice-dark"
          >
            Go
          </button>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <input
            type="number"
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            placeholder="Max ₹"
            className="px-2.5 py-1.5 text-[11px] font-mono rounded-lg border border-stone-line"
          />
          <select
            value={minSpice}
            onChange={(e) => setMinSpice(e.target.value)}
            className="px-2 py-1.5 text-[11px] rounded-lg border border-stone-line bg-white"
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
            className="px-2.5 py-1.5 text-[11px] font-mono rounded-lg border border-stone-line"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 scrollbar-thin">
        {error && (
          <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
            {error}
          </div>
        )}
        {notice && (
          <div className="text-xs text-ink-muted bg-cream rounded-xl px-3 py-2 border border-stone-line">
            {notice}
          </div>
        )}
        {loading ? (
          <p className="text-xs text-center text-ink-muted py-8">Searching real dataset...</p>
        ) : (
          restaurants.map((r) => (
            <div key={r.id} className="bg-white rounded-2xl border border-stone-line p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-bold text-sm flex items-center gap-1.5">
                    {r.name}
                    <span className="font-mono text-[10px] font-normal text-ink-muted">{r.id}</span>
                  </div>
                  <div className="text-[11px] text-ink-muted flex items-center gap-2 mt-0.5">
                    <span>{r.cuisine}</span>
                    <span className="inline-flex items-center gap-0.5 text-ink font-semibold">
                      <Star className="w-3 h-3 text-amber-500 fill-amber-500" /> {r.rating}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <Clock className="w-3 h-3" /> {r.min_eta_minutes}m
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
                {r.sample_dishes.slice(0, 3).map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between gap-2 bg-cream rounded-xl px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{d.name}</div>
                      <div className="text-[10px] text-ink-muted font-mono flex items-center gap-1.5">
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
            </div>
          ))
        )}
      </div>
    </div>
  );
}
