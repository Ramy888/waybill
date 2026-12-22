// The desk page in headless Chrome, with no AI: the real gate.js, bridges, carrier servers and release server.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { CdpClient } from "../../vendor/agentic-web/tests/linking/chrome/cdp_client.mjs";
import { ChromeLauncher } from "../../vendor/agentic-web/tests/linking/chrome/chrome_launcher.mjs";
import { LinkCallRun } from "../../vendor/agentic-web/tests/linking/chrome/link_call_run.mjs";
import { SITES } from "../src/world.mjs";

const here = import.meta.dirname, MARKER = "sk-waybill-marker-7731";
async function withDesk(env, down, fn) {
  const tmp = mkdtempSync(path.join(tmpdir(), "waybill-test-")), reqLog = path.join(tmp, "requests.jsonl");
  const up = Object.keys(SITES).filter(k => !down.includes(k));
  const kids = up.map(k => spawn("node", [path.join(here, "../scripts/serve.mjs"), k], { env: { ...process.env, ...env, WAYBILL_REQUEST_LOG: reqLog }, stdio: "ignore" }));
  const chrome = new ChromeLauncher(ChromeLauncher.locate(null), 9334, path.join(tmp, "profile"), path.join(tmp, "chrome.log"));
  let client, run;
  try {
    for (const k of up) for (let i = 0; i < 80; i++) { try { if ((await fetch(SITES[k].origin + "/")).ok) break; } catch {} await CdpClient.sleep(100); }
    await chrome.start(); client = await CdpClient.connect(9334); run = new LinkCallRun(client, MARKER);
    await run.open(SITES.desk.origin + "/");
    for (let i = 0; i < 100 && await run.evaluate("!window.__nsweb?.engine?.onConsent"); i++) await CdpClient.sleep(100);
    return await fn(run, reqLog);
  } finally {
    try { await run?.close(); } catch {} try { client?.close(); } catch {} await chrome.stop().catch(() => {});
    await Promise.all(kids.map(c => new Promise(r => { c.once("exit", r); c.kill(); })));
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
// Runs an async page expression and waits for its JSON result.
async function wait(run, expr, ms = 30e3) {
  await run.evaluate(`window.__t = null; Promise.resolve().then(async () => ${expr}).then(v => { window.__t = JSON.stringify({ v }); }, e => { window.__t = JSON.stringify({ e: String(e) }); }); 1`);
  for (let i = 0; i < ms / 100; i++) { const t = await run.evaluate("window.__t"); if (t) { const r = JSON.parse(t); if ("e" in r) throw new Error(r.e); return r.v; } await CdpClient.sleep(100); }
  throw new Error("page did not finish: " + expr.slice(0, 60));
}
const gate = run => wait(run, `(window.__nsweb.engine.onConsent = async () => "allow", (await import("/gate.js")).gate("L-4471")).then(r => r.offers)`);
const by = (offers, host) => offers.find(o => o.from === host);
const sleepIn = `new Promise(r => setTimeout(r, 300))`;
const until = (cond, out) => `(async () => { for (let i = 0; i < 100 && !(${cond}); i++) await ${sleepIn}; return ${out}; })()`;

test("whole desk flow: check, approve, driver, dock; the visitor's AI key never reaches our servers", { timeout: 90e3 }, async () => {
  await withDesk({}, [], async (run, reqLog) => {
    await run.applySetup("http://127.0.0.1:8190/mock/v1", "scripted"); // stores the marker key the way a visitor's key is stored
    assert.match(await run.evaluate("JSON.stringify({ ...localStorage, ...sessionStorage })"), new RegExp(MARKER));
    for (let i = 0; i < 100 && await run.evaluate("!window.__nsweb?.engine?.onConsent"); i++) await CdpClient.sleep(100);
    const offers = await gate(run);
    assert.equal(by(offers, "localhost:8181").verdict, "CLEAR"); assert.equal(by(offers, "localhost:8184").verdict, "REFUSED");
    const signed = await wait(run, `(document.querySelector("#decision .solid").click(), ${until(`document.querySelector("#decision h3")?.textContent !== "Release L-4471 to Prairie Fern Transport LLC?"`, `document.querySelector("#decision h3").textContent`)})`);
    assert.equal(signed, "Release signed");
    const driver = await wait(run, `document.querySelector("#driver").innerText`);
    assert.match(driver, /PF-212/); assert.match(driver, /[A-Z2-9]{4}-[A-Z2-9]{4}/);
    const tryIt = label => wait(run, `([...document.querySelectorAll("#tries button")].find(b => b.textContent === ${JSON.stringify(label)}).click(), ${until(`document.querySelector("#gate .what")?.textContent.includes(${JSON.stringify(label)})`, `document.querySelector("#gate").innerText`)})`);
    assert.match(await tryIt("Right code, another truck"), /Stop[\s\S]*for truck PF-212, not HF-07/);
    assert.match(await tryIt("Edited by hand"), /Stop[\s\S]*never issued/);
    assert.match(await tryIt("The real release"), /Open the door/);
    await wait(run, `(document.querySelector("#gate").replaceChildren(), 1)`);
    assert.match(await tryIt("The real release"), /Stop[\s\S]*already used/);
    const log = readFileSync(reqLog, "utf8");
    assert.ok(log.includes("/api/release") && log.includes("/api/admit"), "the release server was called");
    // On loopback hosts only, the sponsor runtime mirrors the key into its own cookie (byok.js canUseByokCookie); a deployed https
    // site never sets it, and our servers never read cookies. Everything else that reaches our servers must be free of the key.
    const withoutLoopbackCookie = r => ({ ...r, headers: { ...r.headers, cookie: (r.headers.cookie || "").split("; ").filter(c => !c.startsWith("nsweb_byok_profiles_v1=")).join("; ") } });
    const leaks = log.trim().split("\n").map(l => withoutLoopbackCookie(JSON.parse(l))).filter(r => JSON.stringify(r).includes(MARKER)).map(r => `${r.site} ${r.url}`);
    assert.deepEqual(leaks, [], "the visitor's AI key reached one of our servers");
  });
});
test("relayed genuine quote refused on origin alone", { timeout: 60e3 }, async () => {
  const o = await withDesk({ IMPOSTOR_MODE: "relay" }, [], gate);
  assert.deepEqual(by(o, "localhost:8184").reasons, ["the offer came from localhost:8184, but this company's own site is [::1]:8183"]);
});
test("a site that never answers is refused and the rest still return", { timeout: 60e3 }, async () => {
  const o = await withDesk({}, ["impostor"], gate);
  assert.equal(by(o, "localhost:8181").verdict, "CLEAR");
  assert.deepEqual(o.filter(x => x.verdict === "REFUSED").map(x => x.reasons), [["did not answer"]]);
});

test("deployed on https, the runtime keeps the key out of cookies", async () => {
  globalThis.location = new URL("https://desk.waybill.example/");
  try {
    const { canUseByokCookie } = await import("../../vendor/agentic-web/skills/agentify-website/runtime/byok.js");
    assert.equal(canUseByokCookie(), false);
  } finally { delete globalThis.location; }
});
