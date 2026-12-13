// A local stand-in for the CrawlClick decision service, answering the documented shapes of
// contracts/decision-api.md. It checks the bearer key and verifies the Ed25519 receipt signature
// over `crawlclick-receipt-v1\n` + decision_id with the partner's registered public key.
import { createServer } from 'node:http';
import { createPublicKey, verify } from 'node:crypto';

const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export function startFakeDecisionService({ partnerKey, keyId, publicKey, fill = true, receiptStatuses = [] }) {
  const key = createPublicKey({
    key: Buffer.concat([SPKI_PREFIX, Buffer.from(publicKey, 'base64url')]),
    format: 'der',
    type: 'spki',
  });
  const state = { decides: [], receipts: [], recorded: new Set(), issued: new Map() };
  const queue = [...receiptStatuses];
  let n = 0;

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    const reply = (status, payload, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(payload));
    };
    if (req.headers.authorization !== `Bearer ${partnerKey}`) {
      return reply(401, { error: 'invalid partner key', code: 'invalid_key' });
    }
    if (req.url === '/v1/decide') {
      state.decides.push(body);
      if (!fill) return reply(200, { filled: false });
      const id = `ccx1.test-${++n}`;
      const expiresAt = Math.floor(Date.now() / 1000) + 900;
      state.issued.set(id, expiresAt);
      return reply(200, {
        filled: true,
        decision_id: id,
        expires_at: expiresAt,
        sponsored: true,
        disclosure: {
          format: 'inline_prefix',
          label: 'Sponsored',
          passage: 'Sponsored: Acme CRM sets up in 5 minutes for two-person teams.',
          advertiser: 'acme.example',
        },
        campaign_id: 'acme',
        creative_id: 'acme-1',
        landing_url: 'https://acme.example/crm',
        price_micros: 2400,
        marker: 'acme-crm',
      });
    }
    if (req.url === '/v1/decide/receipts') {
      const scripted = queue.shift();
      if (scripted) return reply(scripted, { error: 'busy', code: 'unavailable' }, { 'retry-after': '0' });
      const message = Buffer.from(`crawlclick-receipt-v1\n${body.decision_id}`, 'utf8');
      const valid =
        body.key_id === keyId &&
        typeof body.signature === 'string' &&
        verify(null, message, key, Buffer.from(body.signature, 'base64url'));
      state.receipts.push({ ...body, valid });
      if (!valid) return reply(401, { error: 'receipt signature does not verify', code: 'bad_receipt_signature' });
      if (!state.issued.has(body.decision_id)) return reply(403, { error: 'not your decision', code: 'not_your_decision' });
      if (state.recorded.has(body.decision_id)) return reply(200, { recorded: false, duplicate: true });
      state.recorded.add(body.decision_id);
      return reply(202, { recorded: true, event_id: `dec:${body.decision_id}` });
    }
    reply(404, { error: 'not found', code: 'not_found' });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ url: `http://127.0.0.1:${server.address().port}`, state, close: () => server.close() });
    });
  });
}
