import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative, sep } from 'node:path';

const root = resolve(process.argv[2] ?? 'apps/universal/dist/web');
const htmlPath = resolve(root, 'index.html');
const html = (await readFile(htmlPath, 'utf8')).replace(
  /<script defer src="\/offline\.js"><\/script>/g,
  '',
);
// Hash the original export so rerunning this packaging step is reproducible.
await writeFile(htmlPath, html);
async function files(directory) {
  const values = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) values.push(...(await files(path)));
    else if (entry.isFile() && !['sw.js', 'offline.js'].includes(entry.name))
      values.push(path);
  }
  return values;
}
const paths = (await files(root))
  .filter((path) => !path.endsWith('.map'))
  .sort();
const digest = createHash('sha256');
for (const path of paths) {
  digest.update(relative(root, path));
  digest.update(await readFile(path));
}
const version = digest.digest('hex').slice(0, 20);
const urls = paths.map(
  (path) => '/' + relative(root, path).split(sep).join('/'),
);
const worker = `/* Generated from the exact Expo export. Only application-shell assets are cached. */
const CACHE = 'business-os-v3-shell-${version}';
const ASSETS = ${JSON.stringify(urls)};
const STATIC = new Set(ASSETS);
const workspacePath = (path) => /^\\/(?:$|modules(?:\\/|$)|operations(?:\\/|$)|quotations$|boq$|rcc$|cutlist$|manufacturing$|settings$|login$|documents$)/.test(path);
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)));
});
// New workers wait for the previous app's clients to close. Never force a reload or skipWaiting.
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('business-os-v3-shell-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.search) return;
  if (event.request.mode === 'navigate' && workspacePath(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(cache => cache.match('/index.html')).then(response => response || fetch(event.request)));
  } else if (STATIC.has(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(cache => cache.match(url.pathname)).then(response => response || fetch(event.request)));
  }
});
`;
await writeFile(resolve(root, 'sw.js'), worker);
await writeFile(
  resolve(root, 'offline.js'),
  `if ('serviceWorker' in navigator && window.isSecureContext) { window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function () { console.warn('Offline application shell is unavailable.'); }); }); }\n`,
);
await writeFile(
  htmlPath,
  html.replace('</head>', '<script defer src="/offline.js"></script></head>'),
);
console.log(
  JSON.stringify({
    offlineShell: version,
    cachedAssets: urls.length,
    excludes: ['API requests', 'authentication responses', 'tenant records'],
  }),
);
