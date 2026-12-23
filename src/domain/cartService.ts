import type { AppDb } from '../db/connection.js';
import { AppError } from './errors.js';
import { getDishById, getRestaurantById } from './catalogService.js';
import { estimateEtaMinutes } from './geo.js';
import { checkDishSafety, checkRestaurantOpen } from './guardrails.js';
import {
  DEFAULT_DELIVERY_FEE_INR,
  DEFAULT_MAX_ITEM_QUANTITY,
  DEFAULT_TAX_RATE,
} from '../shared/constants.js';
import type {
  AddToCartInput,
  RemoveCartItemInput,
  UpdateCartItemInput,
  UserProfile,
} from '../shared/schemas.js';

export function getDeliveryFee(): number {
  const raw = Number(process.env.DELIVERY_FEE_INR);
  return Number.isFinite(raw) && raw >= 0 ? raw : DEFAULT_DELIVERY_FEE_INR;
}

export function getTaxRate(): number {
  const raw = Number(process.env.TAX_RATE);
  return Number.isFinite(raw) && raw >= 0 && raw <= 0.5 ? raw : DEFAULT_TAX_RATE;
}

export function getMaxItemQuantity(): number {
  const raw = Number(process.env.MAX_ITEM_QUANTITY);
  return Number.isInteger(raw) && raw >= 1 ? raw : DEFAULT_MAX_ITEM_QUANTITY;
}

export function roundMoney(amount: number): number {
  return Math.round(amount * 100) / 100;
}

export interface CartItemView {
  dish_id: string;
  dish_name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
}

export interface CartView {
  user_id: string;
  version: number;
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_city: string | null;
  restaurant_open: boolean | null;
  items: CartItemView[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total_amount: number;
  eta_minutes: number | null;
  delivery_address: string;
  updated_at: string;
}

function ensureCartRow(db: AppDb, userId: string): { restaurant_id: string | null; version: number; updated_at: string } {
  const row = db
    .prepare('SELECT restaurant_id, version, updated_at FROM carts WHERE user_id = ?')
    .get(userId) as { restaurant_id: string | null; version: number; updated_at: string } | undefined;
  if (row) return row;

  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO carts (user_id, restaurant_id, version, updated_at) VALUES (?, NULL, 1, ?)',
  ).run(userId, now);
  return { restaurant_id: null, version: 1, updated_at: now };
}

export function invalidatePendingPreviews(db: AppDb, userId: string): void {
  db.prepare(
    "UPDATE order_previews SET status = 'INVALIDATED' WHERE user_id = ? AND status = 'PENDING'",
  ).run(userId);
}

function bumpCart(db: AppDb, userId: string, restaurantId: string | null): void {
  const now = new Date().toISOString();
  ensureCartRow(db, userId);
  db.prepare(
    'UPDATE carts SET restaurant_id = ?, version = version + 1, updated_at = ? WHERE user_id = ?',
  ).run(restaurantId, now, userId);
  invalidatePendingPreviews(db, userId);
}

export function viewCart(db: AppDb, user: UserProfile): CartView {
  const cartRow = ensureCartRow(db, user.id);
  const rows = db
    .prepare(`
      SELECT ci.dish_id, ci.quantity, d.name, d.price, d.veg_type, d.jain_friendly,
             d.spice_level, d.allergens_json, d.prep_minutes, d.restaurant_id
      FROM cart_items ci
      JOIN dishes d ON d.id = ci.dish_id
      WHERE ci.user_id = ?
      ORDER BY ci.dish_id ASC
    `)
    .all(user.id) as Array<{
    dish_id: string;
    quantity: number;
    name: string;
    price: number;
    veg_type: 'veg' | 'egg' | 'nonveg';
    jain_friendly: number;
    spice_level: number;
    allergens_json: string;
    prep_minutes: number;
    restaurant_id: string;
  }>;

  if (rows.length === 0) {
    return {
      user_id: user.id,
      version: cartRow.version,
      restaurant_id: null,
      restaurant_name: null,
      restaurant_city: null,
      restaurant_open: null,
      items: [],
      item_count: 0,
      subtotal: 0,
      delivery_fee: 0,
      tax: 0,
      total_amount: 0,
      eta_minutes: null,
      delivery_address: user.address,
      updated_at: cartRow.updated_at,
    };
  }

  const restId = rows[0].restaurant_id;
  const rest = getRestaurantById(db, restId);
  const openCheck = checkRestaurantOpen(rest);

  const items: CartItemView[] = rows.map((r) => ({
    dish_id: r.dish_id,
    dish_name: r.name,
    quantity: r.quantity,
    unit_price: r.price,
    line_total: roundMoney(r.price * r.quantity),
    veg_type: r.veg_type,
    jain_friendly: r.jain_friendly === 1,
    spice_level: r.spice_level,
    allergens: JSON.parse(r.allergens_json) as string[],
    prep_minutes: r.prep_minutes,
  }));

  const subtotal = roundMoney(items.reduce((acc, it) => acc + it.line_total, 0));
  const deliveryFee = getDeliveryFee();
  const tax = roundMoney(subtotal * getTaxRate());
  const totalAmount = roundMoney(subtotal + deliveryFee + tax);
  const maxPrep = Math.max(...items.map((it) => it.prep_minutes));
  const etaInfo = estimateEtaMinutes(maxPrep, rest.lat, rest.lng, user.lat, user.lng);

  return {
    user_id: user.id,
    version: cartRow.version,
    restaurant_id: rest.id,
    restaurant_name: rest.name,
    restaurant_city: rest.city,
    restaurant_open: openCheck.open,
    items,
    item_count: items.reduce((acc, it) => acc + it.quantity, 0),
    subtotal,
    delivery_fee: deliveryFee,
    tax,
    total_amount: totalAmount,
    eta_minutes: etaInfo.eta_minutes,
    delivery_address: user.address,
    updated_at: cartRow.updated_at,
  };
}

