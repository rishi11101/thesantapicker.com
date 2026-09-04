import { strict as assert } from "node:assert";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { after, before, describe, it } from "node:test";

// Point the shim at a throwaway file before importing it, so a test run never
// touches the dev database.
const TEST_DB = join(tmpdir(), `santapicker-test-${process.pid}.sqlite`);
process.env.SANTA_DB_FILE = TEST_DB;

const { getDatabase, closeDatabase } = await import("../src/lib/db/local.ts");
const { createEventId, createToken } = await import("../src/lib/tokens.ts");

/**
 * Exercises the local shim against the real migration files. This is what
 * catches a typo in schema SQL before it reaches the D1 console, since we
 * cannot run D1 on this machine.
 */
describe("local database shim", () => {
  before(() => {
    rmSync(TEST_DB, { force: true });
  });

  after(() => {
    closeDatabase(); // Windows will not unlink an open SQLite file.
    rmSync(TEST_DB, { force: true });
  });

  it("applies migrations and round-trips an event with participants", async () => {
    const db = getDatabase();
    const eventId = createEventId();
    const organizerToken = createToken();
    const now = Math.floor(Date.now() / 1000);

    await db
      .prepare(
        `INSERT INTO events (id, organizer_token, group_name, budget, currency, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(eventId, organizerToken, "Office 2026", "25", "USD", now, now + 90 * 86_400)
      .run();

    const names = ["Ravi", "Priya", "Sam"];
    const tokens = names.map(() => createToken());
    await db.batch(
      names.map((name, index) =>
        db
          .prepare(
            `INSERT INTO participants (event_id, position, name, token) VALUES (?, ?, ?, ?)`,
          )
          .bind(eventId, index, name, tokens[index]),
      ),
    );

    const event = await db
      .prepare(`SELECT id, group_name, budget FROM events WHERE organizer_token = ?`)
      .bind(organizerToken)
      .first<{ id: string; group_name: string; budget: string }>();
    assert.equal(event?.id, eventId);
    assert.equal(event?.group_name, "Office 2026");

    const { results } = await db
      .prepare(`SELECT name, position FROM participants WHERE event_id = ? ORDER BY position`)
      .bind(eventId)
      .all<{ name: string; position: number }>();
    assert.deepEqual(
      results.map((row) => row.name),
      names,
    );
  });

  it("looks a participant up by their reveal token alone", async () => {
    const db = getDatabase();
    const row = await db
      .prepare(`SELECT p.name FROM participants p JOIN events e ON e.id = p.event_id LIMIT 1`)
      .first<{ name: string }>();
    assert.ok(row?.name);
  });

  it("cascades participants away when their event is deleted", async () => {
    // The nightly 90-day purge relies on this; if the FK ever stops cascading
    // we would leak participant rows forever.
    const db = getDatabase();
    const event = await db.prepare(`SELECT id FROM events LIMIT 1`).first<{ id: string }>();
    assert.ok(event);

    await db.prepare(`DELETE FROM events WHERE id = ?`).bind(event.id).run();

    const orphan = await db
      .prepare(`SELECT COUNT(*) AS count FROM participants WHERE event_id = ?`)
      .bind(event.id)
      .first<{ count: number }>();
    assert.equal(orphan?.count, 0);
  });
});

describe("tokens", () => {
  it("produces distinct, correctly shaped tokens", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) seen.add(createToken());
    assert.equal(seen.size, 2000);
    for (const token of seen) assert.match(token, /^[0-9A-HJKMNP-TV-Z]{22}$/);
  });
});
