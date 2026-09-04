import { strict as assert } from "node:assert";
import { beforeEach, describe, it } from "node:test";
import { getRateLimiter, resetRateLimiter } from "../src/lib/rate/local.ts";

/**
 * Covers the local shim. The production limiter is Cloudflare's binding, which
 * cannot run here — but these assertions pin the *contract* both share, so a
 * change to bucket names or defaults breaks a test rather than the site.
 */
describe("rate limiter", () => {
  beforeEach(() => resetRateLimiter());

  it("allows up to the draw limit, then refuses", async () => {
    const limiter = getRateLimiter();
    for (let i = 0; i < 10; i++) {
      assert.equal(await limiter.allow("draw", "1.2.3.4"), true, `request ${i + 1}`);
    }
    assert.equal(await limiter.allow("draw", "1.2.3.4"), false, "11th must be refused");
  });

  it("limits email far more tightly than draws", async () => {
    const limiter = getRateLimiter();
    for (let i = 0; i < 3; i++) {
      assert.equal(await limiter.allow("email", "1.2.3.4"), true);
    }
    assert.equal(await limiter.allow("email", "1.2.3.4"), false);
  });

  it("keeps buckets independent", async () => {
    const limiter = getRateLimiter();
    for (let i = 0; i < 3; i++) await limiter.allow("email", "1.2.3.4");
    assert.equal(await limiter.allow("email", "1.2.3.4"), false);
    // Exhausting email must not lock the same caller out of drawing.
    assert.equal(await limiter.allow("draw", "1.2.3.4"), true);
  });

  it("keeps callers independent", async () => {
    const limiter = getRateLimiter();
    for (let i = 0; i < 10; i++) await limiter.allow("draw", "1.1.1.1");
    assert.equal(await limiter.allow("draw", "1.1.1.1"), false);
    // One abusive IP must not take the site down for everyone else.
    assert.equal(await limiter.allow("draw", "2.2.2.2"), true);
  });
});