export function addToCart(db: AppDb, user: UserProfile, input: AddToCartInput): CartView {
  const maxQty = getMaxItemQuantity();
  if (input.quantity < 1 || input.quantity > maxQty) {
    throw new AppError(
      'INVALID_QUANTITY',
      `Quantity must be between 1 and ${maxQty}.`,
      400,
    );
  }

  const dish = getDishById(db, input.dish_id);
  const rest = getRestaurantById(db, dish.restaurant_id);

  // Guardrail 1: Closed restaurant check
  const openCheck = checkRestaurantOpen(rest);
  if (!openCheck.open) {
    throw new AppError('RESTAURANT_CLOSED', openCheck.reason ?? 'Restaurant is closed.', 409);
  }

  // Guardrail 2: Diet and allergen enforcement
  const safety = checkDishSafety(dish, user);
  if (!safety.safe) {
    throw new AppError(
      'SAFETY_VIOLATION',
      `Cannot add "${dish.name}" (${dish.id}): ${safety.reason}`,
      400,
      { dish_id: dish.id, reason: safety.reason },
    );
  }

  const tx = db.transaction(() => {
    const cartRow = ensureCartRow(db, user.id);
    if (cartRow.restaurant_id && cartRow.restaurant_id !== rest.id) {
      if (!input.replace_cart) {
        throw new AppError(
          'CART_RESTAURANT_CONFLICT',
          `Your cart already contains items from ${cartRow.restaurant_id}. Remove them or pass replace_cart=true to switch to ${rest.name} (${rest.id}).`,
          409,
          { current_restaurant_id: cartRow.restaurant_id, requested_restaurant_id: rest.id },
        );
      }
      db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    }

    const existing = db
      .prepare('SELECT quantity FROM cart_items WHERE user_id = ? AND dish_id = ?')
      .get(user.id, dish.id) as { quantity: number } | undefined;
    const nextQty = (existing?.quantity ?? 0) + input.quantity;
    if (nextQty > maxQty) {
      throw new AppError(
        'INVALID_QUANTITY',
        `Total quantity for "${dish.name}" cannot exceed ${maxQty} (requested total: ${nextQty}).`,
        400,
      );
    }

    db.prepare(`
      INSERT INTO cart_items (user_id, dish_id, quantity)
      VALUES (?, ?, ?)
      ON CONFLICT(user_id, dish_id) DO UPDATE SET quantity = excluded.quantity
    `).run(user.id, dish.id, nextQty);

    bumpCart(db, user.id, rest.id);
    return viewCart(db, user);
  });

  return tx();
}

export function updateCartItem(
  db: AppDb,
  user: UserProfile,
  input: UpdateCartItemInput,
): CartView {
  const maxQty = getMaxItemQuantity();
  if (input.quantity < 0 || input.quantity > maxQty) {
    throw new AppError(
      'INVALID_QUANTITY',
      `Quantity must be between 0 and ${maxQty}.`,
      400,
    );
  }

  const normalizedDishId = input.dish_id.trim().toUpperCase();

  const tx = db.transaction(() => {
    const existing = db
      .prepare('SELECT quantity FROM cart_items WHERE user_id = ? AND dish_id = ?')
      .get(user.id, normalizedDishId) as { quantity: number } | undefined;
    if (!existing) {
      throw new AppError(
        'CART_ITEM_NOT_FOUND',
        `Dish "${normalizedDishId}" is not in your cart.`,
        404,
      );
    }

    if (input.quantity === 0) {
      db.prepare('DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?').run(
        user.id,
        normalizedDishId,
      );
      const remaining = (
        db.prepare('SELECT COUNT(*) AS c FROM cart_items WHERE user_id = ?').get(user.id) as {
          c: number;
        }
      ).c;
      const cartRow = ensureCartRow(db, user.id);
      bumpCart(db, user.id, remaining === 0 ? null : cartRow.restaurant_id);
      return viewCart(db, user);
    }

    // Re-check dish safety and restaurant open status on every edit
    const dish = getDishById(db, normalizedDishId);
    const rest = getRestaurantById(db, dish.restaurant_id);
    const openCheck = checkRestaurantOpen(rest);
    if (!openCheck.open) {
      throw new AppError('RESTAURANT_CLOSED', openCheck.reason ?? 'Restaurant is closed.', 409);
    }
    const safety = checkDishSafety(dish, user);
    if (!safety.safe) {
      throw new AppError(
        'SAFETY_VIOLATION',
        `Cannot keep "${dish.name}" (${dish.id}): ${safety.reason}`,
        400,
      );
    }

    db.prepare('UPDATE cart_items SET quantity = ? WHERE user_id = ? AND dish_id = ?').run(
      input.quantity,
      user.id,
      normalizedDishId,
    );
    bumpCart(db, user.id, rest.id);
    return viewCart(db, user);
  });

  return tx();
}

export function removeCartItem(
  db: AppDb,
  user: UserProfile,
  input: RemoveCartItemInput,
): CartView {
  return updateCartItem(db, user, { dish_id: input.dish_id, quantity: 0 });
}

export function clearCart(db: AppDb, user: UserProfile): CartView {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    bumpCart(db, user.id, null);
    return viewCart(db, user);
  });
  return tx();
}
