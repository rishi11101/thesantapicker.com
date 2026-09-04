/**
 * Manage-page behaviour: copying links, saving details, redraw and delete.
 *
 * Destructive actions use an inline confirm rather than `confirm()` — a browser
 * modal is easy to dismiss by reflex, and this keeps the warning specific about
 * what is about to happen.
 */
const root = document.querySelector<HTMLElement>("[data-manage]");
if (root) setup(root);

function setup(root: HTMLElement) {
  const token = root.dataset.token ?? "";
  const origin = root.dataset.origin ?? window.location.origin;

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

  // --------------------------------------------------------- save details
  const saveButton = root.querySelector<HTMLButtonElement>("[data-save]");
  const savedFlag = root.querySelector<HTMLElement>("[data-saved]");
  const errorBox = root.querySelector<HTMLElement>("[data-manage-error]");

  saveButton?.addEventListener("click", async () => {
    const revealInput = value("[data-reveal-at]");
    // datetime-local has no timezone, so it is read in the organizer's local
    // time — which is what they meant when they typed it.
    const revealAt = revealInput ? Math.floor(new Date(revealInput).getTime() / 1000) : null;

    saveButton.disabled = true;
    const ok = await send({
      action: "update",
      token,
      groupName: value("[data-group-name]"),
      budget: value("[data-budget]"),
      currency: value("[data-currency]"),
      exchangeDate: value("[data-date]"),
      revealAt: Number.isFinite(revealAt) ? revealAt : null,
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
  let pending: "redraw" | "delete" | null = null;

  function ask(action: "redraw" | "delete", message: string) {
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

    const ok = await send({ action, token });
    confirmYes.disabled = false;

    if (!ok) return;
    if (confirmBox) confirmBox.hidden = true;
    pending = null;

    // Both outcomes change what the page should show, so re-read it from the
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

  async function sendJson(
    payload: Record<string, unknown>,
  ): Promise<{ sent: number; attempted: number } | null> {
    hide(errorBox);
    try {
      const response = await fetch("/api/event", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await response.json()) as {
        error?: string;
        sent?: number;
        attempted?: number;
      };
      if (response.ok) return { sent: body.sent ?? 0, attempted: body.attempted ?? 0 };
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
