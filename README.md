# CrawlClick examples

Runnable examples of every way a developer integrates with [CrawlClick](https://www.crawlclick.com/),
the ad network for AI search. Each folder stands alone, has its own README and runs its tests
without a network.

| Example | Who it is for | Status of the surface |
| --- | --- | --- |
| [`publisher-site/`](publisher-site/) | Publishers. **The example site**: a small static publisher site set up for the CrawlClick edge, with an onboarding walkthrough, a TXT-record check and a script that reproduces the console's integration check. No dependencies. | Live (invite-only pilot) |
| [`advertiser-landing/`](advertiser-landing/) | Advertisers on the CrawlClick Earn channel. A landing page that keeps `cc_click` and reports the conversion from the server. | Coming |
| [`partner-chat/`](partner-chat/) | Chat apps, agent search APIs and data APIs. Shows a disclosed placement under an answer and confirms it with a signed receipt. Also **the backend for mobile apps** using the CrawlClick iOS, Android and Flutter SDKs. | Coming |
| [`log-audit/`](log-audit/) | Site owners and operators. Audits nginx/Apache combined access logs to count AI crawler claims verified by published IP ranges, refuted by those ranges, or lacking evidence. | Live |

"Coming" means the surface is built and tested but not yet open: the examples run against local
stand-ins that answer the documented shapes, and will run against CrawlClick unchanged when the
surface opens. The current status of each surface is on
[docs.crawlclick.com/start/status](https://docs.crawlclick.com/start/status/).

```bash
cd publisher-site && npm test
cd advertiser-landing && npm install && npm test
cd partner-chat && npm install && npm test
cd log-audit && npm install && npm test
```

Node 22 or later.

## Rules every example follows

- **Credentials are server secrets**, read from environment variables (`CRAWLCLICK_PARTNER_KEY`,
  `CRAWLCLICK_RECEIPT_KEY`, `CRAWLCLICK_CONVERSION_KEY`, …) and never sent to a browser or an app.
- **Disclosure is never removed.** A placement is shown with its "Sponsored:" passage as written.
- **Nothing is promised.** CrawlClick measures what AI engines read and write; it never guarantees a
  citation, mention, ranking or referral. Prices and terms are on
  [the pricing page](https://www.crawlclick.com/pricing/).
- **Money is integer micro-dollars** (`price_micros`), never floating point.
- Domains are reserved documentation names (`*.example`), and every token is a placeholder.

## Related

- Docs: [docs.crawlclick.com](https://docs.crawlclick.com/) ·
  [llms.txt](https://docs.crawlclick.com/llms.txt)
- SDKs: [crawlclick-js](https://github.com/crawlclick/crawlclick-js) ·
  [crawlclick-python](https://github.com/crawlclick/crawlclick-python) ·
  [crawlclick-cli](https://github.com/crawlclick/crawlclick-cli)
- Data: [crawler-registry](https://github.com/crawlclick/crawler-registry)

## License

[Apache-2.0](LICENSE).
