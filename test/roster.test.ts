import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  addParticipant,
  removeParticipant,
  verifyRoster,
  type Assignments,
} from "../src/lib/roster.ts";

/** A ring: 0 -> 1 -> 2 -> 3 -> 0. */
function ring(size: number): Assignments {
  const map: Assignments = new Map();
  for (let i = 0; i < size; i++) map.set(i, (i + 1) % size);
  return map;
}

describe("removeParticipant", () => {
  it("re-points the gifter at the giftee and changes nobody else", () => {
    const before = ring(5); // 0->1->2->3->4->0
    const result = removeParticipant(before, 2, []);
    assert.ok(result.ok);

    // 1 was gifting 2, and 2 was gifting 3, so 1 now gifts 3.
    assert.equal(result.assignments.get(1), 3);
    assert.deepEqual(result.changed, [1]);
    assert.equal(result.assignments.has(2), false);

    // Everyone else is untouched — that is the entire point.
    assert.equal(result.assignments.get(0), 1);
    assert.equal(result.assignments.get(3), 4);
    assert.equal(result.assignments.get(4), 0);
    assert.ok(verifyRoster(result.assignments, []));
  });

  it("refuses to drop below the minimum group size", () => {
    const result = removeParticipant(ring(3), 0, []);
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.reason, "too-few");
  });

  it("refuses an unknown position", () => {
    const result = removeParticipant(ring(4), 99, []);
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.reason, "not-found");
  });

  it("reports needs-redraw when the repair would violate an exclusion", () => {
    // 1 would end up gifting 3, but they are excluded from each other.
    const result = removeParticipant(ring(5), 2, [{ a: 1, b: 3 }]);
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.reason, "needs-redraw");
  });

  it("never leaves someone gifting themselves", () => {
    for (let size = 4; size <= 12; size++) {
      for (let victim = 0; victim < size; victim++) {
        const result = removeParticipant(ring(size), victim, []);
        assert.ok(result.ok, `size ${size} removing ${victim}`);
        for (const [giver, receiver] of result.assignments) {
          assert.notEqual(giver, receiver, `self-match at size ${size}`);
        }
        assert.ok(verifyRoster(result.assignments, []));
      }
    }
  });
});

describe("addParticipant", () => {
  it("splices the newcomer in, changing one existing giver", () => {
    const result = addParticipant(ring(4), 4, []);
    assert.ok(result.ok);
    assert.equal(result.assignments.size, 5);
    assert.equal(result.changed.length, 1, "only one person's giftee should move");

    const gifter = result.changed[0];
    assert.equal(result.assignments.get(gifter), 4, "their new giftee is the newcomer");
    assert.ok(verifyRoster(result.assignments, []));
  });

  it("keeps the result valid across many sizes", () => {
    for (let size = 3; size <= 15; size++) {
      const result = addParticipant(ring(size), size, []);
      assert.ok(result.ok);
      assert.ok(verifyRoster(result.assignments, []), `size ${size}`);
    }
  });

  it("honours exclusions when choosing where to insert", () => {
    // The newcomer is excluded from 0 and 1, so it must splice elsewhere.
    const result = addParticipant(ring(5), 5, [
      { a: 5, b: 0 },
      { a: 5, b: 1 },
    ]);
    assert.ok(result.ok);
    assert.ok(verifyRoster(result.assignments, [{ a: 5, b: 0 }, { a: 5, b: 1 }]));
  });

  it("refuses a position that already exists", () => {
    const result = addParticipant(ring(4), 2, []);
    assert.equal(result.ok, false);
  });
});

describe("verifyRoster", () => {
  it("rejects a roster where someone gifts a departed participant", () => {
    const broken: Assignments = new Map([
      [0, 1],
      [1, 9],
      [2, 0],
    ]);
    assert.equal(verifyRoster(broken, []), false);
  });

  it("rejects duplicate receivers", () => {
    const broken: Assignments = new Map([
      [0, 1],
      [1, 2],
      [2, 1],
    ]);
    assert.equal(verifyRoster(broken, []), false);
  });

  it("accepts a clean ring", () => {
    assert.equal(verifyRoster(ring(6), []), true);
  });
});
