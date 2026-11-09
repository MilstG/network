/* Red — app de superconector. Vanilla JS, sin build. */
(() => {
'use strict';

// ---------------- estado ----------------
const S = {
  data: { contacts: [], relations: [], interactions: [], requests: [], ideas: [], intros: [], favors: [], inboxs: [], aiMatch: null, digest: null, settings: {} },
  ai: false,
  mapFilter: null, mapMode: null, timeIdx: null,
  connFilter: 'todas',
  askAnswer: null, parsed: null, voiceText: '', prefill: null,
  solve: {}, table: null, tableAi: null, reach: null,
};
const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet');
const $toast = document.getElementById('toast');

// ---------------- utils ----------------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const daysSince = (d) => Math.max(0, Math.floor((Date.now() - new Date(d + 'T12:00:00').getTime()) / 864e5));
const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const fmtDate = (d) => { if (!d) return ''; const [y, m, dd] = d.split('-'); return `${+dd} ${MES[+m - 1]}${y !== today().slice(0, 4) ? ' ' + y : ''}`; };
const initials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const firstName = (n) => String(n || '').split(/\s+/)[0];
// toast(msg) o toast(msg, { label: 'Deshacer', fn }) para acciones reversibles
function toast(msg, action) {
  $toast.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action.label || 'Deshacer')}</button>` : ''}`;
  $toast.classList.remove('hidden'); clearTimeout(toast.t);
  if (action) $toast.querySelector('button').onclick = async () => { $toast.classList.add('hidden'); try { await action.fn(); } catch (e) { toast(e.message); } };
  toast.t = setTimeout(() => $toast.classList.add('hidden'), action ? 5000 : 2400);
}
const strip = ({ id, createdAt, updatedAt, ...rest }) => rest;
const pairKey = (a, b) => [+a, +b].sort((x, y) => x - y).join('-');

