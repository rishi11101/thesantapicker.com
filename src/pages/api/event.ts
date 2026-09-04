import type { APIRoute } from "astro";
import { getDatabase } from "virtual:santa-db";
import {
  MAX_PARTICIPANTS,
  MIN_PARTICIPANTS,
  draw,
  verifyAssignments,
  type ExclusionPair,
} from "../../lib/draw.ts";
import { addParticipant, removeParticipant, verifyRoster } from "../../lib/roster.ts";
import { emailConfigured, participantLinkMessage, sendAll } from "../../lib/email.ts";
import { rateLimited } from "../../lib/rate/guard.ts";
import { createToken, looksLikeToken } from "../../lib/tokens.ts";
import {
  applyAssignments,
  deleteEvent,
  deleteParticipant,
  getAssignments,
  getEventByOrganizerToken,
  getExclusions,
  getRoster,
  insertParticipant,
  nextPosition,
  updateEvent,
} from "../../lib/queries.ts";
import type { SantaDatabase } from "../../lib/db/types.ts";
import { LIMITS } from "../../lib/validate.ts";

export const prerender = false;

/**
 * Organizer actions. The organizer token in the body is the only credential —
 * there are no accounts — so it is checked against the database on every call
 * before anything is touched.
 */
function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

async function exclusionPairs(
  db: SantaDatabase,
  eventId: string,
): Promise<ExclusionPair[]> {
  return (await getExclusions(db, eventId)).map((pair) => ({
    a: pair.a_position,
    b: pair.b_position,
  }));
}

/**
 * Draw the whole group again.
 *
 * `draw()` works on contiguous indices, but positions have gaps once anyone has
 * been removed — so map through the sorted position list in both directions.
 * Doing this by index instead silently corrupts the draw.
 */
async function redrawEverything(
  db: SantaDatabase,
  eventId: string,
): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const roster = await getRoster(db, eventId);
  const positions = roster.map((person) => person.position).sort((a, b) => a - b);
  const indexOf = new Map(positions.map((position, index) => [position, index]));

  const exclusions = (await exclusionPairs(db, eventId))
    .map((pair) => ({ a: indexOf.get(pair.a), b: indexOf.get(pair.b) }))
    .filter((pair): pair is ExclusionPair => pair.a !== undefined && pair.b !== undefined);

  const result = draw({ count: positions.length, exclusions });
  if (!result.ok) {
    return { ok: false, error: "These exclusions no longer allow a valid draw.", status: 422 };
  }
  if (!verifyAssignments(result.assignments, exclusions)) {
    return { ok: false, error: "The redraw failed verification and was not saved.", status: 500 };
  }

  const assignments = new Map(
    result.assignments.map((receiverIndex, giverIndex) => [
      positions[giverIndex],
      positions[receiverIndex],
    ]),
  );
  await applyAssignments(db, eventId, assignments, positions);
  return { ok: true };
}

