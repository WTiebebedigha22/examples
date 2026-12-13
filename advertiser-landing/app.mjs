// An advertiser's landing page and checkout that report CrawlClick Earn conversions.
//
// Rules from https://docs.crawlclick.com/advertisers/conversions/:
// - A person who taps an offer in the CrawlClick Earn app arrives with `cc_click`, 32 hexadecimal
//   characters, added to your landing URL. Keep it: redirects or consent reloads that drop the
//   query lose the click.
// - Store it with the visitor (server-side session or a first-party HttpOnly cookie) for as long
//   as your own attribution window.
// - When the visitor converts, POST it from your server to /v1/conversions with your `cck_` key.
//   accepted, pending and duplicate are all final. Clicks without `cc_click` are not reported.
// - The key is a server secret. It is never sent to the browser.
//
// Status: Coming. Until CrawlClick enables the Earn channel, /v1/conversions answers every request
// with 404 not_found. This page treats that like any other failed postback: the order still
// completes, and the error is logged.
import { createServer } from 'node:http';
import { captureClickId, isClickId } from '@crawlclick/sdk/conversions';

const COOKIE = 'cc_click';
const ATTRIBUTION_DAYS = 30; // your own attribution window

function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function secure(req) {
  return req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted === true;
}

function clickCookie(value, req, maxAge) {
  return [
    `${COOKIE}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
    ...(secure(req) ? ['Secure'] : []),
  ].join('; ');
}

function page(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} · Acme CRM</title>
  <style>
    body { font: 1rem/1.6 system-ui, sans-serif; max-width: 36rem; margin: 3rem auto; padding: 0 1.25rem; color: #1b1d21; }
    h1 { font-size: 1.8rem; line-height: 1.2; }
    button { font: inherit; padding: 0.6rem 1.1rem; border: 0; border-radius: 6px; background: #3451d1; color: #fff; cursor: pointer; }
    .muted { color: #5c6270; font-size: 0.9rem; }
  </style>
</head>
<body>
${body}
  <p class="muted">Acme CRM is a fictional advertiser used by the CrawlClick examples.</p>
</body>
</html>`;
}

/**
 * @param {object} options
 * @param {{ report(clickId: string): Promise<string> }} [options.conversions] A ConversionsClient.
 *   Without one, conversions are logged but not reported (local development).
 * @param {(line: string) => void} [options.log]
 */
export function createApp({ conversions, log = console.log } = {}) {
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' };

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/crm')) {
      // Keep cc_click from any landing request; ignore anything that is not 32 hex characters.
      const click = captureClickId(url);
      if (click) headers['set-cookie'] = clickCookie(click, req, ATTRIBUTION_DAYS * 86_400);
      res.writeHead(200, headers);
      res.end(
        page(
          'Set up a CRM in five minutes',
          `  <h1>Acme CRM sets up in five minutes for two-person teams</h1>
  <p>Shared inbox, one pipeline, no seats to count.</p>
  <form method="post" action="/order"><button type="submit">Start the free plan</button></form>`,
        ),
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/order') {
      // ...your own order handling happens here first...
      const click = cookies(req)[COOKIE];
      if (isClickId(click)) {
        headers['set-cookie'] = clickCookie('', req, 0); // a conversion is counted once per click
        if (conversions) {
          try {
            const status = await conversions.report(click);
            log(`crawlclick conversion ${status}`); // accepted | pending | duplicate | unknown_click
          } catch (error) {
            // Never fail the order because the postback failed.
            log(`crawlclick conversion failed: ${error.message}`);
          }
        } else {
          log('crawlclick conversion not reported: CRAWLCLICK_CONVERSION_KEY is not set');
        }
      }
      res.writeHead(200, headers);
      res.end(page('Welcome', '  <h1>You are on the free plan</h1>\n  <p>Check your email to finish setting up.</p>'));
      return;
    }

    res.writeHead(404, headers);
    res.end(page('Not found', '  <h1>Not found</h1>'));
  });
}
