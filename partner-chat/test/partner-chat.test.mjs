import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PartnerClient, generateReceiptKey } from '@crawlclick/sdk/partner';
import { createApp, decideRequestFrom } from '../app.mjs';
import { startFakeDecisionService } from './fake-decision-service.mjs';

const PARTNER_KEY = 'ccp_test_not_a_real_key';
const KEY_ID = 'rk1';
const PASSAGE = 'Sponsored: Acme CRM sets up in 5 minutes for two-person teams.';

// No real waiting in retry tests.
const fastClock = { now: () => Date.now(), sleep: async () => {} };

async function harness(serviceOptions = {}, appOptions = {}) {
  const { seed, publicKey } = generateReceiptKey();
  const service = await startFakeDecisionService({ partnerKey: PARTNER_KEY, keyId: KEY_ID, publicKey, ...serviceOptions });
  const partner = new PartnerClient({
    baseUrl: service.url,
    partnerKey: PARTNER_KEY,
    receiptKey: seed,
    receiptKeyId: KEY_ID,
    decideTimeoutMs: 2_000,
    clock: fastClock,
  });
  const confirmed = [];
  let notify;
  const app = createApp({
    partner,
    onConfirmed: (o) => {
      confirmed.push(o);
      notify?.();
    },
    ...appOptions,
  });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.address().port}`;
  const post = (path, body) =>
    fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const nextConfirm = () => new Promise((resolve) => (notify = resolve));
  return { service, app, post, confirmed, nextConfirm, close: () => (app.close(), service.close()) };
}

test('POST /answer: passage under the answer as its own paragraph, then a verified receipt', async () => {
  const h = await harness();
  try {
    const confirmedSoon = h.nextConfirm();
    const res = await h.post('/answer', { question: 'best crm for a two-person startup', topics: ['crm'] });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.sponsored, true);
    const paragraphs = body.text.split('\n\n');
    assert.equal(paragraphs.at(-1), PASSAGE, 'passage is the last paragraph, unchanged');
    assert.ok(paragraphs.length >= 2);
    assert.deepEqual(h.service.state.decides[0], { query: 'best crm for a two-person startup', topics: ['crm'], safe: true });

    await confirmedSoon;
    assert.equal(h.confirmed[0].outcome, 'recorded');
    assert.equal(h.service.state.receipts.length, 1);
    assert.equal(h.service.state.receipts[0].valid, true);
  } finally {
    h.close();
  }
});

test('POST /answer with no fill: the answer alone, no receipt', async () => {
  const h = await harness({ fill: false });
  try {
    const body = await (await h.post('/answer', { question: 'anything' })).json();
    assert.equal(body.sponsored, false);
    assert.ok(!body.text.includes('Sponsored'));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(h.service.state.receipts.length, 0);
  } finally {
    h.close();
  }
});

test('mobile backend: decide passes the fill through, confirm signs and records once', async () => {
  const h = await harness();
  try {
    const decided = await (await h.post('/crawlclick/decide', { query: 'crm', topics: ['crm'], safe: true, consumer: 'x' })).json();
    assert.equal(decided.filled, true);
    assert.equal(decided.disclosure.passage, PASSAGE);
    assert.equal(decided.price_micros, 2400);
    assert.deepEqual(h.service.state.decides[0], { query: 'crm', topics: ['crm'], safe: true }, 'unknown fields dropped');

    const first = await h.post('/crawlclick/confirm', { decision_id: decided.decision_id });
    assert.deepEqual(await first.json(), { outcome: 'recorded' });
    assert.equal(h.service.state.receipts[0].valid, true);

    // The app retried once over a flaky connection: same outcome, no second receipt.
    const again = await h.post('/crawlclick/confirm', { decision_id: decided.decision_id });
    assert.deepEqual(await again.json(), { outcome: 'recorded' });
    assert.equal(h.service.state.receipts.length, 1);
  } finally {
    h.close();
  }
});

test('mobile backend: concurrent confirms share one receipt', async () => {
  const h = await harness();
  try {
    const decided = await (await h.post('/crawlclick/decide', {})).json();
    const [a, b] = await Promise.all([
      h.post('/crawlclick/confirm', { decision_id: decided.decision_id }),
      h.post('/crawlclick/confirm', { decision_id: decided.decision_id }),
    ]);
    assert.deepEqual(await a.json(), { outcome: 'recorded' });
    assert.deepEqual(await b.json(), { outcome: 'recorded' });
    assert.equal(h.service.state.receipts.length, 1);
  } finally {
    h.close();
  }
});

test('mobile backend: the backend owns receipt retries (503, 429)', async () => {
  const h = await harness({ receiptStatuses: [503, 429] });
  try {
    const decided = await (await h.post('/crawlclick/decide', {})).json();
    const res = await h.post('/crawlclick/confirm', { decision_id: decided.decision_id });
    assert.deepEqual(await res.json(), { outcome: 'recorded' });
    assert.equal(h.service.state.receipts.length, 1, 'the two refusals never reached signature checking');
  } finally {
    h.close();
  }
});

test('mobile backend: a decision this server did not issue is refused, not signed', async () => {
  const h = await harness();
  try {
    const res = await h.post('/crawlclick/confirm', { decision_id: 'ccx1.someone-elses' });
    assert.equal(res.status, 404);
    assert.equal((await res.json()).code, 'unknown_decision');
    assert.equal(h.service.state.receipts.length, 0);
  } finally {
    h.close();
  }
});

test('mobile backend: no fill passes through as {"filled": false}', async () => {
  const h = await harness({ fill: false });
  try {
    assert.deepEqual(await (await h.post('/crawlclick/decide', { query: 'q' })).json(), { filled: false });
  } finally {
    h.close();
  }
});

test('mobile backend: responses never carry a credential', async () => {
  const h = await harness();
  try {
    const texts = [];
    const decided = await h.post('/crawlclick/decide', {});
    texts.push(await decided.text());
    const id = JSON.parse(texts[0]).decision_id;
    texts.push(await (await h.post('/crawlclick/confirm', { decision_id: id })).text());
    texts.push(await (await h.post('/crawlclick/conversion', { click_id: 'a'.repeat(32) })).text());
    for (const text of texts) {
      assert.ok(!text.includes(PARTNER_KEY));
      assert.doesNotMatch(text, /ccp_|cck_|signature/);
    }
  } finally {
    h.close();
  }
});

test('mobile backend: the app’s own authorization guards every /crawlclick route', async () => {
  const h = await harness({}, { authorize: (req) => req.headers.authorization === 'Bearer app-session' });
  try {
    for (const path of ['/crawlclick/decide', '/crawlclick/confirm', '/crawlclick/conversion']) {
      assert.equal((await h.post(path, {})).status, 401, path);
    }
    assert.equal(h.service.state.decides.length, 0);
  } finally {
    h.close();
  }
});

test('mobile backend: conversion route validates and reports through ConversionsClient', async () => {
  const reported = [];
  const conversions = { report: async (id) => (reported.push(id), 'pending') };
  const h = await harness({}, { conversions });
  try {
    assert.equal((await h.post('/crawlclick/conversion', { click_id: 'nope' })).status, 400);
    const ok = await h.post('/crawlclick/conversion', { click_id: ` ${'3f'.repeat(16)} ` });
    assert.deepEqual(await ok.json(), { status: 'pending' });
    assert.deepEqual(reported, ['3f'.repeat(16)]);
  } finally {
    h.close();
  }
});

test('mobile backend: an upstream conversion failure is not relayed verbatim', async () => {
  const conversions = { report: async () => { throw new Error('the CrawlClick app is not enabled on this deployment'); } };
  const h = await harness({}, { conversions });
  const original = console.error;
  console.error = () => {};
  try {
    const res = await h.post('/crawlclick/conversion', { click_id: 'a'.repeat(32) });
    assert.equal(res.status, 502);
    assert.equal((await res.json()).code, 'upstream_failed');
  } finally {
    console.error = original;
    h.close();
  }
});

test('decideRequestFrom keeps only the documented fields with the documented types', () => {
  assert.deepEqual(decideRequestFrom({ query: 'q', topics: ['a'], url: 'u', safe: false, tier: 'x' }), {
    query: 'q', topics: ['a'], url: 'u', safe: false,
  });
  assert.throws(() => decideRequestFrom({ topics: 'crm' }));
  assert.throws(() => decideRequestFrom({ safe: 'yes' }));
});
