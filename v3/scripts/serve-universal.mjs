import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';

const root = resolve(
  process.env.UNIVERSAL_WEB_DIRECTORY ?? 'apps/universal/dist/web',
);
const port = Number(process.env.PORT ?? 4173);
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (!['GET', 'HEAD'].includes(request.method ?? '')) {
      response.writeHead(405);
      response.end();
      return;
    }
    let target = resolve(root, '.' + decodeURIComponent(url.pathname));
    if (target !== root && !target.startsWith(root + sep)) {
      response.writeHead(403);
      response.end();
      return;
    }
    let metadata = await stat(target).catch(() => null);
    if (!metadata?.isFile()) {
      if (extname(url.pathname) || /^\/(api|auth)(\/|$)/.test(url.pathname)) {
        response.writeHead(404);
        response.end();
        return;
      }
      target = resolve(root, 'index.html');
      metadata = await stat(target);
    }
    response.writeHead(200, {
      'Content-Type': mime[extname(target)] ?? 'application/octet-stream',
      'Content-Length': metadata.size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    if (request.method === 'HEAD') response.end();
    else createReadStream(target).pipe(response);
  } catch {
    response.writeHead(500);
    response.end('Preview unavailable');
  }
});
server.listen(port, '127.0.0.1', () =>
  console.log(`Universal test server listening on http://127.0.0.1:${port}`),
);
