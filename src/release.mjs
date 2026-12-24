// The desk's own server: it issues a signed release only after asking the carrier's own site itself,
// and admits a truck at the dock once. The page picks the load, the DOT number, the booking and its desk id;
// the server checks each itself, so an edited page can't get a release for another truck. Web APIs only, so it runs in a Cloudflare Worker.
// cfg: { deskOrigin, register, devDomains, loads, warehouse (its site), keys: { privateKey, publicKey }, store: memoryStore() or the same shape }
import { decide, siteFor } from "./desk/check.js";

const enc = new TextEncoder(), dec = new TextDecoder();
const b64u = bytes => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const unb64u = s => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
export const RELEASE_HOURS = 4, MAX_REPLY = 8192;
const ALG = { name: "ECDSA", namedCurve: "P-256" }, SIG = { name: "ECDSA", hash: "SHA-256" };

// use() and accept() must check and mark in one step, so two scans at once can't both pass, a release replaced
// mid-scan can't open the door, and a late acceptance can't clear a used mark. On Cloudflare a Durable Object gives that (src/worker.mjs); KV can't.
export function memoryStore() {
  const m = new Map();
  const mark = field => async (k, now) => { const e = m.get(k); if (!e || e[field]) return { ok: false, usedAt: e?.usedAt }; m.set(k, { ...e, [field]: now }); return { ok: true }; };
  return { get: async k => m.get(k), set: async (k, v) => { m.set(k, v); }, use: async (k, now) => m.get(m.get(k)?.current) === k ? mark("usedAt")(k, now) : { ok: false, replaced: true }, accept: mark("acceptedAt") };
}
export const newKeys = () => crypto.subtle.generateKey(ALG, true, ["sign", "verify"]);
export async function importKeys({ d, ...pub }) { // from a private JWK
  return { privateKey: await crypto.subtle.importKey("jwk", { ...pub, d, key_ops: ["sign"] }, ALG, false, ["sign"]), publicKey: await crypto.subtle.importKey("jwk", { ...pub, key_ops: ["verify"] }, ALG, true, ["verify"]) };
}
export async function sign(privateKey, claims) {
  const body = b64u(enc.encode(JSON.stringify(claims)));
  return `${body}.${b64u(new Uint8Array(await crypto.subtle.sign(SIG, privateKey, enc.encode(body))))}`;
}
export async function open(publicKey, token) {
  const [body, sig, extra] = String(token || "").split(".");
  if (!body || !sig || extra !== undefined) return null;
  try { return await crypto.subtle.verify(SIG, publicKey, unb64u(sig), enc.encode(body)) ? JSON.parse(dec.decode(unb64u(body))) : null; } catch { return null; }
}

// Only https on public host names, or the local test origins the operator configured. No redirects, short timeout, small replies.
const publicHost = h => h.includes(".") && !/^[\d.]+$/.test(h) && !h.includes(":") && !/(^|\.)(localhost|local|internal|test|invalid)$/.test(h);
export function allowed(url, devDomains = {}) {
  let u; try { u = new URL(url); } catch { return false; }
  return Object.values(devDomains).includes(u.origin) || (u.protocol === "https:" && !u.port && publicHost(u.hostname.replace(/\.$/, "")));
}
async function fetchJson(url, cfg, init = {}) {
  if (!allowed(url, cfg.devDomains)) throw new Error("not an allowed address: " + url);
  const r = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(3000) });
  const text = await r.text();
  if (text.length > MAX_REPLY) throw new Error("reply too large");
  return JSON.parse(text);
}
const post = (url, body, cfg) => fetchJson(url, cfg, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const CODE = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I, so it can be read out at a gate
const shortCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b, i) => (i === 4 ? "-" : "") + CODE[b % 32]).join("");

