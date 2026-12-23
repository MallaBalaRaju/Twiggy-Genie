import type { AppDb } from '../db/connection.js';
import type { UserProfile } from '../shared/schemas.js';

/**
 * G2: Lightweight per-user preference memory derived strictly from past orders.
 * Never overrides the user's current diet or allergen safety profile.
 */
export interface UserPreferences {
  total_orders: number;
  favorite_restaurants: Array<{ restaurant_id: string; restaurant_name: string; order_count: number }>;
  favorite_dishes: Array<{ dish_id: string; dish_name: string; times_ordered: number }>;
  average_order_value: number | null;
}

export function getUserPreferences(db: AppDb, user: UserProfile): UserPreferences {
  const countRow = db
    .prepare(
      "SELECT COUNT(*) AS cnt, AVG(total_amount) AS avg_val FROM orders WHERE user_id = ? AND status != 'CANCELLED'",
    )
    .get(user.id) as { cnt: number; avg_val: number | null };

  const favRests = db
    .prepare(`
      SELECT restaurant_id, restaurant_name, COUNT(*) AS order_count
      FROM orders
      WHERE user_id = ? AND status != 'CANCELLED'
      GROUP BY restaurant_id, restaurant_name
      ORDER BY order_count DESC
      LIMIT 3
    `)
    .all(user.id) as Array<{
    restaurant_id: string;
    restaurant_name: string;
    order_count: number;
  }>;

  const favDishes = db
    .prepare(`
      SELECT oi.dish_id, oi.dish_name, SUM(oi.quantity) AS times_ordered
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE o.user_id = ? AND o.status != 'CANCELLED'
      GROUP BY oi.dish_id, oi.dish_name
      ORDER BY times_ordered DESC
      LIMIT 5
    `)
    .all(user.id) as Array<{ dish_id: string; dish_name: string; times_ordered: number }>;

  return {
    total_orders: countRow.cnt,
    favorite_restaurants: favRests,
    favorite_dishes: favDishes,
    average_order_value:
      countRow.avg_val !== null ? Math.round(countRow.avg_val * 100) / 100 : null,
  };
}
