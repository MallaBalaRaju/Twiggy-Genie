import type { AppDb } from '../db/connection.js';
import { AppError } from './errors.js';
import { estimateEtaMinutes, estimateTravelMinutes } from './geo.js';
import {
  checkDishSafety,
  checkRestaurantOpen,
  effectiveDiet,
  normalizeCity,
  sanitizeUntrustedText,
} from './guardrails.js';
import type {
  DishRecord,
  GetMenuInput,
  RestaurantRecord,
  SearchRestaurantsInput,
  UserProfile,
} from '../shared/schemas.js';

interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: number;
  price_band: number;
}

interface DishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: number;
  spice_level: number;
  allergens_json: string;
  price: number;
  prep_minutes: number;
  rating: number;
}

export function rowToRestaurant(row: RestaurantRow): RestaurantRecord {
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    description: row.description,
    lat: row.lat,
    lng: row.lng,
    rating: row.rating,
    open_hours: row.open_hours,
    is_open: row.is_open === 1,
    price_band: row.price_band,
  };
}

export function rowToDish(row: DishRow): DishRecord {
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    name: row.name,
    veg_type: row.veg_type,
    jain_friendly: row.jain_friendly === 1,
    spice_level: row.spice_level,
    allergens: JSON.parse(row.allergens_json) as string[],
    price: row.price,
    prep_minutes: row.prep_minutes,
    rating: row.rating,
  };
}

export function getRestaurantById(db: AppDb, restaurantId: string): RestaurantRecord {
  const row = db
    .prepare('SELECT * FROM restaurants WHERE id = ?')
    .get(restaurantId.trim().toUpperCase()) as RestaurantRow | undefined;
  if (!row) {
    throw new AppError('RESTAURANT_NOT_FOUND', `Restaurant "${restaurantId}" not found.`, 404);
  }
  return rowToRestaurant(row);
}

export function getDishById(db: AppDb, dishId: string): DishRecord {
  const row = db
    .prepare('SELECT * FROM dishes WHERE id = ?')
    .get(dishId.trim().toUpperCase()) as DishRow | undefined;
  if (!row) {
    throw new AppError('DISH_NOT_FOUND', `Dish "${dishId}" not found.`, 404);
  }
  return rowToDish(row);
}

export interface SafeDishView {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
  safe: boolean;
  excluded_reason?: string;
}

export interface RestaurantSearchResult {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  untrusted_description: string;
  injection_suspected: boolean;
  rating: number;
  open_hours: string;
  is_open: boolean;
  open_now: boolean;
  closed_reason: string | null;
  price_band: number;
  distance_km: number;
  travel_minutes: number;
  min_eta_minutes: number | null;
  matching_dish_count: number;
  sample_dishes: SafeDishView[];
}