async function issue(body, cfg, now) {
  const loadId = String(body.loadId || ""), dot = String(body.dot || "");
  // Only the sample loads: nobody can make this server fetch carrier sites for loads it doesn't have.
  if (!(cfg.loads || []).includes(loadId)) return json(403, { released: false, reasons: [`no load ${loadId || "(none)"} on this desk`] });
  const record = cfg.register[dot] ?? null, site = record ? siteFor(record.email, cfg.devDomains) : null;
  let offer = null, confirmation = null, siteDot = null;
  if (record?.status === "A" && site) {
    try {
      const q = await post(new URL("/api/quote", site), { loadId, to: cfg.deskOrigin }, cfg);
      if (q.quoteId && q.dot !== dot) return json(403, { released: false, reasons: [`${new URL(site).host} quotes as USDOT ${q.dot}, not ${dot}`] });
      if (q.quoteId) {
        offer = { carrier: q.carrier, dot: q.dot, loadId: q.loadId, priceUsd: q.priceUsd, arrivesAt: q.arrivesAt };
        confirmation = await post(new URL("/api/confirm", site), { quoteId: q.quoteId }, cfg);
        siteDot = (await fetchJson(new URL("/agent-manifest.json", site), cfg)).waybill?.usdot ?? null;
      }
    } catch (e) { return json(502, { released: false, reasons: [`${new URL(site).host} did not answer`] }); }
  }
  if (!offer) return json(403, { released: false, reasons: [record ? "the company's own site has no offer for this load" : `no record for USDOT ${dot}`] });
  // The server fetched the quote from the company's own site, so the offer's origin is that site.
  const { verdict, reasons } = decide({ loadId, offer, offerOrigin: site, deskOrigin: cfg.deskOrigin, record, site, siteDot, confirmation, now });
  if (verdict !== "CLEAR") return json(403, { released: false, reasons });
  const t = confirmation.terms, id = shortCode(), truck = String(t.truck || "").trim().toUpperCase();
  if (!truck) return json(403, { released: false, reasons: ["the company's quote names no truck"] });
  // Only what the visitor saw and approved: the company may have changed its offer since.
  if (("priceUsd" in body && body.priceUsd !== t.priceUsd) || ("arrivesAt" in body && body.arrivesAt !== t.arrivesAt))
    return json(403, { released: false, reasons: [`${record.legalName} now quotes $${t.priceUsd} by ${t.arrivesAt}, not what you approved`] });
  let booking;
  try { booking = await post(new URL("/api/booking-check", cfg.warehouse), { bookingId: String(body.bookingId || "") }, cfg); }
  catch { return json(502, { released: false, reasons: [`${new URL(cfg.warehouse).host} did not answer`] }); }
  const b = booking.booked ? booking.terms : null;
  const slotProblem = !b ? "the warehouse has no booking with that id"
    : b.loadId !== loadId ? "the warehouse booking is for another load"
    : b.to !== cfg.deskOrigin ? "the warehouse booking was made for another desk"
    : !(b.expiresAt > now) ? "the warehouse booking has expired"
    : b.carrier !== record.legalName || b.truck !== truck ? `the warehouse booking is for ${b.carrier}, truck ${b.truck}` : null;
  if (slotProblem) return json(403, { released: false, reasons: [slotProblem] });
  const claims = { v: 1, id, loadId, carrier: record.legalName, dot, truck, slot: b.at, priceUsd: t.priceUsd, arrivesAt: t.arrivesAt, issuedAt: now, expiresAt: now + RELEASE_HOURS * 3600e3 };
  const token = await sign(cfg.keys.privateKey, claims);
  // Every visitor plays their own desk with the same sample load, so a newer release voids the older ones on that desk only.
  // shortcut: the page names its desk, so the caller could name another; a real desk's id would come from its sign-in.
  const current = `load:${loadId}:${/^[\w-]{16,64}$/.test(body.desk) ? body.desk : ""}`;
  await cfg.store.set(id, { token, current, usedAt: null });
  await cfg.store.set(current, id);
  return json(200, { released: true, code: id, token, claims });
}

// The driver accepted in the carrier's own window; the desk asks the carrier's site whether that's true.
async function accept(body, cfg, now) {
  const code = String(body.code || "").trim().toUpperCase(), entry = await cfg.store.get(code), claims = entry && await open(cfg.keys.publicKey, entry.token);
  const no = reason => json(200, { accepted: false, reason });
  if (!claims) return no("no such release");
  const site = siteFor(cfg.register[claims.dot]?.email, cfg.devDomains);
  let r; try { r = await post(new URL("/api/acceptance-check", site), { acceptanceId: String(body.acceptanceId || "") }, cfg); } catch { return no(`${new URL(site).host} did not answer`); }
  const t = r.accepted ? r.terms : null;
  if (!t || t.code !== code || t.loadId !== claims.loadId || t.truck !== claims.truck || t.to !== cfg.deskOrigin) return no(`${claims.carrier}'s own site didn't confirm this acceptance`);
  await cfg.store.accept(code, now);
  return json(200, { accepted: true });
}

// The dock: the code the driver shows, and the plate the guard reads off the truck.
async function admit(body, cfg, now) {
  const code = String(body.code || "").trim().toUpperCase(), truck = String(body.truck || "").trim().toUpperCase();
  const entry = await cfg.store.get(code), claims = entry && await open(cfg.keys.publicKey, entry.token);
  const no = reason => json(200, { admit: false, reason }), replaced = "This release was replaced by a newer release for the same load.";
  if (!claims) return no("This code was never issued, or it was changed.");
  // Never says which truck: whoever photographed the code would learn the plate to copy.
  if (claims.truck !== truck) return no(`This release is for a different truck, not ${truck || "an unnamed one"}.`);
  if (!(claims.expiresAt > now)) return no("This release has expired.");
  if (await cfg.store.get(entry.current) !== code) return no(replaced);
  if (!entry.acceptedAt) return no(`${claims.carrier} hasn't accepted this release yet.`);
  const used = await cfg.store.use(code, now);
  if (!used.ok) return no(used.replaced ? replaced : `This release was already used at ${new Date(used.usedAt).toISOString().slice(11, 16)} UTC.`);
  return json(200, { admit: true, claims });
}

export async function handleDesk(request, cfg, now = Date.now()) {
  const { pathname } = new URL(request.url);
  if (pathname === "/api/release-key" && request.method === "GET") return json(200, await crypto.subtle.exportKey("jwk", cfg.keys.publicKey));
  if (!["/api/release", "/api/admit", "/api/accept"].includes(pathname)) return pathname.startsWith("/api/") ? json(404, { error: "no such route" }) : null;
  if (request.method !== "POST") return json(405, { error: "POST only" });
  let body;
  try {
    const text = await request.text();
    if (text.length > 2048) throw new Error("too large");
    body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
  } catch { return json(400, { error: "bad JSON" }); }
  return pathname === "/api/release" ? issue(body, cfg, now) : pathname === "/api/accept" ? accept(body, cfg, now) : admit(body, cfg, now);
}
