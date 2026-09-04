/// <reference types="astro/client" />

/**
 * Resolved by a Vite alias in astro.config.mjs to either the D1 binding or the
 * local node:sqlite shim, depending on whether workerd can run.
 */
declare module "virtual:santa-db" {
  import type { SantaDatabase } from "./lib/db/types.ts";
  export function getDatabase(): SantaDatabase;
}
