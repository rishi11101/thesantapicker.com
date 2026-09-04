/**
 * Local development database.
 *
 * workerd ships no win32-arm64 binary, so `wrangler dev` and the Cloudflare Vite
 * plugin cannot run on this machine. Instead we back the same `SantaDatabase`
 * contract with Node's built-in `node:sqlite` — no native install, no CLI, and
 * critically the *same SQL dialect* as D1, so queries verified here behave the
 * same once deployed.
 *
 * Selected at build time by the `virtual:santa-db` alias. Never bundled into
 * the Worker.
 */
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { SantaDatabase, SantaStatement } from "./types.ts";

const DATA_DIR = ".data";
/** Overridable so tests get a throwaway file instead of the dev database. */
const DB_FILE = process.env.SANTA_DB_FILE ?? join(DATA_DIR, "local.sqlite");
const MIGRATIONS_DIR = "migrations";

let instance: SantaDatabase | null = null;
let handle: DatabaseSync | null = null;

/** Run every migration on boot. They are all `IF NOT EXISTS`, so this is safe to repeat. */
function applyMigrations(db: DatabaseSync): void {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  for (const file of files) {
    db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
  }
}

function wrapStatement(db: DatabaseSync, sql: string): SantaStatement {
  let bound: unknown[] = [];

  const statement: SantaStatement = {
    bind(...values: unknown[]) {
      // D1 accepts booleans and undefined; node:sqlite does not.
      bound = values.map((value) => {
        if (value === undefined) return null;
        if (typeof value === "boolean") return value ? 1 : 0;
        return value;
      });
      return statement;
    },
    async first<T>() {
      const row = db.prepare(sql).get(...(bound as never[]));
      return (row as T) ?? null;
    },
    async all<T>() {
      const rows = db.prepare(sql).all(...(bound as never[]));
      return { results: rows as T[] };
    },
    async run() {
      const result = db.prepare(sql).run(...(bound as never[]));
      return {
        meta: {
          last_row_id: Number(result.lastInsertRowid),
          changes: Number(result.changes),
        },
      };
    },
  };

  return statement;
}

export function getDatabase(): SantaDatabase {
  if (instance) return instance;

  mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(DB_FILE);
  handle = db;
  // D1 enforces foreign keys; SQLite does not by default. Without this the
  // ON DELETE CASCADE that the 90-day purge relies on would silently no-op.
  db.exec("PRAGMA foreign_keys = ON;");
  applyMigrations(db);

  instance = {
    prepare: (sql: string) => wrapStatement(db, sql),
    async batch(statements: SantaStatement[]) {
      // D1 batches are atomic, so the local shim wraps them in a transaction to
      // match — a half-applied draw must not be reachable in either environment.
      db.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };

  return instance;
}

/**
 * Release the file handle. Only tests need this — Windows refuses to delete an
 * open SQLite file, so a suite that cleans up after itself must close first.
 */
export function closeDatabase(): void {
  handle?.close();
  handle = null;
  instance = null;
}
