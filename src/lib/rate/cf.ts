/**
 * Production rate limiting: Cloudflare's native Workers binding.
 *
 * Chosen over a D1 or KV counter because it costs no storage quota — which
 * matters, since the thing being protected *is* the storage quota.
 *
 * Limits are per Cloudflare location and eventually consistent, so a determined
 * distributed attacker gets more than the nominal allowance. That is fine: this
 * exists to stop a script hammering one endpoint, not to be an accounting
 * system. Cloudflare's own docs make the same point.
 */
import { env } from "cloudflare:workers";
import type { RateBucket, RateLimiter } from "./types.ts";

interface Binding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

const BINDINGS: Record<RateBucket, string> = {
  draw: "DRAW_LIMITER",
  email: "EMAIL_LIMITER",
};

export function getRateLimiter(): RateLimiter {
  return {
    async allow(bucket, key) {
      const binding = (env as unknown as Record<string, Binding | undefined>)[
        BINDINGS[bucket]
      ];

      // Fail open. A missing binding is a deploy misconfiguration, and refusing
      // every draw would be a far worse outcome than briefly allowing abuse.
      if (!binding?.limit) return true;

      try {
        const { success } = await binding.limit({ key: `${bucket}:${key}` });
        return success;
      } catch {
        return true;
      }
    },
  };
}
