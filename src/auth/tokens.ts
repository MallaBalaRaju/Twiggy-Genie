import { SignJWT, jwtVerify } from 'jose';
import crypto from 'node:crypto';
import { AppError } from '../domain/errors.js';

export interface AuthTokenPayload {
  sub: string;
  role: 'user' | 'eval';
  email: string;
}

const EPHEMERAL_DEV_SECRET = crypto.randomBytes(32).toString('hex');
let warnedMissingSecret = false;

function getJwtSecret(): Uint8Array {
  const configured = process.env.JWT_SECRET;
  if (configured && configured.length >= 16) {
    return new TextEncoder().encode(configured);
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be set (>= 16 chars) in production.');
  }
  if (!warnedMissingSecret) {
    warnedMissingSecret = true;
    console.warn('[auth] JWT_SECRET not set; using ephemeral in-memory secret for this dev process.');
  }
  return new TextEncoder().encode(EPHEMERAL_DEV_SECRET);
}

export async function signAccessToken(
  payload: AuthTokenPayload,
  expiresIn?: string,
): Promise<string> {
  const ttl =
    expiresIn ??
    (payload.role === 'eval'
      ? process.env.EVAL_TOKEN_EXPIRES_IN ?? '6h'
      : process.env.JWT_EXPIRES_IN ?? '24h');

  return new SignJWT({ role: payload.role, email: payload.email })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(payload.sub)
    .setIssuer('twiggy-genie')
    .setIssuedAt()
    .setExpirationTime(ttl)
    .sign(getJwtSecret());
}

export async function verifyAccessToken(token: string): Promise<AuthTokenPayload> {
  if (!token || !token.trim()) {
    throw new AppError('UNAUTHORIZED', 'Missing authentication token.', 401);
  }
  try {
    const { payload } = await jwtVerify(token.trim(), getJwtSecret(), {
      issuer: 'twiggy-genie',
      algorithms: ['HS256'],
    });
    if (typeof payload.sub !== 'string' || !payload.sub) {
      throw new AppError('UNAUTHORIZED', 'Invalid token subject.', 401);
    }
    const role = payload.role === 'eval' ? 'eval' : 'user';
    const email = typeof payload.email === 'string' ? payload.email : '';
    return { sub: payload.sub, role, email };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('UNAUTHORIZED', 'Invalid or expired authentication token.', 401);
  }
}

export function extractBearerToken(authHeader?: string | string[]): string | null {
  const value = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (!value) return null;
  const match = value.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}
