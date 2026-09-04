/// <reference types="astro/client" />

/**
 * Resolved by a Vite alias in astro.config.mjs to either the D1 binding or the
 * local node:sqlite shim, depending on whether workerd can run.
 */
declare module "virtual:santa-db" {
  import type { SantaDatabase } from "./lib/db/types.ts";
  export function getDatabase(): SantaDatabase;
}

/**
 * Provided by the Workers runtime. Declared narrowly here rather than pulling in
 * @cloudflare/workers-types globally — those types replace the DOM globals that
 * the client scripts rely on.
 */
declare module "virtual:santa-ratelimit" {
  import type { RateLimiter } from "./lib/rate/types.ts";
  export function getRateLimiter(): RateLimiter;
}

declare module "cloudflare:workers" {
  export const env: Record<string, unknown>;
}
