import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createSite } from '../server.mjs';
import { integrationCheck, validPath, CRAWLER_UA } from '../scripts/integration-check.mjs';
import { checkTxt, expectedValue, unquote } from '../scripts/check-txt.mjs';

let server;
let base;

before(async () => {
  server = createSite();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

test('pages are UTF-8 HTML with a <main> for the block to go before', async () => {
  for (const path of ['/', '/about', '/articles/raised-beds-in-clay-soil', '/articles/saving-tomato-seed']) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(res.headers.get('content-encoding'), null);
    const html = await res.text();
    assert.match(html, /<main>[\s\S]*<\/main>/, path);
    assert.ok(Buffer.byteLength(html) < 2 * 1024 * 1024);
    assert.equal(html.match(/<h1>/g)?.length, 1, `${path} has one h1`);
  }
});

test('articles carry Article JSON-LD that parses', async () => {
  const dir = new URL('../public/articles/', import.meta.url);
  for (const name of await readdir(dir)) {
    const html = await readFile(new URL(name, dir), 'utf8');
    const json = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1];
    const data = JSON.parse(json);
    assert.equal(data['@type'], 'Article');
    assert.ok(data.headline && data.datePublished && data.author.name);
  }
});

test('missing pages are a real 404, which makes the Worker fall back to the origin', async () => {
  const res = await fetch(`${base}/no-such-page-404`, { headers: { 'user-agent': CRAWLER_UA } });
  assert.equal(res.status, 404);
});

test('robots.txt allows everyone and llms.txt lists every article', async () => {
  const robots = await (await fetch(`${base}/robots.txt`)).text();
  assert.match(robots, /^User-agent: \*\nAllow: \/$/m);
  assert.doesNotMatch(robots, /^Disallow: \/\s*$/m);
  const llms = await (await fetch(`${base}/llms.txt`)).text();
  assert.match(llms, /^# Field Notes Weekly/);
  for (const name of await readdir(new URL('../public/articles/', import.meta.url))) {
    assert.ok(llms.includes(`/articles/${name.replace(/\.html$/, '')}`), name);
  }
});

test('path traversal stays inside public/', async () => {
  const res = await fetch(`${base}/..%2fserver.mjs`);
  assert.equal(res.status, 404);
});

// A stand-in for the public host: it imitates only what the integration check can observe,
// the two response headers on the CrawlClick path. It is not the Worker.
function fakeEdge({ routeCrawler = true, routeHuman = false, status = 200 } = {}) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    const ua = init.headers['user-agent'];
    const routed = ua.startsWith('GPTBot') ? routeCrawler : routeHuman;
    const headers = routed
      ? { 'x-crawlclick': 'served', 'cache-control': 'private, no-store' }
      : { 'cache-control': 'public, max-age=300' };
    return new Response('<html></html>', { status, headers });
  };
  return { impl, calls };
}

test('integration check: ready when the crawler is routed and the human is not', async () => {
  const edge = fakeEdge();
  const result = await integrationCheck({ host: 'www.fieldnotes.example', fetch: edge.impl, now: () => 1796342400000 });
  assert.deepEqual(result, {
    host: 'www.fieldnotes.example',
    path: '/',
    ready: true,
    crawler: { status: 200, crawlclick_routed: true, cache_safe: true },
    human: { status: 200, crawlclick_routed: false, cache_safe: false },
    message: 'Worker routing and fail-safe human bypass are visible from the public Internet',
    checked_at: 1796342400,
  });
  assert.equal(edge.calls[0].url, 'https://www.fieldnotes.example/');
  for (const { init } of edge.calls) {
    assert.equal(init.headers.accept, 'text/html,application/xhtml+xml');
    assert.equal(init.redirect, 'manual');
  }
});

test('integration check: not ready when the hostname is not attached', async () => {
  const result = await integrationCheck({ host: 'www.fieldnotes.example', fetch: fakeEdge({ routeCrawler: false }).impl });
  assert.equal(result.ready, false);
  assert.match(result.message, /not ready/);
});

test('integration check: not ready when the browser probe is routed', async () => {
  const result = await integrationCheck({ host: 'h.example', fetch: fakeEdge({ routeHuman: true }).impl });
  assert.equal(result.ready, false);
});

test('integration check: not ready on a 5xx', async () => {
  const result = await integrationCheck({ host: 'h.example', fetch: fakeEdge({ status: 503 }).impl });
  assert.equal(result.ready, false);
});

test('integration check: against the local origin, nothing is routed', async () => {
  const result = await integrationCheck({ host: 'localhost', base });
  assert.equal(result.crawler.crawlclick_routed, false);
  assert.equal(result.ready, false);
});

test('integration check refuses the paths the console refuses', () => {
  for (const bad of ['', 'a', '//x', '/a#b', '/a\nb', `/${'a'.repeat(2048)}`]) assert.equal(validPath(bad), false, bad);
  for (const good of ['/', '/articles/x?y=1', `/${'a'.repeat(2047)}`]) assert.equal(validPath(good), true, good);
});

test('TXT check matches one exact, unquoted answer and ignores the rest', async () => {
  const challenge = 'ab'.repeat(32);
  let asked;
  const resolver = async (url) => {
    asked = url;
    return Response.json({
      Answer: [
        { type: 16, data: '"v=spf1 -all"' },
        { type: 16, data: `"crawlclick-site-verification=${challenge}"` },
      ],
    });
  };
  const result = await checkTxt({ host: 'www.fieldnotes.example', challenge, fetch: resolver });
  assert.equal(result.matches, true);
  assert.equal(asked, 'https://cloudflare-dns.com/dns-query?name=_crawlclick.www.fieldnotes.example&type=TXT');

  const stale = async () => Response.json({ Answer: [{ type: 16, data: `"crawlclick-site-verification=${'cd'.repeat(32)}"` }] });
  assert.equal((await checkTxt({ host: 'h.example', challenge, fetch: stale })).matches, false);
  assert.equal((await checkTxt({ host: 'h.example', challenge, fetch: async () => Response.json({}) })).matches, false);
});

test('TXT helpers', () => {
  assert.throws(() => expectedValue('short'));
  assert.equal(unquote('"abc" "def"'), 'abcdef');
});
