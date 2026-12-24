// Reads each offer straight from the offering site and asks the registered company's own site
// about it, through the partner bridge after the visitor's consent. No model is involved; the
// verdict comes from check.js.
import { ActionBridgeClient, setActionWindowPrompt } from "./runtime/action-transport.js";
import { OFFERED_BY, NAMES, REGISTER, DEV_DOMAINS, WAREHOUSE } from "./config.js";
import { decide, siteFor } from "./check.js";

// Another site's reply can be any JSON. One we can't read counts as no answer, so it can't break the check for the others.
const plain = v => v === null || typeof v !== "object";
function answer(r) {
  if (plain(r) || Object.entries(r).some(([k, v]) => k !== "terms" && k !== "freeSlots" && !plain(v)) || (r.made && plain(r.terms))) throw new Error("an answer we can't read");
  return r;
}

export async function ask(origin, label, name, args, text) {
  const d = await window.__nsweb.engine.requestConsent({ kind: "network", peerLabel: label, peerOrigin: new URL(origin).host, requestText: text, est: { totalTokens: 0, costText: "$0.00 (no AI)" } });
  if (d === "decline") return { declined: true };
  const c = new ActionBridgeClient(origin + "/bridge/action-bridge.html", label);
  try { await c.connect(); return answer(await c.request("execute", { name, args, requestId: crypto.randomUUID(), slyData: {} })); }
  catch (e) { console.warn("Waybill: " + origin + " did not answer", e); return { failed: true }; }
  finally { c.dispose(); }
}

// A write on a partner's site: it runs in that site's own window, which the visitor opens and confirms.
// The prompt to open it appears in `host`, where the visitor clicked; the window opens in their click.
// It keeps the runtime's class names, so the sponsor's test harness can press it too.
export async function act(origin, label, name, args, host) {
  setActionWindowPrompt(({ url, brand, signal }) => new Promise((resolve, reject) => {
    const box = document.createElement("div"), text = document.createElement("p"), row = document.createElement("div");
    const open = document.createElement("button"), cancel = document.createElement("button");
    box.className = "ns-action-window window-prompt"; row.className = "ns-consent-actions";
    text.textContent = `This happens on ${brand}'s own site, in its window. Nothing is changed until you confirm there.`;
    Object.assign(open, { type: "button", className: "solid", textContent: `Open ${brand}'s window` }); open.dataset.d = "open";
    Object.assign(cancel, { type: "button", className: "plain", textContent: "Cancel" }); cancel.dataset.d = "cancel";
    const end = () => box.remove();
    open.onclick = () => { const w = window.open(url, "_blank", "popup,width=640,height=640"); if (!w) { text.textContent = "Your browser blocked the window. Allow pop-ups for this page, then click again."; return; } end(); resolve(w); };
    cancel.onclick = () => { end(); reject(new Error("You cancelled before opening the window.")); };
    signal?.addEventListener("abort", () => { end(); reject(new Error("Cancelled.")); }, { once: true });
    row.append(open, cancel); box.append(text, row); host.append(box); open.focus();
  }));
  const c = new ActionBridgeClient(origin + "/bridge/action-bridge.html", label);
  try { await c.connect(true); return answer(await c.request("execute", { name, args, requestId: crypto.randomUUID(), slyData: {} })); }
  catch (e) { return { ok: false, reason: String(e.message || e) }; }
  finally { c.dispose(); }
}

// Books the first free slot at or after the carrier's arrival, in the warehouse's own window.
export const carrierSite = dot => siteFor(REGISTER[dot]?.email, DEV_DOMAINS);

export async function bookSlot(loadId, carrier, truck, arrivesAt, host) {
  const site = siteFor(WAREHOUSE.email, DEV_DOMAINS);
  const free = await ask(site, WAREHOUSE.name, "find_slots", { loadId }, "Load " + loadId + ": which unloading slots are free? (read directly, no AI)");
  const at = (free.freeSlots || []).find(s => s >= arrivesAt);
  if (!at) return { ok: false, reason: free.declined ? "You declined to ask the warehouse." : "No free slot after " + arrivesAt + "." };
  return act(site, WAREHOUSE.name, "move_slot", { loadId, at, carrier, truck }, host);
}

export async function claimedDot(site) {
  try { return (await (await fetch(new URL("/agent-manifest.json", site), { redirect: "error", signal: AbortSignal.timeout(5000) })).json()).waybill?.usdot ?? null; } catch { return null; }
}

export async function gate(loadId) {
  const rows = [];
  for (const origin of OFFERED_BY) {
    const offer = await ask(origin, NAMES[origin], "quote_load", { loadId }, "Load " + loadId + ": what is your offer? (read directly, no AI)");
    if (offer.declined || offer.failed || !offer.dot) { rows.push({ origin, verdict: "REFUSED", confirmed: null, reasons: [offer.declined ? "not contacted" : offer.failed ? "did not answer" : String(offer.reason || "no offer")] }); continue; }
    const record = REGISTER[offer.dot] ?? null, site = record ? siteFor(record.email, DEV_DOMAINS) : null;
    let confirmation = null, siteDot = null;
    if (site) {
      const c = await ask(site, record.legalName + ", its own site", "confirm_offer", { quoteId: String(offer.quoteId || "") },
        "Load " + loadId + ": did you offer $" + offer.priceUsd + "? (read directly, no AI)");
      if (!c.declined && !c.failed) { confirmation = c; siteDot = await claimedDot(site); }
    }
    const { verdict, reasons } = decide({ loadId, offer, offerOrigin: origin, deskOrigin: location.origin, record, site, siteDot, confirmation, now: Date.now() });
    rows.push({ origin, home: site, carrier: offer.carrier, dot: offer.dot, priceUsd: offer.priceUsd, arrivesAt: offer.arrivesAt, truck: offer.truck,
      confirmed: confirmation ? confirmation.made === true : null, verdict, reasons });
  }
  window.dispatchEvent(new CustomEvent("waybill:verdict", { detail: { loadId, rows } }));
  return { offers: rows.map(({ origin, carrier, dot, priceUsd, arrivesAt, verdict, reasons }) => ({ from: new URL(origin).host, carrier, dot, priceUsd, arrivesAt, verdict, reasons })) };
}
