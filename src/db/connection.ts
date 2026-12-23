import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export type AppDb = Database.Database;

const DEFAULT_DB_PATH = path.resolve(process.cwd(), 'data', 'twiggy.db');

export function openDatabase(dbPath?: string): AppDb {
  const target = dbPath ?? process.env.SQLITE_DB_PATH ?? DEFAULT_DB_PATH;
  if (target !== ':memory:') {
    fs.mkdirSync(path.dirname(target), { recursive: true });
  }
  const db = new Database(target);
  db.pragma('foreign_keys = ON');
  if (target !== ':memory:') {
    db.pragma('journal_mode = WAL');
  }
  db.pragma('busy_timeout = 5000');

  const schemaPath = path.resolve(import.meta.dirname, 'schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf-8');
  db.exec(schemaSql);

  return db;
}
