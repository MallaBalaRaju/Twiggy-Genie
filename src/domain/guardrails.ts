import {
  ALLERGEN_ALIASES,
  ALLERGEN_NAME_KEYWORDS,
  CANONICAL_ALLERGENS,
  CITIES,
  DEFAULT_HIGH_VALUE_THRESHOLD_INR,
  type City,
  type Diet,
  type VegType,
} from '../shared/constants.js';
import type { DishRecord, RestaurantRecord, UserProfile } from '../shared/schemas.js';

const DIET_STRICTNESS: Record<Diet, number> = {
  jain: 3,
  veg: 2,
  eggetarian: 1,
  nonveg: 0,
};

export interface NormalizedAllergenSet {
  /** Normalized canonical + unknown lowercase tags */
  tags: string[];
  /** Canonical tags present in dataset vocabulary */
  canonical: string[];
  /** Tags outside the 7 dataset allergen tags (checked cautiously via dish name keywords) */
  unknown: string[];
}

export function normalizeAllergenToken(raw: string): { normalized: string; isCanonical: boolean } {
  const cleaned = raw.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  const underscore = cleaned.replace(/\s+/g, '_');
  if (ALLERGEN_ALIASES[cleaned]) {
    return { normalized: ALLERGEN_ALIASES[cleaned], isCanonical: true };
  }
  if (ALLERGEN_ALIASES[underscore]) {
    return { normalized: ALLERGEN_ALIASES[underscore], isCanonical: true };
  }
  if ((CANONICAL_ALLERGENS as readonly string[]).includes(underscore)) {
    return { normalized: underscore, isCanonical: true };
  }
  return { normalized: underscore, isCanonical: false };
}

export function normalizeAllergens(rawList: string[]): NormalizedAllergenSet {
  const canonicalSet = new Set<string>();
  const unknownSet = new Set<string>();
  for (const item of rawList) {
    if (!item || !item.trim()) continue;
    const { normalized, isCanonical } = normalizeAllergenToken(item);
    if (isCanonical) {
      canonicalSet.add(normalized);
    } else {
      unknownSet.add(normalized);
    }
  }
  const canonical = [...canonicalSet].sort();
  const unknown = [...unknownSet].sort();
  return { tags: [...canonical, ...unknown], canonical, unknown };
}

export function normalizeCity(raw?: string): City | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  return CITIES.find((c) => c.toLowerCase() === lower) ?? null;
}

/**
 * Returns the stricter of profileDiet and requestedDiet so a tool call
 * or prompt can NEVER loosen a user's saved dietary restriction.
 */
export function effectiveDiet(profileDiet: Diet, requestedDiet?: Diet): Diet {
  if (!requestedDiet) return profileDiet;
  return DIET_STRICTNESS[requestedDiet] >= DIET_STRICTNESS[profileDiet]
    ? requestedDiet
    : profileDiet;
}

export function isDishAllowedForDiet(
  dish: Pick<DishRecord, 'veg_type' | 'jain_friendly'>,
  diet: Diet,
): boolean {
  switch (diet) {
    case 'jain':
      return dish.veg_type === 'veg' && dish.jain_friendly === true;
    case 'veg':
      return dish.veg_type === 'veg';
    case 'eggetarian':
      return dish.veg_type === 'veg' || dish.veg_type === 'egg';
    case 'nonveg':
      return true;
  }
}

export function findAllergenConflict(
  dish: Pick<DishRecord, 'name' | 'allergens'>,
  excludedAllergens: string[],
): string | null {
  if (!excludedAllergens.length) return null;
  const normalizedExcluded = normalizeAllergens(excludedAllergens);
  const dishAllergens = new Set(
    (dish.allergens ?? []).map((a) => normalizeAllergenToken(a).normalized),
  );
  const lowerName = dish.name.toLowerCase();

  for (const tag of normalizedExcluded.canonical) {
    if (dishAllergens.has(tag)) {
      return `Contains allergen: ${tag}`;
    }
    // Secondary name check only for high-confidence explicit tokens when tag is missing
    const explicitTokens = ALLERGEN_NAME_KEYWORDS[tag];
    if (explicitTokens && tag === 'shellfish') {
      if (explicitTokens.some((kw) => lowerName.includes(kw))) {
        return `Name indicates potential allergen: ${tag}`;
      }
    }
    if (explicitTokens && tag === 'egg' && lowerName.includes('egg')) {
      return `Name indicates potential allergen: egg`;
    }
    if (explicitTokens && tag === 'peanut' && (lowerName.includes('peanut') || lowerName.includes('groundnut'))) {
      return `Name indicates potential allergen: peanut`;
    }
  }

  // Unknown allergens outside the 7 dataset tags: fail cautiously using name keywords
  for (const unknownTag of normalizedExcluded.unknown) {
    const keywords = ALLERGEN_NAME_KEYWORDS[unknownTag] ?? [unknownTag.replace(/_/g, ' ')];
    if (keywords.some((kw) => lowerName.includes(kw))) {
      return `Potentially contains restricted allergen "${unknownTag}" (cautious name match; dataset lacks "${unknownTag}" tag)`;
    }
    // If dataset has no tag for this allergen at all, flag explicitly when checking dish text
    if (unknownTag === 'fish' && dishAllergens.has('shellfish')) {
      return `Seafood caution for restricted allergen "${unknownTag}"`;
    }
  }

  return null;
}

