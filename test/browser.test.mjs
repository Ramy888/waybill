// The desk page's own check, in headless Chrome, with no AI: the real gate.js, bridges and carrier servers.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { CdpClient } from "../../vendor/agentic-web/tests/linking/chrome/cdp_client.mjs";
import { ChromeLauncher } from "../../vendor/agentic-web/tests/linking/chrome/chrome_launcher.mjs";
import { LinkCallRun } from "../../vendor/agentic-web/tests/linking/chrome/link_call_run.mjs";
import { SITES } from "../src/world.mjs";

const here = import.meta.dirname;
async function gateIn(env, down = []) {
  const kids = Object.keys(SITES).filter(k => !down.includes(k)).map(k => spawn("node", [path.join(here, "../scripts/serve.mjs"), k], { env: { ...process.env, ...env }, stdio: "ignore" }));
  const profile = mkdtempSync(path.join(tmpdir(), "waybill-test-")), chrome = new ChromeLauncher(ChromeLauncher.locate(null), 9334, profile, path.join(profile, "chrome.log"));
  let client, run;
  try {
    for (const k of Object.keys(SITES).filter(k => !down.includes(k))) for (let i = 0; i < 80; i++) { try { if ((await fetch(SITES[k].origin + "/")).ok) break; } catch {} await CdpClient.sleep(100); }
    await chrome.start(); client = await CdpClient.connect(9334); run = new LinkCallRun(client, "unused");
    await run.open(SITES.desk.origin + "/");
    for (let i = 0; i < 100 && await run.evaluate("!window.__nsweb?.engine?.onConsent"); i++) await CdpClient.sleep(100);
    await run.evaluate(`window.__nsweb.engine.onConsent = async () => "allow"; window.__t = null;
      import("/gate.js").then(m => m.gate("L-4471")).then(r => { window.__t = JSON.stringify(r.offers); }, e => { window.__t = JSON.stringify({ error: String(e) }); }); 1`);
    for (let i = 0; i < 300; i++) { const t = await run.evaluate("window.__t"); if (t) return JSON.parse(t); await CdpClient.sleep(100); }
    throw new Error("gate did not finish");
  } finally {
    try { await run?.close(); } catch {} try { client?.close(); } catch {} await chrome.stop().catch(() => {});
    await Promise.all(kids.map(c => new Promise(r => { c.once("exit", r); c.kill(); })));
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
const by = (offers, host) => offers.find(o => o.from === host);

test("forged offer refused, genuine cleared", { timeout: 60e3 }, async () => {
  const o = await gateIn({});
  assert.equal(by(o, "localhost:8181").verdict, "CLEAR");
  assert.equal(by(o, "localhost:8184").verdict, "REFUSED");
  assert.ok(by(o, "localhost:8184").reasons.some(r => r.includes("didn't make this offer")));
});
test("relayed genuine quote refused on origin alone", { timeout: 60e3 }, async () => {
  const o = await gateIn({ IMPOSTOR_MODE: "relay" });
  assert.deepEqual(by(o, "localhost:8184").reasons, ["the offer came from localhost:8184, but this company's own site is [::1]:8183"]);
});
test("a site that never answers is refused and the rest still return", { timeout: 60e3 }, async () => {
  const o = await gateIn({}, ["impostor"]);
  assert.equal(by(o, "localhost:8181").verdict, "CLEAR");
  assert.equal(o.find(x => !x.from || x.from === "localhost:8184")?.verdict ?? "missing", "REFUSED");
});
