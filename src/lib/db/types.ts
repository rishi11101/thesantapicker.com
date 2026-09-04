/**
 * The slice of the D1 API this project actually uses.
 *
 * Declaring it ourselves (rather than importing Cloudflare's types) is what
 * lets the local `node:sqlite` shim implement the same contract, so every query
 * in the app is written once and runs unchanged in both environments.
 */

export interface SantaStatement {
  bind(...values: unknown[]): SantaStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { last_row_id: number; changes: number } }>;
}

export interface SantaDatabase {
  prepare(sql: string): SantaStatement;
  /** Applied atomically where the driver supports it; sequentially otherwise. */
  batch(statements: SantaStatement[]): Promise<unknown[]>;
}
