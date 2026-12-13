# Example publisher site: Field Notes Weekly

A small static site for a fictional gardening publisher, set up the way the
[CrawlClick publisher docs](https://docs.crawlclick.com/publishers/) describe, with a walkthrough of
onboarding to the publisher edge from start to finish.

> **Status: Live, invite-only pilot.** A person at CrawlClick reviews every application at
> [crawlclick.com/request-access](https://www.crawlclick.com/request-access/). You never deploy edge
> code: CrawlClick runs the Worker and attaches your hostname to it.

`fieldnotes.example` is a domain reserved for documentation. Every token, challenge and CNAME target
in this folder is a placeholder.

## Run it

```bash
npm start                  # the origin, on http://localhost:4321/
npm test                   # hermetic: no network
```

No dependencies. Node 22 or later.

## What makes this site ready for CrawlClick

None of this is CrawlClick code. It is ordinary web serving that suits the edge:

| What | Where | Why |
| --- | --- | --- |
| One `<main>` per page | `public/**/*.html` | A disclosed block, if one is inserted for a verified AI crawler, goes before `</main>` (else `</article>`, else `</body>`). |
| UTF-8 HTML, no content coding, well under 2 MiB | `server.mjs` | The proxy only considers a `200` HTML page that meets these limits. Anything else is relayed unchanged. |
| A real `404` for missing pages | `server.mjs` | Any `4xx`/`5xx` makes the Worker fetch your origin directly, so crawlers get your own error page. |
| A question-shaped `h1`, a one-paragraph answer first, `Article` JSON-LD, `llms.txt`, a sitemap | `public/` | Pages that state their answer plainly are easier for any reader, human or AI, to use. |
| `robots.txt` that allows crawlers | `public/robots.txt` | CrawlClick does not change your robots rules. |

What an engine later writes in its answers is measured, never guaranteed.

## Onboarding, step by step

### 1. Register the host and an origin, and verify your domain

In the CrawlClick console, under Publisher → Sites, register the public host
(`www.fieldnotes.example`) and an **origin**: a separate HTTPS hostname the proxy fetches pages from,
which must be a subdomain of the public host (`https://origin.www.fieldnotes.example`), resolve only
to public addresses and present a publicly trusted certificate.

The console shows a challenge once. Publish it as a TXT record
([`dns/fieldnotes.example.zone`](dns/fieldnotes.example.zone) has all three records):

| Type | Name | Value |
| --- | --- | --- |
| `TXT` | `_crawlclick.www.fieldnotes.example` | `crawlclick-site-verification=<challenge>` |

Check it against the same resolver CrawlClick uses before you click Verify:

```bash
CRAWLCLICK_SITE_CHALLENGE=<challenge> npm run check:txt -- www.fieldnotes.example
```

A successful verification returns the activation values, including an edge token, **once**. Treat
the token as a credential: keep it out of source control, screenshots and tickets.
See [Verify your domain](https://docs.crawlclick.com/publishers/verify-domain/).

### 2. Point the public host at CrawlClick

CrawlClick support attaches the hostname to the Worker and gives you a CNAME target. Point
`www.fieldnotes.example` at it and wait for the managed certificate to become active.

From then on the Worker routes each request in a few header checks: a `GET` whose `Accept` allows
HTML goes to CrawlClick when its user agent matches the Worker's AI crawler pattern or it looks like
a navigation from an AI answer engine; everything else goes straight to your origin, unchanged and
cached as before. See [Request routing](https://docs.crawlclick.com/publishers/request-routing/).

### 3. Know the headers

A response from the CrawlClick path carries `X-Crawlclick: served` and
`Cache-Control: private, no-store`. Your origin logs show CrawlClick's fetcher
(`crawlclick/0.1 (+https://www.crawlclick.com/)`), not the AI crawler.
See [Headers and caching](https://docs.crawlclick.com/publishers/headers/).

### 4. Rely on fail-open

Any failure on the CrawlClick path (no answer within the timeout, a network error, a proxy status of
`400` or above) makes the Worker fetch your origin and return its response. A crawler never sees a
CrawlClick error page. See [Failure behaviour](https://docs.crawlclick.com/publishers/fail-open/).

### 5. Run the integration check

The console's Check integration button probes your host twice. Reproduce it from your machine:

```bash
npm run check:integration -- www.fieldnotes.example /
```

which prints the same JSON shape as the console:

```json
{
  "host": "www.fieldnotes.example",
  "path": "/",
  "ready": true,
  "crawler": { "status": 200, "crawlclick_routed": true, "cache_safe": true },
  "human": { "status": 200, "crawlclick_routed": false, "cache_safe": false },
  "message": "Worker routing and fail-safe human bypass are visible from the public Internet",
  "checked_at": 1796342400
}
```

Or with curl, exactly as the docs give it:

```bash
HOST=www.example.com

# 1. Crawler user agent: routed to CrawlClick.
curl -s -o /dev/null -D - \
  -A 'GPTBot/1.2 (+https://openai.com/gptbot)' \
  -H 'Accept: text/html' \
  "https://${HOST}/" | grep -iE '^(HTTP|x-crawlclick|cache-control)'

# 2. Ordinary client: origin path.
curl -s -o /dev/null -D - -H 'Accept: text/html' \
  "https://${HOST}/" | grep -iE '^(HTTP|x-crawlclick|cache-control)'
```

`X-Crawlclick: served` means the request went through the proxy, **not** that it was verified: your
machine is not on OpenAI's published IP ranges, so the proxy relays your page unchanged and bills
nothing. GPTBot is also a training crawler, which never receives a block. Real insertions are only
visible in the console's insertion evidence.
See [Test the integration](https://docs.crawlclick.com/publishers/integration-check/).

## Earnings

Billing is verified-only: a disclosed insertion served to a network-verified crawler or a signed
agent. AI referral signals are measurement only. Terms are on the
[pricing page](https://www.crawlclick.com/pricing/).

## Files

```
server.mjs                  the static origin
public/                     the site: pages, styles.css, robots.txt, llms.txt, sitemap.xml
dns/                        the three DNS records, as placeholders
scripts/check-txt.mjs       check the _crawlclick TXT record via Cloudflare DNS-over-HTTPS
scripts/integration-check.mjs  reproduce the console's integration check
test/                       node --test, no network
```
