# Secret Santa Generator — Design Spec

A **single-page micro tool website**, mobile-first and fully responsive (works from 320px up to wide desktop). Not an app: one URL, a sticky header, a hero, the tool itself as a 3-step card, then How-it-works, FAQ, footer. Individual participants open a second, minimal URL — the private reveal page.

Tone: warm winter, festive but restrained. No clipart, no snow, no neon red/green. Festivity = one gift mark built from rectangles/circles, a gold accent, one reveal animation.

Reference implementation: `Secret Santa Generator.dc.html` (resize the window to see the responsive behaviour).

---

## 1. Color tokens

OKLCH-authored so the palette stays perceptually even. Hex values are approximations.

### Surfaces

| Token | OKLCH | ~Hex | Use |
|---|---|---|---|
| `--bg-page` | `oklch(0.945 0.018 84)` | `#F2EADB` | Page background |
| `--bg-surface` | `oklch(0.985 0.008 84)` | `#FDFAF4` | Tool card, how-it-works cards |
| `--bg-raised` | `oklch(0.97 0.014 84)` | `#F8F1E4` | Inputs, inner cards, list rows |

### Ink

| Token | OKLCH | ~Hex | Use |
|---|---|---|---|
| `--ink` | `oklch(0.24 0.02 150)` | `#232B26` | Headings, body |
| `--ink-muted` | `oklch(0.52 0.015 150)` | `#767E78` | Secondary copy |
| `--ink-faint` | `oklch(0.58 0.015 150)` | `#888F89` | Meta, placeholders |
| `--ink-on-dark` | `oklch(0.97 0.014 84)` | `#FBF6EC` | Text on green |

### Brand

| Token | OKLCH | ~Hex | Use |
|---|---|---|---|
| `--green-900` | `oklch(0.32 0.07 155)` | `#1F3D2E` | Reveal panel bg, primary button, large numerals |
| `--green-700` | `oklch(0.42 0.09 155)` | `#2E5A43` | Links, Add button, selected chip, progress bar |
| `--green-600` | `oklch(0.36 0.075 155)` | `#26472F` | Gift card face inside the green panel |
| `--red-600` | `oklch(0.48 0.14 25)` | `#9E4033` | "Draw names" CTA, exclusions, step numerals, destructive text |
| `--gold-500` | `oklch(0.78 0.11 82)` | `#D9A657` | Ribbon, badge dot, sparkles — accent only, never a surface |

### Alpha derivations (don't invent new solids)

- Hairlines / card borders: `--green-900 / 0.08–0.11`
- Input borders: `--green-900 / 0.14`; focus → solid `--green-700`
- Neutral fills on cream: `--green-900 / 0.06` (hover `/0.14`)
- Exclusion chip: fill `--red-600 / 0.07`, border `--red-600 / 0.16`
- On green: fills `--ink-on-dark / 0.10–0.19`, borders `/0.14–0.20`

Max two background families per view (cream, plus green for the reveal panel). Red and gold never become surfaces.

---

## 2. Typography

- **UI + display:** `Geist` 400 / 500 / 600. Fallback `"Helvetica Neue", Helvetica, system-ui, sans-serif`.
- **Meta and numerals:** `Geist Mono` 400 / 500 — uppercase, `letter-spacing: 0.10em`. Step labels, section labels, budget/date values, URLs, privacy notes.
- No third face, no italics.

Fluid scale — `clamp(min, vw, max)` so mobile never overflows:

| Role | Size | Weight | Tracking |
|---|---|---|---|
| Hero `h1` | `clamp(34px, 7vw, 58px)` / 1.04 | 600 | `-0.03em` |
| Section `h2` | `clamp(22px, 3.4vw, 30px)` | 600 | `-0.02em` |
| Step `h2` (in card) | `clamp(22px, 3.4vw, 28px)` | 600 | `-0.02em` |
| Reveal name (hero) | `clamp(30px, 6vw, 40px)` / 1.05 | 600 | `-0.03em` |
| Hero lede | `clamp(16px, 2vw, 19px)` / 1.55 | 400 | 0 |
| Body | 15 / 1.5 | 400 | 0 |
| Row name / button | 15–16 | 500 | 0 |
| Meta / helper | 13 / 1.45 | 400 | 0 |
| Mono label | 11–12 (10 in stat tiles) | 400–500 | `0.10em` upper |

