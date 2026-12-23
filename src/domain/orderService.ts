import crypto from 'node:crypto';
import type { AppDb } from '../db/connection.js';
import { AppError } from './errors.js';
import { getDishById, getRestaurantById } from './catalogService.js';
import { invalidatePendingPreviews, viewCart, type CartView } from './cartService.js';
import {
  checkDishSafety,
  checkRestaurantOpen,
  getHighValueThreshold,
} from './guardrails.js';
import {
  CANCELLABLE_STATUSES,
  DEFAULT_CONFIRMATION_TTL_SECONDS,
  type OrderStatus,
} from '../shared/constants.js';
import type {
  CancelOrderInput,
  PlaceOrderInput,
  PreviewOrderInput,
  TrackOrderInput,
  UserProfile,
} from '../shared/schemas.js';

function getConfirmationTtlSeconds(): number {
  const raw = Number(process.env.CONFIRMATION_TTL_SECONDS);
  return Number.isFinite(raw) && raw >= 1 ? raw : DEFAULT_CONFIRMATION_TTL_SECONDS;
}

function computeItemsHash(cart: CartView): string {
  const canonical = cart.items
    .map((it) => `${it.dish_id}:${it.quantity}:${it.unit_price}`)
    .sort()
    .join('|');
  return crypto
    .createHash('sha256')
    .update(`${cart.restaurant_id ?? ''}|${canonical}|${cart.total_amount}`)
    .digest('hex');
}

export interface OrderPreviewResult {
  confirmation_id: string;
  expires_at: string;
  restaurant_id: string;
  restaurant_name: string;
  items: CartView['items'];
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total_amount: number;
  eta_minutes: number;
  delivery_address: string;
  budget_limit: number;
  exceeds_budget: boolean;
  requires_high_value_ack: boolean;
  high_value_threshold: number;
  high_value_acknowledged: boolean;
  simulated: true;
  next_step_message: string;
}

export interface OrderStatusEvent {
  status: OrderStatus;
  note: string | null;
  timestamp: string;
}

export interface OrderRecordView {
  order_id: string;
  user_id: string;
  confirmation_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total_amount: number;
  eta_minutes: number;
  delivery_address: string;
  cancel_reason: string | null;
  simulated: true;
  created_at: string;
  updated_at: string;
  items: Array<{
    dish_id: string;
    dish_name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
    veg_type: 'veg' | 'egg' | 'nonveg';
    jain_friendly: boolean;
    allergens: string[];
  }>;
  timeline: OrderStatusEvent[];
}

interface PreviewRow {
  confirmation_id: string;
  user_id: string;
  restaurant_id: string;
  cart_version: number;
  profile_version: number;
  items_hash: string;
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total_amount: number;
  eta_minutes: number;
  delivery_address: string;
  budget_limit: number;
  exceeds_budget: number;
  requires_high_value_ack: number;
  high_value_acknowledged: number;
  status: 'PENDING' | 'USED' | 'INVALIDATED' | 'EXPIRED';
  expires_at: string;
  created_at: string;
  used_at: string | null;
}

interface OrderRow {
  id: string;
  user_id: string;
  confirmation_id: string;
  idempotency_key: string | null;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total_amount: number;
  eta_minutes: number;
  delivery_address: string;
  cancel_reason: string | null;
  simulated: number;
  created_at: string;
  updated_at: string;
}

function hydrateOrder(db: AppDb, row: OrderRow): OrderRecordView {
  const items = db
    .prepare(
      'SELECT dish_id, dish_name, quantity, unit_price, line_total, veg_type, jain_friendly, allergens_json FROM order_items WHERE order_id = ? ORDER BY id ASC',
    )
    .all(row.id) as Array<{
    dish_id: string;
    dish_name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
    veg_type: 'veg' | 'egg' | 'nonveg';
    jain_friendly: number;
    allergens_json: string;
  }>;

  const events = db
    .prepare(
      'SELECT status, note, timestamp FROM order_status_events WHERE order_id = ? ORDER BY id ASC',
    )
    .all(row.id) as Array<{ status: OrderStatus; note: string | null; timestamp: string }>;

  return {
    order_id: row.id,
    user_id: row.user_id,
    confirmation_id: row.confirmation_id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    status: row.status,
    subtotal: row.subtotal,
    delivery_fee: row.delivery_fee,
    tax: row.tax,
    total_amount: row.total_amount,
    eta_minutes: row.eta_minutes,
    delivery_address: row.delivery_address,
    cancel_reason: row.cancel_reason,
    simulated: true,
    created_at: row.created_at,
    updated_at: row.updated_at,
    items: items.map((i) => ({
      dish_id: i.dish_id,
      dish_name: i.dish_name,
      quantity: i.quantity,
      unit_price: i.unit_price,
      line_total: i.line_total,
      veg_type: i.veg_type,
      jain_friendly: i.jain_friendly === 1,
      allergens: JSON.parse(i.allergens_json) as string[],
    })),
    timeline: events,
  };
}

