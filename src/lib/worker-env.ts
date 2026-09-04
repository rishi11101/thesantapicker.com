/**
 * The bindings object Cloudflare hands to the Worker entrypoint.
 *
 * `import { env } from "cloudflare:workers"` covers most bindings — D1 and
 * plain vars both resolve through it — but it does not surface newer binding
 * types such as rate limiters. The `env` argument passed into
 * `fetch(request, env, ctx)` always does, because it is the runtime's own
 * parameter, so `src/worker.ts` stores it here on every invocation.
 *
 * Deliberately imports nothing: a page importing `worker.ts` directly would
 * drag `@astrojs/cloudflare/fetch` into the page bundle.
 */
let current: Record<string, unknown> | null = null;

export function setWorkerEnv(env: unknown): void {
  if (env && typeof env === "object") current = env as Record<string, unknown>;
}

/** Null until the first request has been handled by the entrypoint. */
export function getWorkerEnv(): Record<string, unknown> | null {
  return current;
}
