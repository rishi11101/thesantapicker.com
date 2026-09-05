/**
 * Create-flow behaviour.
 *
 * The only JavaScript on the landing page. Plain DOM, no framework: the markup
 * is already server-rendered, so this attaches behaviour rather than building a
 * UI, which keeps the bundle small and the page's LCP untouched.
 */
import { MAX_PARTICIPANTS, MIN_PARTICIPANTS, checkFeasible } from "../lib/draw.ts";
import { fromLocalInputValue, localNowInputValue } from "../lib/localtime.ts";

interface Person {
  name: string;
  email: string;
}

interface Draft {
  step: 1 | 2 | 3;
  people: Person[];
  groupName: string;
  organizerEmail: string;
  budget: string;
  currency: string;
  date: string;
  /** `datetime-local` value, i.e. the organizer's own wall clock, no timezone. */
  revealAt: string;
  /** Index pairs into `people`, always stored with a < b. */
  exclusions: Array<[number, number]>;
}

const STORAGE_KEY = "santapicker:draft";

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  INR: "₹",
  EUR: "€",
  GBP: "£",
  CAD: "$",
  AUD: "$",
};

const root = document.querySelector<HTMLElement>("[data-tool]");
if (root) setup(root);

function setup(root: HTMLElement) {
  const state: Draft = loadDraft();

  // ------------------------------------------------------------- elements
  const $ = <T extends HTMLElement>(selector: string) =>
    root.querySelector<T>(selector) as T;
  const all = <T extends HTMLElement>(selector: string) =>
    Array.from(root.querySelectorAll<T>(selector));

  const addForm = $<HTMLFormElement>("[data-add-form]");
  const nameInput = $<HTMLInputElement>("[data-name-input]");
  const emailInput = $<HTMLInputElement>("[data-email-input]");
  const addError = $<HTMLElement>("[data-add-error]");
  const peopleList = $<HTMLUListElement>("[data-people]");
  const emptyState = $<HTMLElement>("[data-empty]");
  const countLabel = $<HTMLElement>("[data-count]");

  const groupNameInput = $<HTMLInputElement>("[data-group-name]");
  const organizerEmailInput = $<HTMLInputElement>("[data-organizer-email]");
  const budgetChips = all<HTMLButtonElement>("[data-budget], [data-budget-other]");
  const budgetDisplay = $<HTMLElement>("[data-budget-display]");
  const budgetOtherRow = $<HTMLElement>("[data-budget-other-row]");
  const budgetInput = $<HTMLInputElement>("[data-budget-input]");
  const currencySelect = $<HTMLSelectElement>("[data-currency]");
  const dateInput = $<HTMLInputElement>("[data-date]");
  const dateDisplay = $<HTMLElement>("[data-date-display]");
  const revealInput = $<HTMLInputElement>("[data-reveal-at]");

  const exclusionList = $<HTMLUListElement>("[data-exclusions]");
  const pairPicker = $<HTMLElement>("[data-pair-picker]");
  const pairA = $<HTMLSelectElement>("[data-pair-a]");
  const pairB = $<HTMLSelectElement>("[data-pair-b]");
  const pairOpen = $<HTMLButtonElement>("[data-pair-open]");
  const exclusionError = $<HTMLElement>("[data-exclusion-error]");

  const summary = $<HTMLElement>("[data-summary]");
  const drawButton = $<HTMLButtonElement>("[data-draw]");
  const drawLabel = $<HTMLElement>("[data-draw-label]");
  const drawError = $<HTMLElement>("[data-draw-error]");

  // ------------------------------------------------------------ rendering
  function renderPeople() {
    peopleList.replaceChildren(
      ...state.people.map((person, index) => {
        const row = document.createElement("li");
        row.className = "person";

        const avatar = document.createElement("span");
        // Three cycling tints keeps a long list readable without inventing colour.
        avatar.className = `avatar tint-${index % 3}`;
        avatar.textContent = initials(person.name);
        avatar.setAttribute("aria-hidden", "true");

        const text = document.createElement("span");
        text.className = "person-text";

        const name = document.createElement("span");
        name.className = "person-name";
        name.textContent = person.name;
        text.append(name);

        if (person.email) {
          const email = document.createElement("span");
          email.className = "person-email mono";
          email.textContent = person.email;
          text.append(email);
        }

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "person-remove";
        remove.innerHTML = "&times;";
        remove.setAttribute("aria-label", `Remove ${person.name}`);
        remove.addEventListener("click", () => removePerson(index));

        row.append(avatar, text, remove);
        return row;
      }),
    );

    const count = state.people.length;
    emptyState.hidden = count > 0;
    // Below the minimum, say how far off they are rather than just the count.
    countLabel.textContent =
      count < MIN_PARTICIPANTS
        ? `${count} of ${MIN_PARTICIPANTS} minimum`
        : `${count} people`;

    for (const button of all<HTMLButtonElement>('[data-next="2"]')) {
      button.disabled = count < MIN_PARTICIPANTS;
    }
  }

  function renderExclusions() {
    exclusionList.replaceChildren(
      ...state.exclusions.map(([a, b], index) => {
        const item = document.createElement("li");
        item.className = "exclusion";

        const label = document.createElement("span");
        label.className = "exclusion-text";
        label.textContent = `${state.people[a]?.name ?? "?"} ≠ ${state.people[b]?.name ?? "?"}`;

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "exclusion-remove";
        remove.innerHTML = "&times;";
        remove.setAttribute("aria-label", `Remove rule ${label.textContent}`);
        remove.addEventListener("click", () => {
          state.exclusions.splice(index, 1);
          save();
          renderExclusions();
          validateFeasibility();
        });

        item.append(label, remove);
        return item;
      }),
    );
  }

  function renderPairOptions() {
    for (const select of [pairA, pairB]) {
      select.replaceChildren(
        ...state.people.map((person, index) => {
          const option = document.createElement("option");
          option.value = String(index);
          option.textContent = person.name;
          return option;
        }),
      );
    }
    if (state.people.length > 1) pairB.selectedIndex = 1;
  }

  function renderRules() {
    groupNameInput.value = state.groupName;
    organizerEmailInput.value = state.organizerEmail;
    dateInput.value = state.date;
    revealInput.value = state.revealAt;
    // Stops the picker offering a moment that has already passed, which the
    // server would quietly discard as "no countdown".
    revealInput.min = localNowInputValue();
    dateDisplay.textContent = state.date ? formatDate(state.date) : "Not set";
    currencySelect.value = state.currency;

    const preset = ["10", "25", "50"].includes(state.budget);
    for (const chip of budgetChips) {
      const value = chip.dataset.budget;
      const isOther = chip.hasAttribute("data-budget-other");
      const pressed = isOther ? Boolean(state.budget) && !preset : value === state.budget;
      chip.setAttribute("aria-pressed", String(pressed));
    }
    budgetOtherRow.hidden = !(state.budget && !preset);
    if (!budgetOtherRow.hidden) budgetInput.value = state.budget;

    budgetDisplay.textContent = state.budget
      ? `${CURRENCY_SYMBOLS[state.currency] ?? ""}${state.budget}`
      : "None";
  }

  function renderSummary() {
    const symbol = CURRENCY_SYMBOLS[state.currency] ?? "";
    const rows: Array<[string, string]> = [
      ["People", String(state.people.length)],
      ["Budget", state.budget ? `${symbol}${state.budget}` : "None"],
      ["Exchange", state.date ? formatDate(state.date) : "Not set"],
      ["Reveal", revealLabel(state.revealAt)],
      ["Rules", pluralise(state.exclusions.length, "pair") ?? "None"],
    ];

    summary.replaceChildren(
      ...rows.flatMap(([label, value]) => {
        const tile = document.createElement("div");
        tile.className = "tile";

        const term = document.createElement("dt");
        term.className = "mono";
        term.textContent = label;

        const detail = document.createElement("dd");
        detail.className = "tile-value";
        detail.textContent = value;

        tile.append(term, detail);
        return [tile];
      }),
    );
  }

  // --------------------------------------------------------------- actions
  function addPeople(raw: string, email: string) {
    // Pasting a list is the fastest way in for an organizer who already has one.
    const names = raw
      .split(/[\n,]/)
      .map((value) => value.trim())
      .filter(Boolean);

    if (names.length === 0) {
      showError(addError, "Type a name first.");
      return;
    }

    const existing = new Set(state.people.map((person) => person.name.toLowerCase()));
    const added: string[] = [];
    const duplicates: string[] = [];

    for (const name of names) {
      if (state.people.length >= MAX_PARTICIPANTS) {
        showError(addError, `That's the ${MAX_PARTICIPANTS}-person limit.`);
        break;
      }
      if (existing.has(name.toLowerCase())) {
        duplicates.push(name);
        continue;
      }
      existing.add(name.toLowerCase());
      // An email only makes sense when a single name was entered.
      state.people.push({ name: name.slice(0, 60), email: names.length === 1 ? email : "" });
      added.push(name);
    }

    if (duplicates.length > 0) {
      showError(
        addError,
        duplicates.length === 1
          ? `${duplicates[0]} is already on the list.`
          : `${duplicates.length} names were already on the list.`,
      );
    } else {
      hideError(addError);
    }

    if (added.length > 0) {
      save();
      renderPeople();
      validateFeasibility();
    }
  }

  function removePerson(index: number) {
    state.people.splice(index, 1);
    // Exclusions point at indices, so they have to shift with the list — and any
    // rule involving the removed person no longer means anything.
    state.exclusions = state.exclusions
      .filter(([a, b]) => a !== index && b !== index)
      .map(
        ([a, b]) => [a > index ? a - 1 : a, b > index ? b - 1 : b] as [number, number],
      );
    save();
    renderPeople();
    renderExclusions();
    validateFeasibility();
  }

  /**
   * Keeps the draw button honest: if these exclusions admit no valid draw, say
   * so now and name the people involved, rather than failing after the click.
   */
  function validateFeasibility(): boolean {
    if (state.people.length < MIN_PARTICIPANTS) {
      hideError(exclusionError);
      drawButton.disabled = true;
      return false;
    }

    const failure = checkFeasible({
      count: state.people.length,
      exclusions: state.exclusions.map(([a, b]) => ({ a, b })),
    });

    if (failure?.kind === "impossible") {
      const names = failure.blocked
        .map((index) => state.people[index]?.name)
        .filter(Boolean)
        .join(", ");
      const message = `These rules leave no one for ${names} to gift. Remove a pair to continue.`;
      showError(exclusionError, message);
      // Shown on step 3 too, so a disabled Draw button always has a reason next
      // to it rather than only back on the rules step.
      showError(drawError, message);
      drawButton.disabled = true;
      return false;
    }

    hideError(exclusionError);
    hideError(drawError);
    drawButton.disabled = false;
    return true;
  }

  function goTo(step: 1 | 2 | 3) {
    if (step > 1 && state.people.length < MIN_PARTICIPANTS) return;
    state.step = step;
    save();

    for (const panel of all<HTMLElement>("[data-panel]")) {
      panel.hidden = Number(panel.dataset.panel) !== step;
    }
    for (const item of all<HTMLElement>("[data-step-item]")) {
      const index = Number(item.dataset.stepItem);
      item.classList.toggle("is-active", index === step);
      item.classList.toggle("is-done", index < step);
    }

    if (step === 2) {
      renderPairOptions();
      renderExclusions();
      renderRules();
    }
    if (step === 3) {
      renderSummary();
      validateFeasibility();
    }
  }

  async function submitDraw() {
    if (!validateFeasibility()) {
      goTo(2);
      return;
    }

    drawButton.disabled = true;
    drawLabel.textContent = "Drawing…";
    hideError(drawError);

    try {
      const response = await fetch("/api/draw", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          groupName: state.groupName || null,
          budget: state.budget || null,
          currency: state.currency,
          exchangeDate: state.date || null,
          revealAt: revealEpoch(state.revealAt),
          organizerEmail: state.organizerEmail || null,
          participants: state.people.map((person) => ({
            name: person.name,
            email: person.email || null,
          })),
          exclusions: state.exclusions.map(([a, b]) => ({ a, b })),
        }),
      });

      const payload = (await response.json()) as { manageUrl?: string; error?: string };

      if (!response.ok || !payload.manageUrl) {
        showError(drawError, payload.error ?? "Something went wrong. Please try again.");
        drawButton.disabled = false;
        drawLabel.textContent = "Draw names";
        return;
      }

      // The draft has served its purpose; the event now lives server-side.
      clearDraft();
      window.location.href = payload.manageUrl;
    } catch {
      showError(drawError, "Couldn't reach the server. Check your connection and try again.");
      drawButton.disabled = false;
      drawLabel.textContent = "Draw names";
    }
  }

  // ---------------------------------------------------------------- wiring
  addForm.addEventListener("submit", (event) => {
    event.preventDefault();
    addPeople(nameInput.value, emailInput.value.trim());
    nameInput.value = "";
    emailInput.value = "";
    nameInput.focus(); // keep focus so a whole group can be typed in one run
  });

  groupNameInput.addEventListener("input", () => {
    state.groupName = groupNameInput.value;
    save();
  });

  organizerEmailInput.addEventListener("input", () => {
    state.organizerEmail = organizerEmailInput.value.trim();
    save();
  });

  for (const chip of budgetChips) {
    chip.addEventListener("click", () => {
      if (chip.hasAttribute("data-budget-other")) {
        state.budget = budgetInput.value.trim() || "";
        budgetOtherRow.hidden = false;
        renderRules();
        budgetOtherRow.hidden = false;
        budgetInput.focus();
        return;
      }
      const value = chip.dataset.budget ?? "";
      state.budget = state.budget === value ? "" : value;
      save();
      renderRules();
    });
  }

  budgetInput.addEventListener("input", () => {
    state.budget = budgetInput.value.trim();
    save();
    budgetDisplay.textContent = state.budget
      ? `${CURRENCY_SYMBOLS[state.currency] ?? ""}${state.budget}`
      : "None";
  });

  currencySelect.addEventListener("change", () => {
    state.currency = currencySelect.value;
    save();
    renderRules();
  });

  dateInput.addEventListener("change", () => {
    state.date = dateInput.value;
    save();
    dateDisplay.textContent = state.date ? formatDate(state.date) : "Not set";
  });

  revealInput.addEventListener("change", () => {
    state.revealAt = revealInput.value;
    save();
  });

  pairOpen.addEventListener("click", () => {
    if (state.people.length < 2) return;
    renderPairOptions();
    pairPicker.hidden = false;
    pairOpen.hidden = true;
    pairA.focus();
  });

  $<HTMLButtonElement>("[data-pair-cancel]").addEventListener("click", closePairPicker);

  $<HTMLButtonElement>("[data-pair-add]").addEventListener("click", () => {
    const a = Number(pairA.value);
    const b = Number(pairB.value);
    if (a === b) {
      showError(exclusionError, "Pick two different people.");
      return;
    }
    const [low, high] = a < b ? [a, b] : [b, a];
    const exists = state.exclusions.some(([x, y]) => x === low && y === high);
    if (!exists) state.exclusions.push([low, high]);

    save();
    renderExclusions();
    closePairPicker();
    validateFeasibility();
  });

  function closePairPicker() {
    pairPicker.hidden = true;
    pairOpen.hidden = false;
  }

  for (const button of all<HTMLButtonElement>("[data-next]")) {
    button.addEventListener("click", () => goTo(Number(button.dataset.next) as 1 | 2 | 3));
  }
  for (const button of all<HTMLButtonElement>("[data-back]")) {
    button.addEventListener("click", () => goTo(Number(button.dataset.back) as 1 | 2 | 3));
  }
  for (const button of all<HTMLButtonElement>("[data-goto]")) {
    button.addEventListener("click", () => goTo(Number(button.dataset.goto) as 1 | 2 | 3));
  }

  drawButton.addEventListener("click", submitDraw);

  // ------------------------------------------------------------------ boot
  renderPeople();
  renderRules();
  goTo(state.people.length >= MIN_PARTICIPANTS ? state.step : 1);

  // --------------------------------------------------------------- helpers
  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Private browsing or blocked storage: the draft just won't survive a
      // refresh. Not worth interrupting the organizer over.
    }
  }
}

