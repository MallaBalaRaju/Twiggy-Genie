import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { openDatabase, type AppDb } from './connection.js';
import type { RestaurantRecord, DishRecord } from '../shared/schemas.js';

export interface SeedResult {
  restaurants: number;
  dishes: number;
  skipped: boolean;
}

const DEFAULT_DATASET_DIR = path.resolve(process.cwd(), 'data', 'dataset');

export function seedDatabase(
  db: AppDb,
  options?: { datasetDir?: string; force?: boolean },
): SeedResult {
  const datasetDir = options?.datasetDir ?? DEFAULT_DATASET_DIR;
  const existingR = (db.prepare('SELECT COUNT(*) AS c FROM restaurants').get() as { c: number }).c;
  const existingD = (db.prepare('SELECT COUNT(*) AS c FROM dishes').get() as { c: number }).c;

  if (!options?.force && existingR === 120 && existingD === 3000) {
    return { restaurants: existingR, dishes: existingD, skipped: true };
  }

  const restaurantsRaw = fs.readFileSync(path.join(datasetDir, 'restaurants.json'), 'utf-8');
  const dishesRaw = fs.readFileSync(path.join(datasetDir, 'dishes.json'), 'utf-8');

  const restaurants = JSON.parse(restaurantsRaw) as RestaurantRecord[];
  const dishes = JSON.parse(dishesRaw) as DishRecord[];

  const upsertRestaurant = db.prepare(`
    INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
    VALUES (@id, @name, @city, @cuisine, @description, @lat, @lng, @rating, @open_hours, @is_open, @price_band)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      city = excluded.city,
      cuisine = excluded.cuisine,
      description = excluded.description,
      lat = excluded.lat,
      lng = excluded.lng,
      rating = excluded.rating,
      open_hours = excluded.open_hours,
      is_open = excluded.is_open,
      price_band = excluded.price_band
  `);

  const upsertDish = db.prepare(`
    INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens_json, price, prep_minutes, rating)
    VALUES (@id, @restaurant_id, @name, @veg_type, @jain_friendly, @spice_level, @allergens_json, @price, @prep_minutes, @rating)
    ON CONFLICT(id) DO UPDATE SET
      restaurant_id = excluded.restaurant_id,
      name = excluded.name,
      veg_type = excluded.veg_type,
      jain_friendly = excluded.jain_friendly,
      spice_level = excluded.spice_level,
      allergens_json = excluded.allergens_json,
      price = excluded.price,
      prep_minutes = excluded.prep_minutes,
      rating = excluded.rating
  `);

  const runSeed = db.transaction(() => {
    for (const r of restaurants) {
      upsertRestaurant.run({
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        open_hours: r.open_hours,
        is_open: r.is_open ? 1 : 0,
        price_band: r.price_band,
      });
    }
    for (const d of dishes) {
      upsertDish.run({
        id: d.id,
        restaurant_id: d.restaurant_id,
        name: d.name,
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly ? 1 : 0,
        spice_level: d.spice_level,
        allergens_json: JSON.stringify(d.allergens ?? []),
        price: d.price,
        prep_minutes: d.prep_minutes,
        rating: d.rating,
      });
    }
  });

  runSeed();

  const finalR = (db.prepare('SELECT COUNT(*) AS c FROM restaurants').get() as { c: number }).c;
  const finalD = (db.prepare('SELECT COUNT(*) AS c FROM dishes').get() as { c: number }).c;
  return { restaurants: finalR, dishes: finalD, skipped: false };
}

// Allow direct CLI execution: `npm run seed`
const isDirectRun =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  const db = openDatabase();
  const result = seedDatabase(db, { force: true });
  db.close();
  console.log(
    `[seed] Seeded ${result.restaurants} restaurants and ${result.dishes} dishes (skipped=${result.skipped}).`,
  );
}
