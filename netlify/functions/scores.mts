// Gomi Homies world scoreboard: https://celestialcosmicdynamics.com/api/gomi/scores
//   GET  ?game=surf&lang=en[&me=<public id>]      both boards, the language's own and everyone's
//   POST {game, key, n, lang, run}                keep a player's best score
//   POST {op: "leave", key}                       delete the player
import { getStore } from "@netlify/blobs";
import type { Config, Context } from "@netlify/functions";
import { leave, read, Refused, submit } from "../lib/scores.mts";

// The app's own pages are served from inside the phone, so to the browser every call crosses sites.
// There are no cookies or logins, so any page may ask.
const HEADERS = { "access-control-allow-origin": "*", "cache-control": "no-store" };
const json = (body: unknown, status = 200, extra = {}) => Response.json(body, { status, headers: { ...HEADERS, ...extra } });

export default async (req: Request, context: Context) => {
  // previews and test deploys must never touch the real scores
  const live = context.deploy?.context === "production";
  const store = getStore({ name: live ? "gomi-scores" : "gomi-scores-test", consistency: "strong" }) as any;
  try {
    if (req.method === "GET") {
      const q = new URL(req.url).searchParams, me = q.get("me") ?? undefined;
      const body = await read(store, q.get("game") ?? "surf", q.get("lang"), me);
      return json(body, 200, me ? {} : { "netlify-cdn-cache-control": "public, max-age=30, stale-while-revalidate=60" });
    }
    const text = await req.text();
    if (text.length > 1000) throw new Refused("size");
    let body: any;
    try { body = JSON.parse(text); } catch { throw new Refused("json"); }
    return json(body?.op === "leave" ? await leave(store, body) : await submit(store, body));
  } catch (e) {
    if (e instanceof Refused) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "server" }, 500);
  }
};

export const config: Config = {
  path: "/api/gomi/scores",
  method: ["GET", "POST"],
  // a whole classroom can share one address, so this is roomy
  rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 120 },
};