`text-wrap: balance` on the h1, `pretty` on paragraphs. Every mono label gets `white-space: nowrap` — Geist Mono is wide and these wrap badly at 360px.

---

## 3. Responsive layout

Mobile-first, **no media queries needed** — fluid padding, `clamp()` type, `auto-fit`/`auto-fill` grids and `flex-wrap` do the work.

- Page container: `max-width: 1080px`, `margin: 0 auto`, gutter `clamp(16px, 4vw, 32px)`.
- Tool card: `max-width: 720px`, centered, radius `clamp(20px, 3vw, 30px)`, padding `clamp(20px, 4vw, 32px) clamp(16px, 4vw, 28px)`.
- Participant list: `grid-template-columns: repeat(auto-fill, minmax(240px, 1fr))` → 1 column on phones, 2 in the card on desktop.
- Rules cards: `repeat(auto-fit, minmax(260px, 1fr))` → stacked on mobile, side-by-side ≥ ~600px.
- How it works / exclusions: `auto-fit, minmax(240px/220px, 1fr)`.
- Button rows: `flex-wrap: wrap`; primary uses `flex: 1 1 200px` so it goes full-width on phones and shares the row on desktop.
- Section rhythm: `clamp(40px, 8vw, 96px)` between page sections; 18–20px between blocks inside the card.
- Header is sticky with `backdrop-filter: blur(12px)` over `--bg-page / 0.88`.

4px spacing scale: **4 · 6 · 8 · 10 · 12 · 14 · 18 · 20 · 26 · 34**.

### Radii

| Token | Value | Use |
|---|---|---|
| `--r-chip` | 11–13px | Budget chips, exclusion chips, stat tiles |
| `--r-field` | 14–16px | Inputs, buttons, link row |
| `--r-card` | 18–22px | Inner cards, green panel, gift card |
| `--r-shell` | `clamp(20px, 3vw, 30px)` | Tool card |
| `--r-pill` | 999px | Avatars, badges, progress bars |

### Elevation

- Cards: border only (`--green-900/0.08`), no shadow.
- Tool card: `0 24px 48px -32px --green-900/0.35`.
- Primary buttons: `0 10px 20px -12px <button color>/0.9`.

### Hit targets

Buttons and inputs 50–52px tall (48px for secondary), chips 38–42px, remove `×` 28px visual — pad to a 44px touch area on mobile. Everything tappable also needs a real `:hover` on desktop.

---

## 4. Components

### Header
Sticky, 1px bottom hairline. Left: 26px gift mark (red rounded square + gold ribbon cross) + wordmark 16/600 (`text-overflow: ellipsis` so it never pushes the nav off at 320px). Right: two text links, gap `clamp(10px, 2vw, 22px)`, `nowrap`. No hamburger — two links don't earn one.

### Hero
Centered, `max-width: 660px`. Trust badge above the h1: pill, `--green-700/0.09`, gold dot, mono `FREE · NO SIGNUP · RUNS IN YOUR BROWSER`. This is the SEO/AdSense-friendly value line — keep it factual.

### Step bar (inside the tool card)
Three equal `flex: 1 1 150px` items, each a 4px pill + mono label; completed/active pills `--green-700`, upcoming `/0.18`; active label `--green-900`, others `--ink-faint`. Clickable to jump back. Wraps to two rows below ~460px, which is fine.

### Name input
`flex: 1 1 200px` field (50px, `--bg-raised`, radius 14) + solid `Add` button. Enter submits; the field clears and keeps focus so a whole group can be typed in one run. Trim and de-dupe on submit.

### Participant row
`--bg-raised`, radius 16, 1px hairline. 36px initials avatar cycling three tints (green/red/gold at low alpha with matching foreground); name 15/500; email in mono 12 `--ink-faint`; both `ellipsis`. Trailing `×` turns red on hover. New row animates in with `ssUp` 0.3s; removal fades and collapses.
Empty state: dashed box, "Add your first name" — no illustration.

