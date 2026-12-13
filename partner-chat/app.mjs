// A partner surface that answers questions and shows a disclosed CrawlClick placement under the
// answer, plus the backend routes the CrawlClick mobile SDKs call.
//
// Two kinds of client use this server:
//
// 1. A chat UI (web or anything else) calls `POST /answer`. The server answers, asks CrawlClick for
//    a placement, puts `disclosure.passage` under the answer as its own paragraph, sends the
//    response, and only then confirms the placement with a signed receipt.
//
// 2. A mobile app built with crawlclick-ios / crawlclick-android / crawlclick-flutter calls the
//    three `/crawlclick/*` routes. The app never holds a CrawlClick credential: the `ccp_` partner
//    key, the Ed25519 receipt key and the `cck_` conversion key stay on this server. The app shows
//    the placement and tells this server when it was shown; this server signs and sends the receipt.
//
// Contract and rules: https://docs.crawlclick.com/partners/ (decide, disclosure, receipts,
// reference client) and https://docs.crawlclick.com/advertisers/conversions/.
import { createServer } from 'node:http';
import { render } from '@crawlclick/sdk/partner';
import { isClickId } from '@crawlclick/sdk/conversions';

const MAX_BODY_BYTES = 16 * 1024;
const DECIDE_FIELDS = ['query', 'topics', 'url', 'safe'];

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function readJson(req) {
  if (!(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
    throw new HttpError(415, 'unsupported_media_type', 'send application/json');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'too_large', 'request body is too large');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new HttpError(400, 'bad_request', 'body must be a JSON object');
  }
}

function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  });
  res.end(text);
}

/**
 * Keep only the documented `/v1/decide` fields, with their documented types. The decision service
 * enforces the limits (query ≤ 500 characters, ≤ 30 topics of ≤ 60 characters) and ignores fields
 * such as `consumer`, `channel` or `tier`; dropping them here keeps the passthrough honest.
 */
export function decideRequestFrom(body) {
  const request = {};
  for (const field of DECIDE_FIELDS) {
    if (!(field in body)) continue;
    const value = body[field];
    const ok =
      (field === 'query' && typeof value === 'string') ||
      (field === 'url' && typeof value === 'string') ||
      (field === 'safe' && typeof value === 'boolean') ||
      (field === 'topics' && Array.isArray(value) && value.every((t) => typeof t === 'string'));
    if (!ok) throw new HttpError(400, 'bad_request', `${field} has the wrong type`);
    request[field] = value;
  }
  return request;
}

/**
 * Decisions this server handed out and has not finished confirming. A mobile client may only
 * confirm a decision this server issued, so a client cannot make the server sign arbitrary ids.
 * In production, keep this in a shared store with a TTL of `expires_at` so any replica can confirm.
 */
class IssuedDecisions {
  #pending = new Map(); // decision_id -> fill
  #outcomes = new Map(); // decision_id -> { outcome, expires_at }

  constructor(clock) {
    this.clock = clock;
  }

