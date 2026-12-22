// Reads each offer straight from the offering site and asks the registered company's own site
// about it, through the partner bridge after the visitor's consent. No model is involved; the
// verdict comes from check.js.
import { ActionBridgeClient } from "./runtime/action-transport.js";
import { OFFERED_BY, NAMES, REGISTER, DEV_DOMAINS, WAREHOUSE } from "./config.js";
import { decide, siteFor } from "./check.js";

export async function ask(origin, label, name, args, text) {
  const d = await window.__nsweb.engine.requestConsent({ kind: "network", peerLabel: label, peerOrigin: new URL(origin).host, requestText: text, est: { totalTokens: 0, costText: "$0.00 (no AI)" } });
  if (d === "decline") return { declined: true };
  const c = new ActionBridgeClient(origin + "/bridge/action-bridge.html", label);
  try { await c.connect(); return await c.request("execute", { name, args, requestId: crypto.randomUUID(), slyData: {} }); }
  catch (e) { console.warn("Waybill: " + origin + " did not answer", e); return { failed: true }; }
  finally { c.dispose(); }
}

// A write on a partner's site: it runs in that site's own window, which the visitor opens and confirms.
export async function act(origin, label, name, args) {
  const c = new ActionBridgeClient(origin + "/bridge/action-bridge.html", label);
  try { await c.connect(true); return await c.request("execute", { name, args, requestId: crypto.randomUUID(), slyData: {} }); }
  catch (e) { return { ok: false, reason: String(e.message || e) }; }
  finally { c.dispose(); }
}

// Books the first free slot at or after the carrier's arrival, in the warehouse's own window.
export async function bookSlot(loadId, carrier, truck, arrivesAt) {
  const site = siteFor(WAREHOUSE.email, DEV_DOMAINS);
  const free = await ask(site, WAREHOUSE.name, "find_slots", { loadId }, "Load " + loadId + ": which unloading slots are free? (read directly, no AI)");
  const at = (free.freeSlots || []).find(s => s >= arrivesAt);
  if (!at) return { ok: false, reason: free.declined ? "You declined to ask the warehouse." : "No free slot after " + arrivesAt + "." };
  return act(site, WAREHOUSE.name, "move_slot", { loadId, at, carrier, truck });
}

async function claimedDot(site) {
  try { return (await (await fetch(new URL("/agent-manifest.json", site), { redirect: "error" })).json()).waybill?.usdot ?? null; } catch { return null; }
}

export async function gate(loadId) {
  const rows = [];
  for (const origin of OFFERED_BY) {
    const offer = await ask(origin, NAMES[origin], "quote_load", { loadId }, "Load " + loadId + ": what is your offer? (read directly, no AI)");
    if (offer.declined || offer.failed || !offer.dot) { rows.push({ origin, verdict: "REFUSED", confirmed: null, reasons: [offer.declined ? "not contacted" : offer.failed ? "did not answer" : "no offer"] }); continue; }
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
  window.dispatchEvent(new CustomEvent("waybill:verdict", { detail: rows }));
  return { offers: rows.map(({ origin, carrier, dot, priceUsd, arrivesAt, verdict, reasons }) => ({ from: new URL(origin).host, carrier, dot, priceUsd, arrivesAt, verdict, reasons })) };
}
