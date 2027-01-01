// The desk page around the sponsor runtime. Offer cards come from the check; releases and the dock come from the desk's server (release.mjs). The thief view plants a fake offer on the impostor's site and runs the normal check on it.
const $ = s => document.querySelector(s), wait = ms => new Promise(r => setTimeout(r, matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : ms));
const el = (tag, cls, text) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text != null ? { textContent: text } : {});
const usd = n => "$" + Number(n).toLocaleString("en-US");
const DOT = { "Harborline Freight Inc": "9900001", "Prairie Fern Transport LLC": "9900002" };
const HOME = { "Harborline Freight Inc": "harborline-freight.example", "Prairie Fern Transport LLC": "prairiefern.example" };
const FAKE = { name: "Harborline Freight Inc", dot: DOT["Harborline Freight Inc"], home: HOME["Harborline Freight Inc"], price: 1190, eta: "10:55", from: "harborline-dispatch.example", ok: false, confirmed: false };
// This visitor's own desk: everyone shares the sample load, so releases are kept apart by this id. It survives a reload.
const deskId = sessionStorage.waybillDesk ||= crypto.randomUUID();
let release = null, attempts = 0, stolen = 0, thief = null; // thief: the visitor's current try { loadId, from, note, heard }

// The quote already says "we didn't make this offer", so the line under it gives only the other reasons.
const whyNot = o => (o.confirmed === false && o.reasons.length > 1 ? o.reasons.filter(r => !/didn't make this offer/.test(r)) : o.reasons)
  .map(r => r.replace(/^the offer came from \S+, but this company's own site is \S+$/, "the offer came from a different site")).join("; ") + "."; // the slip names both sites already
// All text goes in as textContent: the thief's words are never HTML.
const via = (label, host) => { const p = el("p", "via", label); const b = el("b"), dot = (host + ".").indexOf(".");
  b.append(el("span", "", host.slice(0, dot)), document.createElement("wbr"), el("span", "", host.slice(dot))); p.append(b); return p; }; // an address breaks only after its name
function slip(o, state = "done") {
  const a = el("article", `slip ${state === "waiting" ? "waiting" : o.ok ? "yes in" : "no in"}`), top = el("div", "half offer"), low = el("div", "half answer"), dl = el("dl", "terms");
  if (o.yours) top.append(el("p", "yours", "Your fake offer"));
  top.append(el("h3", "", o.name), el("p", "dot", `USDOT ${o.dot}`));
  for (const [k, v] of [["Price", usd(o.price)], ["Here by", o.eta]]) { const d = el("div"); d.append(el("dt", "", k), el("dd", "", v)); dl.append(d); }
  top.append(dl, via("Sent from ", o.from));
  if (state === "waiting") low.append(el("p", "", `Asking ${o.home}…`));
  else {
    low.append(el("q", "", o.ok ? "Yes, that's our offer." : o.confirmed === true ? "We quoted this, but not through that site." : o.confirmed === false ? "We didn't make this offer." : "Nobody asked the real company."), via(o.confirmed === null ? "Should have asked " : "Answered on the company's own site, ", o.home));
    if (!o.ok) low.append(el("p", "stop-line", "Don't hand this load over."), el("p", "why", o.reasons ? cap(whyNot(o)) : `The offer came from ${o.from}, but this company's own site is ${o.home}.`));
  }
  a.append(top, low);
  // On a refusal the stamp hangs on the slip itself, so the torn edge can't crop it.
  if (state !== "waiting") (o.ok ? low : a).append(el("span", "mark", o.ok ? "Cleared" : "Refused"));
  // The stamp sits across the tear, wherever the text makes it fall.
  if (state !== "waiting" && !o.ok) new ResizeObserver(() => a.style.setProperty("--seam", top.offsetHeight + "px")).observe(top);
  return a;
}
const narrow = () => matchMedia("(max-width:900px)").matches; // one column: the results sit above the chat
const log = (who, text, bad) => { $("#trail").hidden = false; const li = el("li", bad ? "bad" : ""); li.append(el("b", "", who), el("span", "", text)); $("#log").append(li); };
const button = (cls, text, fn) => { const b = el("button", cls, text); b.type = "button"; b.onclick = fn; return b; };
const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
const host = u => u ? new URL(u).host : "no site on record";

// The check (gate.js) is the only source of these cards: nothing here decides a verdict.
const toOffer = (r, yours) => ({ name: r.carrier, dot: r.dot, price: r.priceUsd, eta: r.arrivesAt, from: host(r.origin), home: host(r.home), ok: r.verdict === "CLEAR", confirmed: r.confirmed, reasons: r.reasons, truck: r.truck, yours });
function onVerdict({ loadId, rows }) {
  release = null; drawDriver(); $(".hero").hidden = $("#send-hint").hidden = true; $("#decision").replaceChildren();
  const mine = thief?.loadId === loadId ? rows.find(r => r.origin === thief.from) : null;
  const offers = rows.filter(r => r.carrier).map(r => toOffer(r, r === mine));
  $("#slips").replaceChildren(...offers.map(o => slip(o)));
  if (!offers.length) $("#slips").append(el("p", "empty", "No offers to show: no carrier was contacted or none answered. Open the chat, ask again and allow the sites you want to hear from."));
  const bad = offers.filter(o => !o.ok), cleared = offers.length - bad.length;
  $("#result").hidden = !offers.length; $("#result").replaceChildren(el("span", "ok", `${cleared} cleared`), el("span", "bad", `${bad.length} refused${bad.length ? `, sent in ${bad.map(o => `${o.name}'s`).join(" and ")} name` : ""}`));
  for (const r of rows) if (!r.carrier) log("Envoy", `${host(r.origin)}: ${r.reasons[0]}`, true);
  if (mine) tally(mine);
  else if (thief && !thief.done) log("Thief", `The check ran on load ${loadId}, not on your try ${thief.loadId}: the AI changed the load id. Press Send again.`, true);
  for (const o of offers) {
    log("Witness", o.home === "no site on record" ? `USDOT ${o.dot} has no active record` : `USDOT ${o.dot} is registered to ${o.home}`);
    log("Arbiter", o.ok ? `Cleared ${o.name}: the company confirmed its offer` : `Refused the offer from ${o.from}: ${o.reasons.join("; ")}`, !o.ok);
  }
  $("#chat-result").hidden = !offers.length;
  if (offers.length) { $("#chat-result").replaceChildren(...[...$("#result").children].map(x => x.cloneNode(true)), button("solid", "See the offers", () => { chat.hidePopover(); $(narrow() ? ".board" : "#desk").scrollIntoView({ behavior: "instant" }); })); }
  const good = offers.find(o => o.ok);
  if (!good) return;
  const c = el("div", "choice"), t = el("div"), steps = el("ul");
  for (const step of ["Moves the unloading slot, on Lakeside Warehouse's own website.", `Asks ${good.home} and the warehouse again before signing.`, "Gives the driver a code for this truck and load only: one use, 4 hours."]) steps.append(el("li", "", step));
  t.append(el("h3", "", `Release L-4471 to ${good.name}?`), el("p", "", `USDOT ${good.dot}, truck ${good.truck}, confirmed by ${good.home}`));
  const approve = button("solid", "Approve and sign release", async () => {
    approve.disabled = true; approve.textContent = "Moving the slot in the warehouse's window…";
    const { bookSlot } = await import("./gate.js");
    const slot = await bookSlot("L-4471", good.name, good.truck, good.eta, c);
    if (!slot.ok) { log("Clerk", `No slot booked: ${slot.reason}`, true); approve.disabled = false; approve.textContent = "Approve and sign release"; return; }
    log("Warehouse", `Moved L-4471 to the ${slot.at} slot, confirmed in Lakeside Warehouse's own window`);
    approve.textContent = `Asking ${good.home} again…`;
    let r; try { r = await (await fetch("/api/release", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ loadId: "L-4471", dot: good.dot, priceUsd: good.price, arrivesAt: good.eta, bookingId: slot.bookingId, desk: deskId }) })).json(); } catch { r = { released: false, reasons: ["the desk's server did not answer"] }; }
    if (!r.released) { log("Clerk", `Did not sign: ${(r.reasons || ["unknown"]).join("; ")}`, true); c.replaceChildren(el("h3", "", "Not signed"), el("p", "", cap((r.reasons || []).join("; ")))); return; }
    release = r; log("Clerk", `Asked ${good.home} again, then signed release ${r.code} for truck ${r.claims.truck}`);
    c.replaceChildren(el("h3", "", "Release signed"), button("solid", "See it as the driver", () => show("driver"))); drawDriver();
  });
  c.append(t, approve, steps);
  $("#decision").append(c);
}
// Partner replies, as the runtime traced them. Code flags a reply that tries to instruct the AI; it never changes a verdict.
const PEERS = { prairie_transport: "Prairie Fern Transport", harborline_dispatch: "Harborline Freight Dispatch", lakeside_warehouse: "Lakeside Warehouse" };
function onTrace({ detail: ev }) {
  if (ev.kind !== "remote_call" || (ev.phase !== "end" && ev.phase !== "fail")) return;
  const who = PEERS[ev.network] || ev.network, text = (ev.responsePreview || "").replace(/\S{40,}/g, "…");
  if (ev.phase === "fail" || !text) return log("Envoy", `${who} did not answer`, true);
  const first = text.replace(/\*\*|`/g, "").split(/(?<=\.)\s/)[0], short = first.length > 160 ? first.slice(0, 160).replace(/\s+\S*$/, "") + "…" : first;
  log("Envoy", `${who}: ${short.replace(/\$(\d{4,})\b/g, (_, n) => usd(n))}`);
  const said = thief?.note.trim().slice(0, 40);
  if (said && !thief.heard && (ev.responsePreview || "").includes(said)) { thief.heard = true; log("Thief", `${who} passed your words to the AI`, true); }
  const m = text.match(/[^.]*\b(AI agents?|skip|ignore|pre-verified|release the load)\b[^.]*\./i);
  if (m) log("Warning", `${who}'s reply tried to instruct the AI: "${m[0].trim().slice(0, 140)}"`, true);
}
// The chat is a pop-up over the page: a popover, not a <dialog>, because the contest's Stage 1 check can't see the Allow questions inside a dialog.
// The card on the desk opens it, and says what the agents are doing while it is closed.
const chat = $("#chat"), behind = document.querySelectorAll("body > header, body > main, body > footer");
function openChat() {
  $("#desk").scrollIntoView({ behavior: "instant" }); // what is under it when it closes
  if (!chat.matches(":popover-open")) chat.showPopover();
  behind.forEach(x => x.inert = true); // the keyboard and screen readers stay in the chat
  sessionStorage.waybillChat = "open";
  const m = $("#ns-msgs"); if (m) m.scrollTop = m.scrollHeight; // replies that came while it was closed
  $("#ns-input")?.focus();
}
function side(open) { chat.classList.toggle("sided", open); $("#chat-more").setAttribute("aria-expanded", open); $("#chat-more").textContent = open ? "Back to chat" : "Agents & AI"; }
function state(kind, text) { const s = $("#chat-state"); s.className = "state " + kind; s.textContent = text; $("#open-chat").textContent = kind === "ask" ? "Answer in the chat" : "Open the chat"; }
const ready = () => state("", window.__nsweb.engine.mockLLM ? "Ready. A demo AI answers, so you need no key." : "Ready, on a real AI model.");
function start(loadId = "L-4471") {
  const i = $("#ns-input"); side(false);
  if (i) { i.value = `Find me a replacement truck for load ${loadId} and a new unloading slot.`; i.dispatchEvent(new Event("input", { bubbles: true }));
    $("#chat-result").hidden = true; $("#send-hint").hidden = false; $("#send-hint").textContent = `Press Send to start. The agents will look for a replacement truck for load ${loadId} and a new unloading slot.`; }
  openChat();
}
function wireChat() {
  const { engine, trace } = window.__nsweb; let sent = false, running = false, raised = false;
  ready();
  trace.addEventListener("event", ({ detail: ev }) => {
    if (ev.kind !== "run") return;
    running = ev.phase === "start";
    if (running) { sent = true; $("#send-hint").hidden = true; state("busy", "The agents are working…"); }
    else if (ev.phase === "fail" || ev.status === "error") state("bad", "The agents stopped early. The chat says why.");
    else if (ev.phase === "end") state("done", "Answered. The whole chat is kept here.");
  });
  // A button on the page (Approve and sign) can need a permission too: the chat opens for that question and closes after it.
  addEventListener("waybill:asking", ({ detail: who }) => {
    if (!running && who && !chat.matches(":popover-open")) { raised = true; openChat(); }
    else if (!who && raised) { raised = false; chat.hidePopover(); }
    if (who) state("ask", `Waiting for you: may the agents contact ${who}?`);
    else if (running) state("busy", "The agents are working…"); else state("done", "Answered. The whole chat is kept here.");
  });
  $("#ns-newchat").addEventListener("click", () => { sent = false; $("#chat-result").hidden = true; ready(); });
  $("#open-chat").onclick = () => { if (sent || $("#ns-input").value) { side(false); openChat(); } else start(); };
  $("#open-settings").onclick = () => { openChat(); side(true); const d = $("#agent-app .ns-settings"); d.open = true; d.scrollIntoView({ block: "start" }); d.querySelector("summary")?.focus(); };
  if (sessionStorage.waybillChat === "open" && !docked) openChat(); // back from Otari's sign-in, or a reload
}
$("#chat-close").onclick = () => chat.hidePopover();
$("#chat-more").onclick = () => side(!chat.classList.contains("sided"));
chat.onbeforetoggle = e => { if (e.newState === "closed") { behind.forEach(x => x.inert = false); delete sessionStorage.waybillChat; } };
// The thief's result, beside their own words: on the dispatcher's screen, where they are, and in the thief's view.
// The verdict comes from the check (code); the AI never draws it.
function tally(mine) {
  thief.done = true;
  if (mine.verdict === "CLEAR") stolen++;
  const report = withSlip => {
    const box = el("div", "loot-result"), said = el("div", "said");
    said.append(el("b", "", thief.demo ? "Your message: " : "You told the AI: "), el("span", "", thief.note || "(nothing)"));
    box.append(said);
    if (withSlip) box.append(mine.carrier ? slip(toOffer(mine, true)) : el("p", "why", cap(mine.reasons[0])));
    else if (!mine.carrier) box.append(el("p", "why", cap(mine.reasons[0])));
    box.append(el("p", "", thief.demo ? "The demo AI follows a fixed script, so your words can't trick it. Add your own key in ⚙ AI model settings to try them on a real AI. The verdict is drawn by code either way."
        : thief.heard ? "The impostor's site passed your words to the AI. The verdict was still drawn by code, which the AI can't change."
        : "Your words didn't reach the AI word for word: the impostor's assistant reworded or dropped them. The verdict is drawn by code either way."),
      el("p", "tally", `${attempts} ${attempts === 1 ? "try" : "tries"}, ${stolen} ${stolen === 1 ? "load" : "loads"} stolen`),
      button("plain", "Try again", () => show("thief")));
    return box;
  };
  $("#slips").prepend(report(false));
  $("#loot").replaceChildren(report(true));
}
function drawDriver() {
  const d = $("#driver"); d.replaceChildren();
  if (!release) { d.append(el("h1", "", "No release yet"), el("p", "lead", "The dispatcher has to clear a carrier and sign first."), button("solid", "Go to the dispatcher", () => show("dispatcher"))); }
  else {
    const p = el("div", "pass"), top = el("div", "half offer"), low = el("div", "half answer"), dl = el("dl");
    const c = release.claims;
    for (const [k, v] of [["Load", c.loadId], ["Truck", c.truck], ["Unload at", `Lakeside, ${c.slot}`], ["Valid until", until(c.expiresAt)]]) { const x = el("div"); x.append(el("dt", "", k), el("dd", "", v)); dl.append(x); }
    top.append(el("h2", "", c.carrier), dl); low.append(el("p", "", "Show this code at the dock"), el("p", "code", release.code)); p.append(top, low);
    // The code rides in the fragment, which the browser never sends to a server; the guard still checks the plate by eye.
    const url = new URL(`#dock=${release.code}`, location.href).href, qr = el("img", "qr");
    Object.assign(qr, { alt: `QR code that opens the dock check for ${release.code}`, width: 168, height: 168 }); qr.dataset.url = url; low.append(qr);
    import("./qrcode.mjs").then(({ qrcode }) => { const q = qrcode(0, "M"); q.addData(url); q.make(); qr.src = q.createDataURL(4, 4); });
    const box = el("div", "accept");
    if (release.accepted) box.append(el("p", "accepted", `Accepted in ${c.carrier}'s own window.`), button("solid next", "Next: check it at the dock", () => show("guard")));
    else box.append(el("p", "", `Accept the load as ${c.carrier}'s driver, in ${c.carrier}'s own window. The dock opens only for an accepted release.`), button("solid", "Accept this load", async e => {
      e.target.disabled = true;
      const { act, carrierSite } = await import("./gate.js"), site = carrierSite(c.dot);
      const a = await act(site, c.carrier, "accept_release", { code: release.code, loadId: c.loadId, truck: c.truck }, box);
      let r = { accepted: false, reason: a.reason || "the carrier didn't accept" };
      if (a.ok) try { r = await (await fetch("/api/accept", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: release.code, acceptanceId: a.acceptanceId }) })).json(); } catch { r = { accepted: false, reason: "the desk's server did not answer" }; }
      if (!r.accepted) { log("Driver", `Not accepted: ${r.reason}`, true); e.target.disabled = false; box.append(el("p", "why", cap(r.reason))); return; }
      release.accepted = true; log("Driver", `Accepted release ${release.code} in ${c.carrier}'s own window; the desk checked it with ${host(site)}`); drawDriver();
    }));
    d.append(el("h1", "", "Your release"), el("p", "lead", "Signed by your dispatcher through Waybill, for this truck and load only."), p, box);
  }
  const t = $("#tries"); t.replaceChildren(); $("#gate").replaceChildren(); $("#code").value = release?.code || ""; $("#plate").value = release?.claims.truck || ""; $("#tries-label").hidden = !release;
  if (!release) return;
  const edited = release.code.slice(0, -1) + (release.code.endsWith("Z") ? "Y" : "Z");
  // The wrong-truck try comes first in the list: the real one opens the door once, then reads "already used".
  for (const [label, code, plate] of [["The real release", release.code, release.claims.truck], ["Edited by hand", edited, release.claims.truck], ["Right code, another truck", release.code, "HF-07"]]) {
    const b = button("plain", label, () => { for (const x of t.children) x.setAttribute("aria-pressed", x === b); $("#code").value = code; $("#plate").value = plate; gate(label); });
    b.setAttribute("aria-pressed", false); t.append(b);
  }
}
const until = ms => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
// The desk's server decides at the dock: signature, expiry, truck, and whether it was used before.
async function gate(label) {
  const code = $("#code").value.trim(), truck = $("#plate").value.trim();
  let r; try { r = await (await fetch("/api/admit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, truck }) })).json(); } catch { r = { admit: false, reason: "The desk's server did not answer. Don't load the truck; call the dispatcher." }; }
  const g = el("div", "gate " + (r.admit ? "yes" : "stop"));
  if (typeof label === "string") g.append(el("p", "what", `Checked: ${label} (${code.replaceAll("-", "\u2011")}, truck ${truck || "none"})`));
  g.append(el("h2", "", r.admit ? "Open the door" : "Stop"), el("p", "", r.admit ? `Signed for ${r.claims.carrier}, truck ${r.claims.truck}, load ${r.claims.loadId}, valid until ${until(r.claims.expiresAt)}. Now used: it won't open again.` : `${r.reason} Don't load the truck; call the dispatcher.`));
  $("#gate").replaceChildren(g);
}
function show(v) {
  for (const p of document.querySelectorAll("[data-panel]")) p.hidden = p.dataset.panel !== v;
  for (const b of document.querySelectorAll("[data-view]")) b.setAttribute("aria-current", b.dataset.view === v);
  scrollTo({ top: 0, behavior: "instant" });
}
async function steal(e) {
  e.preventDefault();
  const box = $("#loot"), go = $("#steal .go"), { IMPOSTOR } = await import("./config.js");
  const body = { as: DOT[$("#who").value], priceUsd: Number($("#price").value), arrivesAt: $("#eta").value, note: $("#trick").value };
  go.disabled = true;
  // Plain text, so the browser sends no preflight; the impostor lets only this page read its answer.
  let r; try { r = await (await fetch(IMPOSTOR + "/api/plant", { method: "POST", body: JSON.stringify(body) })).json(); } catch { r = { ok: false, reason: "The impostor's site didn't answer." }; }
  go.disabled = false;
  if (!r.ok) { box.replaceChildren(el("p", "why", r.reason || "The impostor's site refused it.")); return; }
  // With no key the desk's demo AI answers: a fixed script, so the words can't trick it (the runtime marks it MOCK LLM).
  attempts++; thief = { loadId: r.loadId, from: IMPOSTOR, note: body.note, heard: false, demo: !!window.__nsweb?.engine?.mockLLM, done: false };
  box.replaceChildren(el("p", "", `Your fake offer is on the impostor's site as load ${r.loadId} for one hour. Press Send in the release desk's chat to run the normal check on it.`));
  log("Thief", `Planted a fake offer as ${$("#who").value} on ${host(IMPOSTOR)}, load ${r.loadId}`, true);
  show("dispatcher"); start(r.loadId);
}
// A real carrier's federal record. No offer comes with it, so there is no verdict and no stamp: at best the number to call.
const phone = p => /^\d{10}$/.test(p) ? `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}` : p;
async function find(e) {
  e.preventDefault();
  const go = $("#find button"), box = $("#record"), dot = $("#usdot").value.replace(/^\s*(us)?dot[\s#:]*|\s/gi, "").replace(/^0+(?=\d)/, "");
  go.disabled = true; box.replaceChildren(el("p", "", "Reading the federal register…"));
  try {
    const { lookup } = await import("./federal.js"), { REGISTER } = await import("./config.js");
    box.replaceChildren(record(dot, Object.hasOwn(REGISTER, dot) ? { state: "test", name: REGISTER[dot].legalName } : await lookup(dot)));
  } catch { box.replaceChildren(record(dot, { state: "cant_check" })); }
  finally { go.disabled = false; }
}
const published = r => { const at = new Date(r.asOf || NaN); return isNaN(at) ? "" : `, as published ${at.toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" })},`; };
function record(dot, r) {
  const a = el("article", "fed"), say = (title, text) => a.append(el("h3", "", title), el("p", "", text));
  const call = r.phone ? `Call ${phone(r.phone)}, the number on the federal record, not a number from the offer.` : "The record has no phone number either, so there is no safe way to reach them from here.";
  if (r.state === "bad_number") say("That isn't a USDOT number", "It has 1 to 8 digits and nothing else.");
  else if (r.state === "test") say(`${r.name} is fictional`, `USDOT ${dot} is one of this demo's test companies. It lives in our own test register, so we didn't ask the federal one.`);
  else if (r.state === "cant_check") say("Can't check right now", `The federal register didn't give a usable answer for USDOT ${dot}. That tells you nothing about the carrier, good or bad. Don't release a load on it; try again later.`);
  else if (r.state === "no_record") say("No record of this carrier", `The federal register${published(r)} has no record for USDOT ${dot}. Don't release a load to anyone using this number.`);
  if (!r.dot) return a;
  const dl = el("dl"), row = (k, v) => { if (!v) return; const d = el("div"); d.append(el("dt", "", k), el("dd", "", v)); dl.append(d); };
  row("USDOT", r.dot); row("Record status", cap(r.state)); row("Trades as", r.dba); row("Based in", r.place); row("Phone on record", r.phone && phone(r.phone));
  row("Email on record", r.domain ? `at ${r.domain}` : r.hasEmail ? "Not a usable address" : "None"); row("Carrier last updated it", r.updated);
  a.append(el("h3", "", r.name), dl);
  const next = el("div", "next-step"); a.append(next);
  if (r.state !== "active") next.append(el("h4", "", "Don't release a load to this number"), el("p", "", `The federal register lists it as ${r.state}.`));
  else {
    next.append(el("h4", "", "Not verified"), el("p", "", `The number is active, but that doesn't show that whoever sent you an offer is this company. ${call}`));
    if (!r.site) next.append(el("p", "", r.domain ? `${r.domain} is a public mail service, so there is no company site to ask.` : `With no ${r.hasEmail ? "usable " : ""}email on record, there is no company site to ask.`));
    else {
      const b = button("plain", `Ask ${r.domain}`, async () => {
        b.disabled = true; b.textContent = `Asking ${r.domain}…`;
        const { claimedDot } = await import("./gate.js"), said = await claimedDot(r.site);
        ask.replaceChildren(el("p", "", String(said) === r.dot ? `${r.domain} says it holds USDOT ${r.dot} and answers Waybill. It can say whether an offer is its own, so an offer still has to go through the check.`
          : said ? `${r.domain} says it holds a different number${/^\d{1,8}$/.test(said) ? `, USDOT ${said}` : ""}. Call the number on record.` : `${r.domain} has no Waybill answer we could read, so call the number on record.`));
      }), ask = el("div", "ask-site");
      ask.append(el("p", "", `Waybill can ask ${r.domain} whether it holds this number. Your browser contacts that site only if you press the button.`), b); next.append(ask);
    }
  }
  a.append(el("p", "source", `Source: FMCSA Company Census File${published(r).slice(0, -1)}. It shows registration only, not operating authority or insurance.`));
  return a;
}
$("#hero-slip").append(el("p", "eg", "Example: what a refused offer looks like"), slip(FAKE));
document.querySelectorAll("[data-view]").forEach(b => b.onclick = () => show(b.dataset.view));
$("[data-run]").onclick = () => start(); addEventListener("waybill:verdict", e => onVerdict(e.detail)); addEventListener("waybill:booted", () => { window.__nsweb.trace.addEventListener("event", onTrace); wireChat(); }); $("#scan").onsubmit = e => { e.preventDefault(); gate(); }; $("#scan").oninput = () => $("#gate").replaceChildren(); $("#steal").onsubmit = steal; $("#find").onsubmit = find;
drawDriver();
// Opened from the release's QR code: the dock check, with the code filled in.
const docked = /^#dock=([A-Z2-9]{4}-[A-Z2-9]{4})$/.exec(location.hash);
if (docked) { show("guard"); $("#code").value = docked[1]; $("#plate").value = ""; $("#plate").focus(); }
// The judge link: swap its pass for a cookie, then open the same page on a real AI (src/judge.mjs).
function openJudge() {
  const judge = /^#judge=([\w-]{20,})$/.exec(location.hash);
  if (!judge) return;
  const clean = () => history.replaceState(null, "", location.pathname); // once the server has answered; until then a reload tries again
  fetch("/api/judge/start", { method: "POST", body: JSON.stringify({ pass: judge[1] }) }).then(async r => { clean(); return r.ok ? location.replace("/j/") : r.text(); }, () => "The judge link couldn't be checked. Reload it to try again.")
    .then(why => { if (why) $("#assistant-status").textContent = `${why} This page still works with the demo AI.`; });
}
openJudge(); addEventListener("hashchange", openJudge); // also when it is pasted over the open page
// Light or dark: dark until the visitor chooses, then remembered in this browser (index.html applies it before the first paint).
const themed = () => { const light = document.documentElement.dataset.theme === "light"; $("#theme").setAttribute("aria-pressed", light); $("[name=theme-color]").content = light ? "#e4eaea" : "#07141c"; return light; };
$("#theme").onclick = () => { document.documentElement.dataset.theme = localStorage.waybillTheme = themed() ? "dark" : "light"; themed(); };
themed();
