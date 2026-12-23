// Deploys the five sites as five Cloudflare Workers.
//   WAYBILL_DOMAIN=<account subdomain>.workers.dev CLOUDFLARE_ACCOUNT_ID=<id> node scripts/deploy.mjs [site ...]
// A site's signing key is made here once, sent straight to Cloudflare, and never printed or written to disk.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { SITES } from "../src/world.mjs";

const { WAYBILL_DOMAIN, CLOUDFLARE_ACCOUNT_ID } = process.env, root = path.join(import.meta.dirname, "..");
if (!WAYBILL_DOMAIN || !CLOUDFLARE_ACCOUNT_ID) { console.error("Set WAYBILL_DOMAIN and CLOUDFLARE_ACCOUNT_ID."); process.exit(2); }
const only = process.argv.slice(2), WRANGLER = "wrangler@4.177.0";
const wrangler = (args, input) => execFileSync("npx", ["--yes", WRANGLER, ...args], { cwd: root, encoding: "utf8", input, stdio: ["pipe", "pipe", "inherit"] });
async function newKey(site) {
  if (site !== "desk") return randomBytes(32).toString("hex");
  const { privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return JSON.stringify(await crypto.subtle.exportKey("jwk", privateKey));
}
execFileSync("node", ["build.mjs"], { cwd: root, stdio: "inherit" });
for (const site of only.length ? only : Object.keys(SITES)) {
  const config = ["--config", `dist-live/${site}.json`];
  wrangler(["deploy", ...config]);
  if (!JSON.parse(wrangler(["secret", "list", ...config])).some(s => s.name === "SIGNING_KEY")) wrangler(["secret", "put", "SIGNING_KEY", ...config], await newKey(site));
  console.log(`${site}: ${SITES[site].origin}`);
}
