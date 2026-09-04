import type { APIRoute } from "astro";
import { getDatabase } from "virtual:santa-db";
import { runAfterResponse } from "../../lib/defer.ts";
import { rateLimited } from "../../lib/rate/guard.ts";
import { organizerLinkMessage, sendAll } from "../../lib/email.ts";
import { createEvent, DrawImpossibleError } from "../../lib/events.ts";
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

export const POST: APIRoute = async ({ request, locals, url }) => {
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

  try {
    const created = await createEvent(getDatabase(), {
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

    // Fired after the response so ten emails never delay the redirect, and a
    // mail failure can never turn a successful draw into an error.
    if (validated.value.organizerEmail) {
      runAfterResponse(
        locals,
        sendAll([
          organizerLinkMessage(validated.value.organizerEmail, manageUrl, {
            groupName: validated.value.groupName,
            budget: validated.value.budget,
            currency: validated.value.currency,
            exchangeDate: validated.value.exchangeDate,
          }),
        ]),
      );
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
