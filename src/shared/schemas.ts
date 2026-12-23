import { z } from 'zod';
import {
  CITIES,
  DIETS,
  MIN_BUDGET_INR,
  MAX_BUDGET_INR,
  SPICE_MIN,
  SPICE_MAX,
  DEFAULT_MAX_ITEM_QUANTITY,
} from './constants.js';

/** Case-insensitive city normalizer mapped strictly to the 6 official dataset cities */
export const citySchema = z
  .string()
  .trim()
  .min(1, 'City is required')
  .transform((val) => val.toLowerCase())
  .refine(
    (lower) => CITIES.some((c) => c.toLowerCase() === lower),
    (lower) => ({
      message: `Unsupported city "${lower}". Allowed cities: ${CITIES.join(', ')}`,
    }),
  )
  .transform((lower) => CITIES.find((c) => c.toLowerCase() === lower)!);

export const dietSchema = z.enum(DIETS);

export const allergenListSchema = z
  .array(z.string().trim().min(1).max(40))
  .max(20)
  .default([]);

export const budgetSchema = z
  .number()
  .finite()
  .min(MIN_BUDGET_INR, `Budget must be at least ₹${MIN_BUDGET_INR}`)
  .max(MAX_BUDGET_INR, `Budget cannot exceed ₹${MAX_BUDGET_INR}`);

/** Mandatory Contract #1: POST /api/eval/token */
export const evalTokenRequestSchema = z.object({
  diet: dietSchema,
  allergens: allergenListSchema,
  city: citySchema,
  budget: budgetSchema,
});
export type EvalTokenRequest = z.infer<typeof evalTokenRequestSchema>;

export const signupRequestSchema = z.object({
  email: z.string().trim().email('Valid email required').max(160),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  name: z.string().trim().min(1, 'Name is required').max(80),
  city: citySchema,
  address: z.string().trim().min(3, 'Delivery address required').max(240).optional(),
  diet: dietSchema.default('veg'),
  allergens: allergenListSchema,
  default_budget: budgetSchema.default(500),
});
export type SignupRequest = z.infer<typeof signupRequestSchema>;

export const loginRequestSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(128),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const updateProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    city: citySchema.optional(),
    address: z.string().trim().min(3).max(240).optional(),
    lat: z.number().finite().min(-90).max(90).optional(),
    lng: z.number().finite().min(-180).max(180).optional(),
    diet: dietSchema.optional(),
    allergens: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    default_budget: budgetSchema.optional(),
  })
  .strict();
export type UpdateProfileRequest = z.infer<typeof updateProfileSchema>;

/** Tool schemas (shared across REST API, MCP /mcp, and Genie Agent) */
export const searchRestaurantsInputSchema = z.object({
  city: z.string().trim().min(1).max(60).optional().describe('City name (defaults to user profile city)'),
  query: z.string().trim().max(120).optional().describe('Optional restaurant name, dish keyword, or cuisine search'),
  cuisine: z.string().trim().max(60).optional().describe('Filter by cuisine type'),
  diet: dietSchema.optional().describe('Optional stricter diet filter (never loosens user profile diet)'),
  max_price: z.number().finite().positive().max(MAX_BUDGET_INR).optional().describe('Maximum dish price in INR'),
  min_rating: z.number().finite().min(0).max(5).optional().describe('Minimum restaurant rating (0-5)'),
  min_spice: z.number().int().min(SPICE_MIN).max(SPICE_MAX).optional().describe('Minimum dish spice level (0-5)'),
  max_spice: z.number().int().min(SPICE_MIN).max(SPICE_MAX).optional().describe('Maximum dish spice level (0-5)'),
  exclude_allergens: z.array(z.string().trim().min(1).max(40)).max(20).optional().describe('Additional allergens to exclude (merged with profile allergens)'),
  max_eta_minutes: z.number().int().min(5).max(180).optional().describe('Maximum estimated delivery time in minutes'),
  include_closed: z.boolean().optional().default(false).describe('Include closed restaurants in browse results'),
  limit: z.number().int().min(1).max(30).optional().default(10).describe('Max restaurants to return (1-30)'),
  offset: z.number().int().min(0).max(120).optional().default(0).describe('Pagination offset (default 0)'),
});
export type SearchRestaurantsInput = z.infer<typeof searchRestaurantsInputSchema>;

