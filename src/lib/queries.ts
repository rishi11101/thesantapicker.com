/**
 * Every read and write the manage and reveal pages need.
 *
 * Two rules enforced here rather than at the call sites, because forgetting
 * either would be a privacy bug rather than a visual one:
 *
 *   1. Organizer queries never select assignments. The organizer is usually
 *      playing too, so a manage page that knows the pairings isn't secret.
 *   2. Participant queries never select the receiver's token — only their name
 *      and wishlist. Otherwise a gifter could open their giftee's page.
 */
import type { SantaDatabase } from "./db/types.ts";

export interface EventRow {
  id: string;
  group_name: string | null;
  budget: string | null;
  currency: string;
  exchange_date: string | null;
  reveal_at: number | null;
  organizer_email: string | null;
  note: string | null;
  created_at: number;
  expires_at: number;
  /** Epoch seconds of a *confirmed* organizer-link send; NULL when none. */
  organizer_emailed_at: number | null;
}

export interface RosterRow {
  position: number;
  name: string;
  email: string | null;
  token: string;
  opened_at: number | null;
  revealed_at: number | null;
  has_wishlist: number;
}

/** What a participant is allowed to see about their own page. */
export interface RevealRow {
  name: string;
  wishlist: string | null;
  revealed_at: number | null;
  group_name: string | null;
  budget: string | null;
  currency: string;
  exchange_date: string | null;
  reveal_at: number | null;
  note: string | null;
  receiver_name: string | null;
  receiver_wishlist: string | null;
}

export async function getEventByOrganizerToken(
  db: SantaDatabase,
  token: string,
): Promise<EventRow | null> {
  return db
    .prepare(
      `SELECT id, group_name, budget, currency, exchange_date, reveal_at,
              organizer_email, note, created_at, expires_at, organizer_emailed_at
         FROM events
        WHERE organizer_token = ?`,
    )
    .bind(token)
    .first<EventRow>();
}

/**
 * The roster for the manage page. `has_wishlist` is a flag, not the text — the
 * organizer has no business reading everyone's wishlists, and `receiver_position`
 * is never selected here.
 */
export async function getRoster(db: SantaDatabase, eventId: string): Promise<RosterRow[]> {
  const { results } = await db
    .prepare(
      `SELECT position, name, email, token, opened_at, revealed_at,
              CASE WHEN wishlist IS NOT NULL AND wishlist != '' THEN 1 ELSE 0 END AS has_wishlist
         FROM participants
        WHERE event_id = ?
        ORDER BY position`,
    )
    .bind(eventId)
    .all<RosterRow>();
  return results;
}

export async function getExclusions(
  db: SantaDatabase,
  eventId: string,
): Promise<Array<{ a_position: number; b_position: number }>> {
  const { results } = await db
    .prepare(`SELECT a_position, b_position FROM exclusions WHERE event_id = ?`)
    .bind(eventId)
    .all<{ a_position: number; b_position: number }>();
  return results;
}

export async function getReveal(db: SantaDatabase, token: string): Promise<RevealRow | null> {
  return db
    .prepare(
      `SELECT p.name, p.wishlist, p.revealed_at,
              e.group_name, e.budget, e.currency, e.exchange_date, e.reveal_at, e.note,
              r.name AS receiver_name, r.wishlist AS receiver_wishlist
         FROM participants p
         JOIN events e ON e.id = p.event_id
         LEFT JOIN participants r
                ON r.event_id = p.event_id AND r.position = p.receiver_position
        WHERE p.token = ?`,
    )
    .bind(token)
    .first<RevealRow>();
}

/**
 * Record that a reveal link was opened, once.
 *
 * Guarded on NULL so a participant revisiting their page doesn't burn a D1 write
 * per visit — this runs on every page load, and writes are the scarcer quota.
 */
export async function markOpened(db: SantaDatabase, token: string): Promise<void> {
  await db
    .prepare(`UPDATE participants SET opened_at = ? WHERE token = ? AND opened_at IS NULL`)
    .bind(Math.floor(Date.now() / 1000), token)
    .run();
}

export async function markRevealed(db: SantaDatabase, token: string): Promise<void> {
  await db
    .prepare(`UPDATE participants SET revealed_at = ? WHERE token = ? AND revealed_at IS NULL`)
    .bind(Math.floor(Date.now() / 1000), token)
    .run();
}

export async function saveWishlist(
  db: SantaDatabase,
  token: string,
  wishlist: string,
): Promise<boolean> {
  const result = await db
    .prepare(`UPDATE participants SET wishlist = ? WHERE token = ?`)
    .bind(wishlist || null, token)
    .run();
  return result.meta.changes > 0;
}

