import { openDatabase, type AppDb } from '../src/db/connection.js';
import { seedDatabase } from '../src/db/seed.js';
import { createApp } from '../src/api/app.js';
import type { Express } from 'express';

export interface TestContext {
  db: AppDb;
  app: Express;
  cleanup: () => void;
}

export function createTestContext(options?: {
  mountExtra?: (app: Express, db: AppDb) => void;
}): TestContext {
  process.env.JWT_SECRET = 'test-secret-key-for-vitest-at-least-32-chars!';
  process.env.ENFORCE_OPEN_HOURS = 'false';
  process.env.CONFIRMATION_TTL_SECONDS = '300';
  process.env.HIGH_VALUE_THRESHOLD_INR = '2000';
  process.env.SIMULATOR_TICK_MS = '0';

  const db = openDatabase(':memory:');
  seedDatabase(db);
  const app = createApp(db, { mountExtra: options?.mountExtra, serveStatic: false });
  return {
    db,
    app,
    cleanup: () => {
      db.close();
    },
  };
}
