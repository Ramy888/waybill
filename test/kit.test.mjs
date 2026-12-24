// The starter kit, with a carrier the demo has never heard of: its site is built and served, then our real desk server asks it.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { askSite, buildKit, readCarrier } from "../kit/kit.mjs";
import worker from "../kit/worker.mjs";
import { handleWarehouse, issue } from "../src/api.mjs";
import { decide } from "../src/desk/check.js";
import { handleDesk, memoryStore, newKeys } from "../src/release.mjs";

const CARRIER = { legalName: 'Tumble & "Weed" Haulage <LLC>', usdot: 9900311, offers: { "PO_77-A": { priceUsd: 2100, arrivesAt: "09:45", truck: "TW-5" } } }; // number, not text, as people will type it
const DESK = "https://some-shipper.example", WH = "wh-secret";

// Runs a fetch handler on a free port of this computer.
async function serve(handler) {
  const srv = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await handler(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, body: req.method === "POST" ? Buffer.concat(chunks) : undefined }));
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  return { origin: `http://127.0.0.1:${srv.address().port}`, close: () => { srv.closeAllConnections(); srv.close(); } };
}

test("a carrier's own site from the kit answers \"is this you?\", and a real desk signs a release on that answer only", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "waybill-kit-")), open = [];
  try {
    buildKit(CARRIER, out);
    const { CARRIER: vars } = JSON.parse(readFileSync(path.join(out, "wrangler.json"), "utf8")).vars;
    const ASSETS = { fetch: async r => { const f = path.join(out, "site", new URL(r.url).pathname); return existsSync(f) ? new Response(readFileSync(f)) : new Response("", { status: 404 }); } };
    const env = { CARRIER: vars, ASSETS, SIGNING_KEY: "the carrier's own" };
    const site = await serve(r => worker.fetch(r, env)); open.push(site);
    const wh = await serve(r => handleWarehouse(r, { secret: WH, slots: ["10:00"], loads: ["PO_77-A"] })); open.push(wh);

    const said = []; assert.equal(await askSite(site.origin, "PO_77-A", l => said.push(l)), true, said.join("\n"));
    assert.match(said.join("\n"), /holds: 9900311[\s\S]*Yes, that's ours[\s\S]*No, we didn't make this offer/);
    assert.equal(await askSite(site.origin, "PO-OTHER", () => {}), false);
    const page = await (await fetch(site.origin + "/")).text();
    assert.match(page, /Tumble &amp; &quot;Weed&quot; Haulage &lt;LLC&gt;/); assert.doesNotMatch(page, /\{\{|<LLC>/);

    // The desk server as it is, with this carrier in its register. It asks the kit's site for everything itself.
    const register = { 9900311: { legalName: CARRIER.legalName, status: "A", email: "ops@tumble.test" } }, keys = await newKeys();
    const ask = async (over = {}) => {
      const bookingId = await issue(WH, { kind: "booking", loadId: "PO_77-A", at: "10:00", carrier: CARRIER.legalName, truck: "TW-5", to: DESK, expiresAt: Date.now() + 60e3 });
      const cfg = { deskOrigin: DESK, register, devDomains: { "tumble.test": site.origin, "wh.test": wh.origin }, loads: ["PO_77-A"], warehouse: wh.origin, keys, store: memoryStore(), ...over };
      return (await handleDesk(new Request(DESK + "/api/release", { method: "POST", body: JSON.stringify({ loadId: "PO_77-A", dot: "9900311", bookingId }) }), cfg)).json();
    };
    const good = await ask(); assert.equal(good.released, true, JSON.stringify(good)); assert.equal(good.claims.truck, "TW-5");

    // The federal record gives this DOT number to another company.
    const other = { 9900311: { ...register[9900311], legalName: "Somebody Else Inc" } };
    assert.match(JSON.stringify(await ask({ register: other })), /belongs to Somebody Else Inc/);
    // A thief runs the same kit under this carrier's name and number, with a key of their own.
    const thief = await serve(r => worker.fetch(r, { ...env, SIGNING_KEY: "the thief's own" })); open.push(thief);
    const post = async (at, route, body) => (await fetch(`${at}/api/${route}`, { method: "POST", body: JSON.stringify(body) })).json();
    const offer = await post(thief.origin, "quote", { loadId: "PO_77-A", to: DESK }), confirmation = await post(site.origin, "confirm", { quoteId: offer.quoteId });
    const v = decide({ loadId: "PO_77-A", offer, offerOrigin: thief.origin, deskOrigin: DESK, record: register[9900311], site: site.origin, siteDot: "9900311", confirmation, now: Date.now() });
    assert.equal(v.verdict, "REFUSED"); assert.match(v.reasons.join("; "), /own site is[\s\S]*didn't make this offer/);
    // Without its key the site answers nothing, so nothing is released.
    delete env.SIGNING_KEY; const mute = await ask(); assert.equal(mute.released, false);
    env.SIGNING_KEY = "x"; for (const route of ["accept", "plant", "acceptance-check"]) assert.equal((await fetch(`${site.origin}/api/${route}`, { method: "POST", body: "{}" })).status, 404, route);
  } finally { for (const s of open) s.close(); rmSync(out, { recursive: true, force: true }); }
});

test("a mistake in carrier.json is named, not built", () => {
  const offer = CARRIER.offers["PO_77-A"], bad = (over, re) => assert.throws(() => readCarrier({ ...CARRIER, ...over }), re);
  assert.equal(readCarrier(CARRIER).usdot, "9900311");
  bad({ legalName: " " }, /legalName/); bad({ usdot: "USDOT 12" }, /digits only/); bad({ usdot: undefined }, /usdot/);
  bad({ offers: { "a b": offer } }, /load id/); bad({ offers: { A: { ...offer, priceUsd: "2100" } } }, /priceUsd/); bad({ offers: { A: { ...offer, arrivesAt: "9:45" } } }, /arrivesAt/); bad({ offers: { A: { ...offer, truck: "" } } }, /truck/);
});

test("the example in the kit's README, using the check on its own, runs as printed", async () => {
  const md = readFileSync(path.join(import.meta.dirname, "../kit/README.md"), "utf8"), code = /```js\n([\s\S]*?)```/.exec(md)[1];
  const src = code.replace('"./src/desk/check.js"', JSON.stringify(new URL("../src/desk/check.js", import.meta.url).href)).replace(/console\.log\(([\s\S]*)\);/, "export const got = $1;");
  const { got } = await import("data:text/javascript," + encodeURIComponent(src));
  assert.equal(got.verdict, "REFUSED"); assert.deepEqual(got.reasons, [/\/\/ (?:-> )?REFUSED: (.*)/.exec(code)[1]]);
});
