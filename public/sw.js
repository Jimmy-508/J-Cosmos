/* J-Cosmos V1.2 Offline-First Versioned Service Worker */
const CACHE_PREFIX = 'j-cosmos-cache-';
const BUILD_VERSION = '__JCOSMOS_BUILD_VERSION__';
const DISPLAY_VERSION = '__JCOSMOS_DISPLAY_VERSION__';
const CACHE_NAME = CACHE_PREFIX + BUILD_VERSION;

async function broadcast(payload) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
  for (const client of clients) {
    client.postMessage(payload);
  }
}

async function precacheAll() {
  const manifestUrl = new URL('./precache-manifest.json', self.registration.scope).toString();
  let manifest;
  try {
    const res = await fetch(manifestUrl, { cache: 'no-store' });
    if (!res.ok) throw new Error('Manifest HTTP ' + res.status);
    manifest = await res.json();
  } catch {
    // Fallback minimal core if running outside build output
    manifest = {
      version: BUILD_VERSION,
      essential: [new URL('./', self.registration.scope).pathname],
    };
  }

  const urls = Array.from(new Set(manifest.essential || []));
  const cache = await caches.open(CACHE_NAME);
  // Store precache-manifest.json itself for offline status checks
  try {
    await cache.put(
      manifestUrl,
      new Response(JSON.stringify(manifest), {
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  } catch {
    // ignore
  }

  let loaded = 0;
  const total = Math.max(1, urls.length);
  await broadcast({
    type: 'OFFLINE_PROGRESS',
    phase: 'downloading',
    loaded: 0,
    total,
    percent: 0,
    cacheVersion: DISPLAY_VERSION,
  });

  // Fetch & cache in polite batches of 4 so UI stays responsive and progress updates smoothly
  const BATCH = 4;
  for (let i = 0; i < urls.length; i += BATCH) {
    const slice = urls.slice(i, i + BATCH);
    await Promise.all(
      slice.map(async (relOrAbs) => {
        try {
          const req = new Request(relOrAbs, { cache: 'reload' });
          const existing = await cache.match(req);
          if (!existing) {
            const resp = await fetch(req);
            if (resp && resp.ok) {
              await cache.put(req, resp.clone());
            }
          }
        } catch {
          // Non-fatal individual miss; continue caching remaining files
        } finally {
          loaded += 1;
          const percent = Math.min(100, Math.round((loaded / total) * 100));
          await broadcast({
            type: 'OFFLINE_PROGRESS',
            phase: loaded >= total ? 'ready' : 'downloading',
            loaded,
            total,
            percent,
            cacheVersion: DISPLAY_VERSION,
          });
        }
      }),
    );
  }

  await broadcast({
    type: 'OFFLINE_PROGRESS',
    phase: 'ready',
    loaded: total,
    total,
    percent: 100,
    cacheVersion: DISPLAY_VERSION,
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    precacheAll().then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
          .map((k) => caches.delete(k)),
      );
      await self.clients.claim();
      await broadcast({
        type: 'OFFLINE_PROGRESS',
        phase: 'ready',
        loaded: 1,
        total: 1,
        percent: 100,
        cacheVersion: DISPLAY_VERSION,
      });
    })(),
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'GET_OFFLINE_STATUS') {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const keys = await cache.keys();
        const ready = keys.length >= 10;
        const source = event.source;
        const msg = {
          type: 'OFFLINE_PROGRESS',
          phase: ready ? 'ready' : 'checking',
          loaded: keys.length,
          total: keys.length,
          percent: ready ? 100 : 0,
          cacheVersion: DISPLAY_VERSION,
        };
        if (source && 'postMessage' in source) {
          source.postMessage(msg);
        } else {
          await broadcast(msg);
        }
      })(),
    );
  } else if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Standalone documents with their own identity (embed / screensaver):
  // serve only that page's own cache entry; on a miss go to the network for
  // that page. NEVER substitute index.html (the standalone app) for them —
  // a cache-miss window must not inject the ungated full app into embed hosts.
  const navPage = url.pathname.split('/').pop() || '';
  if (req.mode === 'navigate' && (navPage === 'embed.html' || navPage === 'screensaver.html')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const pageUrl = new URL('./' + navPage, self.registration.scope).toString();

        const cachedPage = await cache.match(req, { ignoreSearch: true });
        if (cachedPage) {
          // Silently refresh that page in background when online
          event.waitUntil(
            fetch(pageUrl)
              .then((res) => (res && res.ok ? cache.put(pageUrl, res.clone()) : undefined))
              .catch(() => undefined),
          );
          return cachedPage;
        }

        try {
          const netRes = await fetch(req);
          if (netRes && netRes.ok) {
            await cache.put(pageUrl, netRes.clone());
          }
          return netRes;
        } catch {
          return new Response('J-Cosmos offline cache is initializing. Please reconnect once.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        }
      })(),
    );
    return;
  }

  // Navigation requests (including with query parameters like ?scene=aurora) -> cache-first with offline index.html fallback
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const indexUrl = new URL('./index.html', self.registration.scope).toString();
        const rootUrl = new URL('./', self.registration.scope).toString();

        const cachedNav =
          (await cache.match(req, { ignoreSearch: true })) ||
          (await cache.match(indexUrl)) ||
          (await cache.match(rootUrl));

        if (cachedNav) {
          // Silently refresh in background when online (stale-while-revalidate for index.html)
          event.waitUntil(
            fetch(indexUrl)
              .then((res) => (res && res.ok ? cache.put(indexUrl, res.clone()) : undefined))
              .catch(() => undefined),
          );
          return cachedNav;
        }

        try {
          const netRes = await fetch(req);
          if (netRes && netRes.ok) {
            await cache.put(indexUrl, netRes.clone());
          }
          return netRes;
        } catch {
          return new Response('J-Cosmos offline cache is initializing. Please reconnect once.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        }
      })(),
    );
    return;
  }

  // Static assets (JS, CSS, self-hosted fonts, icons, 2K & 8K planetary textures) -> Cache-first, populate on fetch
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(req, { ignoreSearch: false });
      if (cached) {
        return cached;
      }
      try {
        const netRes = await fetch(req);
        if (netRes && netRes.ok && netRes.type !== 'opaque') {
          await cache.put(req, netRes.clone());
        }
        return netRes;
      } catch {
        // Fallback match ignoring query string if any
        const loose = await cache.match(req, { ignoreSearch: true });
        if (loose) return loose;
        return new Response('', { status: 504 });
      }
    })(),
  );
});
