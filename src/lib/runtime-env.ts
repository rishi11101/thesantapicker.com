/**
 * TEMPORARY DIAGNOSTIC — DELETE WITH src/pages/api/diag.ts.
 *
 * A neutral place for the worker entrypoint to hand off the `env` object
 * Cloudflare passes to fetch(). Deliberately imports nothing: a page that
 * imported worker.ts directly would drag `@astrojs/cloudflare/fetch` into the
 * page bundle and break the local Node build.
 */
let captured: unknown = null;

export function setRuntimeEnv(env: unknown): void {
  captured = env;
}

export function getRuntimeEnv(): unknown {
  return captured;
}
