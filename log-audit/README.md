# Log audit

Audit nginx or Apache access logs in the standard **combined** format. The tool groups requests
by the AI crawler named in the User-Agent and checks the connecting address against CrawlClick's
published crawler registry and IP ranges.

## Run

Node.js 22 or later is required.

```bash
npm install
node audit.mjs /var/log/nginx/access.log
# Read from stdin
cat access.log | node audit.mjs -
# Machine-readable output
node audit.mjs access.log --json
```

The JSON output contains a `summary` (parsed lines, malformed lines and claimed crawler hits)
and an `agents` array with `agent`, `hits`, `ip_range`, `refuted` and `no-evidence` counts.

## Interpreting results

- **ip_range**: the address is inside the vendor's published IP ranges.
- **refuted**: the address is outside a vendor's published list. This means the claim is refuted
  by that published list; it does not by itself establish who made the request.
- **no-evidence**: no usable published range is held for that agent, so the address cannot be
  verified or refuted by this check.
- Requests whose User-Agent does not match a registry agent are not included in per-agent totals.
  Lines that do not match combined format are skipped and counted as malformed.

**Log the actual connecting address.** These results are only as trustworthy as the address in
the first field of the access log. Configure the web server to record the TCP peer address (or a
client address supplied by a trusted CDN after validating its connection). Do not blindly log or
trust `X-Forwarded-For`: clients can forge it unless a trusted proxy overwrites and validates it.

The parser expects the combined format, including the quoted Referer and User-Agent fields. It
streams the input line by line and does not retain the full log in memory.

## Tests

```bash
npm test
```

Tests use a small fixture and an injected fetch implementation; they do not contact CrawlClick or
vendor range endpoints.
