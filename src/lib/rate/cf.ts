/**
 * Production rate limiting: Cloudflare's native Workers binding.
 *
 * Chosen over a D1 or KV counter because it costs no storage quota — which
 * matters, since the thing being protected *is* the storage quota.
 *
 * Bindings are read from the env the runtime passes to the Worker entrypoint,
 * not from `cloudflare:workers`. That module resolves D1 and plain vars but
 * does not surface rate-limit bindings, which is why an earlier version of this
 * file silently never limited anything. The module import stays as a fallback
 * in case the entrypoint has not handled a request yet.
 *
 * Limits are per Cloudflare location and eventually consistent, so a
 * distributed attacker gets more than the nominal allowance. That is fine: this
 * exists to stop a script hammering one endpoint, not to be an accounting
 * system. Cloudflare's own docs make the same point.
 */
import { env as moduleEnv } from "cloudflare:workers";
import { getWorkerEnv } from "../worker-env.ts";
import type { RateBucket, RateLimiter } from "./types.ts";

interface Binding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

const BINDINGS: Record<RateBucket, string> = {
  draw: "DRAW_LIMITER",
  email: "EMAIL_LIMITER",
};

/** Logged at most once per isolate, so a misconfiguration is visible but not noisy. */
let warned = false;

function findBinding(name: string): Binding | undefined {
  const fromHandler = getWorkerEnv()?.[name];
  if (fromHandler && typeof (fromHandler as Binding).limit === "function") {
    return fromHandler as Binding;
  }

  const fromModule = (moduleEnv as unknown as Record<string, unknown>)?.[name];
  if (fromModule && typeof (fromModule as Binding).limit === "function") {
    return fromModule as Binding;
  }

  if (!warned) {
    warned = true;
    console.warn(
      `[ratelimit] binding ${name} not found; requests are not being limited. ` +
        `handlerEnv=${getWorkerEnv() ? "present" : "missing"}`,
    );
  }
  return undefined;
}

export function getRateLimiter(): RateLimiter {
  return {
    async allow(bucket, key) {
      const binding = findBinding(BINDINGS[bucket]);

      // Fail open. A missing binding is a deploy misconfiguration, and refusing
      // every draw would be a far worse outcome than briefly allowing abuse.
      if (!binding) return true;

      try {
        const { success } = await binding.limit({ key: `${bucket}:${key}` });
        return success;
      } catch (error) {
        console.error("[ratelimit] limit() threw", error);
        return true;
      }
    },
  };
}
