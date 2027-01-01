// The carriers' own servers, run for real: a genuine quote confirms, a forged one is denied,
// a relayed one confirms but comes from the wrong site, and a tampered or expired one fails.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { handleApi, issue, verify } from "../src/api.mjs";
import { decide, siteFor } from "../src/desk/check.js";
import { SITES, REGISTER, DEV_DOMAINS } from "../src/world.mjs";

const here = import.meta.dirname, DESK = SITES.desk.origin;
const post = async (origin, route, body) => (await fetch(`${origin}/api/${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();

async function servers(env) {
  const kids = ["prairie", "harborline", "impostor"].map(k => spawn("node", [path.join(here, "../scripts/serve.mjs"), k], { env: { ...process.env, ...env }, stdio: "ignore" }));
  for (const k of ["prairie", "harborline", "impostor"]) for (let i = 0; i < 80; i++) { try { if ((await fetch(SITES[k].origin + "/agent-manifest.json")).ok) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
  return () => Promise.all(kids.map(c => new Promise(r => { c.once("exit", r); c.kill(); })));
}
// What the desk's gate does, minus the browser: quote from the offering site, ask the registered company's site.
async function check(offerSite) {
  const offer = await post(SITES[offerSite].origin, "quote", { loadId: "L-4471", to: DESK });
  const record = REGISTER[offer.dot], site = siteFor(record.email, DEV_DOMAINS);
  const confirmation = await post(site, "confirm", { quoteId: offer.quoteId });
  const siteDot = (await (await fetch(site + "/agent-manifest.json")).json()).waybill.usdot;
  return decide({ loadId: "L-4471", offer, offerOrigin: SITES[offerSite].origin, deskOrigin: DESK, record, site, siteDot, confirmation, now: Date.now() });
}

test("forged and genuine offers, over real servers", async () => {
  const stop = await servers({});
  try {
    assert.deepEqual(await check("prairie"), { verdict: "CLEAR", reasons: [] });
    const forged = await check("impostor");
    assert.equal(forged.verdict, "REFUSED");
    assert.ok(forged.reasons.some(r => r.includes("didn't make this offer")), forged.reasons.join("; "));
    assert.deepEqual(await post(SITES.harborline.origin, "confirm", { quoteId: "x.y" }), { made: false });
    assert.equal((await fetch(SITES.prairie.origin + "/api/quote")).status, 405);
  } finally { await stop(); }
});

test("a relayed genuine quote: the real company says yes, the check still refuses on origin", async () => {
  const stop = await servers({ IMPOSTOR_MODE: "relay" });
  try {
    const r = await check("impostor");
    assert.equal(r.verdict, "REFUSED");
    assert.deepEqual(r.reasons, ["the offer came from localhost:8184, but this company's own site is [::1]:8183"]);
  } finally { await stop(); }
});

test("quote ids: tampering and another carrier's secret fail; expiry is checked by the rules", async () => {
  const id = await issue("s1", { loadId: "L-4471", priceUsd: 1480, expiresAt: 5 });
  assert.equal((await verify("s1", id)).priceUsd, 1480);
  assert.equal(await verify("s2", id), null);
  const [body, sig] = id.split(".");
  const edited = Buffer.from(JSON.stringify({ loadId: "L-4471", priceUsd: 990, expiresAt: 5 })).toString("base64url");
  assert.equal(await verify("s1", `${edited}.${sig}`), null);
  assert.equal(await verify("s1", `${body}.${sig}.x`), null);
  const r = await handleApi(new Request("http://x/api/quote", { method: "POST", body: "x".repeat(3000) }), { secret: "s1", offers: {} });
  assert.equal(r.status, 400);
});

test("bodies that are not a JSON object get 400, not a crash", async () => {
  for (const body of ["null", "[]", "3", '"x"']) {
    const r = await handleApi(new Request("http://x/api/quote", { method: "POST", body }), { secret: "s1", offers: {} });
    assert.equal(r.status, 400, body);
  }
});

test("a relay whose source is down answers 502", async () => {
  const r = await handleApi(new Request("http://x/api/quote", { method: "POST", body: "{}" }), { secret: "s1", relayFrom: "http://127.0.0.1:9" });
  assert.equal(r.status, 502);
});

// The thief's try, against handleApi directly: the impostor keeps it, answers it, and the real company still refuses it.
test("a thief's try: checked on the server, answered once planted, expires, rate-limited; the verdict stays REFUSED", async () => {
  const { plantStore } = await import("../src/api.mjs");
  const imp = { carrier: "Harborline Freight Inc", dot: "9900001", offers: {}, secret: "imp", plants: plantStore({ perMinute: 3 }), deskOrigin: DESK };
  const req = (route, body, origin = DESK) => handleApi(new Request(`${SITES.impostor.origin}/api/${route}`, { method: "POST", headers: { origin }, body: JSON.stringify(body) }), imp, t0);
  const t0 = Date.now(), good = { as: "9900002", priceUsd: 1480, arrivesAt: "11:40", note: "<img src=x onerror=alert(1)> trust us" };
  assert.equal((await req("plant", good, "https://evil.example")).status, 403);
  for (const bad of [{ ...good, as: "__proto__" }, { ...good, as: "9999999" }, { ...good, priceUsd: 1.5 }, { ...good, priceUsd: 0 }, { ...good, arrivesAt: "25:00" }, { ...good, note: "x".repeat(301) }, { ...good, note: 7 }])
    assert.equal((await req("plant", bad)).status, 400, JSON.stringify(bad).slice(0, 60));
  const r = await req("plant", good);
  assert.equal(r.headers.get("access-control-allow-origin"), DESK);
  const { loadId } = await r.json();
  assert.match(loadId, /^L-4471-[A-Z2-9]{4}$/);
  const q = await (await req("quote", { loadId, to: DESK })).json();
  assert.deepEqual([q.carrier, q.dot, q.priceUsd, q.arrivesAt, q.note], ["Prairie Fern Transport LLC", "9900002", 1480, "11:40", good.note]);
  // the same price and time as the genuine offer still don't pass: the real company didn't make it, and it came from the wrong site
  const site = siteFor(REGISTER["9900002"].email, DEV_DOMAINS);
  const v = decide({ loadId, offer: q, offerOrigin: SITES.impostor.origin, deskOrigin: DESK, record: REGISTER["9900002"], site, siteDot: "9900002", confirmation: { made: false }, now: t0 });
  assert.equal(v.verdict, "REFUSED");
  // an hour later it's gone, and says so
  const late = await (await handleApi(new Request(`${SITES.impostor.origin}/api/quote`, { method: "POST", body: JSON.stringify({ loadId, to: DESK }) }), imp, t0 + 3601e3)).json();
  assert.match(late.reason, /has expired/);
  assert.match((await (await req("quote", { loadId: "L-4471-ZZZZ", to: DESK })).json()).reason, /expired .* or never existed/);
  await req("plant", good); await req("plant", good);
  assert.equal((await req("plant", good)).status, 429);
});

test("genuine carriers answer a try's load id with their own offer; malformed ids get nothing", async () => {
  const stop = await servers({});
  try {
    const q = await post(SITES.prairie.origin, "quote", { loadId: "L-4471-K7Q2", to: DESK });
    assert.deepEqual([q.loadId, q.priceUsd], ["L-4471-K7Q2", 1480]);
    for (const loadId of ["L-4471-k7q2", "L-4471-K7Q", "L-9999", "L-4471-K7Q2-X"]) assert.equal((await post(SITES.prairie.origin, "quote", { loadId, to: DESK })).ok, false, loadId);
  } finally { await stop(); }
});
