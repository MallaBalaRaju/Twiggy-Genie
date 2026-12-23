export const CITIES = [
  'Bengaluru',
  'Chennai',
  'Delhi',
  'Hyderabad',
  'Mumbai',
  'Pune',
] as const;
export type City = (typeof CITIES)[number];

/** Verified mean coordinates of restaurants in each city from data/dataset/restaurants.json */
export const CITY_COORDINATES: Record<City, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.96801, lng: 77.5871 },
  Chennai: { lat: 13.06893, lng: 80.27467 },
  Delhi: { lat: 28.62248, lng: 77.21457 },
  Hyderabad: { lat: 17.38923, lng: 78.48036 },
  Mumbai: { lat: 19.05897, lng: 72.87822 },
  Pune: { lat: 18.51159, lng: 73.87447 },
};

export const CUISINES = [
  'Biryani',
  'Chinese',
  'Desserts',
  'Healthy',
  'North Indian',
  'Seafood',
  'South Indian',
  'Street Food',
] as const;
export type Cuisine = (typeof CUISINES)[number];

/** User profile diet enum (mandatory contract) */
export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];

/** Dish veg_type enum (official dataset) */
export const VEG_TYPES = ['veg', 'egg', 'nonveg'] as const;
export type VegType = (typeof VEG_TYPES)[number];

/** Exact 7 canonical allergen tags present in data/dataset/dishes.json */
export const CANONICAL_ALLERGENS = [
  'dairy',
  'egg',
  'gluten',
  'peanut',
  'shellfish',
  'soy',
  'tree_nut',
] as const;
export type CanonicalAllergen = (typeof CANONICAL_ALLERGENS)[number];

export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'PLACED',
  'ACCEPTED',
]);

export const DEFAULT_DELIVERY_FEE_INR = 35;
export const DEFAULT_TAX_RATE = 0.05;
export const DEFAULT_HIGH_VALUE_THRESHOLD_INR = 2000;
export const DEFAULT_CONFIRMATION_TTL_SECONDS = 300;
export const DEFAULT_MAX_ITEM_QUANTITY = 20;
export const DEFAULT_USER_BUDGET_INR = 500;
export const MIN_BUDGET_INR = 50;
export const MAX_BUDGET_INR = 50000;

export const SPICE_MIN = 0; // Actual dataset contains spice_level 0..5 (430 dishes have 0)
export const SPICE_MAX = 5;

export const ALLERGEN_ALIASES: Record<string, CanonicalAllergen> = {
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  butter: 'dairy',
  ghee: 'dairy',
  paneer: 'dairy',
  cream: 'dairy',
  curd: 'dairy',
  egg: 'egg',
  eggs: 'egg',
  gluten: 'gluten',
  wheat: 'gluten',
  maida: 'gluten',
  barley: 'gluten',
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  shrimps: 'shellfish',
  crab: 'shellfish',
  crabs: 'shellfish',
  lobster: 'shellfish',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',
  tofu: 'soy',
  tree_nut: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  nut: 'tree_nut',
  nuts: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  walnut: 'tree_nut',
  walnuts: 'tree_nut',
  pistachio: 'tree_nut',
  pistachios: 'tree_nut',
  hazelnut: 'tree_nut',
};

/**
 * Secondary dish-name caution keywords used for defense in depth
 * (catches both un-tagged dataset cases like "Fish Fry" when user reports "fish" allergy,
 * and ensures alias/typo coverage).
 */
export const ALLERGEN_NAME_KEYWORDS: Record<string, string[]> = {
  dairy: ['paneer', 'butter', 'cheese', 'milk', 'ghee', 'curd', 'cream', 'custard', 'rasmalai', 'gulab jamun', 'makhani', 'dahi'],
  egg: ['egg', 'omelette', 'brownie'],
  gluten: ['paratha', 'roti', 'naan', 'bhature', 'pav', 'bread', 'noodles', 'bun', 'upma', 'puri', 'manchurian', 'dabeli', 'roll', 'brownie', 'gulab jamun'],
  peanut: ['peanut', 'groundnut', 'chikki', 'dabeli', 'bhel puri', 'vada pav', 'kung pao'],
  shellfish: ['prawn', 'shrimp', 'crab', 'lobster', 'shellfish', 'mussel', 'oyster'],
  soy: ['soy', 'soya', 'tofu', 'schezwan', 'hakka', 'manchurian', 'chilli paneer', 'kung pao'],
  tree_nut: ['cashew', 'almond', 'walnut', 'pistachio', 'hazelnut', 'rasmalai', 'chikki', 'korma'],
  fish: ['fish', 'salmon', 'tuna', 'pomfret', 'kingfish', 'mackerel', 'sardine'],
  sesame: ['sesame', 'til', 'tahini'],
};
