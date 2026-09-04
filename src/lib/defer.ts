import type { APIContext } from "astro";

/**
 * Run work after the response has been sent.
 *
 * On Cloudflare this hands the promise to `waitUntil` so the Worker stays alive
 * without the user waiting on it — sending ten emails should not add half a
 * second to a redirect. Locally there is no execution context, so it falls back
 * to a detached promise.
 *
 * Errors are swallowed on purpose: everything routed through here is optional
 * work (email), and a failure must never surface as a failed draw.
 */
export function runAfterResponse(locals: APIContext["locals"], work: Promise<unknown>): void {
  const safe = work.catch((error) => {
    console.error("deferred work failed", error);
  });

  const context = (locals as { cfContext?: { waitUntil?: (p: Promise<unknown>) => void } })
    .cfContext;

  if (context?.waitUntil) {
    context.waitUntil(safe);
    return;
  }
  void safe;
}
