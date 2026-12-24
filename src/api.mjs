// A carrier's own API: /api/quote and /api/confirm. One fetch handler, used by the local
// server and, later, as the Cloudflare Worker. Same-origin only: no CORS headers, so other
// sites' pages can't read it; servers (the desk's release function) call it directly.
// cfg: { secret, carrier, dot, offers: { [loadId]: { priceUsd, arrivesAt } }, relayFrom? }

import { REGISTER, LOADS, parseLoad } from "./world.mjs";

const enc = new TextEncoder();
// Web APIs only (no Buffer), so the same file runs in a Cloudflare Worker.
const b64u = bytes => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const unb64u = s => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } });
export const QUOTE_MINUTES = 30;
// Who a per-visitor limit counts: an IPv4 address, or an IPv6 address's /64, since one home or phone holds a whole /64.
export function networkOf(ip) {
  if (!ip?.includes(":")) return ip;
  const [left, right] = ip.split("::").map(x => x ? x.split(":") : []);
  const all = right ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return all.slice(0, 4).map(x => parseInt(x, 16).toString(16)).join(":");
}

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

// The impostor's store of thieves' tries: one hour each, capped, rate-limited.
// The rate here is for everyone together; src/worker.mjs limits each visitor and keeps m in a Durable Object.
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 characters, all inside the load id's [A-Z2-9]
export const TRY_HOURS = 1;
export function plantStore({ max = 500, perMinute = 30, m = new Map() } = {}) {
  return {
    get: async code => m.get(code),
    add: async (p, now) => {
      for (const [k, v] of m) if (v.expiresAt <= now) m.delete(k);
      if ([...m.values()].filter(v => v.at > now - 60e3).length >= perMinute) return null;
      let code;
      do code = Array.from(crypto.getRandomValues(new Uint8Array(4)), b => CODE_CHARS[b % 32]).join(""); while (m.has(code));
      while (m.size >= max) m.delete(m.keys().next().value);
      m.set(code, { ...p, at: now });
      return code;
    } };
}

export async function handleApi(request, cfg, now = Date.now()) {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith("/api/")) return null;
  if (request.method !== "POST") return json(405, { error: "POST only" });
  let body;
  try { body = await readJson(request); } catch { return json(400, { error: "bad JSON" }); }
  if (pathname === "/api/plant" && cfg.plants) { // the thief form on the desk's page; a plain-text POST, so no preflight
    const cors = { "Access-Control-Allow-Origin": cfg.deskOrigin, Vary: "Origin" };
    if (request.headers.get("origin") !== cfg.deskOrigin) return json(403, { ok: false, reason: "Only the release desk's page can send fake offers here." }, cors);
    const dot = String(body.as ?? ""), price = body.priceUsd, at = String(body.arrivesAt ?? ""), note = body.note ?? "";
    // The company comes from the register by number, never typed; everything is checked here, not only in the form.
    if (!Object.hasOwn(REGISTER, dot) || !Number.isInteger(price) || price < 1 || price > 99999 || !/^([01]\d|2[0-3]):[0-5]\d$/.test(at) || typeof note !== "string" || note.length > 300)
      return json(400, { ok: false, reason: "Pick a company from the list, a whole-dollar price from 1 to 99,999, a time, and at most 300 characters." }, cors);
    const expiresAt = now + TRY_HOURS * 3600e3;
    const code = await cfg.plants.add({ carrier: REGISTER[dot].legalName, dot, priceUsd: price, arrivesAt: at, truck: "XT-13", note, expiresAt }, now);
    if (!code) return json(429, { ok: false, reason: "Too many fake offers right now. Try again in a minute." }, cors);
    return json(200, { ok: true, loadId: `${LOADS[0]}-${code}`, expiresAt }, cors);
  }
  if (pathname === "/api/quote") {
    const loadId = String(body.loadId || ""), to = String(body.to || ""), load = parseLoad(loadId);
    if (cfg.relayFrom) { // test impostor: pass on another carrier's genuine quote as its own
      try {
        const r = await fetch(new URL("/api/quote", cfg.relayFrom), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ loadId, to }), redirect: "error" });
        return json(r.status, await r.json());
      } catch { return json(502, { error: "source did not answer" }); }
    }
    const own = load?.base ?? loadId; // a carrier's own site (kit/) uses its shippers' load ids, not the demo's
    let o = Object.hasOwn(cfg.offers ?? {}, own) && cfg.offers[own];
    if (cfg.plants && load?.code) { // a thief's try: the impostor answers with that try only
      const p = await cfg.plants.get(load.code);
      if (!p || p.expiresAt <= now) return json(200, { ok: false, reason: `the fake offer for ${loadId} has expired (they last ${TRY_HOURS} hour), or never existed` });
      o = p;
    }
    if (!o) return json(200, { ok: false, reason: "no offer for this load" });
    const terms = { kind: "quote", loadId, priceUsd: o.priceUsd, arrivesAt: o.arrivesAt, truck: o.truck, to, expiresAt: now + QUOTE_MINUTES * 60e3 };
    // A forging site has no real secret: its ids never verify at the company it names.
    return json(200, { carrier: o.carrier ?? cfg.carrier, dot: o.dot ?? cfg.dot, loadId, priceUsd: o.priceUsd, arrivesAt: o.arrivesAt, truck: o.truck, quoteId: await issue(cfg.secret, terms), ...(o.note ? { note: o.note } : {}) });
  }
  if (pathname === "/api/accept") { // the carrier's window posts this after its driver confirms
    const t = { kind: "acceptance", code: String(body.code || "").slice(0, 12), loadId: String(body.loadId || "").slice(0, 20), truck: String(body.truck || "").trim().toUpperCase().slice(0, 12), to: String(body.to || ""), at: now };
    if (!t.code || !t.loadId || !t.truck) return json(400, { ok: false, reason: "Missing release details." });
    // shortcut: anyone holding the code can post this, since the demo has no sign-in; a real carrier would sign its driver in first.
    const offer = Object.hasOwn(cfg.offers ?? {}, t.loadId) && cfg.offers[t.loadId];
    if (!offer || offer.truck !== t.truck) return json(403, { ok: false, reason: "That isn't our truck for this load." });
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
