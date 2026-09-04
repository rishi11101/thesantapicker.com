/**
 * Custom Worker entrypoint.
 *
 * Astro's adapter ships a default entrypoint that only handles `fetch`. We need
 * `scheduled` as well, because Cloudflare cron triggers invoke that handler —
 * they do not make an HTTP request, so a `/api/purge` route could never be
 * called by the cron.
 *
 * The fetch half delegates straight back to Astro, so routing, sessions and
 * asset serving behave exactly as they would without this file.
 */
import { astro, FetchState } from "astro/fetch";
import { cf, finalize } from "@astrojs/cloudflare/fetch";
import type { ExecutionContext, ScheduledController } from "@cloudflare/workers-types";
import { purgeExpired } from "./lib/queries.ts";
import type { SantaDatabase } from "./lib/db/types.ts";

interface Env {
  DB: SantaDatabase;
}

/**
 * TEMPORARY DIAGNOSTIC — DELETE WITH src/pages/api/_diag.ts.
 * Captures the env object Cloudflare passes to fetch(), so the diagnostic can
 * compare it against the `cloudflare:workers` module import.
 */
export let runtimeEnv: unknown = null;

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    runtimeEnv = env; // TEMPORARY DIAGNOSTIC
    const state = new FetchState(request);
    const asset = await cf(state, env as never, ctx);
    if (asset) return asset;
    return finalize(state, await astro(state));
  },

  /**
   * Nightly deletion of events past their 90 days. Participants and exclusions
   * follow via ON DELETE CASCADE.
   *
   * This is the mechanism behind a promise made on the site, so it logs the
   * count — if it silently stopped running, the database would grow forever and
   * the privacy claim would quietly become false.
   */
  async scheduled(_event: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    const removed = await purgeExpired(env.DB, Math.floor(Date.now() / 1000));
    console.log(`purge: removed ${removed} expired event(s)`);
  },
};
