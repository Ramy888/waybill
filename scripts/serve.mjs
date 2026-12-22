// Serves one built site: the sponsor's static server on a private port (for its exact headers),
// in front of it this site's own /api for carriers. Usage: node scripts/serve.mjs <site>
import { spawn } from "node:child_process";
import http from "node:http";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { handleApi } from "../src/api.mjs";
import { SITES, carriers } from "../src/world.mjs";

const here = import.meta.dirname, site = process.argv[2], { hostname, port } = new URL(SITES[site].origin);
const host = hostname.replace(/^\[|\]$/g, ""), listen = host === "localhost" ? "127.0.0.1" : host, inner = Number(port) + 1000;
const kid = spawn("node", [path.join(here, "../../vendor/agentic-web/skills/agentify-website/scripts/serve_site.mjs"), path.join(here, "../dist", site), "--host", listen, "--port", String(inner)], { stdio: ["ignore", "ignore", "inherit"] });
const stop = () => { kid.kill(); process.exit(0); };
process.on("SIGTERM", stop); process.on("SIGINT", stop); process.on("exit", () => kid.kill());

// The signing secret comes from the environment, or is made fresh for this run; it is never written to disk.
const c = carriers(process.env)[site], cfg = c && { ...c, secret: process.env[`WAYBILL_SECRET_${site.toUpperCase()}`] || randomBytes(32).toString("hex") };

http.createServer(async (req, res) => {
  if (cfg && req.url.startsWith("/api/")) try {
    const chunks = []; for await (const ch of req) chunks.push(ch);
    const r = await handleApi(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, body: req.method === "POST" ? Buffer.concat(chunks) : undefined }), cfg);
    res.writeHead(r.status, Object.fromEntries(r.headers)); return res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { console.error(e); if (!res.headersSent) res.writeHead(500); return res.end("server error"); }
  const up = http.request({ host: listen, port: inner, path: req.url, method: req.method, headers: req.headers }, u => { res.writeHead(u.statusCode, u.headers); u.pipe(res); });
  up.on("error", () => { res.writeHead(502).end("site server not ready"); });
  req.pipe(up);
}).listen(Number(port), listen);
