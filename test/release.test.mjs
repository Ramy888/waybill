// The desk's release server against the carriers' real servers: it asks for itself, signs once, admits once.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { handleDesk, newKeys, open, sign, allowed, RELEASE_HOURS } from "../src/release.mjs";
import { SITES, REGISTER, DEV_DOMAINS } from "../src/world.mjs";

const here = import.meta.dirname;
async function world(env = {}, devDomains = DEV_DOMAINS) {
  const kids = ["prairie", "harborline", "impostor"].map(k => spawn("node", [path.join(here, "../scripts/serve.mjs"), k], { env: { ...process.env, ...env }, stdio: "ignore" }));
  for (const k of ["prairie", "harborline", "impostor"]) for (let i = 0; i < 80; i++) { try { await fetch(SITES[k].origin + "/agent-manifest.json"); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
  const map = new Map(), cfg = { deskOrigin: SITES.desk.origin, register: REGISTER, devDomains, keys: await newKeys(), store: { get: async k => map.get(k), set: async (k, v) => { map.set(k, v); } } };
  const call = async (route, body, now) => { const r = await handleDesk(new Request("http://desk/api/" + route, { method: "POST", body: JSON.stringify(body) }), cfg, now); return { status: r.status, ...(await r.json()) }; };
  return { cfg, map, call, stop: () => Promise.all(kids.map(c => new Promise(r => { c.once("exit", r); c.kill(); }))) };
}

test("release: signed for the carrier's own truck; admitted once; wrong truck, edits, expiry and replays refused", async () => {
  const w = await world();
  try {
    const r = await w.call("release", { loadId: "L-4471", dot: "9900002" });
    assert.equal(r.released, true, JSON.stringify(r));
    assert.equal(r.claims.truck, "PF-212"); assert.equal(r.claims.carrier, "Prairie Fern Transport LLC");
    assert.deepEqual(await open(w.cfg.keys.publicKey, r.token), r.claims);
    assert.match(r.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    assert.match((await w.call("admit", { code: r.code, truck: "HF-07" })).reason, /for truck PF-212/);
    assert.match((await w.call("admit", { code: "AAAA-BBBB", truck: "PF-212" })).reason, /never issued/);
    assert.match((await w.call("admit", { code: r.code, truck: "PF-212" }, Date.now() + (RELEASE_HOURS + 1) * 3600e3)).reason, /expired/);
    assert.equal((await w.call("admit", { code: r.code.toLowerCase(), truck: " pf-212 " })).admit, true);
    assert.match((await w.call("admit", { code: r.code, truck: "PF-212" })).reason, /already used/);

    // an edited release: new terms, old signature
    const r2 = await w.call("release", { loadId: "L-4471", dot: "9900002" }), [, sig] = r2.token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...r2.claims, truck: "HF-07" })).toString("base64url");
    w.map.set(r2.code, { token: `${forged}.${sig}`, usedAt: null });
    assert.match((await w.call("admit", { code: r2.code, truck: "HF-07" })).reason, /never issued, or it was changed/);
    assert.equal(await open(w.cfg.keys.publicKey, await sign((await newKeys()).privateKey, r2.claims)), null, "another key's signature fails");

    assert.equal((await w.call("release", { loadId: "L-4471", dot: "1234567" })).released, false);
    assert.equal((await w.call("release", { loadId: "L-9999", dot: "9900002" })).released, false);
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
  for (const u of ["http://example.com/", "https://127.0.0.1/", "https://[::1]/", "https://10.0.0.5/", "https://localhost/", "https://carrier.test/", "https://example.com:8443/", "not a url"]) assert.equal(allowed(u), false, u);
  assert.equal(allowed("https://prairiefern.com/agent-manifest.json"), true);
  assert.equal(allowed("http://localhost:8181/x", { "prairiefern.test": "http://localhost:8181" }), true);
});

test("bad bodies and methods", async () => {
  const cfg = { keys: await newKeys(), store: { get: async () => null, set: async () => {} }, register: {}, devDomains: {} };
  for (const body of ["null", "[]", "x", "{".repeat(3000)]) assert.equal((await handleDesk(new Request("http://d/api/release", { method: "POST", body }), cfg)).status, 400);
  assert.equal((await handleDesk(new Request("http://d/api/release"), cfg)).status, 405);
  assert.equal((await handleDesk(new Request("http://d/api/release-key"), cfg)).status, 200);
  assert.equal(await handleDesk(new Request("http://d/index.html"), cfg), null);
});
