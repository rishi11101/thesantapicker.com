/**
 * Facts about the site that appear in more than one place.
 *
 * These live here rather than inline in the legal pages so that changing the
 * contact address or the governing jurisdiction is a one-line edit instead of a
 * search across four documents that must not disagree with each other.
 */

/**
 * Where people can actually reach a human.
 *
 * Must be a working inbox. The domain sends through Resend but does not receive,
 * so this needs a forwarding rule (Cloudflare Email Routing) pointed at a real
 * mailbox — otherwise the contact page quietly promises something it can't keep.
 */
export const CONTACT_EMAIL = "contact@thesantapicker.com";

/** The address exchange mail is sent from. Matches EMAIL_FROM in wrangler.jsonc. */
export const SENDER_EMAIL = "santa@thesantapicker.com";

/** Jurisdiction named in the terms. */
export const GOVERNING_LAW = "India";

/** How long an exchange lives. Mirrors EVENT_LIFETIME_DAYS in lib/events.ts. */
export const RETENTION_DAYS = 90;

/**
 * Shown as "Last updated" on the legal pages.
 *
 * Deliberately a hand-set date rather than a build timestamp: it should change
 * when the wording changes, not every time the site is deployed.
 */
export const LEGAL_UPDATED = "5 September 2026";
