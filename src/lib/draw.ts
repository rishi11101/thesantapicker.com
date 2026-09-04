/**
 * Secret Santa draw engine.
 *
 * Pure, dependency-free, and deterministic given an RNG. Everything here runs
 * inside a Worker request, so it stays allocation-light.
 *
 * Two guarantees the UI depends on:
 *   1. `checkFeasible` never disagrees with `draw`. If it says a draw exists,
 *      `draw` finds one. That is what lets us disable the button *before* the
 *      draw instead of failing after every name has been entered.
 *   2. Nobody draws themselves, and no exclusion pair is ever violated.
 */

export const MAX_PARTICIPANTS = 200;
export const MIN_PARTICIPANTS = 3;

/** A pair that must never be matched, in either direction. */
export interface ExclusionPair {
  a: number;
  b: number;
}

export interface DrawInput {
  /** Participant count; participants are addressed by index 0..n-1. */
  count: number;
  exclusions: readonly ExclusionPair[];
  /** Injectable for tests. Must return a float in [0, 1). */
  random?: () => number;
}

export type DrawFailure =
  | { kind: "too-few"; min: number }
  | { kind: "too-many"; max: number }
  | { kind: "bad-exclusion"; a: number; b: number }
  /** No valid draw exists. `blocked` lists participants we could not place. */
  | { kind: "impossible"; blocked: number[] };

export type DrawResult =
  | { ok: true; assignments: number[]; strategy: "cycle" | "matching" }
  | { ok: false; reason: DrawFailure };

/**
 * Allowed giver -> receiver edges as a boolean matrix. n <= 200 keeps this at
 * 40k booleans worst case, cheaper to build once than to re-derive per attempt.
 */
function buildAllowed(count: number, exclusions: readonly ExclusionPair[]): boolean[][] {
  const allowed: boolean[][] = [];
  for (let giver = 0; giver < count; giver++) {
    const row = new Array<boolean>(count).fill(true);
    row[giver] = false; // never yourself
    allowed.push(row);
  }
  for (const { a, b } of exclusions) {
    // Exclusions are symmetric: "Ravi != Priya" blocks both directions.
    allowed[a][b] = false;
    allowed[b][a] = false;
  }
  return allowed;
}

function shuffle<T>(items: T[], random: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const swap = items[i];
    items[i] = items[j];
    items[j] = swap;
  }
  return items;
}

/**
 * Attempt a single Hamiltonian cycle: shuffle everyone into a ring where each
 * person gifts the next.
 *
 * Preferred over a plain derangement because a ring cannot produce mutual pairs
 * (A gets B while B gets A), which reads as a broken draw to users even though
 * it is technically valid.
 */
function tryCycle(
  count: number,
  allowed: boolean[][],
  random: () => number,
  attempts: number,
): number[] | null {
  const order = Array.from({ length: count }, (_, i) => i);
  for (let attempt = 0; attempt < attempts; attempt++) {
    shuffle(order, random);
    let valid = true;
    for (let i = 0; i < count; i++) {
      if (!allowed[order[i]][order[(i + 1) % count]]) {
        valid = false;
        break;
      }
    }
    if (valid) {
      const assignments = new Array<number>(count);
      for (let i = 0; i < count; i++) {
        assignments[order[i]] = order[(i + 1) % count];
      }
      return assignments;
    }
  }
  return null;
}

/**
 * Kuhn's augmenting-path matching over the bipartite graph givers x receivers.
 *
 * This is both the fallback pairing strategy and the source of truth for
 * feasibility: a perfect matching exists iff a valid draw exists. Adjacency is
 * visited in shuffled order so repeat draws on the same group differ.
 */
