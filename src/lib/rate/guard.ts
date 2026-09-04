import { getRateLimiter } from "virtual:santa-ratelimit";
import type { RateBucket } from "./types.ts";

/**
 * Identify the caller for rate-limiting purposes.
 *
 * `cf-connecting-ip` is set by Cloudflare and cannot be spoofed by the client,
 * unlike `x-forwarded-for`. Everyone behind one office NAT shares a key, which
 * is why the limits are generous enough for a whole team to run draws.
 */
export function callerKey(request: Request): string {
  return request.headers.get("cf-connecting-ip") ?? "unknown";
}

/**
 * Returns a 429 Response when the caller is over the limit, or null to proceed.
 * The message says what to do next rather than just refusing.
 */
export async function rateLimited(
  request: Request,
  bucket: RateBucket,
): Promise<Response | null> {
  const allowed = await getRateLimiter().allow(bucket, callerKey(request));
  if (allowed) return null;

  const message =
    bucket === "email"
      ? "Too many emails sent from here just now. Wait a minute and try again."
      : "Too many draws from here just now. Wait a minute and try again.";

  return new Response(JSON.stringify({ error: message }), {
    status: 429,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "retry-after": "60",
    },
  });
}
