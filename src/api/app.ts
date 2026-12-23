import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import type { AppDb } from '../db/connection.js';
import { createEvalRouter } from './routes/eval.js';
import { createAuthRouter } from './routes/auth.js';
import { createCatalogRouter } from './routes/catalog.js';
import { createCartRouter } from './routes/cart.js';
import { createOrdersRouter } from './routes/orders.js';
import { createChatRouter } from './routes/chat.js';
import { mountMcpEndpoint } from '../mcp/server.js';
import { isAppError } from '../domain/errors.js';

export interface AppOptions {
  mountExtra?: (app: Express, db: AppDb) => void;
  serveStatic?: boolean;
}

export function createApp(db: AppDb, options?: AppOptions): Express {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  // Hardened CORS: explicit allowlist from CORS_ORIGIN; in production default to same-origin (no origin reflection)
  const rawOrigins = process.env.CORS_ORIGIN?.trim();
  const allowedOrigins = rawOrigins
    ? rawOrigins.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const isProd = process.env.NODE_ENV === 'production';

  app.use(
    cors({
      origin: (requestOrigin, callback) => {
        // Non-browser clients (curl, MCP clients, server-to-server) send no Origin header
        if (!requestOrigin) return callback(null, true);
        if (allowedOrigins.includes(requestOrigin)) return callback(null, true);
        if (!isProd && allowedOrigins.length === 0 && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(requestOrigin)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      credentials: allowedOrigins.length > 0 || !isProd,
      exposedHeaders: ['Mcp-Session-Id'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id', 'Accept'],
    }),
  );

  app.use(express.json({ limit: '256kb' }));

  const apiLimit = Number(process.env.API_RATE_LIMIT_PER_MIN ?? 300);
  app.use(
    '/api',
    rateLimit({
      windowMs: 60_000,
      max: Number.isFinite(apiLimit) && apiLimit > 0 ? apiLimit : 300,
      standardHeaders: true,
      legacyHeaders: false,
      skip: (req) => req.path.startsWith('/eval/token'), // has its own dedicated limiter
    }),
  );

  // Health check
  app.get('/api/health', (_req, res) => {
    const rCount = (db.prepare('SELECT COUNT(*) AS c FROM restaurants').get() as { c: number }).c;
    const dCount = (db.prepare('SELECT COUNT(*) AS c FROM dishes').get() as { c: number }).c;
    res.json({
      status: 'ok',
      service: 'twiggy-genie',
      simulated: true,
      restaurants: rCount,
      dishes: dCount,
      timestamp: new Date().toISOString(),
    });
  });

  // Core API routes
  app.use('/api/eval', createEvalRouter(db));
  app.use('/api', createAuthRouter(db));
  app.use('/api', createCatalogRouter(db));
  app.use('/api/cart', createCartRouter(db));
  app.use('/api/orders', createOrdersRouter(db));
  app.use('/api/chat', createChatRouter(db));

  // Streamable HTTP MCP endpoint (/mcp) with per-request bearer isolation
  mountMcpEndpoint(app, db);

  // Optional extension hook (used for /api/chat in M3)
  options?.mountExtra?.(app, db);

  // Serve built frontend SPA when available
  const clientDist = path.resolve(process.cwd(), 'dist', 'client');
  if (options?.serveStatic !== false && fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/mcp')) {
        next();
        return;
      }
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // API 404 handler
  app.use((req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/mcp')) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found.` },
      });
      return;
    }
    next();
  });

  // Central error handler (never leaks secrets or stack traces in JSON)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (isAppError(err)) {
      res.status(err.status).json({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {}),
        },
      });
      return;
    }
    // Malformed JSON body parser error
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({
        error: { code: 'INVALID_JSON', message: 'Malformed JSON request body.' },
      });
      return;
    }
    // Oversized body parser error (413)
    if (
      typeof err === 'object' &&
      err !== null &&
      ((err as { type?: string }).type === 'entity.too.large' ||
        (err as { status?: number }).status === 413)
    ) {
      res.status(413).json({
        error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request payload exceeds the 256 KB limit.' },
      });
      return;
    }
    console.error('[server] Unhandled error:', err instanceof Error ? err.name : 'UnknownError');
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected server error occurred.' },
    });
  });

  return app;
}