/**
 * Record that the organizer link actually reached the mail provider.
 *
 * Only ever called after a send returns success, because the manage page reads
 * this to decide whether it may claim the email was sent. Storing an address is
 * not evidence that anything was delivered — conflating the two is what made
 * the page promise mail that a missing API key had silently swallowed.
 */
export async function markOrganizerEmailed(
  db: SantaDatabase,
  eventId: string,
): Promise<void> {
  await db
    .prepare(`UPDATE events SET organizer_emailed_at = ? WHERE id = ?`)
    .bind(Math.floor(Date.now() / 1000), eventId)
    .run();
}

export interface EventUpdate {
  groupName: string | null;
  budget: string | null;
  currency: string;
  exchangeDate: string | null;
  revealAt: number | null;
  note: string | null;
}

export async function updateEvent(
  db: SantaDatabase,
  eventId: string,
  update: EventUpdate,
): Promise<void> {
  await db
    .prepare(
      `UPDATE events
          SET group_name = ?, budget = ?, currency = ?, exchange_date = ?,
              reveal_at = ?, note = ?
        WHERE id = ?`,
    )
    .bind(
      update.groupName,
      update.budget,
      update.currency,
      update.exchangeDate,
      update.revealAt,
      update.note,
      eventId,
    )
    .run();
}

/** Current draw as giver position -> receiver position. */
export async function getAssignments(
  db: SantaDatabase,
  eventId: string,
): Promise<Map<number, number>> {
  const { results } = await db
    .prepare(
      `SELECT position, receiver_position
         FROM participants
        WHERE event_id = ? AND receiver_position IS NOT NULL`,
    )
    .bind(eventId)
    .all<{ position: number; receiver_position: number }>();

  return new Map(results.map((row) => [row.position, row.receiver_position]));
}

/**
 * Write assignments back.
 *
 * Keyed by position rather than array index, because removing a participant
 * leaves permanent gaps in the position sequence — an index-based version
 * silently corrupts the draw the first time someone is removed.
 *
 * `resetRevealedFor` is deliberately narrow: only people whose giftee actually
 * changed get their reveal state cleared. After a one-person splice that is a
 * single participant, so everyone else keeps the match they already opened.
 *
 * Reveal tokens are never reissued — links already sent must keep working.
 */
export async function applyAssignments(
  db: SantaDatabase,
  eventId: string,
  assignments: ReadonlyMap<number, number>,
  resetRevealedFor: readonly number[],
): Promise<void> {
  const reset = new Set(resetRevealedFor);

  await db.batch(
    [...assignments].map(([giver, receiver]) =>
      db
        .prepare(
          reset.has(giver)
            ? `UPDATE participants SET receiver_position = ?, revealed_at = NULL
                WHERE event_id = ? AND position = ?`
            : `UPDATE participants SET receiver_position = ?
                WHERE event_id = ? AND position = ?`,
        )
        .bind(receiver, eventId, giver),
    ),
  );
}

/** Positions are never reused, so the next one is always one past the highest. */
export async function nextPosition(db: SantaDatabase, eventId: string): Promise<number> {
  const row = await db
    .prepare(`SELECT COALESCE(MAX(position), -1) AS highest FROM participants WHERE event_id = ?`)
    .bind(eventId)
    .first<{ highest: number }>();
  return (row?.highest ?? -1) + 1;
}

export async function insertParticipant(
  db: SantaDatabase,
  eventId: string,
  participant: { position: number; name: string; email: string | null; token: string },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO participants (event_id, position, name, email, token)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(eventId, participant.position, participant.name, participant.email, participant.token)
    .run();
}

/**
 * Remove one participant and any exclusion rule that mentioned them — a rule
 * about someone who has left would otherwise silently constrain future redraws.
 */
export async function deleteParticipant(
  db: SantaDatabase,
  eventId: string,
  position: number,
): Promise<void> {
  await db.batch([
    db
      .prepare(`DELETE FROM participants WHERE event_id = ? AND position = ?`)
      .bind(eventId, position),
    db
      .prepare(
        `DELETE FROM exclusions WHERE event_id = ? AND (a_position = ? OR b_position = ?)`,
      )
      .bind(eventId, position, position),
  ]);
}

export async function deleteEvent(db: SantaDatabase, eventId: string): Promise<void> {
  // Participants and exclusions go with it via ON DELETE CASCADE.
  await db.prepare(`DELETE FROM events WHERE id = ?`).bind(eventId).run();
}

/** Used by the nightly cron. Returns how many events were removed. */
export async function purgeExpired(db: SantaDatabase, now: number): Promise<number> {
  const result = await db.prepare(`DELETE FROM events WHERE expires_at < ?`).bind(now).run();
  return result.meta.changes;
}