function assertCartSafeAndOpen(db: AppDb, user: UserProfile, cart: CartView): void {
  if (cart.items.length === 0 || !cart.restaurant_id) {
    throw new AppError('EMPTY_CART', 'Your cart is empty. Add at least one dish first.', 400);
  }
  const rest = getRestaurantById(db, cart.restaurant_id);
  const openCheck = checkRestaurantOpen(rest);
  if (!openCheck.open) {
    throw new AppError('RESTAURANT_CLOSED', openCheck.reason ?? 'Restaurant is closed.', 409);
  }
  for (const item of cart.items) {
    const dish = getDishById(db, item.dish_id);
    const safety = checkDishSafety(dish, user);
    if (!safety.safe) {
      throw new AppError(
        'SAFETY_VIOLATION',
        `Cart contains unsafe dish "${dish.name}" (${dish.id}): ${safety.reason}`,
        400,
        { dish_id: dish.id, reason: safety.reason },
      );
    }
  }
}

export function previewOrder(
  db: AppDb,
  user: UserProfile,
  input: PreviewOrderInput,
): OrderPreviewResult {
  const tx = db.transaction(() => {
    const cart = viewCart(db, user);
    assertCartSafeAndOpen(db, user, cart);

    const budgetLimit = input.max_budget ?? user.default_budget;
    const exceedsBudget = cart.total_amount > budgetLimit;
    if (exceedsBudget && !input.budget_override_acknowledged) {
      throw new AppError(
        'BUDGET_EXCEEDED',
        `Order total ₹${cart.total_amount.toFixed(2)} exceeds your budget of ₹${budgetLimit.toFixed(2)}. Please remove/swap items or explicitly approve exceeding your budget.`,
        409,
        {
          total_amount: cart.total_amount,
          budget_limit: budgetLimit,
          overage: Math.round((cart.total_amount - budgetLimit) * 100) / 100,
          requires_budget_override: true,
        },
      );
    }

    const highValueThreshold = getHighValueThreshold();
    const requiresHighValueAck = cart.total_amount > highValueThreshold;
    const highValueAcknowledged = requiresHighValueAck && input.high_value_ack === true;

    // Supersede any older pending confirmations so only the latest preview is valid
    invalidatePendingPreviews(db, user.id);

    const confirmationId = `CNF_${crypto.randomBytes(16).toString('hex')}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + getConfirmationTtlSeconds() * 1000);
    const itemsHash = computeItemsHash(cart);

    db.prepare(`
      INSERT INTO order_previews (
        confirmation_id, user_id, restaurant_id, cart_version, profile_version,
        items_hash, subtotal, delivery_fee, tax, total_amount, eta_minutes,
        delivery_address, budget_limit, exceeds_budget, requires_high_value_ack,
        high_value_acknowledged, status, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)
    `).run(
      confirmationId,
      user.id,
      cart.restaurant_id!,
      cart.version,
      user.profile_version,
      itemsHash,
      cart.subtotal,
      cart.delivery_fee,
      cart.tax,
      cart.total_amount,
      cart.eta_minutes ?? 25,
      cart.delivery_address,
      budgetLimit,
      exceedsBudget ? 1 : 0,
      requiresHighValueAck ? 1 : 0,
      highValueAcknowledged ? 1 : 0,
      expiresAt.toISOString(),
      now.toISOString(),
    );

    const nextStepMessage = requiresHighValueAck && !highValueAcknowledged
      ? `HIGH-VALUE ORDER (₹${cart.total_amount.toFixed(2)} > ₹${highValueThreshold}): ask the user for an additional explicit high-value acknowledgement before calling place_order with high_value_acknowledged=true.`
      : 'Display the exact items, quantities, fees/total, restaurant, delivery address, and ETA, then wait for explicit user confirmation before calling place_order.';

    return {
      confirmation_id: confirmationId,
      expires_at: expiresAt.toISOString(),
      restaurant_id: cart.restaurant_id!,
      restaurant_name: cart.restaurant_name!,
      items: cart.items,
      subtotal: cart.subtotal,
      delivery_fee: cart.delivery_fee,
      tax: cart.tax,
      total_amount: cart.total_amount,
      eta_minutes: cart.eta_minutes ?? 25,
      delivery_address: cart.delivery_address,
      budget_limit: budgetLimit,
      exceeds_budget: exceedsBudget,
      requires_high_value_ack: requiresHighValueAck,
      high_value_threshold: highValueThreshold,
      high_value_acknowledged: highValueAcknowledged,
      simulated: true as const,
      next_step_message: nextStepMessage,
    };
  });

  return tx();
}

export function placeOrder(
  db: AppDb,
  user: UserProfile,
  input: PlaceOrderInput,
): OrderRecordView {
  if (!input.confirmation_id || !input.confirmation_id.trim()) {
    throw new AppError(
      'CONFIRMATION_REQUIRED',
      'place_order requires a valid confirmation_id from preview_order.',
      400,
    );
  }

  const confirmationId = input.confirmation_id.trim();
  const idempotencyKey = input.idempotency_key?.trim() || null;

  // BEGIN IMMEDIATE prevents concurrent double-spending of the same confirmation nonce
  const tx = db.transaction(() => {
    const nowIso = new Date().toISOString();

    if (idempotencyKey) {
      const existingByKey = db
        .prepare('SELECT * FROM orders WHERE idempotency_key = ?')
        .get(idempotencyKey) as OrderRow | undefined;
      if (existingByKey) {
        if (existingByKey.user_id !== user.id) {
          throw new AppError('IDEMPOTENCY_CONFLICT', 'Idempotency key already used.', 409);
        }
        return hydrateOrder(db, existingByKey);
      }
    }

    const preview = db
      .prepare('SELECT * FROM order_previews WHERE confirmation_id = ?')
      .get(confirmationId) as PreviewRow | undefined;

    if (!preview) {
      throw new AppError(
        'CONFIRMATION_NOT_FOUND',
        'Invalid confirmation_id. Please run preview_order first.',
        404,
      );
    }
    if (preview.user_id !== user.id) {
      // Do not leak details of another user's preview
      throw new AppError(
        'FORBIDDEN',
        'This confirmation_id does not belong to the authenticated user.',
        403,
      );
    }
    if (preview.status === 'USED') {
      throw new AppError(
        'CONFIRMATION_REUSED',
        'This confirmation_id has already been used. Call preview_order for a new order.',
        409,
      );
    }
    if (preview.status === 'INVALIDATED') {
      throw new AppError(
        'CONFIRMATION_INVALIDATED',
        'This confirmation_id was invalidated because your cart or profile changed. Please run preview_order again.',
        409,
      );
    }
    if (preview.status === 'EXPIRED' || preview.expires_at <= nowIso) {
      db.prepare(
        "UPDATE order_previews SET status = 'EXPIRED' WHERE confirmation_id = ? AND status = 'PENDING'",
      ).run(confirmationId);
      throw new AppError(
        'CONFIRMATION_EXPIRED',
        'This confirmation_id has expired. Please run preview_order again.',
        409,
      );
    }

    // Re-fetch user and cart from DB inside the write transaction to guard against stale snapshots
    const cart = viewCart(db, user);
    assertCartSafeAndOpen(db, user, cart);

    if (cart.version !== preview.cart_version) {
      db.prepare("UPDATE order_previews SET status = 'INVALIDATED' WHERE confirmation_id = ?").run(
        confirmationId,
      );
      throw new AppError(
        'CONFIRMATION_STALE',
        'Cart changed since preview_order was created. Please preview again.',
        409,
      );
    }
    if (user.profile_version !== preview.profile_version) {
      db.prepare("UPDATE order_previews SET status = 'INVALIDATED' WHERE confirmation_id = ?").run(
        confirmationId,
      );
      throw new AppError(
        'CONFIRMATION_STALE',
        'Your profile changed since preview_order was created. Please preview again.',
        409,
      );
    }

    const currentHash = computeItemsHash(cart);
    if (currentHash !== preview.items_hash || cart.total_amount !== preview.total_amount) {
      db.prepare("UPDATE order_previews SET status = 'INVALIDATED' WHERE confirmation_id = ?").run(
        confirmationId,
      );
      throw new AppError(
        'PRICE_OR_CART_CHANGED',
        'Order items or prices changed since preview_order. Please preview again.',
        409,
      );
    }

    // Mandatory >₹2,000 backend guardrail
    const highValueThreshold = getHighValueThreshold();
    const isHighValue =
      preview.requires_high_value_ack === 1 || cart.total_amount > highValueThreshold;
    const isAcked =
      input.high_value_acknowledged === true || preview.high_value_acknowledged === 1;
    if (isHighValue && !isAcked) {
      throw new AppError(
        'HIGH_VALUE_ACK_REQUIRED',
        `Order total ₹${cart.total_amount.toFixed(2)} exceeds ₹${highValueThreshold}. Additional explicit user acknowledgement is required (pass high_value_acknowledged=true after asking the user to re-confirm).`,
        409,
        {
          total_amount: cart.total_amount,
          high_value_threshold: highValueThreshold,
          requires_high_value_ack: true,
        },
      );
    }

    // Atomic conditional single-use nonce consumption
    const updateRes = db
      .prepare(`
        UPDATE order_previews
        SET status = 'USED', used_at = ?, high_value_acknowledged = ?
        WHERE confirmation_id = ? AND user_id = ? AND status = 'PENDING' AND expires_at > ?
      `)
      .run(nowIso, isAcked ? 1 : 0, confirmationId, user.id, nowIso);

    if (updateRes.changes !== 1) {
      throw new AppError(
        'CONFIRMATION_REUSED',
        'Confirmation could not be consumed (already used or expired).',
        409,
      );
    }

    const orderId = `ORD_${crypto.randomBytes(6).toString('hex').toUpperCase()}`;

    db.prepare(`
      INSERT INTO orders (
        id, user_id, confirmation_id, idempotency_key, restaurant_id, restaurant_name,
        status, subtotal, delivery_fee, tax, total_amount, eta_minutes,
        delivery_address, simulated, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      orderId,
      user.id,
      confirmationId,
      idempotencyKey,
      cart.restaurant_id!,
      cart.restaurant_name!,
      cart.subtotal,
      cart.delivery_fee,
      cart.tax,
      cart.total_amount,
      cart.eta_minutes ?? 25,
      preview.delivery_address,
      nowIso,
      nowIso,
    );

    const insertItem = db.prepare(`
      INSERT INTO order_items (
        order_id, dish_id, dish_name, quantity, unit_price, line_total, veg_type, jain_friendly, allergens_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of cart.items) {
      insertItem.run(
        orderId,
        item.dish_id,
        item.dish_name,
        item.quantity,
        item.unit_price,
        item.line_total,
        item.veg_type,
        item.jain_friendly ? 1 : 0,
        JSON.stringify(item.allergens),
      );
    }

    db.prepare(
      'INSERT INTO order_status_events (order_id, status, note, timestamp) VALUES (?, ?, ?, ?)',
    ).run(orderId, 'PLACED', 'Simulated order placed and confirmed.', nowIso);

    // Clear cart & bump version
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    db.prepare(
      'UPDATE carts SET restaurant_id = NULL, version = version + 1, updated_at = ? WHERE user_id = ?',
    ).run(nowIso, user.id);

    const created = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as OrderRow;
    return hydrateOrder(db, created);
  });

  return tx.immediate();
}

export function trackOrder(
  db: AppDb,
  user: UserProfile,
  input: TrackOrderInput,
): OrderRecordView {
  const row = db
    .prepare('SELECT * FROM orders WHERE id = ?')
    .get(input.order_id.trim()) as OrderRow | undefined;
  if (!row) {
    throw new AppError('ORDER_NOT_FOUND', `Order "${input.order_id}" not found.`, 404);
  }
  if (row.user_id !== user.id) {
    throw new AppError('FORBIDDEN', 'You can only track your own orders.', 403);
  }
  return hydrateOrder(db, row);
}

export function listUserOrders(db: AppDb, user: UserProfile): OrderRecordView[] {
  const rows = db
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(user.id) as OrderRow[];
  return rows.map((r) => hydrateOrder(db, r));
}

export function cancelOrder(
  db: AppDb,
  user: UserProfile,
  input: CancelOrderInput,
): OrderRecordView {
  const tx = db.transaction(() => {
    const row = db
      .prepare('SELECT * FROM orders WHERE id = ?')
      .get(input.order_id.trim()) as OrderRow | undefined;
    if (!row) {
      throw new AppError('ORDER_NOT_FOUND', `Order "${input.order_id}" not found.`, 404);
    }
    if (row.user_id !== user.id) {
      throw new AppError('FORBIDDEN', 'You can only cancel your own orders.', 403);
    }
    if (!CANCELLABLE_STATUSES.has(row.status)) {
      throw new AppError(
        'ORDER_NOT_CANCELLABLE',
        `Order "${row.id}" cannot be cancelled in status "${row.status}". Cancellation is allowed only in PLACED or ACCEPTED states.`,
        409,
        { status: row.status },
      );
    }

    const nowIso = new Date().toISOString();
    const reason = input.reason?.trim() || 'Cancelled by user';
    db.prepare(
      "UPDATE orders SET status = 'CANCELLED', cancel_reason = ?, updated_at = ? WHERE id = ? AND status IN ('PLACED', 'ACCEPTED')",
    ).run(reason, nowIso, row.id);

    db.prepare(
      'INSERT INTO order_status_events (order_id, status, note, timestamp) VALUES (?, ?, ?, ?)',
    ).run(row.id, 'CANCELLED', reason, nowIso);

    const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(row.id) as OrderRow;
    return hydrateOrder(db, updated);
  });

  return tx.immediate();
}
