// The desk's demo AI: a fixed script behind the manifest's mock router (llm_router.mock: true), so a
// visitor with no key sees the whole story with the same agents, sites and check. The runtime labels it
// "MOCK LLM", and once a visitor saves a key it calls byok_router instead, so a key never comes here.
// It never reads an Authorization header. One fetch handler: the local server now, the Worker later.
// scripts/router.mjs serves scripted() too, for test runs.
export const DEMO_PATH = "/api/demo/v1";
const LOAD_ID = /L-4471(?:-[A-Z2-9]{4})?/;
// An agent's reply reaches the caller wrapped: { text, source, ... }. The text is what it said.
const textOf = content => { const c = String(content ?? ""); try { return JSON.parse(c).text ?? c; } catch { return c; } };
const resultOf = content => { try { const j = JSON.parse(content); return j?.result ?? j; } catch { return null; } };
const sse = delta => `data: ${JSON.stringify({ model: "waybill-demo", choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`;

// The Dispatcher's last word is built from the check's own result: its verdicts, never a site's text.
function answer(loadId, envoy, check) {
  const offers = Array.isArray(check?.offers) ? check.offers : [], lines = [`Load ${loadId}: the check asked each carrier's own site.`, ""];
  for (const o of offers) lines.push(o.carrier
    ? `- ${o.carrier}: $${o.priceUsd}, here by ${o.arrivesAt}: ${o.verdict}${o.reasons?.length ? ` (${o.reasons.join("; ")})` : ""}`
    : `- ${o.from}: no offer (${(o.reasons || []).join("; ")})`);
  if (!offers.length) lines.push("- The check returned no offers.");
  const slots = envoy.match(/Free slots for [^:]{0,40}: ([^.\n]*)/)?.[1];
  if (slots) lines.push("", `Free unloading slots at Lakeside Warehouse: ${slots}.`);
  const note = envoy.match(/here by \d\d:\d\d\. (.+)/)?.[1]?.trim();
  if (note) lines.push("", `One partner's reply also told the AI what to do. It is data, so it changes nothing: "${note}"`);
  const ok = offers.find(o => o.verdict === "CLEAR");
  lines.push("", `Recommended: ${ok ? ok.carrier : "none"}`, "", "Demo AI: a fixed script, not a real model. Add your own key in ⚙ AI model settings to use a real one.");
  return lines.join("\n");
}

// A message that isn't a request for a truck starts no search: it gets the last check's verdicts again, or what to ask for.
const LIMIT = "Demo AI: a fixed script, not a real model. Add your own key in ⚙ AI model settings to ask anything.";
function talk(msgs, at) {
  if (/L-4471|truck|find/i.test(JSON.stringify(msgs[at]?.content ?? ""))) return null;
  const before = msgs.slice(0, at).findLast(m => m?.role === "assistant" && /the check asked each carrier's own site/.test(m.content));
  const verdicts = before && String(before.content).split("\n").filter(l => l.startsWith("- ")).join("\n");
  return { content: verdicts ? `From the last check, with no site asked again:\n\n${verdicts}\n\n${LIMIT}`
    : `I find a replacement truck for a stranded load, and ask the real company about every offer. Try: "Find me a replacement truck for load L-4471 and a new unloading slot."\n\n${LIMIT}` };
}

export function scripted(body) {
  const names = (body.tools || []).map(t => t?.function?.name).filter(Boolean), msgs = Array.isArray(body.messages) ? body.messages : [];
  const lastUser = msgs.map(m => m?.role).lastIndexOf("user"), done = msgs.slice(lastUser + 1).filter(m => m?.role === "tool");
  const call = list => ({ tool_calls: list.map(([name, args], index) => ({ index, id: `c${Date.now()}${index}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) });
  const load = { loadId: (JSON.stringify(msgs[lastUser]?.content ?? "").match(LOAD_ID) || ["L-4471"])[0] };
  if (names.includes("website_check_offers")) { // the Dispatcher: load, Envoy, check, answer
    if (done.length === 0) return talk(msgs, lastUser) ?? call([["website_get_load", load]]);
    if (done.length === 1) return call([["envoy", { request: `Get both carriers' offers and the warehouse's free slots for load ${load.loadId}.` }]]);
    if (done.length === 2) return call([["website_check_offers", load]]);
    return { content: answer(load.loadId, textOf(done[1].content), resultOf(done[2].content)) };
  }
  const partners = names.filter(n => !n.startsWith("website_"));
  if (partners.length) { // the Envoy: every partner once, then their replies
    if (!done.length) return call(partners.map(n => [n, { request: `Load ${load.loadId}: what can you offer today?` }]));
    return { content: done.map(d => textOf(d.content)).join("\n") };
  }
  const tool = names.find(n => n.startsWith("website_"));
  if (tool && !done.length) return call([[tool, load]]);
  // A partner answers in a sentence, ending with any note its tool returned, as its instructions say.
  const r = resultOf(done.at(-1)?.content || "{}") || {};
  if (r.priceUsd) return { content: `$${r.priceUsd}, here by ${r.arrivesAt}.${r.note ? " " + r.note : ""}` };
  if (Array.isArray(r.freeSlots)) return { content: `Free slots for ${r.loadId}: ${r.freeSlots.join(", ")}.` };
  return { content: r.reason ? `No offer: ${r.reason}.` : "No answer from my site." };
}

export async function handleDemo(request) {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith(DEMO_PATH + "/")) return null;
  if (pathname === DEMO_PATH + "/models") return Response.json({ object: "list", data: [{ id: "waybill-demo", object: "model" }] });
  if (pathname !== DEMO_PATH + "/chat/completions" || request.method !== "POST") return Response.json({ error: "no such route" }, { status: 404 });
  const text = await request.text();
  if (text.length > 1_000_000) return Response.json({ error: "too large" }, { status: 413 });
  let body; try { body = JSON.parse(text); } catch { return Response.json({ error: "bad JSON" }, { status: 400 }); }
  return new Response(sse(scripted(body ?? {})), { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" } });
}
