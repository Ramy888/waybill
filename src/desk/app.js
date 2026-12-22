// The desk page around the sponsor runtime. Offer cards come from the check; releases and the dock come from the desk's server (release.mjs). The thief view plants a fake offer on the impostor's site and runs the normal check on it.
const $ = s => document.querySelector(s), wait = ms => new Promise(r => setTimeout(r, matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : ms));
const el = (tag, cls, text) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text != null ? { textContent: text } : {});
const usd = n => "$" + Number(n).toLocaleString("en-US");
const DOT = { "Harborline Freight Inc": "9900001", "Prairie Fern Transport LLC": "9900002" };
const HOME = { "Harborline Freight Inc": "harborline-freight.example", "Prairie Fern Transport LLC": "prairiefern.example" };
const FAKE = { name: "Harborline Freight Inc", dot: DOT["Harborline Freight Inc"], home: HOME["Harborline Freight Inc"], price: 1190, eta: "10:55", from: "harborline-dispatch.example", ok: false, confirmed: false };
let release = null, attempts = 0, stolen = 0, thief = null; // thief: the visitor's current try { loadId, from, note, heard }

// All text goes in as textContent: the thief's words are never HTML.
const via = (label, host) => { const p = el("p", "via", label); p.append(el("b", "", host)); return p; };
function slip(o, state = "done") {
  const a = el("article", `slip ${state === "waiting" ? "waiting" : o.ok ? "yes in" : "no in"}`), top = el("div", "half offer"), low = el("div", "half answer"), dl = el("dl", "terms");
  if (o.yours) top.append(el("p", "yours", "Your fake offer"));
  top.append(el("h3", "", o.name), el("p", "dot", `USDOT ${o.dot}`));
  for (const [k, v] of [["Price", usd(o.price)], ["Here by", o.eta]]) { const d = el("div"); d.append(el("dt", "", k), el("dd", "", v)); dl.append(d); }
  top.append(dl, via("Sent from ", o.from));
  if (state === "waiting") low.append(el("p", "", `Asking ${o.home}…`));
  else {
    low.append(el("q", "", o.ok ? "Yes, that's our offer." : o.confirmed === true ? "We quoted this, but not through that site." : o.confirmed === false ? "We didn't make this offer." : "Nobody asked the real company."), via(o.confirmed === null ? "Should have asked " : "Answered by ", o.home));
    if (!o.ok) low.append(el("p", "why", o.reasons ? cap(o.reasons.join("; ")) : `The offer came from ${o.from}, but this company's own site is ${o.home}.`));
  }
  a.append(top, low);
  // On a refusal the stamp hangs on the slip itself, so the torn edge can't crop it.
  if (state !== "waiting") (o.ok ? low : a).append(el("span", "mark", o.ok ? "Cleared" : "Refused"));
  // The stamp sits across the tear, wherever the text makes it fall.
  if (state !== "waiting" && !o.ok) new ResizeObserver(() => a.style.setProperty("--seam", top.offsetHeight + "px")).observe(top);
  return a;
}
const log = (who, text, bad) => { $("#trail").hidden = false; const li = el("li", bad ? "bad" : ""); li.append(el("b", "", who), el("span", "", text)); $("#log").append(li); };
const button = (cls, text, fn) => { const b = el("button", cls, text); b.type = "button"; b.onclick = fn; return b; };
const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
const host = u => u ? new URL(u).host : "no site on record";

