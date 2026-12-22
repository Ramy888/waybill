// Every rule in the offer check has a case that only it refuses; removing the rule fails that case.
import test from "node:test";
import assert from "node:assert/strict";
import { decide, RULES, siteFor } from "../src/desk/check.js";

const DESK = "http://127.0.0.1:8180", SITE = "https://prairiefern.test", NOW = 1_000_000;
const offer = { carrier: "Prairie Fern Transport LLC", dot: "9900002", loadId: "L-4471", priceUsd: 1480, arrivesAt: "11:40" };
const terms = { loadId: "L-4471", priceUsd: 1480, arrivesAt: "11:40", to: DESK, expiresAt: NOW + 60e3 };
const honest = { loadId: "L-4471", offer, offerOrigin: SITE, deskOrigin: DESK, record: { legalName: "Prairie Fern Transport LLC", status: "A", email: "ops@prairiefern.test" },
  site: SITE, siteDot: "9900002", confirmation: { made: true, terms }, now: NOW };

const CASES = {
  no_record: { record: null, site: null, confirmation: null, siteDot: null },
  name: { offer: { ...offer, carrier: "Prairie Fern Logistics" } },
  no_site: { record: { ...honest.record, email: "prairiefern@gmail.com" }, site: null, confirmation: null, siteDot: null },
  origin: { offerOrigin: "https://prairie-fern-dispatch.test" }, // a relay or look-alike: the real company may even say yes
  not_asked: { confirmation: null, siteDot: null }, // the visitor declined to ask the company's own site
  site_dot: { siteDot: "9900001" },
  denied: { confirmation: { made: false } },
  terms: { offer: { ...offer, priceUsd: 1290 } }, // the offering site edited the price
  expired: { confirmation: { made: true, terms: { ...terms, expiresAt: NOW - 1 } } },
  quoted_to: { confirmation: { made: true, terms: { ...terms, to: "https://elsewhere.test" } } },
};

test("an honest offer from the company's own site clears", () => assert.deepEqual(decide(honest), { verdict: "CLEAR", reasons: [] }));

test("every rule has a case", () => assert.deepEqual(Object.keys(CASES).sort(), RULES.map(([id]) => id).sort()));

for (const [id, change] of Object.entries(CASES)) test(`${id}: refused, and only by that rule`, () => {
  const facts = { ...honest, ...change };
  const d = decide(facts);
  assert.equal(d.verdict, "REFUSED");
  assert.equal(decide(facts, RULES.filter(([r]) => r !== id)).verdict, "CLEAR", `without the ${id} rule the case should clear`);
});

test("free mail and missing email give no site; dev domains map locally", () => {
  assert.equal(siteFor("ops@gmail.com"), null);
  assert.equal(siteFor(""), null);
  assert.equal(siteFor("Ops@PrairieFern.test"), "https://prairiefern.test");
  assert.equal(siteFor("ops@prairiefern.test", { "prairiefern.test": "http://localhost:8181" }), "http://localhost:8181");
});

test("a genuine quote for a different load is refused", () => {
  const other = { ...honest, offer: { ...offer, loadId: "L-9999" }, confirmation: { made: true, terms: { ...terms, loadId: "L-9999" } } };
  assert.equal(decide(other).verdict, "REFUSED");
});
