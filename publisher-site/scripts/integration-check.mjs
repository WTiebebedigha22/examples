// Reproduce the CrawlClick console's integration check from your own machine.
//
//   node scripts/integration-check.mjs www.fieldnotes.example [/path]
//
// Rules from https://docs.crawlclick.com/publishers/integration-check/:
// - fetch https://<host><path> twice: once as GPTBot (expected: CrawlClick path) and once as a
//   browser (expected: origin path);
// - both send `Accept: text/html,application/xhtml+xml`, do not follow redirects, and give up
//   after 12 seconds;
// - per response: `status`, `crawlclick_routed` (X-Crawlclick is exactly `served`) and
//   `cache_safe` (Cache-Control, lower-cased, contains both `private` and `no-store`);
// - ready when the crawler probe is routed and cache-safe below 500, and the human probe is not
//   routed below 500.
//
// This tests routing only. A request from your machine is not on any vendor's published IP
// ranges, so the proxy treats the GPTBot probe as unverified: it relays your page unchanged and
// bills nothing. `X-Crawlclick: served` means "went through the proxy", not "verified".

export const CRAWLER_UA = 'GPTBot/1.2 (+https://openai.com/gptbot)';
export const HUMAN_UA = 'Mozilla/5.0 (crawlclick integration check)';
export const ACCEPT = 'text/html,application/xhtml+xml';
export const TIMEOUT_MS = 12_000;

const READY = 'Worker routing and fail-safe human bypass are visible from the public Internet';
const NOT_READY =
  'The public route is not ready; confirm the Worker route and current one-time credentials';

/** The console refuses these paths with 422; refuse them here too. */
export function validPath(path) {
  return (
    typeof path === 'string' &&
    path.startsWith('/') &&
    !path.startsWith('//') &&
    !path.includes('#') &&
    // eslint-disable-next-line no-control-regex
    !/[\u0000-\u001f\u007f]/.test(path) &&
    path.length <= 2048
  );
}

async function probe(fetchImpl, url, userAgent) {
  const response = await fetchImpl(url, {
    method: 'GET',
    headers: { 'user-agent': userAgent, accept: ACCEPT },
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  await response.body?.cancel();
  const cacheControl = (response.headers.get('cache-control') ?? '').toLowerCase();
  return {
    status: response.status,
    crawlclick_routed: response.headers.get('x-crawlclick') === 'served',
    cache_safe: cacheControl.includes('private') && cacheControl.includes('no-store'),
  };
}

/**
 * Run both probes. `base` defaults to https://<host>; pass another origin only to test this
 * script against a local stand-in.
 */
export async function integrationCheck({ host, path = '/', fetch: fetchImpl = fetch, base, now = Date.now }) {
  if (!validPath(path)) throw new Error(`invalid path ${JSON.stringify(path)}`);
  const url = `${base ?? `https://${host}`}${path}`;
  const crawler = await probe(fetchImpl, url, CRAWLER_UA);
  const human = await probe(fetchImpl, url, HUMAN_UA);
  const ready =
    crawler.crawlclick_routed && crawler.cache_safe && crawler.status < 500 &&
    !human.crawlclick_routed && human.status < 500;
  return {
    host,
    path,
    ready,
    crawler,
    human,
    message: ready ? READY : NOT_READY,
    checked_at: Math.floor(now() / 1000),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [host, path = '/'] = process.argv.slice(2);
  if (!host) {
    console.error('usage: node scripts/integration-check.mjs <host> [/path]');
    process.exit(2);
  }
  try {
    const result = await integrationCheck({ host, path });
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.ready ? 0 : 1;
  } catch (error) {
    // The console answers 502 when a probe cannot complete (TLS, timeout, malformed response).
    console.error(`probe failed: ${error.message}`);
    process.exitCode = 2;
  }
}
