# Example: partner chat, and the backend for mobile apps

A small server for a partner surface (a chat app, an agent search API, a data API) that shows a
disclosed CrawlClick placement under its answer and confirms it with an Ed25519-signed receipt,
built on [`@crawlclick/sdk`](https://github.com/crawlclick/crawlclick-js).

It is also **the backend for mobile apps**: the reference implementation of the three routes the
CrawlClick mobile SDKs ([iOS](https://github.com/crawlclick/crawlclick-ios),
[Android](https://github.com/crawlclick/crawlclick-android),
[Flutter](https://github.com/crawlclick/crawlclick-flutter)) talk to.

> **Status: Coming.** The decision API is built and tested but not yet open to partners. When it
> opens, CrawlClick issues your `ccp_…` key and the decision service base URL, and this server runs
> against it unchanged. The tests run against a local stand-in that answers the documented shapes
> and verifies the Ed25519 signature.

## Run it

```bash
npm install
npm run keygen          # prints the public key to register; the seed goes to stderr
cp .env.example .env    # fill it in, then load it however you load env files
npm start               # http://localhost:8787
npm test                # no network
```

Node 22 or later. Every credential is a **server secret**: the `ccp_` partner key, the receipt seed
and the `cck_` conversion key are read from the environment here and never sent to a browser or
an app.

## The chat route: `POST /answer`

```bash
curl -s localhost:8787/answer -H 'content-type: application/json' \
  -d '{"question": "best crm for a two-person startup", "topics": ["crm"]}'
```

1. **Decide with a deadline.** The SDK asks `/v1/decide` with a 400 ms budget, in parallel with your
   own answer. A slow call, an error or no fill means the answer goes out without a placement.
   `/v1/decide` is never retried.
2. **Show.** `disclosure.passage` goes **after** the finished answer, as its own paragraph,
   unchanged. "Sponsored:" is part of the sentence. It is never handed to a model to work into the
   answer, translated or shortened. See [Show the disclosure](https://docs.crawlclick.com/partners/disclosure/).
3. **Confirm after the answer is out.** Once the response has finished, the server signs
   `crawlclick-receipt-v1\n<decision_id>` and posts it to `/v1/decide/receipts`. Only confirmed
   serves are billed and paid; a decision you did not show costs nothing, so do not confirm it.

The serve log (`crawlclick-serves.jsonl`, via the SDK's `jsonlServeLog`) is your side of
reconciliation. In production, write it to your own durable store.

## The backend for mobile apps: `/crawlclick/*`

A mobile app must never hold a CrawlClick credential, so it cannot call CrawlClick itself. The
mobile SDKs call **your** backend instead, and your backend calls CrawlClick:

```
app (crawlclick-ios / -android / -flutter)  ──►  your backend (this example)  ──►  CrawlClick
              no keys                              ccp_, receipt key, cck_
```

| Route | Body | Answer |
| --- | --- | --- |
| `POST /crawlclick/decide` | `query`, `topics`, `url`, `safe`, all optional (the `/v1/decide` fields; others are dropped) | The decision API's `200` body passed through: a fill, or `{"filled": false}`. On any failure, `{"filled": false}`. |
| `POST /crawlclick/confirm` | `{"decision_id": "…"}` | `{"outcome": "recorded" \| "duplicate" \| "budget_exhausted" \| "expired" \| "refused" \| "gave_up"}` |
| `POST /crawlclick/conversion` | `{"click_id": "<32 hex>"}` | `{"status": "accepted" \| "pending" \| "duplicate" \| "unknown_click"}`. Optional: `404` unless `CRAWLCLICK_CONVERSION_KEY` is set. |

What the backend does on the app's behalf:

- **Signs and sends every receipt, and owns every retry.** The SDK retries `503`, `429` and
  transport failures with exponential backoff from one second, honours `Retry-After`, stops 30
  seconds before `expires_at`, and never retries `400`, `401`, `403` or `410`. The app fires
  `confirm` once (with at most one transport retry) and waits for the outcome.
- **Confirms only what it issued.** `/crawlclick/confirm` accepts a `decision_id` only if this
  server handed it out from `/crawlclick/decide`; anything else is `404 unknown_decision` and is
  never signed. A repeated or concurrent confirm for the same decision joins the first and returns
  its outcome, so the app's retry never sends a second receipt.
- **Never relays credentials or CrawlClick's own error text** to the app.

Two things to change before you ship:

- **Authenticate the app.** `createApp({ authorize })` guards every `/crawlclick/*` route with your
  app's own auth (a signed-in user's token, a session, an attestation check). The example allows
  every request.
- **Share the issued-decision store.** It is in memory here. With more than one replica, keep it in
  a shared store with a TTL of `expires_at`.

The mobile SDKs decide when a placement counts as "shown" (by default: at least 50% visible for at
least one second). The API only requires that you confirm what you showed.

## Files

```
app.mjs                       the routes (createApp)
server.mjs                    starts it from environment variables
scripts/keygen.mjs            generate an Ed25519 receipt key pair
test/fake-decision-service.mjs  a local stand-in that verifies receipt signatures
test/partner-chat.test.mjs    node --test
```

Reference: [Partner decision API](https://docs.crawlclick.com/partners/),
[Sign a receipt](https://docs.crawlclick.com/partners/receipts/),
[Reference client](https://docs.crawlclick.com/partners/reference-client/).
Partner terms are on [the pricing page](https://www.crawlclick.com/pricing/).
