/**
 * Request validation for the draw endpoint.
 *
 * The client already enforces all of this, which is exactly why the server has
 * to as well — the client is a suggestion, the endpoint is the contract.
 */
import { MAX_PARTICIPANTS, MIN_PARTICIPANTS, type ExclusionPair } from "./draw.ts";

export const LIMITS = {
  name: 60,
  groupName: 80,
  budget: 20,
  note: 400,
  email: 254,
  currency: 3,
} as const;

export interface DrawRequest {
  groupName: string | null;
  budget: string | null;
  currency: string;
  exchangeDate: string | null;
  revealAt: number | null;
  /** Optional; only used to email the manage link and for lost-link recovery. */
  organizerEmail: string | null;
  participants: Array<{ name: string; email: string | null }>;
  exclusions: ExclusionPair[];
}

export type ValidationResult =
  | { ok: true; value: DrawRequest }
  | { ok: false; error: string };

function asString(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return trimmed.slice(0, max);
}

/** Deliberately permissive: we send to this address, we do not police it. */
function asEmail(value: unknown): string | null {
  const email = asString(value, LIMITS.email);
  if (!email) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** `YYYY-MM-DD`, and a date that actually exists. */
function asDate(value: unknown): string | null {
  const raw = asString(value, 10);
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const parsed = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10) === raw ? raw : null;
}

export function validateDrawRequest(body: unknown): ValidationResult {
  if (typeof body !== "object" || body === null) {
    return { ok: false, error: "Expected a JSON object." };
  }
  const input = body as Record<string, unknown>;

  if (!Array.isArray(input.participants)) {
    return { ok: false, error: "Add some participants first." };
  }

  const participants: Array<{ name: string; email: string | null }> = [];
  for (const entry of input.participants) {
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as Record<string, unknown>;
    const name = asString(record.name, LIMITS.name);
    if (!name) continue;
    participants.push({ name, email: asEmail(record.email) });
  }

  if (participants.length < MIN_PARTICIPANTS) {
    return { ok: false, error: `You need at least ${MIN_PARTICIPANTS} people to draw names.` };
  }
  if (participants.length > MAX_PARTICIPANTS) {
    return { ok: false, error: `That is more than ${MAX_PARTICIPANTS} people.` };
  }

  const exclusions: ExclusionPair[] = [];
  const seenPairs = new Set<string>();
  if (Array.isArray(input.exclusions)) {
    for (const entry of input.exclusions) {
      if (typeof entry !== "object" || entry === null) continue;
      const record = entry as Record<string, unknown>;
      const a = Number(record.a);
      const b = Number(record.b);
      const inRange =
        Number.isInteger(a) &&
        Number.isInteger(b) &&
        a >= 0 &&
        b >= 0 &&
        a < participants.length &&
        b < participants.length;
      if (!inRange || a === b) {
        return { ok: false, error: "One of those exclusion rules doesn't make sense." };
      }
      // Exclusions are symmetric, so store each pair once regardless of order.
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      exclusions.push({ a, b });
    }
  }

  const currency = asString(input.currency, LIMITS.currency)?.toUpperCase() ?? "USD";

  let revealAt: number | null = null;
  if (input.revealAt !== null && input.revealAt !== undefined) {
    const value = Number(input.revealAt);
    // Anything in the past is not a countdown; treat it as "no countdown".
    if (Number.isFinite(value) && value > Math.floor(Date.now() / 1000)) {
      revealAt = Math.floor(value);
    }
  }

  return {
    ok: true,
    value: {
      groupName: asString(input.groupName, LIMITS.groupName),
      budget: asString(input.budget, LIMITS.budget),
      currency: /^[A-Z]{3}$/.test(currency) ? currency : "USD",
      exchangeDate: asDate(input.exchangeDate),
      revealAt,
      organizerEmail: asEmail(input.organizerEmail),
      participants,
      exclusions,
    },
  };
}
