import { strict as assert } from "node:assert";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { after, before, describe, it } from "node:test";

const TEST_DB = join(tmpdir(), `santapicker-queries-${process.pid}.sqlite`);
process.env.SANTA_DB_FILE = TEST_DB;

const { getDatabase, closeDatabase } = await import("../src/lib/db/local.ts");
const { createEvent } = await import("../src/lib/events.ts");
const {
  getEventByOrganizerToken,
  getReveal,
  getRoster,
  markOpened,
  markOrganizerEmailed,
  markRevealed,
  purgeExpired,
  saveWishlist,
} = await import("../src/lib/queries.ts");

const PEOPLE = [{ name: "Ravi" }, { name: "Priya" }, { name: "Sam" }, { name: "Meera" }];

async function seed() {
  return createEvent(getDatabase(), {
    groupName: "Test Crew",
    budget: "25",
    currency: "INR",
    organizerEmail: "organizer@example.com",
    participants: PEOPLE,
    exclusions: [{ a: 0, b: 1 }],
  });
}

describe("queries", () => {
  before(() => rmSync(TEST_DB, { force: true }));
  after(() => {
    closeDatabase();
    rmSync(TEST_DB, { force: true });
  });

  it("does not treat a stored organizer email as evidence one was sent", async () => {
    // The manage page reads exactly this to decide whether it may say the link
    // was emailed. Storing an address must never be enough on its own — that
    // conflation had the page promising mail nobody ever sent.
    const created = await seed();
    const db = getDatabase();

    const before = await getEventByOrganizerToken(db, created.organizerToken);
    assert.ok(before);
    assert.equal(before.organizer_email, "organizer@example.com");
    assert.equal(before.organizer_emailed_at, null, "no send has happened yet");

    await markOrganizerEmailed(db, before.id);

    const after = await getEventByOrganizerToken(db, created.organizerToken);
    assert.ok(after?.organizer_emailed_at, "a confirmed send is recorded");
  });

  it("never exposes assignments through the organizer's roster", async () => {
    // The privacy guarantee the whole product rests on, asserted at the data
    // layer so a future template change cannot quietly leak it.
    const created = await seed();
    const event = await getEventByOrganizerToken(getDatabase(), created.organizerToken);
    assert.ok(event);

    const roster = await getRoster(getDatabase(), event.id);
    assert.equal(roster.length, 4);
    for (const person of roster) {
      assert.ok(!("receiver_position" in person), "roster must not carry assignments");
      assert.ok(!("wishlist" in person), "roster must not carry wishlist text");
    }
  });

  it("gives a participant their match and their giftee's wishlist, and no tokens", async () => {
    const created = await seed();
    const giver = created.participants[0];

    const row = await getReveal(getDatabase(), giver.token);
    assert.ok(row);
    assert.equal(row.name, "Ravi");
    assert.ok(row.receiver_name);
    assert.notEqual(row.receiver_name, "Ravi", "nobody gifts themselves");
    // Ravi and Priya were excluded from each other.
    assert.notEqual(row.receiver_name, "Priya");
    assert.ok(!("receiver_token" in row), "a gifter must never receive their giftee's token");
  });

  it("shows the giftee's wishlist to their gifter", async () => {
    const created = await seed();
    const roster = await getRoster(getDatabase(), (await eventIdOf(created.organizerToken))!);

    // Find who gifts whom without going through the public query surface.
    const db = getDatabase();
    const pairs = await db
      .prepare(
        `SELECT p.token AS giver_token, r.token AS receiver_token
           FROM participants p
           JOIN participants r
             ON r.event_id = p.event_id AND r.position = p.receiver_position
          WHERE p.event_id = ?`,
      )
      .bind((await eventIdOf(created.organizerToken))!)
      .all<{ giver_token: string; receiver_token: string }>();

    const pair = pairs.results[0];
    await saveWishlist(db, pair.receiver_token, "Filter coffee");

    const row = await getReveal(db, pair.giver_token);
    assert.equal(row?.receiver_wishlist, "Filter coffee");
    assert.equal(roster.length, 4);
  });

  it("records opened and revealed only once", async () => {
    const created = await seed();
    const token = created.participants[0].token;
    const db = getDatabase();

    await markOpened(db, token);
    const first = await getReveal(db, token);
    await markRevealed(db, token);
    const afterFirstReveal = await getReveal(db, token);

    assert.equal(first?.revealed_at, null);
    assert.ok(afterFirstReveal?.revealed_at);

    // A second call must not move the timestamp — it records the first time.
    await markRevealed(db, token);
    const afterSecond = await getReveal(db, token);
    assert.equal(afterSecond?.revealed_at, afterFirstReveal?.revealed_at);
  });

  it("purges only events past their expiry, and cascades", async () => {
    const db = getDatabase();
    const created = await seed();
    const eventId = (await eventIdOf(created.organizerToken))!;

    // Age this one past its 90 days without touching the others.
    await db
      .prepare(`UPDATE events SET expires_at = ? WHERE id = ?`)
      .bind(1000, eventId)
      .run();

    const before = await countRows("events");
    const removed = await purgeExpired(db, 2000);
    assert.equal(removed, 1);
    assert.equal(await countRows("events"), before - 1);

    const orphans = await db
      .prepare(
        `SELECT COUNT(*) AS count FROM participants p
           LEFT JOIN events e ON e.id = p.event_id
          WHERE e.id IS NULL`,
      )
      .first<{ count: number }>();
    assert.equal(orphans?.count, 0, "expired events must not leave participant rows behind");
  });
});

async function eventIdOf(organizerToken: string): Promise<string | undefined> {
  const event = await getEventByOrganizerToken(getDatabase(), organizerToken);
  return event?.id;
}

async function countRows(table: string): Promise<number> {
  const row = await getDatabase()
    .prepare(`SELECT COUNT(*) AS count FROM ${table}`)
    .first<{ count: number }>();
  return row?.count ?? 0;
}
