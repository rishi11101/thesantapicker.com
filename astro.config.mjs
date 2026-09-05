// @ts-check
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import sitemap from "@astrojs/sitemap";
import { defineConfig, fontProviders } from "astro/config";

const require = createRequire(import.meta.url);

/**
 * Cloudflare's Vite plugin runs the real workerd binary, which ships no
 * win32-arm64 build. On that machine we drop the adapter so `astro dev` still
 * works; Cloudflare's Linux builders always take the real path.
 *
 * Deliberately a capability check rather than a platform check — it stays
 * correct the day Cloudflare ships an ARM Windows binary.
 */
function workerdAvailable() {
  try {
    require.resolve("workerd/package.json");
    const { optionalDependencies } = require("workerd/package.json");
    return Object.keys(optionalDependencies ?? {}).some((pkg) => {
      try {
        require.resolve(`${pkg}/package.json`);
        return true;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

const useCloudflare = workerdAvailable();

if (!useCloudflare) {
  console.warn(
    "[santapicker] workerd unavailable on this platform — using the Node adapter locally.\n" +
      "             Local dev uses node:sqlite; deploys on Cloudflare use the real D1 binding.",
  );
}

// The Node adapter is a local stand-in only: it lets `astro build` and
// `astro preview` run the on-demand routes on a machine workerd can't reach.
// Cloudflare's builders always take the Cloudflare path.
const adapter = useCloudflare
  ? (await import("@astrojs/cloudflare")).default()
  : (await import("@astrojs/node")).default({ mode: "standalone" });

/** Swaps the D1 binding for a node:sqlite file when workerd is unavailable. */
const databaseModule = fileURLToPath(
  new URL(useCloudflare ? "./src/lib/db/cf.ts" : "./src/lib/db/local.ts", import.meta.url),
);

/** Same swap for rate limiting: Cloudflare's binding, or an in-memory window. */
const rateLimitModule = fileURLToPath(
  new URL(useCloudflare ? "./src/lib/rate/cf.ts" : "./src/lib/rate/local.ts", import.meta.url),
);

export default defineConfig({
  site: "https://thesantapicker.com",

  integrations: [
    sitemap({
      /*
       * Generated at build time from the prerendered routes only.
       *
       * On-demand routes are already left out — the integration cannot see into
       * SSR routes, so /e/, /r/, /404 and /500 never reach this filter. The
       * filter is here anyway, because "the tool happens not to emit them" is
       * the wrong thing to rely on when the URLs in question *are* the
       * credentials: a reveal token in a public sitemap would hand a stranger
       * somebody's match. Two independent reasons they can't leak is the right
       * number for that.
       */
      filter: (page) => {
        const { pathname } = new URL(page);

        // Private: the token in these URLs is the credential, not a page name.
        if (["/e/", "/r/", "/api/"].some((p) => pathname.startsWith(p))) {
          return false;
        }

        // Error pages are responses, not content worth crawling. Compared with
        // the trailing slash stripped, because `format: "directory"` would emit
        // these as "/404/" if they were ever prerendered.
        const bare = pathname.replace(/\/$/, "");
        return bare !== "/404" && bare !== "/500";
      },
    }),
  ],

  // Static by default so the landing page — the only page that needs to rank —
  // is plain HTML off the CDN. Only /e/, /r/ and /api/ opt into rendering.
  output: "static",
  adapter,

  /*
   * Astro 7 changed the `compressHTML` default from `true` to `"jsx"`, which
   * strips template whitespace using JSX rules instead of HTML ones. Under JSX
   * rules a newline between text and an inline tag is deleted outright, so
   *
   *     ... or the
   *     <a href="/contact">contact page</a>.
   *
   * rendered as "thecontact page". That is fine for app markup and wrong for
   * prose, and this site is mostly prose.
   *
   * `true` keeps the compression but follows HTML's rules, collapsing runs of
   * whitespace to the single space the sentence needs. The alternative — an
   * explicit {" "} at every such line break — is a trap that has to be
   * remembered in every paragraph anyone writes from now on.
   */
  compressHTML: true,

  /*
   * Trailing slashes are settled by Cloudflare, not by Astro.
   *
   * The Workers static-asset router (`html_handling`, default
   * "auto-trailing-slash") reads the canonical form off the file names in dist:
   * `about/index.html` makes /about/ the 200 and 307s /about onto it, while
   * `about.html` does exactly the opposite. So `format: "directory"` below is
   * the whole trailing-slash decision, and it works *with* Cloudflare's default
   * instead of overriding `html_handling` to fight it.
   *
   * "ignore" here, never "always". Astro compiles its route patterns from this
   * value, and "always" ends every pattern in `\/$` — which would stop
   * /e/<token> and /r/<token> matching at all. Those URLs are already sitting
   * in sent email and pasted in group chats. "ignore" compiles to `\/?$`, so a
   * token link resolves with or without the slash, while the static pages are
   * canonicalised by Cloudflare before Astro is ever reached.
   */
  trailingSlash: "ignore",

  build: {
    format: "directory",
    // The whole stylesheet is small enough to inline, which removes a
    // render-blocking request on the LCP path.
    inlineStylesheets: "always",
  },

  // Nothing in this project uses sessions — there are no accounts. Turning them
  // off keeps the session runtime out of the Worker bundle and stops the
  // adapter provisioning a KV namespace we would never read.
  session: false,

  // Self-hosted, preloaded, and served from our own origin. `fallbacks` ending
  // in a generic family lets Astro generate metric-matched fallback faces, so
  // swapping to the real font causes no layout shift.
  fonts: [
    {
      provider: fontProviders.fontsource(),
      name: "Geist",
      cssVariable: "--font-geist",
      weights: [400, 500, 600],
      styles: ["normal"],
      subsets: ["latin"],
      fallbacks: ["Helvetica Neue", "Helvetica", "system-ui", "sans-serif"],
    },
    {
      provider: fontProviders.fontsource(),
      name: "Geist Mono",
      cssVariable: "--font-geist-mono",
      weights: [400, 500],
      styles: ["normal"],
      subsets: ["latin"],
      fallbacks: ["ui-monospace", "SFMono-Regular", "monospace"],
    },
  ],

  vite: {
    resolve: {
      alias: {
        "virtual:santa-db": databaseModule,
        "virtual:santa-ratelimit": rateLimitModule,
      },
    },
  },
});
