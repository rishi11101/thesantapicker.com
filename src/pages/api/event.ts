import type { APIRoute } from "astro";
import { getDatabase } from "virtual:santa-db";
import { draw, verifyAssignments } from "../../lib/draw.ts";
import { emailConfigured, participantLinkMessage, sendAll } from "../../lib/email.ts";
import { looksLikeToken } from "../../lib/tokens.ts";
import {
  deleteEvent,
  getEventByOrganizerToken,
  getExclusions,
  getRoster,
  replaceAssignments,
  updateEvent,
} from "../../lib/queries.ts";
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
      const roster = await getRoster(db, event.id);
      const exclusions = (await getExclusions(db, event.id)).map((pair) => ({
        a: pair.a_position,
        b: pair.b_position,
      }));

      const result = draw({ count: roster.length, exclusions });
      if (!result.ok) {
        return json({ error: "These exclusions no longer allow a valid draw." }, 422);
      }
      if (!verifyAssignments(result.assignments, exclusions)) {
        return json({ error: "The redraw failed verification and was not saved." }, 500);
      }

      await replaceAssignments(db, event.id, result.assignments);
      return json({ ok: true }, 200);
    }

    case "email-participants": {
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
