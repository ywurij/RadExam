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
    if (event.data === 'release') event.ports[0]?.postMessage({
        build:VERSION.slice(0,12), notes:'QR同期で画像を個別に保存し、読み込みサイズが異なる画像は画像・PDFの再送で確認して復旧できます。'
    });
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
    if (event.request.method === 'POST' && event.request.url === new URL('receive/', self.registration.scope).href) {
        event.respondWith(receiveShare(event.request));
        return;
    }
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

// One-shot handoff. Do not persist the file or forward the POST to Pages.
let incoming;
async function receiveShare(request) {
    const redirect = token => Response.redirect(new URL('data/#receive-' + token, self.registration.scope), 303);
    try {
        const files = (await request.formData()).getAll('sync');
        const file = files[0];
        if (files.length !== 1 || !file || file.size > 256 * 1024 * 1024 ||
            !/^RadExam-(request|reply)-\d{13}(?: ?\(\d+\))?\.(txt|radexamsync)$/i.test(file.name)) return redirect('invalid');
        const header = await file.slice(0, 23).text();
        if (!header.startsWith('RADEXAMBKENC\x01') && !header.startsWith('RadExam-Sync-Base64-v1\n')) return redirect('invalid');
        const token = crypto.randomUUID();
        incoming = {token, file, expires: Date.now() + 60000};
        setTimeout(() => { if (incoming?.token === token) incoming = null; }, 60000);
        return redirect(token);
    } catch { return redirect('invalid'); }
}
self.addEventListener('message', event => {
    if (!event.data?.takeSync || !event.ports[0]) return;
    const match = incoming?.token === event.data.takeSync && incoming.expires > Date.now();
    event.ports[0].postMessage(match ? incoming.file : null);
    if (match) incoming = null;
});
