// The federal register lookup: only a clear answer counts, and an outage is never "no record".
import test from "node:test";
import assert from "node:assert/strict";
import { lookup } from "../src/desk/federal.js";
import { siteFor } from "../src/desk/check.js";

const ROW = { dot_number: "80806", legal_name: "J B HUNT TRANSPORT INC", status_code: "A", phone: "4798200000", email_address: "some.person@JBHUNT.com", phy_city: "LOWELL", phy_state: "AR", mcs150_date: "20250707" };
const reply = (body, status = 200) => async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const state = async get => (await lookup("80806", get)).state;
const bare = async get => { const { state, asOf, ...rest } = await lookup("80806", get); assert.deepEqual(rest, {}, "a failed lookup carried part of a record"); return state; };

test("a record is shown with its domain, never the person's mailbox", async () => {
  const r = await lookup("80806", reply([ROW]));
  assert.deepEqual([r.state, r.name, r.place, r.updated, r.domain, r.site], ["active", "J B HUNT TRANSPORT INC", "LOWELL, AR", "2025-07-07", "jbhunt.com", "https://jbhunt.com"]);
  assert.doesNotMatch(JSON.stringify(r), /some\.person/);
  for (const phone of ["0000000000", "7870000000", "9999999999", ""]) assert.equal((await lookup("80806", reply([{ ...ROW, phone }]))).phone, null, phone);
  assert.equal(r.phone, "4798200000");
  const two = await lookup("80806", reply([{ ...ROW, email_address: "a@x.com;john.doe@y.com" }]));
  assert.deepEqual([two.domain, two.site, two.hasEmail], [null, null, true]); assert.doesNotMatch(JSON.stringify(two), /john/);
  assert.equal(await state(reply([{ ...ROW, status_code: "I" }])), "inactive"); assert.equal(await state(reply([{ ...ROW, status_code: "P" }])), "pending");
});

test("only an empty list means no record; every failure is can't check", async () => {
  assert.equal(await state(reply([])), "no_record");
  const bad = { "network down": async () => { throw new TypeError("Failed to fetch"); }, timeout: async () => { throw new DOMException("late", "TimeoutError"); },
    "500 with a list": reply([], 500), "429": reply({ message: "slow down" }, 429), "an error object": reply({ error: true }), "not JSON": reply("<html>maintenance</html>"), null: reply(null),
    "another number": reply([{ ...ROW, dot_number: "1" }]), "a null row": reply([null]), "no name": reply([{ ...ROW, legal_name: undefined }]), "no status": reply([{ ...ROW, status_code: undefined }]), "an unknown status": reply([{ ...ROW, status_code: "X" }]) };
  for (const [what, get] of Object.entries(bad)) assert.equal(await bare(get), "cant_check", what);
});

test("a number that isn't one never reaches the register", async () => {
  for (const dot of ["", "0", "abc", "123456789", "1&$where=1=1", "12 34"]) assert.equal((await lookup(dot, () => assert.fail("asked for " + dot))).state, "bad_number", dot);
});

test("no site of its own: no email, public mail, or a malformed domain", async () => {
  for (const email of [undefined, "a@gmail.com", "a@COMCAST.net", "a@centurytel.net", "a@gmail.", "a@x.com;b@y.com", "a@10.0.0.10", "a@localhost", "a@evil.com/x"]) assert.equal(siteFor(email), null, String(email));
  assert.equal(siteFor("ops@prairiefern.test", { "prairiefern.test": "http://localhost:8181" }), "http://localhost:8181");
});
