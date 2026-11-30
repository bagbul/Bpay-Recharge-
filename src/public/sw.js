// B Pay service worker. Caches ONLY the static app files and the offline page, never /api, /admin, /staff-login,
// sign-in pages or anything that belongs to a logged-in person. The cache name changes with every build.
const CACHE = 'bpay-static-v21-__BUILD__'; // v21: app files carry their content hash (?v=) and open from this cache first (speed)
const STATIC = __STATIC__;
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(STATIC)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('bpay-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Google sign-in, Firebase, reCAPTCHA: untouched
  const p = url.pathname;
  if (p.startsWith('/api/') || p.startsWith('/admin') || p.startsWith('/staff-login') || p.startsWith('/__/') || p.startsWith('/download/') || p.startsWith('/apk/') || p === '/sw.js') return; // always the network, never cached
  if (req.mode === 'navigate') { e.respondWith(fetch(req).catch(() => caches.match('/offline.html'))); return; } // the page itself is never stored
  const key = p + url.search;
  // v21: a file with its content hash in the URL (/app.js?v=…) never changes: cache first, network only the first time
  if (url.searchParams.get('v') && (p === '/app.js' || p === '/app.css')) {
    e.respondWith(caches.match(key).then((hit) => hit || fetch(req).then((res) => { if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); } return res; })));
    return;
  }
  if (STATIC.includes(p)) {
    // logo, icons, manifest, offline page: the cached copy at once, refreshed in the background for next time
    const net = fetch(req).then((res) => { if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(p, copy)); } return res; });
    e.respondWith(caches.match(p).then((hit) => { if (hit) { e.waitUntil(net.catch(() => {})); return hit; } return net.catch(() => caches.match('/offline.html')); }));
  }
});
// Web Push from the server (new request / new add-money UTR): shown even when the app is closed.
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (_) { try { d = { body: e.data.text() }; } catch (__) {} }
  const title = String(d.title || 'B Pay: New request').slice(0, 80);
  e.waitUntil(self.registration.showNotification(title, { body: String(d.body || '').slice(0, 160), icon: '/icon-192.png', badge: '/badge-96.png',
    tag: String(d.tag || 'bpay-admin').slice(0, 64), renotify: true, vibrate: [200, 100, 200, 100, 300], requireInteraction: false, silent: false, data: { url: typeof d.url === 'string' && d.url.startsWith('/admin') ? d.url : '/admin' } }));
});
// tapping a "new request" phone notification opens (or focuses) the admin screen
self.addEventListener('notificationclick', (e) => {
  e.notification.close(); const url = (e.notification.data && e.notification.data.url) || '/admin';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => { const c = cs.find((x) => new URL(x.url).pathname.startsWith('/admin')); if (!c) return self.clients.openWindow(url); const h = url.indexOf('#'); if (h > 0) { try { c.postMessage({ type: 'bp-nav', hash: url.slice(h) }); } catch (_) {} } return c.focus(); })); // v18: an open app goes to the alert's screen
});
