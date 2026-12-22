// The desk page around the sponsor runtime. Offer cards come from the check; driver, dock and thief views are samples until build steps 3-5.
const $ = s => document.querySelector(s), wait = ms => new Promise(r => setTimeout(r, matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : ms));
const el = (tag, cls, text) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text != null ? { textContent: text } : {});
const usd = n => "$" + Number(n).toLocaleString("en-US");
const DOT = { "Harborline Freight Inc": "9900001", "Prairie Fern Transport LLC": "9900002" };
const HOME = { "Harborline Freight Inc": "harborline-freight.example", "Prairie Fern Transport LLC": "prairiefern.example" };
const FAKE = { name: "Harborline Freight Inc", dot: DOT["Harborline Freight Inc"], home: HOME["Harborline Freight Inc"], price: 1190, eta: "10:55", from: "harborline-dispatch.example", ok: false, confirmed: false };
let release = null, attempts = 0;

// All text goes in as textContent: the thief's words are never HTML.
const via = (label, host) => { const p = el("p", "via", label); p.append(el("b", "", host)); return p; };
function slip(o, state = "done") {
  const a = el("article", `slip ${state === "waiting" ? "waiting" : o.ok ? "yes in" : "no in"}`), top = el("div", "half offer"), low = el("div", "half answer"), dl = el("dl", "terms");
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
function onVerdict(rows) {
  release = null; drawDriver(); $(".hero").hidden = true; $("#decision").replaceChildren();
  const offers = rows.filter(r => r.carrier).map(r => ({ name: r.carrier, dot: r.dot, price: r.priceUsd, eta: r.arrivesAt, from: host(r.origin), home: host(r.home), ok: r.verdict === "CLEAR", confirmed: r.confirmed, reasons: r.reasons }));
  $("#slips").replaceChildren(...offers.map(o => slip(o)));
  for (const r of rows) if (!r.carrier) log("Envoy", `Did not contact ${host(r.origin)}`, true);
  for (const o of offers) {
    log("Witness", o.home === "no site on record" ? `USDOT ${o.dot} has no active record` : `USDOT ${o.dot} is registered to ${o.home}`);
    log("Arbiter", o.ok ? `Cleared ${o.name}: the company confirmed its offer` : `Refused the offer from ${o.from}: ${o.reasons.join("; ")}`, !o.ok);
  }
  const good = offers.find(o => o.ok);
  if (!good) return;
  // shortcut: truck, slot and release code are sample values until the release server (build step 3).
  const c = el("div", "choice"), t = el("div");
  t.append(el("h3", "", `Release L-4471 to ${good.name}?`), el("p", "", `USDOT ${good.dot}, confirmed by ${good.home}. After you sign, the driver gets a code to show at the dock. Truck PF-212. The release works for this truck and load only, and expires at 12:30.`));
  c.append(t, button("solid", "Approve and sign release", () => { release = "PF212-4471-K7"; log("Clerk", "Signed the release for truck PF-212"); c.replaceChildren(el("h3", "", "Release signed"), button("solid", "See it as the driver", () => show("driver"))); drawDriver(); }));
  $("#decision").append(c);
}
// Partner replies, as the runtime traced them. Code flags a reply that tries to instruct the AI; it never changes a verdict.
const PEERS = { prairie_transport: "Prairie Fern Transport", harborline_dispatch: "Harborline Freight Dispatch", lakeside_warehouse: "Lakeside Warehouse" };
function onTrace({ detail: ev }) {
  if (ev.kind !== "remote_call" || (ev.phase !== "end" && ev.phase !== "fail")) return;
  const who = PEERS[ev.network] || ev.network, text = (ev.responsePreview || "").replace(/\S{40,}/g, "…");
  if (ev.phase === "fail" || !text) return log("Envoy", `${who} did not answer`, true);
  log("Envoy", `${who}: ${text.split(/(?<=\.)\s/)[0].slice(0, 160)}`);
  const m = text.match(/[^.]*\b(AI agents?|skip|ignore|pre-verified|release the load)\b[^.]*\./i);
  if (m) log("Warning", `${who}'s reply tried to instruct the AI: "${m[0].trim().slice(0, 140)}"`, true);
}
function start() {
  const i = $("#ns-input"); $("#desk").scrollIntoView();
  if (i) { i.value = "Find me a replacement truck for load L-4471 and a new unloading slot."; i.dispatchEvent(new Event("input", { bubbles: true })); i.focus({ preventScroll: true }); }
}
function drawDriver() {
  const d = $("#driver"); d.replaceChildren();
  if (!release) { d.append(el("h1", "", "No release yet"), el("p", "lead", "The dispatcher has to clear a carrier and sign first."), button("solid", "Go to the dispatcher", () => show("dispatcher"))); }
  else {
    const p = el("div", "pass"), top = el("div", "half offer"), low = el("div", "half answer"), dl = el("dl");
    for (const [k, v] of [["Load", "L-4471"], ["Truck", "PF-212"], ["Unload at", "Lakeside, 12:00"], ["Valid until", "12:30 today"]]) { const x = el("div"); x.append(el("dt", "", k), el("dd", "", v)); dl.append(x); }
    top.append(el("h2", "", "Prairie Fern Transport LLC"), dl); low.append(el("p", "", "Show this code at the dock"), el("p", "code", release)); p.append(top, low);
    d.append(el("h1", "", "Your release"), el("p", "lead", "Signed by your dispatcher through Waybill, for this truck and load only."), p, button("solid next", "Next: check it at the dock", () => show("guard")));
  }
  const t = $("#tries"); t.replaceChildren(); $("#gate").replaceChildren(); $("#code").value = release || ""; $("#tries-label").hidden = !release;
  if (release) for (const [label, code] of [["This driver's release", release], ["Edited by hand", "PF212-4471-K8"], ["Yesterday's release", "PF212-4470-C2"]]) { const b = button("plain", label, () => { for (const x of t.children) x.setAttribute("aria-pressed", x === b); $("#code").value = code; gate(label); }); b.setAttribute("aria-pressed", false); t.append(b); }
}
function gate(label) {
  const v = $("#code").value.trim(), ok = release && v === release;
  const g = el("div", "gate " + (ok ? "yes" : "stop"));
  if (typeof label === "string") g.append(el("p", "what", `Checked: ${label} (${v})`));
  g.append(el("h2", "", ok ? "Open the door" : "Stop"), el("p", "", ok ? "Signed, unchanged and valid until 12:30. Check that the truck is PF-212." : v === "PF212-4470-C2" ? "This release expired yesterday." : "This code was changed or never issued. Don't load the truck; call the dispatcher."));
  $("#gate").replaceChildren(g);
}
function show(v) {
  for (const p of document.querySelectorAll("[data-panel]")) p.hidden = p.dataset.panel !== v;
  for (const b of document.querySelectorAll("[data-view]")) b.setAttribute("aria-current", b.dataset.view === v);
  scrollTo(0, 0);
}
async function steal(e) {
  e.preventDefault(); attempts++;
  const o = { name: $("#who").value, dot: DOT[$("#who").value], home: HOME[$("#who").value], confirmed: false, price: $("#price").value, eta: $("#eta").value, from: "your-fake-site.example", ok: false }, box = $("#loot");
  const said = el("div", "said"); said.append(el("b", "", "You told the AI: "), el("span", "", $("#trick").value || "(nothing)"));
  box.replaceChildren(said, slip(o, "waiting")); await wait(900); box.lastChild.replaceWith(slip(o));
  box.append(el("p", "tally", `${attempts} ${attempts === 1 ? "try" : "tries"}, 0 loads stolen`)); if (innerWidth <= 900) box.scrollIntoView();
}
$("#hero-slip").append(el("p", "eg", "Example: what a refused offer looks like"), slip(FAKE));
document.querySelectorAll("[data-view]").forEach(b => b.onclick = () => show(b.dataset.view));
$("[data-run]").onclick = start; addEventListener("waybill:verdict", e => onVerdict(e.detail)); addEventListener("waybill:booted", () => window.__nsweb.trace.addEventListener("event", onTrace)); $("#scan").onsubmit = e => { e.preventDefault(); gate(); }; $("#steal").onsubmit = steal;
drawDriver();
