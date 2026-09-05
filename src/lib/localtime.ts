/**
 * Conversions for `<input type="datetime-local">`.
 *
 * These inputs carry a bare wall-clock string with no timezone — "2026-12-25T18:00"
 * means six in the evening wherever the person reading it happens to be. We store
 * an absolute epoch instead, so something has to translate, and it has to be the
 * browser: the Worker renders in UTC and has no idea what clock the organizer is
 * looking at.
 *
 * Formatting one of these server-side is the bug this module exists to prevent.
 * `toISOString().slice(0, 16)` looks exactly right and is wrong everywhere except
 * UTC — it hands the input a UTC time that the browser then reads as local, so an
 * IST organizer saw their 8:29pm reveal as 2:59pm, and re-saving the form wrote
 * that back, walking the time 5½ hours earlier on every save.
 */

/** Epoch seconds -> the local wall clock, in the format the input expects. */
export function toLocalInputValue(epochSeconds: number): string {
  const at = new Date(epochSeconds * 1000);
  if (Number.isNaN(at.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}` +
    `T${pad(at.getHours())}:${pad(at.getMinutes())}`
  );
}

/** Local wall clock -> epoch seconds. Null when empty or unparseable. */
export function fromLocalInputValue(value: string): number | null {
  if (!value) return null;
  // `new Date("2026-12-25T18:00")` reads a bare datetime as local time, which is
  // precisely what the organizer meant when they typed it.
  const at = new Date(value).getTime();
  return Number.isFinite(at) ? Math.floor(at / 1000) : null;
}

/** Now, as an input value — used as `min` so past times can't be picked. */
export function localNowInputValue(): string {
  return toLocalInputValue(Date.now() / 1000);
}
