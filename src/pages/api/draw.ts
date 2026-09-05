import type { APIRoute } from "astro";
import { getDatabase } from "virtual:santa-db";
import { rateLimited } from "../../lib/rate/guard.ts";
import { emailConfigured, organizerLinkMessage, sendAll } from "../../lib/email.ts";
import { createEvent, DrawImpossibleError } from "../../lib/events.ts";
import { markOrganizerEmailed } from "../../lib/queries.ts";
import { validateDrawRequest } from "../../lib/validate.ts";

export const prerender = false;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      // A draw result is unique and secret; nothing about it should be cached.
      "cache-control": "no-store",
    },
  });
}

export const POST: APIRoute = async ({ request, url }) => {
  // Checked before parsing: each event costs ~12 D1 writes out of 100k/day.
  const limited = await rateLimited(request, "draw");
  if (limited) return limited;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Could not read that request." }, 400);
  }

  const validated = validateDrawRequest(body);
  if (!validated.ok) {
    return json({ error: validated.error }, 400);
  }

  const db = getDatabase();

  try {
    const created = await createEvent(db, {
      groupName: validated.value.groupName,
      budget: validated.value.budget,
      currency: validated.value.currency,
      exchangeDate: validated.value.exchangeDate,
      revealAt: validated.value.revealAt,
      organizerEmail: validated.value.organizerEmail,
      participants: validated.value.participants,
      exclusions: validated.value.exclusions,
    });

    const manageUrl = `${url.origin}/e/${created.organizerToken}`;

    /*
     * Awaited, not deferred.
     *
     * This endpoint sends exactly one email — the roster is mailed separately
     * from /api/event — so there is no queue of ten to keep off the redirect.
     * And the client redirects to the manage page the instant this responds, so
     * anything recorded after the response would arrive too late for that page
     * to render honestly: it would have to guess, and it used to guess wrong.
     *
     * Failure is still swallowed. A mail provider having a bad day must never
     * turn a successful draw into an error; it just means no claim gets made.
     */
    if (validated.value.organizerEmail && !emailConfigured()) {
      // The only path that drops an email without telling anyone: /recover and
      // the roster send both answer with a visible 503. Here the draw succeeds
      // either way, so without this line a missing key leaves no trace at all.
      console.warn("draw: organizer email requested but RESEND_API_KEY is not configured");
    }

    if (validated.value.organizerEmail && emailConfigured()) {
      const sent = await sendAll([
        organizerLinkMessage(validated.value.organizerEmail, manageUrl, {
          groupName: validated.value.groupName,
          budget: validated.value.budget,
          currency: validated.value.currency,
          exchangeDate: validated.value.exchangeDate,
        }),
      ]);
      if (sent > 0) await markOrganizerEmailed(db, created.eventId);
    }

    return json({ manageUrl: `/e/${created.organizerToken}` }, 201);
  } catch (error) {
    if (error instanceof DrawImpossibleError) {
      // The client checks feasibility before enabling the button, so reaching
      // here means a hand-crafted request or a bug — either way, say what is
      // wrong rather than failing opaquely.
      const names = error.blocked
        .map((index) => validated.value.participants[index]?.name)
        .filter(Boolean);
      return json(
        {
          error:
            names.length > 0
              ? `Those exclusions leave no one for ${names.join(", ")} to gift. Remove a rule and try again.`
              : "Those exclusion rules make a draw impossible.",
          blocked: error.blocked,
        },
        422,
      );
    }

    console.error("draw failed", error);
    return json({ error: "Something went wrong saving the draw. Please try again." }, 500);
  }
};
