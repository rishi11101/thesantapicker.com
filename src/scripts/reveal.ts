/**
 * Reveal-page behaviour.
 *
 * The match is not in the page source — it is fetched on demand, so the reveal
 * is a real request and the countdown is a real gate rather than a CSS trick.
 */
const root = document.querySelector<HTMLElement>("[data-reveal]");
if (root) setup(root);

function setup(root: HTMLElement) {
  const token = root.dataset.token ?? "";
  const revealAt = Number(root.dataset.revealAt) || 0;

  const lockedCard = root.querySelector<HTMLElement>("[data-locked]");
  const giftCard = root.querySelector<HTMLButtonElement>("[data-open]");
  const resultCard = root.querySelector<HTMLElement>("[data-result]");
  const matchName = root.querySelector<HTMLElement>("[data-match]");
  const hints = root.querySelector<HTMLElement>("[data-hints]");
  const hintText = root.querySelector<HTMLElement>("[data-hint-text]");
  const countdown = root.querySelector<HTMLElement>("[data-countdown]");
  const errorBox = root.querySelector<HTMLElement>("[data-reveal-error]");
  const hideButton = root.querySelector<HTMLButtonElement>("[data-hide]");

  // ------------------------------------------------------------- countdown
  if (revealAt && countdown && lockedCard && !lockedCard.hidden) {
    const tick = () => {
      const remaining = revealAt - Math.floor(Date.now() / 1000);
      if (remaining <= 0) {
        window.clearInterval(timer);
        // Unlocking mid-visit is rare but it should just work, not require a
        // refresh the person won't know to do.
        lockedCard.hidden = true;
        if (giftCard) giftCard.hidden = false;
        return;
      }
      countdown.textContent = formatRemaining(remaining);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
  }

  // ---------------------------------------------------------------- reveal
  giftCard?.addEventListener("click", async () => {
    giftCard.disabled = true;
    hide(errorBox);

    try {
      const response = await fetch("/api/participant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "reveal", token }),
      });
      const body = (await response.json()) as {
        receiverName?: string;
        receiverWishlist?: string | null;
        error?: string;
      };

      if (!response.ok || !body.receiverName) {
        show(errorBox, body.error ?? "Couldn't load your match. Try again in a moment.");
        giftCard.disabled = false;
        return;
      }

      if (matchName) matchName.textContent = body.receiverName;
      if (body.receiverWishlist && hints && hintText) {
        hintText.textContent = body.receiverWishlist;
        hints.hidden = false;
      }

      giftCard.hidden = true;
      if (resultCard) resultCard.hidden = false;
      sparkle(resultCard);
    } catch {
      show(errorBox, "Couldn't reach the server. Check your connection and try again.");
      giftCard.disabled = false;
    }
  });

  // The page always loads hidden, even on a return visit — someone may be
  // looking over your shoulder the second time too.
  hideButton?.addEventListener("click", () => {
    if (resultCard) resultCard.hidden = true;
    if (giftCard) {
      giftCard.hidden = false;
      giftCard.disabled = false;
    }
  });

  // -------------------------------------------------------------- wishlist
  const wishInput = root.querySelector<HTMLTextAreaElement>("[data-wishlist]");
  const saveButton = root.querySelector<HTMLButtonElement>("[data-save-wishlist]");
  const savedFlag = root.querySelector<HTMLElement>("[data-wishlist-saved]");

  saveButton?.addEventListener("click", async () => {
    if (!wishInput) return;
    saveButton.disabled = true;
    try {
      const response = await fetch("/api/participant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "wishlist", token, wishlist: wishInput.value }),
      });
      if (response.ok && savedFlag) {
        savedFlag.hidden = false;
        setTimeout(() => (savedFlag.hidden = true), 1800);
      } else if (!response.ok) {
        show(errorBox, "Couldn't save your wishlist. Try again in a moment.");
      }
    } catch {
      show(errorBox, "Couldn't reach the server. Check your connection and try again.");
    }
    saveButton.disabled = false;
  });
}

function formatRemaining(seconds: number): string {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  const secs = seconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return days > 0
    ? `${days}d ${pad(hours)}:${pad(minutes)}:${pad(secs)}`
    : `${pad(hours)}:${pad(minutes)}:${pad(secs)}`;
}

/**
 * Six dots flying outward — the entire celebration. No full-screen confetti;
 * it would fight the page and cost far more than it adds.
 */
function sparkle(anchor: HTMLElement | null) {
  if (!anchor) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const colors = ["var(--gold-500)", "var(--red-600)", "var(--green-700)"];
  for (let i = 0; i < 6; i++) {
    const dot = document.createElement("span");
    const angle = (i / 6) * Math.PI * 2;
    dot.className = "ss-sparkle";
    dot.style.background = colors[i % colors.length];
    dot.style.setProperty("--dx", `${Math.cos(angle) * 70}px`);
    dot.style.setProperty("--dy", `${Math.sin(angle) * 70}px`);
    anchor.append(dot);
    setTimeout(() => dot.remove(), 900);
  }
}

function show(element: HTMLElement | null, message: string) {
  if (!element) return;
  element.textContent = message;
  element.hidden = false;
}

function hide(element: HTMLElement | null) {
  if (element) element.hidden = true;
}

// Loaded as an ES module; this keeps it out of the global script scope so its
// top-level names do not collide with the other page scripts.
export {};
