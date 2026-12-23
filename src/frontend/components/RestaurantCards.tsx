import React from 'react';
import {
  CakeSlice,
  ChefHat,
  Clock,
  Fish,
  Flame,
  MapPin,
  Salad,
  ShieldAlert,
  ShieldCheck,
  Soup,
  Sparkles,
  Star,
  Utensils,
  UtensilsCrossed,
} from 'lucide-react';
import type { RestaurantSearchItem, ToolTraceEntry } from '../api';

export interface RestaurantCardMeta {
  restaurant: RestaurantSearchItem;
  effectiveDiet?: string;
  excludedAllergens: string[];
}

function formatPriceBand(band?: number): string | null {
  if (!band || !Number.isFinite(band) || band < 1) return null;
  const clamped = Math.min(4, Math.max(1, Math.round(band)));
  return '₹'.repeat(clamped);
}

function deduplicateAllergens(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const label = raw.trim().toLowerCase().replace(/_/g, ' ');
    if (!label || seen.has(label)) continue;
    seen.add(label);
    out.push(label);
  }
  return out;
}

/** Original minimal cuisine icon mapping (no third-party brand assets). */
function CuisineIcon({ cuisine }: { cuisine: string }) {
  const key = cuisine.trim().toLowerCase();
  const cls = 'w-4 h-4 text-spice-dark';
  if (key.includes('south')) return <Flame className={cls} aria-hidden="true" />;
  if (key.includes('north')) return <Soup className={cls} aria-hidden="true" />;
  if (key.includes('chinese')) return <ChefHat className={cls} aria-hidden="true" />;
  if (key.includes('biryani')) return <Utensils className={cls} aria-hidden="true" />;
  if (key.includes('street')) return <Sparkles className={cls} aria-hidden="true" />;
  if (key.includes('healthy')) return <Salad className={cls} aria-hidden="true" />;
  if (key.includes('dessert')) return <CakeSlice className={cls} aria-hidden="true" />;
  if (key.includes('seafood')) return <Fish className={cls} aria-hidden="true" />;
  return <UtensilsCrossed className={cls} aria-hidden="true" />;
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
    const excludedAllergens = deduplicateAllergens(
      Array.isArray(result.excluded_allergens) ? result.excluded_allergens : [],
    );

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
    <section className="mt-3.5 space-y-2.5" aria-label="Verified restaurant matches">
      <div className="flex items-center justify-between gap-2 flex-wrap text-[11px] text-ink-muted">
        <span className="font-semibold uppercase tracking-wider text-ink">
          Matched restaurants ({cards.length})
        </span>
        <span>Dish-level safety check only — kitchens are not certified allergen-free</span>
      </div>

      <div className="grid sm:grid-cols-2 gap-3">
        {cards.map(({ restaurant: r, effectiveDiet, excludedAllergens }) => {
          const sampleDishes = Array.isArray(r.sample_dishes) ? r.sample_dishes : [];
          const priceTier = formatPriceBand(r.price_band);

          return (
            <article
              key={r.id}
              className="rounded-2xl border border-stone-line bg-white hover:border-spice/50 shadow-[0_1px_2px_rgba(28,25,23,0.04)] hover:shadow-[0_4px_14px_rgba(217,93,36,0.08)] transition-all p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-2.5">
                {/* Header with original cuisine icon badge */}
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-spice-soft border border-spice/15 flex items-center justify-center shrink-0 mt-0.5">
                      <CuisineIcon cuisine={r.cuisine} />
                    </div>
                    <div className="min-w-0">
                      <h4 className="font-bold text-[14px] text-ink leading-snug truncate">
                        {r.name}
                      </h4>
                      <div className="text-[11px] text-ink-muted flex items-center gap-1.5 mt-0.5 flex-wrap">
                        <span>{r.cuisine}</span>
                        {priceTier && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono font-semibold text-ink/80" aria-label={`Price tier ${r.price_band} of 3`}>
                              {priceTier}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[10px]">{r.id}</span>
                        {!r.is_open && (
                          <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 font-semibold text-[10px]">
                            Closed
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-cream border border-stone-line text-xs font-bold text-ink shrink-0"
                    aria-label={`Rating ${r.rating} out of 5`}
                  >
                    <Star className="w-3 h-3 text-amber-500 fill-amber-500" aria-hidden="true" />
                    {r.rating}
                  </div>
                </div>

                {/* ETA / Distance / Hours */}
                <div className="flex items-center gap-3 text-[11.5px] text-ink-muted flex-wrap">
                  {r.min_eta_minutes !== null && r.min_eta_minutes !== undefined && (
                    <span className="inline-flex items-center gap-1 font-semibold text-ink">
                      <Clock className="w-3.5 h-3.5 text-spice" aria-hidden="true" />
                      from {r.min_eta_minutes} min
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                    {r.distance_km} km
                  </span>
                  <span className="font-mono text-[10.5px]">{r.open_hours}</span>
                </div>

                {/* Dietary & deduplicated allergen indicators (dish-level scope) */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-cardamom-soft text-cardamom text-[10.5px] font-semibold">
                    <ShieldCheck className="w-3 h-3 shrink-0" aria-hidden="true" />
                    {r.matching_dish_count} {effectiveDiet ? `${effectiveDiet} ` : ''}
                    {r.matching_dish_count === 1 ? 'dish' : 'dishes'} matched
                  </span>
                  {excludedAllergens.map((allergen) => (
                    <span
                      key={allergen}
                      className="px-2 py-0.5 rounded-full bg-cream border border-stone-line text-[10.5px] text-ink-muted font-medium"
                    >
                      no {allergen}
                    </span>
                  ))}
                  {r.injection_suspected && (
                    <span
                      title="Suspicious instruction text in this restaurant description was flagged and scrubbed."
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-amber-800 text-[10.5px] font-semibold"
                    >
                      <ShieldAlert className="w-3 h-3" aria-hidden="true" />
                      Scrubbed
                    </span>
                  )}
                </div>

                {/* Verified sample dishes */}
                {sampleDishes.length > 0 && (
                  <div className="pt-2 border-t border-stone-line/70 space-y-1.5">
                    {sampleDishes.slice(0, 2).map((d) => (
                      <div
                        key={d.id}
                        className="flex items-center justify-between gap-2 text-[11.5px]"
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
                          <span className="truncate text-ink font-medium">{d.name}</span>
                          {d.jain_friendly && (
                            <span className="text-[9.5px] font-bold text-cardamom shrink-0">
                              JAIN
                            </span>
                          )}
                          {d.spice_level >= 3 && (
                            <span
                              className="inline-flex items-center text-spice text-[10px] shrink-0"
                              aria-label={`Spice level ${d.spice_level} of 5`}
                            >
                              <Flame className="w-2.5 h-2.5" aria-hidden="true" />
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
                className="w-full py-2 px-3 rounded-xl bg-cream hover:bg-spice hover:text-white hover:border-spice border border-stone-line text-xs font-semibold text-ink inline-flex items-center justify-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spice/40"
              >
                <UtensilsCrossed className="w-3.5 h-3.5" aria-hidden="true" />
                Explore Menu
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
}
