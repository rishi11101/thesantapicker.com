/**
 * Production database: the real Cloudflare D1 binding.
 *
 * Selected at build time by the `virtual:santa-db` alias in astro.config.mjs
 * whenever the Cloudflare adapter is active. Never imported on a machine
 * without workerd.
 */
import { env } from "cloudflare:workers";
import type { SantaDatabase } from "./types.ts";

export function getDatabase(): SantaDatabase {
  const db = (env as unknown as { DB?: SantaDatabase }).DB;
  if (!db) {
    throw new Error(
      "D1 binding `DB` is missing. Add it under Settings > Bindings for this Worker.",
    );
  }
  return db;
}
