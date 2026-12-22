// The live federal carrier register (FMCSA Company Census File, public, no key), read straight from the visitor's browser.
// It only shows a record. No offer comes with it, so nothing here can clear a carrier, and the check and the release never use it.
import { domainOf, siteFor } from "./check.js";

const SOURCE = "https://data.transportation.gov/resource/az4n-8mr2.json";
const FIELDS = "dot_number,legal_name,dba_name,status_code,phone,email_address,phy_city,phy_state,mcs150_date";
export const validDot = dot => /^[1-9]\d{0,7}$/.test(dot);

// Only a list whose row has the number we asked for is a record, and only an empty list means there is none.
// Everything else (an error, a refusal, a reply we don't understand) is "can't check".
export function classify(ok, body, dot) {
  if (!ok || !Array.isArray(body)) return { state: "cant_check" };
  if (!body.length) return { state: "no_record" };
  const r = body[0], state = { A: "active", I: "inactive", P: "pending" }[r?.status_code];
  if (String(r?.dot_number) !== dot || !r.legal_name || !state) return { state: "cant_check" };
  // Hundreds of records carry a placeholder phone such as 0000000000 or 7870000000: that is no number to call.
  // The mailbox name is a person's, so only the domain leaves this function.
  return { state, dot, name: r.legal_name, dba: r.dba_name || null, phone: !r.phone || /^\d{3}0{7}$|^(\d)\1+$/.test(r.phone) ? null : r.phone,
    place: [r.phy_city, r.phy_state].filter(Boolean).join(", "), updated: /^\d{8}/.test(r.mcs150_date) ? r.mcs150_date.slice(0, 8).replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3") : null,
    hasEmail: !!r.email_address, domain: domainOf(r.email_address), site: siteFor(r.email_address) };
}

export async function lookup(dot, get = fetch) {
  if (!validDot(dot)) return { state: "bad_number" };
  try {
    const r = await get(`${SOURCE}?dot_number=${dot}&$select=${FIELDS}&$limit=1`, { signal: AbortSignal.timeout(8000), credentials: "omit", referrerPolicy: "no-referrer" });
    return { ...classify(r.ok, await r.json(), dot), asOf: r.headers.get("last-modified") };
  } catch { return { state: "cant_check" }; }
}
