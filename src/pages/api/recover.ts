import type { APIRoute } from "astro";
import { getDatabase } from "virtual:santa-db";
import { runAfterResponse } from "../../lib/defer.ts";
import { emailConfigured, organizerLinkMessage, sendAll } from "../../lib/email.ts";
import { rateLimited } from "../../lib/rate/guard.ts";

export const prerender = false;

/**
 * Lost-link recovery: emails the organizer their manage links.
 *
 * Only works if they gave an email when creating the exchange — there is no
 * other way to prove ownership, because there are no accounts.
 *
 * Always answers the same regardless of whether the address matched anything.
 * Otherwise this endpoint becomes a way to test whether a given email has
 * organised an exchange here, which is not something a stranger should learn.
 */
export const POST: APIRoute = async ({ request, locals, url }) => {
  // Unauthenticated and it sends mail, so this is the easiest endpoint to abuse.
  const limited = await rateLimited(request, "email");
  if (limited) return limited;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "Could not read that request." }, 400);
  }

  const email =
    typeof body.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim())
      ? body.email.trim().slice(0, 254)
      : null;

  if (!email) return json({ error: "That doesn't look like an email address." }, 400);
  if (!emailConfigured()) {
    return json({ error: "Email isn't set up on this site yet." }, 503);
  }

  const now = Math.floor(Date.now() / 1000);
  interface EventRow {
    organizer_token: string;
    group_name: string | null;
    budget: string | null;
    currency: string;
    exchange_date: string | null;
  }

  const { results } = await getDatabase()
    .prepare(
      `SELECT organizer_token, group_name, budget, currency, exchange_date
         FROM events
        WHERE organizer_email = ? AND expires_at > ?
        ORDER BY created_at DESC
        LIMIT 20`,
    )
    .bind(email, now)
    .all<EventRow>();

  if (results.length > 0) {
    runAfterResponse(
      locals,
      sendAll(
        results.map((event: EventRow) =>
          organizerLinkMessage(email, `${url.origin}/e/${event.organizer_token}`, {
            groupName: event.group_name,
            budget: event.budget,
            currency: event.currency,
            exchangeDate: event.exchange_date,
          }),
        ),
      ),
    );
  }

  // Deliberately identical whether or not anything was found.
  return json(
    { ok: true, message: "If that address organised an exchange, its link is on the way." },
    200,
  );
};

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}
