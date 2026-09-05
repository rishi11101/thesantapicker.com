/**
 * Email delivery.
 *
 * Deliberately a thin seam over one provider. Email is the *optional* path in
 * this product — links are the hero — so everything here degrades quietly:
 * if no API key is configured, sends become no-ops and the caller carries on.
 * A draw must never fail because a mail provider did.
 *
 * Swapping Resend for SES or ZeptoMail means editing `deliver()` and nothing
 * else. That matters: Resend's free tier is 100 emails/day, which a single
 * December evening can exhaust.
 */
import { getSecret } from "astro:env/server";

export interface EmailMessage {
  to: string;
  subject: string;
  /** Plain text only. No tracking pixels, no HTML templates, nothing to strip. */
  text: string;
}

export type SendResult =
  | { ok: true }
  | { ok: false; reason: "not-configured" | "rejected" | "network" };

const RESEND_ENDPOINT = "https://api.resend.com/emails";

function config() {
  return {
    apiKey: getSecret("RESEND_API_KEY"),
    from: getSecret("EMAIL_FROM") ?? "The Santa Picker <santa@thesantapicker.com>",
  };
}

export function emailConfigured(): boolean {
  return Boolean(getSecret("RESEND_API_KEY"));
}

async function deliver(message: EmailMessage): Promise<SendResult> {
  const { apiKey, from } = config();
  if (!apiKey) {
    // Logged, not silent. This branch degrades the product without failing any
    // request, which is exactly why it can go unnoticed — it once cost a whole
    // debugging session that assumed a delivery problem rather than a missing key.
    console.warn("email skipped: RESEND_API_KEY is not configured");
    return { ok: false, reason: "not-configured" };
  }

  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
      }),
    });

    if (!response.ok) {
      // Quota exhaustion and unverified domains both land here. Log enough to
      // diagnose, but never surface a provider error to the organizer.
      console.error("email rejected", response.status, await response.text());
      return { ok: false, reason: "rejected" };
    }
    return { ok: true };
  } catch (error) {
    console.error("email network failure", error);
    return { ok: false, reason: "network" };
  }
}

/**
 * Send several messages without letting one failure sink the rest, and without
 * holding the request open longer than necessary.
 */
export async function sendAll(messages: EmailMessage[]): Promise<number> {
  const results = await Promise.all(messages.map(deliver));
  return results.filter((result) => result.ok).length;
}

export interface EventSummary {
  groupName: string | null;
  budget: string | null;
  currency: string;
  exchangeDate: string | null;
}

function detailLines(event: EventSummary): string {
  const lines: string[] = [];
  if (event.budget) lines.push(`Budget: ${event.budget} ${event.currency}`);
  if (event.exchangeDate) lines.push(`Exchange date: ${event.exchangeDate}`);
  return lines.length > 0 ? `\n${lines.join("\n")}\n` : "";
}

/**
 * The single highest-value email in the product: it makes a closed tab
 * recoverable, which is the flaw that makes competing tools frustrating.
 */
export function organizerLinkMessage(
  to: string,
  manageUrl: string,
  event: EventSummary,
): EmailMessage {
  const name = event.groupName ?? "your Secret Santa";
  return {
    to,
    subject: `Your organizer link — ${name}`,
    text: [
      `You've set up ${name}.`,
      ``,
      `Manage it here — this is the only way back to it:`,
      manageUrl,
      detailLines(event),
      `From this page you can send everyone their private link, see who has opened theirs, change the budget or date, or redraw.`,
      ``,
      `It does not show you anyone's match, including your own giftee. That stays secret.`,
      ``,
      `This exchange deletes itself 90 days after it was created.`,
    ].join("\n"),
  };
}

/**
 * Contains a link, never the match itself. Lock-screen previews, shared
 * inboxes and forwarded mail would all leak a name in plain text.
 */
export function participantLinkMessage(
  to: string,
  name: string,
  revealUrl: string,
  event: EventSummary,
): EmailMessage {
  const group = event.groupName ? ` for ${event.groupName}` : "";
  return {
    to,
    subject: `Your Secret Santa link${group}`,
    text: [
      `Hi ${name},`,
      ``,
      `You're in a Secret Santa${group}. Open your private page to see who you're gifting:`,
      revealUrl,
      detailLines(event),
      `Only you can open that link, and nobody else can see your match — not even the organizer.`,
      ``,
      `You can add your own wishlist on the same page.`,
    ].join("\n"),
  };
}
