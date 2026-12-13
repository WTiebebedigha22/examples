import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { ConversionsClient } from '@crawlclick/sdk/conversions';
import { createApp } from '../app.mjs';

const KEY = 'cck_test_not_a_real_key';
const CLICK = '3f9a0c4e1b7d42a8966e05c3d1f8ab27';

/** A stand-in for POST /v1/conversions with the documented answers. */
async function fakeCrawlClick({ enabled = true } = {}) {
  const seen = [];
  const settled = new Set();
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const reply = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    seen.push({ path: req.url, auth: req.headers.authorization, body: Buffer.concat(chunks).toString() });
    if (req.method !== 'POST' || req.url !== '/v1/conversions') return reply(404, { error: 'not found', code: 'not_found' });
    if (!enabled) return reply(404, { error: 'the CrawlClick app is not enabled on this deployment', code: 'not_found' });
    if (!req.headers.authorization?.startsWith('Bearer cck_')) return reply(401, { error: 'a conversion key is required', code: 'invalid_key' });
    const { click_id: id } = JSON.parse(seen.at(-1).body);
    if (!/^[0-9a-f]{32}$/i.test(id.trim())) return reply(404, { status: 'unknown_click' });
    if (settled.has(id)) return reply(202, { status: 'duplicate' });
    settled.add(id);
    reply(202, { status: 'pending' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => server.close() };
}

async function start(options) {
  const lines = [];
  const app = createApp({ ...options, log: (l) => lines.push(l) });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${app.address().port}`, lines, close: () => app.close() };
}

const cookieFrom = (res) => res.headers.get('set-cookie')?.split(';')[0];

test('keeps cc_click in an HttpOnly cookie and reports it from the server on conversion', async () => {
  const crawlclick = await fakeCrawlClick();
  const conversions = new ConversionsClient({ conversionKey: KEY, baseUrl: crawlclick.url });
  const site = await start({ conversions });
  try {
    const landing = await fetch(`${site.base}/crm?ref=ai&cc_click=${CLICK}`);
    assert.equal(landing.status, 200);
    const setCookie = landing.headers.get('set-cookie');
    assert.match(setCookie, new RegExp(`^cc_click=${CLICK}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`));
    const html = await landing.text();
    assert.ok(!html.includes(KEY), 'the key never reaches the browser');

    const order = await fetch(`${site.base}/order`, { method: 'POST', headers: { cookie: cookieFrom(landing) } });
    assert.equal(order.status, 200);
    assert.match(order.headers.get('set-cookie'), /^cc_click=; .*Max-Age=0/, 'cookie cleared after reporting');
    assert.deepEqual(crawlclick.seen.map((s) => [s.path, s.auth, JSON.parse(s.body)]), [
      ['/v1/conversions', `Bearer ${KEY}`, { click_id: CLICK }],
    ]);
    assert.deepEqual(site.lines, ['crawlclick conversion pending']);
  } finally {
    site.close();
    crawlclick.close();
  }
});

test('does not keep a malformed cc_click, and reports nothing without one', async () => {
  const crawlclick = await fakeCrawlClick();
  const site = await start({ conversions: new ConversionsClient({ conversionKey: KEY, baseUrl: crawlclick.url }) });
  try {
    const landing = await fetch(`${site.base}/crm?cc_click=not-a-click`);
    assert.equal(landing.headers.get('set-cookie'), null);
    await fetch(`${site.base}/order`, { method: 'POST' });
    await fetch(`${site.base}/order`, { method: 'POST', headers: { cookie: 'cc_click=xyz' } });
    assert.equal(crawlclick.seen.length, 0);
  } finally {
    site.close();
    crawlclick.close();
  }
});

test('the order still completes while the Earn channel is not enabled (404 not_found)', async () => {
  const crawlclick = await fakeCrawlClick({ enabled: false });
  const site = await start({ conversions: new ConversionsClient({ conversionKey: KEY, baseUrl: crawlclick.url }) });
  try {
    const order = await fetch(`${site.base}/order`, { method: 'POST', headers: { cookie: `cc_click=${CLICK}` } });
    assert.equal(order.status, 200);
    assert.equal(crawlclick.seen.length, 1, '404 is not retried');
    assert.match(site.lines[0], /^crawlclick conversion failed: /);
  } finally {
    site.close();
    crawlclick.close();
  }
});

test('Secure is added behind an HTTPS proxy', async () => {
  const site = await start({});
  try {
    const res = await fetch(`${site.base}/?cc_click=${CLICK}`, { headers: { 'x-forwarded-proto': 'https' } });
    assert.match(res.headers.get('set-cookie'), /; Secure$/);
  } finally {
    site.close();
  }
});