export function searchRestaurants(
  db: AppDb,
  user: UserProfile,
  input: SearchRestaurantsInput,
): {
  city: string;
  city_available: boolean;
  effective_diet: string;
  excluded_allergens: string[];
  count: number;
  total_matching: number;
  offset: number;
  has_more: boolean;
  restaurants: RestaurantSearchResult[];
  notice?: string;
} {
  const requestedCityRaw = input.city?.trim() || user.city;
  const normalizedCity = normalizeCity(requestedCityRaw);
  const strictDiet = effectiveDiet(user.diet, input.diet);
  const mergedAllergens = [...(user.allergens ?? []), ...(input.exclude_allergens ?? [])];

  if (!normalizedCity) {
    return {
      city: requestedCityRaw,
      city_available: false,
      effective_diet: strictDiet,
      excluded_allergens: mergedAllergens,
      count: 0,
      total_matching: 0,
      offset: input.offset ?? 0,
      has_more: false,
      restaurants: [],
      notice: `We currently serve only: Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, Pune. "${requestedCityRaw}" is not available.`,
    };
  }

  let sql = 'SELECT * FROM restaurants WHERE city = ?';
  const params: unknown[] = [normalizedCity];

  if (input.cuisine) {
    sql += ' AND LOWER(cuisine) LIKE ?';
    params.push(`%${input.cuisine.trim().toLowerCase()}%`);
  }
  if (input.min_rating !== undefined) {
    sql += ' AND rating >= ?';
    params.push(input.min_rating);
  }

  const restaurantRows = db.prepare(sql).all(...params) as RestaurantRow[];
  const queryLower = input.query?.trim().toLowerCase() ?? '';
  const queryTokens = queryLower ? queryLower.split(/\s+/).filter(Boolean) : [];

  const getDishesForRestaurant = db.prepare('SELECT * FROM dishes WHERE restaurant_id = ?');

  const results: RestaurantSearchResult[] = [];

  for (const rRow of restaurantRows) {
    const rest = rowToRestaurant(rRow);
    const openCheck = checkRestaurantOpen(rest);
    if (!input.include_closed && !openCheck.open) {
      continue;
    }

    const { distance_km, travel_minutes } = estimateTravelMinutes(
      rest.lat,
      rest.lng,
      user.lat,
      user.lng,
    );

    const restTextMatches =
      !queryLower ||
      rest.name.toLowerCase().includes(queryLower) ||
      rest.cuisine.toLowerCase().includes(queryLower) ||
      rest.id.toLowerCase() === queryLower ||
      (queryTokens.length > 1 &&
        queryTokens.every(
          (tok) => rest.name.toLowerCase().includes(tok) || rest.cuisine.toLowerCase().includes(tok),
        ));

    const dishRows = getDishesForRestaurant.all(rest.id) as DishRow[];
    const matchingDishes: SafeDishView[] = [];

    for (const dRow of dishRows) {
      const dish = rowToDish(dRow);
      const safety = checkDishSafety(dish, user, {
        diet: input.diet,
        exclude_allergens: input.exclude_allergens,
      });
      if (!safety.safe) continue;

      if (input.max_price !== undefined && dish.price > input.max_price) continue;
      if (input.min_spice !== undefined && dish.spice_level < input.min_spice) continue;
      if (input.max_spice !== undefined && dish.spice_level > input.max_spice) continue;

      const etaInfo = estimateEtaMinutes(
        dish.prep_minutes,
        rest.lat,
        rest.lng,
        user.lat,
        user.lng,
      );
      if (input.max_eta_minutes !== undefined && etaInfo.eta_minutes > input.max_eta_minutes) {
        continue;
      }

      if (queryLower && !restTextMatches) {
        const dishMatches =
          dish.name.toLowerCase().includes(queryLower) ||
          (queryTokens.length > 1 &&
            queryTokens.every((tok) => dish.name.toLowerCase().includes(tok)));
        if (!dishMatches) continue;
      }

      matchingDishes.push({
        ...dish,
        eta_minutes: etaInfo.eta_minutes,
        safe: true,
      });
    }

    if (matchingDishes.length === 0) continue;

    matchingDishes.sort((a, b) => b.rating - a.rating || a.price - b.price);
    const minEta = Math.min(...matchingDishes.map((d) => d.eta_minutes));
    const sanitized = sanitizeUntrustedText(rest.description);

    results.push({
      id: rest.id,
      name: rest.name,
      city: rest.city,
      cuisine: rest.cuisine,
      untrusted_description: sanitized.safe_text,
      injection_suspected: sanitized.injection_suspected,
      rating: rest.rating,
      open_hours: rest.open_hours,
      is_open: rest.is_open,
      open_now: openCheck.open,
      closed_reason: openCheck.reason,
      price_band: rest.price_band,
      distance_km,
      travel_minutes,
      min_eta_minutes: minEta,
      matching_dish_count: matchingDishes.length,
      sample_dishes: matchingDishes.slice(0, 5),
    });
  }

  // Sort by open first, then rating desc, then shortest ETA
  results.sort((a, b) => {
    if (a.open_now !== b.open_now) return a.open_now ? -1 : 1;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return (a.min_eta_minutes ?? 999) - (b.min_eta_minutes ?? 999);
  });

  const offset = input.offset ?? 0;
  const limit = input.limit ?? 10;
  const totalMatching = results.length;
  const paged = results.slice(offset, offset + limit);
  const response: {
    city: string;
    city_available: boolean;
    effective_diet: string;
    excluded_allergens: string[];
    count: number;
    total_matching: number;
    offset: number;
    has_more: boolean;
    restaurants: RestaurantSearchResult[];
    notice?: string;
  } = {
    city: normalizedCity,
    city_available: true,
    effective_diet: strictDiet,
    excluded_allergens: mergedAllergens,
    count: paged.length,
    total_matching: totalMatching,
    offset,
    has_more: offset + paged.length < totalMatching,
    restaurants: paged,
  };

  if (paged.length === 0) {
    response.notice =
      'No open restaurants matched all constraints (city, diet, allergens, price, spice, ETA). Consider broadening price/ETA/cuisine without relaxing dietary/allergen safety.';
  }
  return response;
}

