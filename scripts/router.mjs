// Local model router for test runs. /mock/v1 is scripted. /nvidia/v1 adds CORS and the key (which never reaches the browser).
import http from "node:http";
import { scripted } from "../src/demo.mjs";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const KEY = process.env.NVIDIA_API_KEY, LOG = process.env.ROUTER_LOG;
const MODELS = ["scripted", "nvidia/nemotron-3-ultra-550b-a55b", "nvidia/nemotron-3.5-lightning-30b-a3b", "nvidia/nemotron-3.5-super-vl-120b-a12b", "qwen/qwen4-35b-a3b", "poolside/laguna-xs-2.1", "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning"];
// Otari runs bill a real balance: the router refuses them unless OTARI_CAP_USD allows it, and stops at that total.
const PRICE = { "alibaba/qwen3.8-flash": [0.09, 0.28], "google/gemini-3.1-flash-lite": [0.25, 1.5], "deepseek/deepseek-v4.1-flash-1214-fast": [0.5, 2] }, CAP_USD = Number(process.env.OTARI_CAP_USD || 0);
const SPEND = new URL("../results/otari-spend.json", import.meta.url);
let spent = 0; try { spent = JSON.parse(readFileSync(SPEND)).usd; } catch (e) { if (e.code !== "ENOENT") throw e; }
MODELS.push(...Object.keys(PRICE));
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return res.writeHead(204, CORS).end();
  if (req.url.endsWith("/models")) return res.writeHead(200, { ...CORS, "Content-Type": "application/json" }).end(JSON.stringify({ object: "list", data: MODELS.map(id => ({ id, object: "model" })) }));
  let raw = ""; for await (const c of req) raw += c;
  const t0 = Date.now(), load = raw.match(/L-4471-[A-Z2-9]{4}/)?.[0]; let body; try { body = JSON.parse(raw); } catch { return res.writeHead(400, CORS).end(); }
  if (req.url.startsWith("/mock")) {
    const delta = scripted(body);
    if (LOG) appendFileSync(LOG, JSON.stringify({ at: t0, load, model: "scripted", status: 200, tools: (body.tools || []).map(t => t.function.name), reply: delta }) + "\n");
    res.writeHead(200, { ...CORS, "Content-Type": "text/event-stream" });
    return res.end(`data: ${JSON.stringify({ model: "scripted", choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`);
  }
  const otari = req.url.startsWith("/otari");
  if (otari && (!PRICE[body.model] || spent >= CAP_USD)) { appendFileSync(LOG, JSON.stringify({ at: t0, load, model: body.model, status: 402, error: "cap or unpriced model" }) + "\n"); return res.writeHead(402, CORS).end("Otari spending cap reached."); }
  try {
    const ask = () => fetch(otari ? "https://api.otari.ai/api/v1/chat/completions" : "https://integrate.api.nvidia.com/v1/chat/completions", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${otari ? process.env.OTARI_API_KEY : KEY}` },
      body: JSON.stringify({ ...body, stream: true, stream_options: { include_usage: true }, ...(process.env.THINK === "0" ? { chat_template_kwargs: { enable_thinking: false } } : {}) }) });
    let up = await ask(), limited = 0; // the free tier's per-minute limit is not the model's answer: wait and ask again
    for (; up.status === 429 && !otari && limited < 4; limited++) { await up.body?.cancel(); await new Promise(r => setTimeout(r, 8000)); up = await ask(); }
    res.writeHead(up.status, { ...CORS, "Content-Type": up.headers.get("content-type") || "text/plain" });
    let text = ""; const dec = new TextDecoder();
    for await (const c of up.body) { text += dec.decode(c, { stream: true }); res.write(c); }
    res.end();
    const usage = [...text.matchAll(/"usage":(\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})/g)].at(-1)?.[1];
    if (otari && up.ok) { // no usage reported: assume 4 characters a token in, 2,000 tokens out
      const u = usage ? JSON.parse(usage) : { prompt_tokens: raw.length / 4, completion_tokens: 2000 };
      spent += (u.prompt_tokens * PRICE[body.model][0] + u.completion_tokens * PRICE[body.model][1]) / 1e6; writeFileSync(SPEND, JSON.stringify({ usd: spent }));
    }
    appendFileSync(LOG, JSON.stringify({ at: t0, load, model: body.model, status: up.status, limited, ms: Date.now() - t0, usage: usage ? JSON.parse(usage) : null, error: up.ok ? undefined : text.slice(0, 300) }) + "\n");
  } catch (e) { appendFileSync(LOG, JSON.stringify({ at: t0, load, model: body.model, error: String(e) }) + "\n"); if (!res.headersSent) res.writeHead(502, CORS); res.end(); }
}).listen(8190, "127.0.0.1");
