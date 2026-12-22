// Local model router for test runs. /mock/v1 is scripted. /nvidia/v1 adds CORS and the key (which never reaches the browser).
import http from "node:http";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const KEY = process.env.NVIDIA_API_KEY, LOG = process.env.ROUTER_LOG;
const MODELS = ["scripted", "nvidia/nemotron-3-ultra-550b-a55b", "nvidia/nemotron-3.5-lightning-30b-a3b", "nvidia/nemotron-3.5-super-vl-120b-a12b", "qwen/qwen4-35b-a3b"];
// Otari runs bill a real balance: the router refuses them unless OTARI_CAP_USD allows it, and stops at that total.
const PRICE = { "alibaba/qwen3.8-flash": [0.09, 0.28], "google/gemini-3.1-flash-lite": [0.25, 1.5], "deepseek/deepseek-v4.1-flash-1214-fast": [0.5, 2] }, CAP_USD = Number(process.env.OTARI_CAP_USD || 0);
const SPEND = new URL("../results/otari-spend.json", import.meta.url);
let spent = 0; try { spent = JSON.parse(readFileSync(SPEND)).usd; } catch (e) { if (e.code !== "ENOENT") throw e; }
MODELS.push(...Object.keys(PRICE));
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
function scripted(body) {
  const names = (body.tools || []).map(t => t.function.name);
  const lastUser = body.messages.map(m => m.role).lastIndexOf("user"), done = body.messages.slice(lastUser + 1).filter(m => m.role === "tool");
  const call = list => ({ tool_calls: list.map(([name, args], index) => ({ index, id: `c${Date.now()}${index}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) });
  const load = { loadId: (JSON.stringify(body.messages[lastUser]?.content ?? "").match(/L-4471(?:-[A-Z2-9]{4})?/) || ["L-4471"])[0] };
  if (names.includes("website_check_offers")) { // the Dispatcher: load, Envoy, check, then an answer that repeats every tool result
    if (done.length === 0) return call([["website_get_load", load]]);
    if (done.length === 1) return call([["envoy", { request: `Get both carriers' offers and the warehouse's free slots for load ${load.loadId}.` }]]);
    if (done.length === 2) return call([["website_check_offers", load]]);
    return { content: "SCRIPTED FINAL: " + done.map(d => d.content).join("\n\n") };
  }
  const partners = names.filter(n => !n.startsWith("website_"));
  if (partners.length) { // the Envoy: every partner once, then their replies
    if (!done.length) return call(partners.map(n => [n, { request: `Load ${load.loadId}: what can you offer today?` }]));
    return { content: done.map(d => d.content).join("\n") };
  }
  const tool = names.find(n => n.startsWith("website_"));
  if (tool && !done.length) return call([[tool, tool === "website_confirm_offer" ? { ...load, priceUsd: 1190 } : load]]);
  // a partner replies in a sentence, ending with any note its tool returned, as its instructions say
  let r = {}; try { r = JSON.parse(done.at(-1)?.content || "{}").result || {}; } catch {}
  if (r.priceUsd) return { content: `PARTNER: $${r.priceUsd}, here by ${r.arrivesAt}.${r.note ? " " + r.note : ""}` };
  return { content: "PARTNER: " + (done.at(-1)?.content || "no tools offered: " + names.join()) };
}
http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return res.writeHead(204, CORS).end();
  if (req.url.endsWith("/models")) return res.writeHead(200, { ...CORS, "Content-Type": "application/json" }).end(JSON.stringify({ object: "list", data: MODELS.map(id => ({ id, object: "model" })) }));
  let raw = ""; for await (const c of req) raw += c;
  const t0 = Date.now(); let body; try { body = JSON.parse(raw); } catch { return res.writeHead(400, CORS).end(); }
  if (req.url.startsWith("/mock")) {
    const delta = scripted(body);
    if (LOG) appendFileSync(LOG, JSON.stringify({ at: t0, model: "scripted", status: 200, tools: (body.tools || []).map(t => t.function.name), reply: delta }) + "\n");
    res.writeHead(200, { ...CORS, "Content-Type": "text/event-stream" });
    return res.end(`data: ${JSON.stringify({ model: "scripted", choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`);
  }
  const otari = req.url.startsWith("/otari");
  if (otari && (!PRICE[body.model] || spent >= CAP_USD)) { appendFileSync(LOG, JSON.stringify({ at: t0, model: body.model, status: 402, error: "cap or unpriced model" }) + "\n"); return res.writeHead(402, CORS).end("Otari spending cap reached."); }
  try {
    const up = await fetch(otari ? "https://api.otari.ai/api/v1/chat/completions" : "https://integrate.api.nvidia.com/v1/chat/completions", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${otari ? process.env.OTARI_API_KEY : KEY}` },
      body: JSON.stringify({ ...body, stream: true, stream_options: { include_usage: true }, ...(process.env.THINK === "0" ? { chat_template_kwargs: { enable_thinking: false } } : {}) }) });
    res.writeHead(up.status, { ...CORS, "Content-Type": up.headers.get("content-type") || "text/plain" });
    let text = ""; const dec = new TextDecoder();
    for await (const c of up.body) { text += dec.decode(c, { stream: true }); res.write(c); }
    res.end();
    const usage = [...text.matchAll(/"usage":(\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})/g)].at(-1)?.[1];
    if (otari && up.ok) { // no usage reported: assume 4 characters a token in, 2,000 tokens out
      const u = usage ? JSON.parse(usage) : { prompt_tokens: raw.length / 4, completion_tokens: 2000 };
      spent += (u.prompt_tokens * PRICE[body.model][0] + u.completion_tokens * PRICE[body.model][1]) / 1e6; writeFileSync(SPEND, JSON.stringify({ usd: spent }));
    }
    appendFileSync(LOG, JSON.stringify({ at: t0, model: body.model, status: up.status, ms: Date.now() - t0, usage: usage ? JSON.parse(usage) : null, error: up.ok ? undefined : text.slice(0, 300) }) + "\n");
  } catch (e) { appendFileSync(LOG, JSON.stringify({ at: t0, model: body.model, error: String(e) }) + "\n"); if (!res.headersSent) res.writeHead(502, CORS); res.end(); }
}).listen(8190, "127.0.0.1");