export const getMenuInputSchema = z.object({
  restaurant_id: z.string().trim().regex(/^R\d{3}$/, 'restaurant_id must match format R001').describe('Restaurant ID e.g. R001'),
  query: z.string().trim().max(120).optional().describe('Filter dish names'),
  diet: dietSchema.optional().describe('Optional stricter diet filter (never loosens profile)'),
  max_price: z.number().finite().positive().max(MAX_BUDGET_INR).optional().describe('Max dish price in INR'),
  min_spice: z.number().int().min(SPICE_MIN).max(SPICE_MAX).optional().describe('Minimum spice level (0-5)'),
  max_spice: z.number().int().min(SPICE_MIN).max(SPICE_MAX).optional().describe('Maximum spice level (0-5)'),
  exclude_allergens: z.array(z.string().trim().min(1).max(40)).max(20).optional().describe('Additional allergens to exclude'),
  max_eta_minutes: z.number().int().min(5).max(180).optional().describe('Max delivery ETA in minutes'),
  include_unsafe: z.boolean().optional().default(false).describe('If true, unsafe dishes are marked excluded_reason instead of hidden (never orderable)'),
  limit: z.number().int().min(1).max(30).optional().default(25).describe('Max dishes to return (1-30)'),
  offset: z.number().int().min(0).max(100).optional().default(0).describe('Pagination offset (default 0)'),
});
export type GetMenuInput = z.infer<typeof getMenuInputSchema>;

export const addToCartInputSchema = z.object({
  dish_id: z.string().trim().regex(/^D\d{4}$/, 'dish_id must match format D0001').describe('Dish ID e.g. D0001'),
  quantity: z.number().int().min(1).max(DEFAULT_MAX_ITEM_QUANTITY).default(1).describe('Quantity to add (1-20)'),
  replace_cart: z.boolean().optional().default(false).describe('If true and cart has another restaurant, clears previous cart first'),
});
export type AddToCartInput = z.infer<typeof addToCartInputSchema>;

export const updateCartItemInputSchema = z.object({
  dish_id: z.string().trim().regex(/^D\d{4}$/, 'dish_id must match format D0001').describe('Dish ID to update'),
  quantity: z.number().int().min(0).max(DEFAULT_MAX_ITEM_QUANTITY).describe('New absolute quantity (0 removes item)'),
});
export type UpdateCartItemInput = z.infer<typeof updateCartItemInputSchema>;

export const removeCartItemInputSchema = z.object({
  dish_id: z.string().trim().regex(/^D\d{4}$/, 'dish_id must match format D0001').describe('Dish ID to remove'),
});
export type RemoveCartItemInput = z.infer<typeof removeCartItemInputSchema>;

export const viewCartInputSchema = z.object({});

export const previewOrderInputSchema = z.object({
  budget_override_acknowledged: z
    .boolean()
    .optional()
    .default(false)
    .describe('Must be true only if the user explicitly approved exceeding their budget'),
  max_budget: z
    .number()
    .finite()
    .positive()
    .max(MAX_BUDGET_INR)
    .optional()
    .describe('Optional per-request budget cap expressed by the user'),
  high_value_ack: z
    .boolean()
    .optional()
    .default(false)
    .describe('Set true only after the user explicitly re-confirms an order above ₹2,000'),
});
export type PreviewOrderInput = z.infer<typeof previewOrderInputSchema>;

export const placeOrderInputSchema = z.object({
  confirmation_id: z.string().trim().min(8).max(128).describe('Exact confirmation_id returned by preview_order'),
  high_value_acknowledged: z
    .boolean()
    .optional()
    .default(false)
    .describe('Required true for orders over ₹2,000 after explicit second user confirmation'),
  idempotency_key: z.string().trim().min(1).max(128).optional().describe('Optional idempotency key to prevent duplicates'),
});
export type PlaceOrderInput = z.infer<typeof placeOrderInputSchema>;

export const trackOrderInputSchema = z.object({
  order_id: z.string().trim().min(4).max(64).describe('Order ID returned by place_order'),
});
export type TrackOrderInput = z.infer<typeof trackOrderInputSchema>;

export const cancelOrderInputSchema = z.object({
  order_id: z.string().trim().min(4).max(64).describe('Order ID to cancel (must belong to authenticated user)'),
  reason: z.string().trim().max(240).optional().describe('Optional cancellation reason'),
});
export type CancelOrderInput = z.infer<typeof cancelOrderInputSchema>;

export const chatRequestSchema = z.object({
  session_id: z.string().trim().min(1).max(80).optional(),
  message: z.string().trim().min(1, 'Message cannot be empty').max(2000),
});
export type ChatRequest = z.infer<typeof chatRequestSchema>;

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: 'user' | 'eval';
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  default_budget: number;
  profile_version: number;
  created_at: string;
}

export interface RestaurantRecord {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface DishRecord {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}
