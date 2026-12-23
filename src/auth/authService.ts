import crypto from 'node:crypto';
import type { AppDb } from '../db/connection.js';
import { AppError } from '../domain/errors.js';
import { getCityCenter } from '../domain/geo.js';
import { normalizeAllergens } from '../domain/guardrails.js';
import { hashPassword, verifyPassword } from './password.js';
import { signAccessToken } from './tokens.js';
import type {
  EvalTokenRequest,
  LoginRequest,
  SignupRequest,
  UpdateProfileRequest,
  UserProfile,
} from '../shared/schemas.js';

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  role: 'user' | 'eval';
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens_json: string;
  default_budget: number;
  profile_version: number;
  created_at: string;
}

function rowToProfile(row: UserRow): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet,
    allergens: JSON.parse(row.allergens_json) as string[],
    default_budget: row.default_budget,
    profile_version: row.profile_version,
    created_at: row.created_at,
  };
}

export function getUserProfile(db: AppDb, userId: string): UserProfile {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow | undefined;
  if (!row) {
    throw new AppError('USER_NOT_FOUND', 'Authenticated user no longer exists.', 401);
  }
  return rowToProfile(row);
}

export async function signupUser(
  db: AppDb,
  input: SignupRequest,
): Promise<{ user: UserProfile; token: string }> {
  const email = input.email.trim().toLowerCase();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    throw new AppError('EMAIL_EXISTS', 'An account with this email already exists.', 409);
  }

  const id = `U_${crypto.randomUUID()}`;
  const passwordHash = await hashPassword(input.password);
  const center = getCityCenter(input.city);
  const allergens = normalizeAllergens(input.allergens).tags;
  const now = new Date().toISOString();
  const address = input.address?.trim() || `${input.city} City Center`;

  db.prepare(`
    INSERT INTO users (id, email, password_hash, name, role, city, address, lat, lng, diet, allergens_json, default_budget, profile_version, created_at)
    VALUES (?, ?, ?, ?, 'user', ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    id,
    email,
    passwordHash,
    input.name.trim(),
    input.city,
    address,
    center.lat,
    center.lng,
    input.diet,
    JSON.stringify(allergens),
    input.default_budget,
    now,
  );

  const user = getUserProfile(db, id);
  const token = await signAccessToken({ sub: user.id, role: user.role, email: user.email });
  return { user, token };
}

export async function loginUser(
  db: AppDb,
  input: LoginRequest,
): Promise<{ user: UserProfile; token: string }> {
  const email = input.email.trim().toLowerCase();
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  if (!row) {
    throw new AppError('INVALID_CREDENTIALS', 'Invalid email or password.', 401);
  }
  const ok = await verifyPassword(input.password, row.password_hash);
  if (!ok) {
    throw new AppError('INVALID_CREDENTIALS', 'Invalid email or password.', 401);
  }
  const user = rowToProfile(row);
  const token = await signAccessToken({ sub: user.id, role: user.role, email: user.email });
  return { user, token };
}

/**
 * Creates a fresh, completely isolated evaluator user+profile and returns a signed bearer token.
 * Mandatory contract: POST /api/eval/token -> {"token": "..."}
 */
export async function createEvalUser(
  db: AppDb,
  input: EvalTokenRequest,
): Promise<{ user: UserProfile; token: string }> {
  const id = `EVAL_${crypto.randomUUID()}`;
  const email = `${id.toLowerCase()}@eval.twiggy.local`;
  // Unusable random secret hash (eval accounts only authenticate via their issued JWT)
  const passwordHash = await hashPassword(crypto.randomBytes(24).toString('hex'));
  const center = getCityCenter(input.city);
  const allergens = normalizeAllergens(input.allergens).tags;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO users (id, email, password_hash, name, role, city, address, lat, lng, diet, allergens_json, default_budget, profile_version, created_at)
    VALUES (?, ?, ?, ?, 'eval', ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    id,
    email,
    passwordHash,
    `Eval User (${input.city})`,
    input.city,
    `${input.city} Central Delivery Zone`,
    center.lat,
    center.lng,
    input.diet,
    JSON.stringify(allergens),
    input.budget,
    now,
  );

  const user = getUserProfile(db, id);
  const token = await signAccessToken({ sub: user.id, role: 'eval', email: user.email });
  return { user, token };
}

export function updateUserProfile(
  db: AppDb,
  userId: string,
  input: UpdateProfileRequest,
): UserProfile {
  const tx = db.transaction(() => {
    const current = getUserProfile(db, userId);

    const nextCity = input.city ?? current.city;
    const cityChanged = nextCity !== current.city;
    const center = cityChanged ? getCityCenter(nextCity) : { lat: current.lat, lng: current.lng };

    const nextName = input.name ?? current.name;
    const nextAddress =
      input.address ?? (cityChanged ? `${nextCity} City Center` : current.address);
    const nextLat = input.lat ?? center.lat;
    const nextLng = input.lng ?? center.lng;
    const nextDiet = input.diet ?? current.diet;
    const nextAllergens =
      input.allergens !== undefined
        ? normalizeAllergens(input.allergens).tags
        : current.allergens;
    const nextBudget = input.default_budget ?? current.default_budget;

    const sensitiveChanged =
      nextCity !== current.city ||
      nextAddress !== current.address ||
      nextLat !== current.lat ||
      nextLng !== current.lng ||
      nextDiet !== current.diet ||
      JSON.stringify(nextAllergens) !== JSON.stringify(current.allergens) ||
      nextBudget !== current.default_budget;

    const nextVersion = sensitiveChanged
      ? current.profile_version + 1
      : current.profile_version;

    db.prepare(`
      UPDATE users
      SET name = ?, city = ?, address = ?, lat = ?, lng = ?, diet = ?, allergens_json = ?, default_budget = ?, profile_version = ?
      WHERE id = ?
    `).run(
      nextName,
      nextCity,
      nextAddress,
      nextLat,
      nextLng,
      nextDiet,
      JSON.stringify(nextAllergens),
      nextBudget,
      nextVersion,
      userId,
    );

    if (sensitiveChanged) {
      db.prepare(`
        UPDATE order_previews
        SET status = 'INVALIDATED'
        WHERE user_id = ? AND status = 'PENDING'
      `).run(userId);
    }

    return getUserProfile(db, userId);
  });

  return tx();
}