  #sweep() {
    const nowS = this.clock.now() / 1000;
    for (const [id, fill] of this.#pending) if (fill.expires_at <= nowS) this.#pending.delete(id);
    for (const [id, done] of this.#outcomes) if (done.expires_at <= nowS) this.#outcomes.delete(id);
  }

  add(fill) {
    this.#sweep();
    this.#pending.set(fill.decision_id, fill);
  }

  /** Take a decision for confirmation exactly once; later calls see the first outcome. */
  take(decisionId) {
    this.#sweep();
    const fill = this.#pending.get(decisionId);
    if (fill) this.#pending.delete(decisionId);
    return fill;
  }

  outcomeOf(decisionId) {
    return this.#outcomes.get(decisionId);
  }

  finish(fill, outcome) {
    this.#outcomes.set(fill.decision_id, { outcome, expires_at: fill.expires_at });
  }
}

/** Your own answer. Replace this with your model or search pipeline. */
export async function defaultAnswer(question) {
  return `Here is our answer to "${question}": compare two or three options against the one task you do most often.`;
}

/**
 * Build the server.
 *
 * @param {object} options
 * @param {import('@crawlclick/sdk/partner').PartnerClient} options.partner
 * @param {import('@crawlclick/sdk/conversions').ConversionsClient} [options.conversions]
 *   Optional: without it `/crawlclick/conversion` answers 404.
 * @param {(question: string) => Promise<string>} [options.answer]
 * @param {(req: import('node:http').IncomingMessage) => boolean | Promise<boolean>} [options.authorize]
 *   Your app's own authentication for the `/crawlclick/*` routes (a session cookie, a signed-in
 *   user's bearer token, an attestation check…). The example allows every request; do not ship
 *   that, or anyone can spend your rate limit and confirm your decisions.
 * @param {(fill: object) => Promise<unknown>} [options.onConfirmed] Test hook, called with each outcome.
 */
export function createApp({
  partner,
  conversions,
  answer = defaultAnswer,
  authorize = () => true,
  onConfirmed = () => {},
  clock = { now: () => Date.now() },
}) {
  const issued = new IssuedDecisions(clock);
  const inFlight = new Map(); // decision_id -> Promise<outcome>, so a resent confirm joins the first

  async function confirmIssued(fill) {
    const outcome = await partner.confirm(fill);
    issued.finish(fill, outcome);
    await onConfirmed({ decision_id: fill.decision_id, outcome });
    return outcome;
  }

  const routes = {
    // A complete chat answer: answer, decide, render, respond, then confirm.
    'POST /answer': async (req, res) => {
      const body = await readJson(req);
      if (typeof body.question !== 'string' || !body.question.trim()) {
        throw new HttpError(400, 'bad_request', 'question is required');
      }
      const question = body.question.trim();
      // Ask for the placement while your own answer is being produced; decide never throws and
      // gives up after the client's 400 ms budget, so it cannot delay the answer for long.
      const [text, fill] = await Promise.all([
        answer(question),
        partner.decide({ query: question, topics: Array.isArray(body.topics) ? body.topics : undefined, safe: true }),
      ]);
      // The placement goes after the finished answer, as its own paragraph, unchanged. It is never
      // given to the model to work into the answer.
      send(res, 200, { text: render(text, fill), sponsored: fill !== null });
      if (fill) {
        partner.logShown(fill);
        // Confirm only after the answer has gone out.
        res.once('finish', () => {
          confirmIssued(fill).catch(() => {});
        });
      }
    },

    // ---- The backend for mobile apps (the CrawlClick mobile SDKs' only network peer) ----

    // The decision API's 200 body, passed through: a Fill, or {"filled": false}.
    'POST /crawlclick/decide': async (req, res) => {
      const fill = await partner.decide(decideRequestFrom(await readJson(req)));
      if (!fill) {
        send(res, 200, { filled: false });
        return;
      }
      issued.add(fill);
      send(res, 200, fill);
    },

    // The app says the placement was shown; this server signs and sends the receipt, owning every
    // retry (503, 429 and transport failures, with backoff, stopping 30 s before expires_at).
    'POST /crawlclick/confirm': async (req, res) => {
      const body = await readJson(req);
      if (typeof body.decision_id !== 'string' || !body.decision_id) {
        throw new HttpError(400, 'bad_request', 'decision_id is required');
      }
      const done = issued.outcomeOf(body.decision_id);
      if (done) {
        send(res, 200, { outcome: done.outcome });
        return;
      }
      let pending = inFlight.get(body.decision_id);
      if (!pending) {
        const fill = issued.take(body.decision_id);
        if (!fill) {
          throw new HttpError(404, 'unknown_decision', 'this server did not issue that decision, or it expired');
        }
        partner.logShown(fill);
        pending = confirmIssued(fill).finally(() => inFlight.delete(fill.decision_id));
        inFlight.set(fill.decision_id, pending);
      }
      send(res, 200, { outcome: await pending });
    },

    // Optional: report a conversion for a cc_click the app captured. Advertisers may report from
    // their own order flow instead; the app never reports to CrawlClick itself.
    'POST /crawlclick/conversion': async (req, res) => {
      if (!conversions) throw new HttpError(404, 'not_found', 'conversion reporting is not configured');
      const body = await readJson(req);
      const clickId = typeof body.click_id === 'string' ? body.click_id.trim() : '';
      if (!isClickId(clickId)) throw new HttpError(400, 'bad_request', 'click_id must be 32 hexadecimal characters');
      try {
        send(res, 200, { status: await conversions.report(clickId) });
      } catch (error) {
        // 400/401 from CrawlClick, the 404 every request gets until the Earn channel is enabled,
        // or retries exhausted. Never relay CrawlClick's own error text or your key to the app.
        console.error('crawlclick conversion failed:', error.message);
        throw new HttpError(502, 'upstream_failed', 'the conversion could not be reported');
      }
    },
  };

  return createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    const route = routes[`${req.method} ${path}`];
    try {
      if (!route) throw new HttpError(404, 'not_found', 'no such route');
      if (path.startsWith('/crawlclick/') && !(await authorize(req))) {
        throw new HttpError(401, 'unauthorized', 'sign in first');
      }
      await route(req, res);
    } catch (error) {
      if (res.headersSent) return;
      if (error instanceof HttpError) send(res, error.status, { error: error.message, code: error.code });
      else {
        console.error(error);
        send(res, 500, { error: 'internal error', code: 'internal' });
      }
    }
  });
}