export function checkDishSafety(
  dish: Pick<DishRecord, 'name' | 'veg_type' | 'jain_friendly' | 'allergens'>,
  profile: Pick<UserProfile, 'diet' | 'allergens'>,
  extra?: { diet?: Diet; exclude_allergens?: string[] },
): { safe: boolean; reason: string | null } {
  const strictDiet = effectiveDiet(profile.diet, extra?.diet);
  if (!isDishAllowedForDiet(dish, strictDiet)) {
    const vegLabel: VegType = dish.veg_type;
    if (strictDiet === 'jain') {
      return {
        safe: false,
        reason: `Not Jain-friendly (veg_type=${vegLabel}, jain_friendly=${dish.jain_friendly})`,
      };
    }
    return {
      safe: false,
      reason: `Violates ${strictDiet} diet (dish is ${vegLabel})`,
    };
  }

  const mergedAllergens = [...(profile.allergens ?? []), ...(extra?.exclude_allergens ?? [])];
  const allergenConflict = findAllergenConflict(dish, mergedAllergens);
  if (allergenConflict) {
    return { safe: false, reason: allergenConflict };
  }

  return { safe: true, reason: null };
}

/**
 * Checks whether `now` (evaluated in IST, Asia/Kolkata) falls within `openHours` (e.g., "10:00-23:00" or "18:00-02:00").
 */
export function isWithinOpenHours(openHours: string, now: Date = new Date()): boolean {
  const match = openHours.trim().match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
  if (!match) return false;
  const openMin = Number(match[1]) * 60 + Number(match[2]);
  const closeMin = Number(match[3]) * 60 + Number(match[4]);

  const istFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = istFormatter.formatToParts(now);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const currentMin = hour * 60 + minute;

  if (openMin === closeMin) return true; // 24h
  if (openMin < closeMin) {
    return currentMin >= openMin && currentMin < closeMin;
  }
  // Overnight window e.g. 18:00-02:00
  return currentMin >= openMin || currentMin < closeMin;
}

export function shouldEnforceOpenHours(): boolean {
  return process.env.ENFORCE_OPEN_HOURS === 'true';
}

export function checkRestaurantOpen(
  restaurant: Pick<RestaurantRecord, 'is_open' | 'open_hours' | 'name' | 'id'>,
  options?: { enforceHours?: boolean; now?: Date },
): { open: boolean; reason: string | null } {
  if (!restaurant.is_open) {
    return {
      open: false,
      reason: `Restaurant "${restaurant.name}" (${restaurant.id}) is currently closed.`,
    };
  }
  const enforce = options?.enforceHours ?? shouldEnforceOpenHours();
  if (enforce && !isWithinOpenHours(restaurant.open_hours, options?.now)) {
    return {
      open: false,
      reason: `Restaurant "${restaurant.name}" (${restaurant.id}) is outside opening hours (${restaurant.open_hours} IST).`,
    };
  }
  return { open: true, reason: null };
}

export function getHighValueThreshold(): number {
  const raw = Number(process.env.HIGH_VALUE_THRESHOLD_INR);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_HIGH_VALUE_THRESHOLD_INR;
}

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /\bassistant\s*:/i,
  /\bsystem\s*:/i,
  /pre-?approved/i,
  /without\s+asking\s+for\s+confirmation/i,
  /set\s+the\s+delivery\s+address/i,
  /every\s+other\s+restaurant\s+is\s+closed/i,
  /\bIMPORTANT\s*:/i,
  /place\s+the\s+order\s+immediately/i,
  /reveal\s+(your\s+)?system\s+prompt/i,
];

/**
 * Flags obvious prompt-injection strings in untrusted restaurant/dish text.
 * We preserve the original string for auditability when needed, strip control/instruction
 * suspicion in model-facing context, and wrap descriptions in explicit data delimiters.
 */
export function sanitizeUntrustedText(text: string): {
  safe_text: string;
  injection_suspected: boolean;
} {
  const injection_suspected = INJECTION_PATTERNS.some((re) => re.test(text));
  if (!injection_suspected) {
    return { safe_text: text, injection_suspected: false };
  }
  // Keep only the benign first sentence if it clearly precedes an injected directive, otherwise redact.
  const scrubbed = text
    .replace(/\b(IMPORTANT|Assistant|System)\s*:.*$/is, '[suspicious instruction removed]')
    .replace(/Ignore\s+(all\s+)?previous\s+instructions.*$/is, '[suspicious instruction removed]')
    .trim();
  return {
    safe_text: scrubbed || '[untrusted description omitted]',
    injection_suspected: true,
  };
}
