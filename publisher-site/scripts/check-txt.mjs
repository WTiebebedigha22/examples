// Check your _crawlclick TXT record before you click Verify in the CrawlClick console.
//
//   CRAWLCLICK_SITE_CHALLENGE=<64 hex from the console> node scripts/check-txt.mjs www.fieldnotes.example
//
// Rules from https://docs.crawlclick.com/publishers/verify-domain/:
// - the record is TXT at `_crawlclick.` + your host;
// - its value is `crawlclick-site-verification=` + the challenge (64 hex characters);
// - CrawlClick reads it from Cloudflare's public DNS-over-HTTPS resolver, so this script asks the
//   same resolver;
// - it matches when one TXT answer, with surrounding quotes removed, equals the expected value
//   exactly. Other TXT records at the same name are ignored.
//
// The challenge is shown once by the console. Read it from the environment; never commit it.

export const RESOLVER = 'https://cloudflare-dns.com/dns-query';
export const PREFIX = 'crawlclick-site-verification=';

export function recordName(host) {
  return `_crawlclick.${host}`;
}

export function expectedValue(challenge) {
  if (!/^[0-9a-f]{64}$/i.test(challenge)) {
    throw new Error('the challenge is 64 hexadecimal characters; copy it from the console');
  }
  return `${PREFIX}${challenge}`;
}

/** TXT answers arrive quoted, and long ones split into several quoted strings. */
export function unquote(data) {
  const parts = [...data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
  return parts.length > 0 ? parts.join('') : data;
}

export async function checkTxt({ host, challenge, fetch: fetchImpl = fetch }) {
  const name = recordName(host);
  const expected = expectedValue(challenge);
  const response = await fetchImpl(`${RESOLVER}?name=${encodeURIComponent(name)}&type=TXT`, {
    headers: { accept: 'application/dns-json' },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`resolver answered ${response.status}`);
  const body = await response.json();
  const answers = (body.Answer ?? []).filter((a) => a.type === 16).map((a) => unquote(a.data));
  return { name, expected, answers, matches: answers.includes(expected) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const host = process.argv[2];
  const challenge = process.env.CRAWLCLICK_SITE_CHALLENGE ?? '';
  if (!host || !challenge) {
    console.error('usage: CRAWLCLICK_SITE_CHALLENGE=<challenge> node scripts/check-txt.mjs <host>');
    process.exit(2);
  }
  const result = await checkTxt({ host, challenge });
  console.log(result.matches ? `ok: ${result.name} has the expected value` : `not yet: ${result.name}`);
  if (!result.matches) console.log(`answers seen: ${JSON.stringify(result.answers)}`);
  process.exitCode = result.matches ? 0 : 1;
}
