// Starts the local sites, the model router and headless Chrome, runs fn, and stops everything it started, also on Ctrl-C.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { CdpClient } from "../../vendor/agentic-web/tests/linking/chrome/cdp_client.mjs";
import { ChromeLauncher } from "../../vendor/agentic-web/tests/linking/chrome/chrome_launcher.mjs";
const here = import.meta.dirname, HOSTS = { desk: ["127.0.0.1", 8180], prairie: ["localhost", 8181], warehouse: ["localhost", 8182], harborline: ["::1", 8183], impostor: ["localhost", 8184] };
class Launcher extends ChromeLauncher { // also lets the page reach the public federal data host
  flags() { return super.flags().filter(f => !f.startsWith("--proxy-server")).map(f => f.startsWith("--host-resolver-rules") ? f + ", EXCLUDE data.transportation.gov" : f); }
}
// down: sites left off, to test a partner that never answers. log: the router's log file. chromeLog: Chrome's.
export async function harness({ down = [], log, chromeLog, env = {} }, fn) {
  const kids = [], profile = mkdtempSync(path.join(tmpdir(), "waybill-run-")); let chrome, client;
  async function cleanup() { try { client?.close(); } catch {} try { await chrome?.stop(); } catch {} for (const k of kids) k.kill("SIGTERM"); rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, async () => { await cleanup(); process.exit(1); });
  try {
    const up = Object.keys(HOSTS).filter(k => !down.includes(k));
    for (const k of up) kids.push(spawn("node", [path.join(here, "serve.mjs"), k], { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, ...env } }));
    kids.push(spawn("node", [path.join(here, "router.mjs")], { stdio: "inherit", env: { ...process.env, ROUTER_LOG: log } }));
    for (const u of [...up.map(k => `http://${HOSTS[k][0].includes(":") ? `[${HOSTS[k][0]}]` : HOSTS[k][0]}:${HOSTS[k][1]}/`), "http://127.0.0.1:8190/v1/models"]) {
      let ok = false; for (let i = 0; i < 50 && !ok; i++) { try { ok = (await fetch(u)).ok; } catch { await CdpClient.sleep(100); } } if (!ok) throw new Error("not up: " + u);
    }
    chrome = new Launcher(ChromeLauncher.locate(null), 9333, profile, chromeLog); await chrome.start(); client = await CdpClient.connect(9333);
    return await fn(client);
  } finally { await cleanup(); }
}