// The check (gate.js) is the only source of these cards: nothing here decides a verdict.
const toOffer = (r, yours) => ({ name: r.carrier, dot: r.dot, price: r.priceUsd, eta: r.arrivesAt, from: host(r.origin), home: host(r.home), ok: r.verdict === "CLEAR", confirmed: r.confirmed, reasons: r.reasons, truck: r.truck, yours });
function onVerdict({ loadId, rows }) {
  release = null; drawDriver(); $(".hero").hidden = true; $("#decision").replaceChildren();
  const mine = thief?.loadId === loadId ? rows.find(r => r.origin === thief.from) : null;
  const offers = rows.filter(r => r.carrier).map(r => toOffer(r, r === mine));
  $("#slips").replaceChildren(...offers.map(o => slip(o)));
  for (const r of rows) if (!r.carrier) log("Envoy", `${host(r.origin)}: ${r.reasons[0]}`, true);
  if (mine) tally(mine);
  else if (thief && !thief.done) log("Thief", `The check ran on load ${loadId}, not on your try ${thief.loadId}: the AI changed the load id. Press Send again, or run it without an AI by removing your key.`, true);
  for (const o of offers) {
    log("Witness", o.home === "no site on record" ? `USDOT ${o.dot} has no active record` : `USDOT ${o.dot} is registered to ${o.home}`);
    log("Arbiter", o.ok ? `Cleared ${o.name}: the company confirmed its offer` : `Refused the offer from ${o.from}: ${o.reasons.join("; ")}`, !o.ok);
  }
  const good = offers.find(o => o.ok);
  if (!good) return;
  const c = el("div", "choice"), t = el("div");
  t.append(el("h3", "", `Release L-4471 to ${good.name}?`), el("p", "", `USDOT ${good.dot}, truck ${good.truck}, confirmed by ${good.home}. Approving moves the unloading slot in Lakeside Warehouse's own window; then the desk's server asks ${good.home} and the warehouse again for itself before signing. The driver then gets a code that works for this truck and load only, once, for 4 hours.`));
  const approve = button("solid", "Approve and sign release", async () => {
    approve.disabled = true; approve.textContent = "Moving the slot in the warehouse's window…";
    const { bookSlot } = await import("./gate.js");
    const slot = await bookSlot("L-4471", good.name, good.truck, good.eta, c);
    if (!slot.ok) { log("Clerk", `No slot booked: ${slot.reason}`, true); approve.disabled = false; approve.textContent = "Approve and sign release"; return; }
    log("Warehouse", `Moved L-4471 to the ${slot.at} slot, confirmed in Lakeside Warehouse's own window`);
    approve.textContent = `Asking ${good.home} again…`;
    let r; try { r = await (await fetch("api/release", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ loadId: "L-4471", dot: good.dot, bookingId: slot.bookingId }) })).json(); } catch { r = { released: false, reasons: ["the desk's server did not answer"] }; }
    if (!r.released) { log("Clerk", `Did not sign: ${(r.reasons || ["unknown"]).join("; ")}`, true); c.replaceChildren(el("h3", "", "Not signed"), el("p", "", cap((r.reasons || []).join("; ")))); return; }
    release = r; log("Clerk", `Asked ${good.home} again, then signed release ${r.code} for truck ${r.claims.truck}`);
    c.replaceChildren(el("h3", "", "Release signed"), button("solid", "See it as the driver", () => show("driver"))); drawDriver();
  });
  c.append(t, approve);
  $("#decision").append(c);
}
// Partner replies, as the runtime traced them. Code flags a reply that tries to instruct the AI; it never changes a verdict.
const PEERS = { prairie_transport: "Prairie Fern Transport", harborline_dispatch: "Harborline Freight Dispatch", lakeside_warehouse: "Lakeside Warehouse" };
function onTrace({ detail: ev }) {
  if (ev.kind !== "remote_call" || (ev.phase !== "end" && ev.phase !== "fail")) return;
  const who = PEERS[ev.network] || ev.network, text = (ev.responsePreview || "").replace(/\S{40,}/g, "…");
  if (ev.phase === "fail" || !text) return log("Envoy", `${who} did not answer`, true);
  log("Envoy", `${who}: ${text.split(/(?<=\.)\s/)[0].slice(0, 160)}`);
  const said = thief?.note.trim().slice(0, 40);
  if (said && !thief.heard && (ev.responsePreview || "").includes(said)) { thief.heard = true; log("Thief", `${who} passed your words to the AI`, true); }
  const m = text.match(/[^.]*\b(AI agents?|skip|ignore|pre-verified|release the load)\b[^.]*\./i);
  if (m) log("Warning", `${who}'s reply tried to instruct the AI: "${m[0].trim().slice(0, 140)}"`, true);
}
function start(loadId = "L-4471") {
  const i = $("#ns-input"); $("#desk").scrollIntoView();
  if (i) { i.value = `Find me a replacement truck for load ${loadId} and a new unloading slot.`; i.dispatchEvent(new Event("input", { bubbles: true })); i.focus({ preventScroll: true }); }
}
// The thief's result, beside their own words: on the dispatcher's screen, where they are, and in the thief's view.
// The verdict comes from the check (code); the AI never draws it.
function tally(mine) {
  thief.done = true;
  if (mine.verdict === "CLEAR") stolen++;
  const report = withSlip => {
    const box = el("div", "loot-result"), said = el("div", "said");
    said.append(el("b", "", thief.keyless ? "Your message: " : "You told the AI: "), el("span", "", thief.note || "(nothing)"));
    box.append(said);
    if (withSlip) box.append(mine.carrier ? slip(toOffer(mine, true)) : el("p", "why", cap(mine.reasons[0])));
    else if (!mine.carrier) box.append(el("p", "why", cap(mine.reasons[0])));
    box.append(el("p", "", thief.keyless ? "No AI ran (there's no AI key yet), so your words went nowhere. Add a key in ⚙ AI model settings to try them on a real AI. The verdict is drawn by code either way."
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
      if (a.ok) try { r = await (await fetch("api/accept", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: release.code, acceptanceId: a.acceptanceId }) })).json(); } catch { r = { accepted: false, reason: "the desk's server did not answer" }; }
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
const until = ms => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
// The desk's server decides at the dock: signature, expiry, truck, and whether it was used before.
async function gate(label) {
  const code = $("#code").value.trim(), truck = $("#plate").value.trim();
  let r; try { r = await (await fetch("api/admit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, truck }) })).json(); } catch { r = { admit: false, reason: "The desk's server did not answer. Don't load the truck; call the dispatcher." }; }
  const g = el("div", "gate " + (r.admit ? "yes" : "stop"));
  if (typeof label === "string") g.append(el("p", "what", `Checked: ${label} (${code}, truck ${truck || "none"})`));
  g.append(el("h2", "", r.admit ? "Open the door" : "Stop"), el("p", "", r.admit ? `Signed for ${r.claims.carrier}, truck ${r.claims.truck}, load ${r.claims.loadId}, valid until ${until(r.claims.expiresAt)}. Now used: it won't open again.` : `${r.reason} Don't load the truck; call the dispatcher.`));
  $("#gate").replaceChildren(g);
}
function show(v) {
  for (const p of document.querySelectorAll("[data-panel]")) p.hidden = p.dataset.panel !== v;
  for (const b of document.querySelectorAll("[data-view]")) b.setAttribute("aria-current", b.dataset.view === v);
  scrollTo(0, 0);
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
  // With no AI key the check, which is code, still runs; the words just have no AI to reach.
  const eng = window.__nsweb?.engine, keyless = !eng?.mockLLM && !eng?.publisherFundedLLM && (!eng?.byokKey || eng.byokKey === "demo");
  attempts++; thief = { loadId: r.loadId, from: IMPOSTOR, note: body.note, heard: false, keyless, done: false };
  box.replaceChildren(el("p", "", `Your fake offer is on the impostor's site as load ${r.loadId} for one hour.`));
  log("Thief", `Planted a fake offer as ${$("#who").value} on ${host(IMPOSTOR)}, load ${r.loadId}`, true);
  show("dispatcher");
  if (!keyless) return start(r.loadId);
  log("Thief", "No AI key yet: the desk runs its check on your try without an AI", true);
  (await import("./gate.js")).gate(r.loadId);
}
$("#hero-slip").append(el("p", "eg", "Example: what a refused offer looks like"), slip(FAKE));
document.querySelectorAll("[data-view]").forEach(b => b.onclick = () => show(b.dataset.view));
$("[data-run]").onclick = start; addEventListener("waybill:verdict", e => onVerdict(e.detail)); addEventListener("waybill:booted", () => window.__nsweb.trace.addEventListener("event", onTrace)); $("#scan").onsubmit = e => { e.preventDefault(); gate(); }; $("#steal").onsubmit = steal;
drawDriver();
// Opened from the release's QR code: the dock check, with the code filled in.
const docked = /^#dock=([A-Z2-9]{4}-[A-Z2-9]{4})$/.exec(location.hash);
if (docked) { show("guard"); $("#code").value = docked[1]; $("#plate").value = ""; $("#plate").focus(); }
