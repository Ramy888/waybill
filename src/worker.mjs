// One Cloudflare Worker per site: this file, with SITE naming which one. Static files come from ASSETS.
// scripts/deploy.mjs writes the config and sets each site's own secret, so no site can sign for another.
import { DurableObject } from "cloudflare:workers";
import { handleApi, handleWarehouse, networkOf, plantStore } from "./api.mjs";
import { DEMO_PATH, handleDemo } from "./demo.mjs";
import { JUDGE_API, JUDGE_PAGE, countCall, countName, handleJudge, judgePage, say } from "./judge.mjs";
import { handleDesk, importKeys } from "./release.mjs";
import { SITES, REGISTER, DEV_DOMAINS, LOADS, WAREHOUSE, SLOTS, carriers } from "./world.mjs";
import { siteFor } from "./desk/check.js";

const KEEP_MS = 24 * 3600e3, MAX_BODY = 1_000_000;

// The desk's releases, and the impostor's tries. The kv calls are synchronous, so each method is one step:
// two scans of one code can't both pass, wherever in the world they come from.
export class Store extends DurableObject {
  get kv() { return this.ctx.storage.kv; }
  get(k) { return this.kv.get(k)?.v; }
  async set(k, v) {
    this.kv.put(k, { v, until: Date.now() + KEEP_MS });
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
  }
  #mark(k, field, now) {
    const e = this.kv.get(k);
    if (!e || e.v[field]) return { ok: false, usedAt: e?.v.usedAt };
    this.kv.put(k, { ...e, v: { ...e.v, [field]: now } });
    return { ok: true };
  }
  use(k, now) { return this.get(this.get(k)?.current) === k ? this.#mark(k, "usedAt", now) : { ok: false, replaced: true }; }
  accept(k, now) { return this.#mark(k, "acceptedAt", now); }
  async alarm() {
    let left = 0;
    for (const [k, e] of [...this.kv.list()]) if (e.until <= Date.now()) this.kv.delete(k); else left++;
    if (left) await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
  }
  // The judge link's model calls: one step, so calls at the same moment can't slip past a limit. Kept in a store of its own, which never expires.
  spend(now) {
    const next = countCall(this.kv.get("spent"), now);
    if (next) this.kv.put("spent", next);
    return !!next;
  }
  tryFor(code) { return this.kv.get("tries")?.v.get(code); }
  async addTry(p, now) {
    const m = this.kv.get("tries")?.v ?? new Map(), code = await plantStore({ m }).add(p, now);
    if (code) await this.set("tries", m);
    return code;
  }
}

async function route(request, env) {
  const site = env.SITE, store = env.STORE?.get(env.STORE.idFromName(site));
  if (!env.SIGNING_KEY) throw new Error("SIGNING_KEY is not set"); // never make one up: each instance would have its own
  if (site === "desk" && new URL(request.url).pathname.startsWith(JUDGE_API + "/")) return handleJudge(request, env, env.STORE.get(env.STORE.idFromName(await countName(env))));
  if (site === "desk") return await handleDemo(request) ?? handleDesk(request, { deskOrigin: SITES.desk.origin, register: REGISTER, devDomains: DEV_DOMAINS,
    loads: LOADS, warehouse: siteFor(WAREHOUSE.email, DEV_DOMAINS), keys: await importKeys(JSON.parse(env.SIGNING_KEY)), store });
  if (site === "warehouse") return handleWarehouse(request, { secret: env.SIGNING_KEY, slots: SLOTS, loads: LOADS });
  return handleApi(request, { ...carriers()[site], secret: env.SIGNING_KEY,
    ...(site === "impostor" ? { deskOrigin: SITES.desk.origin, plants: { get: c => store.tryFor(c), add: (p, now) => store.addTry(p, now) } } : {}) });
}

// Every shape the pages read, so a refusal here shows up as a refusal there.
const refuse = (status, reason) => Response.json({ ok: false, released: false, accepted: false, admit: false, reason, reasons: [reason], error: { message: reason } },
  { status, headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": SITES.desk.origin, Vary: "Origin" } });

// Per visitor. The carriers' quote and confirm routes have no limit: they store nothing, and the desk's server calls them
// for every visitor from one shared address, so a limit there would let one person lock everyone out.
const limiterFor = (env, path) => path.startsWith(DEMO_PATH) ? env.DEMO_LIMIT : path.startsWith(JUDGE_API) ? env.JUDGE_LIMIT
  : path === "/api/plant" ? env.TRY_LIMIT // far below the 30 a minute everyone shares (plantStore), so one visitor can't use it all
  : ["/api/release", "/api/accept", "/api/admit"].includes(path) ? env.WRITE_LIMIT : null;

export default {
  async fetch(request, env) {
    const url = new URL(request.url), asset = p => env.ASSETS.fetch(new Request(new URL(p, url), request));
    if (env.SITE === "desk" && url.pathname.startsWith(JUDGE_PAGE)) return judgePage(request, env, asset, env.SITE_MODEL);
    if (!url.pathname.startsWith("/api/")) return url.pathname === "/" ? asset("/index.html") : env.ASSETS.fetch(request);
    const no = url.pathname.startsWith(JUDGE_API + "/") ? say : refuse; // the chat shows a paid router's plain text as written
    try {
      if (request.method === "POST" && !(Number(request.headers.get("content-length") ?? NaN) <= MAX_BODY)) return no(413, "That request is too large.");
      const limiter = limiterFor(env, url.pathname);
      if (limiter && !(await limiter.limit({ key: `${networkOf(request.headers.get("cf-connecting-ip"))} ${url.pathname}` })).success)
        return no(429, "Too many requests from your network. Try again in a minute.");
      return await route(request, env);
    } catch (e) {
      console.error(JSON.stringify({ site: env.SITE, path: url.pathname, error: String(e?.message ?? e) }));
      return no(500, "This site's server had a problem. Nothing was released.");
    }
  },
};
