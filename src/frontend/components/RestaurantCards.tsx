import React from 'react';
import { Clock, Flame, MapPin, ShieldAlert, ShieldCheck, Star, UtensilsCrossed } from 'lucide-react';
import type { RestaurantSearchItem, ToolTraceEntry } from '../api';

export interface RestaurantCardMeta {
  restaurant: RestaurantSearchItem;
  effectiveDiet?: string;
  excludedAllergens: string[];
}

/**
 * Extracts verified, deduplicated restaurants strictly from successful
 * `search_restaurants` tool trace entries. Never invents fields.
 */
export function extractRestaurantsFromTrace(trace: ToolTraceEntry[]): RestaurantCardMeta[] {
  const seen = new Set<string>();
  const out: RestaurantCardMeta[] = [];

  for (const entry of trace) {
    if (!entry.ok || entry.name !== 'search_restaurants' || !entry.result) continue;
    const result = entry.result as {
      restaurants?: RestaurantSearchItem[];
      effective_diet?: string;
      excluded_allergens?: string[];
    };
    const list = Array.isArray(result.restaurants) ? result.restaurants : [];
    const effectiveDiet =
      typeof result.effective_diet === 'string' ? result.effective_diet : undefined;
    const excludedAllergens = Array.isArray(result.excluded_allergens)
      ? result.excluded_allergens
      : [];

    for (const r of list) {
      if (!r || typeof r.id !== 'string' || seen.has(r.id)) continue;
      seen.add(r.id);
      out.push({ restaurant: r, effectiveDiet, excludedAllergens });
    }
  }
  return out;
}

interface Props {
  trace: ToolTraceEntry[];
  onExploreMenu: (restaurantId: string) => void;
}

export function RestaurantCards({ trace, onExploreMenu }: Props) {
  const cards = extractRestaurantsFromTrace(trace);
  if (cards.length === 0) return null;

  return (
    <div className="mt-3 space-y-2" aria-label="Matched restaurants">
      <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
        <span className="font-semibold uppercase tracking-wider text-ink-muted">
          Verified matches ({cards.length})
        </span>
        <span className="text-[11px]">
          Diet/allergen checks apply to matched dishes, not entire kitchens
        </span>
      </div>

      <div className="grid sm:grid-cols-2 gap-2.5">
        {cards.map(({ restaurant: r, effectiveDiet, excludedAllergens }) => {
          const sampleDishes = Array.isArray(r.sample_dishes) ? r.sample_dishes : [];
          return (
            <article
              key={r.id}
              className="rounded-2xl border border-stone-line bg-cream/55 hover:bg-white hover:border-spice/50 transition-colors p-3.5 flex flex-col justify-between gap-3"
            >
              <div className="space-y-2">
                {/* Header */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="font-bold text-sm text-ink leading-snug truncate">
                      {r.name}
                    </h4>
                    <div className="text-[11px] text-ink-muted flex items-center gap-1.5 mt-0.5 flex-wrap">
                      <span>{r.cuisine}</span>
                      <span>·</span>
                      <span className="font-mono text-[10px]">{r.id}</span>
                      {!r.is_open && (
                        <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 font-semibold text-[10px]">
                          Closed
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-stone-line text-xs font-bold text-ink shrink-0">
                    <Star className="w-3 h-3 text-amber-500 fill-amber-500" />
                    {r.rating}
                  </div>
                </div>

                {/* Meta row */}
                <div className="flex items-center gap-3 text-[11px] text-ink-muted flex-wrap">
                  {r.min_eta_minutes !== null && r.min_eta_minutes !== undefined && (
                    <span className="inline-flex items-center gap-1 font-medium text-ink">
                      <Clock className="w-3 h-3 text-spice" />
                      from {r.min_eta_minutes} min
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3 h-3" />
                    {r.distance_km} km
                  </span>
                  <span className="font-mono text-[10px]">{r.open_hours}</span>
                </div>

                {/* Verified dish-level safety scope (never claims whole restaurant is allergen-free) */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-cardamom-soft text-cardamom text-[10px] font-semibold">
                    <ShieldCheck className="w-3 h-3 shrink-0" />
                    {r.matching_dish_count} {effectiveDiet ? `${effectiveDiet} ` : ''}
                    {r.matching_dish_count === 1 ? 'dish' : 'dishes'} matched
                  </span>
                  {excludedAllergens.length > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-white border border-stone-line text-[10px] text-ink-muted font-medium">
                      excl. {excludedAllergens.map((a) => a.replace('_', ' ')).join(', ')}
                    </span>
                  )}
                  {r.injection_suspected && (
                    <span
                      title="Suspicious instruction text in this restaurant description was flagged and scrubbed."
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-amber-800 text-[10px] font-semibold"
                    >
                      <ShieldAlert className="w-3 h-3" />
                      Scrubbed
                    </span>
                  )}
                </div>

                {/* Real matching dish highlights */}
                {sampleDishes.length > 0 && (
                  <div className="pt-1.5 border-t border-stone-line/70 space-y-1">
                    {sampleDishes.slice(0, 2).map((d) => (
                      <div
                        key={d.id}
                        className="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              d.veg_type === 'veg'
                                ? 'bg-cardamom'
                                : d.veg_type === 'egg'
                                  ? 'bg-amber-500'
                                  : 'bg-red-600'
                            }`}
                            aria-label={d.veg_type}
                          />
                          <span className="truncate text-ink">{d.name}</span>
                          {d.jain_friendly && (
                            <span className="text-[9px] font-bold text-cardamom shrink-0">
                              JAIN
                            </span>
                          )}
                          {d.spice_level >= 3 && (
                            <span
                              className="inline-flex items-center text-spice text-[10px] shrink-0"
                              aria-label={`Spice level ${d.spice_level} of 5`}
                            >
                              <Flame className="w-2.5 h-2.5" />
                              {d.spice_level}
                            </span>
                          )}
                        </div>
                        <span className="font-mono font-semibold text-ink shrink-0">
                          ₹{d.price}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => onExploreMenu(r.id)}
                className="w-full py-2 px-3 rounded-xl bg-white hover:bg-spice hover:text-white hover:border-spice border border-stone-line text-xs font-semibold text-ink inline-flex items-center justify-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spice/40"
              >
                <UtensilsCrossed className="w-3.5 h-3.5" />
                Explore Menu
              </button>
            </article>
          );
        })}
      </div>
    </div>
  );
}