// ---------------- sin conexión ----------------
// Los datos se guardan en el teléfono; los cambios hechos sin señal quedan en cola y se mandan al volver.
const LS = { get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (_) { return false; } } };
// Copia de los datos para abrir sin conexión: IndexedDB (sin el límite de ~5MB de localStorage ni JSON.stringify)
const IDB = (() => {
  let dbp;
  const db = () => dbp || (dbp = new Promise((res, rej) => { const r = indexedDB.open('red', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
  const tx = (mode, fn) => db().then((d) => new Promise((res, rej) => { const t = d.transaction('kv', mode); const q = fn(t.objectStore('kv')); t.oncomplete = () => res(q.result); t.onerror = () => rej(t.error); }));
  return { get: (k) => tx('readonly', (st) => st.get(k)).catch(() => null), set: (k, v) => tx('readwrite', (st) => st.put(v, k)).catch(() => {}), del: (k) => tx('readwrite', (st) => st.delete(k)).catch(() => {}) };
})();
const QUEUEABLE = /^\/api\/(contact|relation|interaction|request|idea|intro|favor|inbox|settings|relations\/bulk)(\/|$)/;
let tmpSeq = LS.get('red.tmpseq', -1);
const nextTmp = () => { tmpSeq -= 1; LS.set('red.tmpseq', tmpSeq); return tmpSeq; };
const queue = () => LS.get('red.queue', []);
function offlineResult(method, url, body) {
  const q = queue(); const op = { method, url, body };
  let out = { ok: true };
  if (method === 'POST' && url === '/api/relations/bulk') out = { created: (body.pairs || []).map(([a, b]) => ({ id: nextTmp(), a: +a, b: +b, source: body.source })) };
  else if (method === 'POST') { op.tmp = nextTmp(); out = { ...body, id: op.tmp, createdAt: new Date().toISOString() }; }
  else if (method === 'PUT') out = { ...body };
  if (out.created) op.tmps = out.created.map((x) => x.id);
  q.push(op); LS.set('red.queue', q); S.offline = true; offlineBar();
  return out;
}
async function api(method, url, body) {
  let r;
  try { r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' }); }
  catch (_) {
    if (method !== 'GET' && QUEUEABLE.test(url)) return offlineResult(method, url, body);
    throw new Error(navigator.onLine === false ? 'Sin conexión: probá de nuevo cuando vuelva la señal' : 'No pude conectar con el servidor');
  }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && url !== '/api/login') { renderLogin(); throw new Error('No autorizado'); }
  if (!r.ok) throw new Error(j.error || 'Error');
  return j;
}
// Manda la cola en orden, cambiando los ids provisorios (negativos) por los reales
let flushing = false;
async function flushQueue() {
  if (flushing || !queue().length) return false; flushing = true;
  const map = LS.get('red.tmpmap', {});
  const fix = (v) => (typeof v === 'number' && v < 0 && map[v] != null ? map[v] : Array.isArray(v) ? v.map(fix) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fix(x)])) : v);
  let sent = 0, failed = 0;
  try {
    for (;;) {
      const q = queue(); if (!q.length) break; const op = q[0];
      const url = op.url.replace(/\/(-\d+)(?=\/|$)/g, (m, id) => '/' + (map[id] ?? id));
      const body = op.body ? fix(op.body) : undefined;
      // depende de algo creado sin conexión que no se pudo guardar: no mandar ids provisorios al servidor
      const hasTmp = (v) => (typeof v === 'number' ? v < 0 : Array.isArray(v) ? v.some(hasTmp) : v && typeof v === 'object' ? Object.values(v).some(hasTmp) : false);
      if (/\/-\d+(\/|$)/.test(url) || hasTmp(body)) { failed++; LS.set('red.queue', queue().slice(1)); continue; }
      let r;
      try { r = await fetch(url, { method: op.method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' }); }
      catch (_) { break; } // sigue sin conexión
      if (r.status === 401) { renderLogin(); break; }
      const j = await r.json().catch(() => ({}));
      if (r.ok) { if (op.tmp) map[op.tmp] = j.id; (op.tmps || []).forEach((t, i) => { const c = (j.created || [])[i]; if (c) map[t] = c.id; }); sent++; } else failed++;
      LS.set('red.tmpmap', map); LS.set('red.queue', queue().slice(1));
    }
  } finally { flushing = false; }
  // si la pantalla abierta usa un id provisorio (ej: #/contacto/-2), pasar al id real
  const h = location.hash.replace(/\/(-\d+)(?=\/|$)/g, (m, id) => '/' + (map[id] ?? id));
  if (h !== location.hash) history.replaceState(null, '', h);
  if (!queue().length) { LS.set('red.tmpmap', {}); S.offline = false; }
  if (sent || failed) { await reload().catch(() => {}); if (!['editar', 'encuentro'].includes(route()[0])) render(); toast(failed ? `Sincronizado, ${failed} cambio${failed > 1 ? 's' : ''} no se pudo guardar` : `${sent} cambio${sent > 1 ? 's' : ''} sincronizado${sent > 1 ? 's' : ''}`); }
  offlineBar();
  return true;
}
function offlineBar() {
  const n = queue().length; let el = document.getElementById('offbar');
  const show = S.offline || n;
  if (!show) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'offbar'; el.className = 'offline-bar'; el.setAttribute('role', 'status'); document.body.prepend(el); }
  el.textContent = navigator.onLine === false || S.offline ? `Sin conexión${n ? ` · ${n} cambio${n > 1 ? 's' : ''} para sincronizar` : ' · mostrando lo último guardado'}` : `${n} cambio${n > 1 ? 's' : ''} para sincronizar…`;
}
window.addEventListener('online', () => { S.offline = false; flushQueue().then(() => reload().then(() => { offlineBar(); render(); })).catch(() => {}); });
window.addEventListener('offline', () => { S.offline = true; offlineBar(); });
// Los caches derivados (ver invalidate) sólo se limpian cuando cambia S.data: al recargar y tras cada
// escritura. Invalidamos después de que el servidor responde, así un render que ocurra mientras la
// request está en vuelo no deja datos viejos cacheados; el caller muta S.data justo después.
async function reload() { S.data = await api('GET', '/api/all'); S.data.settings = S.data.settings || {}; invalidate(); IDB.set('cache', { data: S.data, ai: S.ai, at: Date.now() }); }
async function save(kind, obj) { const r = await (obj.id ? api('PUT', `/api/${kind}/${obj.id}`, obj) : api('POST', `/api/${kind}`, obj)); invalidate(); return r; }
async function del(kind, id) { await api('DELETE', `/api/${kind}/${id}`); invalidate(); }

// ---------------- texto / matching ----------------
const K = window.RedCore;
const { norm, tokens, overlap } = K;
function words(text, toks) {
  const r = []; String(text || '').split(/[,;|\n]+/).forEach((p) => { if (overlap(tokens(p), toks).length) r.push(p.trim()); });
  return [...new Set(r)].slice(0, 3);
}
const join = (...xs) => xs.flat().filter(Boolean).join(', ');
const offersText = (c) => join(c.canHelp, c.ai?.offers || []);
const seeksText = (c) => join(c.seeks, c.ai?.seeks || []);
const interestsText = (c) => join(c.interests, c.ai?.interests || []);

// ---------------- modelo derivado ----------------
const C = (id) => S.data.contacts.find((c) => c.id === +id);
const cname = (id) => (C(id) ? C(id).name : '¿?');
const rubrosOf = (c) => (c?.rubros || []).filter((r) => r.name && r.name.trim());
const PALETTE = ['#F2A541', '#4FB3BF', '#A78BFA', '#7DD87D', '#F47C7C', '#6FA8FF', '#E58AD6', '#D4C35A', '#8FD9C2', '#FF9F6B'];
let _rs = null;
function rubroStats() {
  if (_rs) return _rs;
  const m = new Map();
  S.data.contacts.forEach((c) => rubrosOf(c).forEach((r) => { const k = r.name.trim(); m.set(k, (m.get(k) || 0) + 1); }));
  return (_rs = [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}
function rubroColor(name) { if (!name) return '#6B7383'; const i = rubroStats().findIndex((x) => x[0] === name.trim()); return i < 0 ? '#6B7383' : PALETTE[i % PALETTE.length]; }
const colorOf = (c) => rubroColor(rubrosOf(c)[0]?.name);
const CLOSE = ['Lo vi 1 vez', 'Conocido', 'Colega', 'Cercano', 'Íntimo'];
const DEFAULT_CADENCE = { 1: 365, 2: 120, 3: 60, 4: 30, 5: 14 };
const cadence = (c) => +c.cadence || DEFAULT_CADENCE[c.closeness || 2] || 90;
const metAt = (c) => c.metAt || String(c.createdAt || today()).slice(0, 10);

let _last = null;
function lastContact(id) {
  if (!_last) { _last = new Map(); S.data.interactions.forEach((i) => (i.contactIds || []).forEach((x) => { if (!_last.has(x) || i.date > _last.get(x)) _last.set(x, i.date); })); }
  return _last.get(+id) || null;
}
function temperature(c) { const d = lastContact(c.id); return d ? daysSince(d) / cadence(c) : null; }
function tempLabel(t) { if (t == null) return ['Sin registro', 'var(--mut)']; if (t < 0.8) return ['Bien', 'var(--green)']; if (t < 1.5) return ['Mirar', 'var(--amber)']; return ['Fría', 'var(--red)']; }

let _adj = null;
function adjacency() {
  if (_adj) return _adj;
  const adj = new Map(); S.data.contacts.forEach((c) => adj.set(c.id, new Set()));
  S.data.relations.forEach((r) => { if (adj.has(r.a) && adj.has(r.b)) { adj.get(r.a).add(r.b); adj.get(r.b).add(r.a); } });
  return (_adj = adj);
}
function invalidate() { _rs = null; _last = null; _adj = null; _tok = null; _sugs = null; _bc = null; _grp = null; _gt = null; }
const related = (a, b) => adjacency().get(+a)?.has(+b);
const introExists = (a, b) => S.data.intros.some((i) => pairKey(i.a, i.b) === pairKey(a, b));

let _tok = null;
function T(c) {
  if (!_tok) _tok = new Map();
  if (!_tok.has(c.id)) _tok.set(c.id, { o: tokens(offersText(c)), s: tokens(seeksText(c)), i: tokens(interestsText(c)), hay: tokens([offersText(c), rubrosOf(c).map((r) => r.name + ' ' + (r.role || '')).join(' '), (c.ai?.sectors || []).join(' '), c.notes].join(' ')) });
  return _tok.get(c.id);
}

// Quién resuelve una necesidad: directo (cercanía ≥3) o a un salto vía alguien cercano.
function whoSolves(need, excludeId) {
  const nt = tokens(need); if (!nt.size) return [];
  const adj = adjacency(); const res = [];
  S.data.contacts.forEach((c) => {
    if (c.id === +excludeId) return;
    const ov = overlap(nt, T(c).hay); if (!ov.length) return;
    let via = null;
    if ((c.closeness || 0) < 3) {
      (adj.get(c.id) || new Set()).forEach((n) => { const nc = C(n); if (nc && nc.id !== +excludeId && (nc.closeness || 0) >= 3 && (!via || nc.closeness > via.closeness)) via = nc; });
    }
    res.push({ c, score: ov.length + (c.closeness || 1) / 10, via, direct: (c.closeness || 0) >= 3 });
  });
  return res.sort((a, b) => b.score - a.score).slice(0, 4);
}

// Valor de que dos personas se conozcan (para sugerencias y mesa)
function pairInfo(a, b) {
  if (related(a.id, b.id)) return { score: 0.3, type: 'conocidos', reason: 'Ya se conocen.' };
  const ta = T(a), tb = T(b);
  const ab = overlap(ta.o, tb.s), ba = overlap(tb.o, ta.s);
  const ai = overlap(ta.o, tb.i), bi = overlap(tb.o, ta.i);
  const shared = overlap(ta.i, tb.i);
  const ra = rubrosOf(a).map((r) => norm(r.name)), rb = rubrosOf(b).map((r) => norm(r.name));
  const cross = ra.length && rb.length && !ra.some((x) => rb.includes(x)) ? 0.6 : 0;
  const aiS = (S.data.aiMatch?.intros || []).find((x) => pairKey(x.a, x.b) === pairKey(a.id, b.id));
  let score = (ab.length + ba.length) * 3 + (ai.length + bi.length) * 1.5 + shared.length * 1.2 + cross + (aiS ? 2 + (aiS.score || 5) / 5 : 0);
  let type = 'afinidad', reason = '';
  if (aiS) { type = aiS.type || 'negocio'; reason = aiS.reason; }
  else if (ab.length || ba.length) { type = 'negocio'; reason = ab.length ? `${firstName(a.name)} ofrece ${words(offersText(a), new Set(ab)).join(', ')}, que ${firstName(b.name)} busca.` : `${firstName(b.name)} ofrece ${words(offersText(b), new Set(ba)).join(', ')}, que ${firstName(a.name)} busca.`; }
  else if (ai.length || bi.length) { type = 'negocio'; reason = ai.length ? `${firstName(a.name)} puede ayudar con ${words(offersText(a), new Set(ai)).join(', ')}, que a ${firstName(b.name)} le interesa.` : `${firstName(b.name)} puede ayudar con ${words(offersText(b), new Set(bi)).join(', ')}, que a ${firstName(a.name)} le interesa.`; }
  else if (shared.length) reason = `Comparten: ${words(interestsText(a), new Set(shared)).join(', ')}.`;
  else if (cross) reason = 'Vienen de mundos distintos.';
  return { score, type, reason };
}

let _sugs = null;
function suggestions() {
  if (_sugs) return _sugs;
  const cs = S.data.contacts; const out = []; const seen = new Set();
  (S.data.aiMatch?.intros || []).forEach((x) => { const a = C(x.a), b = C(x.b); if (!a || !b || related(a.id, b.id) || introExists(a.id, b.id)) return; seen.add(pairKey(a.id, b.id)); out.push({ a: a.id, b: b.id, type: x.type || 'negocio', reason: x.reason, score: 10 + (x.score || 5), ai: true }); });
  for (let x = 0; x < cs.length; x++) for (let y = x + 1; y < cs.length; y++) {
    const a = cs[x], b = cs[y]; const k = pairKey(a.id, b.id);
    if (seen.has(k) || related(a.id, b.id) || introExists(a.id, b.id)) continue;
    const p = pairInfo(a, b); if (p.score < 1.2 || !p.reason || p.reason.startsWith('Vienen')) continue;
    out.push({ a: a.id, b: b.id, type: p.type, reason: p.reason, score: p.score + ((a.closeness || 1) + (b.closeness || 1)) / 10 });
  }
  return (_sugs = out.sort((p, q) => q.score - p.score).slice(0, 40));
}

let _bc = null;
const betweenness = () => _bc || (_bc = K.betweenness(adjacency()));
const warmPath = (targetId) => K.warmPath(S.data.contacts, adjacency(), targetId);

function favorBalance(id) {
  const f = S.data.favors.filter((x) => x.contactId === +id);
  const introsGiven = S.data.intros.filter((i) => (i.a === +id || i.b === +id) && ['hecha', 'dio_fruto', 'no_funciono'].includes(i.status)).length;
  return { given: f.filter((x) => x.dir === 'di').length + introsGiven, received: f.filter((x) => x.dir === 'recibi').length, list: f, introsGiven };
}

// ---------------- iconos ----------------
const sv = (d, w = 22) => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">${d}</svg>`;
const I = {
  red: sv('<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="9"/>'),
  din: sv('<path d="M4 18l6-6 4 4 6-8"/>'),
  con: sv('<circle cx="6" cy="12" r="3"/><circle cx="18" cy="12" r="3"/><path d="M9 12h6"/>'),
  idea: sv('<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 00-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0012 3z"/>'),
  plus: sv('<path d="M12 5v14M5 12h14"/>'),
  back: sv('<path d="M15 6l-6 6 6 6"/>', 20),
  mic: sv('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/>', 20),
  x: sv('<path d="M6 6l12 12M18 6L6 18"/>', 16),
  search: sv('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>', 20),
  bell: sv('<path d="M6 8a6 6 0 0112 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 20a2 2 0 004 0"/>', 20),
  expand: sv('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', 18),
  play: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>',
  pause: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>',
  copy: sv('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 012-2h10"/>', 16),
  spark: sv('<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/>', 16),
};
const av = (c, cls = '') => `<div class="av ${cls}" style="background:${colorOf(c)}">${esc(initials(c?.name))}</div>`;
const aiBadge = '<span class="tag ai-tag">IA</span>';

// ---------------- router ----------------
function route() { return (location.hash.replace(/^#\/?/, '') || 'red').split('/'); }
function go(h) { if (location.hash === '#/' + h) render(); else location.hash = '#/' + h; }
window.addEventListener('hashchange', render);

function shell(content, tab) {
  if (tab === 'form') return `<div class="wrap">${content}</div>`;
  const tabs = [['red', 'Red', I.red], ['dinamicas', 'Dinámicas', I.din], ['conectar', 'Conectar', I.con], ['ideas', 'Ideas', I.idea]];
  return `<div class="wrap has-nav">${content}</div>
  <button class="fab" data-act="fab" aria-label="Agregar" title="Agregar (N)">${I.plus}</button>
  <nav class="nav" aria-label="Secciones">${tabs.map(([k, l, ic]) => `<button class="${tab === k ? 'on' : ''}" data-go="${k}"${tab === k ? ' aria-current="page"' : ''}>${ic}${l}</button>`).join('')}</nav>`;
}
const header = (title, right = '') => `<div class="row" style="justify-content:space-between;margin-bottom:8px"><button class="icon-btn" data-act="back" aria-label="Volver">${I.back}</button><div class="b">${title}</div>${right || '<span style="width:44px"></span>'}</div>`;

function render() {
  const [p, id] = route();
  if (p === 'bandeja' && id) { const it = S.data.inboxs.find((x) => x.id === +id); if (it) { openInbox(it); return; } }
  const views = { red: vRed, dinamicas: vDin, conectar: vCon, ideas: vIdeas, contacto: () => vContact(+id), editar: () => vEdit(id === 'nuevo' ? null : +id), encuentro: () => vEncuentro(id ? +id : null), compartido: () => vEncuentro(null), buscar: vSearch, bandeja: vInbox, resumen: vResumen, mesa: vMesa, llegar: vLlegar, importar: vImport, duplicados: vDupes, grupo: () => vGrupo(id), mundo: () => vMundo(+id) };
  // re-render de la misma pantalla (ej: cambiar cercanía, marcar intro): no saltar arriba
  const same = render.last === location.hash; const y = window.scrollY; render.last = location.hash;
  S.dirty = false; refreshTC();
  $app.innerHTML = (views[p] || vRed)();
  window.scrollTo(0, same ? y : 0);
  if (p === 'red' || !views[p]) afterRed(); else stopPlay();
}

// ---------------- RED ----------------
function months() {
  const cs = S.data.contacts; if (!cs.length) return [];
  const min = cs.map(metAt).sort()[0].slice(0, 7); const out = []; let [y, m] = min.split('-').map(Number);
  const end = today().slice(0, 7);
  while (true) { const k = `${y}-${String(m).padStart(2, '0')}`; out.push(k); if (k >= end || out.length > 240) break; m++; if (m > 12) { m = 1; y++; } }
  return out;
}
function timeCut() { const ms = months(); if (S.timeIdx == null || S.timeIdx >= ms.length - 1) return null; return ms[S.timeIdx]; }
function visibleContacts() { const cut = timeCut(); return cut ? S.data.contacts.filter((c) => metAt(c).slice(0, 7) <= cut) : S.data.contacts; }
function visibleRelations(vis) {
  const ids = new Set(vis.map((c) => c.id));
  return S.data.relations.filter((r) => ids.has(r.a) && ids.has(r.b));
}

// Colores del tema para los SVG (los atributos SVG no leen variables CSS)
const TC = {};
function refreshTC() { const cs = getComputedStyle(document.documentElement); ['bg', 'tx', 'tx2', 'mut', 'dim', 'line', 'card', 'line2', 'amber', 'green', 'frost', 't-ok', 't-look', 'map-edge', 'map-edge-me', 'map-edge-lit', 'on-tx'].forEach((k) => (TC[k] = cs.getPropertyValue('--' + k).trim())); }
const inFilter = (c) => !S.mapFilter || rubrosOf(c).some((r) => r.name.trim() === S.mapFilter);
// ---------------- mapa: modos, grupos y estadísticas ----------------
// Hasta BIG contactos se ven todos en anillos; más que eso, el mapa arranca por grupos (no se dibuja a cada persona).
const BIG = 40;
const mapMode = () => S.mapMode || (S.data.contacts.length > BIG ? 'grupos' : 'anillos');
const colorBy = () => S.colorBy || 'rubro';
const LENSES = [['todo', 'Todos'], ['nucleo', 'Núcleo'], ['puentes', 'Puentes'], ['frios', 'Se enfrían']];
// Temperatura en 4 niveles (y "sin registro")
const tempClass = (c) => { const t = temperature(c); return t == null ? 'none' : t < 0.5 ? 'warm' : t < 0.8 ? 'ok' : t < 1.5 ? 'look' : 'cold'; };
const TEMP = { warm: 'Cálida', ok: 'Bien', look: 'Mirar', cold: 'Fría', none: 'Sin registro' };
const CLOSE_RAMP = ['#5B6B7A', '#4A8C96', '#4FB3BF', '#F2C27A', '#F2A541'];
const isNew = (c) => daysSince(metAt(c)) <= 30;
// Puentes: cuánto conecta cada persona (betweenness normalizado 0..1)
function bridgeScore(id) { const bc = betweenness(); let max = 0; bc.forEach((v) => { if (v > max) max = v; }); return max ? (bc.get(+id) || 0) / max : 0; }
const nodeR = (c) => 5.5 + 7.5 * Math.sqrt(bridgeScore(c.id)) + Math.max(0, (c.closeness || 2) - 3) * 0.6;
// Grupos: rubro principal; los 11 más grandes tienen grupo propio y el resto va a "Otros"
let _grp = null;
function groups() {
  if (_grp) return _grp;
  const by = new Map(); S.data.contacts.forEach((c) => { const k = rubrosOf(c)[0]?.name?.trim() || 'Sin rubro'; if (!by.has(k)) by.set(k, []); by.get(k).push(c); });
  let list = [...by.entries()].sort((a, b) => b[1].length - a[1].length);
  if (list.length > 12) { const rest = list.slice(11).flatMap(([, m]) => m); list = [...list.slice(0, 11), ['Otros', rest]]; }
  const of = new Map(); list.forEach(([k, m]) => m.forEach((c) => of.set(c.id, k)));
  return (_grp = { list, of, members: new Map(list) });
}
const groupOf = (c) => groups().of.get(c.id);
// Texto en color de rubro: en tema claro los pasteles no se leen, va gris oscuro
const labelCol = (col) => (/^#[ef]/i.test(TC.bg) ? TC.tx2 : col);
const groupColor = (k) => (k === 'Otros' ? TC.mut : k === 'Sin rubro' ? TC['map-edge'] : rubroColor(k));
// Vínculos que cruzan entre grupos: Map 'a|b' → cantidad
function crossLinks() {
  const m = new Map();
  S.data.relations.forEach((r) => { const a = C(r.a), b = C(r.b); if (!a || !b) return; const ga = groupOf(a), gb = groupOf(b); if (!ga || !gb || ga === gb) return; const k = [ga, gb].sort().join('|'); m.set(k, (m.get(k) || 0) + 1); });
  return m;
}
// Grupos grandes que no se tocan: oportunidad de intros
function gaps() {
  const cl = crossLinks(); const L = groups().list.filter(([k, m]) => m.length >= 3 && k !== 'Otros' && k !== 'Sin rubro'); const out = [];
  L.forEach(([a, ma], i) => L.slice(i + 1).forEach(([b, mb]) => { if (!cl.get([a, b].sort().join('|'))) out.push({ a, b, n: ma.length + mb.length }); }));
  return out.sort((x, y) => y.n - x.n);
}
// Puente: conoce gente de al menos N grupos distintos (N se elige en Resumen → Mapa; por defecto 2)
const bridgeMin = () => Math.min(5, Math.max(2, +S.data.settings?.bridgeMin || 2));
let _gt = null;
function groupsTouched(id) {
  if (!_gt) _gt = new Map();
  if (!_gt.has(id)) { const g = new Set(); (adjacency().get(id) || new Set()).forEach((n) => { const x = C(n); if (x) g.add(groupOf(x)); }); _gt.set(id, g.size); }
  return _gt.get(id);
}
const isBridge = (c, min = bridgeMin()) => groupsTouched(c.id) >= min;
// Lente: qué contactos se muestran en anillos y grafo
function lensContacts(cs) {
  const l = S.lens || 'todo';
  if (l === 'nucleo') return cs.filter((c) => (c.closeness || 2) >= 3);
  if (l === 'puentes') return cs.filter((c) => isBridge(c)).sort((a, b) => groupsTouched(b.id) - groupsTouched(a.id) || bridgeScore(b.id) - bridgeScore(a.id)).slice(0, 40);
  if (l === 'frios') return cs.filter((c) => (temperature(c) ?? 0) >= 0.8 && (c.closeness || 2) >= 2);
  return cs;
}
// Color de cada nodo según "Colorear por"
function nodeFill(c) {
  const by = colorBy();
  if (by === 'temp') { const t = tempClass(c); return t === 'warm' ? TC.amber : t === 'ok' ? TC['t-ok'] : t === 'look' ? TC['t-look'] : t === 'cold' ? TC.frost : TC['map-edge']; }
  if (by === 'cercania') return CLOSE_RAMP[(c.closeness || 2) - 1];
  return colorOf(c);
}

function statsRow() {
  const cs = S.data.contacts; const nw = cs.filter(isNew).length;
  const withT = cs.filter((c) => temperature(c) != null); const warm = withT.filter((c) => ['warm', 'ok'].includes(tempClass(c))).length;
  const cooling = cs.filter((c) => (temperature(c) ?? 0) >= 1 && (c.closeness || 0) >= 2).length;
  const bridges = cs.filter((c) => isBridge(c)).length;
  const todo = suggestions().length + S.data.requests.filter((r) => r.status !== 'resuelto').length;
  const st = (act, big, label, sub, col = '') => `<button class="card stat clickable" ${act}><div class="big"${col ? ` style="color:${col}"` : ''}>${big}</div><div class="tiny muted">${label}</div>${sub ? `<div class="tiny" style="color:var(--tx2)">${sub}</div>` : ''}</button>`;
  return `<div class="statrow">${st('data-go="buscar"', cs.length, 'Contactos', nw ? `+${nw} en 30 días` : '')}${st('data-act="colorby" data-v="temp"', withT.length ? Math.round((100 * warm) / withT.length) + '%' : '—', 'Relaciones al día', cooling ? `${cooling} se enfrían` : '', 'var(--green)')}${st('data-act="lens" data-v="puentes"', bridges, 'Puentes', `unen ${bridgeMin()}+ grupos`, 'var(--violet)')}${st('data-go="conectar"', todo, 'Para conectar', '', 'var(--amber)')}</div>`;
}

function vRed() {
  const cs = S.data.contacts;
  const inbox = S.data.inboxs.length;
  let b = `<div class="row" style="justify-content:space-between;align-items:flex-end">
      <div><div class="eyebrow">Tu red</div><h1>${cs.length} contacto${cs.length === 1 ? '' : 's'}</h1></div>
      <div class="row" style="gap:8px"><button class="icon-btn" data-go="resumen" aria-label="Resumen y ajustes">${I.bell}</button><button class="icon-btn" data-go="buscar" aria-label="Buscar">${I.search}</button></div></div>`;
  const fu = followups().length;
  if (fu) b += `<button class="banner" data-go="conectar"><b>${fu}</b> intro${fu > 1 ? 's esperan' : ' espera'} resultado: ¿${fu > 1 ? 'dieron' : 'dio'} fruto? →</button>`;
  if (inbox) b += `<button class="banner" data-go="bandeja"><b>${inbox}</b> encuentro${inbox > 1 ? 's' : ''} o chat${inbox > 1 ? 's' : ''} para registrar →</button>`;
  const bd = K.upcomingBirthdays(S.data.contacts, today(), 14);
  if (bd.length) b += `<div class="card"><div class="tiny muted" style="margin-bottom:6px">Cumpleaños</div><div class="tags">${bd.slice(0, 6).map((x) => `<span class="person clickable" data-go="contacto/${x.c.id}">${av(x.c, 'sm')}${esc(firstName(x.c.name))} <span class="muted">· ${x.inDays === 0 ? '<b style="color:var(--amber)">hoy</b>' : x.inDays === 1 ? 'mañana' : 'en ' + x.inDays + 'd'}</span></span>`).join('')}</div></div>`;
  if (S.data.digest?.text) b += `<button class="card clickable" style="width:100%;text-align:left;color:inherit" data-go="resumen"><div class="tiny muted">Tu semana</div><div class="small" style="color:var(--tx2);line-height:1.45;margin-top:4px">${esc(S.data.digest.text.slice(0, 200))}${S.data.digest.text.length > 200 ? '…' : ''}</div></button>`;
  if (!cs.length) return shell(b + `<div class="steps"><p class="sub" style="margin:0 0 4px">Empezá en tres pasos. En 10 minutos ya vas a ver intros sugeridas.</p>
    <button class="card step clickable" data-go="editar/nuevo"><span class="n">1</span><span><span class="b">Cargá 5 personas cercanas</span><br><span class="small muted">Con rubro, qué ofrecen y qué buscan. Es lo que usa la app para cruzarlos.</span></span></button>
    <button class="card step clickable" data-act="s-encuentro"><span class="n">2</span><span><span class="b">Contá tu último encuentro</span><br><span class="small muted">${S.ai ? 'Dictalo o pegá un chat: Claude saca contactos, pedidos y favores.' : 'Con quién estuviste y de qué hablaron.'}</span></span></button>
    <button class="card step clickable" data-go="resumen"><span class="n">3</span><span><span class="b">Conectá el calendario y las notificaciones</span><br><span class="small muted">Después de cada reunión te pregunto cómo fue.</span></span></button></div>`, 'red');
  if (S.ideaFocus) b += focusCard();
  const mode = mapMode(); const lens = S.lens || 'todo';
  b += `<div class="row" style="justify-content:space-between;margin-top:8px;gap:8px;flex-wrap:wrap"><div class="segtoggle" style="grid-template-columns:repeat(3,1fr)">${[['anillos', 'Anillos'], ['grupos', 'Grupos'], ['grafo', 'Grafo']].map(([k, l]) => `<button class="${mode === k ? 'on' : ''}" data-act="mapmode" data-v="${k}"${mode === k ? ' aria-pressed="true"' : ''}>${l}</button>`).join('')}</div>
    <label class="row tiny muted" style="margin:0;gap:6px">Colorear por<select id="colorby" style="width:auto;padding:5px 8px;font-size:13px">${[['rubro', 'Rubro'], ['temp', 'Temperatura'], ['cercania', 'Cercanía']].map(([k, l]) => `<option value="${k}" ${colorBy() === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>`;
  b += `<div class="chips">${LENSES.map(([k, l]) => `<button class="chip ${lens === k && !S.mapFilter ? 'on' : ''}" data-act="lens" data-v="${k}">${l}</button>`).join('')}${mode !== 'grupos' || lens !== 'todo' ? groups().list.filter(([k]) => k !== 'Otros' && k !== 'Sin rubro').map(([n]) => `<button class="chip ${S.mapFilter === n ? 'on' : ''}" data-act="mapf" data-v="${esc(n)}"><span class="dot" style="background:${rubroColor(n)}"></span>${esc(n)}</button>`).join('') : ''}</div>`;
  b += `<div id="mapwrap" class="mapwrap"><button class="icon-btn mapfs-btn" data-act="mapfs" aria-label="Pantalla completa">${I.expand}</button><div id="mapbox">${mapInner()}</div></div>`;
  b += mapLegend();
  if (mode === 'grupos' && lens === 'todo' && !S.ideaFocus) b += groupInsights();
  if (colorBy() === 'temp') { const cold = cs.filter((c) => (temperature(c) ?? 0) >= 1 && (c.closeness || 0) >= 3); if (cold.length) b += `<button class="card row clickable" style="width:100%;text-align:left;color:inherit" data-act="gofrios"><span class="dot" style="background:var(--frost)"></span><span class="grow small"><b>${cold.length} persona${cold.length > 1 ? 's' : ''} importante${cold.length > 1 ? 's' : ''} se enfría${cold.length > 1 ? 'n' : ''}.</b> <span class="muted">${esc(cold.slice(0, 3).map((c) => firstName(c.name)).join(', '))}</span></span><span class="small" style="color:var(--frost)">Escribirles →</span></button>`; }
  const ms = months();
  if (ms.length > 1) {
    const cum = K.cumulative(cs.map(metAt), ms); const max = Math.max(1, ...cum); const W = 320, H = 36;
    const pts = cum.map((v, i) => `${Math.round((W * i) / Math.max(1, cum.length - 1))} ${Math.round(H - 2 - ((H - 6) * v) / max)}`);
    b += `<div class="card" style="padding:10px 12px"><div class="row" style="gap:10px"><button class="icon-btn" style="width:36px;height:36px;background:var(--tx);color:var(--on-tx);border:none" data-act="timeplay" aria-label="${S.playing ? 'Pausar' : 'Reproducir la evolución de tu red'}">${S.playing ? I.pause : I.play}</button><div class="grow"><div class="row" style="justify-content:space-between"><span class="tiny muted">Evolución · mes a mes</span><span class="tiny b" id="timelbl">${timeLabel()}</span></div>
      <svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" preserveAspectRatio="none" aria-hidden="true" style="display:block;margin-top:4px"><path d="M${pts.join(' L')} L${W} ${H} L0 ${H} Z" fill="var(--teal)" fill-opacity=".15"/><path d="M${pts.join(' L')}" fill="none" stroke="var(--teal)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
      <input type="range" id="timer" min="0" max="${ms.length - 1}" value="${S.timeIdx ?? ms.length - 1}" style="padding:0;border:none;background:none;margin-top:2px" aria-label="Ver la red en el tiempo"></div></div></div>`;
  }
  b += statsRow();
  return shell(b, 'red');
}
function mapLegend() {
  const mode = mapMode(), by = colorBy(), cs = S.data.contacts;
  if (mode === 'grupos' && (S.lens || 'todo') === 'todo' && !S.ideaFocus) return `<div class="legend"><span><span style="width:16px;border-top:2.5px solid var(--frost)"></span>se enfrían</span><span><span style="width:16px;border-top:2.5px solid var(--amber)"></span>relación cálida</span><span><span style="width:16px;border-top:4px solid var(--map-edge)"></span>grosor = vínculos entre grupos</span><span>tocá un grupo para abrirlo</span></div>`;
  if (by === 'temp') { const n = (k) => cs.filter((c) => tempClass(c) === k).length; return `<div class="legend"><span><span class="dot" style="background:var(--amber);box-shadow:0 0 6px 2px rgba(242,165,65,.45)"></span>Cálida ${n('warm')}</span><span><span class="dot" style="background:var(--t-ok)"></span>Bien ${n('ok')}</span><span><span class="dot" style="background:var(--t-look)"></span>Mirar ${n('look')}</span><span><span class="dot" style="border:1.5px dashed var(--frost);width:10px;height:10px;border-radius:5px"></span>Fría ${n('cold')}</span><span><span class="dot" style="background:var(--map-edge)"></span>Sin registro ${n('none')}</span></div>`; }
  if (by === 'cercania') return `<div class="legend">${CLOSE.map((l, i) => `<span><span class="dot" style="background:${CLOSE_RAMP[i]}"></span>${l}</span>`).join('')}</div>`;
  return `<div class="legend"><span><span class="dot" style="background:var(--mut);width:12px;height:12px;border-radius:6px"></span>más grande = une más grupos</span><span><span class="dot" style="background:var(--amber);box-shadow:0 0 6px 2px rgba(242,165,65,.45)"></span>cálida</span><span><span class="dot" style="border:1.5px dashed var(--frost);width:10px;height:10px;border-radius:5px"></span>se enfría</span><span><span style="width:16px;border-top:2px dashed var(--amber)"></span>intro sugerida · tocá +</span></div>`;
}
function groupInsights() {
  const L = groups().list; const tot = S.data.contacts.length; let h = '';
  const g = gaps()[0];
  if (g) h += `<div class="card row" style="align-items:flex-start"><span class="dot" style="background:var(--amber);margin-top:6px"></span><div class="grow"><div class="b small">${esc(g.a)} y ${esc(g.b)} no se tocan</div><div class="small" style="color:var(--tx2);line-height:1.4">${g.n} personas y ningún vínculo entre ellas: sos el único nexo. Ahí hay intros con valor.</div></div></div>`;
  const big = L[0];
  if (big && tot >= 10) { const pct = Math.round((100 * big[1].length) / tot); h += `<button class="card row clickable" style="width:100%;text-align:left;color:inherit" data-go="grupo/${encodeURIComponent(big[0])}"><span class="dot" style="background:${groupColor(big[0])}"></span><span class="grow small"><b>${esc(big[0])}</b> es el ${pct}% de tu red${pct >= 35 ? ': está muy concentrada' : ''}. ${L.length} grupos en total.</span><span class="muted">→</span></button>`; }
  return h;
}
function focusCard() {
  const f = S.ideaFocus;
  const rows = f.items.map((x) => {
    const c = x.id && C(x.id);
    if (!c) return `<div class="row small"><span class="muted" style="width:96px;flex:none">${esc(x.label)}</span><span class="grow" style="color:var(--amber)">nadie en tu red</span></div>`;
    const p = warmPath(c.id); const chain = p ? p.path.slice(1, -1).map((v) => esc(firstName(cname(v)))) : [];
    return `<div class="row small"><span class="muted" style="width:96px;flex:none">${esc(x.label || '')}</span>${av(c, 'sm')}<span class="grow clickable" data-go="contacto/${c.id}">${esc(c.name)}<br><span class="tiny muted">${chain.length ? 'vía ' + chain.join(' → ') : (c.closeness || 2) >= 3 ? 'directo' : 'lo conocés poco'}</span></span>${chain.length ? `<button class="btn sm" data-act="intro" data-a="${p.path[1]}" data-b="${p.path[2]}" data-t="puntual" data-why="${esc('Para ' + f.title)}">Pedir intro</button>` : ''}</div>`;
  }).join('');
  return `<div class="card col focus"><div class="row" style="justify-content:space-between;align-items:flex-start"><div><div class="tiny" style="color:var(--amber)">Idea en el mapa</div><div class="b">${esc(f.title)}</div></div><button class="icon-btn" style="width:36px;height:36px" data-act="ideaclose" aria-label="Cerrar idea">${I.x}</button></div>${rows}<div class="tiny muted">En el mapa: resaltados los que suman a la idea, con la cadena de intros más cálida desde vos.</div></div>`;
}
function timeLabel() { const cut = timeCut(); const n = visibleContacts().length; if (!cut) return `Hoy · ${n}`; const [y, m] = cut.split('-'); return `${MES[+m - 1]} ${y} · ${n} contactos`; }
function mapInner() {
  const mode = mapMode();
  if (mode === 'grafo') return `<div id="gwrap"><svg id="gsvg" viewBox="0 0 360 400" width="100%" role="img" aria-label="Grafo interactivo de tu red, agrupado por rubro"><g id="gview"></g></svg><div class="tiny muted" style="text-align:center">Arrastrá, hacé zoom con dos dedos y tocá un nodo.</div><div id="gcard"></div></div>`;
  if (mode === 'grupos' && (S.lens || 'todo') === 'todo' && !S.ideaFocus) return groupsSvg();
  return ringSvg();
}
function refreshMap() { const box = document.getElementById('mapbox'); if (!box) return; box.innerHTML = mapInner(); if (mapMode() === 'grafo') initGraph(); const l = document.getElementById('timelbl'); if (l) l.textContent = timeLabel(); }
function afterRed() {
  if (mapMode() === 'grafo' && document.getElementById('gsvg')) initGraph();
  const t = document.getElementById('timer');
  if (t) t.addEventListener('input', () => { stopPlay(); S.timeIdx = +t.value; _sugs = null; refreshMap(); });
  const sel = document.getElementById('colorby');
  if (sel) sel.addEventListener('change', () => { S.colorBy = sel.value; render(); });
  S.mapAnimated = true;
}
// ▶ evolución: recorre los meses y los nuevos de cada mes aparecen con un pulso
function stopPlay() { clearInterval(S.playTimer); S.playTimer = null; if (S.playing) { S.playing = false; const b = document.querySelector('[data-act=timeplay]'); if (b) { b.innerHTML = I.play; b.setAttribute('aria-label', 'Reproducir la evolución de tu red'); } } }
function togglePlay() {
  if (S.playing) { stopPlay(); return; }
  const ms = months(); if (ms.length < 2) return;
  S.playing = true; S.timeIdx = 0; S.mapAnimated = true;
  const b = document.querySelector('[data-act=timeplay]'); if (b) { b.innerHTML = I.pause; b.setAttribute('aria-label', 'Pausar'); }
  const step = () => {
    const t = document.getElementById('timer'); if (!t) { stopPlay(); return; }
    t.value = S.timeIdx; _sugs = null; refreshMap();
    if (S.timeIdx >= ms.length - 1) { S.timeIdx = null; stopPlay(); refreshMap(); return; }
    S.timeIdx++;
  };
  step(); S.playTimer = setInterval(step, Math.max(180, Math.min(600, 6000 / ms.length)));
}

// ---- dibujo de nodos ----
// Con muchos contactos las etiquetas se acomodan solas; la que no entra aparece al tocar o hacer zoom.
function nodeSvg(c, x, y, op = 1, opts = {}) {
  const r = opts.r || nodeR(c); const by = colorBy(); const t = tempClass(c);
  const cold = t === 'cold'; const fill = nodeFill(c); const rb = rubrosOf(c);
  const pop = !S.mapAnimated && !opts.noPop ? ` class="pop" style="animation-delay:${Math.round((opts.ring || 0) * 60)}ms"` : '';
  let s = `<g class="clickable" data-nid="${c.id}" opacity="${op}"${opts.go ? ` data-go="${opts.go}"` : ''}><title>${esc(c.name)} · ${TEMP[t]}</title><g${pop}>`;
  if (cold && by !== 'cercania') s += `<circle cx="${x}" cy="${y}" r="${r}" fill="${by === 'temp' ? TC.frost : fill}" fill-opacity=".22" stroke="${TC.frost}" stroke-width="1.5" stroke-dasharray="2 2"/>`;
  else { s += `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`; if (by === 'rubro' && rb[1]) s += `<path d="M${x} ${y - r} A${r} ${r} 0 0 1 ${x} ${y + r} Z" fill="${rubroColor(rb[1].name)}"/>`; }
  if (isBridge(c)) s += `<circle cx="${x}" cy="${y}" r="${r + 3.5}" fill="none" stroke="${TC.tx}" stroke-opacity=".35"/>`;
  if (opts.tag) s += `<circle cx="${x}" cy="${y}" r="${r + 4}" fill="none" stroke="${TC.amber}" stroke-width="2"/>`;
  if (r >= 9) s += `<text x="${x}" y="${y + 3.2}" font-size="${r >= 12 ? 8.5 : 7.5}" font-weight="600" text-anchor="middle" fill="${cold && by !== 'cercania' ? TC.frost : '#0F1115'}" pointer-events="none">${esc(initials(c.name))}</text>`;
  s += '</g>';
  if (opts.label) s += `<text x="${opts.label.x}" y="${opts.label.y}" font-size="8.5" text-anchor="${opts.label.anchor}" fill="${opts.strong ? TC.tx : TC.mut}" pointer-events="none">${esc(firstName(c.name))}</text>`;
  if (opts.tag) s += `<text x="${x}" y="${y + r + 20}" font-size="8" font-weight="600" text-anchor="middle" fill="${TC.amber}" pointer-events="none">${esc(opts.tag.length > 22 ? opts.tag.slice(0, 21) + '…' : opts.tag)}</text>`;
  if (isNew(c) && !timeCut()) s += `<circle class="ping" cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${TC.green}" stroke-width="1.5"/>`;
  else if (S.playing && timeCut() && metAt(c).slice(0, 7) === timeCut()) s += `<circle class="ping" cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${TC.green}" stroke-width="1.5"/>`;
  return s + '</g>';
}
const glowSvg = (x, y, r) => `<circle class="glow" cx="${x}" cy="${y}" r="${r + 6}" fill="${TC.amber}" filter="url(#mblur)"/>`;
const DEFS = `<defs><filter id="mblur" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="5"/></filter></defs>`;
function labelsFor(list, pos, strong, bounds, reserved) {
  const items = list.map((c) => { const [x, y] = pos.get(c.id); return { id: c.id, x, y, r: nodeR(c), text: firstName(c.name), size: 8.5, force: strong(c), prio: (strong(c) ? 10 : 0) + bridgeScore(c.id) * 3 + (c.closeness || 2) }; }).sort((a, b) => b.prio - a.prio);
  return K.placeLabels(items, bounds, reserved);
}

// ---- idea en el mapa: quiénes cubren cada necesidad y el camino más cálido hasta cada uno ----
function ideaFocus() {
  const f = S.ideaFocus; if (!f) return null;
  const ids = new Set([0]); const tags = new Map(); const paths = [];
  f.items.filter((x) => x.id && C(x.id)).forEach((x) => {
    tags.set(x.id, [tags.get(x.id), x.label].filter(Boolean).join(' · '));
    const wp = warmPath(x.id); if (wp) { wp.path.forEach((v) => ids.add(v)); paths.push(wp.path); } else ids.add(x.id);
  });
  return { ids, tags, paths };
}
function focusLines(posOf, F) {
  let s = ''; const seen = new Set();
  F.paths.forEach((p) => { for (let i = 0; i + 1 < p.length; i++) { const k = pairKey(p[i], p[i + 1]); if (seen.has(k)) continue; seen.add(k); const a = posOf(p[i]), b = posOf(p[i + 1]); if (a && b) s += `<line class="flow" x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${TC.amber}" stroke-width="2.4" stroke-dasharray="6 4" stroke-linecap="round" opacity=".95"/>`; } });
  return s;
}

// ---- Anillos 2.0 ----
const RC = 200, RR = { 5: 46, 4: 78, 3: 110, 2: 140, 1: 164 };
function ringPositions(cs) {
  const by = new Map(); cs.forEach((c) => { const k = groupOf(c) || 'Sin rubro'; if (!by.has(k)) by.set(k, []); by.get(k).push(c); });
  const keys = [...by.keys()].sort((a, b) => by.get(b).length - by.get(a).length);
  const pos = new Map(); const sectors = []; let ang = -Math.PI / 2;
  keys.forEach((k) => {
    const g = by.get(k).sort((a, b) => (b.closeness || 1) - (a.closeness || 1)); const span = (2 * Math.PI * g.length) / cs.length;
    sectors.push({ k, a1: ang, a2: ang + span, n: g.length });
    const perRing = {}; g.forEach((c) => { const cl = c.closeness || 2; perRing[cl] = (perRing[cl] || 0) + 1; });
    const seen = {};
    g.forEach((c) => {
      const cl = c.closeness || 2; const i = (seen[cl] = (seen[cl] || 0) + 1) - 1; const n = perRing[cl];
      const a = ang + span * (i + 0.5) / n; const r = (RR[cl] || 140) + (n > 3 ? (i % 2 ? 8 : -8) : 0);
      pos.set(c.id, [Math.round((RC + r * Math.cos(a)) * 10) / 10, Math.round((RC + r * Math.sin(a)) * 10) / 10]);
    });
    ang += span;
  });
  return { pos, sectors };
}
function ringSvg() {
  const all = visibleContacts(); if (!all.length) return '<div class="empty">Sin contactos en esa fecha.</div>';
  const cs = lensContacts(all); if (!cs.length) return '<div class="empty">Nadie en este filtro por ahora.</div>';
  const { pos, sectors } = ringPositions(cs);
  const F = ideaFocus(); const on = (c) => (F ? F.ids.has(c.id) : inFilter(c));
  let s = `<svg viewBox="-36 -8 472 416" width="100%" role="img" aria-label="Mapa de tu red: anillos por cercanía y sectores por rubro">${DEFS}`;
  if (colorBy() === 'rubro') sectors.forEach((x) => { if (x.a2 - x.a1 > 0.02) s += `<path d="${K.annular(RC, RC, 24, 172, x.a1 + 0.008, x.a2 - 0.008)}" fill="${groupColor(x.k)}" opacity=".08"/>`; });
  else sectors.forEach((x) => { s += `<line x1="${RC + 24 * Math.cos(x.a1)}" y1="${RC + 24 * Math.sin(x.a1)}" x2="${RC + 172 * Math.cos(x.a1)}" y2="${RC + 172 * Math.sin(x.a1)}" stroke="${TC.line}"/>`; });
  [46, 78, 110, 140, 164].forEach((r) => (s += `<circle cx="${RC}" cy="${RC}" r="${r}" fill="none" stroke="${TC.line}"/>`));
  const ringBoxes = [['Íntimo', 46], ['Cercano', 78], ['Colega', 110], ['Conocido', 140], ['1 vez', 164]].map(([l, r]) => ({ l, x: 196 - l.length * 3.9 - 1, y: RC - r - 4, w: l.length * 3.9 + 2, h: 8 }))
    .filter((b) => !cs.some((c) => { const [x, y] = pos.get(c.id); const rr = nodeR(c) + 1; const dx = x - Math.max(b.x, Math.min(x, b.x + b.w)), dy = y - Math.max(b.y, Math.min(y, b.y + b.h)); return dx * dx + dy * dy < rr * rr; }));
  s += `<g font-size="7" fill="${TC.dim}" text-anchor="end">${ringBoxes.map((b) => `<text x="196" y="${b.y + 7}">${b.l}</text>`).join('')}</g>`;
  sectors.forEach((x) => { if (x.a2 - x.a1 < 0.32) return; const m = (x.a1 + x.a2) / 2; const lx = RC + 186 * Math.cos(m), ly = RC + 186 * Math.sin(m) + 3; const anchor = lx < 150 ? 'end' : lx > 250 ? 'start' : 'middle'; s += `<text x="${lx.toFixed(1)}" y="${Math.max(2, Math.min(404, ly)).toFixed(1)}" font-size="9" font-weight="600" text-anchor="${anchor}" fill="${colorBy() === 'rubro' ? labelCol(groupColor(x.k)) : TC.dim}">${esc(x.k.length > 14 ? x.k.slice(0, 13) + '…' : x.k)}</text>`; });
  const rels = visibleRelations(cs);
  s += `<g fill="none" stroke="${TC['map-edge']}" stroke-width="1">`;
  rels.forEach((r) => { const p = pos.get(r.a), q = pos.get(r.b); if (!p || !q) return; const vis = F ? on(C(r.a)) && on(C(r.b)) : inFilter(C(r.a)) || inFilter(C(r.b)); s += `<path d="${K.quad(p[0], p[1], q[0], q[1], RC, RC).d}" opacity="${vis ? 0.5 : 0.06}"/>`; });
  s += '</g>';
  const intros = !timeCut() && !F ? suggestions().filter((g) => pos.has(g.a) && pos.has(g.b)).slice(0, 4) : [];
  intros.forEach((g) => { const p = pos.get(g.a), q = pos.get(g.b); s += `<path class="flow" d="${K.quad(p[0], p[1], q[0], q[1], RC, RC, 0.3).d}" fill="none" stroke="${TC.amber}" stroke-width="1.8" stroke-dasharray="5 4" stroke-linecap="round" opacity="${S.mapFilter ? 0.3 : 0.95}"/>`; });
  if (F) s += focusLines((id) => (id === 0 ? [RC, RC] : pos.get(id)), F);
  if (colorBy() !== 'cercania') cs.forEach((c) => { if (tempClass(c) === 'warm' && on(c)) { const [x, y] = pos.get(c.id); s += glowSvg(x, y, nodeR(c)); } });
  s += `<circle cx="${RC}" cy="${RC}" r="18" fill="${TC.tx}"/><text x="${RC}" y="${RC + 3.5}" font-size="10" font-weight="600" text-anchor="middle" fill="${TC.bg}">VOS</text>`;
  const labels = labelsFor(cs, pos, (c) => (F ? F.ids.has(c.id) : S.mapFilter ? inFilter(c) : false), [-36, -8, 436, 408], ringBoxes);
  cs.forEach((c) => { const [x, y] = pos.get(c.id); s += nodeSvg(c, x, y, on(c) ? 1 : 0.12, { label: labels.get(c.id), tag: F?.tags.get(c.id), ring: 6 - (c.closeness || 2), go: 'mundo/' + c.id, strong: (c.closeness || 2) >= 4 }); });
  intros.forEach((g) => { const p = pos.get(g.a), q = pos.get(g.b); const m = K.quad(p[0], p[1], q[0], q[1], RC, RC, 0.3); s += `<g class="clickable" data-act="intro" data-a="${g.a}" data-b="${g.b}" data-t="${g.type}" data-why="${esc(g.reason)}" role="button" aria-label="Presentar a ${esc(cname(g.a))} y ${esc(cname(g.b))}"><circle cx="${m.mx}" cy="${m.my}" r="8" fill="${TC.bg}" stroke="${TC.amber}" stroke-width="1.4"/><text x="${m.mx}" y="${m.my + 4}" font-size="12" font-weight="700" text-anchor="middle" fill="${TC.amber}" pointer-events="none">+</text></g>`; });
  return s + '</svg>';
}

// ---- Grupos: la red grande resumida ----
const bubbleR = (n) => 9 + 3.3 * Math.sqrt(n);
function tempRing(x, y, r, members) {
  const n = members.length || 1; const cold = members.filter((c) => tempClass(c) === 'cold').length / n; const warm = members.filter((c) => tempClass(c) === 'warm').length / n;
  const R = r + 4, circ = 2 * Math.PI * R; const rot = `transform="rotate(-90 ${x} ${y})"`;
  return `<circle cx="${x}" cy="${y}" r="${R}" fill="none" stroke="${TC.line2}" stroke-width="2.5"/>${cold ? `<circle cx="${x}" cy="${y}" r="${R}" fill="none" stroke="${TC.frost}" stroke-width="2.5" stroke-dasharray="${(cold * circ).toFixed(1)} ${circ.toFixed(1)}" ${rot}/>` : ''}${warm ? `<circle cx="${x}" cy="${y}" r="${R}" fill="none" stroke="${TC.amber}" stroke-width="2.5" stroke-dasharray="${(warm * circ).toFixed(1)} ${circ.toFixed(1)}" stroke-dashoffset="${(-cold * circ).toFixed(1)}" ${rot}/>` : ''}`;
}
function bubbleSvg(k, x, y, r, members, delay = null) {
  const col = groupColor(k); const small = r < 23;
  return `<g class="clickable${delay != null ? ' pop' : ''}" data-go="grupo/${encodeURIComponent(k)}" role="button" aria-label="${esc(k)}: ${members.length} personas"${delay != null ? ` style="animation-delay:${delay}ms"` : ''}><circle cx="${x}" cy="${y}" r="${r}" fill="${col}" fill-opacity=".16" stroke="${col}" stroke-width="1.5"/>${tempRing(x, y, r, members)}${small ? `<text x="${x}" y="${y + 4.5}" font-size="12" font-weight="700" text-anchor="middle" fill="${TC.tx}">${members.length}</text><text x="${x}" y="${y + r + 15}" font-size="8" font-weight="600" text-anchor="middle" fill="${labelCol(col)}">${esc(k.length > 13 ? k.slice(0, 12) + '…' : k)}</text>` : `<text x="${x}" y="${y - 2}" font-size="${r > 30 ? 9 : 8}" font-weight="600" text-anchor="middle" fill="${labelCol(col)}">${esc(k.length > 13 ? k.slice(0, 12) + '…' : k)}</text><text x="${x}" y="${y + 12}" font-size="${r > 30 ? 13 : 12}" font-weight="700" text-anchor="middle" fill="${TC.tx}">${members.length}</text>`}</g>`;
}
function groupsSvg() {
  const vis = new Set(visibleContacts().map((c) => c.id));
  const L = groups().list.map(([k, m]) => [k, m.filter((c) => vis.has(c.id))]).filter(([, m]) => m.length);
  if (!L.length) return '<div class="empty">Sin contactos en esa fecha.</div>';
  const cx = 200, cy = 214;
  const P = K.bubbleRing(L.map(([, m]) => bubbleR(m.length)), cx, cy, 150, 14); const at = new Map(L.map(([k], i) => [k, P[i]]));
  let s = `<svg viewBox="0 0 400 420" width="100%" role="img" aria-label="Tu red resumida en ${L.length} grupos y tu núcleo">${DEFS}`;
  const cl = crossLinks(); const maxL = Math.max(1, ...cl.values());
  s += `<g fill="none" stroke="${TC['map-edge']}" stroke-linecap="round" opacity=".75">`;
  cl.forEach((n, key) => { const [a, b] = key.split('|'); const p = at.get(a), q = at.get(b); if (p && q) s += `<path d="${K.quad(p.x, p.y, q.x, q.y, cx, cy, 0.45).d}" stroke-width="${(1 + (5 * n) / maxL).toFixed(1)}"/>`; });
  s += '</g>';
  const g = gaps().find((x) => at.has(x.a) && at.has(x.b));
  if (g) {
    const p = at.get(g.a), q = at.get(g.b); const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2; const ox = mx + (mx - cx) * 0.25, oy = my + (my - cy) * 0.25;
    const qx = 0.25 * p.x + 0.5 * ox + 0.25 * q.x, qy = 0.25 * p.y + 0.5 * oy + 0.25 * q.y;
    s += `<path class="flow" d="M${p.x} ${p.y} Q${ox.toFixed(1)} ${oy.toFixed(1)} ${q.x} ${q.y}" fill="none" stroke="${TC.amber}" stroke-width="1.6" stroke-dasharray="4 5" stroke-linecap="round"/><g><rect x="${(qx - 22).toFixed(1)}" y="${(qy - 8.5).toFixed(1)}" width="44" height="17" rx="8.5" fill="${TC.bg}" stroke="${TC.amber}"/><text x="${qx.toFixed(1)}" y="${(qy + 3).toFixed(1)}" font-size="8.5" font-weight="600" text-anchor="middle" fill="${TC.amber}">Hueco</text></g>`;
  }
  // núcleo: los más cercanos, alrededor tuyo
  const core = S.data.contacts.filter((c) => vis.has(c.id) && (c.closeness || 2) >= 4).sort((a, b) => (b.closeness || 2) - (a.closeness || 2) || bridgeScore(b.id) - bridgeScore(a.id)).slice(0, 8);
  s += `<circle cx="${cx}" cy="${cy}" r="52" fill="none" stroke="${TC.line2}" stroke-dasharray="2 4"/><circle cx="${cx}" cy="${cy}" r="20" fill="${TC.tx}"/><text x="${cx}" y="${cy + 3.5}" font-size="10" font-weight="600" text-anchor="middle" fill="${TC.bg}">VOS</text>`;
  core.forEach((c, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(core.length, 1); const x = +(cx + 52 * Math.cos(a)).toFixed(1), y = +(cy + 52 * Math.sin(a)).toFixed(1); if (tempClass(c) === 'warm') s += glowSvg(x, y, 7); s += nodeSvg(c, x, y, 1, { r: 9, go: 'mundo/' + c.id, noPop: true }); });
  if (core.length) s += `<text x="${cx}" y="${cy + 76}" font-size="8" text-anchor="middle" fill="${TC.mut}">tu núcleo · ${core.length} persona${core.length > 1 ? 's' : ''}</text>`;
  L.forEach(([k, m], i) => { const p = P[i]; s += bubbleSvg(k, p.x, p.y, p.r, m, !S.mapAnimated ? i * 50 : null); });
  return s + '</svg>';
}

// ---- abrir un grupo ----
function vGrupo(key) {
  const k = decodeURIComponent(key || ''); const members = groups().members.get(k);
  if (!members) return shell(header('Grupo') + '<div class="empty">Ese grupo ya no existe.</div>', 'form');
  const sort = S.groupSort || 'conectados'; const deg = (c) => (adjacency().get(c.id) || new Set()).size;
  const sorted = members.slice().sort(sort === 'frios' ? (a, b) => (temperature(b) ?? -1) - (temperature(a) ?? -1) : sort === 'nuevos' ? (a, b) => metAt(b).localeCompare(metAt(a)) : (a, b) => bridgeScore(b.id) - bridgeScore(a.id) || deg(b) - deg(a) || (b.closeness || 2) - (a.closeness || 2));
  const shown = sorted.slice(0, 14); const rest = members.length - shown.length; const col = groupColor(k);
  const cooling = members.filter((c) => (temperature(c) ?? 0) >= 1).length; const nuevos = members.filter((c) => daysSince(metAt(c)) <= 365).length;
  let b = `<div class="row" style="gap:10px;margin-bottom:6px"><button class="icon-btn" data-act="back" aria-label="Volver">${I.back}</button><div><div class="tiny muted">Tu red › Grupos</div><div style="font-family:'Space Grotesk',sans-serif;font-size:22px;font-weight:700;color:${labelCol(col)}">${esc(k)}</div></div></div>`;
  b += `<div class="statrow" style="grid-template-columns:repeat(3,1fr);margin:4px 0 10px"><div class="card stat"><div class="big">${members.length}</div><div class="tiny muted">personas · ${Math.round((100 * members.length) / Math.max(1, S.data.contacts.length))}% de tu red</div></div><div class="card stat"><div class="big" style="color:var(--frost)">${cooling}</div><div class="tiny muted">se enfrían</div></div><div class="card stat"><div class="big" style="color:var(--green)">${nuevos}</div><div class="tiny muted">nuevos en el año</div></div></div>`;
  b += `<div class="chips">${[['conectados', 'Más conectados'], ['frios', 'Se enfrían'], ['nuevos', 'Nuevos']].map(([v, l]) => `<button class="chip ${sort === v ? 'on' : ''}" data-act="gsort" data-v="${v}">${l}</button>`).join('')}</div>`;
  // posiciones: 5 adentro, 9 afuera
  const cx = 200, cy = 200; const pos = new Map();
  shown.forEach((c, i) => { const inner = i < 5; const j = inner ? i : i - 5; const n = inner ? Math.min(5, shown.length) : shown.length - 5; const a = -Math.PI / 2 + (inner ? 0.3 : 0.15) + (j * 2 * Math.PI) / Math.max(n, 1); const R = inner ? 46 : 90; pos.set(c.id, [+(cx + R * Math.cos(a)).toFixed(1), +(cy + R * Math.sin(a)).toFixed(1)]); });
  // otros grupos conectados (y el hueco más grande)
  const cl = crossLinks(); const others = groups().list.filter(([o]) => o !== k).map(([o, m]) => ({ k: o, m, n: cl.get([k, o].sort().join('|')) || 0 }));
  const linked = others.filter((o) => o.n).sort((a, b) => b.n - a.n).slice(0, 6); const gap = others.filter((o) => !o.n && o.m.length >= 3 && o.k !== 'Otros').sort((a, b) => b.m.length - a.m.length)[0];
  const ring = [...linked, ...(gap && linked.length < 7 ? [{ ...gap, gap: true }] : [])];
  // quién de este grupo llega a cada uno de los otros
  const bestLink = (o) => { let best = null; members.forEach((c) => { let n = 0; (adjacency().get(c.id) || new Set()).forEach((x) => { const xc = C(x); if (xc && groupOf(xc) === o.k) n++; }); if (n && (!best || n > best.n || (pos.has(c.id) && !pos.has(best.c.id) && n === best.n))) best = { c, n }; }); return best; };
  let s = `<svg viewBox="0 0 400 400" width="100%" role="img" aria-label="Grupo ${esc(k)} abierto">${DEFS}<circle cx="${cx}" cy="${cy}" r="118" fill="${col}" fill-opacity=".07" stroke="${col}" stroke-opacity=".35" stroke-width="1.5"/>`;
  const rows = [];
  // las burbujas arrancan corridas para que abajo quede libre el "+N más"
  ring.forEach((o, i) => {
    const a = Math.PI / 2 + Math.PI / Math.max(ring.length, 1) + (i * 2 * Math.PI) / Math.max(ring.length, 1); const x = +(cx + 168 * Math.cos(a)).toFixed(1), y = +(cy + 168 * Math.sin(a)).toFixed(1); const r = Math.min(20, 11 + Math.sqrt(o.n || 1) * 2.5); const oc = groupColor(o.k);
    const bl = o.gap ? null : bestLink(o); const from = bl && pos.get(bl.c.id) ? pos.get(bl.c.id) : [cx + 118 * Math.cos(a), cy + 118 * Math.sin(a)];
    s += `<path class="${o.gap ? 'flow' : ''}" d="${K.quad(from[0], from[1], x, y, cx, cy, -0.25).d}" fill="none" stroke="${o.gap ? TC.amber : oc}" stroke-width="1.6" ${o.gap ? 'stroke-dasharray="4 5"' : 'opacity=".8"'} stroke-linecap="round"/>`;
    s += `<g class="clickable" data-go="grupo/${encodeURIComponent(o.k)}" role="button" aria-label="${esc(o.k)}"><circle cx="${x}" cy="${y}" r="${r}" fill="${oc}" fill-opacity="${o.gap ? 0.1 : 0.16}" stroke="${oc}" stroke-width="1.4" ${o.gap ? 'stroke-dasharray="3 3"' : ''}/><text x="${x}" y="${y + 3.5}" font-size="10" font-weight="700" text-anchor="middle" fill="${TC.tx}">${o.n}</text><text x="${x}" y="${y > cy ? y + r + 11 : y - r - 5}" font-size="8" font-weight="600" text-anchor="middle" fill="${labelCol(oc)}">${esc(o.k.length > 12 ? o.k.slice(0, 11) + '…' : o.k)}</text></g>`;
    rows.push({ o, bl });
  });
  const shownIds = new Set(shown.map((c) => c.id));
  s += `<g stroke="${TC['map-edge']}" stroke-width="1" opacity=".6">`;
  S.data.relations.forEach((r) => { if (shownIds.has(r.a) && shownIds.has(r.b)) { const p = pos.get(r.a), q = pos.get(r.b); s += `<line x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}"/>`; } });
  s += '</g>';
  shown.forEach((c) => { if (tempClass(c) === 'warm') { const [x, y] = pos.get(c.id); s += glowSvg(x, y, nodeR(c)); } });
  const labels = labelsFor(shown, pos, (c) => shown.indexOf(c) < 5, [0, 0, 400, 400]);
  shown.forEach((c, i) => { const [x, y] = pos.get(c.id); s += nodeSvg(c, x, y, 1, { label: labels.get(c.id), r: i < 5 ? Math.max(8, nodeR(c)) : Math.min(7, nodeR(c)), go: 'mundo/' + c.id, strong: i < 5, noPop: true }); });
  if (rest > 0) s += `<g class="clickable" data-act="grouplist" data-v="${esc(k)}" role="button" aria-label="Ver los ${members.length} en lista"><rect x="${cx - 40}" y="327" width="80" height="22" rx="11" fill="${TC.card}" stroke="${TC.line2}"/><text x="${cx}" y="341.5" font-size="9.5" font-weight="600" text-anchor="middle" fill="${TC.tx}">+${rest} más</text></g>`;
  b += `<div id="mapwrap" class="mapwrap">${s}</svg></div>`;
  if (rows.length) b += `<div class="card col"><div class="tiny muted">Quién conecta ${esc(k)} con otros mundos</div>${rows.map(({ o, bl }) => `<div class="row small">${bl ? `${av(bl.c, 'sm')}<span class="grow clickable" data-go="mundo/${bl.c.id}">${esc(bl.c.name)}</span><span style="color:${labelCol(groupColor(o.k))}">→ ${esc(o.k)} · ${o.n}</span>` : `<span class="dot" style="background:var(--amber)"></span><span class="grow">${esc(o.k)}</span><span style="color:var(--amber)">nadie todavía: hueco</span>`}</div>`).join('')}</div>`;
  b += `<button class="btn full" data-act="grouplist" data-v="${esc(k)}">Ver los ${members.length} en lista</button>`;
  return shell(b, 'form');
}

// ---- una persona y su mundo ----
function vMundo(id) {
  const c = C(id); if (!c) return shell(header('Persona') + '<div class="empty">No existe ese contacto.</div>', 'form');
  const nb = [...(adjacency().get(c.id) || new Set())].map(C).filter(Boolean).sort((a, b) => bridgeScore(b.id) - bridgeScore(a.id) || (b.closeness || 2) - (a.closeness || 2));
  const shown = nb.slice(0, 10); const restN = nb.length - shown.length;
  const nbIds = new Set(nb.map((x) => x.id)); const two = new Map(); // grupo → {n, via}
  nb.forEach((x) => (adjacency().get(x.id) || new Set()).forEach((y) => { if (y === c.id || nbIds.has(y)) return; const yc = C(y); if (!yc) return; const g = groupOf(yc); const v = two.get(g) || { n: 0, ids: new Set(), via: new Map() }; if (!v.ids.has(y)) { v.ids.add(y); v.n++; } v.via.set(x.id, (v.via.get(x.id) || 0) + 1); two.set(g, v); }));
  const twoTotal = new Set([...two.values()].flatMap((v) => [...v.ids])).size;
  const groupsJoined = new Set(nb.map(groupOf)); const cx = 200, cy = 170;
  const pos = new Map(); shown.forEach((x, i) => { const a = (-60 + (300 * (i + 0.5)) / shown.length) * Math.PI / 180; pos.set(x.id, [+(cx + 95 * Math.cos(a)).toFixed(1), +(cy + 95 * Math.sin(a)).toFixed(1), a]); });
  const lc = lastContact(c.id); const tl = tempClass(c);
  let s = `<svg viewBox="0 0 400 360" width="100%" role="img" aria-label="${esc(c.name)} en el centro, sus vínculos alrededor y a qué grupos llega a un salto">${DEFS}`;
  const pills = [...two.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 6).map(([g, v]) => { const via = [...v.via.entries()].sort((a, b) => b[1] - a[1]).find(([x]) => pos.has(x)); return { g, n: v.n, via: via ? via[0] : null }; }).filter((p) => p.via);
  pills.sort((a, b) => pos.get(a.via)[2] - pos.get(b.via)[2]);
  pills.forEach((p, i) => { const a = (-60 + (300 * (i + 0.5)) / pills.length) * Math.PI / 180; const x = cx + 162 * Math.cos(a), y = cy + 150 * Math.sin(a); const w = Math.min(96, (p.g.length + 4) * 5.2 + 10); const from = pos.get(p.via); const pc = groupColor(p.g);
    s += `<line x1="${from[0]}" y1="${from[1]}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${TC.line2}" stroke-dasharray="2 4"/><g class="clickable" data-go="grupo/${encodeURIComponent(p.g)}" role="button" aria-label="${esc(p.g)}: ${p.n} a un salto"><rect x="${(Math.max(2, Math.min(398 - w, x - w / 2))).toFixed(1)}" y="${(y - 12).toFixed(1)}" width="${w.toFixed(1)}" height="24" rx="12" fill="${TC.card}" stroke="${pc}" stroke-opacity=".7"/><text x="${(Math.max(2 + w / 2, Math.min(398 - w / 2, x))).toFixed(1)}" y="${(y + 3.5).toFixed(1)}" font-size="8.5" text-anchor="middle" fill="${labelCol(pc)}">${esc(p.g.length > 13 ? p.g.slice(0, 12) + '…' : p.g)} · ${p.n}</text></g>`; });
  s += `<line class="${(c.closeness || 2) >= 3 ? 'flow' : ''}" x1="${cx}" y1="52" x2="${cx}" y2="${cy - 24}" stroke="${(c.closeness || 2) >= 3 ? TC.amber : TC.line2}" stroke-width="2" stroke-dasharray="5 4"/><text x="${cx + 7}" y="104" font-size="8" fill="${(c.closeness || 2) >= 3 ? TC.amber : TC.mut}">${esc(CLOSE[(c.closeness || 2) - 1].toLowerCase())}${lc ? ' · hace ' + daysSince(lc) + ' días' : ''}</text>`;
  shown.forEach((x) => { const [px, py] = pos.get(x.id); s += `<line x1="${cx}" y1="${cy}" x2="${px}" y2="${py}" stroke="${TC.mut}" stroke-width="1.3" opacity=".7"/>`; });
  shown.forEach((x, i) => shown.slice(i + 1).forEach((y) => { if (related(x.id, y.id)) { const p = pos.get(x.id), q = pos.get(y.id); s += `<line x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}" stroke="${TC['map-edge']}" opacity=".6"/>`; } }));
  if (tl === 'warm') s += `<circle class="glow" cx="${cx}" cy="${cy}" r="30" fill="${TC.amber}" filter="url(#mblur)"/>`;
  s += `<circle cx="${cx}" cy="40" r="14" fill="${TC.tx}"/><text x="${cx}" y="43.5" font-size="8.5" font-weight="600" text-anchor="middle" fill="${TC.bg}">VOS</text>`;
  s += nodeSvg(c, cx, cy, 1, { r: 22, noPop: true, go: 'contacto/' + c.id });
  const labels = labelsFor(shown, new Map(shown.map((x) => [x.id, pos.get(x.id)])), () => true, [0, 0, 400, 360]);
  shown.forEach((x) => { const [px, py] = pos.get(x.id); s += nodeSvg(x, px, py, 1, { r: Math.max(8, Math.min(13, nodeR(x))), label: labels.get(x.id), go: 'mundo/' + x.id, strong: true, noPop: true }); });
  if (restN > 0) s += `<text x="${cx}" y="${cy + 125}" font-size="9" text-anchor="middle" fill="${TC.mut}">+${restN} más</text>`;
  const sug = suggestions().find((x) => x.a === c.id || x.b === c.id);
  let b = `<div class="row" style="justify-content:space-between;margin-bottom:4px"><button class="icon-btn" data-act="back" aria-label="Volver">${I.back}</button><span class="small muted">El mundo de ${esc(firstName(c.name))}</span><span style="width:44px"></span></div>`;
  b += `<div class="mapwrap">${s}</svg></div>`;
  b += `<div class="card col" style="gap:12px"><div class="row">${av(c, 'lg')}<div class="grow"><div class="b" style="font-size:18px">${esc(c.name)}</div><div class="tiny muted">${esc(rubrosOf(c).map((r) => r.name + (r.role ? ' · ' + r.role : '')).join(' · ') || 'Sin rubro')}</div><div class="tiny" style="color:${tl === 'cold' ? 'var(--frost)' : tl === 'warm' ? 'var(--amber)' : 'var(--mut)'}">${TEMP[tl]}${lc ? ' · hablaron hace ' + daysSince(lc) + ' días' : ''}</div></div></div>
    <div class="statrow" style="grid-template-columns:repeat(3,1fr);margin:0"><div class="card stat" style="background:var(--bg)"><div class="big">${nb.length}</div><div class="tiny muted">conoce de tu red</div></div><div class="card stat" style="background:var(--bg)"><div class="big">${twoTotal}</div><div class="tiny muted">a un salto</div></div><div class="card stat" style="background:var(--bg)"><div class="big" style="color:var(--amber)">${groupsJoined.size}</div><div class="tiny muted">grupos que une</div></div></div>
    ${sug ? `<div class="card row" style="background:var(--bg);margin:0"><span class="dot" style="background:var(--amber)"></span><span class="grow small" style="color:var(--tx2);line-height:1.4"><b style="color:var(--tx)">${esc(cname(sug.a === c.id ? sug.b : sug.a))}</b>: ${esc(sug.reason)}</span><button class="btn sm amber" data-act="intro" data-a="${sug.a}" data-b="${sug.b}" data-t="${sug.type}" data-why="${esc(sug.reason)}">Presentar</button></div>` : ''}
    <div class="grid2"><button class="btn" data-go="contacto/${c.id}">Ver ficha</button><button class="btn primary" data-act="reconnect" data-id="${c.id}">Escribirle</button></div></div>`;
  return shell(b, 'form');
}

// --- grafo interactivo (fuerzas + grupos + arrastre + zoom) ---
const G = { nodes: [], edges: [], k: 1, tx: 0, ty: 0, sel: null };
function initGraph() {
  const cs = lensContacts(visibleContacts()); const { pos } = ringPositions(cs);
  const prev = new Map(G.nodes.map((n) => [n.id, n]));
  // centro de cada grupo, para que el mismo rubro quede junto
  const keys = [...new Set(cs.map((c) => groupOf(c) || 'Sin rubro'))]; G.centers = new Map(keys.map((k, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / keys.length; return [k, [180 + 150 * Math.cos(a), 200 + 165 * Math.sin(a)]]; }));
  G.nodes = [{ id: 0, x: 180, y: 200, vx: 0, vy: 0, fixed: true }, ...cs.map((c) => { const p = prev.get(c.id); const [x, y] = pos.get(c.id); return { id: c.id, c, g: groupOf(c) || 'Sin rubro', x: p ? p.x : (x - 200) * 0.9 + 180, y: p ? p.y : (y - 200) * 0.9 + 200, vx: 0, vy: 0 }; })];
  const idx = new Map(G.nodes.map((n, i) => [n.id, i]));
  G.edges = visibleRelations(cs).map((r) => ({ s: idx.get(r.a), t: idx.get(r.b), w: 1 }));
  cs.filter((c) => (c.closeness || 0) >= 3).forEach((c) => G.edges.push({ s: 0, t: idx.get(c.id), w: 0.25, me: true }));
  if (!prev.size || prev.size !== G.nodes.length) { simulate(300); fitGraph(); } else simulate(60);
  drawGraph(); bindGraph();
}
// Encuadre inicial: que entre toda la red, sin agrandar las redes chicas
function fitGraph() {
  const N = G.nodes; if (N.length < 2) return;
  const xs = N.map((n) => n.x), ys = N.map((n) => n.y); const x0 = Math.min(...xs) - 24, x1 = Math.max(...xs) + 24, y0 = Math.min(...ys) - 24, y1 = Math.max(...ys) + 28;
  const k = Math.max(0.3, Math.min(1, 360 / (x1 - x0), 400 / (y1 - y0)));
  G.k = k; G.tx = 180 - k * (x0 + x1) / 2; G.ty = 200 - k * (y0 + y1) / 2;
}
function simulate(steps) {
  const N = G.nodes; G.rep = 700 * Math.min(1, Math.sqrt(60 / Math.max(N.length, 1)));
  for (let it = 0; it < steps; it++) {
    const alpha = 1 - it / steps;
    for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) {
      const a = N[i], b = N[j]; let dx = a.x - b.x, dy = a.y - b.y; let d2 = dx * dx + dy * dy || 0.01; if (d2 > 40000) continue;
      if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
      const f = G.rep / d2; const d = Math.sqrt(d2); dx /= d; dy /= d; a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
    }
    G.edges.forEach((e) => { const a = N[e.s], b = N[e.t]; const dx = b.x - a.x, dy = b.y - a.y; const d = Math.sqrt(dx * dx + dy * dy) || 1; const L = e.me ? 110 : 55; const f = (d - L) * 0.04 * e.w; a.vx += dx / d * f; a.vy += dy / d * f; b.vx -= dx / d * f; b.vy -= dy / d * f; });
    N.forEach((n) => { if (n.fixed || n.drag) { n.vx = n.vy = 0; return; } const gc = G.centers?.get(n.g); if (gc) { n.vx += (gc[0] - n.x) * 0.03; n.vy += (gc[1] - n.y) * 0.03; } n.vx += (180 - n.x) * 0.004; n.vy += (200 - n.y) * 0.004; n.x += Math.max(-12, Math.min(12, n.vx * alpha)); n.y += Math.max(-12, Math.min(12, n.vy * alpha)); n.vx *= 0.6; n.vy *= 0.6; });
  }
}
function drawGraph() {
  const v = document.getElementById('gview'); if (!v) return;
  const N = G.nodes; const sel = G.sel; const nb = sel ? adjacency().get(sel) || new Set() : null;
  const F = ideaFocus();
  const on = (id) => (F ? F.ids.has(id) : (!sel || id === sel || id === 0 || nb.has(id)));
  let s = `${DEFS}<g transform="translate(${G.tx} ${G.ty}) scale(${G.k})">`;
  // contorno suave de cada grupo
  // contorno suave de cada grupo; sus nombres no se pisan entre sí y las etiquetas de personas los esquivan
  const blobBoxes = [];
  if (!F && !sel && N.length <= 61) { const by = new Map(); N.slice(1).forEach((n) => { if (!by.has(n.g)) by.set(n.g, []); by.get(n.g).push(n); }); by.forEach((ns, g) => { if (ns.length < 2 || g === 'Sin rubro') return; const mx = ns.reduce((a, n) => a + n.x, 0) / ns.length, my = ns.reduce((a, n) => a + n.y, 0) / ns.length; const ds = ns.map((n) => Math.hypot(n.x - mx, n.y - my)).sort((a, b) => a - b); const r = ds[Math.floor((ds.length - 1) * 0.6)] + 12; const col = groupColor(g); s += `<circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="${r.toFixed(1)}" fill="${col}" fill-opacity=".06" stroke="${col}" stroke-opacity=".22"/>`; const w = g.length * 4.8 + 4, box = { x: mx - w / 2, y: my - r - 13, w, h: 11 }; if (blobBoxes.some((b) => box.x < b.x + b.w && b.x < box.x + box.w && box.y < b.y + b.h && b.y < box.y + box.h)) return; blobBoxes.push(box); s += `<text x="${mx.toFixed(1)}" y="${(my - r - 4).toFixed(1)}" font-size="8.5" font-weight="600" text-anchor="middle" fill="${labelCol(col)}" opacity=".9">${esc(g)}</text>`; }); }
  G.edges.forEach((e) => { const a = N[e.s], b = N[e.t]; const lit = !F && sel && (a.id === sel || b.id === sel); const dim = F ? !(on(a.id) && on(b.id)) : sel && !lit; const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2; const qx = mx + (b.y - a.y) * 0.12, qy = my - (b.x - a.x) * 0.12; s += `<path d="M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${qx.toFixed(1)} ${qy.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}" fill="none" stroke="${lit ? TC['map-edge-lit'] : e.me ? TC['map-edge-me'] : TC['map-edge']}" stroke-width="${lit ? 1.6 : 1}" opacity="${dim ? 0.08 : e.me ? 0.5 : 0.6}"/>`; });
  if (F) { const at = new Map(N.map((n) => [n.id, [n.x, n.y]])); s += focusLines((id) => at.get(id), F); }
  if (colorBy() !== 'cercania') N.slice(1).forEach((n) => { if (tempClass(n.c) === 'warm' && on(n.id)) s += glowSvg(n.x.toFixed(1), n.y.toFixed(1), nodeR(n.c)); });
  s += `<circle cx="${N[0].x}" cy="${N[0].y}" r="16" fill="${TC.tx}"/><text x="${N[0].x}" y="${N[0].y + 4}" font-size="9" font-weight="600" text-anchor="middle" fill="${TC.bg}" pointer-events="none">VOS</text>`;
  const pos = new Map(N.slice(1).map((n) => [n.id, [+n.x.toFixed(1), +n.y.toFixed(1)]]));
  const labels = G.k >= 1.4 ? null : labelsFor(N.slice(1).map((n) => n.c), pos, (c) => (F ? F.ids.has(c.id) : sel ? on(c.id) : false), null, blobBoxes);
  N.slice(1).forEach((n) => { const [x, y] = pos.get(n.id); s += nodeSvg(n.c, x, y, on(n.id) && (F || inFilter(n.c)) ? 1 : 0.12, { label: labels ? labels.get(n.id) : { x, y: +(y + nodeR(n.c) + 10).toFixed(1), anchor: 'middle' }, tag: F?.tags.get(n.id), noPop: true }); });
  v.innerHTML = s + '</g>';
}
function bindGraph() {
  const svg = document.getElementById('gsvg'); if (!svg || svg._bound) return; svg._bound = true;
  const ptrs = new Map(); let drag = null, moved = 0, pinch = null, raf = 0;
  const scale = () => 360 / svg.clientWidth;
  const redraw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; drawGraph(); }); };
  svg.addEventListener('pointerdown', (e) => {
    svg.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = 0;
    if (ptrs.size === 2) { const [p, q] = [...ptrs.values()]; pinch = { d: Math.hypot(p.x - q.x, p.y - q.y), k: G.k }; drag = null; return; }
    const g = e.target.closest('[data-nid]'); const n = g ? G.nodes.find((x) => x.id === +g.dataset.nid) : null;
    drag = n ? { node: n } : { pan: true }; if (n) n.drag = true;
  });
  svg.addEventListener('pointermove', (e) => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    const dx = (e.clientX - p.x) * scale(), dy = (e.clientY - p.y) * scale(); moved += Math.abs(dx) + Math.abs(dy); p.x = e.clientX; p.y = e.clientY;
    if (pinch && ptrs.size === 2) { const [a, b] = [...ptrs.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); const nk = Math.max(0.4, Math.min(4, pinch.k * d / pinch.d)); G.tx = 180 - (180 - G.tx) * nk / G.k; G.ty = 200 - (200 - G.ty) * nk / G.k; G.k = nk; redraw(); return; }
    if (!drag) return;
    if (drag.node) { drag.node.x += dx / G.k; drag.node.y += dy / G.k; if (moved > 6) simulate(2); } else { G.tx += dx; G.ty += dy; }
    redraw();
  });
  const up = (e) => {
    ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null;
    if (drag?.node) { drag.node.drag = false; if (moved < 6) { G.sel = G.sel === drag.node.id ? null : drag.node.id; showGraphCard(); drawGraph(); } }
    else if (drag?.pan && moved < 6) { G.sel = null; showGraphCard(); drawGraph(); }
    drag = null;
  };
  svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
  svg.addEventListener('wheel', (e) => { e.preventDefault(); const nk = Math.max(0.4, Math.min(4, G.k * (e.deltaY < 0 ? 1.12 : 0.89))); G.tx = 180 - (180 - G.tx) * nk / G.k; G.ty = 200 - (200 - G.ty) * nk / G.k; G.k = nk; redraw(); }, { passive: false });
}
function showGraphCard() {
  const el = document.getElementById('gcard'); if (!el) return;
  const c = G.sel ? C(G.sel) : null; if (!c) { el.innerHTML = ''; return; }
  const n = (adjacency().get(c.id) || new Set()).size;
  el.innerHTML = `<div class="card row" style="margin-top:8px">${av(c)}<div class="grow"><div class="b">${esc(c.name)}</div><div class="tiny muted">${esc(rubrosOf(c).map((r) => r.name).join(' · '))} · conoce a ${n} de tu red</div></div><button class="btn sm" data-go="mundo/${c.id}">Su mundo</button></div>`;
}

// ---------------- DINÁMICAS ----------------
function vDin() {
  const cs = S.data.contacts;
  let b = `<div class="eyebrow">Dinámicas</div><h1>Cómo se mueve tu red</h1><p class="sub">Grupos, cruces entre mundos, puentes, huecos y resultados.</p>`;
  if (cs.length < 2) return shell(b + `<div class="empty">Necesitás al menos un par de contactos con rubros y vínculos para ver dinámicas.</div>`, 'dinamicas');
  const rs = rubroStats().slice(0, 7);
  const members = new Map(rs.map(([n]) => [n, new Set(cs.filter((c) => rubrosOf(c).some((r) => r.name.trim() === n)).map((c) => c.id))]));
  const cross = new Map(); const within = new Map(rs.map(([n]) => [n, 0]));
  S.data.relations.forEach((r) => {
    const ra = rubrosOf(C(r.a)).map((x) => x.name.trim()), rb = rubrosOf(C(r.b)).map((x) => x.name.trim());
    rs.forEach(([n]) => { if (ra.includes(n) && rb.includes(n)) within.set(n, within.get(n) + 1); });
    const done = new Set();
    ra.forEach((x) => rb.forEach((y) => { if (x === y || !members.has(x) || !members.has(y)) return; const k = [x, y].sort().join('|'); if (done.has(k)) return; done.add(k); cross.set(k, (cross.get(k) || 0) + 1); }));
  });
  if (rs.length) {
    const W = 360, H = 270, n = rs.length, max = Math.max(...rs.map((x) => x[1]));
    const P = new Map(rs.map(([name, cnt], i) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n; return [name, { x: 180 + (n > 1 ? 112 : 0) * Math.cos(a), y: 135 + (n > 1 ? 92 : 0) * Math.sin(a), r: 16 + 22 * Math.sqrt(cnt / max), cnt }]; }));
    let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Grupos por rubro y cruces entre ellos">`;
    const maxX = Math.max(1, ...cross.values());
    rs.forEach(([x], i) => rs.slice(i + 1).forEach(([y]) => { const v = cross.get([x, y].sort().join('|')) || 0, p = P.get(x), q = P.get(y); if (v) svg += `<line x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}" stroke="${TC['map-edge']}" stroke-width="${1 + 6 * v / maxX}"/>`; }));
    rs.forEach(([name]) => { const p = P.get(name), col = rubroColor(name); svg += `<circle cx="${p.x}" cy="${p.y}" r="${p.r}" fill="${TC.bg}"/><circle cx="${p.x}" cy="${p.y}" r="${p.r}" fill="${col}" fill-opacity="0.18" stroke="${col}" stroke-width="2"/><text x="${p.x}" y="${p.y - 1}" font-size="11" font-weight="600" text-anchor="middle" fill="${col}">${esc(name.length > 11 ? name.slice(0, 10) + '…' : name)}</text><text x="${p.x}" y="${p.y + 13}" font-size="10" text-anchor="middle" fill="${TC.tx}">${p.cnt}</text>`; });
    b += svg + `</svg><p class="tiny muted" style="margin:0 0 8px">Grosor de cada línea = vínculos que cruzan esos dos grupos. Un contacto multi-rubro cuenta en cada grupo.</p>`;
  }
  const insights = [];
  const gaps = [];
  rs.forEach(([x, cx], i) => rs.slice(i + 1).forEach(([y, cy]) => { if (cx >= 2 && cy >= 2 && !cross.get([x, y].sort().join('|'))) gaps.push([x, y]); }));
  gaps.slice(0, 3).forEach(([x, y]) => insights.push(['var(--amber)', `${x} y ${y} no se tocan`, 'Ningún vínculo cruza esos grupos: sos el único nexo. Ahí hay intros con valor.']));
  rs.forEach(([name, cnt]) => { if (cnt < 3) return; const dens = within.get(name) / (cnt * (cnt - 1) / 2); if (dens >= 0.6) insights.push(['var(--teal)', `${name} es un grupo cerrado`, `${Math.round(dens * 100)}% se conocen entre sí: te llegan las mismas ideas. Sumá gente de afuera.`]); });
  rs.forEach(([name]) => { const nw = [...members.get(name)].filter((id) => daysSince(metAt(C(id))) <= 90).length; if (nw >= 3) insights.push(['var(--green)', `${name} crece rápido`, `${nw} personas nuevas en los últimos 90 días.`]); });
  const bc = betweenness();
  [...bc.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).forEach(([id]) => { const c = C(id); const g = new Set(); adjacency().get(id).forEach((nid) => rubrosOf(C(nid)).forEach((r) => g.add(r.name.trim()))); insights.push(['var(--violet)', `${c.name} es un puente`, `Conecta gente de ${[...g].slice(0, 4).join(', ') || 'varios grupos'}. Cuidá esa relación.`, id]); });
  if (!insights.length) insights.push(['var(--mut)', 'Todavía pocas señales', 'Cargá rubros y quién conoce a quién para ver puentes, huecos y grupos cerrados.']);
  b += `<div class="section">Lo que se ve</div>` + insights.map(([col, t, d, id]) => `<div class="card ${id ? 'clickable' : ''}" ${id ? `data-go="contacto/${id}"` : ''} style="display:flex;gap:12px"><span class="dot" style="background:${col};margin-top:6px"></span><div><div class="b" style="font-size:14px">${esc(t)}</div><div class="small" style="color:var(--tx2);margin-top:2px;line-height:1.4">${esc(d)}</div></div></div>`).join('');

  // superconector + resultados de intros
  const done = S.data.intros.filter((i) => ['hecha', 'dio_fruto', 'no_funciono'].includes(i.status));
  const fruit = done.filter((i) => i.status === 'dio_fruto').length;
  b += `<div class="section">Tu rol de superconector</div><div class="grid3">
    <div class="card"><div class="big">${rubroStats().length}</div><div class="tiny muted">Grupos que tocás</div></div>
    <div class="card"><div class="big">${done.length}</div><div class="tiny muted">Intros hechas</div></div>
    <div class="card"><div class="big" style="color:var(--green)">${done.length ? Math.round(100 * fruit / done.length) : 0}%</div><div class="tiny muted">Dieron fruto</div></div></div>`;
  if (done.length) {
    const byType = ['puntual', 'negocio', 'afinidad'].map((t) => { const x = done.filter((i) => i.type === t); return [t, x.length, x.filter((i) => i.status === 'dio_fruto').length]; }).filter((x) => x[1]);
    const byRub = new Map(); done.forEach((i) => new Set([...rubrosOf(C(i.a)), ...rubrosOf(C(i.b))].map((r) => r.name.trim())).forEach((r) => { const v = byRub.get(r) || [0, 0]; v[0]++; if (i.status === 'dio_fruto') v[1]++; byRub.set(r, v); }));
    b += `<div class="card"><div class="tiny muted" style="margin-bottom:8px">Qué intros funcionan</div>${byType.map(([t, n, f]) => `<div class="row small" style="margin-bottom:6px"><span style="width:76px">${t}</span><div class="grow bar" style="margin:0"><div style="width:${Math.round(100 * f / n)}%;background:var(--green)"></div></div><span class="tiny muted" style="width:70px;text-align:right">${f}/${n} fruto</span></div>`).join('')}
    ${[...byRub.entries()].sort((a, b) => b[1][1] / b[1][0] - a[1][1] / a[1][0]).slice(0, 4).map(([r, [n, f]]) => `<div class="row small" style="margin-bottom:6px"><span style="width:76px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r)}</span><div class="grow bar" style="margin:0"><div style="width:${Math.round(100 * f / n)}%;background:${rubroColor(r)}"></div></div><span class="tiny muted" style="width:70px;text-align:right">${f}/${n} fruto</span></div>`).join('')}</div>`;
  }

  // fuentes: quién te presenta gente
  const src = new Map(); cs.forEach((c) => c.introducedBy && C(c.introducedBy) && src.set(c.introducedBy, (src.get(c.introducedBy) || 0) + 1));
  b += `<div class="section">Tus mejores fuentes</div>`;
  b += src.size ? [...src.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, n]) => `<div class="card row clickable" data-go="contacto/${id}">${av(C(id), 'sm')}<span class="grow small b">${esc(cname(id))}</span><span class="small muted">te presentó a ${n}</span></div>`).join('') : `<div class="empty">Cargá "te lo presentó" en las fichas para ver de quién viene tu red.</div>`;

  // favores
  const owe = cs.map((c) => ({ c, ...favorBalance(c.id) })).filter((x) => x.received > x.given).sort((a, b) => (b.received - b.given) - (a.received - a.given)).slice(0, 4);
  if (owe.length) b += `<div class="section">Devolvé la mano</div>` + owe.map((x) => `<div class="card row clickable" data-go="contacto/${x.c.id}">${av(x.c, 'sm')}<span class="grow small b">${esc(x.c.name)}</span><span class="small muted">te dio ${x.received} · le diste ${x.given}</span></div>`).join('');

  const cool = cs.map((c) => ({ c, t: temperature(c) })).filter((x) => x.t != null && x.t >= 0.8 && (x.c.closeness || 0) >= 2).sort((a, b) => b.t * (b.c.closeness || 1) - a.t * (a.c.closeness || 1));
  b += `<div class="section">Enfriándose · ${cool.length}</div>`;
  b += cool.length ? cool.slice(0, 8).map(({ c, t }) => { const [, col] = tempLabel(t); return `<div class="card row clickable" data-go="contacto/${c.id}">${av(c)}<div class="grow"><div class="b">${esc(c.name)}</div><div class="tiny muted">${esc(rubrosOf(c).map((r) => r.name).join(' · '))}</div><div class="bar"><div style="width:${Math.max(8, 100 - Math.min(100, t * 50))}%;background:${col}"></div></div></div><div style="text-align:right"><div class="b" style="color:${col}">${daysSince(lastContact(c.id))}d</div><div class="tiny muted">ritmo ${cadence(c)}d</div><button class="btn sm" style="margin-top:4px;height:30px" data-act="reconnect" data-id="${c.id}">Escribir</button></div></div>`; }).join('') : `<div class="empty">Nadie importante se está enfriando.</div>`;
  return shell(b, 'dinamicas');
}

// ---------------- CONECTAR ----------------
function vCon() {
  const f = S.connFilter;
  let b = `<div class="eyebrow">Conectar</div><h1>A quién presentar</h1><p class="sub">Por negocio, por un favor puntual o porque se van a llevar bien.</p>
  <div class="grid2" style="margin-bottom:8px"><button class="btn" data-go="mesa">Mesa óptima</button><button class="btn" data-go="llegar">Llegar a alguien</button></div>`;
  const fu = followups();
  if (fu.length) b += `<div class="section">¿Cómo salieron? · ${fu.length}</div>` + fu.slice(0, 5).map((i) => `<div class="card col"><div class="small"><b>${esc(cname(i.a))} × ${esc(cname(i.b))}</b> <span class="tiny muted">· presentados hace ${daysSince(i.date)} días</span></div><div class="row"><button class="btn sm grow" style="color:var(--green)" data-act="introst" data-id="${i.id}" data-v="dio_fruto">Dio fruto</button><button class="btn sm grow" data-act="introst" data-id="${i.id}" data-v="no_funciono">No funcionó</button><button class="btn sm" data-act="snooze" data-id="${i.id}">Todavía no</button></div></div>`).join('');
  b += `<div class="chips">${[['todas', 'Todas'], ['puntual', 'Puntual'], ['afinidad', 'Afinidad'], ['negocio', 'Negocio']].map(([k, l]) => `<button class="chip ${f === k ? 'on' : ''}" data-act="connf" data-v="${k}">${l}</button>`).join('')}</div>`;
  if (f === 'todas' || f === 'puntual') {
    const open = S.data.requests.filter((r) => r.status !== 'resuelto');
    b += `<div class="sec-row"><div class="section">Pedidos abiertos · ${open.length}</div><button class="btn sm" data-act="newreq">+ Pedido</button></div>`;
    b += open.length ? open.map(requestCard).join('') : `<div class="empty">Cuando alguien te pida algo (un pediatra, un contador, un local), cargalo acá y la app busca quién lo resuelve.</div>`;
  }
  if (f !== 'puntual') {
    const sugs = suggestions().filter((s) => f === 'todas' || s.type === f);
    b += `<div class="sec-row"><div class="section">Deberían conocerse · ${sugs.length}</div>${S.ai ? `<button class="btn sm" data-act="aimatch">${I.spark} Pensar con IA</button>` : ''}</div>`;
    if (S.data.aiMatch?.at) b += `<div class="tiny muted" style="margin:-4px 0 8px">Claude analizó tu red el ${fmtDate(S.data.aiMatch.at.slice(0, 10))}.</div>`;
    b += sugs.length ? sugs.slice(0, 15).map((s) => { const a = C(s.a), c = C(s.b); const tc = s.type === 'afinidad' ? ['var(--tv-bg)', 'var(--tv)', 'Afinidad'] : s.type === 'puntual' ? ['var(--tt-bg)', 'var(--tt)', 'Puntual'] : ['var(--ta-bg)', 'var(--ta)', 'Negocio']; return `<div class="card col"><div class="row">${av(a, 'sm')}<span class="dash"></span>${av(c, 'sm')}</div><div class="row" style="justify-content:space-between;align-items:flex-start"><div class="small" style="color:var(--tx2);line-height:1.45"><b style="color:var(--tx)">${esc(a.name)} × ${esc(c.name)}</b> — ${esc(s.reason)}</div><div class="col" style="gap:4px;align-items:flex-end"><span class="tag" style="background:${tc[0]};color:${tc[1]}">${tc[2]}</span>${s.ai ? aiBadge : ''}</div></div><div class="row"><button class="btn sm amber grow" data-act="intro" data-a="${s.a}" data-b="${s.b}" data-t="${s.type}" data-why="${esc(s.reason)}">Presentar</button><button class="btn sm" data-act="dismiss" data-a="${s.a}" data-b="${s.b}" data-t="${s.type}" aria-label="Descartar">${I.x}</button></div></div>`; }).join('')
      : `<div class="empty">Cargá "ofrece", "busca" y "le interesa" en las fichas${S.ai ? ', o tocá "Pensar con IA"' : ''} para que aparezcan sugerencias.</div>`;
  }
  b += askBox('Ej: ¿a quién presento con Paula para lo del local?');
  const log = S.data.intros.filter((i) => !['descartada', 'propuesta'].includes(i.status)).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const fruit = log.filter((i) => i.status === 'dio_fruto').length;
  b += `<div class="section">Intros hechas · ${log.length} · ${fruit} dieron fruto</div>`;
  b += log.length ? log.slice(0, 20).map((i) => `<div class="card col"><div class="small"><b>${esc(cname(i.a))} × ${esc(cname(i.b))}</b><div class="tiny muted">${esc(i.type)} · ${fmtDate(i.date)}${i.reason ? ' · ' + esc(i.reason) : ''}</div></div><div class="chips" style="padding:0">${[['hecha', 'Hecha'], ['dio_fruto', 'Dio fruto'], ['no_funciono', 'No funcionó']].map(([k, l]) => `<button class="chip ${i.status === k ? 'on' : ''}" data-act="introst" data-id="${i.id}" data-v="${k}">${l}</button>`).join('')}</div></div>`).join('') : `<div class="empty">Todavía no registraste intros.</div>`;
  return shell(b, 'conectar');
}
// Intros hechas hace 2+ semanas sin resultado (y sin "todavía no" reciente)
const followups = () => S.data.intros.filter((i) => i.status === 'hecha' && i.date && daysSince(i.date) >= 14 && (!i.followupSnooze || daysSince(i.followupSnooze) >= 14) && C(i.a) && C(i.b)).sort((a, b) => a.date.localeCompare(b.date));
function requestCard(r) {
  const m = whoSolves(r.need, r.fromId); const ai = S.solve[r.id];
  const who = r.fromId ? esc(cname(r.fromId)) : 'Vos';
  const row = (c, viaC, why, tag) => `<div class="row small" style="color:var(--tx2)">${av(c, 'sm')}<span class="grow clickable" data-go="contacto/${c.id}">${esc(c.name)} · ${viaC ? `<span style="color:var(--amber)">vía ${esc(viaC.name)}</span>` : (c.closeness || 0) >= 3 ? '<span style="color:var(--green)">directo</span>' : '<span class="muted">poco vínculo</span>'}${why ? `<br><span class="tiny muted">${esc(why)}</span>` : ''}</span>${tag || ''}${r.fromId ? `<button class="btn sm" data-act="intro" data-a="${r.fromId}" data-b="${c.id}" data-t="puntual" data-req="${r.id}" data-why="${esc(r.need)}">Presentar</button>` : ''}</div>`;
  let h = `<div class="card col"><div class="row" style="justify-content:space-between"><div style="font-size:14px"><b>${who}</b> · ${esc(r.need)}</div><span class="tag" style="background:var(--tt-bg);color:var(--tt)">Puntual</span></div>`;
  if (ai) h += (ai.candidates || []).map((x) => C(x.id) && row(C(x.id), x.via && C(x.via), x.why, aiBadge)).filter(Boolean).join('') + (ai.missing ? `<div class="small" style="color:var(--amber)">Falta: ${esc(ai.missing)}</div>` : '');
  else h += m.length ? m.map((x) => row(x.c, x.direct ? null : x.via, '')).join('') : `<div class="small muted">Nadie tiene esto cargado en "ofrece".${S.ai ? ' Probá con IA.' : ''}</div>`;
  return h + `<div class="row">${S.ai && !ai ? `<button class="btn sm" data-act="solve" data-id="${r.id}">${I.spark} Buscar con IA</button>` : ''}<button class="btn sm" data-act="reqdone" data-id="${r.id}">Resuelto</button><button class="btn sm danger" data-act="reqdel" data-id="${r.id}">Borrar</button></div></div>`;
}
function askBox(ph) {
  if (!S.ai) return '';
  return `<div class="section">Preguntale a tu red</div><div class="card col"><textarea id="ask" placeholder="${esc(ph)}" style="min-height:64px"></textarea><button class="btn primary" data-act="ask">Preguntar a Claude</button>${S.askAnswer ? `<div class="answer">${esc(S.askAnswer)}</div>` : ''}</div>`;
}

// ---------------- MESA ÓPTIMA ----------------
function tableScore(ids) { let s = 0; for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) s += pairInfo(C(ids[i]), C(ids[j])).score; return s; }
function buildTable({ size, anchors, minClose, rubros, tags = [] }) {
  let pool = S.data.contacts.filter((c) => (c.closeness || 2) >= minClose && (!rubros.length || rubrosOf(c).some((r) => rubros.includes(r.name.trim()))) && (!tags.length || (c.tags || []).some((t) => tags.includes(t)))).map((c) => c.id);
  anchors.forEach((a) => !pool.includes(a) && pool.push(a));
  size = Math.min(size, pool.length);
  const P = new Map(); const pv = (a, b) => { const k = pairKey(a, b); if (!P.has(k)) P.set(k, pairInfo(C(a), C(b)).score); return P.get(k); };
  let sel = [...anchors];
  if (!sel.length) { let best = null; for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) { const v = pv(pool[i], pool[j]); if (!best || v > best[2]) best = [pool[i], pool[j], v]; } if (best) sel = [best[0], best[1]]; }
  while (sel.length < size) { let bc = null, bv = -1; pool.forEach((c) => { if (sel.includes(c)) return; const v = sel.reduce((s, x) => s + pv(c, x), 0) + (C(c).closeness || 2) * 0.15; if (v > bv) { bv = v; bc = c; } }); if (bc == null) break; sel.push(bc); }
  const total = (ids) => { let s = 0; for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) s += pv(ids[i], ids[j]); return s; };
  let cur = total(sel);
  for (let it = 0; it < 4; it++) {
    let improved = false;
    for (let i = 0; i < sel.length; i++) { if (anchors.includes(sel[i])) continue; for (const c of pool) { if (sel.includes(c)) continue; const t = sel.slice(); t[i] = c; const v = total(t); if (v > cur + 0.01) { sel = t; cur = v; improved = true; } } }
    if (!improved) break;
  }
  // orden alrededor de la mesa: cadena de mayor valor
  const order = [sel.reduce((b, x) => (sel.reduce((s, y) => s + (y !== x ? pv(x, y) : 0), 0) > sel.reduce((s, y) => s + (y !== b ? pv(b, y) : 0), 0) ? x : b), sel[0])];
  while (order.length < sel.length) { const last = order[order.length - 1]; let bx = null, bv = -1; sel.forEach((x) => { if (!order.includes(x) && pv(last, x) > bv) { bv = pv(last, x); bx = x; } }); order.push(bx); }
  const pairs = [];
  for (let i = 0; i < sel.length; i++) for (let j = i + 1; j < sel.length; j++) { const p = pairInfo(C(sel[i]), C(sel[j])); if (p.type !== 'conocidos' && p.reason) pairs.push({ a: sel[i], b: sel[j], ...p }); }
  pairs.sort((a, b) => b.score - a.score);
  let newLinks = 0; for (let i = 0; i < sel.length; i++) for (let j = i + 1; j < sel.length; j++) if (!related(sel[i], sel[j])) newLinks++;
  return { ids: order, pairs: pairs.slice(0, 8), newLinks, score: cur };
}
function vMesa() {
  const t = S.table; const rs = rubroStats(); const o = S.tableOpts || { size: 8, minClose: 2, rubros: [], tags: [], anchors: [], occasion: '' };
  let b = header('Mesa óptima') + `<p class="sub">Armá una cena o un evento que genere la mayor cantidad de conexiones útiles: mezcla grupos que no se tocan y gente que se necesita.</p>
  <div class="card"><div class="grid2"><div><label for="m-size">Personas (sin vos)</label><input id="m-size" type="number" min="3" max="20" value="${o.size}"></div><div><label for="m-close">Cercanía mínima</label><select id="m-close">${CLOSE.map((l, i) => `<option value="${i + 1}" ${o.minClose === i + 1 ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
  <label for="m-occ">Ocasión</label><input id="m-occ" placeholder="Cena omakase, asado, after office…" value="${esc(o.occasion)}">
  <label>Rubros (vacío = todos)</label><div class="chips" style="flex-wrap:wrap">${rs.map(([n]) => `<button type="button" class="chip ${o.rubros.includes(n) ? 'on' : ''}" data-act="mrub" data-v="${esc(n)}">${esc(n)}</button>`).join('')}</div>
  ${allTags().length ? `<label>Listas (vacío = todas)</label><div class="chips" style="flex-wrap:wrap">${allTags().map((n) => `<button type="button" class="chip ${(o.tags || []).includes(n) ? 'on' : ''}" data-act="mtag" data-v="${esc(n)}">#${esc(n)}</button>`).join('')}</div>` : ''}
  <label for="m-anch">Tienen que estar sí o sí</label><select id="m-anch" multiple size="4" style="height:auto">${S.data.contacts.slice().sort((a, b) => a.name.localeCompare(b.name)).map((c) => `<option value="${c.id}" ${o.anchors.includes(c.id) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
  <button class="btn primary full" style="margin-top:12px" data-act="mbuild">Armar mesa</button></div>`;
  if (t) {
    const n = t.ids.length; const R = 120, cx = 180, cy = 160;
    const pos = new Map([[0, [cx, cy - R]]]); t.ids.forEach((id, i) => { const a = -Math.PI / 2 + 2 * Math.PI * (i + 1) / (n + 1); pos.set(id, [cx + R * Math.cos(a), cy + R * Math.sin(a)]); });
    let svg = `<svg viewBox="0 0 360 320" width="100%" role="img" aria-label="Mesa propuesta"><circle cx="${cx}" cy="${cy}" r="${R - 30}" fill="${TC.card}" stroke="${TC.line2}"/>`;
    t.pairs.slice(0, 6).forEach((p) => { const a = pos.get(p.a), c = pos.get(p.b); if (a && c) svg += `<line x1="${a[0]}" y1="${a[1]}" x2="${c[0]}" y2="${c[1]}" stroke="#F2A541" stroke-dasharray="4 4" opacity=".8"/>`; });
    svg += `<circle cx="${cx}" cy="${cy - R}" r="16" fill="${TC.tx}"/><text x="${cx}" y="${cy - R + 4}" font-size="9" font-weight="600" text-anchor="middle" fill="${TC.bg}">VOS</text>`;
    t.ids.forEach((id) => { const [x, y] = pos.get(id); svg += nodeSvg(C(id), x, y, 1, { label: { x, y: +(y + nodeR(C(id)) + 10).toFixed(1), anchor: 'middle' }, go: 'mundo/' + id, noPop: true }); });
    b += `<div class="section">Tu mesa · ${t.newLinks} conexiones nuevas posibles</div>${svg}</svg>`;
    if (S.tableAi?.opening) b += `<div class="card small" style="color:var(--tx2);line-height:1.45">${aiBadge} ${esc(S.tableAi.opening)}</div>`;
    const pairs = S.tableAi?.pairs?.length ? S.tableAi.pairs.filter((p) => C(p.a) && C(p.b)).map((p) => ({ a: +p.a, b: +p.b, reason: p.why })) : t.pairs;
    b += `<div class="section">Quiénes tienen que hablar</div>` + (pairs.length ? pairs.map((p) => `<div class="card small"><b>${esc(cname(p.a))} × ${esc(cname(p.b))}</b><div style="color:var(--tx2);margin-top:2px">${esc(p.reason)}</div></div>`).join('') : '<div class="empty">Cargá más "ofrece / busca / le interesa" para que la mesa tenga motivos.</div>');
    b += `<div class="col" style="margin-top:8px">${S.ai ? `<button class="btn full" data-act="mai">${I.spark} Cómo sentarlos y de qué hablar (IA)</button>` : ''}<button class="btn full" data-act="mlog">Ya fue: registrar como encuentro</button></div>`;
  }
  return shell(b, 'form');
}

// ---------------- LLEGAR A ALGUIEN ----------------
function vLlegar() {
  const r = S.reach;
  let b = header('Llegar a alguien') + `<p class="sub">Elegí un contacto o describí a quién querés llegar. Te muestro la cadena de presentaciones más cálida.</p>
  <div class="card"><label for="l-q">A quién</label><input id="l-q" list="lcont" placeholder="Nombre, o: alguien de iGaming en Malta" value="${esc(r?.q || '')}"><datalist id="lcont">${S.data.contacts.map((c) => `<option value="${esc(c.name)}">`).join('')}</datalist>
  <div class="row" style="margin-top:12px"><button class="btn primary grow" data-act="lgo">Buscar camino</button>${S.ai ? `<button class="btn grow" data-act="lai">${I.spark} Con IA</button>` : ''}</div></div>`;
  if (r) {
    if (r.ai) b += `<div class="card small" style="color:var(--tx2);line-height:1.45">${aiBadge} ${esc(r.ai.why || '')}${r.ai.ask ? `<div style="margin-top:6px"><b style="color:var(--tx)">Qué pedir:</b> ${esc(r.ai.ask)}</div>` : ''}</div>`;
    if (!r.targets.length) b += `<div class="empty">No encontré a nadie que encaje en tu red.${S.ai && !r.ai ? ' Probá "Con IA".' : ''}</div>`;
    r.targets.forEach((id) => {
      const p = warmPath(id); const c = C(id);
      if (!p) { b += `<div class="card small">${esc(c.name)}: no hay camino cargado.</div>`; return; }
      const chain = p.path.map((x) => (x === 0 ? '<span class="person">Vos</span>' : `<span class="person clickable" data-go="contacto/${x}">${av(C(x), 'sm')}${esc(firstName(C(x).name))}</span>`)).join('<span class="muted">→</span>');
      const steps = p.path.length === 2 ? ((c.closeness || 2) >= 3 ? 'Lo tenés cerca: escribile directo.' : 'Lo conocés poco: retomá el contacto con algo concreto.') : `Pedile a ${esc(cname(p.path[1]))} que te presente a ${esc(cname(p.path[2]))}${p.path.length > 3 ? ', y así sigue la cadena' : ''}.`;
      b += `<div class="card col"><div class="b">${esc(c.name)}</div><div class="row" style="flex-wrap:wrap;gap:6px">${chain}</div><div class="small" style="color:var(--tx2)">${steps}</div>${p.path.length > 2 ? `<button class="btn sm" data-act="intro" data-a="${p.path[1]}" data-b="${p.path[2]}" data-t="puntual" data-why="${esc('Para llegar a ' + c.name)}">Pedir esta intro</button>` : ''}</div>`;
    });
  }
  return shell(b, 'form');
}

// ---------------- IDEAS ----------------
function vIdeas() {
  let b = `<div class="row" style="justify-content:space-between;align-items:flex-end"><div><div class="eyebrow">Ideas</div><h1>Qué querés armar</h1></div><button class="icon-btn" data-act="newidea" aria-label="Nueva idea">${I.plus}</button></div>
    <p class="sub">Cargá una idea y lo que te falta. La red te dice quién lo resuelve, directo o a un salto.</p>`;
  const ideas = S.data.ideas;
  b += ideas.length ? ideas.map((idea) => {
    const needs = (idea.needs || []).map((n) => ({ ...n, m: n.contactId ? [{ c: C(n.contactId), direct: true, manual: true }].filter((x) => x.c) : whoSolves(n.label, idea.fromId).slice(0, 1) }));
    const covered = needs.filter((n) => n.m.length).length;
    const st = covered === needs.length && needs.length ? ['var(--tg-bg)', 'var(--tg)'] : covered ? ['var(--ta-bg)', 'var(--ta)'] : ['var(--tr-bg)', 'var(--tr)'];
    return `<div class="card col"><div class="row" style="justify-content:space-between"><div class="b" style="font-size:16px">${esc(idea.title)}</div><span class="tag" style="background:${st[0]};color:${st[1]}">${covered} de ${needs.length} cubiertos</span></div>
      ${idea.fromId ? `<div class="tiny muted">Te la pasó ${esc(cname(idea.fromId))}</div>` : ''}${idea.notes ? `<div class="small" style="color:var(--tx2)">${esc(idea.notes)}</div>` : ''}
      ${needs.map((n) => { const x = n.m[0]; return `<div class="row small"><span style="width:96px;flex:none" class="muted">${esc(n.label)}</span>${x ? `${av(x.c, 'sm')}<span class="grow clickable" data-go="contacto/${x.c.id}">${esc(x.c.name)}${!x.direct && x.via ? ` <span class="muted">vía ${esc(firstName(x.via.name))}</span>` : ''}</span><span class="tiny" style="color:${x.direct ? 'var(--green)' : 'var(--amber)'}">${x.manual ? 'asignado' : x.direct ? 'directo' : '1 salto'}</span>` : `<span class="grow" style="color:var(--amber)">nadie en tu red</span>`}</div>`; }).join('')}
      <div class="row"><button class="btn sm amber" data-act="ideamap" data-id="${idea.id}">Ver en el mapa</button><button class="btn sm" data-act="editidea" data-id="${idea.id}">Editar</button><button class="btn sm danger" data-act="delidea" data-id="${idea.id}">Borrar</button></div></div>`;
  }).join('') : `<div class="empty">Sumá tu primera idea con <b>+</b>: un proyecto, un evento, algo que te pasaron. Indicá qué te falta (inversor, arquitecto, proveedor…).</div>`;
  const m = S.data.aiMatch;
  if (S.ai) {
    b += `<div class="sec-row"><div class="section">Ideas que salen de tu red</div><button class="btn sm" data-act="aimatch">${I.spark} ${m ? 'Actualizar' : 'Generar'}</button></div>`;
    const saved = new Set(ideas.map((i) => norm(i.title)));
    b += m?.ideas?.length ? m.ideas.map((x, i) => `<div class="card col"><div class="row" style="justify-content:space-between"><div class="b">${esc(x.title)}</div>${aiBadge}</div><div class="small" style="color:var(--tx2);line-height:1.45">${esc(x.why || '')}</div><div class="tags">${(x.people || []).filter((p) => C(p.id)).map((p) => `<span class="person clickable" data-go="contacto/${p.id}">${av(C(p.id), 'sm')}${esc(firstName(cname(p.id)))}<span class="muted"> · ${esc(p.role || '')}</span></span>`).join('')}</div><div class="row"><button class="btn sm amber" data-act="ideamap" data-ai="${i}">Ver en el mapa</button>${saved.has(norm(x.title)) ? '<span class="tiny muted">Guardada</span>' : `<button class="btn sm" data-act="saveaiidea" data-i="${i}">Guardar idea</button>`}</div></div>`).join('') : `<div class="empty">Claude cruza a tu gente y propone proyectos que podrían nacer de juntarlos.</div>`;
    if (m?.gaps?.length) b += `<div class="section">Le falta a tu red</div>` + m.gaps.map((g) => `<div class="card small"><b>${esc(g.profile)}</b><div style="color:var(--tx2);margin-top:2px">${esc(g.why || '')}</div></div>`).join('');
  }
  b += askBox('Ej: ¿a quién le cuento la idea de la barra con pricing dinámico?');
  return shell(b, 'ideas');
}

// ---------------- BUSCAR ----------------
const SEARCH_F = [['todos', 'Todos'], ['frios', 'Se enfrían'], ['cercanos', 'Cercanos'], ['incompletos', 'Perfil incompleto']];
const SEARCH_O = [['az', 'A-Z'], ['ultimo', 'Último contacto'], ['cerca', 'Cercanía']];
function vSearch() {
  const sf = S.searchF || 'todos', so = S.searchO || 'az';
  setTimeout(() => { const q = document.getElementById('q'); if (q) { q.addEventListener('input', () => { S.searchQ = q.value; drawResults(); }); drawResults(); if (matchMedia('(pointer:fine)').matches) q.focus(); } });
  return `<div class="wrap"><div class="row" style="margin-bottom:12px"><button class="icon-btn" data-act="back" aria-label="Volver">${I.back}</button><input id="q" type="search" placeholder="Nombre, rubro, qué ofrece…" value="${esc(S.searchQ || '')}" aria-label="Buscar contactos"></div>
  <div class="chips" style="padding-bottom:4px">${[...SEARCH_F, ...allTags().map((t) => ['tag:' + t, '#' + t])].map(([k, l]) => `<button class="chip ${sf === k ? 'on' : ''}" data-act="searchf" data-v="${esc(k)}">${esc(l)}</button>`).join('')}</div>
  <div class="row" style="justify-content:space-between;margin-bottom:8px"><span class="count" id="rcount" style="margin:0"></span><label class="row tiny muted" style="margin:0;gap:6px">Ordenar<select id="so" style="width:auto;padding:4px 8px;font-size:13px">${SEARCH_O.map(([k, l]) => `<option value="${k}" ${so === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
  <div id="results"></div></div>`;
}
const incomplete = (c) => !rubrosOf(c).length || (!c.canHelp && !c.seeks && !c.interests);
function drawResults() {
  const t = norm(S.searchQ || ''); const sf = S.searchF || 'todos', so = S.searchO || 'az';
  let list = S.data.contacts.filter((c) => !t || norm([c.name, rubrosOf(c).map((r) => r.name + ' ' + (r.role || '')).join(' '), offersText(c), seeksText(c), interestsText(c), c.notes, K.methodsOf(c).map((m) => m.value).join(' '), (c.tags || []).join(' ')].join(' ')).includes(t) || (K.digits(t).length >= 6 && K.phonesOf(c).some((p) => p.includes(K.digits(t)))));
  if (sf === 'frios') list = list.filter((c) => (temperature(c) ?? 0) >= 1);
  if (sf === 'cercanos') list = list.filter((c) => (c.closeness || 2) >= 4);
  if (sf === 'incompletos') list = list.filter(incomplete);
  if (sf.startsWith('tag:')) list = list.filter((c) => (c.tags || []).includes(sf.slice(4)));
  const lc = (c) => lastContact(c.id) || '';
  list.sort(so === 'ultimo' ? (a, b) => lc(b).localeCompare(lc(a)) || a.name.localeCompare(b.name) : so === 'cerca' ? (a, b) => (b.closeness || 2) - (a.closeness || 2) || a.name.localeCompare(b.name) : (a, b) => a.name.localeCompare(b.name));
  document.getElementById('rcount').textContent = `${list.length} contacto${list.length === 1 ? '' : 's'}`;
  document.getElementById('results').innerHTML = list.map((c) => { const [tl, tc] = tempLabel(temperature(c)); const d = lastContact(c.id); return `<div class="card row clickable" data-go="contacto/${c.id}">${av(c)}<div class="grow"><div class="b">${esc(c.name)}</div><div class="tiny muted">${esc([rubrosOf(c).map((r) => r.name).join(' · '), CLOSE[(c.closeness || 2) - 1]].filter(Boolean).join(' · '))}</div></div><div style="text-align:right;flex:none"><div class="tiny" style="color:${tc}">${tl}</div><div class="tiny muted">${d ? 'hace ' + daysSince(d) + 'd' : ''}</div></div></div>`; }).join('')
    || (S.data.contacts.length ? `<div class="empty">Sin resultados.${t ? ` <button class="btn sm" style="margin-top:10px" data-act="newfromsearch">Crear "${esc(S.searchQ)}"</button>` : ''}</div>` : `<div class="empty">Todavía no cargaste contactos.</div>`);
}

// ---------------- FICHA ----------------
function vContact(id) {
  const c = C(id); if (!c) return shell(`<div class="empty">No existe ese contacto.</div>`, '');
  const t = temperature(c); const [tl, tc] = tempLabel(t); const lc = lastContact(c.id);
  const knows = [...(adjacency().get(c.id) || [])].map(C).filter(Boolean);
  const sugs = suggestions().filter((s) => s.a === c.id || s.b === c.id).slice(0, 3);
  const hist = S.data.interactions.filter((i) => (i.contactIds || []).includes(c.id)).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const fb = favorBalance(c.id);
  const brought = S.data.contacts.filter((x) => x.introducedBy === c.id);
  const ai = c.ai || {};
  let b = `<div class="row" style="justify-content:space-between;margin-bottom:14px"><button class="icon-btn" data-act="back" aria-label="Volver">${I.back}</button><div class="row" style="gap:8px">${S.ai ? `<button class="btn sm" data-act="brief" data-id="${c.id}">${I.spark} Brief</button>` : ''}<button class="btn sm" data-go="mundo/${c.id}">Su mundo</button><button class="btn sm" data-go="editar/${c.id}">Editar</button></div></div>
  <div class="row" style="gap:14px;align-items:flex-start">${av(c, 'lg')}<div class="grow"><h1 style="font-size:24px;margin:0">${esc(c.name)}</h1>${quickActions(c)}<div class="tags" style="margin-top:8px">${rubrosOf(c).map((r, i) => `<span class="tag" style="border:1px solid ${rubroColor(r.name)};background:transparent;color:${rubroColor(r.name)}">${esc(r.name)}${r.role ? ' · ' + esc(r.role) : ''}${i === 0 && rubrosOf(c).length > 1 ? ' · principal' : ''}</span>`).join('')}</div>
  ${(c.tags || []).length ? `<div class="tags" style="margin-top:6px">${c.tags.map((t) => `<button class="tag clickable" style="border:none" data-act="tagsearch" data-v="${esc(t)}">#${esc(t)}</button>`).join('')}</div>` : ''}
  ${c.birthday ? `<div class="tiny muted" style="margin-top:6px">Cumple el ${esc(K.fmtBirthday(c.birthday).replace(/\/\d{4}$/, ''))}${bdayNote(c)}</div>` : ''}
  ${c.introducedBy && C(c.introducedBy) ? `<div class="tiny muted" style="margin-top:6px">Te lo presentó <span class="clickable" style="color:var(--teal)" data-go="contacto/${c.introducedBy}">${esc(cname(c.introducedBy))}</span>${c.metAt ? ' · ' + fmtDate(c.metAt) : ''}</div>` : c.metAt ? `<div class="tiny muted" style="margin-top:6px">Lo conociste el ${fmtDate(c.metAt)}</div>` : ''}</div></div>
  <div class="card" style="margin-top:14px"><div class="tiny muted" style="margin-bottom:8px">Cuán bien lo conocés</div><div class="seg">${CLOSE.map((l, i) => `<button class="${(c.closeness || 2) === i + 1 ? 'on' : ''}" data-act="setclose" data-id="${c.id}" data-v="${i + 1}">${l}</button>`).join('')}</div></div>
  <div class="grid2"><div class="card"><div class="tiny muted">Temperatura</div><div class="big" style="font-size:20px;color:${tc}">${tl}</div><div class="tiny muted">${lc ? daysSince(lc) + ' días' : 'nunca'} · ritmo ${cadence(c)}d</div>${(t ?? 0) >= 0.8 ? `<button class="btn sm" style="margin-top:8px;width:100%" data-act="reconnect" data-id="${c.id}">Excusa para escribir</button>` : ''}</div>
  <div class="card"><div class="tiny muted">Favores</div><div class="big" style="font-size:20px">${fb.given} / ${fb.received}</div><div class="tiny muted">diste / recibiste</div></div></div>
  ${!c.canHelp && !c.seeks && !c.interests ? `<div class="tiny" style="color:var(--amber);margin:4px 0 8px">Sin "ofrece / busca / le interesa", ${esc(firstName(c.name))} no aparece en sugerencias ni en pedidos.</div>` : ''}
  <div class="grid2">${field(c, 'Ofrece', c.canHelp, 'f-help')}${field(c, 'Ahora busca', c.seeks, 'f-seeks')}</div>
  ${field(c, 'Le interesa', c.interests, 'f-int')}
  ${ai.offers || ai.seeks ? `<div class="card small" style="line-height:1.5">${aiBadge} <span class="muted">Ofrece:</span> ${esc((ai.offers || []).join(', ') || '—')} · <span class="muted">Busca:</span> ${esc((ai.seeks || []).join(', ') || '—')} · <span class="muted">Le interesa:</span> ${esc((ai.interests || []).join(', ') || '—')}</div>` : ''}
  ${c.notes ? `<div class="card small" style="color:var(--tx2);line-height:1.45;white-space:pre-wrap">${esc(c.notes)}</div>` : ''}
  ${methodsCard(c)}
  <div class="sec-row"><div class="section">Conoce a (de tu red)</div><button class="btn sm" data-act="addrel" data-id="${c.id}">+ Vínculo</button></div>
  <div class="tags">${knows.map((k) => `<span class="person clickable" data-go="contacto/${k.id}">${av(k, 'sm')}${esc(k.name)}</span>`).join('') || '<span class="small muted">Nadie cargado todavía.</span>'}
  ${sugs.map((s) => { const o = C(s.a === c.id ? s.b : s.a); return `<span class="person clickable" style="border:1px dashed var(--amber);color:var(--amber)" data-act="intro" data-a="${s.a}" data-b="${s.b}" data-t="${s.type}" data-why="${esc(s.reason)}">+ debería conocer a ${esc(firstName(o.name))}</span>`; }).join('')}</div>
  ${brought.length ? `<div class="section">Te presentó a ${brought.length}</div><div class="tags">${brought.map((k) => `<span class="person clickable" data-go="contacto/${k.id}">${av(k, 'sm')}${esc(k.name)}</span>`).join('')}</div>` : ''}
  <div class="sec-row"><div class="section">Favores</div><button class="btn sm" data-act="addfavor" data-id="${c.id}">+ Favor</button></div>
  ${fb.list.length || fb.introsGiven ? `<div class="col" style="gap:6px">${fb.list.sort((a, b) => (b.date || '').localeCompare(a.date || '')).map((f) => `<div class="row small"><span class="tag" style="${f.dir === 'di' ? 'background:var(--tg-bg);color:var(--tg)' : 'background:var(--ta-bg);color:var(--ta)'}">${f.dir === 'di' ? 'Le diste' : 'Te dio'}</span><span class="grow">${esc(f.desc)}</span><span class="tiny muted">${fmtDate(f.date)}</span><button class="icon-btn" style="width:32px;height:32px" data-act="delfavor" data-id="${f.id}" aria-label="Borrar favor">${I.x}</button></div>`).join('')}${fb.introsGiven ? `<div class="tiny muted">+ ${fb.introsGiven} intro${fb.introsGiven > 1 ? 's' : ''} que le hiciste</div>` : ''}</div>` : '<div class="small muted">Sin favores registrados.</div>'}
  <div class="section">Historial</div>
  ${hist.length ? `<div class="timeline">${hist.slice(0, 15).map((i) => `<div><div class="small">${esc(i.summary || 'Contacto')}</div><div class="tiny muted">${fmtDate(i.date)}${i.pending ? ' · pendiente: ' + esc(i.pending) : ''}${(i.contactIds || []).length > 1 ? ' · con ' + esc(i.contactIds.filter((x) => x !== c.id).map(cname).join(', ')) : ''}</div></div>`).join('')}</div>` : '<div class="small muted">Sin encuentros registrados.</div>'}
  <div class="col" style="margin-top:20px"><button class="btn primary full" data-act="quicklog" data-id="${c.id}">Registrar contacto hoy</button><button class="btn full" data-go="encuentro/${c.id}">Registrar encuentro con detalle</button><button class="btn full" data-act="reachme" data-id="${c.id}">Cómo llego mejor a ${esc(firstName(c.name))}</button></div>`;
  return shell(b, '');
}

const ext = (h) => /^https?:/.test(h) ? ' target="_blank" rel="noopener"' : '';
function quickActions(c) {
  const ms = K.methodsOf(c); const bs = [];
  const wa = ms.find((m) => m.type === 'whatsapp') || ms.find((m) => m.type === 'phone');
  const tel = ms.find((m) => m.type === 'phone') || ms.find((m) => m.type === 'whatsapp');
  const mail = ms.find((m) => m.type === 'email');
  if (wa) bs.push(`<a class="btn sm" href="${esc(K.METHODS.whatsapp.href(wa.value))}" target="_blank" rel="noopener">WhatsApp</a>`);
  if (tel) bs.push(`<a class="btn sm" href="${esc(K.METHODS.phone.href(tel.value))}">Llamar</a>`);
  if (mail) bs.push(`<a class="btn sm" href="${esc(K.METHODS.email.href(mail.value))}">Email</a>`);
  return bs.length ? `<div class="qa">${bs.join('')}</div>` : '';
}
function methodsCard(c) {
  const ms = K.methodsOf(c);
  if (!ms.length) return `<button class="card nudge clickable" style="text-align:left;color:inherit;width:100%" data-go="editar/${c.id}" data-focus="methods"><div class="tiny muted">Contacto</div><div class="small empty-cta" style="margin-top:4px">+ Agregar teléfono, email o redes</div></button>`;
  return `<div class="card col" style="gap:2px"><div class="tiny muted">Contacto</div>${ms.map((m) => { const h = K.methodHref(m); return `<div class="row mrow"><span class="tiny muted" style="width:84px;flex:none">${esc(K.METHODS[m.type].label)}${m.label ? '<br>' + esc(m.label) : ''}</span><span class="grow small" style="word-break:break-all">${h ? `<a href="${esc(h)}"${ext(h)}>${esc(m.value)}</a>` : esc(m.value)}</span>${m.type === 'phone' && K.METHODS.whatsapp.href(m.value) ? `<a class="btn sm" href="${esc(K.METHODS.whatsapp.href(m.value))}" target="_blank" rel="noopener" aria-label="WhatsApp a ${esc(m.value)}">WA</a>` : ''}<button class="icon-btn" style="width:36px;height:36px" data-act="copy" data-v="${esc(m.value)}" aria-label="Copiar ${esc(m.value)}">${I.copy}</button></div>`; }).join('')}</div>`;
}
function bdayNote(c) { const u = K.upcomingBirthdays([c], today(), 30)[0]; if (!u) return ''; return u.inDays === 0 ? ' · <b style="color:var(--amber)">¡hoy!</b>' : ` · en ${u.inDays} día${u.inDays > 1 ? 's' : ''}`; }
const allTags = () => [...new Set(S.data.contacts.flatMap((c) => c.tags || []))].sort((a, b) => a.localeCompare(b));
function methodRow(m = { type: 'phone', value: '' }) {
  const meta = K.METHODS[m.type] || K.METHODS.other;
  return `<div class="m-row"><select class="m-t" aria-label="Tipo">${Object.entries(K.METHODS).map(([k, v]) => `<option value="${k}" ${m.type === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select><input class="m-v" type="${meta.input === 'email' ? 'email' : 'text'}" inputmode="${meta.input === 'tel' ? 'tel' : meta.input === 'email' ? 'email' : meta.input === 'url' ? 'url' : 'text'}" placeholder="${esc(meta.ph)}" value="${esc(m.value || '')}" data-label="${esc(m.label || '')}" aria-label="Dato"><button type="button" class="icon-btn" style="width:36px;height:44px;border-radius:10px" data-act="rmmethod" aria-label="Quitar">${I.x}</button></div>`;
}
// Campo de la ficha: si está vacío, invita a completarlo y lleva al formulario
const field = (c, label, val, focus) => val
  ? `<div class="card"><div class="tiny muted">${label}</div><div class="small" style="margin-top:4px;line-height:1.4">${esc(val)}</div></div>`
  : `<button class="card nudge clickable" style="text-align:left;color:inherit;width:100%" data-go="editar/${c.id}" data-focus="${focus}"><div class="tiny muted">${label}</div><div class="small empty-cta" style="margin-top:4px">+ Agregar</div></button>`;
function rubroRow(r = {}) { return `<div class="rub-row"><input class="rb-n" list="rubros" placeholder="Rubro" value="${esc(r.name || '')}"><input class="rb-r" placeholder="Rol (ej: inversor)" value="${esc(r.role || '')}"><button type="button" class="icon-btn" style="width:36px;height:44px;border-radius:10px" data-act="rmrub" aria-label="Quitar rubro">${I.x}</button></div>`; }
function vEdit(id) {
  const c = id ? C(id) : { closeness: 2, rubros: [{}], name: S.newName || '' }; S.newName = '';
  if (!c) return shell(`<div class="empty">No existe.</div>`, '');
  const rubs = c.rubros && c.rubros.length ? c.rubros : [{}];
  return shell(header(id ? 'Editar contacto' : 'Nuevo contacto') + `
  <form id="fc" data-id="${id || ''}">
  <label for="f-name">Nombre</label><input id="f-name" required value="${esc(c.name || '')}">
  <label>Medios de contacto <span class="tiny">(el email sirve para cruzar el calendario)</span></label><div id="methods">${(K.methodsOf(c).length ? K.methodsOf(c) : [{ type: 'phone', value: '' }]).map(methodRow).join('')}</div><button type="button" class="btn sm" data-act="addmethod">+ Medio de contacto</button>
  <label>Rubros (el primero es el principal)</label><div id="rubs">${rubs.map(rubroRow).join('')}</div><button type="button" class="btn sm" data-act="addrub">+ Rubro</button>
  <datalist id="rubros">${rubroStats().map(([n]) => `<option value="${esc(n)}">`).join('')}</datalist>
  <label>Cuán bien lo conocés</label><div class="seg" id="f-close">${CLOSE.map((l, i) => `<button type="button" class="${(c.closeness || 2) === i + 1 ? 'on' : ''}" data-act="pickclose" data-v="${i + 1}">${l}</button>`).join('')}</div>
  <label for="f-help">Ofrece / puede ayudar con (separá con comas)</label><input id="f-help" placeholder="capital, bancos, médicos del club" value="${esc(c.canHelp || '')}">
  <label for="f-seeks">Ahora busca</label><input id="f-seeks" placeholder="local en Núñez, socio técnico…" value="${esc(c.seeks || '')}">
  <label for="f-int">Le interesa</label><input id="f-int" placeholder="vinos naturales, pádel, deals gastro" value="${esc(c.interests || '')}">
  <div class="grid2"><div><label for="f-by">Te lo presentó</label><select id="f-by"><option value="">—</option>${S.data.contacts.filter((x) => x.id !== id).sort((a, b) => a.name.localeCompare(b.name)).map((x) => `<option value="${x.id}" ${c.introducedBy === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
  <div><label for="f-met">Lo conociste</label><input id="f-met" type="date" value="${esc(c.metAt || '')}"></div></div>
  <label for="f-cad">Cada cuántos días querés hablar (vacío = según cercanía)</label><input id="f-cad" type="number" inputmode="numeric" min="1" value="${esc(c.cadence || '')}">
  <div class="grid2"><div><label for="f-bday">Cumpleaños</label><input id="f-bday" placeholder="dd/mm o dd/mm/aaaa" inputmode="numeric" value="${esc(K.fmtBirthday(c.birthday))}"></div><div><label for="f-tags">Listas</label><input id="f-tags" placeholder="cena, inversores" value="${esc((c.tags || []).join(', '))}"></div></div>
  ${allTags().length ? `<div class="chips" style="flex-wrap:wrap;padding-top:6px">${allTags().map((t) => `<button type="button" class="chip ${(c.tags || []).includes(t) ? 'on' : ''}" data-act="picktag" data-v="${esc(t)}">#${esc(t)}</button>`).join('')}</div>` : ''}
  <label for="f-notes">Notas</label><textarea id="f-notes">${esc(c.notes || '')}</textarea>
  <div class="col" style="margin-top:16px"><button class="btn primary full" type="submit">Guardar</button>${id ? `<button type="button" class="btn danger full" data-act="delcontact" data-id="${id}">Borrar contacto</button>` : ''}</div>
  </form>`, 'form');
}

// ---------------- ENCUENTRO ----------------
function vEncuentro(preId) {
  const p = S.parsed; const pf = S.prefill || {};
  const pre = new Set([...(pf.ids || []), preId].filter(Boolean));
  let b = header('Registrar encuentro');
  if (pf.title) b += `<div class="card small"><span class="muted">Del calendario:</span> <b>${esc(pf.title)}</b> · ${fmtDate(pf.date)}${pf.attendees?.length ? `<div class="tiny muted">Con: ${esc(pf.attendees.join(', '))}</div>` : ''}</div>`;
  if (S.ai) {
    b += `<div class="card col"><div class="small muted">Contá qué pasó como si fuera un audio, o pegá un chat de WhatsApp: con quién estuviste, de qué hablaron, qué quedó pendiente, qué necesita cada uno.</div>
    <textarea id="voice" placeholder="Ej: Almorcé con Esteban y Paula. Esteban busca un pediatra para su hija. Paula tiene un local libre en Núñez…">${esc(S.voiceText || '')}</textarea>
    <div class="row"><button class="btn mic" id="micbtn" data-act="mic">${I.mic}<span>Dictar</span></button><button class="btn primary grow" data-act="parse">Procesar con Claude</button></div></div>`;
    if (p) b += parsedPreview(p);
  }
  b += `<div class="section">${S.ai ? 'O cargalo a mano' : 'Cargalo a mano'}</div>
  <form id="fe" class="card"><label for="e-date">Fecha</label><input id="e-date" type="date" value="${esc(pf.date || today())}">
  <label for="e-filter">Con quién</label><input id="e-filter" placeholder="Filtrar…"><div class="list-check" id="e-list">${S.data.contacts.slice().sort((a, b) => (pre.has(b.id) - pre.has(a.id)) || a.name.localeCompare(b.name)).map((c) => `<label class="check" data-name="${esc(norm(c.name))}"><input type="checkbox" value="${c.id}" ${pre.has(c.id) ? 'checked' : ''}>${esc(c.name)}</label>`).join('') || '<div class="small muted" style="padding:8px 0">Primero cargá contactos.</div>'}</div>
  <label class="check"><input type="checkbox" id="e-know" checked>Si había varios: se conocen entre sí</label>
  <label for="e-sum">De qué hablaron</label><textarea id="e-sum">${esc(pf.title || '')}</textarea>
  <label for="e-pend">Qué quedó pendiente</label><input id="e-pend">
  <button class="btn primary full" style="margin-top:14px" type="submit">Guardar encuentro</button></form>`;
  setTimeout(() => { const f = document.getElementById('e-filter'); if (f) f.addEventListener('input', () => { const t = norm(f.value); document.querySelectorAll('#e-list .check').forEach((l) => l.classList.toggle('hidden', !!t && !l.dataset.name.includes(t))); }); });
  return shell(b, 'form');
}
function parsedPreview(p) {
  const ups = (p.updates || []).filter((u) => C(u.id) && (u.canHelp || u.interests || u.seeks));
  const favs = (p.favors || []).filter((f) => C(f.contactId) && f.desc);
  const sec = (title, arr, fn) => (arr.length ? `<label>${title}</label>${arr.map(fn).join('')}` : '');
  return `<div class="card col" id="pv"><div class="b">Esto entendí — revisá y guardá</div>
  <label for="p-date">Fecha</label><input id="p-date" type="date" value="${esc(p.date || today())}">
  <label for="p-sum">Resumen</label><textarea id="p-sum" style="min-height:60px">${esc(p.summary || '')}</textarea>
  <label for="p-pend">Pendiente</label><input id="p-pend" value="${esc(p.pending || '')}">
  ${sec('Contactos de tu red', (p.existingIds || []).filter(C), (id) => `<label class="check"><input type="checkbox" class="p-ex" value="${id}" checked>${esc(cname(id))}</label>`)}
  ${sec('Contactos nuevos', p.newContacts || [], (n, i) => `<label class="check"><input type="checkbox" class="p-new" value="${i}" checked><span>${esc(n.name)}<span class="tiny muted"> ${esc((n.rubros || []).map((r) => r.name + (r.role ? ' (' + r.role + ')' : '')).join(', '))}${n.canHelp ? ' · ofrece ' + esc(n.canHelp) : ''}${n.seeks ? ' · busca ' + esc(n.seeks) : ''}${n.interests ? ' · le interesa ' + esc(n.interests) : ''}${n.introducedById && C(n.introducedById) ? ' · vía ' + esc(cname(n.introducedById)) : ''}</span></span></label>`)}
  ${sec('Datos nuevos', ups, (u, i) => `<label class="check"><input type="checkbox" class="p-up" value="${i}" checked><span>${esc(cname(u.id))}<span class="tiny muted">${u.canHelp ? ' · ofrece ' + esc(u.canHelp) : ''}${u.seeks ? ' · busca ' + esc(u.seeks) : ''}${u.interests ? ' · le interesa ' + esc(u.interests) : ''}</span></span></label>`)}
  ${sec('Pedidos', p.requests || [], (r, i) => `<label class="check"><input type="checkbox" class="p-req" value="${i}" checked><span>${esc(r.fromId && C(r.fromId) ? cname(r.fromId) : r.fromNewName || 'Vos')}: ${esc(r.need)}</span></label>`)}
  ${sec('Favores', favs, (f, i) => `<label class="check"><input type="checkbox" class="p-fav" value="${i}" checked><span>${f.dir === 'di' ? 'Le diste a' : 'Te dio'} ${esc(cname(f.contactId))}: ${esc(f.desc)}</span></label>`)}
  ${sec('Ideas', p.ideas || [], (x, i) => `<label class="check"><input type="checkbox" class="p-idea" value="${i}" checked><span>${esc(x.title)}<span class="tiny muted"> · falta: ${esc((x.needs || []).join(', '))}</span></span></label>`)}
  <label class="check"><input type="checkbox" id="p-know" ${p.togetherKnow ? 'checked' : ''}>Se conocen entre sí</label>
  <div class="row"><button class="btn grow" data-act="parsecancel">Descartar</button><button class="btn primary grow" data-act="parsesave">Guardar todo</button></div></div>`;
}

// ---------------- BANDEJA ----------------
function vInbox() {
  const it = S.data.inboxs.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  let b = header('Para registrar') + `<p class="sub">Reuniones del calendario y chats que compartiste. Registrarlas te lleva 10 segundos.</p>`;
  b += it.length ? it.map((x) => x.type === 'calendar'
    ? `<div class="card col"><div class="row" style="justify-content:space-between"><div class="b">¿Cómo te fue en "${esc(x.title)}"?</div><span class="tiny muted">${fmtDate(x.date)}</span></div>${(x.contactIds || []).length ? `<div class="tags">${x.contactIds.filter(C).map((id) => `<span class="person">${av(C(id), 'sm')}${esc(cname(id))}</span>`).join('')}</div>` : ''}${x.attendees?.length ? `<div class="tiny muted">Invitados: ${esc(x.attendees.join(', '))}</div>` : ''}<div class="row"><button class="btn sm primary grow" data-act="inboxopen" data-id="${x.id}">Registrar</button><button class="btn sm" data-act="inboxdel" data-id="${x.id}">No importa</button></div></div>`
    : `<div class="card col"><div class="row" style="justify-content:space-between"><div class="b">Chat compartido</div><span class="tiny muted">${fmtDate(x.date)}</span></div><div class="small" style="color:var(--tx2);white-space:pre-wrap;max-height:90px;overflow:hidden">${esc(String(x.text || '').slice(0, 300))}</div><div class="row"><button class="btn sm primary grow" data-act="inboxopen" data-id="${x.id}">Procesar</button><button class="btn sm" data-act="inboxdel" data-id="${x.id}">Borrar</button></div></div>`).join('')
    : `<div class="empty">Nada pendiente. Conectá tu calendario en Resumen, o compartí un chat de WhatsApp a la app (Exportar chat → Red).</div>`;
  return shell(b, 'form');
}
function openInbox(it) {
  S.parsed = null;
  if (it.type === 'calendar') { S.prefill = { inboxId: it.id, date: it.date, ids: it.contactIds || [], title: it.title, attendees: it.attendees }; const extra = (it.attendees || []).filter((n) => !norm(it.title).includes(norm(n))); S.voiceText = `${it.title}${extra.length ? ' con ' + extra.join(', ') : ''}. `; }
  else { S.prefill = { inboxId: it.id, date: it.date }; S.voiceText = it.text || ''; }
  history.replaceState(null, '', '#/encuentro'); render();
}
async function consumePrefill() { const id = S.prefill?.inboxId; S.prefill = null; if (id) { await del('inbox', id).catch(() => {}); S.data.inboxs = S.data.inboxs.filter((x) => x.id !== id); } }

// ---------------- IMPORTAR ----------------
function vImport() {
  const L = S.importList; const picker = 'contacts' in navigator && 'select' in navigator.contacts;
  let b = header('Importar contactos') + `<p class="sub">Traé tu agenda y después completá a los importantes. Los que parezcan repetidos quedan destildados.</p>
  <div class="card col"><label class="btn primary full" style="margin:0;color:var(--on-tx)">Elegir archivo .vcf o .csv<input id="imp-file" type="file" accept=".vcf,.vcard,.csv,text/vcard,text/x-vcard,text/csv" class="hidden"></label>
  ${picker ? '<button class="btn full" data-act="imppick">Elegir de la agenda del teléfono</button>' : ''}
  <div class="tiny muted" style="line-height:1.5"><b>Google:</b> contacts.google.com → Exportar → vCard o CSV de Google.<br><b>iPhone:</b> icloud.com/contacts → seleccioná todos → Exportar vCard.<br><b>Outlook / LinkedIn:</b> exportá a CSV.</div></div>`;
  if (L) {
    const n = L.filter((x) => x.on).length;
    b += `<div class="sec-row"><div class="section">${L.length} encontrados · ${n} para importar</div><button class="btn sm" data-act="impall">${n === L.length ? 'Ninguno' : 'Todos'}</button></div>
    <div class="card"><div class="grid2"><div><label for="imp-close" style="margin-top:0">Cercanía</label><select id="imp-close">${CLOSE.map((l, i) => `<option value="${i + 1}" ${i === 1 ? 'selected' : ''}>${l}</option>`).join('')}</select></div><div><label for="imp-tag" style="margin-top:0">Agregar a la lista</label><input id="imp-tag" placeholder="importados" value="importados"></div></div></div>
    <div class="list-check" style="max-height:none">${L.map((x, i) => `<label class="check"><input type="checkbox" class="imp-on" data-i="${i}" ${x.on ? 'checked' : ''}><span class="grow">${esc(x.name)}<span class="tiny muted"> ${esc([x.rubros?.[0] ? x.rubros[0].name + (x.rubros[0].role ? ' · ' + x.rubros[0].role : '') : '', x.methods.slice(0, 2).map((m) => m.value).join(' · ')].filter(Boolean).join(' · '))}</span>${x.dup ? `<br><span class="tiny" style="color:var(--amber)">Ya está: ${esc(x.dup)}</span>` : ''}</span></label>`).join('')}</div>
    <button class="btn primary full" style="margin-top:12px" data-act="impsave" ${n ? '' : 'disabled'}>Importar ${n} contacto${n === 1 ? '' : 's'}</button>`;
  }
  return shell(b, 'form');
}
function setImport(list) {
  const dup = new Map(K.findDuplicates(S.data.contacts, list).map(([c, x]) => [c, x.name]));
  const seen = new Set();
  S.importList = list.filter((c) => c.name).map((c) => { const k = norm(c.name); const rep = seen.has(k); seen.add(k); return { ...c, dup: dup.get(c) || (rep ? 'repetido en el archivo' : null), on: !dup.get(c) && !rep }; });
  if (!S.importList.length) toast('No encontré contactos en ese archivo');
  render();
}

// ---------------- DUPLICADOS ----------------
const dupPairs = () => { const no = new Set(S.data.settings?.notDup || []); return K.findDuplicates(S.data.contacts).filter(([a, b]) => !no.has(pairKey(a.id, b.id))); };
function vDupes() {
  const P = dupPairs();
  let b = header('Posibles duplicados') + `<p class="sub">Al unir, se suman rubros, medios de contacto, notas, vínculos, encuentros, favores e intros en el que elijas.</p>`;
  const sum = (c) => esc([rubrosOf(c).map((r) => r.name).join(', '), K.methodsOf(c).slice(0, 2).map((m) => m.value).join(' · '), lastContact(c.id) ? 'visto ' + fmtDate(lastContact(c.id)) : ''].filter(Boolean).join(' · ') || 'Sin datos');
  b += P.length ? P.map(([a, c, why]) => `<div class="card col"><div class="tiny" style="color:var(--amber)">${esc(why)}</div>
    ${[a, c].map((x) => `<div class="row">${av(x, 'sm')}<div class="grow"><div class="small b clickable" data-go="contacto/${x.id}">${esc(x.name)}</div><div class="tiny muted">${sum(x)}</div></div></div>`).join('')}
    <div class="grid2"><button class="btn sm" data-act="merge" data-keep="${a.id}" data-drop="${c.id}">Quedarme con ${esc(firstName(a.name))}</button><button class="btn sm" data-act="merge" data-keep="${c.id}" data-drop="${a.id}">Quedarme con ${esc(firstName(c.name))}</button></div>
    <button class="btn sm" data-act="notdup" data-a="${a.id}" data-b="${c.id}">No son la misma persona</button></div>`).join('') : `<div class="empty">No encontré duplicados.</div>`;
  return shell(b, 'form');
}

// ---------------- RESUMEN Y AJUSTES ----------------
function vResumen() {
  const dg = S.data.digest; const st = S.data.settings || {};
  const pushOk = 'serviceWorker' in navigator && 'PushManager' in window;
  let b = header('Resumen y ajustes');
  b += `<div class="section">Tu semana</div>`;
  if (dg) {
    b += `<div class="card col"><div class="small" style="line-height:1.5;color:var(--tx2);white-space:pre-wrap">${esc(dg.text)}</div><div class="tiny muted">Actualizado ${fmtDate(String(dg.at).slice(0, 10))}</div></div>`;
    b += (dg.items || []).map((x) => { const act = x.kind === 'intro' ? `data-act="intro" data-a="${x.a}" data-b="${x.b}" data-t="${x.type || 'negocio'}" data-why="${esc(x.text)}"` : x.kind === 'cooling' || x.kind === 'birthday' ? `data-go="contacto/${x.id}"` : x.kind === 'inbox' ? 'data-go="bandeja"' : 'data-go="conectar"'; const col = { intro: 'var(--amber)', request: 'var(--teal)', cooling: 'var(--red)', outcome: 'var(--green)', inbox: 'var(--violet)', birthday: 'var(--pink)' }[x.kind]; return `<div class="card row clickable" ${act}><span class="dot" style="background:${col}"></span><span class="grow small">${esc(x.text)}</span><span class="muted">→</span></div>`; }).join('');
  } else b += `<div class="empty">Todavía no hay resumen. Se genera solo los lunes a las 9, o tocá el botón.</div>`;
  b += `<button class="btn full" data-act="digest">${S.ai ? I.spark + ' ' : ''}Generar resumen ahora</button>`;
  b += `<div class="section">Notificaciones</div><div class="card col"><div class="small muted">Resumen de los lunes y avisos de "¿cómo te fue?" después de cada reunión. En iPhone, primero agregá la app a la pantalla de inicio.</div>${pushOk ? `<div class="row"><button class="btn primary grow" data-act="pushon">Activar</button><button class="btn grow" data-act="pushtest">Probar</button></div>` : '<div class="small" style="color:var(--amber)">Este navegador no soporta notificaciones.</div>'}</div>`;
  b += `<div class="section">Calendario</div><div class="card col">${st.icsEnv ? '<div class="small">Conectado por variable de entorno.</div>' : `<div class="small muted">Google Calendar → Configuración → tu calendario → "Dirección secreta en formato iCal". Pegala acá. Cada 30 minutos reviso las reuniones que terminaron y te pregunto cómo fueron.</div><input id="s-ics" placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" value="${esc(st.icsUrl || '')}"><button class="btn" data-act="saveics">Guardar</button>`}<button class="btn" data-act="calsync">Sincronizar ahora</button></div>`;
  if (S.ai) b += `<div class="section">Inteligencia</div><div class="card col"><label for="s-about" style="margin-top:0">Sobre vos (Claude lo usa para pensar conexiones e ideas)</label><textarea id="s-about" placeholder="A qué te dedicás, qué proyectos tenés, qué tipo de gente querés conocer…">${esc(st.about || '')}</textarea><button class="btn" data-act="saveabout">Guardar</button><button class="btn primary" data-act="aianalyze">${I.spark} Analizar toda la red</button><div class="tiny muted">Normaliza qué ofrece, qué busca y qué le interesa a cada uno, y propone intros, ideas y huecos. Se actualiza solo cada semana.</div></div>`;
  const dupes = dupPairs().length;
  b += `<div class="section">Tus datos</div><div class="card col"><button class="btn" data-go="importar">Importar contactos (vCard, CSV${'contacts' in navigator ? ', agenda' : ''})</button><button class="btn" data-go="duplicados">Revisar duplicados${dupes ? ` · ${dupes}` : ''}</button><a class="btn" href="/api/export" download>Descargar backup (JSON)</a><div class="tiny muted">El backup incluye contactos, vínculos, encuentros, pedidos, ideas, intros y favores.</div></div>`;
  { const opts = [2, 3, 4].map((n) => [n, S.data.contacts.filter((c) => isBridge(c, n)).length]);
    b += `<div class="section">Mapa</div><div class="card col"><div class="small">Quién cuenta como <b>puente</b>: alguien que conoce gente de…</div><div class="seg" style="grid-template-columns:repeat(3,1fr)" role="group" aria-label="Mínimo de grupos para ser puente">${opts.map(([n, k]) => `<button style="height:auto;padding:7px 4px;line-height:1.3" class="${bridgeMin() === n ? 'on' : ''}" data-act="bridgemin" data-v="${n}" aria-pressed="${bridgeMin() === n}">${n}+ grupos<br><span style="font-weight:400">${k} persona${k === 1 ? '' : 's'}</span></button>`).join('')}</div><div class="tiny muted">Cambia el número de "Puentes", el filtro Puentes y el anillo que marca a los puentes en el mapa.</div></div>`; }
  b += `<div class="section">Apariencia</div><div class="segtoggle" style="grid-template-columns:1fr 1fr 1fr">${[['auto', 'Automático'], ['light', 'Claro'], ['dark', 'Oscuro']].map(([k, l]) => `<button class="${theme() === k ? 'on' : ''}" data-act="theme" data-v="${k}">${l}</button>`).join('')}</div>`;
  b += installCard();
  b += `<div class="section">Cuenta</div><button class="btn full" data-act="logout">Cerrar sesión</button>`;
  return shell(b, 'form');
}

function renderLogin() {
  S.authed = false;
  $app.innerHTML = `<div class="login"><div class="eyebrow">Red</div><h1>Entrar</h1><p class="sub">Tu red de contactos para conectar gente.</p><form id="flogin"><input id="pw" type="password" placeholder="Contraseña" autocomplete="current-password" autofocus><button class="btn primary full" style="margin-top:12px">Entrar</button></form></div>`;
}

// ---------------- sheets ----------------
function openSheet(html) {
  $sheet.innerHTML = `<div class="panel" role="dialog" aria-modal="true"><div class="handle"></div>${html}</div>`; $sheet.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  const f = $sheet.querySelector('input:not([type=checkbox]):not([type=date]),textarea'); if (f && matchMedia('(pointer:fine)').matches) f.focus();
}
function closeSheet() { $sheet.classList.add('hidden'); $sheet.innerHTML = ''; document.body.style.overflow = ''; }
// Teclado: Esc cierra, "/" busca, "n" agrega (fuera de campos de texto)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$sheet.classList.contains('hidden')) { closeSheet(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
  if (e.key === '/') { e.preventDefault(); go('buscar'); }
  else if ((e.key === 'n' || e.key === 'N') && document.querySelector('.fab')) { e.preventDefault(); sheetFab(); }
});
// Formulario de contacto con cambios sin guardar
document.addEventListener('input', (e) => { if (e.target.closest('#fc')) S.dirty = true; });
document.addEventListener('change', (e) => {
  if (e.target.classList.contains('imp-on')) { S.importList[+e.target.dataset.i].on = e.target.checked; const n = S.importList.filter((x) => x.on).length; const bt = document.querySelector('[data-act=impsave]'); bt.textContent = `Importar ${n} contacto${n === 1 ? '' : 's'}`; bt.disabled = !n; return; }
  if (e.target.id === 'imp-file' && e.target.files[0]) { const f = e.target.files[0]; f.text().then((t) => setImport(/^\s*BEGIN:VCARD/i.test(t) || /\.vcf$|\.vcard$/i.test(f.name) ? K.parseVcf(t) : K.parseCsv(t))).catch(() => toast('No pude leer el archivo')); return; }
  if (e.target.id === 'so') { S.searchO = e.target.value; drawResults(); }
  if (e.target.classList.contains('m-t')) { const m = K.METHODS[e.target.value]; const inp = e.target.parentNode.querySelector('.m-v'); inp.placeholder = m.ph; inp.type = m.input === 'email' ? 'email' : 'text'; inp.inputMode = m.input === 'tel' ? 'tel' : m.input === 'email' ? 'email' : m.input === 'url' ? 'url' : 'text'; S.dirty = true; }
});
window.addEventListener('beforeunload', (e) => { if (S.dirty) e.preventDefault(); });
$sheet.addEventListener('click', (e) => { if (e.target === $sheet) closeSheet(); });
const contactOptions = (sel, excl) => S.data.contacts.filter((c) => c.id !== excl).sort((a, b) => a.name.localeCompare(b.name)).map((c) => `<option value="${c.id}" ${+sel === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('');

function sheetFab() {
  openSheet(`<h2>Agregar</h2><div class="col"><button class="btn primary full" data-act="s-newcontact">Nuevo contacto</button><button class="btn full" data-act="s-encuentro">Registrar encuentro${S.ai ? ' (con voz)' : ''}</button><button class="btn full" data-act="newreq">Nuevo pedido</button><button class="btn full" data-act="newidea">Nueva idea</button><button class="btn full" data-act="close">Cancelar</button></div>`);
}
function sheetReq() {
  openSheet(`<h2>Nuevo pedido</h2><form id="freq"><label for="r-from">¿Quién lo necesita?</label><select id="r-from"><option value="">Vos</option>${contactOptions()}</select>
  <label for="r-need">¿Qué necesita?</label><input id="r-need" required placeholder="pediatra en Núñez, contador que sepa cripto…">
  <div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">Cancelar</button><button type="submit" class="btn primary grow">Guardar</button></div></form>`);
}
function sheetIdea(id) {
  const i = id ? S.data.ideas.find((x) => x.id === id) : { needs: [] };
  openSheet(`<h2>${id ? 'Editar idea' : 'Nueva idea'}</h2><form id="fidea" data-id="${id || ''}"><label for="i-t">Idea</label><input id="i-t" required value="${esc(i.title || '')}" placeholder="Omakase de 13 cubiertos">
  <label for="i-needs">Qué hace falta (separado por comas)</label><input id="i-needs" value="${esc((i.needs || []).map((n) => n.label).join(', '))}" placeholder="inversor, arquitecto, proveedor de pescado">
  <label for="i-from">¿Te la pasó alguien?</label><select id="i-from"><option value="">Es mía</option>${contactOptions(i.fromId)}</select>
  <label for="i-notes">Notas</label><textarea id="i-notes" style="min-height:60px">${esc(i.notes || '')}</textarea>
  <div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">Cancelar</button><button type="submit" class="btn primary grow">Guardar</button></div></form>`);
}
function sheetRel(id) {
  openSheet(`<h2>¿A quién conoce ${esc(firstName(cname(id)))}?</h2><form id="frel" data-id="${id}"><select id="rel-b">${contactOptions(null, id)}</select>
  <div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">Cancelar</button><button type="submit" class="btn primary grow">Agregar vínculo</button></div></form>`);
}
function sheetFavor(id) {
  openSheet(`<h2>Favor con ${esc(firstName(cname(id)))}</h2><form id="ffav" data-id="${id}"><div class="seg" style="grid-template-columns:1fr 1fr" id="fav-dir"><button type="button" class="on" data-act="pickdir" data-v="di">Le di</button><button type="button" data-act="pickdir" data-v="recibi">Me dio</button></div>
  <label for="fav-d">Qué</label><input id="fav-d" required placeholder="Me pasó el contacto del arquitecto"><label for="fav-date">Cuándo</label><input id="fav-date" type="date" value="${today()}">
  <div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">Cancelar</button><button type="submit" class="btn primary grow">Guardar</button></div></form>`);
}
function sheetIntro(d) {
  const a = C(+d.a), b = C(+d.b); if (!a || !b) return;
  const why = d.why ? ` (${String(d.why).replace(/\.$/, '')})` : '';
  const msg = (x, y) => `Hola ${firstName(x.name)}! Te quiero presentar a ${y.name}${why}. Creo que les puede servir conocerse. ¿Te parece si los conecto?`;
  openSheet(`<h2>${esc(a.name)} × ${esc(b.name)}</h2><p class="sub">Doble opt-in: primero preguntale a cada uno si quiere.</p>
  <label for="ia-a">Para ${esc(firstName(a.name))}</label><textarea id="ia-a" style="min-height:70px">${esc(msg(a, b))}</textarea><button class="btn sm" style="margin-top:6px" data-act="wa" data-c="${a.id}" data-src="ia-a">Enviar por WhatsApp</button>
  <label for="ia-b">Para ${esc(firstName(b.name))}</label><textarea id="ia-b" style="min-height:70px">${esc(msg(b, a))}</textarea><button class="btn sm" style="margin-top:6px" data-act="wa" data-c="${b.id}" data-src="ia-b">Enviar por WhatsApp</button>
  <label for="ia-g">Para el grupo (cuando los dos digan que sí)</label><textarea id="ia-g" style="min-height:60px">${esc(`${firstName(a.name)}, te presento a ${b.name}. ${firstName(b.name)}, ${a.name}.${why ? ' Los conecto' + why + '.' : ''} ¡Los dejo charlar!`)}</textarea><button class="btn sm" style="margin-top:6px" data-act="wa" data-c="" data-src="ia-g">Copiar / compartir</button>
  <div class="col" style="margin-top:14px">${S.ai ? `<button class="btn full" data-act="introai" data-a="${a.id}" data-b="${b.id}" data-why="${esc(d.why || '')}">${I.spark} Redactar con Claude</button>` : ''}
  <button class="btn primary full" data-act="introsave" data-a="${a.id}" data-b="${b.id}" data-t="${esc(d.t || 'negocio')}" data-why="${esc(d.why || '')}" data-req="${esc(d.req || '')}">Marcar intro como hecha</button><button class="btn full" data-act="close">Cancelar</button></div>`);
}

// Excusa para retomar contacto: plantilla al instante, Claude la mejora si está disponible
function reconnectTemplate(c) {
  const fn = firstName(c.name);
  const last = S.data.interactions.filter((i) => (i.contactIds || []).includes(c.id)).sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0];
  const bd = K.upcomingBirthdays([c], today(), 7)[0];
  const helper = c.seeks ? whoSolves(c.seeks, c.id)[0] : null;
  if (bd) return [bd.inDays === 0 ? 'Hoy es su cumpleaños.' : `Cumple en ${bd.inDays} días.`, bd.inDays === 0 ? `¡Feliz cumple, ${fn}! Que sea un gran año. ¿Cuándo nos vemos para festejar?` : `Hola ${fn}! Se viene tu cumple, ¿cómo andás? Tenemos que vernos.`];
  if (helper) return [`Busca ${c.seeks} y ${helper.c.name} lo puede ayudar.`, `Hola ${fn}! Me acordé de vos: ¿seguís buscando ${c.seeks}? Conozco a ${helper.c.name}, que te puede servir. Si querés los conecto.`];
  if (last?.pending) return ['Quedó algo pendiente la última vez.', `Hola ${fn}! ¿Cómo quedó lo de ${last.pending}? Me quedé pensando. ¿Un café esta semana?`];
  if (c.seeks) return [`Busca ${c.seeks}.`, `Hola ${fn}! ¿Cómo va lo de ${c.seeks}? Contame si te puedo dar una mano con algo.`];
  return ['Hace rato que no hablan.', `Hola ${fn}! Hace mil que no hablamos, ¿cómo andás? ¿Un café la semana que viene?`];
}
function sheetReconnect(id) {
  const c = C(id); if (!c) return; const [why, msg] = reconnectTemplate(c);
  const lc = lastContact(id);
  openSheet(`<h2>Escribirle a ${esc(firstName(c.name))}</h2><p class="sub">${lc ? `Última vez: hace ${daysSince(lc)} días. ` : ''}<span id="rc-why">${esc(why)}</span></p>
  <textarea id="rc-msg" style="min-height:90px">${esc(msg)}</textarea>
  <div class="col" style="margin-top:10px">${S.ai ? `<button class="btn full" data-act="rcai" data-id="${id}">${I.spark} Redactar con Claude</button>` : ''}
  <button class="btn amber full" data-act="wa" data-c="${id}" data-src="rc-msg">Enviar por WhatsApp</button>
  <button class="btn full" data-act="rcdone" data-id="${id}">Ya le escribí: registrar</button><button class="btn full" data-act="close">Cancelar</button></div>`);
}

// ---------------- voz ----------------
let rec = null;
function toggleMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = document.getElementById('micbtn'); const ta = document.getElementById('voice');
  if (!SR) { toast('Tu navegador no dicta: usá el micrófono del teclado'); ta.focus(); return; }
  if (rec) { rec.stop(); return; }
  rec = new SR(); rec.lang = 'es-AR'; rec.continuous = true; rec.interimResults = true;
  const base = ta.value ? ta.value.trim() + ' ' : '';
  rec.onresult = (e) => { let t = ''; for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript; ta.value = base + t; };
  rec.onend = () => { rec = null; btn.classList.remove('on'); btn.querySelector('span').textContent = 'Dictar'; };
  rec.onerror = () => toast('No pude usar el micrófono');
  rec.start(); btn.classList.add('on'); btn.querySelector('span').textContent = 'Parar';
}

// ---------------- push ----------------
async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('No soportado en este navegador');
  const perm = await Notification.requestPermission(); if (perm !== 'granted') throw new Error('Permiso denegado');
  const reg = await navigator.serviceWorker.ready; const { key } = await api('GET', '/api/push/key');
  const pad = '='.repeat((4 - (key.length % 4)) % 4); const raw = atob((key + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) });
  await api('POST', '/api/push/subscribe', sub.toJSON()); toast('Notificaciones activadas');
}

// ---------------- acciones ----------------
// Vínculos en un solo pedido al servidor (antes era uno por par)
async function ensureRelations(pairs, source) {
  const have = new Set(S.data.relations.map((r) => pairKey(r.a, r.b)));
  const todo = []; pairs.forEach(([a, b]) => { if (!a || !b || +a === +b) return; const k = pairKey(a, b); if (have.has(k)) return; have.add(k); todo.push([+a, +b]); });
  if (!todo.length) return;
  const r = await api('POST', '/api/relations/bulk', { pairs: todo, source }); S.data.relations.push(...(r.created || [])); invalidate();
}
const allPairs = (ids) => { const out = []; for (let x = 0; x < ids.length; x++) for (let y = x + 1; y < ids.length; y++) out.push([ids[x], ids[y]]); return out; };
const ensureRelation = (a, b, source) => ensureRelations([[a, b]], source);
function appendText(old, add) { if (!add) return old || ''; if (!old) return add; return norm(old).includes(norm(add)) ? old : old + ', ' + add; }
// Estado de carga: spinner sin que el botón cambie de tamaño; las llamadas a Claude dicen "Pensando…"
async function busy(btn, fn) {
  const t = btn?.innerHTML;
  if (btn) {
    const ai = btn.innerHTML.includes('<svg') && /IA|Claude|Brief|Generar|Actualizar|Analizar/.test(btn.textContent);
    btn.style.minWidth = btn.offsetWidth + 'px'; btn.disabled = true; btn.setAttribute('aria-busy', 'true');
    btn.innerHTML = `<span class="spin"></span>${ai ? 'Pensando…' : ''}`;
  }
  try { await fn(); } catch (e) { toast(e.message); }
  finally { if (btn && document.body.contains(btn)) { btn.disabled = false; btn.removeAttribute('aria-busy'); btn.style.minWidth = ''; btn.innerHTML = t; } }
}
function readTableOpts() {
  const o = S.tableOpts || { rubros: [], tags: [] };
  return { size: Math.max(3, Math.min(20, +document.getElementById('m-size').value || 8)), minClose: +document.getElementById('m-close').value || 1, occasion: document.getElementById('m-occ').value.trim(), rubros: o.rubros || [], tags: o.tags || [], anchors: [...document.getElementById('m-anch').selectedOptions].map((x) => +x.value) };
}
function reachTargets(q) {
  const exact = S.data.contacts.find((c) => norm(c.name) === norm(q)); if (exact) return [exact.id];
  const t = tokens(q); if (!t.size) return [];
  return S.data.contacts.map((c) => ({ c, s: overlap(t, tokens(c.name + ' ' + rubrosOf(c).map((r) => r.name + ' ' + r.role).join(' ') + ' ' + offersText(c) + ' ' + (c.ai?.sectors || []).join(' ') + ' ' + (c.notes || ''))).length })).filter((x) => x.s).sort((a, b) => b.s - a.s).slice(0, 4).map((x) => x.c.id);
}

document.addEventListener('click', async (e) => {
  const nd = e.target.closest('[data-nid]');
  if (nd && !nd.closest('#gsvg')) { go(nd.dataset.go || 'mundo/' + nd.dataset.nid); return; }
  const el0 = e.target.closest('[data-act],[data-go]'); if (!el0) return;
  if (el0.dataset.go && !el0.dataset.act) { e.preventDefault(); closeSheet(); go(el0.dataset.go); if (el0.dataset.focus) setTimeout(() => { const f = el0.dataset.focus === 'methods' ? document.querySelector('#methods .m-v') : document.getElementById(el0.dataset.focus); if (f) { f.focus(); f.scrollIntoView({ block: 'center' }); } }); return; }
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act, d = el.dataset;
  if (el.tagName === 'BUTTON' && el.type !== 'submit') e.preventDefault();
  switch (a) {
    case 'fab': return sheetFab();
    case 'close': return closeSheet();
    case 'back': if (S.dirty && !confirm('Tenés cambios sin guardar. ¿Salir igual?')) return; S.dirty = false; return history.length > 1 ? history.back() : go('red');
    case 's-newcontact': closeSheet(); return go('editar/nuevo');
    case 's-encuentro': closeSheet(); S.prefill = null; return go('encuentro');
    case 'impall': { const all = S.importList.every((x) => x.on); S.importList.forEach((x) => (x.on = !all)); return render(); }
    case 'ideamap': {
      let f;
      if (d.ai != null && d.ai !== '') { const x = S.data.aiMatch.ideas[+d.ai]; f = { title: x.title, items: (x.people || []).filter((p) => C(p.id)).map((p) => ({ label: p.role || '', id: +p.id })) }; }
      else { const idea = S.data.ideas.find((x) => x.id === +d.id); f = { title: idea.title, items: (idea.needs || []).map((n) => { const m = n.contactId && C(n.contactId) ? { c: C(n.contactId) } : whoSolves(n.label, idea.fromId)[0]; return { label: n.label, id: m ? m.c.id : null }; }) }; if (idea.fromId && C(idea.fromId)) f.items.unshift({ label: 'te la pasó', id: idea.fromId }); }
      S.ideaFocus = f; S.mapFilter = null; S.lens = 'todo'; S.timeIdx = null; G.sel = null; if (mapMode() === 'grupos') S.mapMode = 'anillos'; return go('red');
    }
    case 'theme': LS.set('red.theme', d.v); applyTheme(); return setTimeout(render, 30);
    case 'install': installEvt?.prompt(); installEvt?.userChoice.finally(() => { installEvt = null; render(); }); return;
    case 'ideaclose': S.ideaFocus = null; return render();
    case 'searchf': S.searchF = d.v; document.querySelectorAll('[data-act=searchf]').forEach((b) => b.classList.toggle('on', b === el)); return drawResults();
    case 'newfromsearch': S.newName = S.searchQ; return go('editar/nuevo');
    case 'mapf': S.mapFilter = d.v || null; S.lens = 'todo'; if (mapMode() === 'grupos') S.mapMode = 'anillos'; return render();
    case 'mapmode': stopPlay(); S.mapMode = d.v; G.sel = null; return render();
    case 'lens': S.lens = d.v; S.mapFilter = null; return render();
    case 'colorby': S.colorBy = d.v; return render();
    case 'gofrios': S.searchQ = ''; S.searchF = 'frios'; return go('buscar');
    case 'timeplay': return togglePlay();
    case 'mapfs': { const w = document.getElementById('mapwrap'); const fs = w.classList.toggle('fs'); el.setAttribute('aria-label', fs ? 'Salir de pantalla completa' : 'Pantalla completa'); document.body.style.overflow = fs ? 'hidden' : ''; return; }
    case 'gsort': S.groupSort = d.v; return render();
    case 'grouplist': S.searchQ = ['Otros', 'Sin rubro'].includes(d.v) ? '' : d.v; S.searchF = 'todos'; return go('buscar');
    case 'connf': S.connFilter = d.v; return render();
    case 'newreq': return sheetReq();
    case 'newidea': return sheetIdea();
    case 'editidea': return sheetIdea(+d.id);
    case 'addrel': return sheetRel(+d.id);
    case 'addfavor': return sheetFavor(+d.id);
    case 'intro': return sheetIntro(d);
    case 'reconnect': return sheetReconnect(+d.id);
    case 'mic': return toggleMic();
    case 'addrub': S.dirty = true; document.getElementById('rubs').insertAdjacentHTML('beforeend', rubroRow()); return;
    case 'addmethod': S.dirty = true; document.getElementById('methods').insertAdjacentHTML('beforeend', methodRow()); document.querySelector('#methods .m-row:last-child .m-t').focus(); return;
    case 'rmmethod': S.dirty = true; el.closest('.m-row').remove(); return;
    case 'picktag': { S.dirty = true; const inp = document.getElementById('f-tags'); const ts = inp.value.split(',').map((t) => t.trim()).filter(Boolean); const i = ts.indexOf(d.v); i < 0 ? ts.push(d.v) : ts.splice(i, 1); inp.value = ts.join(', '); el.classList.toggle('on', i < 0); return; }
    case 'tagsearch': S.searchQ = ''; S.searchF = 'tag:' + d.v; return go('buscar');
    case 'copy': navigator.clipboard?.writeText(d.v).then(() => toast('Copiado'), () => toast(d.v)); return;
    case 'rmrub': S.dirty = true; el.closest('.rub-row').remove(); return;
    case 'pickclose': S.dirty = true; document.querySelectorAll('#f-close button').forEach((b) => b.classList.toggle('on', b === el)); return;
    case 'pickdir': document.querySelectorAll('#fav-dir button').forEach((b) => b.classList.toggle('on', b === el)); return;
    case 'mtag': { S.tableOpts = readTableOpts(); const r = S.tableOpts.tags; const i = r.indexOf(d.v); i < 0 ? r.push(d.v) : r.splice(i, 1); el.classList.toggle('on'); return; }
    case 'mrub': { S.tableOpts = readTableOpts(); const r = S.tableOpts.rubros; const i = r.indexOf(d.v); i < 0 ? r.push(d.v) : r.splice(i, 1); el.classList.toggle('on'); return; }
    case 'mbuild': S.tableOpts = readTableOpts(); S.table = buildTable(S.tableOpts); S.tableAi = null; render(); setTimeout(() => document.querySelector('.section:last-of-type')?.scrollIntoView({ block: 'start' })); return;
    case 'mlog': S.prefill = { ids: S.table.ids, title: S.tableOpts.occasion || 'Mesa', date: today() }; S.voiceText = ''; return go('encuentro');
    case 'lgo': { const q = document.getElementById('l-q').value.trim(); if (!q) return; S.reach = { q, targets: reachTargets(q) }; return render(); }
    case 'reachme': S.reach = { q: cname(d.id), targets: [+d.id] }; return go('llegar');
    case 'inboxopen': return openInbox(S.data.inboxs.find((x) => x.id === +d.id));
    case 'wa': {
      const text = document.getElementById(d.src).value; const c = C(d.c);
      if (!d.c && navigator.share) { navigator.share({ text }).catch(() => {}); return; }
      if (!d.c) { navigator.clipboard?.writeText(text); toast('Copiado'); return; }
      window.open(c?.phone ? `https://wa.me/${c.phone.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener'); return;
    }
  }
  await busy(el, async () => {
    switch (a) {
      case 'setclose': { const c = C(+d.id); Object.assign(c, await save('contact', { ...c, closeness: +d.v })); render(); break; }
      case 'quicklog': { const it = await save('interaction', { date: today(), contactIds: [+d.id], summary: 'Contacto', pending: '' }); S.data.interactions.push(it); render(); toast('Contacto registrado hoy', { fn: async () => { await del('interaction', it.id); S.data.interactions = S.data.interactions.filter((x) => x.id !== it.id); render(); } }); break; }
      case 'delcontact': if (!confirm('¿Borrar este contacto, sus vínculos y favores?')) return; await del('contact', +d.id); await reload(); go('red'); break;
      case 'reqdone': { const r = S.data.requests.find((x) => x.id === +d.id); const prev = r.status; Object.assign(r, await save('request', { ...r, status: 'resuelto' })); render(); toast('Pedido resuelto', { fn: async () => { Object.assign(r, await save('request', { ...r, status: prev || 'abierto' })); render(); } }); break; }
      case 'reqdel': { const r = S.data.requests.find((x) => x.id === +d.id); await del('request', +d.id); S.data.requests = S.data.requests.filter((x) => x.id !== +d.id); render(); toast('Pedido borrado', { fn: async () => { S.data.requests.push(await save('request', strip(r))); render(); } }); break; }
      case 'delidea': if (!confirm('¿Borrar la idea?')) return; await del('idea', +d.id); S.data.ideas = S.data.ideas.filter((x) => x.id !== +d.id); render(); break;
      case 'delfavor': { const f = S.data.favors.find((x) => x.id === +d.id); await del('favor', +d.id); S.data.favors = S.data.favors.filter((x) => x.id !== +d.id); render(); toast('Favor borrado', { fn: async () => { S.data.favors.push(await save('favor', strip(f))); render(); } }); break; }
      case 'inboxdel': { const it = S.data.inboxs.find((x) => x.id === +d.id); await del('inbox', +d.id); S.data.inboxs = S.data.inboxs.filter((x) => x.id !== +d.id); render(); toast('Quitado de la bandeja', { fn: async () => { S.data.inboxs.push(await save('inbox', strip(it))); render(); } }); break; }
      case 'dismiss': { const it = await save('intro', { a: +d.a, b: +d.b, type: d.t, date: today(), status: 'descartada' }); S.data.intros.push(it); render(); toast('Sugerencia descartada', { fn: async () => { await del('intro', it.id); S.data.intros = S.data.intros.filter((x) => x.id !== it.id); render(); } }); break; }
      case 'introsave': {
        S.data.intros.push(await save('intro', { a: +d.a, b: +d.b, type: d.t, reason: d.why, date: today(), status: 'hecha' }));
        await ensureRelation(+d.a, +d.b, 'intro');
        if (d.req) { const r = S.data.requests.find((x) => x.id === +d.req); if (r) Object.assign(r, await save('request', { ...r, status: 'resuelto', resolvedBy: +d.b })); }
        closeSheet(); toast('Intro registrada'); render(); break;
      }
      case 'snooze': { const i = S.data.intros.find((x) => x.id === +d.id); Object.assign(i, await save('intro', { ...i, followupSnooze: today() })); render(); toast('Te pregunto en dos semanas'); break; }
      case 'rcai': { const r = await api('POST', '/api/ai/reconnect', { contactId: +d.id }); if (r.message) document.getElementById('rc-msg').value = r.message; if (r.why) document.getElementById('rc-why').textContent = r.why; break; }
      case 'rcdone': { S.data.interactions.push(await save('interaction', { date: today(), contactIds: [+d.id], summary: 'Le escribí: ' + document.getElementById('rc-msg').value.slice(0, 140), pending: '' })); closeSheet(); toast('Registrado'); render(); break; }
      case 'introst': { const i = S.data.intros.find((x) => x.id === +d.id); Object.assign(i, await save('intro', { ...i, status: d.v })); render(); break; }
      case 'introai': { const r = await api('POST', '/api/ai/intro', { a: +d.a, b: +d.b, reason: d.why }); if (r.toA) document.getElementById('ia-a').value = r.toA; if (r.toB) document.getElementById('ia-b').value = r.toB; if (r.group) document.getElementById('ia-g').value = r.group; toast('Listo, revisalos'); break; }
      case 'ask': { const q = document.getElementById('ask').value.trim(); if (!q) return; S.askAnswer = (await api('POST', '/api/ai/ask', { question: q })).answer; render(); setTimeout(() => { const t = document.getElementById('ask'); if (t) { t.value = q; t.scrollIntoView({ block: 'center' }); } }); break; }
      case 'solve': { const r = S.data.requests.find((x) => x.id === +d.id); S.solve[r.id] = await api('POST', '/api/ai/solve', { need: r.need, fromId: r.fromId }); render(); break; }
      case 'aimatch': S.data.aiMatch = await api('POST', '/api/ai/match'); await reload(); toast('Red analizada'); render(); break;
      case 'aianalyze': await api('POST', '/api/ai/tag', { force: true }); S.data.aiMatch = await api('POST', '/api/ai/match'); await reload(); toast('Red analizada'); render(); break;
      case 'saveaiidea': { const x = S.data.aiMatch.ideas[+d.i]; S.data.ideas.push(await save('idea', { title: x.title, notes: x.why, fromId: null, needs: (x.people || []).filter((p) => C(p.id)).map((p) => ({ label: p.role || 'participa', contactId: p.id })) })); toast('Idea guardada'); render(); break; }
      case 'brief': { const r = await api('POST', '/api/ai/brief', { contactId: +d.id }); openSheet(`<h2>Antes de ver a ${esc(firstName(cname(d.id)))}</h2><div class="answer">${esc(r.text)}</div><button class="btn full" style="margin-top:14px" data-act="close">Cerrar</button>`); break; }
      case 'mai': { S.tableAi = await api('POST', '/api/ai/table', { ids: S.table.ids, occasion: S.tableOpts.occasion }); if ((S.tableAi.order || []).length) { const ord = S.tableAi.order.map(Number).filter((x) => S.table.ids.includes(x)); if (ord.length === S.table.ids.length) S.table.ids = ord; } render(); break; }
      case 'lai': { const q = document.getElementById('l-q').value.trim(); if (!q) return; const r = await api('POST', '/api/ai/reach', { target: q }); S.reach = { q, targets: r.targetIds.length ? r.targetIds : reachTargets(q), ai: r }; render(); break; }
      case 'digest': S.data.digest = await api('POST', '/api/digest'); render(); break;
      case 'pushon': await enablePush(); break;
      case 'pushtest': { const r = await api('POST', '/api/push/test'); toast(r.sent ? 'Enviada' : 'No hay dispositivos suscriptos'); break; }
      case 'saveics': await api('PUT', '/api/settings', { icsUrl: document.getElementById('s-ics').value }); S.data.settings.icsUrl = document.getElementById('s-ics').value; toast('Guardado'); break;
      case 'calsync': { const r = await api('POST', '/api/calendar/sync'); await reload(); toast(r.added ? `${r.added} reuniones para registrar` : 'Nada nuevo'); render(); break; }
      case 'saveabout': await api('PUT', '/api/settings', { about: document.getElementById('s-about').value }); S.data.settings.about = document.getElementById('s-about').value; toast('Guardado'); break;
      case 'logout': await api('POST', '/api/logout'); ['red.queue', 'red.tmpmap'].forEach((k) => { try { localStorage.removeItem(k); } catch (_) {} }); await IDB.del('cache'); S.data = { contacts: [], relations: [], interactions: [], requests: [], ideas: [], intros: [], favors: [], inboxs: [], settings: {} }; invalidate(); renderLogin(); break;
      case 'parse': { const t = document.getElementById('voice').value.trim(); if (!t) return toast('Escribí o dictá algo primero'); S.voiceText = t; S.parsed = await api('POST', '/api/ai/parse', { text: t }); render(); setTimeout(() => document.getElementById('pv')?.scrollIntoView()); break; }
      case 'parsecancel': S.parsed = null; render(); break;
      case 'impsave': {
        const close = +document.getElementById('imp-close').value || 2; const tag = document.getElementById('imp-tag').value.trim().toLowerCase();
        const list = S.importList.filter((x) => x.on).map(({ dup, on, ...c }) => ({ ...c, closeness: close, tags: tag ? [tag] : [], metAt: today() }));
        const r = await api('POST', '/api/contacts/bulk', { contacts: list }); S.data.contacts.push(...r.created); S.importList = null; invalidate();
        toast(`${r.created.length} contactos importados`); S.searchQ = ''; S.searchF = tag ? 'tag:' + tag : 'todos'; go('buscar'); break;
      }
      case 'imppick': {
        const got = await navigator.contacts.select(['name', 'email', 'tel'], { multiple: true });
        setImport(got.map((x) => ({ name: (x.name || [])[0] || '', methods: [...(x.tel || []).map((v) => ({ type: 'phone', value: v })), ...(x.email || []).map((v) => ({ type: 'email', value: v }))], rubros: [], notes: '', birthday: '' }))); break;
      }
      case 'merge': {
        const k = C(+d.keep), x = C(+d.drop);
        if (!confirm(`¿Unir ${x.name} dentro de ${k.name}? ${x.name} se borra y todo su historial pasa a ${k.name}.`)) return;
        await api('POST', '/api/contacts/merge', { keep: +d.keep, drop: +d.drop }); await reload(); toast('Contactos unidos'); render(); break;
      }
      case 'bridgemin': { await api('PUT', '/api/settings', { bridgeMin: +d.v }); S.data.settings.bridgeMin = +d.v; toast(`Puente = ${d.v}+ grupos`); render(); break; }
      case 'notdup': { const no = [...(S.data.settings.notDup || []), pairKey(d.a, d.b)]; await api('PUT', '/api/settings', { notDup: no }); S.data.settings.notDup = no; render(); break; }
      case 'parsesave': await saveParsed(); break;
    }
  });
});

async function saveParsed() {
  const p = S.parsed; const q = (s) => [...document.querySelectorAll(s)].filter((x) => x.checked).map((x) => +x.value);
  const ids = q('.p-ex'); const newMap = {};
  for (const i of q('.p-new')) {
    const n = p.newContacts[i];
    const c = await save('contact', { name: n.name, rubros: (n.rubros || []).filter((r) => r.name), closeness: Math.min(5, Math.max(1, +n.closeness || 2)), canHelp: n.canHelp || '', seeks: n.seeks || '', interests: n.interests || '', introducedBy: n.introducedById && C(n.introducedById) ? +n.introducedById : null, metAt: p.date || today() });
    S.data.contacts.push(c); ids.push(c.id); newMap[norm(n.name)] = c.id;
  }
  const ups = (p.updates || []).filter((u) => C(u.id) && (u.canHelp || u.interests || u.seeks));
  for (const i of q('.p-up')) { const u = ups[i]; const c = C(u.id); Object.assign(c, await save('contact', { ...c, canHelp: appendText(c.canHelp, u.canHelp), seeks: appendText(c.seeks, u.seeks), interests: appendText(c.interests, u.interests) })); }
  S.data.interactions.push(await save('interaction', { date: document.getElementById('p-date').value || today(), contactIds: ids, summary: document.getElementById('p-sum').value, pending: document.getElementById('p-pend').value, source: 'ia' }));
  if (document.getElementById('p-know').checked) await ensureRelations(allPairs(ids), 'encuentro');
  for (const i of q('.p-req')) { const r = p.requests[i]; const fromId = r.fromId && C(r.fromId) ? +r.fromId : (r.fromNewName ? newMap[norm(r.fromNewName)] || null : null); S.data.requests.push(await save('request', { fromId, need: r.need, status: 'abierto', date: today() })); }
  const favs = (p.favors || []).filter((f) => C(f.contactId) && f.desc);
  for (const i of q('.p-fav')) { const f = favs[i]; S.data.favors.push(await save('favor', { contactId: +f.contactId, dir: f.dir === 'recibi' ? 'recibi' : 'di', desc: f.desc, date: p.date || today() })); }
  for (const i of q('.p-idea')) { const x = p.ideas[i]; S.data.ideas.push(await save('idea', { title: x.title, needs: (x.needs || []).map((l) => ({ label: l })), fromId: null })); }
  await consumePrefill();
  S.parsed = null; S.voiceText = ''; toast('Guardado'); go('red');
}

document.addEventListener('submit', async (e) => {
  e.preventDefault(); const f = e.target; const btn = f.querySelector('button[type=submit]') || f.querySelector('button:not([type=button])');
  await busy(btn, async () => {
    if (f.id === 'flogin') { await api('POST', '/api/login', { password: document.getElementById('pw').value }); await boot(); return; }
    if (f.id === 'fc') {
      const id = +f.dataset.id || null; const old = id ? C(id) : {};
      const rubros = [...document.querySelectorAll('#rubs .rub-row')].map((r) => ({ name: r.querySelector('.rb-n').value.trim(), role: r.querySelector('.rb-r').value.trim() })).filter((r) => r.name);
      const on = document.querySelector('#f-close button.on'); const v = (x) => document.getElementById(x).value.trim();
      const methods = [...document.querySelectorAll('#methods .m-row')].map((r) => ({ type: r.querySelector('.m-t').value, value: r.querySelector('.m-v').value.trim(), ...(r.querySelector('.m-v').dataset.label ? { label: r.querySelector('.m-v').dataset.label } : {}) })).filter((m) => m.value);
      const bday = K.parseBirthday(v('f-bday')); if (bday === null) { toast('Cumpleaños: usá dd/mm o dd/mm/aaaa'); document.getElementById('f-bday').focus(); return; }
      const tags = [...new Set(v('f-tags').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))];
      const obj = { ...old, id: id || undefined, name: v('f-name'), rubros, closeness: on ? +on.dataset.v : 2, canHelp: v('f-help'), seeks: v('f-seeks'), interests: v('f-int'), introducedBy: +v('f-by') || null, metAt: v('f-met') || (id ? old.metAt || '' : today()), cadence: +v('f-cad') || null, methods, ...K.legacyFields(methods), birthday: bday, tags, notes: v('f-notes') };
      if (!id) { const d = K.findDuplicates(S.data.contacts, [obj])[0]; if (d && !confirm(`Ya tenés a ${d[1].name} (${d[2]}). ¿Crear igual?`)) return; }
      const r = await save('contact', obj); S.dirty = false;
      if (id) Object.assign(old, r); else S.data.contacts.push(r);
      toast('Guardado'); history.replaceState(null, '', '#/contacto/' + r.id); render(); return;
    }
    if (f.id === 'fe') {
      const ids = [...document.querySelectorAll('#e-list input:checked')].map((x) => +x.value);
      if (!ids.length) { toast('Elegí al menos una persona'); return; }
      S.data.interactions.push(await save('interaction', { date: document.getElementById('e-date').value || today(), contactIds: ids, summary: document.getElementById('e-sum').value.trim(), pending: document.getElementById('e-pend').value.trim() }));
      if (document.getElementById('e-know').checked) await ensureRelations(allPairs(ids), 'encuentro');
      await consumePrefill(); S.voiceText = '';
      toast('Encuentro guardado'); go(ids.length === 1 ? 'contacto/' + ids[0] : 'red'); return;
    }
    if (f.id === 'freq') { S.data.requests.push(await save('request', { fromId: +document.getElementById('r-from').value || null, need: document.getElementById('r-need').value.trim(), status: 'abierto', date: today() })); closeSheet(); S.connFilter = 'todas'; go('conectar'); return; }
    if (f.id === 'fidea') {
      const id = +f.dataset.id || null; const old = id ? S.data.ideas.find((x) => x.id === id) : {};
      const oldNeeds = new Map((old.needs || []).map((n) => [norm(n.label), n]));
      const needs = document.getElementById('i-needs').value.split(',').map((s) => s.trim()).filter(Boolean).map((l) => oldNeeds.get(norm(l)) || { label: l });
      const r = await save('idea', { ...old, id: id || undefined, title: document.getElementById('i-t').value.trim(), needs, fromId: +document.getElementById('i-from').value || null, notes: document.getElementById('i-notes').value.trim() });
      if (id) Object.assign(old, r); else S.data.ideas.push(r);
      closeSheet(); go('ideas'); return;
    }
    if (f.id === 'frel') { await ensureRelation(+f.dataset.id, +document.getElementById('rel-b').value, 'manual'); closeSheet(); render(); return; }
    if (f.id === 'ffav') { const dir = document.querySelector('#fav-dir button.on')?.dataset.v || 'di'; S.data.favors.push(await save('favor', { contactId: +f.dataset.id, dir, desc: document.getElementById('fav-d').value.trim(), date: document.getElementById('fav-date').value || today() })); closeSheet(); render(); return; }
  });
});

// ---------------- boot ----------------
async function boot() {
  applyTheme();
  const me = await fetch('/api/me').then((r) => r.json()).catch(() => null);
  const cache = await IDB.get('cache');
  if (!me) { // sin conexión: abrir con lo último guardado
    if (!cache) { $app.innerHTML = `<div class="login"><div class="eyebrow">Red</div><h1>Sin conexión</h1><p class="sub">La primera vez necesitás internet para entrar. Probá de nuevo cuando tengas señal.</p><button class="btn primary full" onclick="location.reload()">Reintentar</button></div>`; return; }
    S.data = cache.data; S.ai = false; S.offline = true; S.authed = true; invalidate(); offlineBar(); await pickShared(); render(); return;
  }
  if (!me.authed) return renderLogin();
  S.ai = !!me.ai; S.authed = true;
  await flushQueue().catch(() => {});
  try { await reload(); } catch (e) { if (!cache) throw e; S.data = cache.data; S.offline = true; invalidate(); }
  offlineBar(); await pickShared(); render();
}
// Chat compartido desde WhatsApp mientras no había conexión (lo guardó el service worker)
async function pickShared() {
  if (!('caches' in window)) return;
  try {
    const c = await caches.open('red-share'); const r = await c.match('/__share'); if (!r) return;
    const { text } = await r.json(); await c.delete('/__share');
    if (text) { S.prefill = {}; S.parsed = null; S.voiceText = text; history.replaceState(null, '', '#/encuentro'); toast('Chat recibido: procesalo cuando tengas conexión'); }
  } catch (_) {}
}
// ---------------- tema ----------------
const theme = () => LS.get('red.theme', 'auto');
function applyTheme() {
  const t = theme(); if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
  requestAnimationFrame(() => { const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(); document.querySelector('meta[name=theme-color]')?.setAttribute('content', bg); });
}
matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => { if (theme() === 'auto') { applyTheme(); if (S.authed) render(); } });
// ---------------- instalar ----------------
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; if (route()[0] === 'resumen') render(); });
window.addEventListener('appinstalled', () => { installEvt = null; toast('Red instalada'); });
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function installCard() {
  if (standalone()) return '';
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (installEvt) return `<div class="section">Instalar</div><div class="card col install"><div class="small">Instalá Red como app: abre más rápido, funciona sin conexión y recibe notificaciones.</div><button class="btn primary" data-act="install">Instalar app</button></div>`;
  if (ios) return `<div class="section">Instalar</div><div class="card col install"><div class="small">En iPhone: tocá <b>Compartir</b> y después <b>Agregar a pantalla de inicio</b>. Así funcionan las notificaciones y el modo sin conexión.</div></div>`;
  return '';
}
// al volver a la app, mandar lo pendiente y traer cambios (etiquetas de IA, calendario)
document.addEventListener('visibilitychange', async () => { if (document.visibilityState === 'visible' && S.data.contacts && !$sheet.innerHTML && !S.dirty && !['editar', 'encuentro', 'mesa', 'llegar', 'importar'].includes(route()[0])) { try { await flushQueue(); await reload(); S.offline = false; offlineBar(); render(); } catch (e) {} } });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
boot();
})();
