/**
 * Rate limiting contract.
 *
 * Two buckets, because the two abuse vectors have very different costs:
 *
 *   "draw"  — each event burns ~12 D1 writes against a 100k/day budget, so a
 *             script could exhaust the day in minutes.
 *   "email" — each send burns provider quota (Resend free is 100/day) and,
 *             worse, spends our sending reputation on mail nobody asked for.
 */
export type RateBucket = "draw" | "email";

export interface RateLimiter {
  /** Resolves false when the caller has exceeded the bucket's allowance. */
  allow(bucket: RateBucket, key: string): Promise<boolean>;
}