### Budget card
Header row: label + mono value 22/500. Four chips (`$10 / $25 / $50 / Other`) — selected `--green-700` + `--ink-on-dark`, others `--green-900/0.06`. "Other" swaps the row for a mono numeric input. Currency selector lives on the header value.

### Date card
Label + one-line helper, then a bordered row with a mono date and a `Change` text button opening the native date input.

### Exclusions card
Grid of `Name ≠ Name` chips (red-tinted, trailing `×`) plus a 42px dashed `+ Add a pair` cell that opens a two-select picker. Use `≠` — `↮` has no glyph in Geist Mono.
**Validation:** if the exclusion set makes a valid draw impossible, disable "Draw names" and show a 13px `--red-600` line naming the pair to remove. Never fail after the draw.

### Buttons
- Primary green (`Continue to rules`) — `--green-900`.
- Primary red (`Draw names`) — `--red-600`; the one irreversible action, and the only red button on the page.
- Secondary — transparent, 1px `--green-900/0.18`.
- Tertiary — `--green-900/0.08` fill.
- Disabled: `--green-900/0.12` fill, `--ink-faint` text, no shadow. Active: `scale(0.985)` 120ms.

### Share-link row
Mono truncated URL + `Copy link`. On copy: label swaps to `Copied` for 1.6s, no toast.

### Reveal panel (the private page)
`--green-900` panel, radius 22, centered column. Badge: mono `PRIVATE PAGE · FOR <NAME>` (nowrap) with a gold dot. Inner card `max-width: 420px`.

**Pre-reveal:** `--green-600` face, 1px `--ink-on-dark/0.14`, 92px gift mark (red rounded square, 14px gold ribbon cross, 28px gold knot). Copy "Tap to reveal your match" + mono `ONLY YOU SEE THIS`. Idle `ssBreathe` 3.6s (±5px). Hover lightens the face.

**Reveal transition:** the card swaps to cream with `ssPop` 0.5s `cubic-bezier(0.22,1,0.36,1)`; contents stagger in with `ssUp` at 0.10 / 0.16 / 0.24 / 0.30 / 0.38s; six 5–8px gold/red/green dots fly outward with `ssSparkle` 0.9s. That is the whole celebration — no full-screen confetti. Under `prefers-reduced-motion` keep the swap only.

**Revealed:** mono `YOU'RE GIFTING`, recipient name at hero size in `--green-900`, hairline, `WISHLIST HINTS` prose, then two wrapping stat tiles (`BUDGET`, `EXCHANGE`) on `--green-900/0.06`. Ghost button below toggles `I'm alone — show me` ⇄ `Hide it again`.

### How it works / FAQ / footer
How it works: three bordered cards, mono `01/02/03` in red, 17/600 title, 15/1.5 body.
FAQ: `border-top` list of native `<details>`/`<summary>` — question 16/500, answer 15/1.55 muted, chevron rotating on `[open]`. Native rather than a JS accordion so keyboard support and Ctrl+F-opens-the-panel come for free; the answers sit in the HTML either way, so they stay crawlable. (Originally specced as a plain open list, on the assumption of four short answers — at seven-plus it became a wall of text.)
Footer: hairline top, mono wordmark line left, three links right, both wrap.

---

## 5. Behaviour & implementation notes

- Draw is a **derangement** (nobody draws themselves) honoring exclusion pairs: shuffle, retry a bounded number of times, then report impossibility instead of relaxing a rule.
- No accounts, no backend for the draw. Group state → `localStorage`; each match lives behind an unguessable token in the URL **fragment** so it never reaches a server log.
- The reveal page defaults to hidden on every load — never auto-reveal, even on a return visit.
- Redraw invalidates all previously shared links; say so before confirming.
- Route the private page as `/r/<token>` with the site header only — no hero, no FAQ, nothing else to click.
- Copy voice: plain, warm, second person. No puns, no "ho ho ho". Privacy stated once per section, quietly.
- Accessibility: semantic `h1`/`h2`, real `<input>`/`<button>` elements, visible focus (`--green-700` border), 4.5:1 contrast for all body text, and the reveal toggle reachable by keyboard.
