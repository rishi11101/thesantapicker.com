import type { APIRoute } from "astro";
import { getDatabase } from "virtual:santa-db";
import { looksLikeToken } from "../../lib/tokens.ts";
import { getReveal, markRevealed, saveWishlist } from "../../lib/queries.ts";

export const prerender = false;

/** Long enough for a real list, short enough that nobody pastes a novel. */
const WISHLIST_LIMIT = 600;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

export const POST: APIRoute = async ({ request }) => {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "Could not read that request." }, 400);
  }

  const token = body.token;
  if (!looksLikeToken(token)) {
    return json({ error: "Not a valid link." }, 400);
  }

  const db = getDatabase();

  switch (body.action) {
    case "reveal": {
      const row = await getReveal(db, token);
      if (!row) return json({ error: "This link no longer works." }, 404);

      // The countdown is enforced here, not just hidden in the UI. Before the
      // reveal time the match is never sent to the browser at all.
      if (row.reveal_at && row.reveal_at > Math.floor(Date.now() / 1000)) {
        return json({ error: "Matches aren't revealed yet.", revealAt: row.reveal_at }, 403);
      }

      await markRevealed(db, token);
      return json(
        {
          receiverName: row.receiver_name,
          receiverWishlist: row.receiver_wishlist,
        },
        200,
      );
    }

    case "wishlist": {
      const wishlist =
        typeof body.wishlist === "string" ? body.wishlist.trim().slice(0, WISHLIST_LIMIT) : "";
      const saved = await saveWishlist(db, token, wishlist);
      if (!saved) return json({ error: "This link no longer works." }, 404);
      return json({ ok: true }, 200);
    }

    default:
      return json({ error: "Unknown action." }, 400);
  }
};
