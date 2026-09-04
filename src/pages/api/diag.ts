import type { APIRoute } from "astro";
import { getRuntimeEnv } from "../../lib/runtime-env.ts";

/**
 * TEMPORARY DIAGNOSTIC — DELETE AFTER USE.
 *
 * Answers one question: why does the rate-limit binding not enforce, when the
 * dashboard shows it bound and D1 works through the same env import?
 *
 * Compares the two ways a Worker can see its bindings:
 *   1. `import { env } from "cloudflare:workers"`  — what the app currently uses
 *   2. the `env` argument Cloudflare passes to fetch() — captured in worker.ts
 *
 * Reports binding *names and shapes only*. No values, no secrets. Guarded by a
 * key so it is not a public inventory of the Worker's bindings.
 *
 * Remove together with the `runtimeEnv` capture in src/worker.ts.
 */
export const prerender = false;

const DIAG_KEY = "9558892d7a9a4f70c51b7deeccbcda31";

function describe(source: unknown): Record<string, string> {
  if (!source || typeof source !== "object") return { _: `not an object: ${typeof source}` };
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(source as Record<string, unknown>)) {
    if (value && typeof value === "object") {
      const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(value)).filter(
        (m) => m !== "constructor",
      );
      out[name] = `object{${methods.slice(0, 6).join(",")}}`;
    } else {
      // Never print the value — some of these are secrets.
      out[name] = typeof value;
    }
  }
  return out;
}

async function tryLimit(binding: unknown): Promise<string> {
  if (!binding || typeof binding !== "object") return `absent (${typeof binding})`;
  const limiter = binding as { limit?: (o: { key: string }) => Promise<{ success: boolean }> };
  if (typeof limiter.limit !== "function") return "present but has no limit() method";
  try {
    const first = await limiter.limit({ key: "diag" });
    return `limit() returned ${JSON.stringify(first)}`;
  } catch (error) {
    return `limit() threw: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export const GET: APIRoute = async ({ url }) => {
  if (url.searchParams.get("key") !== DIAG_KEY) {
    return new Response(null, { status: 404 });
  }

  // Imported lazily so this route still builds where the module does not exist.
  let fromModule: Record<string, unknown> | null = null;
  let moduleError = "";
  try {
    const mod = await import(/* @vite-ignore */ "cloudflare:workers");
    fromModule = (mod as { env?: Record<string, unknown> }).env ?? null;
  } catch (error) {
    moduleError = error instanceof Error ? error.message : String(error);
  }

  const fromHandler = (getRuntimeEnv() ?? null) as Record<string, unknown> | null;

  const report = {
    moduleImportError: moduleError || "none",
    moduleEnvBindings: fromModule ? describe(fromModule) : "cloudflare:workers env unavailable",
    handlerEnvBindings: fromHandler ? describe(fromHandler) : "handler env was never captured",
    drawLimiterViaModule: await tryLimit(fromModule?.DRAW_LIMITER),
    emailLimiterViaHandler: fromHandler ? await tryLimit(fromHandler.EMAIL_LIMITER) : "n/a",
    drawLimiterViaHandler: fromHandler ? await tryLimit(fromHandler.DRAW_LIMITER) : "n/a",
  };

  return new Response(JSON.stringify(report, null, 2), {
    status: 200,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
};
