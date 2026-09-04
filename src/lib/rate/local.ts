/**
 * Local development rate limiting.
 *
 * A plain in-memory sliding window. Not a substitute for the real binding —
 * it dies with the process and knows nothing about other instances — but it
 * makes the limits observable in dev, so the wiring and the 429 responses can
 * be tested on a machine that cannot run workerd.
 */
import type { RateBucket, RateLimiter } from "./types.ts";

/** Kept in step with the `ratelimits` entries in wrangler.jsonc. */
const LIMITS: Record<RateBucket, { limit: number; periodSeconds: number }> = {
  draw: { limit: 10, periodSeconds: 60 },
  email: { limit: 3, periodSeconds: 60 },
};

const hits = new Map<string, number[]>();

export function getRateLimiter(): RateLimiter {
  return {
    async allow(bucket, key) {
      const { limit, periodSeconds } = LIMITS[bucket];
      const now = Date.now();
      const windowStart = now - periodSeconds * 1000;
      const id = `${bucket}:${key}`;

      const recent = (hits.get(id) ?? []).filter((at) => at > windowStart);
      if (recent.length >= limit) {
        hits.set(id, recent);
        return false;
      }

      recent.push(now);
      hits.set(id, recent);

      // Without this the map grows for the life of the dev server.
      if (hits.size > 5_000) {
        for (const [entry, times] of hits) {
          if (times.every((at) => at <= windowStart)) hits.delete(entry);
        }
      }
      return true;
    },
  };
}

/** Test hook: forget every recorded hit. */
export function resetRateLimiter(): void {
  hits.clear();
}
