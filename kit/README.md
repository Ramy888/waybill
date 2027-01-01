# Answer "is this you?" for your trucking company

Thieves win loads by quoting under a real carrier's name. This kit gives a carrier one small website that answers a shipper's agents when they ask "did you make this offer?". It has one secret, no database and no monthly server to look after.

It comes set up for a made-up company, Example Carrier LLC, so you can see it work before you change anything.

## Run it on your computer

You need [Node 22 or newer](https://nodejs.org) and git. In an empty folder:

```sh
git clone https://github.com/cognizant-ai-labs/agentic-web vendor/agentic-web
git -C vendor/agentic-web checkout e6dff3da8360aa374c775ca04c8e79b584e14475
git clone https://github.com/Ramy888/waybill
cd waybill
node kit/kit.mjs dev
```

The first two lines fetch the sponsor's agent runtime, at the version this was tested with. The last line builds the site and runs it at http://localhost:8790. The first run downloads Cloudflare's tool, so give it a minute.

Leave it running. In a second terminal, in the same `waybill` folder, ask it:

```sh
node kit/kit.mjs ask http://localhost:8790
```

You should see:

```
USDOT number this site says it holds: 9900077
Offer on load L-1001: $1250, there by 14:15, truck EX-19
"Is this you?" about that offer: Yes, that's ours.
"Is this you?" about the same offer signed by someone else: No, we didn't make this offer.

This site answers "is this you?" correctly.
```

## Make it yours

Edit `kit/carrier.json`, then stop the site (Ctrl-C) and start it again.

| Field | What to put |
|---|---|
| `legalName` | your company's name exactly as on your federal (FMCSA) record |
| `usdot` | your USDOT number |
| `offers` | your current offers, by the shipper's load id: price in whole dollars, arrival time, and the truck you will send |

A mistake is reported in words, and nothing is built.

## Put it online

This uses a [Cloudflare](https://dash.cloudflare.com/sign-up) account.

```sh
npx wrangler@4.177.0 login
node kit/kit.mjs deploy
node kit/kit.mjs ask https://<the address it printed>
```

If your login has several Cloudflare accounts, set `CLOUDFLARE_ACCOUNT_ID` first. The first deploy makes the site's secret and sends it straight to Cloudflare. It is never shown or saved on your computer. After you change `carrier.json`, run `deploy` again; the secret stays the same.

**It must answer on your own domain.** A shipper's desk takes the email address on your federal record, `dispatch@yourcompany.com`, and asks `https://yourcompany.com`. An answer from any other address doesn't count, because a thief could set one up too.

- No website there yet: in the Cloudflare dashboard, add `yourcompany.com` to the Worker as a custom domain.
- Already a website there: keep it, and send only these paths to the Worker with Cloudflare routes: `/agent-manifest.json`, `/api/quote`, `/api/confirm`, `/bridge/*`, `/runtime/*`.
- Free email (Gmail, Yahoo and so on) on your record: update the record with an address on your own domain first. Until then a desk is told to phone you.

We have tested the kit on a computer. We haven't yet tested these two domain setups on a real company's domain.

## What it does and doesn't do

- **Works with any desk that runs the check** and finds you in its carrier register. The check then asks your site by itself.
- **Waybill's own demo desk won't clear you.** Its sample load uses fictional companies only. Its "Look up a real carrier" box does read your site: it says whether your site claims your number.
- **It answers offers in `carrier.json`.** To quote from your own dispatch system, have it write that file, or call `issue()` in `src/api.mjs` with the same secret.
- **It can't accept a load for a driver.** The demo carriers can; the kit leaves that out.

## Security notes

- **The secret is what makes a "yes" mean something.** Each offer gets an id that only your secret can make. Whoever has the secret can answer yes in your name.
- **If it leaks, replace it:** `npx wrangler@4.177.0 secret put SIGNING_KEY --config kit/dist/wrangler.json`, with a long random value. Offers already given out stop being confirmed; they last 30 minutes anyway.
- **Your offers are public.** Anyone who asks for a load id gets its price, time and truck. List only what you'd tell any caller, and remove an offer once the load is gone.
- **Everything rests on the email on your federal record.** Someone who takes over that record, your domain or your Cloudflare account can answer as you.
- **A copied offer is still refused.** A thief can pass on your genuine offer, but the desk sees it didn't come from your site.
- **Nothing is stored,** and the visitor's AI key never reaches this site's server.

## Use the check on its own

The rules that decide are one file with no dependencies, `src/desk/check.js`. You collect the facts; it returns the verdict and the reasons.

```js
import { decide, siteFor } from "./src/desk/check.js";

const record = { legalName: "Example Carrier LLC", status: "A", email: "dispatch@example-carrier.com" }; // from the carrier register
const offer = { carrier: "Example Carrier LLC", dot: "9900077", loadId: "L-1001", priceUsd: 1250, arrivesAt: "14:15" };
const site = siteFor(record.email); // https://example-carrier.com, or null for free email
const terms = { loadId: "L-1001", priceUsd: 1250, arrivesAt: "14:15", to: "https://my-desk.com", expiresAt: Date.now() + 60_000 };

console.log(decide({
  loadId: "L-1001", offer, record, site, deskOrigin: "https://my-desk.com", now: Date.now(),
  offerOrigin: "https://example-carrier-dispatch.com",  // where the offer really came from
  siteDot: "9900077",                                   // waybill.usdot in the site's /agent-manifest.json
  confirmation: { made: true, terms },                  // the site's reply to POST /api/confirm { quoteId }
}));
// REFUSED: the offer came from example-carrier-dispatch.com, but this company's own site is example-carrier.com
```

`src/release.mjs` shows a server that collects these facts itself and signs a release only on CLEAR.
