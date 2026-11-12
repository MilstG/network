/* Red — service worker: app instalable, funciona sin conexión, recibe chats compartidos y notificaciones. */
const VERSION = 'red-v39';
const SHELL = ['/', '/i18n.js', '/en.js', '/app.js', '/core.js', '/ext.js', '/pro.js', '/tour.js', '/styles.css', '/manifest.json', '/icon.svg', '/icon-192.png', '/icon-512.png', '/icon-maskable-192.png', '/apple-touch-icon.png'];
const FONTS = 'red-fonts';
const SHARE = 'red-share';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION && k !== FONTS && k !== SHARE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Compartir desde WhatsApp sin conexión: guardar el texto y abrir la app para procesarlo después
async function shareTarget(req) {
  const copy = req.clone();
  try { return await fetch(req); } catch (_) {
    const fd = await copy.formData();
    let text = ['title', 'text', 'url'].map((k) => fd.get(k)).filter(Boolean).join('\n');
    for (const f of fd.getAll('files')) if (f && typeof f.text === 'function') text += '\n' + (await f.text());
    text = text.trim(); if (text.length > 15000) text = '…' + text.slice(-15000);
    if (text) await (await caches.open(SHARE)).put('/__share', new Response(JSON.stringify({ text, at: Date.now() }), { headers: { 'content-type': 'application/json' } }));
    return Response.redirect('/#/compartido', 303);
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request; const u = new URL(req.url);
  if (req.method === 'POST' && u.origin === location.origin && u.pathname === '/share-target') { e.respondWith(shareTarget(req)); return; }
  if (req.method !== 'GET') return;
  // Google Fonts: rápido desde caché y se actualiza de fondo
  if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(FONTS).then(async (c) => {
      const hit = await c.match(req);
      const net = fetch(req).then((r) => { if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  // fuera de la app: la API, los links públicos (pedidos y confirmar intros) y lo compartido sin conexión
  if (u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/pedir/') || u.pathname.startsWith('/si/') || u.pathname === '/__share') return;
  // App: primero la red (siempre la última versión), y si no hay conexión, la copia guardada
  e.respondWith(fetch(req).then((r) => {
    if (r.ok && r.type === 'basic') { const cp = r.clone(); caches.open(VERSION).then((c) => c.put(req.mode === 'navigate' ? '/' : req, cp)); }
    return r;
  }).catch(async () => (await caches.match(req, { ignoreSearch: req.mode === 'navigate' })) || (req.mode === 'navigate' ? caches.match('/') : Response.error())));
});

// Avisos. Los de la red de agentes pueden traer dos botones (sí / no) para contestar sin abrir la app: act dice qué
// mandar al tocar cada uno. Donde el sistema no muestra botones (iPhone), tocar el aviso abre ese pedido.
const ICON = { icon: '/icon-192.png', badge: '/icon-192.png' };
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data.json(); } catch (_) { d = { title: 'Red', body: e.data && e.data.text() }; }
  const actions = d.act && Array.isArray(d.actions) ? d.actions.slice(0, 2) : [];
  e.waitUntil(self.registration.showNotification(d.title || 'Red', { body: d.body || '', ...ICON, tag: d.tag, actions, data: { url: d.url || '/', tag: d.tag, act: actions.length ? d.act : null } }));
});
const openUrl = (url) => clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ws) => { for (const w of ws) { if ('focus' in w) { w.navigate(url); return w.focus(); } } return clients.openWindow(url); });
// Contestar desde el aviso: con la sesión de la app, como si se tocara el botón adentro. Después queda un aviso que dice
// qué pasó; si no se pudo (ya estaba contestado, sin conexión), lo dice y al tocarlo se abre el pedido.
async function answerFromNotification(a, data) {
  try {
    const r = await fetch('/api/pro/answer', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(a.body) });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || '');
    await self.registration.showNotification(a.title || 'Red', { body: a.text || '', ...ICON, tag: data.tag, data: { url: a.url || '/#/agentes' } });
    (await clients.matchAll({ type: 'window', includeUncontrolled: true })).forEach((w) => w.postMessage({ type: 'pro-answered' }));
  } catch (err) {
    await self.registration.showNotification('Red', { body: err.message || (data.act && data.act.fail) || '', ...ICON, tag: data.tag, data: { url: data.url || '/#/agentes' } });
  }
}
self.addEventListener('notificationclick', (e) => {
  e.notification.close(); const data = e.notification.data || {};
  const a = e.action && data.act && data.act[e.action];
  if (a && a.body) { e.waitUntil(answerFromNotification(a, data)); return; }
  e.waitUntil(openUrl(data.url || '/'));
});
