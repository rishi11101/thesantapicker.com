import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  MAX_PARTICIPANTS,
  MIN_PARTICIPANTS,
  checkFeasible,
  draw,
  verifyAssignments,
  type ExclusionPair,
} from "../src/lib/draw.ts";

/** Seeded RNG so a failure is reproducible from the printed seed. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function assertValidDraw(assignments: number[], exclusions: ExclusionPair[], context: string) {
  assert.ok(verifyAssignments(assignments, exclusions), `invalid draw: ${context}`);
}

describe("draw", () => {
  it("produces a valid draw for every group size we support", () => {
    for (let count = MIN_PARTICIPANTS; count <= 60; count++) {
      const result = draw({ count, exclusions: [], random: mulberry32(count) });
      assert.ok(result.ok, `size ${count} failed`);
      assertValidDraw(result.assignments, [], `size ${count}`);
    }
  });

  it("handles odd and even counts identically", () => {
    for (const count of [3, 4, 5, 6, 7, 8, 11, 12, 25, 40]) {
      const result = draw({ count, exclusions: [], random: mulberry32(count * 7) });
      assert.ok(result.ok);
      assert.equal(new Set(result.assignments).size, count);
    }
  });

  it("never assigns anyone to themselves across many seeds", () => {
    for (let seed = 0; seed < 300; seed++) {
      const count = 3 + (seed % 18);
      const result = draw({ count, exclusions: [], random: mulberry32(seed) });
      assert.ok(result.ok);
      for (let giver = 0; giver < count; giver++) {
        assert.notEqual(result.assignments[giver], giver, `seed ${seed}`);
      }
    }
  });

  it("with no exclusions always forms a ring, so there are no mutual pairs", () => {
    for (let seed = 0; seed < 100; seed++) {
      const count = 4 + (seed % 12);
      const result = draw({ count, exclusions: [], random: mulberry32(seed + 900) });
      assert.ok(result.ok);
      assert.equal(result.strategy, "cycle");
      for (let giver = 0; giver < count; giver++) {
        const receiver = result.assignments[giver];
        assert.notEqual(result.assignments[receiver], giver, `mutual pair at seed ${seed}`);
      }
    }
  });

  it("honours exclusion pairs in both directions", () => {
    const exclusions: ExclusionPair[] = [
      { a: 0, b: 1 }, // a couple
      { a: 2, b: 3 }, // another couple
      { a: 4, b: 5 },
    ];
    for (let seed = 0; seed < 200; seed++) {
      const result = draw({ count: 8, exclusions, random: mulberry32(seed) });
      assert.ok(result.ok, `seed ${seed}`);
      assertValidDraw(result.assignments, exclusions, `seed ${seed}`);
    }
  });

  it("falls back to matching when exclusions make a ring impossible", () => {
    // 0 and 1 can only reach each other; 2 and 3 can only reach each other.
    // A single ring cannot exist, but a valid draw does.
    const exclusions: ExclusionPair[] = [
      { a: 0, b: 2 },
      { a: 0, b: 3 },
      { a: 1, b: 2 },
      { a: 1, b: 3 },
    ];
    const result = draw({ count: 4, exclusions, random: mulberry32(42) });
    assert.ok(result.ok);
    assert.equal(result.strategy, "matching");
    assertValidDraw(result.assignments, exclusions, "ring-impossible group");
  });

  it("reports impossibility instead of quietly dropping a rule", () => {
    // Participant 0 is excluded from everyone.
    const exclusions: ExclusionPair[] = [
      { a: 0, b: 1 },
      { a: 0, b: 2 },
    ];
    const result = draw({ count: 3, exclusions, random: mulberry32(1) });
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.reason.kind, "impossible");
  });

  it("detects impossibility that no single participant reveals", () => {
    // Givers 0 and 1 can each only reach receiver 4 — a Hall violation, even
    // though nobody is individually blocked. The naive "does everyone have at
    // least one option" check would wrongly pass this.
    const exclusions: ExclusionPair[] = [
      { a: 0, b: 1 },
      { a: 0, b: 2 },
      { a: 0, b: 3 },
      { a: 1, b: 2 },
      { a: 1, b: 3 },
    ];
    const result = draw({ count: 5, exclusions, random: mulberry32(3) });
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.reason.kind, "impossible");
  });

  it("rejects groups that are too small or too large", () => {
    const small = draw({ count: 2, exclusions: [] });
    assert.equal(small.ok, false);
    assert.equal(small.ok === false && small.reason.kind, "too-few");

    const large = draw({ count: MAX_PARTICIPANTS + 1, exclusions: [] });
    assert.equal(large.ok, false);
    assert.equal(large.ok === false && large.reason.kind, "too-many");
  });

  it("rejects malformed exclusions", () => {
    const selfPair = draw({ count: 5, exclusions: [{ a: 2, b: 2 }] });
    assert.equal(selfPair.ok, false);
    assert.equal(selfPair.ok === false && selfPair.reason.kind, "bad-exclusion");

    const outOfRange = draw({ count: 5, exclusions: [{ a: 0, b: 9 }] });
    assert.equal(outOfRange.ok, false);
    assert.equal(outOfRange.ok === false && outOfRange.reason.kind, "bad-exclusion");
  });

  it("is deterministic for a given seed", () => {
    const first = draw({ count: 12, exclusions: [], random: mulberry32(77) });
    const second = draw({ count: 12, exclusions: [], random: mulberry32(77) });
    assert.ok(first.ok && second.ok);
    assert.deepEqual(first.assignments, second.assignments);
  });

  it("varies between draws of the same group", () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 25; seed++) {
      const result = draw({ count: 10, exclusions: [], random: mulberry32(seed) });
      assert.ok(result.ok);
      seen.add(result.assignments.join(","));
    }
    assert.ok(seen.size > 20, `expected varied pairings, got ${seen.size} distinct`);
  });

  it("handles the largest group we allow within a Worker CPU budget", () => {
    const started = performance.now();
    const result = draw({ count: MAX_PARTICIPANTS, exclusions: [], random: mulberry32(5) });
    const elapsed = performance.now() - started;
    assert.ok(result.ok);
    assertValidDraw(result.assignments, [], "200 participants");
    assert.ok(elapsed < 50, `draw took ${elapsed.toFixed(1)}ms`);
  });
});

describe("checkFeasible", () => {
  it("agrees with draw on randomised exclusion sets", () => {
    // The invariant the UI leans on: if the button is enabled, the draw works.
    for (let seed = 0; seed < 400; seed++) {
      const random = mulberry32(seed + 10_000);
      const count = 3 + Math.floor(random() * 10);
      const exclusions: ExclusionPair[] = [];
      const pairCount = Math.floor(random() * count);
      for (let i = 0; i < pairCount; i++) {
        const a = Math.floor(random() * count);
        const b = Math.floor(random() * count);
        if (a !== b) exclusions.push({ a, b });
      }

      const feasible = checkFeasible({ count, exclusions, random: mulberry32(seed) });
      const result = draw({ count, exclusions, random: mulberry32(seed) });

      assert.equal(
        feasible === null,
        result.ok,
        `disagreement at seed ${seed}: ${JSON.stringify(exclusions)}`,
      );
      if (result.ok) assertValidDraw(result.assignments, exclusions, `seed ${seed}`);
    }
  });

  it("names the participants who cannot be placed", () => {
    const feasible = checkFeasible({
      count: 3,
      exclusions: [
        { a: 0, b: 1 },
        { a: 0, b: 2 },
      ],
      random: mulberry32(1),
    });
    assert.ok(feasible);
    assert.equal(feasible.kind, "impossible");
    assert.deepEqual(feasible.kind === "impossible" && feasible.blocked, [0]);
  });
});

describe("verifyAssignments", () => {
  it("rejects self-matches, duplicates, and excluded pairs", () => {
    assert.equal(verifyAssignments([1, 0, 2], []), false); // 2 gifts itself
    assert.equal(verifyAssignments([1, 2, 1], []), false); // 1 receives twice
    assert.equal(verifyAssignments([1, 2, 0], [{ a: 0, b: 1 }]), false); // excluded pair
    assert.equal(verifyAssignments([1, 2, 0], []), true);
  });
});