function matchAll(
  count: number,
  allowed: boolean[][],
  random: () => number,
): { assignments: number[]; unmatched: number[] } {
  /** receiver index -> giver index, or -1 when unclaimed. */
  const takenBy = new Int32Array(count).fill(-1);
  /** giver index -> receiver index, or -1 when unplaced. */
  const gives = new Int32Array(count).fill(-1);
  const unmatched: number[] = [];

  const candidates: number[][] = [];
  for (let giver = 0; giver < count; giver++) {
    const row: number[] = [];
    for (let receiver = 0; receiver < count; receiver++) {
      if (allowed[giver][receiver]) row.push(receiver);
    }
    candidates.push(shuffle(row, random));
  }

  const seen = new Uint8Array(count);

  function augment(giver: number): boolean {
    for (const receiver of candidates[giver]) {
      if (seen[receiver]) continue;
      seen[receiver] = 1;
      const holder = takenBy[receiver];
      if (holder === -1 || augment(holder)) {
        takenBy[receiver] = giver;
        gives[giver] = receiver;
        return true;
      }
    }
    return false;
  }

  const givers = shuffle(
    Array.from({ length: count }, (_, i) => i),
    random,
  );
  for (const giver of givers) {
    seen.fill(0);
    if (!augment(giver)) unmatched.push(giver);
  }

  return { assignments: Array.from(gives), unmatched };
}

function validateInput(input: DrawInput): DrawFailure | null {
  const { count, exclusions } = input;
  if (count < MIN_PARTICIPANTS) return { kind: "too-few", min: MIN_PARTICIPANTS };
  if (count > MAX_PARTICIPANTS) return { kind: "too-many", max: MAX_PARTICIPANTS };
  for (const { a, b } of exclusions) {
    const outOfRange = a < 0 || b < 0 || a >= count || b >= count;
    if (outOfRange || a === b) return { kind: "bad-exclusion", a, b };
  }
  return null;
}

/**
 * Can these participants and exclusions produce a valid draw at all?
 *
 * Called whenever exclusions change so the UI can name the blocking people
 * rather than letting the organizer hit "Draw names" and fail.
 */
export function checkFeasible(input: DrawInput): DrawFailure | null {
  const invalid = validateInput(input);
  if (invalid) return invalid;

  const allowed = buildAllowed(input.count, input.exclusions);
  const { unmatched } = matchAll(input.count, allowed, input.random ?? Math.random);
  if (unmatched.length === 0) return null;
  return { kind: "impossible", blocked: unmatched.sort((a, b) => a - b) };
}

/**
 * Draw the names.
 *
 * Tries a ring first (no mutual pairs), falls back to bipartite matching when
 * exclusions make a ring impossible. Only reports failure when no valid draw
 * exists at all — never by relaxing a rule.
 */
export function draw(input: DrawInput): DrawResult {
  const invalid = validateInput(input);
  if (invalid) return { ok: false, reason: invalid };

  const random = input.random ?? Math.random;
  const allowed = buildAllowed(input.count, input.exclusions);

  const cycle = tryCycle(input.count, allowed, random, 200);
  if (cycle) return { ok: true, assignments: cycle, strategy: "cycle" };

  const { assignments, unmatched } = matchAll(input.count, allowed, random);
  if (unmatched.length > 0) {
    return {
      ok: false,
      reason: { kind: "impossible", blocked: unmatched.sort((a, b) => a - b) },
    };
  }
  return { ok: true, assignments, strategy: "matching" };
}

/**
 * Assert a result satisfies every rule. Cheap enough to run as a guard before
 * persisting, so a future change to the engine can never write a bad draw.
 */
export function verifyAssignments(
  assignments: readonly number[],
  exclusions: readonly ExclusionPair[],
): boolean {
  const count = assignments.length;
  if (count === 0) return false;
  if (new Set(assignments).size !== count) return false; // everyone receives exactly once
  for (let giver = 0; giver < count; giver++) {
    const receiver = assignments[giver];
    if (receiver === giver) return false;
    if (receiver < 0 || receiver >= count) return false;
  }
  for (const { a, b } of exclusions) {
    if (assignments[a] === b || assignments[b] === a) return false;
  }
  return true;
}
