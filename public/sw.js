/* Red — service worker: app instalable, funciona sin conexión, recibe chats compartidos y notificaciones. */
const VERSION = 'red-v46';
const SHELL = ['/', '/i18n.js', '/en.js', '/app.js', '/core.js', '/ext.js', '/pro.js', '/platform-ui.js', '/tour.js', '/qr.js', '/styles.css', '/manifest.json', '/icon.svg', '/icon-192.png', '/icon-512.png', '/icon-maskable-192.png', '/apple-touch-icon.png'];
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
  if (u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/pedir/') || u.pathname.startsWith('/conoceme/') || u.pathname.startsWith('/si/') || u.pathname.startsWith('/ok/') || u.pathname.startsWith('/ficha/') || u.pathname.startsWith('/sumate/') || u.pathname.startsWith('/clave/') || u.pathname.startsWith('/conocidos/') || u.pathname.startsWith('/puerta/') || u.pathname.startsWith('/avisos-mail/') || u.pathname.startsWith('/.well-known/') || u.pathname === '/no-ofrecer' || u.pathname === '/recibo' || u.pathname === '/crear' || u.pathname === '/comunidades' || u.pathname === '/communities' || u.pathname === '/wpp/v1.jsonld' || u.pathname === '/__share') return;
  // App: primero la red (siempre la última versión), y si no hay conexión, la copia guardada
  e.respondWith(fetch(req).then((r) => {
    if (r.ok && r.type === 'basic') { const cp = r.clone(); if (req.mode !== 'navigate') caches.open(VERSION).then((c) => c.put(req, cp)); else if (u.pathname === '/' || u.pathname === '/index.html') caches.open(VERSION).then((c) => c.put('/', cp)); } // como "la app" se guarda solo la app: otra página no la pisa
    return r;
  }).catch(async () => (await caches.match(req, { ignoreSearch: req.mode === 'navigate' })) || (req.mode === 'navigate' ? caches.match('/') : Response.error())));
});

self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data.json(); } catch (_) { d = { title: 'Red', body: e.data && e.data.text() }; }
  const actions = Array.isArray(d.actions) ? d.actions.slice(0, 2) : [];
  e.waitUntil(self.registration.showNotification(d.title || 'Red', { body: d.body || '', icon: '/icon-192.png', badge: '/icon-192.png', tag: d.tag, actions, requireInteraction: !!d.decide, data: { url: d.url || '/', decide: d.decide || '', act: d.act || '' } }));
});
const sameOrigin = (url) => { try { return new URL(url, location.origin).origin === location.origin ? url : '/'; } catch (_) { return '/'; } }; // un aviso solo abre la app
const openUrl = (url0) => { const url = sameOrigin(url0); return clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ws) => { for (const w of ws) { if ('focus' in w) { w.navigate(url); return w.focus(); } } return clients.openWindow(url); }); };
// Red de agentes: los botones del aviso deciden ahí mismo, sin abrir la app (el link firmado es la llave)
async function decideFromNotification(token, choice, url) {
  try {
    const r = await fetch('/api/public/decide/' + encodeURIComponent(token), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ choice }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return self.registration.showNotification('Red', { body: j.error || '', icon: '/icon-192.png', badge: '/icon-192.png', data: { url } });
    if (j.open) return openUrl(j.open); // aceptaste presentar: falta mandarle el mensaje a la persona
    return self.registration.showNotification('Red', { body: j.done || '', icon: '/icon-192.png', badge: '/icon-192.png', tag: 'decided', silent: true, data: { url: '/#/agentes' } });
  } catch (_) { return openUrl(url); }
}
// Lo de todos los días (¿dio fruto?, ¿hecho?, ¿se vieron?): el botón lo resuelve sin abrir la app. Si no se puede, la abre.
async function actFromNotification(token, choice, url) {
  try {
    const r = await fetch('/api/public/act/' + encodeURIComponent(token), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ choice }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return openUrl(url);
    return self.registration.showNotification('Red', { body: j.done || '', icon: '/icon-192.png', badge: '/icon-192.png', tag: 'acted', silent: true, data: { url } });
  } catch (_) { return openUrl(url); }
}
self.addEventListener('notificationclick', (e) => {
  e.notification.close(); const data = e.notification.data || {}; const url = data.url || '/';
  if (data.act && (e.action === 'yes' || e.action === 'no')) { e.waitUntil(actFromNotification(data.act, e.action, url)); return; }
  if (data.decide && (e.action === 'yes' || e.action === 'no')) { e.waitUntil(decideFromNotification(data.decide, e.action, url)); return; }
  e.waitUntil(openUrl(url));
});
