import 'dotenv/config';
import { openDatabase } from '../db/connection.js';
import { seedDatabase } from '../db/seed.js';
import { createApp } from './app.js';
import { startOrderSimulator } from '../simulator/orderSimulator.js';

const PORT = Number(process.env.PORT ?? 3000);

const db = openDatabase();
const seed = seedDatabase(db);
console.log(
  `[boot] Database ready: ${seed.restaurants} restaurants, ${seed.dishes} dishes (skipped=${seed.skipped})`,
);

const simulator = startOrderSimulator(db);
const app = createApp(db);

const HOST = process.env.HOST ?? '0.0.0.0';
const server = app.listen(PORT, HOST, () => {
  console.log(`[boot] Twiggy Genie listening on http://${HOST}:${PORT}`);
});

function shutdown() {
  console.log('[boot] Shutting down gracefully...');
  simulator.stop();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
