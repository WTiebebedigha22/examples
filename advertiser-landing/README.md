# Example: advertiser landing page with a conversion postback

A landing page and checkout for a fictional advertiser (Acme CRM). It keeps the `cc_click` value a
CrawlClick Earn click adds to the landing URL, and when the visitor converts, reports it from the
server with [`@crawlclick/sdk`](https://github.com/crawlclick/crawlclick-js)'s `ConversionsClient`.

> **Status: Coming.** The conversion postback is part of the CrawlClick Earn channel, which is not
> yet in the app stores. Until it is enabled, `POST /v1/conversions` answers `404 not_found` for
> every request. This example handles that: the order completes and the failure is logged. It will
> start reporting without a code change when the channel opens.

Campaigns on the publisher network need no code on your site. This applies only to clicks from the
Earn app.

## Run it

```bash
npm install
CRAWLCLICK_CONVERSION_KEY=cck_… npm start      # or leave it unset to log instead of report
open "http://localhost:8788/crm?cc_click=3f9a0c4e1b7d42a8966e05c3d1f8ab27"
npm test                                       # against a local fake; no network
```

Node 22 or later.

## How it works

1. **Landing.** `GET /crm?cc_click=<32 hex>`: the click id is validated and kept in a first-party
   `HttpOnly; SameSite=Lax` cookie (`Secure` behind HTTPS) for your attribution window, 30 days here.
   Anything that is not 32 hexadecimal characters is ignored. Make sure redirects and consent
   reloads keep the query string, or the click is lost.
2. **Conversion.** `POST /order`: after your own order handling, the server reads the cookie, calls
   `conversions.report(clickId)` and clears the cookie.
3. **Answers.** `accepted`, `pending` and `duplicate` (all `202`) are final; you never resend.
   `pending` means CrawlClick has not settled the click yet and retries it itself for 30 days.
   `unknown_click` (`404`) is final too. The SDK retries only `429`, `500`, `503` and transport
   failures, with backoff, and never retries `400`, `401` or `404`. The route is idempotent per
   click id, so a retry never double-counts.
4. **Never fail the order** because the postback failed.

The `cck_` key is a server secret: it is read from `CRAWLCLICK_CONVERSION_KEY` and never sent to the
browser. A conversion is paid, at the conversion price you set in the console, only when its click
was itself paid. Prices are on [the pricing page](https://www.crawlclick.com/pricing/).

Reference: [Conversion postback](https://docs.crawlclick.com/advertisers/conversions/).
