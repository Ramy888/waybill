// Serves one built site: the sponsor's static server on a private port (for its exact headers),
// in front of it this site's own /api for carriers. Usage: node scripts/serve.mjs <site>
import { spawn } from "node:child_process";
import http from "node:http";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { appendFileSync } from "node:fs";
import { handleApi, handleWarehouse, plantStore } from "../src/api.mjs";
import { handleDemo } from "../src/demo.mjs";
import { handleDesk, newKeys, memoryStore } from "../src/release.mjs";
import { SITES, REGISTER, DEV_DOMAINS, LOADS, WAREHOUSE, SLOTS, carriers } from "../src/world.mjs";
import { siteFor } from "../src/desk/check.js";

const here = import.meta.dirname, site = process.argv[2], { hostname, port } = new URL(SITES[site].origin);
const host = hostname.replace(/^\[|\]$/g, ""), listen = host === "localhost" ? "127.0.0.1" : host, inner = Number(port) + 1000;
const kid = spawn("node", [path.join(here, "../../vendor/agentic-web/skills/agentify-website/scripts/serve_site.mjs"), path.join(here, "../dist", site), "--host", listen, "--port", String(inner)], { stdio: ["ignore", "ignore", "inherit"] });
const stop = () => { kid.kill(); process.exit(0); };
process.on("SIGTERM", stop); process.on("SIGINT", stop); process.on("exit", () => kid.kill());

// The signing secret comes from the environment, or is made fresh for this run; it is never written to disk.
const c = carriers(process.env)[site], cfg = c && { ...c, secret: process.env[`WAYBILL_SECRET_${site.toUpperCase()}`] || randomBytes(32).toString("hex"),
  ...(site === "impostor" ? { plants: plantStore(), deskOrigin: SITES.desk.origin } : {}) };
// The desk's release key: WAYBILL_RELEASE_KEY (a private JWK) or a fresh pair for this run. Releases live in memory here.
async function deskKeys() {
  const jwk = process.env.WAYBILL_RELEASE_KEY && JSON.parse(process.env.WAYBILL_RELEASE_KEY);
  if (!jwk) return newKeys();
  const alg = { name: "ECDSA", namedCurve: "P-256" }, { d, ...pub } = jwk;
  return { privateKey: await crypto.subtle.importKey("jwk", jwk, alg, false, ["sign"]), publicKey: await crypto.subtle.importKey("jwk", { ...pub, key_ops: ["verify"] }, alg, true, ["verify"]) };
}
const desk = site === "desk" && { deskOrigin: SITES.desk.origin, register: REGISTER, devDomains: DEV_DOMAINS, loads: LOADS, warehouse: siteFor(WAREHOUSE.email, DEV_DOMAINS), keys: await deskKeys(), store: memoryStore() };
const wh = site === "warehouse" && { secret: process.env.WAYBILL_SECRET_WAREHOUSE || randomBytes(32).toString("hex"), slots: SLOTS, loads: LOADS };
const handler = desk ? async r => (await handleDemo(r)) ?? handleDesk(r, desk) : cfg ? r => handleApi(r, cfg) : wh ? r => handleWarehouse(r, wh) : null;
// WAYBILL_REQUEST_LOG records every request the desk's server gets, for the test that the visitor's AI key never arrives.
const logReq = (req, body) => process.env.WAYBILL_REQUEST_LOG && appendFileSync(process.env.WAYBILL_REQUEST_LOG, JSON.stringify({ site, url: req.url, headers: req.headers, body: body?.toString() }) + "\n");

http.createServer(async (req, res) => {
  if (handler && req.url.startsWith("/api/")) try {
    const chunks = []; for await (const ch of req) chunks.push(ch);
    logReq(req, Buffer.concat(chunks));
    const r = await handler(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers.origin ? { origin: req.headers.origin } : {}, body: req.method === "POST" ? Buffer.concat(chunks) : undefined }));
    res.writeHead(r.status, Object.fromEntries(r.headers)); return res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { console.error(e); if (!res.headersSent) res.writeHead(500); return res.end("server error"); }
  logReq(req);
  const up = http.request({ host: listen, port: inner, path: req.url, method: req.method, headers: req.headers }, u => { res.writeHead(u.statusCode, u.headers); u.pipe(res); });
  up.on("error", () => { res.writeHead(502).end("site server not ready"); });
  req.pipe(up);
}).listen(Number(port), listen);
