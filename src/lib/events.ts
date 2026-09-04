/**
 * Event persistence. Every write that creates or replaces a draw goes through
 * here so the "verify before persisting" guard can never be skipped.
 */
import { draw, verifyAssignments, type ExclusionPair } from "./draw.ts";
import { createEventId, createToken } from "./tokens.ts";
import type { SantaDatabase } from "./db/types.ts";

/** Events self-destruct. Stated on the site as a privacy guarantee. */
export const EVENT_LIFETIME_DAYS = 90;

export interface NewParticipant {
  name: string;
  email?: string | null;
}

export interface NewEvent {
  groupName?: string | null;
  budget?: string | null;
  currency?: string;
  exchangeDate?: string | null;
  revealAt?: number | null;
  organizerEmail?: string | null;
  note?: string | null;
  participants: NewParticipant[];
  /** Index pairs into `participants`. */
  exclusions: ExclusionPair[];
}

export interface CreatedEvent {
  eventId: string;
  organizerToken: string;
  participants: Array<{ position: number; name: string; token: string }>;
}

export class DrawImpossibleError extends Error {
  // Written as a plain field rather than a parameter property: Node's
  // type-stripping (which runs the test suite) rejects parameter properties.
  blocked: number[];

  constructor(blocked: number[]) {
    super("No valid draw exists for these exclusions");
    this.name = "DrawImpossibleError";
    this.blocked = blocked;
  }
}

export async function createEvent(
  db: SantaDatabase,
  input: NewEvent,
): Promise<CreatedEvent> {
  const result = draw({ count: input.participants.length, exclusions: input.exclusions });
  if (!result.ok) {
    const blocked = result.reason.kind === "impossible" ? result.reason.blocked : [];
    throw new DrawImpossibleError(blocked);
  }

  // Belt and braces: a future change to the engine must not be able to write a
  // draw where someone gifts themselves or an exclusion is violated.
  if (!verifyAssignments(result.assignments, input.exclusions)) {
    throw new Error("Draw failed verification and was not saved");
  }

  const eventId = createEventId();
  const organizerToken = createToken();
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + EVENT_LIFETIME_DAYS * 86_400;

  const participants = input.participants.map((participant, position) => ({
    position,
    name: participant.name,
    token: createToken(),
  }));

  const statements = [
    db
      .prepare(
        `INSERT INTO events
           (id, organizer_token, group_name, budget, currency, exchange_date,
            reveal_at, organizer_email, note, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        eventId,
        organizerToken,
        input.groupName ?? null,
        input.budget ?? null,
        input.currency ?? "USD",
        input.exchangeDate ?? null,
        input.revealAt ?? null,
        input.organizerEmail ?? null,
        input.note ?? null,
        now,
        expiresAt,
      ),
    ...participants.map((participant, index) =>
      db
        .prepare(
          `INSERT INTO participants
             (event_id, position, name, email, token, receiver_position)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          eventId,
          participant.position,
          participant.name,
          input.participants[index].email ?? null,
          participant.token,
          result.assignments[index],
        ),
    ),
    ...input.exclusions.map((pair) =>
      db
        .prepare(`INSERT INTO exclusions (event_id, a_position, b_position) VALUES (?, ?, ?)`)
        .bind(eventId, pair.a, pair.b),
    ),
  ];

  // One atomic batch: a half-written event with some participants missing would
  // be worse than no event at all.
  await db.batch(statements);

  return { eventId, organizerToken, participants };
}
