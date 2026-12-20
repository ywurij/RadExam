// The Pages build prepends VERSION and FILES. Only immutable release files are served.
const prefix = 'radexam-pages:' + self.registration.scope + ':';
const cacheName = prefix + VERSION;
const urls = new Set(FILES.map(file => new URL(file, self.registration.scope).href));

self.addEventListener('install', event => {
    event.waitUntil((async () => {
        const cache = await caches.open(cacheName);
        const pending = [...urls];
        // Limit simultaneous requests on mobile. Never activate a partially downloaded release.
        while (pending.length) {
            await cache.addAll(pending.splice(0, 12).map(url => new Request(url, { cache: 'reload' })));
        }
    })());
});

self.addEventListener('message', event => {
    if (event.data === 'activate') event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        for (const key of await caches.keys()) {
            if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
        }
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', event => {
    const head = event.request.method === 'HEAD';
    if (!head && event.request.method !== 'GET') return;
    const url = new URL(event.request.url);
    url.search = '';
    url.hash = '';
    if (!urls.has(url.href)) return;
    event.respondWith(caches.match(url.href, { cacheName }).then(hit => {
        if (!hit) return fetch(event.request);
        return head ? new Response(null, { headers: hit.headers, status: hit.status }) : hit;
    }));
});
