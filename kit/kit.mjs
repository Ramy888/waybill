// A carrier's own "is this you?" site.
//   node kit/kit.mjs dev                 build it from kit/carrier.json and run it on this computer, http://localhost:8790
//   node kit/kit.mjs ask <site> [load]   ask a running site the questions a shipper's desk asks
//   node kit/kit.mjs deploy              build it and put it on your Cloudflare account
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { issue } from "../src/api.mjs";
import { validDot } from "../src/desk/federal.js";
import { confirmAction, esc, module_, partnerAgent, quoteAction, writeSite } from "../src/site.mjs";

const HERE = import.meta.dirname, OUT = path.join(HERE, "dist"), PORT = 8790, WRANGLER = "wrangler@4.177.0", NET = "carrier";
const LOAD = { loadId: { type: "string", maxLength: 40, description: "The shipper's load id, such as L-1001." } };

// Everything a carrier can get wrong in carrier.json, said in words. The DOT number becomes text: the check compares text.
export function readCarrier(c) {
  const usdot = String(c.usdot ?? "").trim(), legalName = String(c.legalName ?? "").trim(), offers = c.offers ?? {}, bad = m => { throw new Error("carrier.json: " + m); };
  if (!legalName || legalName.length > 120) bad("legalName must be the name on your federal record");
  if (!validDot(usdot)) bad("usdot must be your USDOT number, digits only");
  for (const [id, o] of Object.entries(offers)) {
    if (!/^[\w-]{1,40}$/.test(id)) bad(`load id "${id}" may only have letters, digits, - and _ (at most 40)`);
    if (!Number.isInteger(o?.priceUsd) || o.priceUsd < 1) bad(`${id}: priceUsd must be a whole number of dollars`);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(o.arrivesAt)) bad(`${id}: arrivesAt must be a time such as 14:15`);
    if (!/^[A-Za-z0-9-]{1,12}$/.test(o.truck)) bad(`${id}: truck must be the plate or unit number (at most 12 letters, digits or -)`);
  }
  return { legalName, usdot, offers };
}

export function buildKit(carrier, out = OUT) {
  const c = readCarrier(carrier), actions = [quoteAction(LOAD), confirmAction];
  const page = readFileSync(path.join(HERE, "index.html"), "utf8").replaceAll("{{name}}", () => esc(c.legalName)).replaceAll("{{usdot}}", c.usdot);
  writeSite({ dir: path.join(out, "site"), net: NET, label: c.legalName, agents: partnerAgent(`${c.legalName}, a truckload carrier`, "website_quote_load").map(a => ({ ...a, name: `${NET}_assistant` })),
    queries: [`What is your offer for load ${Object.keys(c.offers)[0] ?? "L-1001"}?`], tags: ["freight"], page,
    files: { "partner.css": readFileSync(path.join(HERE, "../src/partner/partner.css"), "utf8") },
    actions: module_(actions, false), bridge: module_(actions, true), names: ["quote_load"], usdot: c.usdot });
  const slug = c.legalName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 50).replace(/^-|-$/g, "");
  const worker = path.relative(out, path.join(HERE, "worker.mjs"));
  writeFileSync(path.join(out, "wrangler.json"), JSON.stringify({ name: slug || `usdot-${c.usdot}`, main: worker, compatibility_date: "2026-12-22", workers_dev: true, preview_urls: false,
    define: { "process.env.WAYBILL_DOMAIN": '""' }, vars: { CARRIER: c }, assets: { directory: "./site", binding: "ASSETS", html_handling: "none", run_worker_first: ["/", "/api/*"] },
    observability: { enabled: true, logs: { enabled: true, invocation_logs: false } } }, null, 2));
  return c;
}

const TIMEOUT = 10e3, get = async (site, route, init) => (await fetch(new URL(route, site), { ...init, redirect: "error", signal: AbortSignal.timeout(TIMEOUT) })).json();
const post = (site, route, body) => get(site, route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// What a shipper's desk asks, and one thing a thief would try. Returns true when every answer is right.
export async function askSite(site, loadId, say = console.log) {
  const to = "https://shipper.example", dot = (await get(site, "/agent-manifest.json")).waybill?.usdot, q = await post(site, "/api/quote", { loadId, to });
  say(`USDOT number this site says it holds: ${dot ?? "none"}`);
  if (!q.quoteId) { say(`Offer on load ${loadId}: none (${q.reason ?? q.error})`); return false; }
  say(`Offer on load ${loadId}: $${q.priceUsd}, there by ${q.arrivesAt}, truck ${q.truck}`);
  const forged = await issue("a thief's own secret", { kind: "quote", loadId, priceUsd: q.priceUsd, arrivesAt: q.arrivesAt, truck: q.truck, to, expiresAt: Date.now() + 60e3 });
  const real = await post(site, "/api/confirm", { quoteId: q.quoteId }), fake = await post(site, "/api/confirm", { quoteId: forged });
  say(`"Is this you?" about that offer: ${real.made ? "Yes, that's ours." : "No."}`);
  say(`"Is this you?" about the same offer signed by someone else: ${fake.made ? "Yes (WRONG)" : "No, we didn't make this offer."}`);
  return typeof dot === "string" && dot === q.dot && real.made === true && fake.made === false;
}

if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) try {
  const [cmd, site, load] = process.argv.slice(2), own = () => JSON.parse(readFileSync(path.join(HERE, "carrier.json"), "utf8"));
  const config = ["--config", path.join(OUT, "wrangler.json")], npx = ["--yes", WRANGLER];
  if (cmd === "ask" && site) {
    const ok = await askSite(site, load ?? Object.keys(readCarrier(own()).offers)[0] ?? "L-1001");
    console.log(ok ? "\nThis site answers \"is this you?\" correctly." : "\nThis site did NOT answer correctly."); process.exitCode = ok ? 0 : 1;
  } else if (cmd === "dev") {
    const c = buildKit(own()); console.log(`${c.legalName} (USDOT ${c.usdot}): http://localhost:${PORT}   Ctrl-C stops it.`);
    // A new key each run: quotes from an earlier run stop being confirmed.
    const kid = spawn("npx", [...npx, "dev", ...config, "--port", String(PORT), "--var", `SIGNING_KEY:${randomBytes(32).toString("hex")}`], { stdio: "inherit" });
    for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => kid.kill("SIGTERM"));
    kid.on("exit", code => process.exit(code ?? 0));
  } else if (cmd === "deploy") {
    buildKit(own());
    const run = (args, input) => execFileSync("npx", [...npx, ...args, ...config], { encoding: "utf8", input, stdio: ["pipe", "pipe", "inherit"] });
    console.log(run(["deploy"]));
    // Made here once and sent straight to Cloudflare: never printed, never written to disk.
    if (!JSON.parse(run(["secret", "list"])).some(s => s.name === "SIGNING_KEY")) run(["secret", "put", "SIGNING_KEY"], randomBytes(32).toString("hex"));
    console.log("Done. Now ask it: node kit/kit.mjs ask <the address above>");
  } else { console.error("Usage: node kit/kit.mjs dev | ask <site> [load] | deploy"); process.exitCode = 2; }
} catch (e) { console.error(e.stderr || e.message); process.exitCode = 1; }
