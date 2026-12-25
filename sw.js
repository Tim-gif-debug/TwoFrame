// Maximum Video Editor: offline helper for the web and computer versions (never used inside the iPhone app).
//
// The editor is one file, so the rules are simple:
//   - Opening the app asks the network first. If the network is slow (over 3 seconds) or off, the saved
//     copy opens instead, and the newer copy is stored as soon as it arrives.
//   - Every successful load replaces the saved copy, so an old build can not stay around.
//   - When a newer build arrives while the app is open, the app is told and shows “New version ready”.
//   - Fonts are kept after their first use. Everything else goes straight to the network.
const CACHE = 'maximum-shell-1', FONTS = 'maximum-fonts-1', KEEP = [CACHE, FONTS];
const HOME = new URL('./', self.registration.scope).href;
const EXTRAS = ['voice.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'].map((u) => new URL(u, HOME).href);
const SLOW = 3000;

const isApp = (url) => url.origin === location.origin && (url.pathname === new URL(HOME).pathname || url.pathname === new URL('index.html', HOME).pathname);
const digest = async (res) => {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', await res.arrayBuffer()));
  let s = ''; for (const x of b) s += x.toString(16).padStart(2, '0'); return s;
};
const okPage = (res) => res && res.ok && !res.redirected && /text\/html/.test(res.headers.get('content-type') || '');

// Stores a freshly loaded page. Returns true when it differs from the one that was stored before.
async function keep(res) {
  const c = await caches.open(CACHE), old = await c.match(HOME);
  const id = await digest(res.clone()), was = old && old.headers.get('x-build');
  if (was === id) return false;
  const h = new Headers(res.headers); h.set('x-build', id); h.delete('content-encoding'); h.delete('content-length');
  await c.put(HOME, new Response(await res.blob(), { status: 200, headers: h }));
  return !!was;
}
const fetchApp = () => fetch(HOME, { cache: 'no-cache', credentials: 'same-origin' });
async function tell(except) {
  for (const w of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) if (w.id !== except) w.postMessage({ type: 'new-version' });
}

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const res = await fetchApp(); if (okPage(res)) await keep(res);
    const c = await caches.open(CACHE);
    await Promise.all(EXTRAS.map(async (u) => { try { const r = await fetch(u, { cache: 'no-cache' }); if (r.ok) await c.put(u, r); } catch (er) { } }));
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('maximum-') && !KEEP.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (req.mode === 'navigate') { if (isApp(url)) e.respondWith(openApp(e)); return; }
  if (EXTRAS.includes(url.origin + url.pathname)) { e.respondWith(fresh(req, url)); return; }
  if (url.hostname === 'fonts.gstatic.com' || url.hostname === 'fonts.googleapis.com') e.respondWith(font(url, req));
});

async function openApp(e) {
  const c = await caches.open(CACHE), saved = await c.match(HOME);
  let served = null;
  const net = fetchApp().then(async (res) => {
    if (!okPage(res)) return res;
    const copy = res.clone(), changed = await keep(copy);
    // Someone is already looking at the older copy: this page if it opened from the store, and any other window.
    if (changed) await tell(served === 'saved' ? null : e.resultingClientId);
    return res;
  });
  e.waitUntil(net.catch(() => { }));
  if (!saved) return net;
  const slow = new Promise((r) => setTimeout(() => r(null), SLOW));
  let res = null; try { res = await Promise.race([net, slow]); } catch (er) { }
  if (res && (res.ok || res.type === 'opaqueredirect')) { served = 'net'; return res; }
  served = 'saved'; return saved;
}
async function fresh(req, url) {
  const c = await caches.open(CACHE), key = url.origin + url.pathname;
  try { const r = await fetch(req); if (r.ok) c.put(key, r.clone()); return r; }
  catch (er) { return (await c.match(key)) || Response.error(); }
}
async function font(url, req) {
  const c = await caches.open(FONTS), hit = await c.match(url.href);
  const load = async () => {
    const r = await fetch(url.href, { mode: 'cors', credentials: 'omit' });
    if (r.ok) { try { await c.put(url.href, r.clone()); } catch (er) { } }
    return r;
  };
  if (hit) return hit;
  try { return await load(); } catch (er) { return fetch(req); }
}

self.addEventListener('message', (e) => {
  if (!e.data || e.data.type !== 'check') return;
  e.waitUntil((async () => { try { const r = await fetchApp(); if (okPage(r) && await keep(r)) await tell(null); } catch (er) { } })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => { const w = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))[0]; if (w) return w.focus(); return self.clients.openWindow(HOME); })());
});
