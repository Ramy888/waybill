// The offer check: pure rules, no network, no DOM. The only place a verdict comes from.
// Facts: loadId (the load the desk asked about), offer (what the offering site said), offerOrigin (where it came from), deskOrigin,
// record (carrier register row or null), site (the company's own site from its email, or null),
// siteDot (the DOT number that site's manifest claims), confirmation (the site's answer, or null
// if it was not asked), now (ms).

export const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
  "aol.com", "icloud.com", "me.com", "mac.com", "mail.com", "gmx.com", "protonmail.com", "proton.me", "zoho.com", "yandex.com", "rocketmail.com", "aim.com",
  // internet providers' mail, the most common in the federal register
  "comcast.net", "att.net", "sbcglobal.net", "verizon.net", "bellsouth.net", "optonline.net", "cox.net", "windstream.net", "charter.net", "frontier.com", "earthlink.net",
  "centurytel.net", "centurylink.net", "embarqmail.com", "tds.net", "roadrunner.com", "juno.com", "netzero.net", "hughes.net", "q.com", "prodigy.net", "frontiernet.net", "ptd.net"]);

// The domain of one well-formed address, or null: "a@x.com;b@y.com" or "a@gmail." has none.
export const domainOf = email => { const d = String(email ?? "").split("@")[1]?.trim().toLowerCase(); return /^([a-z0-9-]+\.)+[a-z][a-z0-9-]+$/.test(d ?? "") ? d : null; };

// The company's own site, from the email domain on its record. Free mail, no email or a malformed domain means no site.
// dev maps test domains to loopback origins on this computer; elsewhere it is empty.
export function siteFor(email, dev = {}) {
  const domain = domainOf(email);
  if (!domain || FREE_MAIL.has(domain)) return null;
  return dev[domain] ?? `https://${domain}`;
}

const host = u => { try { return new URL(u).host; } catch { return String(u); } };
const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const made = f => f.confirmation?.made === true;

// [id, rule]: a rule returns a reason to refuse, or null.
export const RULES = [
  ["no_record", f => !f.record || f.record.status !== "A" ? `no active record for USDOT ${f.offer.dot}` : null],
  ["name", f => f.record && norm(f.record.legalName) !== norm(f.offer.carrier) ? `the offer names ${f.offer.carrier}, but USDOT ${f.offer.dot} belongs to ${f.record.legalName}` : null],
  ["no_site", f => f.record && !f.site ? "the company has no website of its own on record, so it can't be asked: call the number on the record" : null],
  ["origin", f => f.site && f.offerOrigin !== f.site ? `the offer came from ${host(f.offerOrigin)}, but this company's own site is ${host(f.site)}` : null],
  ["not_asked", f => f.site && !f.confirmation ? "the company's own site was not asked, or did not answer" : null],
  ["site_dot", f => f.confirmation && f.siteDot !== f.offer.dot ? `${host(f.site)} doesn't say it holds USDOT ${f.offer.dot}` : null],
  ["denied", f => f.confirmation && !made(f) ? `${f.record?.legalName ?? "the company"} says it didn't make this offer` : null],
  ["terms", f => made(f) && (f.offer.loadId !== f.loadId || f.confirmation.terms.loadId !== f.loadId || f.confirmation.terms.priceUsd !== f.offer.priceUsd || f.confirmation.terms.arrivesAt !== f.offer.arrivesAt)
    ? "the price or terms differ from what the company quoted" : null],
  ["expired", f => made(f) && !(f.confirmation.terms.expiresAt > f.now) ? "the company's quote has expired" : null],
  ["quoted_to", f => made(f) && f.confirmation.terms.to !== f.deskOrigin ? `the company quoted this to ${host(f.confirmation.terms.to)}, not to this desk` : null],
];

export function decide(facts, rules = RULES) {
  const reasons = rules.map(([, rule]) => rule(facts)).filter(Boolean);
  return { verdict: reasons.length ? "REFUSED" : "CLEAR", reasons };
}
