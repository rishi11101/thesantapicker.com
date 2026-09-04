/**
 * Adding and removing one person after the draw has already happened.
 *
 * The naive approach is to redraw everyone, but that silently invalidates every
 * match people have already opened — and the organizer has no way to tell who
 * had looked. So instead we splice the assignment cycle, which changes exactly
 * one other person's giftee:
 *
 *   remove X:   G -> X -> R      becomes   G -> R          (only G is affected)
 *   add Y:      G -> R           becomes   G -> Y -> R     (only G is affected)
 *
 * Assignments are keyed by *position*, not by array index, because removing a
 * participant leaves permanent gaps in the position sequence.
 */
import { MIN_PARTICIPANTS, type ExclusionPair } from "./draw.ts";

/** giver position -> receiver position. */
export type Assignments = Map<number, number>;

export type SpliceResult =
  | { ok: true; assignments: Assignments; changed: number[] }
  | { ok: false; reason: "too-few" | "not-found" | "needs-redraw" };

function violates(
  assignments: Assignments,
  exclusions: readonly ExclusionPair[],
): boolean {
  for (const [giver, receiver] of assignments) {
    if (giver === receiver) return true;
  }
  for (const { a, b } of exclusions) {
    if (assignments.get(a) === b || assignments.get(b) === a) return true;
  }
  return false;
}

/**
 * Drop one participant, re-pointing their gifter at their giftee.
 *
 * `changed` names the positions whose giftee is now different, so the organizer
 * can be told exactly who needs to check their link again.
 */
export function removeParticipant(
  assignments: Assignments,
  position: number,
  exclusions: readonly ExclusionPair[],
): SpliceResult {
  if (!assignments.has(position)) return { ok: false, reason: "not-found" };
  if (assignments.size - 1 < MIN_PARTICIPANTS) return { ok: false, reason: "too-few" };

  let gifter: number | undefined;
  for (const [giver, receiver] of assignments) {
    if (receiver === position) {
      gifter = giver;
      break;
    }
  }
  if (gifter === undefined) return { ok: false, reason: "not-found" };

  const giftee = assignments.get(position);
  if (giftee === undefined) return { ok: false, reason: "not-found" };

  const next = new Map(assignments);
  next.delete(position);
  next.set(gifter, giftee);

  // Only reachable when the removal forces a pairing the organizer excluded, or
  // a self-match. The caller falls back to a full redraw and says so.
  if (violates(next, exclusions)) return { ok: false, reason: "needs-redraw" };

  return { ok: true, assignments: next, changed: [gifter] };
}

/**
 * Insert a new participant into the cycle.
 *
 * Always succeeds: the newcomer has no exclusion rules yet, so any insertion
 * point is valid. We still scan for one that keeps the result clean rather than
 * assuming it.
 */
export function addParticipant(
  assignments: Assignments,
  position: number,
  exclusions: readonly ExclusionPair[],
): SpliceResult {
  if (assignments.has(position)) return { ok: false, reason: "not-found" };

  for (const [gifter, giftee] of assignments) {
    const next = new Map(assignments);
    next.set(gifter, position);
    next.set(position, giftee);
    if (!violates(next, exclusions)) {
      return { ok: true, assignments: next, changed: [gifter] };
    }
  }

  return { ok: false, reason: "needs-redraw" };
}

/** Assert the map is still a valid Secret Santa draw. Used before persisting. */
export function verifyRoster(
  assignments: Assignments,
  exclusions: readonly ExclusionPair[],
): boolean {
  if (assignments.size < MIN_PARTICIPANTS) return false;

  const receivers = new Set(assignments.values());
  if (receivers.size !== assignments.size) return false; // everyone receives once

  for (const receiver of receivers) {
    if (!assignments.has(receiver)) return false; // gifting someone who left
  }

  return !violates(assignments, exclusions);
}
