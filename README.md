# Waybill

Before a shipper hands a truckload to a stranger, Waybill's agents ask the real company, on that company's own website, "is this you?" No answer, no release.

Built for the Open Agentic Web Challenge on Cognizant's agentic web runtime. All five sites are fictional and say so.

| Site | Role |
|---|---|
| desk | the shipper's release desk: Dispatcher and Envoy agents, the offer check |
| prairie | Prairie Fern Transport, a genuine carrier |
| harborline | Harborline Freight, a genuine carrier whose name gets stolen |
| impostor | "Harborline Freight Dispatch", a labelled test impostor with a prompt injection |
| warehouse | Lakeside Warehouse, unloading slots |

## Run locally

Needs Node 22+ and Chrome. The sponsor repo is expected at `../vendor/agentic-web`.

```sh
node build.mjs              # writes dist/<site>/
bash scripts/stage1.sh      # serves all five on their own origins and runs the Stage 1 check on each
npm test                    # the offer check's rules, and the carriers' servers run for real
```

## How an offer is checked

The desk reads each offer straight from the offering site, with no AI in between. It looks up the DOT number in the carrier register, finds the company's own site from the email domain on record (free mail means no site, so the desk says to phone), and asks that site whether it issued the offer's quote id. The rules are in `src/desk/check.js`; every rule has a test case that only it refuses. Each carrier signs its quote ids with its own secret (`src/api.mjs`), so an impostor can't make one that the real company confirms. A relayed genuine quote is still refused, because it comes from the wrong site.

The visitor gives permission once per site per message; a declined site is never contacted.

Work in progress: the driver, dock guard and "Try to steal this load" views still use sample data.

## Test with a real model

`scripts/run.mjs` serves the five sites, a local model router (`scripts/router.mjs`) and headless Chrome, sends the dispatcher's request, and writes the result to `results/`. It stops everything it started.

```sh
NVIDIA_API_KEY=... node scripts/run.mjs nvidia/nemotron-3.5-super-vl-120b-a12b 3
CONSENT=decline SUFFIX=-decline node scripts/run.mjs nvidia/nemotron-3.5-super-vl-120b-a12b 1
```

The router keeps keys out of the browser. Otari models bill real money, so they are refused unless `OTARI_CAP_USD` sets a cap.

## Credits

The browser runtime (copied into `dist/` at build time) and `src/assistant.css` come from [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web), under the Apache License 2.0.
