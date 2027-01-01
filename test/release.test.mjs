// The desk's release server against the carriers' real servers: it asks for itself, signs once, admits once.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { handleDesk, newKeys, open, sign, allowed, memoryStore, RELEASE_HOURS } from "../src/release.mjs";
import { SITES, REGISTER, DEV_DOMAINS, LOADS, WAREHOUSE } from "../src/world.mjs";
import { siteFor } from "../src/desk/check.js";
import { issue as signWith, networkOf } from "../src/api.mjs";
const TRUCK = { "9900001": "HF-88", "9900002": "PF-212" };

const here = import.meta.dirname;
async function world(env = {}, devDomains = DEV_DOMAINS) {
  const kids = ["prairie", "harborline", "impostor", "warehouse"].map(k => spawn("node", [path.join(here, "../scripts/serve.mjs"), k], { env: { ...process.env, ...env }, stdio: "ignore" }));
  for (const k of ["prairie", "harborline", "impostor", "warehouse"]) for (let i = 0; i < 80; i++) { try { if ((await fetch(SITES[k].origin + "/agent-manifest.json")).ok) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
  const store = memoryStore(), cfg = { deskOrigin: SITES.desk.origin, register: REGISTER, devDomains, loads: LOADS, warehouse: siteFor(WAREHOUSE.email, devDomains), keys: await newKeys(), store };
  // What the warehouse's window posts after the visitor confirms; the desk only ever sees the signed id.
  const book = async (over = {}) => (await (await fetch(SITES.warehouse.origin + "/api/move", { method: "POST", body: JSON.stringify({ loadId: "L-4471", at: "12:00", carrier: "Prairie Fern Transport LLC", truck: "PF-212", to: SITES.desk.origin, ...over }) })).json()).bookingId;
  const call = async (route, body, now) => {
    if (route === "release" && !("bookingId" in body) && REGISTER[body.dot]) body = { ...body, bookingId: await book({ carrier: REGISTER[body.dot].legalName, truck: TRUCK[body.dot] }) }; const r = await handleDesk(new Request("http://desk/api/" + route, { method: "POST", body: JSON.stringify(body) }), cfg, now); return { status: r.status, ...(await r.json()) }; };
  // What the carrier's window posts after its driver confirms, then what the desk page sends on.
  const accept = async (r, over = {}) => {
    const site = siteFor(REGISTER[r.claims.dot].email, devDomains);
    const a = await (await fetch(site + "/api/accept", { method: "POST", body: JSON.stringify({ code: r.code, loadId: r.claims.loadId, truck: r.claims.truck, to: SITES.desk.origin, ...over }) })).json();
    return call("accept", { code: r.code, acceptanceId: a.acceptanceId });
  };
  return { cfg, store, call, book, accept, stop: () => Promise.all(kids.map(c => new Promise(r => { c.once("exit", r); c.kill(); }))) };
}

test("release: signed for the carrier's own truck; admitted once; wrong truck, edits, expiry and replays refused", async () => {
  const w = await world();
  try {
    const r = await w.call("release", { loadId: "L-4471", dot: "9900002" });
    assert.equal(r.released, true, JSON.stringify(r));
    assert.equal(r.claims.truck, "PF-212"); assert.equal(r.claims.carrier, "Prairie Fern Transport LLC");
    assert.deepEqual(await open(w.cfg.keys.publicKey, r.token), r.claims);
    assert.match(r.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.match((await w.call("admit", { code: r.code, truck: "PF-212" })).reason, /hasn't accepted this release yet/);
    assert.equal((await w.accept(r)).accepted, true);

    // Whoever photographed the code learns nothing from a wrong plate: not the right one, not the price.
    const wrong = await w.call("admit", { code: r.code, truck: "HF-07" });
    assert.match(wrong.reason, /different truck/); assert.doesNotMatch(JSON.stringify(wrong), /PF-212|1480|claims/);
    assert.match((await w.call("admit", { code: "AAAA-BBBB", truck: "PF-212" })).reason, /never issued/);
    assert.match((await w.call("admit", { code: r.code, truck: "PF-212" }, Date.now() + (RELEASE_HOURS + 1) * 3600e3)).reason, /expired/);
    assert.equal((await w.call("admit", { code: r.code.toLowerCase(), truck: " pf-212 " })).admit, true);
    assert.match((await w.call("admit", { code: r.code, truck: "PF-212" })).reason, /already used/);

    // an edited release: new terms, old signature
    const r2 = await w.call("release", { loadId: "L-4471", dot: "9900002" }), [, sig] = r2.token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...r2.claims, truck: "HF-07" })).toString("base64url");
    await w.store.set(r2.code, { token: `${forged}.${sig}`, usedAt: null });
    assert.match((await w.call("admit", { code: r2.code, truck: "HF-07" })).reason, /never issued, or it was changed/);
    assert.equal(await open(w.cfg.keys.publicKey, await sign((await newKeys()).privateKey, r2.claims)), null, "another key's signature fails");

    assert.equal((await w.call("release", { loadId: "L-4471", dot: "1234567" })).released, false);
    assert.equal((await w.call("release", { loadId: "L-9999", dot: "9900002" })).released, false);
    assert.equal((await w.call("release", { loadId: "L-4471-K7Q2", dot: "9900002" })).released, false);
    assert.equal(r.claims.truck, r.claims.truck.toUpperCase());
    assert.equal(r.claims.slot, "12:00");
  } finally { await w.stop(); }
});

test("a lying page in relay mode gets nothing the impostor can use", async () => {
  const w = await world({ IMPOSTOR_MODE: "relay" });
  try {
    const r = await w.call("release", { loadId: "L-4471", dot: "9900001", verdict: "CLEAR", offerOrigin: SITES.harborline.origin, truck: "HF-07" });
    // The server asked Harborline itself, so any release is for Harborline's own truck, never the thief's.
    assert.equal(r.released, true, "Harborline really has an offer, so the release goes to Harborline");
    assert.equal(r.claims.truck, "HF-88"); assert.equal(r.claims.carrier, "Harborline Freight Inc");
    assert.equal((await w.call("admit", { code: r.code, truck: "HF-07" })).admit, false);
  } finally { await w.stop(); }
});

test("without the local map, the server refuses loopback and non-https addresses", async () => {
  const w = await world({}, {});
  try { assert.equal((await w.call("release", { loadId: "L-4471", dot: "9900002" })).released, false); } finally { await w.stop(); }
  for (const u of ["http://example.com/", "https://127.0.0.1/", "https://[::1]/", "https://10.0.0.5/", "https://localhost/", "https://carrier.test/", "https://example.com:8443/", "https://localhost./", "https://foo.internal./", "not a url"]) assert.equal(allowed(u), false, u);
  assert.equal(allowed("https://prairiefern.com/agent-manifest.json"), true);
  assert.equal(allowed("http://localhost:8181/x", { "prairiefern.test": "http://localhost:8181" }), true);
});

test("bad bodies and methods", async () => {
  const cfg = { keys: await newKeys(), store: memoryStore(), register: {}, devDomains: {} };
  for (const body of ["null", "[]", "x", "{".repeat(3000)]) assert.equal((await handleDesk(new Request("http://d/api/release", { method: "POST", body }), cfg)).status, 400);
  assert.equal((await handleDesk(new Request("http://d/api/release"), cfg)).status, 405);
  assert.equal((await handleDesk(new Request("http://d/api/release-key"), cfg)).status, 200);
  assert.equal(await handleDesk(new Request("http://d/index.html"), cfg), null);
});

test("two dock checks at the same moment open the door once; a newer release voids the older one", async () => {
  const w = await world();
  try {
    const r = await w.call("release", { loadId: "L-4471", dot: "9900002" });
    await w.accept(r);
    const both = await Promise.all([w.call("admit", { code: r.code, truck: "PF-212" }), w.call("admit", { code: r.code, truck: "PF-212" })]);
    assert.equal(both.filter(x => x.admit).length, 1);
    const old = await w.call("release", { loadId: "L-4471", dot: "9900002" }), fresh = await w.call("release", { loadId: "L-4471", dot: "9900002" });
    assert.match((await w.call("admit", { code: old.code, truck: "PF-212" })).reason, /replaced by a newer release/);
    await w.accept(old); await w.accept(fresh);
    assert.equal((await w.call("admit", { code: fresh.code, truck: "PF-212" })).admit, true);
  } finally { await w.stop(); }
});

test("each visitor's desk is its own: another desk's release doesn't void mine, my newer one does", async () => {
  const w = await world(), A = "desk-aaaaaaaaaaaaaaaa", B = "desk-bbbbbbbbbbbbbbbb", get = desk => w.call("release", { loadId: "L-4471", dot: "9900002", desk });
  try {
    const a1 = await get(A), a2 = await get(A), b = await get(B);
    for (const r of [a1, a2, b]) await w.accept(r);
    assert.match((await w.call("admit", { code: a1.code, truck: "PF-212" })).reason, /replaced by a newer release/);
    assert.equal((await w.call("admit", { code: a2.code, truck: "PF-212" })).admit, true);
    assert.equal((await w.call("admit", { code: b.code, truck: "PF-212" })).admit, true);
  } finally { await w.stop(); }
});

test("accepting again, even while the truck is being checked in, never makes a used code good again", async () => {
  const w = await world();
  try {
    const r = await w.call("release", { loadId: "L-4471", dot: "9900002" });
    await w.accept(r);
    // Hold the second acceptance's write until the dock has used the code.
    let used; const admitted = new Promise(ok => { used = ok; });
    for (const m of ["set", "accept"]) { const real = w.store[m]; w.store[m] = async (...a) => { await admitted; return real(...a); }; }
    const late = w.accept(r); await new Promise(ok => setTimeout(ok, 300));
    assert.equal((await w.call("admit", { code: r.code, truck: "PF-212" })).admit, true); used(); await late;
    assert.match((await w.call("admit", { code: r.code, truck: "PF-212" })).reason, /already used/);
  } finally { await w.stop(); }
});

test("the register's DOT must be the one the carrier's own quote states; no truck, no release; only known loads", async () => {
  const w = await world();
  try {
    w.cfg.register = { ...REGISTER, "9900003": { ...REGISTER["9900002"] } }; // same company and site, different number
    assert.equal((await w.call("release", { loadId: "L-4471", dot: "9900003" })).released, false);
    assert.equal((await w.call("release", { loadId: "L-1234", dot: "9900002" })).status, 403);
  } finally { await w.stop(); }
});

test("a quote with no truck gets no release", async () => {
  const real = globalThis.fetch, site = "http://localhost:8181";
  globalThis.fetch = async url => {
    const p = new URL(url).pathname, body = p === "/api/quote" ? { carrier: "Prairie Fern Transport LLC", dot: "9900002", loadId: "L-4471", priceUsd: 1, arrivesAt: "11:40", quoteId: "q" }
      : p === "/api/confirm" ? { made: true, terms: { loadId: "L-4471", priceUsd: 1, arrivesAt: "11:40", to: SITES.desk.origin, expiresAt: Date.now() + 6e4 } }
      : p === "/api/booking-check" ? { booked: true, terms: { kind: "booking", loadId: "L-4471", at: "12:00", carrier: "Prairie Fern Transport LLC", truck: "", to: SITES.desk.origin, expiresAt: Date.now() + 6e4 } } : { waybill: { usdot: "9900002" } };
    return new Response(JSON.stringify(body));
  };
  try {
    const cfg = { deskOrigin: SITES.desk.origin, register: REGISTER, devDomains: { "prairie-fern.test": site }, loads: LOADS, warehouse: site, keys: await newKeys(), store: memoryStore() };
    const r = await (await handleDesk(new Request("http://d/api/release", { method: "POST", body: JSON.stringify({ loadId: "L-4471", dot: "9900002" }) }), cfg)).json();
    assert.deepEqual(r, { released: false, reasons: ["the company's quote names no truck"] });
  } finally { globalThis.fetch = real; }
});

test("the desk server signs with WAYBILL_RELEASE_KEY when it is set, and publishes only the public half", async () => {
  const k = await crypto.subtle.exportKey("jwk", (await newKeys()).privateKey);
  const kid = spawn("node", [path.join(here, "../scripts/serve.mjs"), "desk"], { env: { ...process.env, WAYBILL_RELEASE_KEY: JSON.stringify(k) }, stdio: "ignore" });
  try {
    let pub; for (let i = 0; i < 80 && !pub; i++) { try { pub = await (await fetch(SITES.desk.origin + "/api/release-key")).json(); } catch { await new Promise(r => setTimeout(r, 100)); } }
    assert.equal(pub.x, k.x); assert.equal(pub.y, k.y); assert.equal(pub.d, undefined);
  } finally { await new Promise(r => { kid.once("exit", r); kid.kill(); }); }
});

test("no release without a booking the warehouse itself confirms, for this load, carrier, truck and desk", async () => {
  const w = await world();
  try {
    const reason = async bookingId => (await w.call("release", { loadId: "L-4471", dot: "9900002", bookingId })).reasons?.[0];
    assert.equal(await reason(undefined), "the warehouse has no booking with that id");
    const good = await w.book(), [body, sig] = good.split(".");
    const t = JSON.parse(Buffer.from(body, "base64url").toString());
    assert.equal(await reason(Buffer.from(JSON.stringify({ ...t, at: "14:30" })).toString("base64url") + "." + sig), "the warehouse has no booking with that id");
    assert.equal(await reason(await w.book({ truck: "HF-07" })), "the warehouse booking is for Prairie Fern Transport LLC, truck HF-07");
    assert.equal(await reason(await w.book({ to: "https://other-desk.example" })), "the warehouse booking was made for another desk");
    const ok = await w.call("release", { loadId: "L-4471", dot: "9900002", bookingId: good });
    assert.equal(ok.released, true); assert.equal(ok.claims.slot, "12:00");
    const bad = await (await fetch(SITES.warehouse.origin + "/api/move", { method: "POST", body: JSON.stringify({ loadId: "L-4471", at: "09:00", carrier: "x", truck: "y" }) })).json();
    assert.equal(bad.ok, false);
  } finally { await w.stop(); }
});

test("an acceptance counts only when the carrier's own site confirms it, for this code, load, truck and desk", async () => {
  const w = await world();
  try {
    const r = await w.call("release", { loadId: "L-4471", dot: "9900002" });
    assert.equal((await w.accept(r, { truck: "HF-07" })).accepted, false);
    assert.equal((await w.accept(r, { to: "https://other-desk.example" })).accepted, false);
    assert.equal((await w.accept(r, { code: "AAAA-BBBB" })).accepted, false);
    assert.equal((await w.call("accept", { code: r.code, acceptanceId: "forged.id" })).accepted, false);
    // an acceptance signed by another carrier's site (Harborline) is not Prairie Fern's
    const other = await signWith("another carrier's secret", { kind: "acceptance", code: r.code, loadId: "L-4471", truck: "PF-212", to: SITES.desk.origin });
    assert.equal((await w.call("accept", { code: r.code, acceptanceId: other })).accepted, false);
    // a carrier signs only for a truck it offered on that load
    const post = body => fetch(SITES.harborline.origin + "/api/accept", { method: "POST", body: JSON.stringify({ code: r.code, loadId: "L-4471", truck: "HF-88", to: SITES.desk.origin, ...body }) }).then(x => x.json());
    assert.equal((await post({})).ok, true); assert.equal((await post({ truck: "PF-212" })).ok, false); assert.equal((await post({ loadId: "constructor" })).ok, false);
    assert.match((await w.call("admit", { code: r.code, truck: "PF-212" })).reason, /hasn't accepted/);
    assert.equal((await w.accept(r)).accepted, true);
    assert.equal((await w.call("admit", { code: r.code, truck: "PF-212" })).admit, true);
  } finally { await w.stop(); }
});

test("the server signs only the price and time the visitor approved", async () => {
  const w = await world(), ask = over => w.call("release", { loadId: "L-4471", dot: "9900002", priceUsd: 1480, arrivesAt: "11:40", ...over });
  try {
    assert.equal((await ask({})).released, true);
    for (const over of [{ priceUsd: 1350 }, { arrivesAt: "09:00" }, { priceUsd: "1480" }]) { const r = await ask(over); assert.equal(r.released, false, JSON.stringify(over)); assert.match(r.reasons[0], /now quotes \$1480 by 11:40/); }
  } finally { await w.stop(); }
});

test("a newer release signed in the middle of a dock check still voids the older one", async () => {
  const w = await world();
  try {
    const old = await w.call("release", { loadId: "L-4471", dot: "9900002" }); await w.accept(old);
    const real = w.store.use; w.store.use = async (...a) => { w.store.use = real; await w.call("release", { loadId: "L-4471", dot: "9900002" }); return real(...a); };
    const r = await w.call("admit", { code: old.code, truck: "PF-212" });
    assert.equal(r.admit, false); assert.match(r.reason, /replaced by a newer release/);
  } finally { await w.stop(); }
});

test("a visitor's limit covers their whole IPv6 network, not one address", () => {
  assert.equal(networkOf("203.0.113.7"), "203.0.113.7");
  assert.equal(networkOf("2001:db8:1:2:aaaa::1"), networkOf("2001:0db8:1:2::ffff")); assert.equal(networkOf("2001:db8::1"), networkOf("2001:db8:0:0:9:9:9:9"));
  assert.notEqual(networkOf("2001:db8:1:2::1"), networkOf("2001:db8:1:3::1"));
});
