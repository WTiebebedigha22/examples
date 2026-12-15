import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { auditLines, parseCombinedLine } from '../audit.mjs';

const fixture = fileURLToPath(new URL('./fixtures/access.log', import.meta.url));
const registry = {
  last_reviewed: '2026-12-01',
  agents: [{
    id: 'examplebot', vendor: 'Example', product: 'ExampleBot', phase: 'search_index',
    ad_eligible: false, ua_match: ['examplebot'], rdns_suffixes: [],
    ip_range_source: 'https://ranges.example.test/example.json', supports_signature: false,
    signature_agent: null, key_directory: null, docs: 'https://example.test/docs',
  }],
};
const rangeDocument = JSON.stringify({ prefixes: [{ ipv4Prefix: '203.0.113.0/24' }] });
const offlineFetch = async (url) => {
  if (String(url) === 'https://docs.crawlclick.com/crawlers.json') {
    return new Response(JSON.stringify(registry), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (String(url) === 'https://ranges.example.test/example.json') {
    return new Response(rangeDocument, { status: 200 });
  }
  throw new Error(`Unexpected network request: ${url}`);
};

test('parses combined logs including IPv4 and quoted user agents', () => {
  const parsed = parseCombinedLine('203.0.113.10 - - [15/Dec/2026:10:00:00 +0000] "GET /robots.txt HTTP/1.1" 200 123 "-" "ExampleBot/1.0"');
  assert.equal(parsed.ip, '203.0.113.10');
  assert.equal(parsed.userAgent, 'ExampleBot/1.0');
  assert.equal(parseCombinedLine('broken line'), null);
});

test('audits fixture offline and separates verified, refuted and unclaimed traffic', async () => {
  const text = await readFile(fixture, 'utf8');
  const report = await auditLines(text.split(/\r?\n/).filter(Boolean), { fetch: offlineFetch });
  assert.deepEqual(report.summary, { parsed: 3, malformed: 1, claimed: 2 });
  assert.deepEqual(report.agents, [{
    agent: 'examplebot', hits: 2, ip_range: 1, refuted: 1, 'no-evidence': 0,
  }]);
});
