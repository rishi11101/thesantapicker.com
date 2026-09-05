/**
 * Regenerates public/og.png, the social card for every public page.
 *
 * Run with `npm run og`. Committed as a script rather than done by hand because
 * the card repeats the site's palette and gift mark — if either changes, this is
 * the one place to change them, and the 1200x630 output stays pixel-identical.
 *
 * sharp comes in with Astro; there is no extra dependency to install.
 */
import sharp from "sharp";

// Palette lifted from src/styles/global.css so the card matches the site.
const CREAM = "#F2EADB", SURFACE = "#FDFAF4", INK = "#232B26";
const MUTED = "#767E78", GREEN = "#1F3D2E", RED = "#9E4033", GOLD = "#D9A657";

const RIBBON = 15, KNOT = 15;
const mark = (x, y, s) => `
  <g transform="translate(${x},${y}) scale(${s / 100})">
    <rect x="2" y="2" width="96" height="96" rx="27" fill="${RED}"/>
    <rect x="${50 - RIBBON / 2}" y="2" width="${RIBBON}" height="96" fill="${GOLD}"/>
    <rect x="2" y="${50 - RIBBON / 2}" width="96" height="${RIBBON}" fill="${GOLD}"/>
    <circle cx="50" cy="50" r="${KNOT}" fill="${GOLD}"/>
    <circle cx="50" cy="50" r="${KNOT}" fill="none" stroke="${RED}" stroke-width="3" opacity="0.55"/>
  </g>`;

const FONT = "Segoe UI, Helvetica Neue, Helvetica, Arial, sans-serif";
const MONO = "Consolas, Menlo, monospace";

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="${CREAM}"/>
  <rect x="48" y="48" width="1104" height="534" rx="34" fill="${SURFACE}" stroke="${GREEN}" stroke-opacity="0.10"/>

  ${mark(96, 96, 60)}
  <text x="172" y="141" font-family="${FONT}" font-size="30" font-weight="600" fill="${INK}">The Santa Picker</text>

  <text x="96" y="286" font-family="${FONT}" font-size="76" font-weight="700" fill="${INK}" letter-spacing="-2">Secret Santa</text>
  <text x="96" y="374" font-family="${FONT}" font-size="76" font-weight="700" fill="${INK}" letter-spacing="-2">Generator</text>

  <text x="96" y="440" font-family="${FONT}" font-size="30" fill="${MUTED}">Draw names in about a minute. Everyone gets a private link.</text>

  <g font-family="${MONO}" font-size="21" letter-spacing="2" fill="${GREEN}">
    <rect x="96" y="484" width="182" height="52" rx="26" fill="${GREEN}" fill-opacity="0.09"/>
    <text x="122" y="516">FREE</text>
    <rect x="294" y="484" width="252" height="52" rx="26" fill="${GREEN}" fill-opacity="0.09"/>
    <text x="320" y="516">NO SIGNUP</text>
    <rect x="562" y="484" width="286" height="52" rx="26" fill="${GREEN}" fill-opacity="0.09"/>
    <text x="588" y="516">NO EMAIL</text>
  </g>
</svg>`;

await sharp(Buffer.from(svg)).png().toFile("public/og.png");
const meta = await sharp("public/og.png").metadata();
console.log("wrote public/og.png", meta.width + "x" + meta.height);
