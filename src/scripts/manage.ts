/**
 * Manage-page behaviour: copying links, saving details, redraw and delete.
 *
 * Destructive actions use an inline confirm rather than `confirm()` — a browser
 * modal is easy to dismiss by reflex, and this keeps the warning specific about
 * what is about to happen.
 */
import {
  fromLocalInputValue,
  localNowInputValue,
  toLocalInputValue,
} from "../lib/localtime.ts";

interface RosterChange {
  sent: number;
  attempted: number;
  /** "everyone" when a splice was impossible and the group had to be redrawn. */
  changed?: string;
  /** Names whose giftee moved, when only a few people were affected. */
  changedNames?: string[];
}

/** Survives the reload that follows adding or removing someone. */
const NOTE_KEY = "santapicker:roster-note";

const root = document.querySelector<HTMLElement>("[data-manage]");
if (root) setup(root);

function setup(root: HTMLElement) {
  const token = root.dataset.token ?? "";
  const origin = root.dataset.origin ?? window.location.origin;

  // Filled in here rather than server-side, because only the browser knows which
  // clock the organizer is reading. Rendering it on the server showed the time
  // in UTC and then wrote that back on the next save.
  const revealField = root.querySelector<HTMLInputElement>("[data-reveal-at]");
  if (revealField) {
    const epoch = Number(root.dataset.revealAtEpoch);
    revealField.value = Number.isFinite(epoch) && epoch > 0 ? toLocalInputValue(epoch) : "";
    revealField.min = localNowInputValue();
  }

  // ------------------------------------------------------------ copy links
  for (const button of root.querySelectorAll<HTMLButtonElement>("[data-copy]")) {
    button.addEventListener("click", () => copyTo(button, button.dataset.copy ?? ""));
  }

  const copyAll = root.querySelector<HTMLButtonElement>("[data-copy-all]");
  copyAll?.addEventListener("click", () => {
    // One line per person, ready to paste into a message or a spreadsheet.
    const lines = Array.from(root.querySelectorAll<HTMLElement>(".person")).map((row) => {
      const name = row.querySelector<HTMLElement>(".person-name")?.textContent?.trim() ?? "";
      const link = row.querySelector<HTMLButtonElement>("[data-copy]")?.dataset.copy ?? "";
      return `${name}: ${link}`;
    });
    copyTo(copyAll, lines.join("\n"));
  });

  // ------------------------------------------------------- email everyone
  const emailAll = root.querySelector<HTMLButtonElement>("[data-email-all]");
  const emailNote = root.querySelector<HTMLElement>("[data-email-note]");
  emailAll?.addEventListener("click", async () => {
    const original = emailAll.textContent;
    emailAll.disabled = true;
    emailAll.textContent = "Sending…";

    const result = await sendJson({ action: "email-participants", token });
    emailAll.disabled = false;

    // Report the real count. "Sent" when only half went out would be a lie the
    // organizer only discovers when someone says they never got a link.
    emailAll.textContent = result
      ? `Sent ${result.sent} of ${result.attempted}`
      : original;

    // Aimed at the participants, not the organizer — they are the ones whose
    // inbox the mail lands in. Only shown once something actually sent.
    if (result && result.sent > 0 && emailNote) {
      emailNote.textContent =
        "Sent. Tell them to check their spam folder if it doesn't show up.";
      emailNote.hidden = false;
    }

    if (result) setTimeout(() => (emailAll.textContent = original), 4000);
  });

  // ------------------------------------------------ add / remove a person
  const rosterNote = root.querySelector<HTMLElement>("[data-roster-note]");

  function reportRosterChange(result: RosterChange, verb: string, who: string) {
    // Say exactly who has to look again. "Some matches changed" would leave the
    // organizer with no idea who to message.
    const detail =
      result.changed === "everyone"
        ? "That needed a full redraw, so everyone's match changed — ask them all to check again."
        : result.changedNames && result.changedNames.length > 0
          ? `${result.changedNames.join(", ")} now has a different person — ask them to check their link again.`
          : "Nobody else's match changed.";
    // Stashed rather than shown: both callers reload immediately afterwards, so
    // rendering it here would flash it away before it could be read.
    try {
      sessionStorage.setItem(NOTE_KEY, `${who} ${verb}. ${detail}`);
    } catch {
      /* private mode: the note is a nicety, not worth failing over */
    }
  }

  // Show and clear a note left by the previous page load.
  if (rosterNote) {
    try {
      const carried = sessionStorage.getItem(NOTE_KEY);
      if (carried) {
        rosterNote.textContent = carried;
        rosterNote.hidden = false;
        sessionStorage.removeItem(NOTE_KEY);
      }
    } catch {
      /* nothing to restore */
    }
  }

  const addForm = root.querySelector<HTMLFormElement>("[data-add-person]");
  addForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const nameInput = root.querySelector<HTMLInputElement>("[data-add-name]");
    const emailInput = root.querySelector<HTMLInputElement>("[data-add-email]");
    const name = nameInput?.value.trim();
    if (!name) return;

    const button = addForm.querySelector("button");
    if (button) button.disabled = true;

    const result = await sendJson({
      action: "add-participant",
      token,
      name,
      email: emailInput?.value.trim() || null,
    });
    if (button) button.disabled = false;

    if (result) {
      reportRosterChange(result, "added", name);
      // The roster is server-rendered, so re-read it rather than trying to
      // rebuild the row (and its share links) by hand.
      window.location.reload();
    }
  });

  for (const button of root.querySelectorAll<HTMLButtonElement>("[data-remove]")) {
    button.addEventListener("click", () => {
      const who = button.dataset.name ?? "That person";
      askRemoval(Number(button.dataset.remove), who);
    });
  }

  // --------------------------------------------------------- save details
  const saveButton = root.querySelector<HTMLButtonElement>("[data-save]");
  const savedFlag = root.querySelector<HTMLElement>("[data-saved]");
  const errorBox = root.querySelector<HTMLElement>("[data-manage-error]");

  saveButton?.addEventListener("click", async () => {
    const revealAt = fromLocalInputValue(value("[data-reveal-at]"));

    saveButton.disabled = true;
    const ok = await send({
      action: "update",
      token,
      groupName: value("[data-group-name]"),
      budget: value("[data-budget]"),
      currency: value("[data-currency]"),
      exchangeDate: value("[data-date]"),
      revealAt,
      note: value("[data-note]"),
    });
    saveButton.disabled = false;

    if (ok && savedFlag) {
      savedFlag.hidden = false;
      setTimeout(() => (savedFlag.hidden = true), 1800);
    }
  });

  // -------------------------------------------------- redraw / delete flow
  const confirmBox = root.querySelector<HTMLElement>("[data-confirm]");
  const confirmText = root.querySelector<HTMLElement>("[data-confirm-text]");
  const confirmYes = root.querySelector<HTMLButtonElement>("[data-confirm-yes]");
  const confirmNo = root.querySelector<HTMLButtonElement>("[data-confirm-no]");
  let pending: "redraw" | "delete" | "remove" | null = null;
  let pendingPosition: number | null = null;
  let removalName = "That person";

  function askRemoval(position: number, who: string) {
    pendingPosition = position;
    removalName = who;
    ask(
      "remove",
      `Remove ${who}? Their link stops working immediately, and whoever was gifting them gets a new person.`,
    );
  }

  function ask(action: "redraw" | "delete" | "remove", message: string) {
    pending = action;
    if (confirmText) confirmText.textContent = message;
    if (confirmBox) confirmBox.hidden = false;
    confirmYes?.focus();
  }

  root.querySelector<HTMLButtonElement>("[data-redraw]")?.addEventListener("click", () => {
    ask(
      "redraw",
      "Everyone gets a different person. Existing links keep working, but anyone who already looked will now have the wrong name.",
    );
  });

  root.querySelector<HTMLButtonElement>("[data-delete]")?.addEventListener("click", () => {
    ask(
      "delete",
      "This erases the exchange and every private link straight away. It cannot be undone.",
    );
  });

  confirmNo?.addEventListener("click", () => {
    pending = null;
    if (confirmBox) confirmBox.hidden = true;
  });

  confirmYes?.addEventListener("click", async () => {
    if (!pending) return;
    const action = pending;
    confirmYes.disabled = true;

    const removedName = removalName;
    const result =
      action === "remove"
        ? await sendJson({ action: "remove-participant", token, position: pendingPosition })
        : await sendJson({ action, token });
    confirmYes.disabled = false;

    if (!result) return;
    if (action === "remove") reportRosterChange(result, "removed", removedName);
    if (confirmBox) confirmBox.hidden = true;
    pending = null;
    pendingPosition = null;

    // Every outcome changes what the page should show, so re-read it from the
    // server rather than trying to patch the DOM into the new truth.
    window.location.href = action === "delete" ? "/" : `${origin}/e/${token}`;
  });

  // -------------------------------------------------------------- helpers
  function value(selector: string): string {
    const element = root.querySelector<HTMLInputElement | HTMLSelectElement>(selector);
    return element?.value.trim() ?? "";
  }

  async function send(payload: Record<string, unknown>): Promise<boolean> {
    return (await sendJson(payload)) !== null;
  }

  async function sendJson(payload: Record<string, unknown>): Promise<RosterChange | null> {
    hide(errorBox);
    try {
      const response = await fetch("/api/event", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await response.json()) as Partial<RosterChange> & { error?: string };
      if (response.ok) {
        return {
          sent: body.sent ?? 0,
          attempted: body.attempted ?? 0,
          changed: body.changed,
          changedNames: body.changedNames,
        };
      }
      show(errorBox, body.error ?? "That didn't work. Please try again.");
      return null;
    } catch {
      show(errorBox, "Couldn't reach the server. Check your connection and try again.");
      return null;
    }
  }
}

async function copyTo(button: HTMLElement, value: string) {
  const original = button.textContent;
  try {
    await navigator.clipboard.writeText(value);
    button.textContent = "Copied";
  } catch {
    // Clipboard access can be denied (insecure context, permissions). Say so
    // rather than pretending it worked.
    button.textContent = "Press Ctrl+C";
    selectText(value);
  }
  setTimeout(() => (button.textContent = original), 1600);
}

/** Fallback so the value is at least selected and copyable by hand. */
function selectText(value: string) {
  const holder = document.createElement("textarea");
  holder.value = value;
  holder.setAttribute("readonly", "");
  holder.style.position = "fixed";
  holder.style.opacity = "0";
  document.body.append(holder);
  holder.select();
  setTimeout(() => holder.remove(), 8000);
}

function show(element: HTMLElement | null, message: string) {
  if (!element) return;
  element.textContent = message;
  element.hidden = false;
}

function hide(element: HTMLElement | null) {
  if (!element) return;
  element.hidden = true;
}

// Loaded as an ES module; this keeps it out of the global script scope so its
// top-level names do not collide with the other page scripts.
export {};
