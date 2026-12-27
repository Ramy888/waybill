// The judge link's server side: the key never leaves it, and nothing is spent without the pass or past a limit.
import test from "node:test";
import assert from "node:assert/strict";
import { countCall, countName, handleJudge, judgePage, LIMITS, MODELS } from "../src/judge.mjs";
import { SITE_MODEL } from "../src/site.mjs";

const PASS = "test-judge-pass-000000000000", KEY = "test-provider-key", ME = "https://desk.example", NOW = Date.parse("2027-01-12T10:00:00Z");
const env = { JUDGE_PASS: PASS, JUDGE_AI_KEY: KEY }, yes = { spend: () => true };
const call = (route, body, { headers = {}, e = env, budget = yes, now = NOW, reply = () => new Response("data: [DONE]\n\n") } = {}) => {
  const sent = [];
  return handleJudge(new Request(`${ME}/api/judge${route}`, { method: "POST", headers: { origin: ME, cookie: `a=b; waybill_judge=${PASS}`, ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }),
    e, budget, now, async (url, init) => { sent.push({ url, ...init, json: JSON.parse(init.body) }); return reply(sent.length); }).then(async r => ({ status: r.status, type: r.headers.get("content-type"), cookie: r.headers.get("set-cookie"), text: await r.text(), sent }));
};
const chat = "/v1/chat/completions", ask = { model: "expensive/model", max_tokens: 99999, n: 50, messages: [{ role: "user", content: "hi" }] };

test("the pass opens a session, the wrong one doesn't, and the reply never holds the key", async () => {
  const ok = await call("/start", { pass: PASS }, { headers: { cookie: "" } });
  assert.equal(ok.status, 204); assert.match(ok.cookie, /HttpOnly; Secure; SameSite=Lax/); assert.ok(!JSON.stringify(ok).includes(KEY));
  for (const pass of ["wrong", "", undefined, null, { a: 1 }, PASS + "x"]) { const r = await call("/start", { pass }); assert.equal(r.status, 403); assert.equal(r.cookie, null); }
});

test("a call goes out with our key, our model and our limits, whatever the page sent", async () => {
  const r = await call(chat, ask, { headers: { authorization: "Bearer visitors-own-key" } });
  assert.equal(r.status, 200); assert.equal(r.sent.length, 1);
  assert.equal(r.sent[0].headers.Authorization, `Bearer ${KEY}`); assert.ok(!JSON.stringify(r.sent).includes("visitors-own-key"));
  assert.equal(r.sent[0].json.model, MODELS[0]); assert.equal(r.sent[0].json.max_tokens, LIMITS.tokens); assert.equal(r.sent[0].json.n, undefined);
});

test("every refusal is plain text the chat can show, and calls no provider", async () => {
  const no = { spend: () => false };
  for (const [status, args] of [[403, { headers: { cookie: "" } }], [403, { headers: { cookie: "waybill_judge=wrong" } }], [403, { headers: { origin: "https://evil.example" } }], [403, { now: LIMITS.until }],
    [403, { e: {} }], [403, { e: { JUDGE_PASS: PASS } }], [403, { e: { JUDGE_AI_KEY: KEY }, headers: { cookie: "waybill_judge=" } }], [429, { budget: no }]]) {
    const r = await call(chat, ask, args); assert.equal(r.status, status, JSON.stringify(args)); assert.match(r.type, /^text\/plain/); assert.equal(r.sent.length, 0);
  }
  assert.equal((await call(chat, "x".repeat(LIMITS.body + 1))).status, 413);
  const img = { role: "user", content: [{ type: "image_url", image_url: { url: "https://x.example/a.png" } }] };
  for (const bad of ["{", "null", "{}", { messages: [img] }, { messages: [null] }, { ...ask, tools: [{ type: "web_search" }] }]) assert.equal((await call(chat, bad)).status, 400);
  assert.equal((await call("/v1/models", ask)).status, 404);
});

test("a call without the pass doesn't use up the allowance", async () => {
  let spent = 0; await call(chat, ask, { headers: { cookie: "" }, budget: { spend: () => ++spent } }); assert.equal(spent, 0);
});

test("the daily limit starts again the next day; the total never does", () => {
  let spent, n = 0; const day = 864e5, use = now => { for (let s; (s = countCall(spent, now)); n++) spent = s; return n; };
  assert.equal(use(NOW), LIMITS.day); assert.equal(use(NOW + 3600e3), LIMITS.day); assert.equal(use(NOW + day), 2 * LIMITS.day);
  for (let d = 2; d < 9; d++) use(NOW + d * day);
  assert.equal(n, LIMITS.total);
});

test("the second model answers when the first can't, and a provider's error text never reaches the page", async () => {
  const second = await call(chat, ask, { reply: n => n === 1 ? new Response(`bad key ${KEY}`, { status: 404 }) : new Response("data: ok\n\n") });
  assert.equal(second.status, 200); assert.deepEqual(second.sent.map(s => s.json.model), MODELS);
  const none = await call(chat, ask, { reply: () => new Response(`bad key ${KEY}`, { status: 401 }) });
  assert.equal(none.status, 502); assert.ok(!none.text.includes(KEY));
});

test("a new pass starts a new count, and a provider that never answers is given up", async t => {
  assert.notEqual(await countName(env), await countName({ JUDGE_PASS: PASS + "2" })); assert.ok(!(await countName(env)).includes(PASS));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const tick = setInterval(() => t.mock.timers.tick(LIMITS.wait), 5); let n = 0;
  try {
    const r = await handleJudge(new Request(`${ME}/api/judge${chat}`, { method: "POST", headers: { origin: ME, cookie: `waybill_judge=${PASS}` }, body: JSON.stringify(ask) }), env, yes, NOW,
      (_, { signal }) => ++n > 1 ? Promise.resolve(new Response("data: ok\n\n")) : new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason))));
    assert.equal(r.status, 200); assert.equal(n, 2);
  } finally { clearInterval(tick); }
});

test("the judge page: closed without the pass, and its manifest says the site pays while a visitor's own key goes elsewhere", async () => {
  const files = { "/index.html": "<p>page", "/agent-manifest.json": JSON.stringify({ llm_router: { base_url: "x", mock: true, byok_router: "https://api.otari.ai/api/v1" } }), "/release_desk.network.json": JSON.stringify({ model: SITE_MODEL }) };
  const get = (p, cookie = `waybill_judge=${PASS}`) => judgePage(new Request(ME + p, { headers: { cookie } }), env, async f => new Response(files[f] ?? "", { status: files[f] ? 200 : 404 }), SITE_MODEL, NOW);
  const shut = await get("/j/", ""); assert.equal(shut.status, 302); assert.equal(shut.headers.get("location"), ME + "/");
  assert.equal(await (await get("/j/")).text(), "<p>page");
  assert.deepEqual((await (await get("/j/agent-manifest.json", "")).json()).llm_router, { base_url: ME + "/api/judge/v1", mock: false, publisher_funded: true, byok_router: "https://api.otari.ai/api/v1" });
  const back = await get("/j/?code=1&state=2", ""); assert.equal(back.headers.get("location"), ME + "/?code=1&state=2"); // a provider's sign-in coming back is never lost
  const off = p => judgePage(new Request(ME + p), {}, async () => new Response("x"), SITE_MODEL, NOW);
  assert.equal((await off("/j/")).status, 302); assert.equal((await off("/j/agent-manifest.json")).status, 404);
  assert.equal((await (await get("/j/release_desk.network.json", "")).json()).model, MODELS[0]);
});
