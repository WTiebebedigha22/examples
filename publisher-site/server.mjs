// A tiny static origin for the example publisher site.
//
// This is the *origin*, not the CrawlClick edge. In production your public host points at the
// CrawlClick-run Worker (you never deploy it), and the CrawlClick proxy fetches pages from a
// separate HTTPS origin hostname such as https://origin.www.fieldnotes.example. Everything this
// server does is ordinary web serving; what matters for CrawlClick is that it:
//
// - answers a real 404 for missing pages, because the Worker falls back to the origin on any
//   status of 400 or above (https://docs.crawlclick.com/publishers/fail-open/);
// - serves HTML as UTF-8 without a content coding, under 2 MiB, inside a <main> element, which is
//   what the proxy needs before it may insert one disclosed block
//   (https://docs.crawlclick.com/publishers/);
// - keeps its own Cache-Control for readers. Pages served through CrawlClick are marked
//   `private, no-store` by the Worker, not by you (https://docs.crawlclick.com/publishers/headers/).
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('./public/', import.meta.url)));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

/** Map a URL path to a file under ROOT, or null if it escapes ROOT. */
function fileFor(pathname) {
  let path = decodeURIComponent(pathname);
  if (path.endsWith('/')) path += 'index.html';
  const full = normalize(join(ROOT, path));
  return full.startsWith(ROOT) ? full : null;
}

async function readIfFile(path) {
  try {
    if ((await stat(path)).isFile()) return await readFile(path);
  } catch {
    // fall through to null
  }
  return null;
}

export function createSite() {
  return createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' }).end();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://localhost');
    let path = fileFor(url.pathname);
    let body = path && (await readIfFile(path));
    // Clean URLs: /articles/x serves /articles/x.html.
    if (!body && path && !extname(path)) {
      path = `${path}.html`;
      body = await readIfFile(path);
    }
    if (!body) {
      const notFound = await readFile(join(ROOT, '404.html'));
      res.writeHead(404, { 'content-type': TYPES['.html'], 'cache-control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : notFound);
      return;
    }
    res.writeHead(200, {
      'content-type': TYPES[extname(path)] ?? 'application/octet-stream',
      'content-length': body.length,
      'cache-control': 'public, max-age=300',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 4321);
  createSite().listen(port, () => {
    console.log(`Field Notes Weekly origin on http://localhost:${port}/`);
  });
}
