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
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { SantaDatabase, SantaStatement } from "./types.ts";

const DATA_DIR = ".data";
/** Overridable so tests get a throwaway file instead of the dev database. */
const DB_FILE = process.env.SANTA_DB_FILE ?? join(DATA_DIR, "local.sqlite");
const MIGRATIONS_DIR = "migrations";

let instance: SantaDatabase | null = null;
let handle: DatabaseSync | null = null;

function readMigrations(): string {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  return files.map((file) => readFileSync(join(MIGRATIONS_DIR, file), "utf8")).join("\n");
}

/**
 * Run every migration, once per schema version.
 *
 * Guarded by the fingerprint rather than run on every start: not every
 * statement is repeatable. `CREATE TABLE IF NOT EXISTS` is, but
 * `ALTER TABLE ... ADD COLUMN` is not — SQLite has no `IF NOT EXISTS` for it,
 * so a second run would throw "duplicate column name" and take the dev server
 * down on boot.
 */
function applyMigrations(db: DatabaseSync, sql: string): void {
  db.exec(sql);
  db.exec(`CREATE TABLE IF NOT EXISTS _schema_meta (key TEXT PRIMARY KEY, value TEXT)`);
}

function storedFingerprint(db: DatabaseSync): string | null {
  try {
    const row = db.prepare(`SELECT value FROM _schema_meta WHERE key = 'migrations'`).get() as
      | { value: string }
      | undefined;
    return row?.value ?? null;
  } catch {
    return null; // table doesn't exist yet — a fresh database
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
  const migrations = readMigrations();
  const fingerprint = createHash("sha256").update(migrations).digest("hex").slice(0, 16);

  let db = new DatabaseSync(DB_FILE);

  // Migrations are `IF NOT EXISTS`, so editing one is a no-op against an
  // existing file — you'd get a confusing "no such column" at runtime instead.
  // In dev the right move is to rebuild from scratch; there is nothing here
  // worth preserving, and the alternative is a silent schema drift.
  if (storedFingerprint(db) !== null && storedFingerprint(db) !== fingerprint) {
    console.warn("[santapicker] migrations changed — recreating the local dev database");
    db.close();
    rmSync(DB_FILE, { force: true });
    db = new DatabaseSync(DB_FILE);
  }

  handle = db;
  // D1 enforces foreign keys; SQLite does not by default. Without this the
  // ON DELETE CASCADE that the 90-day purge relies on would silently no-op.
  db.exec("PRAGMA foreign_keys = ON;");

  // Either the file is new, or it was just recreated above — both mean the
  // schema is not there yet. An already-current database is left alone.
  if (storedFingerprint(db) !== fingerprint) {
    applyMigrations(db, migrations);
    db.prepare(`INSERT OR REPLACE INTO _schema_meta (key, value) VALUES ('migrations', ?)`).run(
      fingerprint,
    );
  }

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