function asEmail(value: unknown): string | null {
  const email = text(value, LIMITS.email);
  if (!email) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

export const POST: APIRoute = async ({ request, url }) => {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "Could not read that request." }, 400);
  }

  const token = body.token;
  if (!looksLikeToken(token)) {
    return json({ error: "Not a valid organizer link." }, 400);
  }

  const db = getDatabase();
  const event = await getEventByOrganizerToken(db, token);
  if (!event) {
    return json({ error: "This event no longer exists." }, 404);
  }

  switch (body.action) {
    case "update": {
      const currency = text(body.currency, LIMITS.currency)?.toUpperCase() ?? event.currency;
      let revealAt: number | null = null;
      if (body.revealAt !== null && body.revealAt !== undefined) {
        const value = Number(body.revealAt);
        // A countdown that has already passed is just "no countdown".
        if (Number.isFinite(value) && value > Math.floor(Date.now() / 1000)) {
          revealAt = Math.floor(value);
        }
      }

      await updateEvent(db, event.id, {
        groupName: text(body.groupName, LIMITS.groupName),
        budget: text(body.budget, LIMITS.budget),
        currency: /^[A-Z]{3}$/.test(currency) ? currency : "USD",
        exchangeDate: text(body.exchangeDate, 10),
        revealAt,
        note: text(body.note, LIMITS.note),
      });
      return json({ ok: true }, 200);
    }

    case "redraw": {
      const redrawn = await redrawEverything(db, event.id);
      if (!redrawn.ok) return json({ error: redrawn.error }, redrawn.status);
      return json({ ok: true, changed: "everyone" }, 200);
    }

    case "add-participant": {
      const name = text(body.name, LIMITS.name);
      if (!name) return json({ error: "Enter a name." }, 400);

      const roster = await getRoster(db, event.id);
      if (roster.length >= MAX_PARTICIPANTS) {
        return json({ error: `That's the ${MAX_PARTICIPANTS}-person limit.` }, 422);
      }
      if (roster.some((person) => person.name.toLowerCase() === name.toLowerCase())) {
        return json({ error: `${name} is already on the list.` }, 422);
      }

      const email = asEmail(body.email);
      const position = await nextPosition(db, event.id);
      const token = createToken();
      await insertParticipant(db, event.id, { position, name, email, token });

      const exclusions = await exclusionPairs(db, event.id);
      const spliced = addParticipant(await getAssignments(db, event.id), position, exclusions);

      if (!spliced.ok || !verifyRoster(spliced.assignments, exclusions)) {
        // Could not slot them in without breaking a rule; redraw instead and
        // say so, rather than leaving the newcomer with no giftee.
        const redrawn = await redrawEverything(db, event.id);
        if (!redrawn.ok) return json({ error: redrawn.error }, redrawn.status);
        return json({ ok: true, added: name, changed: "everyone" }, 200);
      }

      await applyAssignments(db, event.id, spliced.assignments, spliced.changed);
      const changedNames = roster
        .filter((person) => spliced.changed.includes(person.position))
        .map((person) => person.name);
      return json({ ok: true, added: name, changedNames }, 200);
    }

    case "remove-participant": {
      const position = Number(body.position);
      if (!Number.isInteger(position)) return json({ error: "Unknown participant." }, 400);

      const roster = await getRoster(db, event.id);
      const leaving = roster.find((person) => person.position === position);
      if (!leaving) return json({ error: "Unknown participant." }, 404);

      const exclusions = await exclusionPairs(db, event.id);
      const spliced = removeParticipant(
        await getAssignments(db, event.id),
        position,
        exclusions,
      );

      if (!spliced.ok && spliced.reason === "too-few") {
        return json(
          { error: `A draw needs at least ${MIN_PARTICIPANTS} people. Delete the exchange instead.` },
          422,
        );
      }

      await deleteParticipant(db, event.id, position);

      if (!spliced.ok || !verifyRoster(spliced.assignments, exclusions)) {
        const redrawn = await redrawEverything(db, event.id);
        if (!redrawn.ok) return json({ error: redrawn.error }, redrawn.status);
        return json({ ok: true, removed: leaving.name, changed: "everyone" }, 200);
      }

      await applyAssignments(db, event.id, spliced.assignments, spliced.changed);
      const changedNames = roster
        .filter((person) => spliced.changed.includes(person.position))
        .map((person) => person.name);
      return json({ ok: true, removed: leaving.name, changedNames }, 200);
    }

    case "email-participants": {
      // Token-gated, but a leaked organizer link should not become a way to
      // spam a whole roster repeatedly.
      const limited = await rateLimited(request, "email");
      if (limited) return limited;

      if (!emailConfigured()) {
        return json({ error: "Email isn't set up on this site yet." }, 503);
      }

      const roster = await getRoster(db, event.id);
      const withEmail = roster.filter((person) => person.email);
      if (withEmail.length === 0) {
        return json({ error: "Nobody has an email address on this list." }, 422);
      }

      // Awaited rather than deferred: the organizer clicked a button and is
      // waiting to be told how many actually went out.
      const sent = await sendAll(
        withEmail.map((person) =>
          participantLinkMessage(person.email as string, person.name, `${url.origin}/r/${person.token}`, {
            groupName: event.group_name,
            budget: event.budget,
            currency: event.currency,
            exchangeDate: event.exchange_date,
          }),
        ),
      );

      return json({ ok: true, sent, attempted: withEmail.length }, 200);
    }

    case "delete": {
      await deleteEvent(db, event.id);
      return json({ ok: true }, 200);
    }

    default:
      return json({ error: "Unknown action." }, 400);
  }
};
