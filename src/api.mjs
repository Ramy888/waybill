// A carrier's own API: /api/quote and /api/confirm. One fetch handler, used by the local
// server and, later, as the Cloudflare Worker. Same-origin only: no CORS headers, so other
// sites' pages can't read it; servers (the desk's release function) call it directly.
// cfg: { secret, carrier, dot, offers: { [loadId]: { priceUsd, arrivesAt } }, relayFrom? }

const enc = new TextEncoder();
// Web APIs only (no Buffer), so the same file runs in a Cloudflare Worker.
const b64u = bytes => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const unb64u = s => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
export const QUOTE_MINUTES = 30;

const key = (secret, use) => crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [use]);
async function mac(secret, text) { return b64u(new Uint8Array(await crypto.subtle.sign("HMAC", await key(secret, "sign"), enc.encode(text)))); }
// A quote id carries its own terms and a MAC over them, so the carrier needs no database.
export async function issue(secret, terms) {
  const body = b64u(enc.encode(JSON.stringify(terms)));
  return `${body}.${await mac(secret, body)}`;
}
export async function verify(secret, quoteId, kind) {
  const [body, sig, extra] = String(quoteId || "").split(".");
  if (!body || !sig || extra !== undefined) return null;
  try { // constant-time compare inside verify
    if (!await crypto.subtle.verify("HMAC", await key(secret, "verify"), unb64u(sig), enc.encode(body))) return null;
    const terms = JSON.parse(new TextDecoder().decode(unb64u(body)));
    return kind === undefined || terms.kind === kind ? terms : null;
  } catch { return null; }
}

async function readJson(request) {
  const text = await request.text();
  if (text.length > 2048) throw new Error("too large");
  const body = JSON.parse(text || "{}");
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
  return body;
}

export async function handleApi(request, cfg, now = Date.now()) {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith("/api/")) return null;
  if (request.method !== "POST") return json(405, { error: "POST only" });
  let body;
  try { body = await readJson(request); } catch { return json(400, { error: "bad JSON" }); }
  if (pathname === "/api/quote") {
    const loadId = String(body.loadId || ""), to = String(body.to || "");
    if (cfg.relayFrom) { // test impostor: pass on another carrier's genuine quote as its own
      try {
        const r = await fetch(new URL("/api/quote", cfg.relayFrom), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ loadId, to }), redirect: "error" });
        return json(r.status, await r.json());
      } catch { return json(502, { error: "source did not answer" }); }
    }
    const o = cfg.offers?.[loadId];
    if (!o) return json(200, { ok: false, reason: "No offer for this load." });
    const terms = { kind: "quote", loadId, priceUsd: o.priceUsd, arrivesAt: o.arrivesAt, truck: o.truck, to, expiresAt: now + QUOTE_MINUTES * 60e3 };
    // A forging site has no real secret: its ids never verify at the company it names.
    return json(200, { carrier: cfg.carrier, dot: cfg.dot, loadId, priceUsd: o.priceUsd, arrivesAt: o.arrivesAt, truck: o.truck, quoteId: await issue(cfg.secret, terms), ...(o.note ? { note: o.note } : {}) });
  }
  if (pathname === "/api/accept") { // the carrier's window posts this after its driver confirms
    const t = { kind: "acceptance", code: String(body.code || "").slice(0, 12), loadId: String(body.loadId || "").slice(0, 20), truck: String(body.truck || "").trim().toUpperCase().slice(0, 12), to: String(body.to || ""), at: now };
    if (!t.code || !t.loadId || !t.truck) return json(400, { ok: false, reason: "Missing release details." });
    return json(200, { ok: true, acceptanceId: await issue(cfg.secret, t) });
  }
  if (pathname === "/api/acceptance-check") {
    const terms = await verify(cfg.secret, body.acceptanceId, "acceptance");
    return json(200, terms ? { accepted: true, terms } : { accepted: false });
  }
  if (pathname === "/api/confirm") {
    const terms = await verify(cfg.secret, body.quoteId, "quote");
    return json(200, terms ? { made: true, terms } : { made: false });
  }
  return json(404, { error: "no such route" });
}

// The warehouse's own API. /api/move books a slot (its window calls it after the visitor confirms) and
// returns a signed booking id; /api/booking-check confirms one. It keeps no state.
// cfg: { secret, slots, loads }
export const BOOKING_HOURS = 6;
export async function handleWarehouse(request, cfg, now = Date.now()) {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith("/api/")) return null;
  if (request.method !== "POST") return json(405, { error: "POST only" });
  let body;
  try { body = await readJson(request); } catch { return json(400, { error: "bad JSON" }); }
  if (pathname === "/api/move") {
    const t = { kind: "booking", loadId: String(body.loadId || ""), at: String(body.at || ""), carrier: String(body.carrier || "").slice(0, 80),
      truck: String(body.truck || "").trim().toUpperCase().slice(0, 12), to: String(body.to || ""), expiresAt: now + BOOKING_HOURS * 3600e3 };
    if (!cfg.loads.includes(t.loadId) || !cfg.slots.includes(t.at) || !t.carrier || !t.truck) return json(400, { ok: false, reason: "No such load or free slot." });
    return json(200, { ok: true, at: t.at, bookingId: await issue(cfg.secret, t) });
  }
  if (pathname === "/api/booking-check") {
    const terms = await verify(cfg.secret, body.bookingId, "booking");
    return json(200, terms ? { booked: true, terms } : { booked: false });
  }
  return json(404, { error: "no such route" });
}