export function getMenu(
  db: AppDb,
  user: UserProfile,
  input: GetMenuInput,
): {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    untrusted_description: string;
    injection_suspected: boolean;
    rating: number;
    open_hours: string;
    is_open: boolean;
    open_now: boolean;
    closed_reason: string | null;
    distance_km: number;
    travel_minutes: number;
  };
  effective_diet: string;
  excluded_allergens: string[];
  dishes: SafeDishView[];
  total_dishes: number;
  offset: number;
  has_more: boolean;
  filtered_out_count: number;
} {
  const rest = getRestaurantById(db, input.restaurant_id);
  const openCheck = checkRestaurantOpen(rest);
  const { distance_km, travel_minutes } = estimateTravelMinutes(
    rest.lat,
    rest.lng,
    user.lat,
    user.lng,
  );
  const strictDiet = effectiveDiet(user.diet, input.diet);
  const mergedAllergens = [...(user.allergens ?? []), ...(input.exclude_allergens ?? [])];
  const queryLower = input.query?.trim().toLowerCase() ?? '';

  const dishRows = db
    .prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC')
    .all(rest.id) as DishRow[];

  const dishes: SafeDishView[] = [];
  let filteredOutCount = 0;

  for (const dRow of dishRows) {
    const dish = rowToDish(dRow);
    if (queryLower && !dish.name.toLowerCase().includes(queryLower)) continue;
    if (input.max_price !== undefined && dish.price > input.max_price) continue;
    if (input.min_spice !== undefined && dish.spice_level < input.min_spice) continue;
    if (input.max_spice !== undefined && dish.spice_level > input.max_spice) continue;

    const etaInfo = estimateEtaMinutes(dish.prep_minutes, rest.lat, rest.lng, user.lat, user.lng);
    if (input.max_eta_minutes !== undefined && etaInfo.eta_minutes > input.max_eta_minutes) {
      continue;
    }

    const safety = checkDishSafety(dish, user, {
      diet: input.diet,
      exclude_allergens: input.exclude_allergens,
    });
    if (!safety.safe) {
      filteredOutCount += 1;
      if (input.include_unsafe) {
        dishes.push({
          ...dish,
          eta_minutes: etaInfo.eta_minutes,
          safe: false,
          excluded_reason: safety.reason ?? 'Unsafe for user profile',
        });
      }
      continue;
    }

    dishes.push({
      ...dish,
      eta_minutes: etaInfo.eta_minutes,
      safe: true,
    });
  }

  const sanitized = sanitizeUntrustedText(rest.description);
  const offset = input.offset ?? 0;
  const limit = input.limit ?? 25;
  const totalDishes = dishes.length;
  const pagedDishes = dishes.slice(offset, offset + limit);
  return {
    restaurant: {
      id: rest.id,
      name: rest.name,
      city: rest.city,
      cuisine: rest.cuisine,
      untrusted_description: sanitized.safe_text,
      injection_suspected: sanitized.injection_suspected,
      rating: rest.rating,
      open_hours: rest.open_hours,
      is_open: rest.is_open,
      open_now: openCheck.open,
      closed_reason: openCheck.reason,
      distance_km,
      travel_minutes,
    },
    effective_diet: strictDiet,
    excluded_allergens: mergedAllergens,
    dishes: pagedDishes,
    total_dishes: totalDishes,
    offset,
    has_more: offset + pagedDishes.length < totalDishes,
    filtered_out_count: filteredOutCount,
  };
}
