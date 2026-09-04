/**
 * Unguessable identifiers.
 *
 * These tokens *are* the auth system — a reveal link is the only thing standing
 * between a participant and someone else's match, and the organizer token is
 * the only credential for managing an event. So: CSPRNG only, never a counter,
 * never a timestamp, never Math.random.
 */

/** Crockford-style base32 without I, L, O, U — no ambiguity when read aloud. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** 22 chars of this alphabet is ~110 bits. Unguessable at any plausible scale. */
const TOKEN_LENGTH = 22;
/** Event ids are shorter: they appear in URLs but are not secret on their own. */
const EVENT_ID_LENGTH = 12;

function randomString(length: number): string {
  // Rejection-sample to keep the distribution uniform. 256 % 32 === 0, so every
  // byte maps cleanly onto the alphabet and no rejection is actually needed —
  // the mask is here so the code stays correct if the alphabet ever changes.
  const mask = ALPHABET.length - 1;
  const bytes = new Uint8Array(length * 2);
  let out = "";
  while (out.length < length) {
    crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      const index = byte & mask;
      if (index >= ALPHABET.length) continue;
      out += ALPHABET[index];
      if (out.length === length) break;
    }
  }
  return out;
}

/** Secret token for a reveal link or an organizer link. */
export function createToken(): string {
  return randomString(TOKEN_LENGTH);
}

/** Public-ish identifier for an event row. */
export function createEventId(): string {
  return randomString(EVENT_ID_LENGTH);
}

/**
 * Cheap shape check before hitting the database, so obviously malformed URLs
 * never become a query.
 */
export function looksLikeToken(value: unknown): value is string {
  return typeof value === "string" && value.length === TOKEN_LENGTH && isBase32(value);
}

export function looksLikeEventId(value: unknown): value is string {
  return typeof value === "string" && value.length === EVENT_ID_LENGTH && isBase32(value);
}

function isBase32(value: string): boolean {
  for (const char of value) {
    if (!ALPHABET.includes(char)) return false;
  }
  return true;
}
