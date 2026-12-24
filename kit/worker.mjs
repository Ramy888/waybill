// A carrier's own site as one Cloudflare Worker: static files, plus /api/quote and /api/confirm. It stores nothing.
import { handleApi } from "../src/api.mjs";

const refuse = (status, error) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(url.pathname === "/" ? new Request(new URL("/index.html", url), request) : request);
    if (!["/api/quote", "/api/confirm"].includes(url.pathname)) return refuse(404, "no such route");
    if (!env.SIGNING_KEY) return refuse(500, "SIGNING_KEY is not set, so this site can't answer."); // never make one up: its answers would be wrong
    if (request.method === "POST" && !(Number(request.headers.get("content-length") ?? NaN) <= 4096)) return refuse(413, "too large");
    const { legalName, usdot, offers } = env.CARRIER;
    return handleApi(request, { carrier: legalName, dot: usdot, offers, secret: env.SIGNING_KEY });
  },
};
