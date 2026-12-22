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
  for (const k of ["prairie", "harborline", "impostor"]) for (let i = 0; i < 80; i++) { try { await fetch(SITES[k].origin + "/agent-manifest.json"); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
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
