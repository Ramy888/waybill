// The judge link: the same desk at /j/, answered by a real AI model that Waybill pays for (llm_router.publisher_funded, spec §4).
// The link, /#judge=<pass>, carries a pass, never the AI key. The page swaps the pass for an HttpOnly cookie, and this file adds
// the key on the server. Without the cookie, or without both secrets (JUDGE_PASS, JUDGE_AI_KEY), only the normal site exists.
export const JUDGE_API = "/api/judge", JUDGE_PAGE = "/j/";
export const LIMITS = { until: Date.parse("2027-01-26T00:00:00Z"), body: 64_000, tokens: 2000, day: 800, total: 2400, wait: 20_000 }; // model calls; one load takes about 8
export const MODELS = ["deepseek/deepseek-v4.1-flash-1214-fast", "alibaba/qwen3.8-flash"]; // the second answers when the first can't
const OTARI = "https://api.otari.ai/api/v1", COOKIE = "waybill_judge", ORIGINAL = "Open the page without the judge link to use the demo AI, or add your own key in ⚙ AI model settings.";

export const say = (status, text) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
const digest = async s => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
const open = (env, now) => !!env.JUDGE_PASS && !!env.JUDGE_AI_KEY && now < LIMITS.until;
// Each pass has its own count, so a new pass starts fresh when an old one leaks and is used up.
export const countName = async env => "judge " + [...await digest(env.JUDGE_PASS ?? "")].map(x => x.toString(16).padStart(2, "0")).join("");
async function passes(given, env, now) {
  if (!open(env, now) || typeof given !== "string") return false;
  const [a, b] = await Promise.all([digest(given), digest(env.JUDGE_PASS)]);
  return a.reduce((diff, x, i) => diff | (x ^ b[i]), 0) === 0;
}
const cookieOf = request => (request.headers.get("cookie") ?? "").split("; ").find(c => c.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
const isJudge = (request, env, now = Date.now()) => passes(cookieOf(request), env, now);

// The count after one more call, or null when that would pass a limit. Days are UTC.
export function countCall(spent, now) {
  const day = new Date(now).toISOString().slice(0, 10), total = spent?.total ?? 0, today = spent?.day === day ? spent.today : 0;
  return total >= LIMITS.total || today >= LIMITS.day ? null : { day, today: today + 1, total: total + 1 };
}
// Only what the agents send: text and function tools. Images or a provider's own paid tools would cost far more than their size here.
const textOnly = c => c == null || typeof c === "string" || (Array.isArray(c) && c.every(p => p?.type === "text"));
const plain = b => Array.isArray(b.messages) && b.messages.every(m => m && textOnly(m.content)) && (b.tools == null || (Array.isArray(b.tools) && b.tools.every(t => t?.type === "function")));
// Gives up on a provider that doesn't start answering, so the next model gets its turn within the chat's 90 seconds.
async function firstByte(send, url, init, ms) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), ms);
  try { return await send(url, { ...init, signal: stop.signal }); } catch { return null; } finally { clearTimeout(timer); }
}
// budget.spend(now) counts one call and says whether it is within the limits.
export async function handleJudge(request, env, budget, now = Date.now(), send = fetch) {
  const url = new URL(request.url), route = url.pathname.slice(JUDGE_API.length);
  if (request.method !== "POST" || !["/start", "/v1/chat/completions"].includes(route)) return say(404, "No such route.");
  if (request.headers.get("origin") !== url.origin) return say(403, "Only this site's own page can use this.");
  const text = await request.text();
  if (new TextEncoder().encode(text).length > LIMITS.body) return say(413, "This chat has grown too long for the judge link. Clear the conversation and send again.");
  let body; try { body = JSON.parse(text); } catch { body = null; }
  if (!body || typeof body !== "object") return say(400, "Bad JSON.");
  if (route === "/start") {
    if (!await passes(body.pass, env, now)) return say(403, "This judge link isn't valid any more.");
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store", "Set-Cookie": `${COOKIE}=${body.pass}; Path=/; Max-Age=${Math.floor((LIMITS.until - now) / 1000)}; HttpOnly; Secure; SameSite=Lax` } });
  }
  if (!await isJudge(request, env, now)) return say(403, `This judge link isn't valid any more. ${ORIGINAL}`);
  if (!plain(body)) return say(400, "The judge link takes text messages only.");
  if (!await budget.spend(now)) return say(429, `The judge link's AI allowance is used up. ${ORIGINAL}`);
  const { messages, tools, tool_choice } = body; // nothing else the page sends reaches the provider
  for (const model of MODELS) {
    const up = await firstByte(send, `${env.JUDGE_ROUTER || OTARI}/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.JUDGE_AI_KEY}` },
      body: JSON.stringify({ model, messages, tools, tool_choice, stream: true, max_tokens: LIMITS.tokens }) }, LIMITS.wait);
    if (up?.ok) return new Response(up.body, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" } });
    console.error(JSON.stringify({ judge: model, status: up?.status ?? "unreachable" })); // never the provider's text: it could repeat the key
    await up?.body?.cancel();
  }
  return say(502, `The AI provider isn't answering right now. ${ORIGINAL}`);
}

// The desk's own files again under /j/, with the manifest's router and model changed. A visitor's own key still goes to byok_router.
export async function judgePage(request, env, assets, siteModel, now = Date.now()) {
  const url = new URL(request.url);
  if (!open(env, now)) return url.pathname === JUDGE_PAGE ? Response.redirect(url.origin + "/", 302) : say(404, "Not found.");
  if (!await isJudge(request, env, now) && !/\.(json|js)$/.test(url.pathname)) return Response.redirect(url.origin + "/" + url.search, 302); // the runtime fetches the manifest without cookies; it holds no secret
  const file = url.pathname.slice(JUDGE_PAGE.length - 1), r = await assets(file === "/" ? "/index.html" : file);
  if (!r.ok || !/^\/(agent-manifest|\w+\.network)\.json$/.test(file)) return r;
  const json = JSON.parse((await r.text()).replaceAll(siteModel, MODELS[0]));
  if (json.llm_router) json.llm_router = { ...json.llm_router, base_url: url.origin + JUDGE_API + "/v1", mock: false, publisher_funded: true };
  return Response.json(json, { headers: { "Cache-Control": "no-store" } });
}