function loadDraft(): Draft {
  const blank: Draft = {
    step: 1,
    people: [],
    groupName: "",
    organizerEmail: "",
    budget: "",
    currency: "USD",
    date: "",
    revealAt: "",
    exclusions: [],
  };

  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return blank;
    const parsed = JSON.parse(stored) as Partial<Draft>;
    return {
      ...blank,
      ...parsed,
      people: Array.isArray(parsed.people) ? parsed.people.slice(0, MAX_PARTICIPANTS) : [],
      exclusions: Array.isArray(parsed.exclusions) ? parsed.exclusions : [],
    };
  } catch {
    return blank;
  }
}

function clearDraft() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* nothing to clean up */
  }
}

/** Returns null for zero so callers can pick their own empty wording. */
function pluralise(count: number, noun: string): string | null {
  if (count === 0) return null;
  return count === 1 ? `1 ${noun}` : `${count} ${noun}s`;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = parts[0]?.[0] ?? "?";
  const second = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + second).toUpperCase();
}

/**
 * Epoch seconds for the draw request, or null when there is no countdown.
 *
 * A time already in the past is sent as null rather than as itself: the server
 * discards past values anyway, so passing one through would leave the summary
 * promising a countdown that never appears.
 */
function revealEpoch(local: string): number | null {
  const at = fromLocalInputValue(local);
  if (at === null || at * 1000 <= Date.now()) return null;
  return at;
}

/** Reads the same way the reveal page will behave, so the summary cannot lie. */
function revealLabel(local: string): string {
  if (revealEpoch(local) === null) return "Straight away";
  return new Date(local).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatDate(iso: string): string {
  const date = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "Not set";
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function showError(element: HTMLElement, message: string) {
  element.textContent = message;
  element.hidden = false;
}

function hideError(element: HTMLElement) {
  element.textContent = "";
  element.hidden = true;
}
