/* Red — app de superconector. Vanilla JS, sin build. */
(() => {
'use strict';

// ---------------- estado ----------------
const S = {
  data: { contacts: [], relations: [], interactions: [], requests: [], ideas: [], intros: [], favors: [], inboxs: [], tasks: [], aiMatch: null, digest: null, settings: {} },
  ai: false,
  mapFilter: null, mapMode: null, timeIdx: null,
  connFilter: 'todas',
  askAnswer: null, parsed: null, voiceText: '', prefill: null,
  solve: {}, table: null, tableAi: null, reach: null, who: null,
};
const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet');
const $toast = document.getElementById('toast');

// ---------------- utils ----------------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const daysSince = (d) => Math.max(0, Math.floor((Date.now() - new Date(d + 'T12:00:00').getTime()) / 864e5));
const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'].map((m) => __(m));
// lo que no tiene forma de fecha no se arma como HTML (puede venir de otra persona o de un archivo importado)
const fmtDate = (d) => { if (!d) return ''; if (!/^\d{4}-\d{2}-\d{2}/.test(d)) return esc(d); const [y, m, dd] = d.split('-'); return `${+dd} ${MES[+m - 1]}${y !== today().slice(0, 4) ? ' ' + y : ''}`; };
const initials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const firstName = (n) => String(n || '').split(/\s+/)[0];
// toast(msg) o toast(msg, { label: 'Deshacer', fn }) para acciones reversibles
function toast(msg, action) {
  $toast.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action.label || __('Deshacer'))}</button>` : ''}`;
  $toast.classList.remove('hidden'); clearTimeout(toast.t);
  if (action) $toast.querySelector('button').onclick = async () => { $toast.classList.add('hidden'); try { await action.fn(); } catch (e) { toast(e.message); } };
  toast.t = setTimeout(() => $toast.classList.add('hidden'), action ? 5000 : 2400);
}
// Versión nueva: el servidor dice en cada respuesta qué versión sirve (x-red-build); si no es la de esta página (meta
// red-build), aparece un aviso chico para actualizar. Se puede cerrar; vuelve a salir al volver a la app.
const myBuild = () => document.querySelector('meta[name="red-build"]')?.content || '';
function checkBuild(b) {
  const mine = myBuild(); if (!b || !mine || b === mine || document.getElementById('upd')) return;
  if (checkBuild.closed === b && Date.now() - checkBuild.at < 30 * 60e3) return; // lo cerró hace poco: no insistir
  const el = document.createElement('div'); el.id = 'upd'; el.className = 'upd'; el.setAttribute('role', 'status');
  el.innerHTML = `<span>${__('Hay una versión nueva de Red.')}</span><button type="button" class="upd-go">${__('Actualizar')}</button><button type="button" class="upd-x" aria-label="${__('Ahora no')}">×</button>`;
  el.querySelector('.upd-go').onclick = async () => { el.querySelector('.upd-go').textContent = __('Actualizando…'); try { const reg = await navigator.serviceWorker?.getRegistration(); if (reg) await reg.update(); } catch (e) { /* se recarga igual */ } location.reload(); };
  el.querySelector('.upd-x').onclick = () => { checkBuild.closed = b; checkBuild.at = Date.now(); el.remove(); };
  document.body.appendChild(el);
}
// también sin tocar nada: al volver a la app y cada 15 minutos
const pollBuild = () => { if (navigator.onLine !== false && myBuild()) fetch('/api/version', { cache: 'no-store' }).then((r) => r.json()).then((j) => checkBuild(j.build)).catch(() => {}); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pollBuild(); });
setInterval(() => { if (document.visibilityState === 'visible') pollBuild(); }, 15 * 60e3);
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
// solo el CRUD (y ajustes) se guarda en cola sin conexión; acciones como /api/intro/5/optin necesitan red
const QUEUEABLE = /^\/api\/(contact|relation|interaction|request|idea|intro|favor|inbox|task|trip|gathering|ext|goal|peer|settings|relations\/bulk)(\/-?\d+)?(\?.*)?$/;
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
async function api(method, url, body, headers) {
  let r;
  try { r = await fetch(url, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' }); }
  catch (_) {
    if (method !== 'GET' && QUEUEABLE.test(url)) return offlineResult(method, url, body);
    throw new Error(navigator.onLine === false ? __('Sin conexión: probá de nuevo cuando vuelva la señal') : __('No pude conectar con el servidor'));
  }
  checkBuild(r.headers.get('x-red-build'));
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && url !== '/api/login') { dropCache(); renderLogin(); throw Object.assign(new Error(__('No autorizado')), { status: 401 }); }
  if (!r.ok) throw Object.assign(new Error(j.error || 'Error'), { status: r.status });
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
      const url = op.url.replace(/\/(-\d+)(?=[/?]|$)/g, (m, id) => '/' + (map[id] ?? id));
      const body = op.body ? fix(op.body) : undefined;
      // depende de algo creado sin conexión que no se pudo guardar: no mandar ids provisorios al servidor
      const hasTmp = (v) => (typeof v === 'number' ? v < 0 : Array.isArray(v) ? v.some(hasTmp) : v && typeof v === 'object' ? Object.values(v).some(hasTmp) : false);
      if (/\/-\d+([/?]|$)/.test(url) || hasTmp(body)) { failed++; LS.set('red.queue', queue().slice(1)); continue; }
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
  if (sent || failed) { await reload(failed > 0).catch(() => {}); if (!['editar', 'encuentro'].includes(route()[0])) render(); toast(failed ? __('Sincronizado, {0} cambio{1} no se pudo guardar', failed, failed > 1 ? 's' : '') : __('{0} cambio{1} sincronizado{2}', sent, sent > 1 ? 's' : '', sent > 1 ? 's' : '')); }
  offlineBar();
  return true;
}
function offlineBar() {
  const n = queue().length; let el = document.getElementById('offbar');
  const show = S.offline || n;
  if (!show) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'offbar'; el.className = 'offline-bar'; el.setAttribute('role', 'status'); document.body.prepend(el); }
  el.textContent = navigator.onLine === false || S.offline ? __('Sin conexión{0}', n ? (' ' + __('· {0} cambio{1} para sincronizar', n, n > 1 ? 's' : '')) : (' ' + __('· mostrando lo último guardado'))) : __('{0} cambio{1} para sincronizar…', n, n > 1 ? 's' : '');
}
window.addEventListener('online', () => { S.offline = false; flushQueue().then(() => reload().then(() => { offlineBar(); render(); })).catch(() => {}); });
window.addEventListener('offline', () => { S.offline = true; offlineBar(); });
// Los caches derivados (ver invalidate) sólo se limpian cuando cambia S.data: al recargar y tras cada
// escritura. Invalidamos después de que el servidor responde, así un render que ocurra mientras la
// request está en vuelo no deja datos viejos cacheados; el caller muta S.data justo después.
// Asegura todas las listas (un caché o servidor de una versión anterior puede no tenerlas)
function normData(d) { d = d || {}; ['contacts', 'relations', 'interactions', 'requests', 'ideas', 'intros', 'favors', 'inboxs', 'tasks', 'trash', 'trips', 'gatherings', 'exts', 'goals', 'peers', 'members'].forEach((k) => { if (!Array.isArray(d[k])) d[k] = []; }); if (!d.extAsks || !Array.isArray(d.extAsks.inbox)) d.extAsks = { inbox: [], mine: [] }; d.settings = d.settings || {}; return d; }
// Sincronización liviana: con lo guardado en el teléfono, se piden solo los cambios (y la lista de ids, para ver lo borrado).
// Una vez por semana, o si algo no cierra, se baja todo.
async function reload(full) {
  const sy = S.sync; const inc = !full && sy && sy.at && sy.trash && Date.now() - (sy.full || 0) < 7 * 864e5;
  // mk: la versión que ya tengo de las redes de invitados; si no cambiaron, no vuelven a viajar
  const r = await api('GET', '/api/all' + (inc ? `?since=${encodeURIComponent(sy.at)}&trash=${encodeURIComponent(sy.trash)}&mk=${encodeURIComponent(S.data.membersKey || '')}` : ''));
  const { partial, ids, syncAt, trashKey, ...rest } = r;
  if (partial) {
    for (const k of Object.keys(ids || {})) {
      const have = new Map((S.data[k] || []).map((x) => [x.id, x])); const ch = new Map((rest[k] || []).map((x) => [x.id, x]));
      const next = ids[k].map((id) => ch.get(id) || have.get(id));
      if (next.some((x) => !x)) return reload(true); // falta algo: bajar todo
      rest[k] = next;
    }
    S.data = normData({ ...S.data, ...rest });
  } else S.data = normData(rest);
  S.sync = { at: syncAt, trash: trashKey, full: partial ? sy.full : Date.now() };
  invalidate(); IDB.set('cache', { data: S.data, ai: S.ai, at: Date.now(), sync: S.sync });
  backfillSignals(); backfillFruit();
}
async function save(kind, obj) {
  // cuándo se revisó por última vez lo que busca (para preguntar si sigue)
  if (kind === 'contact' && 'seeks' in obj) { const old = obj.id ? C(obj.id) : null; if (!old || (old.seeks || '') !== (obj.seeks || '')) obj = { ...obj, seeksAt: today() }; }
  // toda intro nueva guarda lo que se sabía del par en ese momento (señales y palabras): de ahí aprende el predictor
  if (kind === 'intro' && !obj.id) { try { if (!obj.sig) { const sig = pairSignals(obj.a, obj.b, obj.type); if (sig) obj = { ...obj, sig: (_sugs || []).some((x) => x.explore && pairKey(x.a, x.b) === pairKey(obj.a, obj.b)) ? { ...sig, ex: 1 } : sig }; } if (!obj.tokens) obj = { ...obj, tokens: pairTokens(obj.a, obj.b) }; } catch (_) { /* sin señales: la intro se guarda igual */ } }
  const r = await (obj.id ? api('PUT', `/api/${kind}/${obj.id}`, obj) : api('POST', `/api/${kind}`, obj)); invalidate(); return r; }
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
// El mismo rubro escrito distinto ("musica" y "Música", y lo que Claude juntó: "Músico", "Music") se muestra y agrupa con un
// solo nombre: el que eligió Claude o, si no, la forma mejor escrita (ver K.rubroSpell). Los contactos guardan lo que se escribió.
let _rn = null;
function rubroNames() {
  if (_rn) return _rn;
  const alias = S.data.settings?.rubroAlias || {}; const m = new Map();
  S.data.contacts.forEach((c) => (c.rubros || []).forEach((r) => { const v = String((r && r.name) || '').trim(); const k = K.rubKey(v); if (!k) return; const x = m.get(k) || new Map(); x.set(v, (x.get(v) || 0) + 1); m.set(k, x); }));
  const spell = new Map([...m.entries()].map(([k, x]) => [k, K.rubroSpell(x)]));
  const al = { ...alias }; Object.values(alias).forEach((v) => { const k = K.rubKey(v); if (k && !(k in al)) al[k] = v; }); // el canónico, escrito de otra forma, también
  return (_rn = { alias: al, spell, memo: new Map() });
}
const rubroName = (name) => { const R = rubroNames(); const v = String(name || ''); let o = R.memo.get(v); if (o == null) { o = K.rubroCanon(v, R.alias, R.spell); R.memo.set(v, o); } return o; };
const rubrosOf = (c) => (c?.rubros || []).filter((r) => r && r.name && r.name.trim()).map((r) => { const n = rubroName(r.name); return n === r.name ? r : { ...r, name: n }; });
// Un rubro de la red de otro, en tus palabras: el tuyo si es el mismo ("abogado" de un invitado y tu "Legal"), o ''.
// Primero lo tuyo (tildes, mayúsculas, lo que juntó Claude en tu red); después lo que Claude cruzó entre redes.
function extRubro(x) {
  const k = K.rubKey(x); if (!k) return ''; const R = rubroNames();
  if (R.alias[k] || R.spell.has(k)) return rubroName(x);
  const m = (S.data.settings?.extRubros || {})[k]; return m ? rubroName(m) : '';
}
// Al guardar: un rubro que ya usás, escrito distinto ("musica"), queda como lo tenés ("Música"). Uno nuevo de verdad le pide
// a Claude que se fije si es otro que ya tenés escrito de otra forma ("Músico", "Music"); la respuesta llega en un ratito.
const snapRubro = (v) => { const t = String(v || '').replace(/\s+/g, ' ').trim(); if (!t) return ''; const n = rubroName(t); return n !== t ? n : K.rubroSpell(new Map([[t, 1]])); }; // "marketing" → "Marketing"
const rubrosNew = (names) => { const R = rubroNames(); return names.some((n) => { const k = K.rubKey(n); return !!k && !R.spell.has(k) && !(k in R.alias); }); };
async function unifyRubros() {
  if (!S.ai || S.offline) return;
  try {
    const r = await api('POST', '/api/ai/rubros', {}); const m = (r && r.map) || {}, f = (r && r.fams) || [], x = (r && r.ext) || {};
    if (JSON.stringify([m, f, x]) === JSON.stringify([S.data.settings.rubroAlias || {}, S.data.settings.rubroFams || [], S.data.settings.extRubros || {}])) return;
    S.data.settings.rubroAlias = m; S.data.settings.rubroFams = f; S.data.settings.extRubros = x; invalidate(); if (!S.dirty && $sheet.classList.contains('hidden')) render();
  } catch { /* sin IA o sin red: se agrupa igual por tildes y mayúsculas */ }
}
// Rubros parecidos que Claude propone juntar en uno más amplio ("Pintura" y "Música" → "Arte"). De cada uno cuenta la
// gente que lo tiene de rubro principal y todavía no tiene el amplio. Lo que ya juntaste o dijiste que no, no vuelve.
let _sup = null;
function superSugs() {
  if (_sup) return _sup; const st = S.data.settings || {}; const no = new Set(st.superNo || []);
  const prim = S.data.contacts.map((c) => { const r = rubrosOf(c); return { id: c.id, p: r[0] ? K.rubKey(r[0].name) : '', all: new Set(r.map((x) => K.rubKey(x.name))) }; });
  return (_sup = (st.rubroFams || []).filter((f) => f && f.name && !no.has(K.rubKey(f.name))).map((f) => {
    const name = rubroName(f.name); const nk = K.rubKey(name);
    const members = (f.members || []).map((m) => { const n = rubroName(m); const mk = K.rubKey(n); return { name: n, ids: prim.filter((x) => x.p === mk && !x.all.has(nk)).map((x) => x.id) }; }).filter((m) => m.ids.length && K.rubKey(m.name) !== nk);
    const exists = prim.some((x) => x.all.has(nk));
    return { name, why: f.why || '', members, exists, n: members.reduce((a, m) => a + m.ids.length, 0) };
  }).filter((f) => f.members.length >= (f.exists ? 1 : 2) && f.n >= 2));
}
const andList = (xs) => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' ' + __('y') + ' ' + xs[xs.length - 1]); // "A, B y C"
const superLine = (f) => `<span class="sup-from">${f.members.map((m) => `<span class="tag sup-chip"><span class="dot" style="background:${rubroColor(m.name)}"></span>${esc(m.name)} <span class="muted">${m.ids.length}</span></span>`).join('')}</span><span class="sup-arrow" aria-hidden="true">→</span><span class="tag sup-to">${esc(f.name)}</span>`;
function superCard(f, i) {
  return `<div class="card col sup-card" style="gap:10px"><div class="sup-line">${superLine(f)}</div>${f.why ? `<div class="tiny muted" style="line-height:1.4">${esc(f.why)}</div>` : ''}
    <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn sm primary" data-act="supopen" data-i="${i}">${__('Juntar en {0}', esc(f.name))}</button><button class="btn sm" data-act="superno" data-v="${esc(f.name)}">${__('Ahora no')}</button></div></div>`;
}
function sheetSuper(i) {
  const f = superSugs()[+i]; if (!f) return;
  openSheet(`<h2>${__('Juntar en un grupo más amplio')}</h2><p class="sub">${f.why ? esc(f.why) + '. ' : ''}${__('Así tu mapa y tus grupos quedan más ordenados.')}</p>
  <form id="fsuper" data-i="${i}"><label for="sp-name">${__('Nombre del grupo')}</label><input id="sp-name" data-rubsug autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" required maxlength="80" value="${esc(f.name)}">
  <label>${__('Qué rubros entran')}</label><div class="col" style="gap:0">${f.members.map((m, j) => `<label class="check sp-row"><input type="checkbox" class="sp-m" value="${j}" checked><span class="grow"><span class="dot" style="background:${rubroColor(m.name)};margin-right:6px"></span>${esc(m.name)}</span><span class="tiny muted">${__('{0} persona{1}', m.ids.length, m.ids.length === 1 ? '' : 's')}</span></label>`).join('')}</div>
  <div class="answer small" id="sp-sum" style="margin-top:12px;line-height:1.45"></div>
  <button type="submit" class="btn primary full" style="margin-top:14px">${__('Juntar')}</button><button type="button" class="btn full" style="margin-top:8px" data-act="superno" data-v="${esc(f.name)}">${__('No, gracias')}</button></form>`);
  superSum();
}
function superSum() {
  const fm = document.getElementById('fsuper'); const out = document.getElementById('sp-sum'); if (!fm || !out) return; const f = superSugs()[+fm.dataset.i]; if (!f) return;
  const on = [...fm.querySelectorAll('.sp-m:checked')].map((x) => f.members[+x.value]); const n = on.reduce((a, m) => a + m.ids.length, 0); const name = document.getElementById('sp-name').value.trim() || f.name;
  out.innerHTML = on.length ? __('<b>{0}</b> pasa a ser el rubro principal de {1} persona{2}. {3} queda{4} como su segundo rubro: no se pierde nada.', esc(name), n, n === 1 ? '' : 's', andList(on.map((m) => '<b>' + esc(m.name) + '</b>')), on.length > 1 ? 'n' : '') : __('Elegí al menos un rubro.');
  fm.querySelector('button[type=submit]').disabled = !on.length;
}
async function superApply(fm) {
  const f = superSugs()[+fm.dataset.i]; if (!f) return closeSheet();
  const name = snapRubro(document.getElementById('sp-name').value) || f.name;
  const ids = [...new Set([...fm.querySelectorAll('.sp-m:checked')].flatMap((x) => f.members[+x.value].ids))]; if (!ids.length) return;
  const put = (r) => { (r.updated || []).forEach((u) => { const c = C(u.id); if (c) Object.assign(c, u); }); invalidate(); };
  put(await api('POST', '/api/contacts/bulk-update', { ids, rubroFirst: name }));
  closeSheet(); render();
  toast(__('{0} ahora agrupa a {1} persona{2}', name, ids.length, ids.length === 1 ? '' : 's'), { label: __('Deshacer'), fn: async () => { put(await api('POST', '/api/contacts/bulk-update', { ids, rubroUnfirst: name })); render(); } });
}
// Cerrar la idea en el mapa: no vuelve ahí ninguna de las que hay ahora (siguen en Dinámicas, con "Ahora no" cada una).
// Una familia nueva, que todavía no viste, sí puede volver a aparecer.
function superMapNo() {
  const st = S.data.settings; const was = st.superMapNo || []; st.superMapNo = [...new Set([...was, ...superSugs().map((f) => K.rubKey(f.name))])]; invalidate();
  const put = () => api('PUT', '/api/settings', { superMapNo: st.superMapNo }).catch(() => {}); put(); render();
  toast(__('Listo, no lo muestro más en el mapa. Las ideas siguen en Dinámicas'), { label: __('Deshacer'), fn: () => { st.superMapNo = was; invalidate(); put(); render(); } });
}
function superNo(name) {
  const st = S.data.settings; st.superNo = [...new Set([...(st.superNo || []), K.rubKey(name)])]; invalidate();
  api('PUT', '/api/settings', { superNo: st.superNo }).catch(() => {}); closeSheet(); render();
  toast(__('Listo, no te lo vuelvo a sugerir'), { label: __('Deshacer'), fn: () => { st.superNo = st.superNo.filter((x) => x !== K.rubKey(name)); invalidate(); api('PUT', '/api/settings', { superNo: st.superNo }).catch(() => {}); render(); } });
}
// Mientras cargás o editás a alguien: un rubro nuevo que parece uno que ya tenés escrito de otra forma se avisa abajo del
// campo, con un toque para usar el tuyo. Lo decide Claude (los sinónimos sueltos juntarían rubros vecinos).
async function rubroSameHint(inp) {
  const wrap = inp.closest('.rub-row') || inp; const old = wrap.nextElementSibling?.classList.contains('rb-hint') ? wrap.nextElementSibling : null; if (old) old.remove();
  const v = inp.value.trim(); if (!v || !rubrosNew([v])) return;
  if (!S.ai || S.offline || !rubroStats().length) return; // sin IA, lo escrito distinto (tildes, mayúsculas) ya se junta al guardar
  const same = await api('POST', '/api/ai/rubro-same', { name: v }).then((r) => (r && r.same) || '').catch(() => '');
  if (!same || !inp.isConnected || inp.value.trim() !== v || K.rubKey(same) === K.rubKey(v)) return;
  wrap.insertAdjacentHTML('afterend', `<div class="rb-hint tiny" role="status"><span>${__('¿Es lo mismo que <b>{0}</b>? Así ya está en tu red.', esc(same))}</span><button type="button" class="btn sm" data-act="rbsame" data-v="${esc(same)}">${__('Usar {0}', esc(same))}</button></div>`);
  const h = wrap.nextElementSibling; h._inp = inp;
}
// rubrosOf arma sectores (mapa, colores, grupos): solo los que tienen rubro. jobsOf suma los que tienen solo un rol
// (un cargo importado sin empresa): para buscar, mostrar y editar, no para dibujar sectores.
const jobsOf = (c) => K.jobsOf(c); const jobsText = (c, sep = ', ') => jobsOf(c).map((r) => K.jobLabel(r)).join(sep);
const PALETTE = ['#F2A541', '#4FB3BF', '#A78BFA', '#7DD87D', '#F47C7C', '#6FA8FF', '#E58AD6', '#D4C35A', '#8FD9C2', '#FF9F6B'];
let _rs = null;
function rubroStats() {
  if (_rs) return _rs;
  const m = new Map();
  S.data.contacts.forEach((c) => rubrosOf(c).forEach((r) => { const k = r.name.trim(); m.set(k, (m.get(k) || 0) + 1); }));
  return (_rs = [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}
function rubroColor(name) { if (!name) return '#6B7383'; const n = rubroName(name.trim()); const i = rubroStats().findIndex((x) => x[0] === n); return i < 0 ? '#6B7383' : PALETTE[i % PALETTE.length]; }
const colorOf = (c) => rubroColor(rubrosOf(c)[0]?.name);
// Lugares: país y ciudad de cada contacto (texto libre, comparado sin acentos ni mayúsculas)
const COUNTRIES = ['Argentina', 'Uruguay', 'Chile', __('Brasil'), 'Paraguay', 'Bolivia', __('Perú'), 'Colombia', 'Ecuador', 'Venezuela', __('México'), __('Estados Unidos'), __('Canadá'), __('España'), __('Italia'), __('Francia'), __('Alemania'), __('Reino Unido'), 'Portugal', __('Países Bajos'), __('Suiza'), 'Israel', 'Malta', __('Emiratos Árabes Unidos'), 'China', __('Japón'), 'Australia'];
let _ps = null;
// [[nombre, cantidad]] de países o ciudades, de más a menos (se muestra la forma más usada de cada uno)
function placeStats(field) {
  if (!_ps) _ps = {};
  if (_ps[field]) return _ps[field];
  const m = new Map(); S.data.contacts.forEach((c) => { const v = String(c[field] || '').trim(); if (!v) return; const k = norm(v); const x = m.get(k) || { n: 0, names: new Map() }; x.n++; x.names.set(v, (x.names.get(v) || 0) + 1); m.set(k, x); });
  return (_ps[field] = [...m.values()].map((x) => [[...x.names.entries()].sort((a, b) => b[1] - a[1])[0][0], x.n]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}
const inPlace = (c, v) => { const k = norm(v); return (!!c.city && norm(c.city) === k) || (!!c.country && norm(c.country) === k); };
function countryColor(c) { if (!c.country) return '#6B7383'; const i = placeStats('country').findIndex((x) => norm(x[0]) === norm(c.country)); return i < 0 ? '#6B7383' : PALETTE[i % PALETTE.length]; }
const CLOSE = [__('Lo vi 1 vez'), __('Conocido'), __('Colega'), __('Cercano'), __('Íntimo')];
// cada cuánto hablar con alguien: su propio ritmo, o el de su cercanía (ajustable en Resumen). quiet = no avisar por esa persona
const cadence = (c) => K.cadenceOf(c, S.data.settings?.cadences);
const metAt = (c) => c.metAt || String(c.createdAt || today()).slice(0, 10);

let _last = null;
function lastContact(id) {
  if (!_last) { _last = new Map(); S.data.interactions.forEach((i) => (i.contactIds || []).forEach((x) => { if (!_last.has(x) || i.date > _last.get(x)) _last.set(x, i.date); })); }
  return _last.get(+id) || null;
}
function temperature(c) { if (c.quiet) return null; const d = lastContact(c.id); return d ? daysSince(d) / cadence(c) : null; }
// qué tan al día está lo que sabés de alguien (vínculo y datos): ver K.vigencia
const vig = (c) => K.vigencia(c, { today: today(), last: lastContact(c.id), cadence: cadence(c) });
let _vg = null; // la misma, guardada mientras no cambien los datos (las sugerencias la piden por cada par)
const vigOf = (c) => { if (!_vg) _vg = new Map(); if (!_vg.has(c.id)) _vg.set(c.id, vig(c)); return _vg.get(c.id); };
// "Con Ana: hablaron hace poco" y los avisos de datos viejos de la persona a la que querés llegar
const vigLine = (via, target) => [via && C(via) ? __('Con {0}: {1}', firstName(cname(via)), K.VIG_LINK_LABEL[vig(C(via)).link]) : '', ...(target && C(target) ? K.vigenciaNotes(vig(C(target))).map((n) => `${firstName(cname(target))}: ${n}`) : [])].filter(Boolean).join(' · ');
function tempLabel(t) { if (t == null) return [__('Sin registro'), 'var(--mut)']; if (t < 0.8) return [__('Bien'), 'var(--green)']; if (t < 1.5) return [__('Mirar'), 'var(--amber)']; return [__('Fría'), 'var(--red)']; }

let _adj = null;
function adjacency() {
  if (_adj) return _adj;
  const adj = new Map(); S.data.contacts.forEach((c) => adj.set(c.id, new Set()));
  S.data.relations.forEach((r) => { if (adj.has(r.a) && adj.has(r.b)) { adj.get(r.a).add(r.b); adj.get(r.b).add(r.a); } });
  return (_adj = adj);
}
let _tree = null, _sw = null;
function invalidate() { S.ver = (S.ver || 0) + 1; _rm = null; _ob = null; _ps = null; _tree = null; _sw = null; _rs = null; _last = null; _adj = null; _tok = null; _sugs = null; _bc = null; _grp = null; _gt = null; _w = null; _bw = null; _vg = null; _fm = null; _co = null; _ak = null; _wt = null; _ie = null; _aim = null; _am = null; _ri = null; _as = null; _sugsMain = null; _cs = null; _rn = null; _sup = null; }
const related = (a, b) => adjacency().get(+a)?.has(+b);
// "no es el momento": la intro queda pospuesta un mes y después vuelve a sugerirse
const introLive = (i) => !(i.status === 'pospuesta' && (i.until || '') <= today());
// qué pares ya tienen intro (una sola pasada por cambio en los datos, no una por cada par que se evalúa)
let _ie = null;
const introExists = (a, b) => (_ie || (_ie = new Set(S.data.intros.filter(introLive).map((i) => pairKey(i.a, i.b))))).has(pairKey(a, b));
// Lo que propuso Claude, por par. Solo vale mientras lo que ofrecen y buscan los dos siga igual que cuando lo leyó
// (aiMatch.seen: una huella por persona); si alguno cambió, ese par se evalúa con las reglas hasta el próximo análisis.
// Los análisis de antes de la huella se comparan con la fecha en que se tocó lo que busca.
let _aim = null;
function aiPairs() {
  if (_aim) return _aim; _aim = new Map(); const m = S.data.aiMatch; if (!m) return _aim;
  const day = String(m.at || '').slice(0, 10);
  const fresh = (c) => (m.seen ? m.seen[c.id] === K.profileKey(c) : !c.seeksAt || !day || c.seeksAt <= day);
  (m.intros || []).forEach((x) => { const a = C(x.a), b = C(x.b); if (a && b && fresh(a) && fresh(b)) _aim.set(pairKey(a.id, b.id), x); });
  return _aim;
}
const aiOf = (a, b) => aiPairs().get(pairKey(a, b)) || null;

let _tok = null;
function T(c) {
  if (!_tok) _tok = new Map();
  if (!_tok.has(c.id)) { const O = K.phraseTokens(offersText(c)), Sk = K.phraseTokens(seeksText(c)), In = K.phraseTokens(interestsText(c)); _tok.set(c.id, { o: O.all, oh: O.head, s: Sk.all, sh: Sk.head, sf: K.seeksFactor(vigOf(c)), i: In.all, ih: In.head, hay: tokens([offersText(c), jobsOf(c).map((r) => (r.name || '') + ' ' + (r.role || '')).join(' '), (c.ai?.sectors || []).join(' '), c.notes].join(' ')) }); }
  return _tok.get(c.id);
}

// Quién resuelve una necesidad: directo (cercanía ≥3) o a un salto vía alguien cercano.
// Exigencia de las sugerencias (Ajustes → Cómo sugiere la app) y peso de cada palabra según qué tan específica es en tu red
const sugLevel = () => (K.SUG_LEVELS[S.data.settings?.sugLevel] ? S.data.settings.sugLevel : 'normal');
let _w = null, _bw = null;
const baseWeight = (t) => (_bw || (_bw = K.tokenWeights(S.data.contacts.map((c) => T(c)))))(t);
// y lo que aprendió de vos: palabras de sugerencias que descartaste por "no tiene sentido" pesan menos; las de intros que dieron fruto, más
const wordWeight = (t) => baseWeight(t) * (_w || (_w = K.learnedWeights(S.data.intros, today())))(t);
const pairTokens = (a, b) => { const A = C(a), B = C(b); return A && B ? K.matchTokens(K.matchPair(T(A), T(B), baseWeight, 'amplia')) : []; };
function whoSolves(need, excludeId) {
  const nt = tokens(need); if (!nt.size) return [];
  const adj = adjacency(); const res = []; const from = excludeId && C(excludeId);
  S.data.contacts.forEach((c) => {
    if (c.id === +excludeId) return;
    // cada palabra del pedido vale según qué tan específica es; una coincidencia genérica sola no alcanza
    const ov = overlap(nt, T(c).hay); const sc = ov.reduce((acc, t) => acc + wordWeight(t), 0); if (!ov.length || sc < K.SUG_LEVELS[sugLevel()].need) return;
    let via = null;
    if ((c.closeness || 0) < 3) {
      (adj.get(c.id) || new Set()).forEach((n) => { const nc = C(n); if (nc && nc.id !== +excludeId && (nc.closeness || 0) >= 3 && (!via || nc.closeness > via.closeness)) via = nc; });
    }
    const near = from && K.samePlace(c, from) === 'city'; // para un pedido, mejor alguien de la misma ciudad
    res.push({ c, score: sc + (c.closeness || 1) / 10 + (near ? 0.5 : 0), via, direct: (c.closeness || 0) >= 3, near });
  });
  return res.sort((a, b) => b.score - a.score).slice(0, 4);
}

// Valor de que dos personas se conozcan (para sugerencias y mesa)
function pairInfo(a, b, level = sugLevel()) {
  if (related(a.id, b.id)) return { score: 0.3, type: 'conocidos', reason: __('Ya se conocen.'), ok: false };
  const m = K.matchPair(T(a), T(b), wordWeight, level); const { ab, ba, ai, bi, shared } = m;
  const aiS = aiOf(a.id, b.id);
  const aiOk = aiS && (+aiS.score || 6) >= K.SUG_LEVELS[level].ai;
  const score = m.score + (aiOk ? 2 + (+aiS.score || 6) / 5 : 0);
  let type = 'afinidad', reason = '';
  if (aiOk) { type = aiS.type || 'negocio'; reason = aiS.reason; }
  else if (ab.length || ba.length) { type = 'negocio'; reason = ab.length ? __('{0} ofrece {1}, que {2} busca.', firstName(a.name), words(offersText(a), new Set(ab)).join(', '), firstName(b.name)) : __('{0} ofrece {1}, que {2} busca.', firstName(b.name), words(offersText(b), new Set(ba)).join(', '), firstName(a.name)); }
  else if (ai.length || bi.length) { type = 'negocio'; reason = ai.length ? __('{0} puede ayudar con {1}, que a {2} le interesa.', firstName(a.name), words(offersText(a), new Set(ai)).join(', '), firstName(b.name)) : __('{0} puede ayudar con {1}, que a {2} le interesa.', firstName(b.name), words(offersText(b), new Set(bi)).join(', '), firstName(a.name)); }
  else if (shared.length) reason = __('Comparten: {0}.', words(interestsText(a), new Set(shared)).join(', '));
  // misma ciudad: suma un poco (se pueden ver en persona); no cambia si la sugerencia aparece o no
  // lo que busca no se confirma hace meses: pesa menos (ver K.seeksFactor) y se avisa
  if (!aiOk && m.stale && (ab.length || ba.length)) reason += __(' Ojo: hace meses que no se confirma lo que busca.');
  return { score: score + (K.samePlace(a, b) === 'city' ? 0.4 : 0), type, reason, ok: aiOk || m.ok, m, ai: aiOk ? +aiS.score || 6 : 0 };
}

// ---------- predictor de fruto ----------
// Señales de un par en este momento (lo que se guarda en la intro y lo que mira el predictor): ver K.FRUIT_FEATS
const LINK_FRESH = { vigente: 1, tibia: 0.5, vieja: 0, sin_registro: 0.4 };
const r2 = (v) => Math.round(v * 100) / 100;
let _co = null;
const collective = () => _co || (_co = K.collectiveRate(S.data.settings?.collective || null));
function pairSignals(a, b, type, pre) {
  const A = C(a), B = C(b); if (!A || !B) return null;
  const m = pre?.m || K.matchPair(T(A), T(B), wordWeight, 'amplia');
  const aiS = pre ? null : aiOf(A.id, B.id);
  const adj = adjacency(); const nb = adj.get(B.id); const cm = nb ? [...(adj.get(A.id) || [])].filter((x) => nb.has(x)).length : 0;
  const acs = [acceptOf(A.id), acceptOf(B.id)].filter((x) => x != null);
  const sig = { v: 1, biz: r2(m.biz), soft: r2(m.soft), ai: pre ? pre.ai : aiS ? +aiS.score || 6 : 0, cl: ((A.closeness || 2) + (B.closeness || 2)) / 2, fr: (LINK_FRESH[vigOf(A).link] + LINK_FRESH[vigOf(B).link]) / 2, cm,
    sg: groupOf(A) === groupOf(B) ? 1 : 0, sc: K.samePlace(A, B) === 'city' ? 1 : 0, ob: outcomeBoost()(groupOf(A), groupOf(B)), co: collective()(K.rubroKey(A), K.rubroKey(B), type || 'negocio'),
    mo: momentOf(A, B, m), fa: Math.max(recentIntros(A.id), recentIntros(B.id)), ac: acs.length ? Math.min(...acs) : null };
  // la chance que se le dio en este momento: de que sirva (pf) y de que acepten (pa). Queda guardada para medir si acierta.
  sig.pf = fruit().predict(sig); sig.pa = accept().predict(sig);
  return sig;
}
// El momento: una intro vale más cuando acaba de pasar algo. Lo que busca se cargó o confirmó hace poco (1), hay una
// novedad reciente de alguno (0,8), viajás pronto a la ciudad de alguno (0,7) o lo conociste hace poco (0,6).
function momentOf(A, B, m) {
  const fresh = (c) => c.seeksAt && daysSince(c.seeksAt) <= 30;
  if ((m.ab.length && fresh(B)) || (m.ba.length && fresh(A))) return 1;
  if ([A, B].some((c) => (c.events || []).some((e) => e.at && daysSince(e.at) <= 45))) return 0.8;
  const d0 = today(); const soon = S.data.trips.filter((t) => (t.to || t.from || '') >= d0 && t.from && daysUntil(t.from) <= 21);
  if (soon.some((t) => [A, B].some((c) => K.samePlace(c, t)))) return 0.7;
  if ([A, B].some((c) => daysSince(metAt(c)) <= 30)) return 0.6;
  return 0;
}
// Cuántas intros le pediste o le hiciste a alguien en los últimos 30 días (cansancio) y si suele decir que sí
let _ri = null, _as = null;
function recentIntros(id) {
  if (!_ri) { _ri = new Map(); S.data.intros.forEach((i) => { if (['descartada', 'pospuesta'].includes(i.status) || !i.date || daysSince(i.date) > 30) return; [i.a, i.b].forEach((x) => _ri.set(+x, (_ri.get(+x) || 0) + 1)); }); }
  return _ri.get(+id) || 0;
}
const acceptOf = (id) => K.acceptRate((_as || (_as = K.acceptStats(S.data.intros))).get(+id));
// Sugerencias que viste varios días y dejaste pasar: enseñan un poco (ver logShown)
const ignoredSugs = () => (S.data.settings?.sugLog || []).filter((x) => x.sig && x.n >= 4 && daysSince(x.d) >= 30 && !S.data.intros.some((i) => pairKey(i.a, i.b) === x.k)).map((x) => ({ sig: x.sig, status: 'ignorada', date: x.l }));
let _fm = null;
const fruit = () => _fm || (_fm = K.fruitModel([...S.data.intros.filter((i) => i.sig), ...ignoredSugs()], { today: today() }));
let _am = null; // ¿van a decir que sí?: otro modelo, que aprende de quién aceptó y quién no
const accept = () => _am || (_am = K.acceptModel(S.data.intros.filter((i) => i.sig), { today: today() }));
// Las intros que no se cargaron desde la app (el copiloto, el conector, el bot de Discord, la red de agentes) llegan sin
// señales ni palabras, y sin eso el predictor, lo que aprende por palabra y "¿Acierta?" no las ven. La primera vez que
// la app las ve se completan, si son de los últimos 3 días: así las señales son casi las de ese momento. Se calculan
// como si esas intros todavía no existieran (si no, se contarían a sí mismas en el cansancio y en quién dijo que sí).
const BACKFILL_DAYS = 3; const _bf = new Set();
function backfillSignals() {
  if (S.offline) return;
  const todo = S.data.intros.filter((i) => i.id && !i.sig && !_bf.has(i.id) && i.date && daysSince(i.date) <= BACKFILL_DAYS && C(i.a) && C(i.b)).slice(0, 20);
  if (!todo.length) return; todo.forEach((i) => _bf.add(i.id));
  const all = S.data.intros; const skip = new Set(todo); let ready = [];
  try {
    S.data.intros = all.filter((i) => !skip.has(i)); invalidate();
    ready = todo.map((i) => { const sig = pairSignals(i.a, i.b, i.type); return sig ? { i, sig: { ...sig, bf: 1 }, tokens: Array.isArray(i.tokens) && i.tokens.length ? i.tokens : pairTokens(i.a, i.b) } : null; }).filter(Boolean);
  } catch (_) { /* sin señales: quedan como estaban */ } finally { S.data.intros = all; invalidate(); }
  ready.forEach(({ i, sig, tokens }) => api('PUT', `/api/intro/${i.id}`, { ...i, sig, tokens }).then(() => { Object.assign(i, { sig, tokens }); invalidate(); }).catch(() => {}));
}
// Una intro marcada "Dio fruto" desde el aviso (sin abrir la app) llega sin las palabras del cruce, que es de lo que
// aprende el predictor: se completan la primera vez que la app la ve, como al marcarla desde acá.
function backfillFruit() {
  if (S.offline) return;
  S.data.intros.filter((i) => i.id && i.status === 'dio_fruto' && i.fruitVia === 'aviso' && C(i.a) && C(i.b)).slice(0, 20).forEach((i) => {
    const { fruitVia, ...rest } = i; const next = { ...rest, tokens: Array.isArray(i.tokens) && i.tokens.length ? i.tokens : pairTokens(i.a, i.b) };
    api('PUT', `/api/intro/${i.id}`, next).then(() => { delete i.fruitVia; i.tokens = next.tokens; invalidate(); }).catch(() => {});
  });
}
// Una vez por día anota cuáles sugerencias te mostró (las primeras), con sus señales. Sin esto solo se sabría de las
// que tocaste; las que ignorás también dicen algo.
function logShown(list) {
  const d0 = today(); if (S.offline || !list.length || LS.get('red.sugLogDay', '') === d0) return; LS.set('red.sugLogDay', d0);
  const log = (S.data.settings.sugLog || []).filter((x) => { const [a, b] = String(x.k).split('-'); return C(a) && C(b) && !related(a, b) && !S.data.intros.some((i) => pairKey(i.a, i.b) === x.k); });
  list.forEach((s) => { const k = pairKey(s.a, s.b); const e = log.find((x) => x.k === k); if (e) { if (e.l !== d0) { e.l = d0; e.n = (e.n || 1) + 1; } } else if (s.sig) log.push({ k, d: d0, l: d0, n: 1, sig: s.sig }); });
  const out = log.slice(-200); S.data.settings.sugLog = out; api('PUT', '/api/settings', { sugLog: out }).catch(() => {});
}

let _sugs = null; let _ob = null;
// los cruces de rubros que te dieron fruto suben; los que descartaste, bajan
const outcomeBoost = () => _ob || (_ob = K.outcomeBoost(S.data.intros, (id) => (C(id) ? groupOf(C(id)) : ''), today()));
function computeSuggestions(level) {
  const cs = S.data.contacts; const out = []; const near = []; const seen = new Set(); const L = K.SUG_LEVELS[level]; const AMP = K.SUG_LEVELS.amplia;
  // Las de Claude y las de reglas van en una sola escala. Se ordena por la chance de que acepten y además sirva (p).
  const item = (a, b, type, reason, pre, ai) => { const sig = pairSignals(a.id, b.id, type, pre); const p = Math.round(sig.pf * sig.pa * 1000) / 1000; return { a: a.id, b: b.id, type, reason, sig, pf: sig.pf, pa: sig.pa, p, score: p, ...(ai ? { ai: true } : {}) }; };
  aiPairs().forEach((x, k) => { const a = C(x.a), b = C(x.b); if (related(a.id, b.id) || introExists(a.id, b.id) || (+x.score || 6) < L.ai) return; seen.add(k); out.push(item(a, b, x.type || 'negocio', x.reason, { m: K.matchPair(T(a), T(b), wordWeight, 'amplia'), ai: +x.score || 6 }, true)); });
  // Solo se evalúan los pares que comparten alguna palabra (o un sinónimo) entre ofrece/busca/le interesa
  for (const [ia, ib] of K.candidatePairs(cs.map((c) => ({ id: c.id, ...T(c) })))) {
    const a = C(ia), b = C(ib); const k = pairKey(a.id, b.id);
    if (seen.has(k) || related(a.id, b.id) || introExists(a.id, b.id)) continue;
    const p = pairInfo(a, b, level);
    if (p.ok && p.reason) { out.push(item(a, b, p.type, p.reason, { m: p.m, ai: p.ai })); continue; }
    // no llega al nivel elegido, pero en "amplia" sí: candidata a "para probar" (se mira el puntaje, sin recalcular)
    if (level !== 'amplia' && (K.matchOk(p.m, 'amplia') || (+(aiOf(a.id, b.id) || {}).score || 0) >= AMP.ai)) near.push({ a, b, s: p.m.score });
  }
  // variedad: cada vez que alguien ya apareció, su próxima sugerencia baja (una persona no ocupa media lista)
  const list = K.diversify(out.sort((p, q) => q.p - p.p || pairKey(p.a, p.b).localeCompare(pairKey(q.a, q.b))).slice(0, 300), { key: 'p', max: 40 });
  // explorar: hasta dos cruces que hoy no sugeriría, marcados "para probar" y lejos de los primeros lugares. Sin esto
  // el predictor solo aprende de lo que ya pone arriba. Se eligen entre los mejores de toda la red (no entre los
  // primeros que aparecen, que eran siempre de tus contactos más viejos), y suma probar con gente sin intros todavía.
  const maybe = near.sort((x, y) => y.s - x.s || pairKey(x.a.id, x.b.id).localeCompare(pairKey(y.a.id, y.b.id))).slice(0, 40)
    .map(({ a, b }) => { const w = pairInfo(a, b, 'amplia'); return w.ok && w.reason ? item(a, b, w.type, w.reason, { m: w.m, ai: w.ai }) : null; }).filter(Boolean);
  K.pickExplore(maybe, 2, today(), (x) => (x.sig && x.sig.ac == null ? 1.25 : 1)).forEach((x, n) => list.splice(Math.min(list.length, 4 + n * 5), 0, { ...x, explore: true, sig: { ...x.sig, ex: 1 } }));
  return list;
}
// Todas (con las de "para probar") para la lista de Conectar; el resto de la app usa solo las firmes.
function suggestionsAll() { return _sugs || (_sugs = computeSuggestions(sugLevel())); }
let _sugsMain = null;
function suggestions() { return _sugsMain || (_sugsMain = suggestionsAll().filter((x) => !x.explore)); }

let _bc = null;
const betweenness = () => _bc || (_bc = K.betweenness(adjacency()));
// vínculos por pareja (para su fuerza y fecha); el camino más cálido pasa por los vínculos fuertes
let _rm = null;
const relMap = () => _rm || (_rm = new Map(S.data.relations.map((r) => [pairKey(r.a, r.b), r])));
// arrancar por alguien con quien hace mucho que no hablás cuesta más (K.vigenciaCost)
// Pedirle algo a alguien cuesta más si ya le debés favores y menos si las intros con esa persona dieron fruto (K.askCost).
// Las mismas cuentas usan el copiloto (tools.js) y la red extendida (ext.js), así todos eligen el mismo camino.
let _ak = null;
const askCostOf = (id) => (_ak || (_ak = K.askCosts(S.data.favors, S.data.intros, today()))).get(+id) || 0;
const startCostOf = (c) => K.startCost(vigOf(c), askCostOf(c.id));
const pathCosts = () => { const d0 = today(); return [(a, b) => K.linkCost(relMap().get(pairKey(a, b)), d0), startCostOf]; };
// el origen es siempre "vos": un solo árbol de caminos por cambio en los datos alcanza para todos los destinos
let _wt = null;
const warmPath = (targetId) => (_wt || (_wt = K.warmTree(S.data.contacts, adjacency(), ...pathCosts()))).path(targetId);
// hasta 3 caminos que arrancan por gente distinta, por si el primero no puede
const warmPaths = (targetId, k = 3) => K.warmPaths(S.data.contacts, adjacency(), targetId, ...pathCosts(), k);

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
  agent: sv('<circle cx="5" cy="12" r="2.5"/><circle cx="19" cy="6" r="2.5"/><circle cx="19" cy="18" r="2.5"/><path d="M7.3 11l9.4-4M7.3 13l9.4 4"/>'),
  gear: sv('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06A1.65 1.65 0 004.6 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06A1.65 1.65 0 009 4.6a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"/>', 20),
  bell: sv('<path d="M6 8a6 6 0 0112 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 20a2 2 0 004 0"/>', 20),
  expand: sv('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', 18),
  play: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>',
  pause: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>',
  edit: sv('<path d="M4 20h4L20 8l-4-4L4 16z"/>', 16),
  qr: sv('<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4z"/><path d="M14 14h2v2h-2zM18 14h2M14 18v2M18 18h2v2"/>', 20),
  camera: sv('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>', 20),
  check: sv('<path d="M5 12l5 5L20 7"/>', 20),
  download: sv('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>', 16),
  today: sv('<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>'),
  copy: sv('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 012-2h10"/>', 16),
  pin: sv('<path d="M12 21s-6-5.5-6-11a6 6 0 0112 0c0 5.5-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>', 13),
  lock: sv('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>', 13),
  spark: sv('<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/>', 16),
};
const av = (c, cls = '') => `<div class="av ${cls}" style="background:${colorOf(c)}">${esc(initials(c?.name))}</div>`;
const aiBadge = `<span class="tag ai-tag">${__('IA')}</span>`;
const lockBadge = (c) => (c?.private ? `<span class="tag priv-tag" title="${__('Privado: no se comparte con Claude')}">${__('{0} privado', I.lock)}</span>` : '');

// ---------------- comunidad: la app enfocada ----------------
// Quien se sumó con el link de una comunidad ve lo que lo lleva a su primera presentación: Hoy, llegar a alguien, su red
// y Conectar. El resto (mesa, árbol, Dinámicas, Ideas, viajes, eventos, objetivos) no aparece. Los datos no cambian.
const focus = () => !!(S.me && (S.me.community || S.me.hosted) && S.me.pro); // quien entró por una comunidad o por la invitación de alguien de confianza
const FOCUS_HIDDEN = new Set(['dinamicas', 'ideas', 'mesa', 'arbol', 'viajes', 'viaje', 'eventos', 'evento', 'objetivos', 'objetivo']);

// ---------------- router ----------------
function route() { return (location.hash.replace(/^#\/?/, '') || 'hoy').split('/'); }
function go(h) { if (location.hash === '#/' + h) render(); else location.hash = '#/' + h; }
window.addEventListener('hashchange', render);

function shell(content, tab) {
  if (tab === 'form') return `<div class="wrap">${content}</div>`;
  const tabs = focus() ? [['hoy', __('Hoy'), I.today], ['agentes', __('Llegar'), I.search], ['red', __('Red'), I.red], ['conectar', __('Conectar'), I.con]] : [['hoy', __('Hoy'), I.today], ['red', __('Red'), I.red], ['dinamicas', __('Dinámicas'), I.din], ['conectar', __('Conectar'), I.con], ['ideas', 'Ideas', I.idea]];
  return `<div class="wrap has-nav">${content}</div>
  <button class="fab" data-act="fab" aria-label="${__('Agregar')}" title="${__('Agregar (N)')}">${I.plus}</button>
  <nav class="nav" aria-label="${__('Secciones')}"><div class="nav-top"><div class="brand">Red</div><button class="btn primary full nav-add" data-act="fab">${__('{0}Agregar', I.plus)}</button></div>${tabs.map(([k, l, ic]) => `<button class="${tab === k ? 'on' : ''}" data-go="${k}"${tab === k ? ' aria-current="page"' : ''}>${ic}${l}</button>`).join('')}<div class="nav-sep"></div>${S.ai ? `<button class="nav-extra${tab === 'copiloto' ? ' on' : ''}" data-go="copiloto">${__('{0}Copiloto', I.spark)}</button>` : ''}${S.me && S.me.pro && !focus() ? `<button class="nav-extra${tab === 'agentes' ? ' on' : ''}" data-go="agentes">${__('{0}Red de agentes', I.con)}</button>` : ''}<button class="nav-extra" data-go="buscar">${__('{0}Buscar', I.search)}</button><button class="nav-extra${tab === 'ajustes' ? ' on' : ''}" data-go="ajustes">${__('{0}Ajustes', I.gear)}</button></nav>`;
}
// En el celular la red de agentes no entra en la barra de abajo: su entrada va arriba, al lado de Ajustes y Buscar
const proEntry = () => (window.RedPro && window.RedPro.on() && !focus() ? `<button class="icon-btn" data-go="agentes" aria-label="${__('Red de agentes')}">${I.agent}</button>` : '');
const header = (title, right = '') => `<div class="row" style="justify-content:space-between;margin-bottom:8px"><button class="icon-btn" data-act="back" aria-label="${__('Volver')}">${I.back}</button><div class="b">${title}</div>${right || '<span style="width:44px"></span>'}</div>`;

function render() {
  let [p, id, sub] = route();
  if (focus() && FOCUS_HIDDEN.has(p)) { history.replaceState(null, '', '#/hoy'); p = 'hoy'; }
  if (allPeers().length && S.peerIdx?.key !== peerKey() && !S.peerBusy) { S.peerBusy = true; peerIndex().finally(() => { S.peerBusy = false; if (['contacto', 'quien', 'ajustes', 'extendida', 'buscar', 'red'].includes(route()[0])) render(); }); }
  if (p === 'qr') { history.replaceState(null, '', '#/hoy'); render(); sheetMeet(); return; }
  if (p === 'voz') { history.replaceState(null, '', '#/hoy'); render(); if (S.ai) sheetVoiceContact(); return; }
  if (p === 'bandeja' && id) { const it = S.data.inboxs.find((x) => x.id === +id); if (it) { openInbox(it); return; } }
  const views = { hoy: vHoy, red: vRed, dinamicas: vDin, conectar: vCon, ideas: vIdeas, contacto: () => vContact(+id), editar: () => vEdit(id === 'nuevo' ? null : +id), encuentro: () => vEncuentro(id ? +id : null), compartido: () => vEncuentro(null), buscar: vSearch, copiloto: vCopiloto, agentes: () => (window.vAgentes ? window.vAgentes() : vHoy()), bienvenida: () => (window.vBienvenida && S.me?.pro ? window.vBienvenida() : vHoy()), bandeja: vInbox, resumen: vResumen, ajustes: () => vAjustes(id), cercanos: vCercanos, extendida: () => vExt(id, sub), admin: vAdmin, mesa: vMesa, llegar: vLlegar, quien: vQuien, importar: vImport, duplicados: vDupes, grupo: () => vGrupo(id), mundo: () => vMundo(+id), repaso: vRepaso, papelera: vPapelera, arbol: () => vArbol(id ? +id : null), viajes: vViajes, viaje: () => vViaje(+id), eventos: vEventos, evento: () => vEvento(+id), objetivos: vGoals, objetivo: () => vGoal(+id), ronda: vRonda };
  // re-render de la misma pantalla (ej: cambiar cercanía, marcar intro): no saltar arriba
  const same = render.last === location.hash; const y = window.scrollY; render.last = location.hash;
  if (!same && !$sheet.classList.contains('hidden')) closeSheet(); // al cambiar de pantalla no queda un panel abierto encima
  if (!same && p !== 'buscar') S.sel = null;
  if (p !== 'cercanos') S.cercOrder = null; // al volver a Tus más cercanos, el orden se arma de nuevo
  S.dirty = false; refreshTC();
  $app.innerHTML = (views[p] || vHoy)(); cpInit($app);
  // para lectores de pantalla: el contenido es la región principal y los títulos de sección son encabezados
  const wrap = $app.querySelector('.wrap'); if (wrap) wrap.setAttribute('role', 'main');
  $app.querySelectorAll('.section').forEach((x) => { if (x.tagName !== 'SUMMARY') { x.setAttribute('role', 'heading'); x.setAttribute('aria-level', '2'); } });
  window.scrollTo(0, same ? y : 0);
  if (p === 'red') afterRed(); else stopPlay();
  bindZoom();
  if (p === 'hoy') loadMeetings();
  if (p === 'hoy' && window.RedTour && !focus()) window.RedTour.auto(); // la primera vez, el recorrido arranca solo
  if ((p === 'hoy' || p === 'agentes' || p === 'bienvenida') && window.RedPro) window.RedPro.load(); // PRO: lo que espera tu respuesta en la red de agentes
  // aviso de "en 30 min tenés reunión": abre la ficha con el brief
  if (p === 'contacto' && sub === 'brief') { history.replaceState(null, '', '#/contacto/' + id); render.last = location.hash; const c = C(+id); if (S.ai && c && !c.private) openBrief(c.id); }
  markJobButtons();
  if (p === 'ajustes' && !S.admin && S.authed && !S.offline) loadAdmin().then(() => { if (route()[0] === 'ajustes') render(); }).catch(() => {});
}

// ---------------- red extendida: gente que tus contactos conocen y vos no ----------------
// Solo qué hace, qué es de quien la conoce y dónde está: nunca teléfonos ni mails de terceros.
// status: 'ok' (cargado) · 'nuevo' (te lo contaron por el link, falta que lo confirmes) · 'pendiente' (le preguntaste a alguien y falta la respuesta)
const EXT_REVIEW_DAYS = 365;
const extOk = (e) => (!e.status || e.status === 'ok') && C(e.via);
const extsOf = (id) => S.data.exts.filter((e) => extOk(e) && +e.via === +id);
const extTitle = (e) => (e.name ? `${e.name} · ${e.role}` : e.role || __('Alguien'));
const extRel = (e) => (e.relation ? `${e.relation} de ${firstName(cname(e.via))}` : __('lo conoce {0}', firstName(cname(e.via))));
const extDot = '<span aria-hidden="true" style="width:28px;height:28px;flex:none;border-radius:50%;border:1.5px dashed var(--mut)"></span>';
function extMatches(q) {
  const qt = q instanceof Set ? q : tokens(q); if (!qt.size) return [];
  return S.data.exts.filter(extOk).map((e) => ({ e, s: overlap(qt, tokens([e.role, e.rubro, e.name, e.city, e.company].join(' '))).length })).filter((x) => x.s)
    .sort((a, b) => b.s - a.s || (C(b.e.via).closeness || 2) - (C(a.e.via).closeness || 2)).map((x) => x.e);
}
const extCard = (e) => `<div class="card row">${extDot}<div class="grow clickable small" data-act="extedit" data-id="${e.id}"><b>${esc(extTitle(e))}</b><div class="tiny muted">${esc([extRel(e), e.city].filter(Boolean).join(' · '))}</div></div><button class="btn sm" data-act="extintro" data-id="${e.id}">${__('Pedir intro a {0}', esc(firstName(cname(e.via))))}</button></div>`;
const extIntroMsg = (e) => { const v = C(e.via); return __('Hola {0}! ¿Cómo andás? Te quería pedir un favor: ¿me presentarías a {1}{2}? Te cuento para qué cuando hablemos.', firstName(v.name), e.name || (e.relation ? (__('tu') + ' ') + e.relation : __('la persona que me contaste')), e.role ? ` (${e.role})` : ''); };
// A quién preguntarle "¿conocés a alguien que…?" cuando nadie de tu red lo hace: los más cercanos que más gente conocen,
// primero los que son de algo afín.
function askers(r) {
  const af = (r?.afines || []).map((x) => C(x.id)).filter(Boolean);
  const hubs = S.data.contacts.filter((c) => (c.closeness || 2) >= 3).sort((a, b) => (adjacency().get(b.id)?.size || 0) + (b.closeness || 2) * 2 - (adjacency().get(a.id)?.size || 0) - (a.closeness || 2) * 2);
  return [...new Map([...af, ...hubs].map((c) => [c.id, c])).values()].slice(0, 3);
}
function sheetExt(o = {}) {
  const v = o.via && C(o.via) ? +o.via : null; const isNew = !o.id || o.status !== 'ok';
  openSheet(`<h2>${isNew ? __('Alguien que conoce') + (v ? ` ${esc(firstName(cname(v)))}` : '') : esc(extTitle(o))}</h2><div class="small muted" style="margin:-4px 0 10px">${__('{0}Solo qué hace y qué es de quien lo conoce. Sin teléfonos ni mails.', o.viaName && !v ? `${__('Te lo contó <b>{0}</b>, que no está en tu red: elegí a quién se lo anotás.', esc(o.viaName))} ` : '')}</div>
  <form id="fext" data-id="${o.id || ''}">
  <label for="x-via-q">${__('Quién lo conoce')}</label>${cpick('x-via', { value: v, create: true, label: __('Quién lo conoce') })}
  <label for="x-role">${__('A qué se dedica')}</label><input id="x-role" required value="${esc(o.role || '')}" placeholder="${__('Ej: escribana, tiene una bodega')}">
  <div class="grid2"><div><label for="x-rel">${__('Qué es de esa persona')}</label><input id="x-rel" value="${esc(o.relation || '')}" placeholder="${__('Ej: cuñado, ex socio…')}"></div><div><label for="x-name">${__('Nombre (opcional)')}</label><input id="x-name" value="${esc(o.name || '')}"></div></div>
  <label for="x-co">${__('Empresa (opcional)')}</label><input id="x-co" value="${esc(o.company || '')}">
  <div class="grid2"><div><label for="x-rub">${__('Rubro (opcional)')}</label><input id="x-rub" data-rubsug autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" value="${esc(o.rubro || '')}"></div><div><label for="x-city">${__('Dónde está (opcional)')}</label><input id="x-city" value="${esc(o.city || '')}"></div></div>
  <div class="row sheet-actions"><button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow">${__('Guardar')}</button></div>
  ${o.id && o.status === 'ok' ? `<div class="row" style="margin-top:8px;flex-wrap:wrap"><button type="button" class="btn sm" data-act="extpromote" data-id="${o.id}">${__('Ya lo conocí: pasarlo a contacto')}</button><button type="button" class="btn sm" data-act="extintro" data-id="${o.id}">${__('Pedir intro')}</button><button type="button" class="btn sm" data-act="extdel" data-id="${o.id}" style="color:var(--red)">${__('Borrar')}</button></div>` : ''}</form>`);
}
async function extSaveForm(f) {
  const via = cpVal('x-via')[0]; const v = (x) => document.getElementById(x).value.trim();
  if (!via) { toast(__('Elegí quién lo conoce')); return; } if (!v('x-role')) { toast(__('Contame a qué se dedica')); return; }
  const id = +f.dataset.id || null; const old = id ? S.data.exts.find((e) => e.id === id) || {} : {};
  const r = await save('ext', { ...old, via, role: v('x-role'), relation: v('x-rel'), name: v('x-name'), rubro: snapRubro(v('x-rub')), city: v('x-city'), company: v('x-co'), status: 'ok', viaName: '', date: old.date || today(), reviewedAt: today(), source: old.source || 'manual' });
  S.data.exts = S.data.exts.filter((e) => e.id !== r.id).concat(r); if (old.status && old.status !== 'ok') checkinDone();
  closeSheet(); render(); toast(__('Anotado: {0} conoce a {1}', firstName(cname(via)), extTitle(r)));
}
async function extPromote(e) {
  const nm = e.name || e.role.charAt(0).toUpperCase() + e.role.slice(1);
  const c = await save('contact', { name: nm, company: e.company || '', rubros: e.rubro ? [{ name: e.rubro, role: e.role }] : [], canHelp: e.role, city: e.city || '', closeness: 2, introducedBy: +e.via, metAt: today() });
  S.data.contacts.push(c); await ensureRelation(c.id, +e.via, 'presentado'); await del('ext', e.id); S.data.exts = S.data.exts.filter((x) => x.id !== e.id);
  closeSheet(); go('contacto/' + c.id); toast(__('{0} ya es contacto: te lo presentó {1}', nm, firstName(cname(e.via))));
}

// ---------------- tu minuto de la semana: 3 preguntas de un toque para que los datos sigan al día ----------------
const weekKey = () => { const d = new Date(today() + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return 'red.checkin.' + d.toISOString().slice(0, 10); };
const CHECKIN_MAX = 3;
const checkinCount = () => +LS.get(weekKey(), 0) || 0;
function checkinDone() { LS.set(weekKey(), checkinCount() + 1); }
function checkinQuestions() {
  const out = []; const d0 = today();
  S.data.exts.filter((e) => e.status === 'nuevo').forEach((e) => out.push({ k: 'xn' + e.id, kind: 'extnew', e }));
  S.data.exts.filter((e) => e.status === 'pendiente' && C(e.via) && daysSince(e.date || d0) >= 2).forEach((e) => out.push({ k: 'xp' + e.id, kind: 'extask', e }));
  K.staleSeeks(S.data.contacts.map((c) => ({ ...c, seeksAt: c.seeksAt || c.reviewedAt })), d0).slice(0, 3).forEach((c) => out.push({ k: 'sk' + c.id, kind: 'seeks', c }));
  rondaReplyQs().slice(0, 3).forEach((q) => out.push(q));
  graphAsks().slice(0, 3).forEach((p) => out.push({ k: 'kn' + pairKey(p.a, p.b), kind: 'know', p }));
  S.data.exts.filter((e) => extOk(e) && daysSince(e.reviewedAt || e.date || d0) >= EXT_REVIEW_DAYS).slice(0, 2).forEach((e) => out.push({ k: 'xr' + e.id, kind: 'extrev', e }));
  // intercaladas: no tres preguntas iguales seguidas
  const by = new Map(); out.forEach((q) => { if (!by.has(q.kind)) by.set(q.kind, []); by.get(q.kind).push(q); });
  const mixed = []; while ([...by.values()].some((l) => l.length)) by.forEach((l) => { if (l.length) mixed.push(l.shift()); });
  const hide = hoyHidden(); return mixed.filter((q) => !hide.has(q.k));
}
function checkinCard() {
  const qs = checkinQuestions(); const n = checkinCount(); const urgent = qs.filter((q) => q.kind === 'extnew');
  if (!qs.length || (n >= CHECKIN_MAX && !urgent.length)) return '';
  const q = n >= CHECKIN_MAX ? urgent[0] : qs[0]; const b = (act, label, extra = '', primary = false) => `<button class="btn sm${primary ? ' primary' : ''}" data-act="${act}" ${extra}>${label}</button>`;
  let body = '', acts = '';
  if (q.kind === 'extnew') { const e = q.e; body = `${__('<b>{0} te contó que conoce a {1}</b>{2}', esc(e.via && C(e.via) ? cname(e.via) : e.viaName || __('Alguien')), esc(extTitle(e)), e.relation ? `<br><span class="muted">${esc(e.relation)}${e.city ? ' · ' + esc(e.city) : ''}</span>` : '')}`; acts = b('extaccept', __('Guardar'), `data-id="${e.id}"`, true) + b('extdel', __('Descartar'), `data-id="${e.id}" data-ck="1"`); }
  if (q.kind === 'extask') { const e = q.e; body = `<b>${__('¿Qué te respondió {0} sobre «{1}»?', esc(firstName(cname(e.via))), esc(e.role))}</b>`; acts = b('extaccept', __('Conoce a alguien'), `data-id="${e.id}"`, true) + b('extdel', __('No conoce'), `data-id="${e.id}" data-ck="1"`) + b('extlater', __('Todavía no'), `data-id="${e.id}"`); }
  if (q.kind === 'seeks') { const c = q.c; body = `<b>${__('¿{0} sigue buscando «{1}»?', esc(firstName(c.name)), esc(c.seeks))}</b><br><span class="muted">${__('Lo usan las sugerencias de intros.')}</span>`; acts = b('ckseek', __('Sigue'), `data-id="${c.id}" data-v="si"`, true) + b('ckseek', __('Ya no'), `data-id="${c.id}" data-v="no"`) + b('profile', __('Cambió'), `data-id="${c.id}"`) + b('claimlink', __('Que lo cuente {0}', esc(firstName(c.name))), `data-id="${c.id}"`); }
  if (q.kind === 'know') { const p = q.p; body = `<b>${__('¿{0} y {1} se conocen?', esc(cname(p.a)), esc(cname(p.b)))}</b><br><span class="muted">${esc(p.why.join(' · '))}</span>`; const ab = `data-a="${p.a}" data-b="${p.b}"`; acts = b('gknow', __('Mucho'), `${ab} data-v="1" data-s="3"`, true) + b('gknow', __('Un poco'), `${ab} data-v="1" data-s="1"`) + b('gknow', 'No', `${ab} data-v="0"`) + b('gknow', __('No sé'), `${ab} data-v="skip"`); }
  if (q.kind === 'reply') { const c = q.c; body = `<b>${__('¿{0} te contestó?', esc(firstName(c.name)))}</b><br><span class="muted">${__('Le escribiste en la ronda. Así sé quién responde.')}</span>`; acts = b('rreply', __('Sí, hablamos'), `data-id="${c.id}" data-v="si"`, true) + b('rreply', __('Todavía no'), `data-id="${c.id}" data-v="no"`); }
  if (q.kind === 'extrev') { const e = q.e; body = `<b>${__('¿{0} sigue conociendo a {1}?', esc(firstName(cname(e.via))), esc(extTitle(e)))}</b><br><span class="muted">${__('Lo anotaste hace más de un año.')}</span>`; acts = b('extkeep', __('Sí'), `data-id="${e.id}"`, true) + b('extdel', __('Borrar'), `data-id="${e.id}" data-ck="1"`); }
  return `<div class="card col" style="gap:8px;border-color:var(--teal)"><div class="row" style="justify-content:space-between"><span class="tiny" style="color:var(--teal)">${__('Tu minuto de la semana{0}', n < CHECKIN_MAX ? (' ' + __('· {0} de {1}', n + 1, Math.min(CHECKIN_MAX, n + qs.length))) : '')}</span><button class="icon-btn" style="width:32px;height:32px" data-act="ckskip" data-k="${esc(q.k)}" aria-label="${__('Saltear esta pregunta')}">${I.x}</button></div><div class="small" style="line-height:1.45">${body}</div><div class="row" style="flex-wrap:wrap;gap:8px">${acts}</div></div>`;
}

// ---------------- grupo de WhatsApp → quiénes se conocen ----------------
function waResult() {
  const W = S.wa; if (!W) return '';
  const ok = W.list.filter((x) => x.id); const miss = W.list.filter((x) => !x.id); const on = ok.filter((x) => x.on);
  const pairs = (on.length * (on.length - 1)) / 2;
  return `<div class="section">${__('{0} en el grupo · {1} de tu red', W.list.length, ok.length)}</div>
  ${ok.length ? `<div class="list-check">${ok.map((x) => `<label class="check"><input type="checkbox" class="wa-on" data-id="${x.id}" ${x.on ? 'checked' : ''}><span class="grow">${esc(cname(x.id))}${norm(cname(x.id)) !== norm(x.name) ? `<span class="tiny muted"> ${__('· en el chat: {0}', esc(x.name))}</span>` : ''}</span></label>`).join('')}</div>` : `<div class="small muted">${__('Nadie del grupo está en tu red con el mismo nombre o teléfono.')}</div>`}
  ${miss.length ? `<div class="tiny muted" style="margin-top:8px;line-height:1.5">${__('No están en tu red: {0}{1}', esc(miss.slice(0, 20).map((x) => x.name).join(', ')), miss.length > 20 ? (' ' + __('y {0} más', miss.length - 20)) : '')}</div>` : ''}
  ${on.length >= 2 ? `<button class="btn primary full" style="margin-top:12px" data-act="wasave">${__('Anotar que se conocen ({0} vínculo{1})', pairs, pairs === 1 ? '' : 's')}</button>` : ''}`;
}
// Un chat leído: si son dos personas es un 1 a 1 (anota cuándo hablaron); si son más, es un grupo
function waRead(text, file = '') {
  const sm = K.chatSummary(text);
  if (!sm.count) { toast(__('No encontré mensajes: exportá el chat "sin archivos"')); return; }
  if (sm.people.length > 2) { const ta = document.getElementById('wa-text'); if (ta) ta.value = text.slice(0, 200000); return waParse(text); }
  // 1 a 1: de los dos, el que está en tu red (el otro sos vos)
  const m = K.matchNames(sm.people.map((p) => p.name), S.data.contacts).filter((x) => x.id);
  const fromFile = !m.length && file ? K.matchNames([file.replace(/^WhatsApp Chat (with|con) |^Chat de WhatsApp con |\.txt$/gi, '').trim()], S.data.contacts).filter((x) => x.id) : [];
  const hit = m.length === 1 ? m[0] : fromFile[0] || null;
  S.wa1 = (S.wa1 || []).filter((x) => !(hit && x.id === hit.id)).concat({ name: hit ? cname(hit.id) : sm.people.map((p) => p.name).join(' ' + __('y') + ' '), id: hit?.id || null, last: sm.last, count: sm.count });
  const el = document.getElementById('wa1-res'); if (el) el.innerHTML = wa1Result();
}
function wa1Result() {
  const L = S.wa1; if (!L || !L.length) return '';
  const todo = L.filter((x) => x.id && (!lastContact(x.id) || x.last > lastContact(x.id)));
  return `<div class="section">${__('Chats 1 a 1 · {0}', L.length)}</div>${L.map((x) => { const lc = x.id && lastContact(x.id); return `<div class="row small" style="padding:4px 0"><span class="grow">${x.id ? `<b>${esc(x.name)}</b>` : `<span class="muted">${esc(x.name)}</span>`}<br><span class="tiny muted">${__('último mensaje {0} · {1} mensaje{2}{3}', fmtDate(x.last), x.count, x.count === 1 ? '' : 's', !x.id ? (' ' + __('· no está en tu red')) : lc && lc >= x.last ? (' ' + __('· ya estaba al día')) : '')}</span></span></div>`; }).join('')}
  ${todo.length ? `<button class="btn primary full" style="margin-top:8px" data-act="wa1save">${__('Anotar {0} contacto{1}', todo.length, todo.length === 1 ? '' : 's')}</button>` : ''}`;
}
function waParse(text) {
  const names = K.chatParticipants(text);
  if (!names.length) { toast(__('No encontré mensajes: exportá el chat "sin archivos" y subí el .txt')); return; }
  if (names.length > 80) toast(__('Es un grupo muy grande: revisá bien a quiénes tildás'));
  S.wa = { list: K.matchNames(names, S.data.contacts).map((x) => ({ ...x, on: !!x.id })) };
  const el = document.getElementById('wa-res'); if (el) el.innerHTML = waResult();
}

// ---------------- objetivos: 2 o 3 cosas que querés lograr; ordenan Hoy, la ronda y a quién escribirle ----------------
const GOAL_MAX = 3;
const activeGoals = () => S.data.goals.filter((g) => (g.status || 'activa') === 'activa');
// Para cada objetivo: quién lo hace, quién conoce a alguien que lo hace (conocidos de tus contactos) y quién te presenta
function goalPeople(g) {
  const r = whoSearch(g.query || g.title); const xm = extMatches(tokens(g.query || g.title));
  return { r, hace: r.hace.filter((x) => C(x.id)), afines: r.afines.filter((x) => C(x.id)), ext: xm, connectors: r.connectors.filter((x) => C(x.id)) };
}
let _gi = null; let _giKey = '';
// id de contacto → objetivos para los que sirve (para ordenar la ronda y quién se enfría)
function goalIndex() {
  const key = activeGoals().map((g) => g.id + ':' + (g.query || g.title)).join('|') + '|' + S.data.contacts.length + '|' + S.data.exts.length;
  if (_gi && _giKey === key) return _gi; _giKey = key; _gi = new Map();
  activeGoals().forEach((g) => { const P = goalPeople(g); [...P.hace, ...P.afines.slice(0, 5)].forEach((x) => { if (!_gi.has(x.id)) _gi.set(x.id, []); _gi.get(x.id).push(g.title); }); P.ext.forEach((e) => { if (!_gi.has(+e.via)) _gi.set(+e.via, []); _gi.get(+e.via).push(g.title); }); });
  return _gi;
}
// Cuánto te moviste por un objetivo desde una fecha: charlas con gente que sirve e intros pedidas para eso
function goalProgress(g, since) {
  const P = goalPeople(g); const ids = new Set([...P.hace, ...P.afines].map((x) => x.id)); P.ext.forEach((e) => ids.add(+e.via));
  const talks = S.data.interactions.filter((i) => (i.date || '') >= since && (i.contactIds || []).some((x) => ids.has(+x))).length;
  const asks = S.data.exts.filter((e) => e.status === 'pendiente' && (e.date || '') >= since && overlap(tokens(e.role), tokens(g.query || g.title)).length).length;
  const intros = S.data.intros.filter((i) => (i.date || '') >= since && norm(i.reason || '').includes(norm(g.title).slice(0, 30))).length;
  return { talks, asks, intros, total: talks + asks + intros };
}
// El próximo paso más útil: alguien que lo hace y hace rato no hablás; si no, un conocido de un contacto; si no, a quién preguntarle
function goalNext(g) {
  const P = goalPeople(g); const stale = (id) => { const lc = lastContact(id); return !lc || daysSince(lc) >= 14; };
  const h = P.hace.map((x) => C(x.id)).find((c) => stale(c.id));
  if (h) return { kind: 'talk', c: h, why: __('lo hace{0}', h.company ? ' · ' + h.company : '') };
  const x = P.ext.find((e) => stale(+e.via)); if (x) return { kind: 'ext', e: x };
  const cn = P.connectors[0]; if (cn) return { kind: 'intro', c: C(cn.id), to: C(cn.ids[0]) };
  if (!P.hace.length) { const a = askers(P.r)[0]; if (a) return { kind: 'ask', c: a }; }
  return null;
}
const weekStart = () => weekKey().slice('red.checkin.'.length);
function goalCards() {
  const G2 = activeGoals();
  if (!G2.length) return S.data.contacts.length >= 5 ? `<button class="card row clickable" style="width:100%;text-align:left;color:inherit" data-act="goaladd"><span class="dot" style="background:var(--violet)"></span><span class="grow small"><b>${__('¿Qué querés lograr este trimestre?')}</b> <span class="muted">${__('Cargá 1 a 3 objetivos y te digo a quién escribirle para cada uno.')}</span></span><span class="muted">→</span></button>` : '';
  return `<div class="sec-row"><div class="section">${__('Tus objetivos')}</div><button class="btn sm" data-go="objetivos">${__('Ver todos')}</button></div>` + G2.map((g) => goalCard(g)).join('');
}
function goalCard(g, full = true) {
  {
    const n = goalNext(g); const pr = goalProgress(g, weekStart());
    const step = !n ? `<span class="muted">${__('Ya hablaste con todos los que pueden ayudar. Anotá cómo vas.')}</span>`
      : n.kind === 'talk' ? `${__('Hablá con <b>{0}</b>', esc(n.c.name))} <span class="muted">· ${esc(n.why)}</span>`
      : n.kind === 'ext' ? `${__('<b>{0}</b> conoce a {1}', esc(firstName(cname(n.e.via))), esc(extTitle(n.e)))} <span class="muted">${__('· pedile la intro')}</span>`
      : n.kind === 'intro' ? `${__('<b>{0}</b> te puede presentar a {1}', esc(firstName(n.c.name)), esc(n.to.name))}`
      : `${__('Nadie de tu red lo hace: preguntale a <b>{0}</b>', esc(n.c.name))}`;
    const act = !n ? '' : n.kind === 'talk' ? `<button class="btn sm primary" data-act="reconnect" data-id="${n.c.id}">${__('Escribirle')}</button>`
      : n.kind === 'ext' ? `<button class="btn sm primary" data-act="extintro" data-id="${n.e.id}">${__('Pedir intro')}</button>`
      : n.kind === 'intro' ? `<button class="btn sm primary" data-act="reconnect" data-id="${n.c.id}">${__('Escribirle')}</button>`
      : `<button class="btn sm primary" data-act="extask" data-id="${n.c.id}" data-q="${esc(g.query || g.title)}">${__('Preguntarle')}</button>`;
    return `<div class="card col" style="gap:6px;border-color:var(--violet)"><div class="row" style="justify-content:space-between;gap:8px"><b class="small clickable" data-go="objetivo/${g.id}">${esc(g.title)}</b><span class="tiny" style="color:${pr.total ? 'var(--green)' : 'var(--mut)'}">${pr.total ? __('esta semana: {0} paso{1}', pr.total, pr.total === 1 ? '' : 's') : __('sin pasos esta semana')}</span></div><div class="small" style="line-height:1.45">${step}</div><div class="row" style="gap:8px;flex-wrap:wrap">${act}${full ? `<button class="btn sm" data-go="objetivo/${g.id}">${__('Ver todo')}</button>` : ''}</div></div>`;
  }
}
function sheetGoal(g = {}) {
  openSheet(`<h2>${g.id ? __('Editar objetivo') : __('Nuevo objetivo')}</h2><div class="small muted" style="margin:-4px 0 10px">${__('Algo concreto que te pueda acercar alguien de tu red. Con {0} alcanza: los demás quedan en pausa.', GOAL_MAX)}</div>
  <form id="fgoal" data-id="${g.id || ''}"><label for="g-title">${__('Qué querés lograr')}</label><input id="g-title" required value="${esc(g.title || '')}" placeholder="${__('Ej: levantar una ronda semilla, contratar un CTO, conseguir un local en Palermo')}">
  <label for="g-q">${__('Qué tipo de gente te sirve (palabras para buscar)')}</label><input id="g-q" value="${esc(g.query || '')}" placeholder="${__('Ej: inversor, fondo, ángel')}">
  <label for="g-due">${__('Para cuándo (opcional)')}</label><input id="g-due" type="date" value="${esc(g.due || '')}">
  <div class="row sheet-actions"><button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow">${__('Guardar')}</button></div></form>`);
}
function vGoals() {
  let b = header(__('Objetivos'), `<button class="btn sm primary" data-act="goaladd">${__('+ Objetivo')}</button>`) + `<p class="sub">${__('Lo que querés lograr ahora. Hoy y la ronda semanal priorizan a la gente que te acerca a esto.')}</p>`;
  const st = (s) => S.data.goals.filter((g) => (g.status || 'activa') === s);
  const row = (g) => { const pr = goalProgress(g, g.date || '0000'); return `<button class="card row clickable" style="width:100%;text-align:left;color:inherit" data-go="objetivo/${g.id}"><span class="grow small"><b>${esc(g.title)}</b><br><span class="tiny muted">${__('{0}{1} paso{2} desde que lo cargaste{3}', g.due ? (__('para el') + ' ') + fmtDate(g.due) + ' · ' : '', pr.total, pr.total === 1 ? '' : 's', g.doneAt ? (' ' + __('· logrado el') + ' ') + fmtDate(g.doneAt) : '')}</span></span><span class="muted">→</span></button>`; };
  if (!S.data.goals.length) b += `<div class="empty">${__('Todavía no cargaste objetivos.')}</div>`;
  [['activa', __('Activos')], ['pausada', __('En pausa')], ['lograda', __('Logrados')]].forEach(([k, l]) => { const L = st(k); if (L.length) b += `<div class="section">${l} · ${L.length}</div>` + L.map(row).join(''); });
  return shell(b, 'form');
}
function vGoal(id) {
  const g = S.data.goals.find((x) => x.id === id); if (!g) return shell(header(__('Objetivo')) + `<div class="empty">${__('No existe ese objetivo.')}</div>`, 'form');
  const P = goalPeople(g); const pr = goalProgress(g, g.date || '0000'); const n = goalNext(g); const status = g.status || 'activa';
  let b = header(__('Objetivo'), `<button class="btn sm" data-act="goaledit" data-id="${g.id}">${__('Editar')}</button>`);
  b += `<h1 style="font-size:22px;margin:4px 0">${esc(g.title)}</h1><div class="tiny muted">${__('{0}{1} · desde {2} · {3} charla{4}, {5} pregunta{6}, {7} intro{8}', status === 'lograda' ? __('Logrado') : status === 'pausada' ? __('En pausa') : __('Activo'), g.due ? (' ' + __('· para el') + ' ') + fmtDate(g.due) : '', fmtDate(g.date || today()), pr.talks, pr.talks === 1 ? '' : 's', pr.asks, pr.asks === 1 ? '' : 's', pr.intros, pr.intros === 1 ? '' : 's')}</div>`;
  if (n && status === 'activa') b += `<div class="section">${__('Próximo paso')}</div>` + goalCard(g, false);
  const opts = (x) => ({ hits: x.hits || [], knows: x.knows || [], via: x.via || null, like: x.like || null, q: g.query || g.title });
  if (P.hace.length) b += `<div class="section">${__('Lo hacen · {0}', P.hace.length)}</div>` + P.hace.slice(0, 10).map((x) => whoCard(C(x.id), opts(x))).join('');
  if (P.ext.length) b += `<div class="section">${__('Conocidos de tus contactos · {0}', P.ext.length)}</div>` + P.ext.slice(0, 8).map(extCard).join('');
  if (P.afines.length) b += `<div class="section">${__('Afines · {0}', P.afines.length)}</div>` + P.afines.slice(0, 6).map((x) => whoCard(C(x.id), opts(x))).join('');
  if (!P.hace.length && !P.ext.length) { const as = askers(P.r); b += `<div class="empty">${__('Nadie de tu red lo hace todavía.{0}', as.length ? (' ' + __('Preguntale a quien más gente conoce:')) : '')}</div>` + as.map((c) => `<div class="card row">${av(c, 'sm')}<div class="grow small"><b>${esc(c.name)}</b></div><button class="btn sm" data-act="extask" data-id="${c.id}" data-q="${esc(g.query || g.title)}">${__('Preguntarle')}</button></div>`).join(''); }
  b += `<div class="section">${__('Cómo vas')}</div><form id="fgoalnote" data-id="${g.id}" class="row" style="gap:8px"><input id="gn-text" class="grow" placeholder="${__('Ej: me reuní con 2 fondos, uno pidió el deck')}" aria-label="${__('Anotar avance')}"><button type="submit" class="btn sm">${__('Anotar')}</button></form>`;
  b += (g.notes || []).slice().reverse().map((x) => `<div class="card small"><span class="tiny muted">${fmtDate(x.date)}</span><br>${esc(x.text)}</div>`).join('');
  b += `<div class="row" style="margin-top:14px;gap:8px;flex-wrap:wrap">${status !== 'lograda' ? `<button class="btn sm primary" data-act="goalst" data-id="${g.id}" data-v="lograda">${__('¡Lo logré!')}</button>` : ''}${status === 'activa' ? `<button class="btn sm" data-act="goalst" data-id="${g.id}" data-v="pausada">${__('Pausar')}</button>` : `<button class="btn sm" data-act="goalst" data-id="${g.id}" data-v="activa">${__('Activar')}</button>`}<button class="btn sm danger" data-act="goaldel" data-id="${g.id}">${__('Borrar')}</button></div>`;
  return shell(b, 'form');
}

// ---------------- ronda de la semana: 5 personas para escribirles, con el motivo y el mensaje listos ----------------
// Se arma una vez por semana (en este dispositivo) y queda fija; después pregunta "¿te contestó?" para saber quién responde.
const RONDA_N = 5;
function rondaReasons(c) {
  const out = []; const gi = goalIndex().get(c.id); const lc = lastContact(c.id); const t = temperature(c);
  if (gi) out.push({ w: 2.2, why: __('te acerca a «{0}»', gi[0]) });
  const bd = K.upcomingBirthdays([c], today(), 7)[0]; if (bd) out.push({ w: 1.8, why: bd.inDays === 0 ? __('cumple hoy') : __('cumple en {0} día{1}', bd.inDays, bd.inDays === 1 ? '' : 's') });
  if (!lc && daysSince(metAt(c)) <= 45) out.push({ w: 1.5, why: __('lo conociste hace {0} días y no hubo seguimiento', daysSince(metAt(c))) });
  if (t != null && t >= 1) out.push({ w: Math.min(3, t) * ((c.closeness || 2) / 3), why: __('hace {0} días que no hablan', daysSince(lc)) });
  if (t == null && (c.closeness || 2) >= 3) out.push({ w: 1, why: __('nunca registraste una charla') });
  const gb = giveBack().find((x) => x.c.id === c.id); if (gb) out.push({ w: 1.2, why: __('le debés una') });
  return out.sort((a, b) => b.w - a.w);
}
function rondaPick(skip = []) {
  return S.data.contacts.filter((c) => !c.private && !skip.includes(c.id) && (c.closeness || 2) >= 2 && !(lastContact(c.id) && daysSince(lastContact(c.id)) < 7))
    .map((c) => { const rs = rondaReasons(c); return { c, rs, s: rs.reduce((a, r) => a + r.w, 0) * (0.6 + (c.closeness || 2) / 5) }; })
    .filter((x) => x.rs.length).sort((a, b) => b.s - a.s).slice(0, RONDA_N).map((x) => x.c.id);
}
function ronda() {
  const wk = weekStart(); let R0 = LS.get('red.ronda', null);
  if (!R0 || R0.week !== wk || (!R0.ids.length && !Object.keys(R0.sent || {}).length && S.data.contacts.length)) { R0 = { week: wk, ids: rondaPick(), sent: {}, replied: R0?.week ? R0.replied || {} : {}, prevSent: R0?.sent || {} }; LS.set('red.ronda', R0); }
  R0.ids = R0.ids.filter((id) => C(id)); return R0;
}
const rondaSave = (R0) => LS.set('red.ronda', R0);
function rondaCard() {
  const R0 = ronda(); if (!R0.ids.length) return ''; const n = R0.ids.filter((id) => R0.sent[id]).length; if (n >= R0.ids.length) return '';
  return `<button class="card row clickable" style="width:100%;text-align:left;color:inherit" data-go="ronda"><span class="dot" style="background:var(--amber)"></span><span class="grow small">${__('<b>Tu ronda de la semana</b> · {0} de {1} escritos', n, R0.ids.length)}<br><span class="muted">${__('{0}{1}: motivo y mensaje listos.', esc(R0.ids.filter((id) => !R0.sent[id]).slice(0, 3).map((id) => firstName(cname(id))).join(', ')), R0.ids.length - n > 3 ? (' ' + __('y más')) : '')}</span></span><span class="muted">→</span></button>`;
}
function vRonda() {
  const R0 = ronda(); let b = header(__('Ronda de la semana'), `<button class="btn sm" data-act="rondanew">${__('Otras 5')}</button>`) + `<p class="sub">${__('Cinco personas que vale la pena escribirles esta semana: primero las que te acercan a tus objetivos, las que se enfrían y las que conociste hace poco.')}</p>`;
  if (!R0.ids.length) return shell(b + `<div class="empty">${__('Estás al día con todos. Volvé la semana que viene.')}</div>`, 'form');
  R0.ids.forEach((id) => { const c = C(id); const rs = rondaReasons(c); const sent = R0.sent[id];
    b += `<div class="card row" style="${sent ? 'opacity:.6' : ''}">${av(c, 'sm')}<div class="grow small clickable" data-go="contacto/${c.id}"><b>${esc(c.name)}</b><div class="tiny muted">${esc((rs[0]?.why || __('para no perder el contacto')))}${rs[1] ? ' · ' + esc(rs[1].why) : ''}</div></div>${sent ? `<span class="tiny" style="color:var(--green)">${__('escrito ✓')}</span>` : `<button class="btn sm primary" data-act="rondawrite" data-id="${c.id}">${__('Escribir')}</button>`}</div>`; });
  const n = R0.ids.filter((id) => R0.sent[id]).length;
  b += `<div class="tiny muted" style="text-align:center;margin-top:10px">${__('{0} de {1} · en un par de días te pregunto quién te contestó.', n, R0.ids.length)}</div>`;
  return shell(b, 'form');
}
// "¿Te contestó?": para las rondas, a los 2 días de escribir
function rondaReplyQs() {
  const R0 = LS.get('red.ronda', null); if (!R0) return [];
  const all = { ...(R0.prevSent || {}), ...(R0.sent || {}) };
  return Object.entries(all).filter(([id, d]) => C(+id) && !(R0.replied || {})[id] && daysSince(d) >= 2 && daysSince(d) <= 21).map(([id]) => ({ k: 'rr' + id, kind: 'reply', c: C(+id) }));
}

// ---------------- red de un socio: compartir sin juntar agendas ----------------
// Exportás un archivo con tu red (nombre, empresa, rubro, qué ofrece, cuán bien lo conocés) sin teléfonos ni mails:
// de cada contacto va solo una huella (hash) que sirve para darse cuenta de a quién conocen los dos.
async function shaHex(s) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('red-v1:' + s)); return [...new Uint8Array(b)].slice(0, 12).map((x) => x.toString(16).padStart(2, '0')).join(''); }
function fingerprints(c) { return [...new Set([...K.phonesOf(c).map((p) => K.digits(p).slice(-8)).filter((d) => d.length === 8).map((d) => 'p:' + d), ...K.emailsOf(c).map((e) => 'e:' + e.toLowerCase())])]; }
async function shareFile(scope) {
  if (!window.crypto?.subtle) { toast(__('Este navegador no puede armar el archivo (hace falta https)')); return; }
  const cs = S.data.contacts.filter((c) => !c.private && !K.isSample(c) && (scope === 'todos' || (c.closeness || 2) >= 3)); // los de ejemplo no son gente de verdad: no se comparten
  const people = await Promise.all(cs.map(async (c) => ({ n: c.name, co: c.company || '', r: rubrosOf(c).map((r) => r.name).join(', '), ro: jobsOf(c).map((r) => r.role).filter(Boolean).join(', '), o: String(c.canHelp || '').slice(0, 200), ci: c.city || '', cl: c.closeness || 2, h: await Promise.all(fingerprints(c).map(shaHex)) })));
  const from = S.data.settings?.myName || __('Mi red');
  const blob = new Blob([JSON.stringify({ v: 1, kind: 'red-share', from, at: today(), people })], { type: 'application/json' });
  const name = `red-${norm(from).replace(/[^a-z0-9]+/g, '-') || 'compartida'}-${today()}.json`;
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: __('Mi red') }); return; } catch { /* cancelado: se descarga */ } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast(__('Listo: {0} personas, sin teléfonos ni mails', people.length));
}
async function importPeer(text) {
  let j; try { j = JSON.parse(text); } catch { toast(__('Ese archivo no es una red compartida')); return; }
  if (j?.kind !== 'red-share' || !Array.isArray(j.people)) { toast(__('Ese archivo no es una red compartida')); return; }
  const s = (v, n) => String(v || '').slice(0, n);
  const people = j.people.slice(0, 5000).map((p) => ({ n: s(p.n, 120), co: s(p.co, 120), r: s(p.r, 200), ro: s(p.ro, 200), o: s(p.o, 200), ci: s(p.ci, 80), cl: Math.min(5, Math.max(1, +p.cl || 2)), h: (Array.isArray(p.h) ? p.h : []).map((x) => s(x, 40)).slice(0, 10) })).filter((p) => p.n);
  const from = s(j.from, 80) || __('Socio'); const old = S.data.peers.find((x) => norm(x.from) === norm(from));
  const r = await save('peer', { ...(old || {}), from, at: s(j.at, 10), people });
  S.data.peers = S.data.peers.filter((x) => x.id !== r.id).concat(r); S.peerIdx = null; await peerIndex(); render();
  toast(__('Sumé la red de {0}: {1} personas{2}', from, people.length, S.peerIdx?.common.get(r.id)?.size ? __(', {0} en común', S.peerIdx.common.get(r.id).size) : ''));
}
// Quiénes de tu red conoce también tu socio (por las huellas). S.peerIdx = { byContact: Map id → [{peer, p}], common: Map peerId → Set ids }
// Redes ajenas que ves: las que sumaste de un socio (archivo) y las de tus invitados (en vivo, las manda el servidor)
const allPeers = () => [...(S.data.peers || []), ...(S.data.members || [])];
const peerKey = () => allPeers().map((p) => p.id + ':' + (p.key || p.at)).join('|') + '|' + S.data.contacts.length + '|' + (S.data.membersKey || ''); // membersKey: cambia si contestás "es la misma / no es"
async function peerIndex() {
  if (!allPeers().length || !window.crypto?.subtle) { S.peerIdx = { key: peerKey(), byContact: new Map(), common: new Map(), mineOf: new Map() }; return S.peerIdx; }
  const key = peerKey(); if (S.peerIdx?.key === key) return S.peerIdx;
  const mine = new Map(); for (const c of S.data.contacts) for (const h of await Promise.all(fingerprints(c).map(shaHex))) mine.set(h, c.id);
  const byContact = new Map(), common = new Map(), mineOf = new Map(); // mineOf: 'idRed:posición' → tu contacto (en las redes de invitados ya viene cruzado del servidor: p.m)
  allPeers().forEach((peer) => { const set = new Set(); peer.people.forEach((p, i) => { const id = peer.member ? p.m : (p.h || []).map((h) => mine.get(h)).find(Boolean); if (!id) return; set.add(id); mineOf.set(peer.id + ':' + i, id); if (!byContact.has(id)) byContact.set(id, []); byContact.get(id).push({ peer, p }); }); common.set(peer.id, set); });
  S.peerIdx = { key, byContact, common, mineOf }; return S.peerIdx;
}
// Cómo se nombra a alguien de una red ajena: por su nombre si quien la comparte eligió mostrarlo; si no, por lo que hace.
const peerTitle = (p) => p.n || p.ro || p.r || (p.co ? __('Alguien de ') + p.co : __('Alguien de su red'));
const peerSub = (p) => (p.n ? [p.ro || p.r, p.co, p.ci] : [p.ro || p.r ? p.co : '', p.ci]).filter(Boolean).join(' · ');
// Para pedir la intro sin nombre: "la persona de tu red que es abogada laboral (Estudio Sur, Rosario)"
const peerDesc = (p) => { if (p.n) return p.n; const what = p.ro || p.r; const where = [p.co, p.ci].filter(Boolean).join(', ');
  return what ? __('la persona de tu red que es {0}{1}', what, where ? ` (${where})` : '') : p.co ? __('la persona de tu red que está en {0}{1}', p.co, p.ci ? ` (${p.ci})` : '') : __('una persona de tu red'); };
// En ¿Quién hace…?: gente de la red de tu socio que no está en la tuya
function peerSection(q) {
  if (!allPeers().length) return '';
  return allPeers().map((peer) => {
    const mineIds = S.peerIdx?.common.get(peer.id) || new Set(); const known = new Set([...mineIds].map((id) => norm(cname(id))));
    const L = K.peerMatches(peer.people, q).filter((p) => !(peer.member && p.m) && !(p.n && known.has(norm(p.n)))).slice(0, 6); if (!L.length) return '';
    return `<div class="section">${__('En la red de {0} · {1}', esc(peer.from), L.length)}</div>` + L.map((p) => `<div class="card row">${extDot}<div class="grow small"><b>${esc(peerTitle(p))}</b><div class="tiny muted">${esc([peerSub(p), __('{0} de {1}', CLOSE[(p.cl || 2) - 1].toLowerCase(), firstName(peer.from))].filter(Boolean).join(' · '))}</div></div><button class="btn sm" data-act="peerask" data-peer="${peer.id}" data-n="${esc(peerDesc(p))}"${p.n ? '' : ' data-anon="1"'}${peer.member != null && p.k ? ` data-pk="${esc(p.k)}"` : ''}>${__('Pedile a {0}', esc(firstName(peer.from)))}</button></div>`).join('');
  }).join('');
}
function peerResumen() {
  const P = S.data.peers;
  return `<div class="section">${__('Red compartida con un socio')}</div><div class="card col"><div class="small" style="line-height:1.45">${__('Mandale a tu socio (o pareja, o cofundador) un archivo con tu red y sumá el suyo: en <b>¿Quién hace…?</b> aparece también gente de su red, y en cada ficha ves si la conocen los dos. No viajan teléfonos ni mails: solo una huella para encontrar a los que tienen en común.')}</div>
  <div class="row" style="gap:8px;flex-wrap:wrap"><select id="share-scope" style="width:auto" aria-label="${__('A quiénes compartir')}"><option value="cercanos">${__('Solo los que conozco bien (3+)')}</option><option value="todos">${__('Todos (menos los privados)')}</option></select><button class="btn sm primary" data-act="sharenet">${__('Descargar mi red')}</button></div>
  <label class="btn full" style="margin:0">${__('Sumar la red de un socio (.json)')}<input id="peer-file" type="file" accept=".json,application/json" class="hidden"></label>
  ${P.map((p) => `<div class="row small"><span class="grow"><b>${esc(p.from)}</b> <span class="tiny muted">${__('· {0} personas · {1} en común · {2}', p.people.length, S.peerIdx?.common.get(p.id)?.size ?? '…', fmtDate(p.at))}</span></span><button class="btn sm danger" data-act="peerdel" data-id="${p.id}">${__('Quitar')}</button></div>`).join('')}</div>`;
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
const LENSES = [['todo', __('Todos')], ['nucleo', __('Núcleo')], ['puentes', __('Puentes')], ['frios', __('Se enfrían')]];
// Temperatura en 4 niveles (y "sin registro")
const tempClass = (c) => { const t = temperature(c); return t == null ? 'none' : t < 0.5 ? 'warm' : t < 0.8 ? 'ok' : t < 1.5 ? 'look' : 'cold'; };
const TEMP = { warm: __('Cálida'), ok: __('Bien'), look: __('Mirar'), cold: __('Fría'), none: __('Sin registro') };
const CLOSE_RAMP = ['#5B6B7A', '#4A8C96', '#4FB3BF', '#F2C27A', '#F2A541'];
const isNew = (c) => daysSince(metAt(c)) <= 30;
// Puentes: cuánto conecta cada persona (betweenness normalizado 0..1)
function bridgeScore(id) { const bc = betweenness(); let max = 0; bc.forEach((v) => { if (v > max) max = v; }); return max ? (bc.get(+id) || 0) / max : 0; }
const nodeR = (c) => 5.5 + 7.5 * Math.sqrt(bridgeScore(c.id)) + Math.max(0, (c.closeness || 2) - 3) * 0.6;
// Grupos: rubro principal; los 11 más grandes tienen grupo propio y el resto va a "Otros"
let _grp = null;
function groups() {
  if (_grp) return _grp;
  const by = new Map(); S.data.contacts.forEach((c) => { const k = rubrosOf(c)[0]?.name?.trim() || __('Sin rubro'); if (!by.has(k)) by.set(k, []); by.get(k).push(c); });
  let list = [...by.entries()].sort((a, b) => b[1].length - a[1].length);
  if (list.length > 12) { const rest = list.slice(11).flatMap(([, m]) => m); list = [...list.slice(0, 11), [__('Otros'), rest]]; }
  const of = new Map(); list.forEach(([k, m]) => m.forEach((c) => of.set(c.id, k)));
  return (_grp = { list, of, members: new Map(list) });
}
const groupOf = (c) => groups().of.get(c.id);
// Texto en color de rubro: en tema claro los pasteles no se leen, va gris oscuro
const labelCol = (col) => (/^#[ef]/i.test(TC.bg) ? TC.tx2 : col);
const groupColor = (k) => (k === __('Otros') ? TC.mut : k === __('Sin rubro') ? TC['map-edge'] : rubroColor(k));
// Vínculos que cruzan entre grupos: Map 'a|b' → cantidad
function crossLinks() {
  const m = new Map();
  S.data.relations.forEach((r) => { const a = C(r.a), b = C(r.b); if (!a || !b) return; const ga = groupOf(a), gb = groupOf(b); if (!ga || !gb || ga === gb) return; const k = [ga, gb].sort().join('|'); m.set(k, (m.get(k) || 0) + 1); });
  return m;
}
// Grupos grandes que no se tocan: oportunidad de intros
function gaps() {
  const cl = crossLinks(); const L = groups().list.filter(([k, m]) => m.length >= 3 && k !== __('Otros') && k !== __('Sin rubro')); const out = [];
  L.forEach(([a, ma], i) => L.slice(i + 1).forEach(([b, mb]) => { if (!cl.get([a, b].sort().join('|'))) out.push({ a, b, n: ma.length + mb.length }); }));
  return out.sort((x, y) => y.n - x.n);
}
// Puente: conoce gente de al menos N grupos distintos (N se elige en Ajustes → Cómo sugiere la app; por defecto 2)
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
  if (by === 'pais') return countryColor(c);
  return colorOf(c);
}

const MAP_SIMPLE = 15; // con menos contactos que esto, el mapa arranca sin vistas ni filtros
function statsRow() {
  const cs = S.data.contacts; if (cs.length < 5) return ''; const nw = cs.filter(isNew).length;
  const withT = cs.filter((c) => temperature(c) != null); const warm = withT.filter((c) => ['warm', 'ok'].includes(tempClass(c))).length;
  const cooling = cs.filter((c) => (temperature(c) ?? 0) >= 1 && (c.closeness || 0) >= 2).length;
  const bridges = cs.filter((c) => isBridge(c)).length;
  const todo = suggestions().length + S.data.requests.filter((r) => r.status !== 'resuelto').length;
  const st = (act, big, label, sub, col = '') => `<button class="card stat clickable" ${act}><div class="big"${col ? ` style="color:${col}"` : ''}>${big}</div><div class="tiny muted">${label}</div>${sub ? `<div class="tiny" style="color:var(--tx2)">${sub}</div>` : ''}</button>`;
  return `<div class="statrow">${st('data-go="buscar"', cs.length, __('Contactos'), nw ? __('+{0} en 30 días', nw) : '')}${st('data-act="colorby" data-v="temp"', withT.length ? Math.round((100 * warm) / withT.length) + '%' : '—', __('Relaciones al día'), cooling ? __('{0} se enfrían', cooling) : '', 'var(--green)')}${st('data-act="lens" data-v="puentes"', bridges, __('Puentes'), __('unen {0}+ grupos', bridgeMin()), 'var(--violet)')}${st('data-go="conectar"', todo, __('Para conectar'), '', 'var(--amber)')}</div>`;
}

function vRed() {
  const cs = S.data.contacts;
  const inbox = S.data.inboxs.length;
  let b = `<div class="row" style="justify-content:space-between;align-items:flex-end">
      <div><div class="eyebrow">${__('Tu red')}</div><h1>${__('{0} contacto{1}', cs.length, cs.length === 1 ? '' : 's')}</h1></div>
      <div class="row m-only" style="gap:8px">${proEntry()}${S.ai ? `<button class="icon-btn" data-go="copiloto" aria-label="${__('Copiloto')}">${I.spark}</button>` : ''}<button class="icon-btn" data-go="ajustes" aria-label="${__('Ajustes')}">${I.gear}</button><button class="icon-btn" data-go="buscar" aria-label="${__('Buscar')}">${I.search}</button></div></div>`;
  b += extBanner();
  const fu = followups().length;
  if (fu) b += `<button class="banner" data-go="conectar">${__('<b>{0}</b> intro{1} resultado: ¿{2} fruto? →', fu, fu > 1 ? __('s esperan') : (' ' + __('espera')), fu > 1 ? __('dieron') : __('dio'))}</button>`;
  if (inbox) b += `<button class="banner" data-go="bandeja">${__('<b>{0}</b> encuentro{1} o chat{2} para registrar →', inbox, inbox > 1 ? 's' : '', inbox > 1 ? 's' : '')}</button>`;
  { const sp = superSugs(); const no = new Set(S.data.settings?.superMapNo || []); const mp = sp.filter((f) => !no.has(K.rubKey(f.name))); // lo que cerraste en el mapa sigue en Dinámicas
    if (mp.length) b += `<div class="banner-x"><button class="banner" data-act="supopen" data-i="${sp.indexOf(mp[0])}">${__('Ordená tu mapa: juntá <b>{0}</b> en <b>{1}</b>{2} →', andList(mp[0].members.map((m) => esc(m.name))), esc(mp[0].name), sp.length > 1 ? ' ' + __('(y {0} idea{1} más en Dinámicas)', sp.length - 1, sp.length > 2 ? 's' : '') : '')}</button><button type="button" class="icon-btn" data-act="supmapno" aria-label="${__('No mostrar estas ideas en el mapa')}">${I.x}</button></div>`; }
  const bd = K.upcomingBirthdays(S.data.contacts, today(), 14);
  if (bd.length) b += `<div class="card"><div class="tiny muted" style="margin-bottom:6px">${__('Cumpleaños')}</div><div class="tags">${bd.slice(0, 6).map((x) => `<span class="person clickable" data-go="contacto/${x.c.id}">${av(x.c, 'sm')}${esc(firstName(x.c.name))} <span class="muted">· ${x.inDays === 0 ? `<b style="color:var(--amber)">${__('hoy</b>')}` : x.inDays === 1 ? __('mañana') : __('en {0}d', x.inDays)}</span></span>`).join('')}</div></div>`;
  if (S.data.digest?.text) b += `<button class="card clickable" style="width:100%;text-align:left;color:inherit" data-go="resumen"><div class="tiny muted">${__('Tu semana')}</div><div class="small" style="color:var(--tx2);line-height:1.45;margin-top:4px">${esc(S.data.digest.text.slice(0, 200))}${S.data.digest.text.length > 200 ? '…' : ''}</div></button>`;
  if (!cs.length) return shell(b + `<p class="sub" style="margin-top:6px">${__('Cuando cargues gente, acá vas a ver tu red como un mapa: quién está cerca, en qué rubro y a quién conviene presentar.')}</p>` + tourCard() + obCard(), 'red');
  if (S.ideaFocus) b += focusCard();
  const mode = mapMode(); const lens = S.lens || 'todo';
  // red chica: el mapa solo, sin vistas ni filtros (se abren con un toque)
  const simple = cs.length < MAP_SIMPLE && !S.mapAdv && mode === 'anillos' && lens === 'todo' && colorBy() === 'rubro' && !S.mapFilter && !S.ideaFocus;
  b += sampleBanner();
  if (simple) b += `<div class="row" style="justify-content:space-between;margin-top:8px;gap:8px"><span class="tiny muted" style="line-height:1.4">${__('Vos en el centro: cuanto más cerca, mejor conocés a esa persona. {0}', gl('anillos'))}</span><button class="btn sm" style="white-space:nowrap;flex:none" data-act="mapadv">${__('Vistas y filtros')}</button></div>`;
  else b += `<div class="row" style="justify-content:space-between;margin-top:8px;gap:8px;flex-wrap:wrap"><div class="segtoggle" style="grid-template-columns:repeat(3,1fr)">${[['anillos', __('Anillos')], ['grupos', __('Grupos')], ['grafo', __('Grafo')]].map(([k, l]) => `<button class="${mode === k ? 'on' : ''}" data-act="mapmode" data-v="${k}"${mode === k ? ' aria-pressed="true"' : ''}>${l}</button>`).join('')}</div>
    <label class="row tiny muted" style="margin:0;gap:6px">${__('Colorear por')}<select id="colorby" style="width:auto;padding:5px 8px;font-size:13px">${[['rubro', __('Rubro')], ['temp', __('Temperatura')], ['cercania', __('Cercanía')], ['pais', __('País')]].map(([k, l]) => `<option value="${k}" ${colorBy() === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>`;
  if (!simple) b += `<div class="chips">${LENSES.map(([k, l]) => `<button class="chip ${lens === k && !S.mapFilter ? 'on' : ''}" data-act="lens" data-v="${k}">${l}</button>`).join('')}${mode !== 'grupos' || lens !== 'todo' ? groups().list.filter(([k]) => k !== __('Otros') && k !== __('Sin rubro')).map(([n]) => `<button class="chip ${S.mapFilter === n ? 'on' : ''}" data-act="mapf" data-v="${esc(n)}"><span class="dot" style="background:${rubroColor(n)}"></span>${esc(n)}</button>`).join('') : ''}</div>`;
  b += `<div id="mapwrap" class="mapwrap"><button class="icon-btn mapfs-btn" data-act="mapfs" aria-label="${__('Pantalla completa')}">${I.expand}</button><div id="mapbox">${mapInner()}</div></div>${mapMode() !== 'grafo' ? `<div class="tiny muted" style="text-align:center;margin-top:4px">${__('Pellizcá o usá la rueda para acercar · doble toque para ver todo')}</div>` : ''}`;
  b += mapLegend();
  if (mode === 'grupos' && lens === 'todo' && !S.ideaFocus) b += groupInsights();
  if (colorBy() === 'temp') { const cold = cs.filter((c) => (temperature(c) ?? 0) >= 1 && (c.closeness || 0) >= 3); if (cold.length) b += `<button class="card row clickable" style="width:100%;text-align:left;color:inherit" data-act="gofrios"><span class="dot" style="background:var(--frost)"></span><span class="grow small"><b>${__('{0} persona{1} importante{2} se enfría{3}.', cold.length, cold.length > 1 ? 's' : '', cold.length > 1 ? 's' : '', cold.length > 1 ? 'n' : '')}</b> <span class="muted">${esc(cold.slice(0, 3).map((c) => firstName(c.name)).join(', '))}</span></span><span class="small" style="color:var(--frost)">${__('Escribirles →')}</span></button>`; }
  const ms = months();
  if (ms.length > 1) {
    const cum = K.cumulative(cs.map(metAt), ms); const max = Math.max(1, ...cum); const W = 320, H = 36;
    const pts = cum.map((v, i) => `${Math.round((W * i) / Math.max(1, cum.length - 1))} ${Math.round(H - 2 - ((H - 6) * v) / max)}`);
    b += `<div class="card" style="padding:10px 12px"><div class="row" style="gap:10px"><button class="icon-btn" style="width:36px;height:36px;background:var(--tx);color:var(--on-tx);border:none" data-act="timeplay" aria-label="${S.playing ? __('Pausar') : __('Reproducir la evolución de tu red')}">${S.playing ? I.pause : I.play}</button><div class="grow"><div class="row" style="justify-content:space-between"><span class="tiny muted">${__('Evolución · mes a mes')}</span><span class="tiny b" id="timelbl">${timeLabel()}</span></div>
      <svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" preserveAspectRatio="none" aria-hidden="true" style="display:block;margin-top:4px"><path d="M${pts.join(' L')} L${W} ${H} L0 ${H} Z" fill="var(--teal)" fill-opacity=".15"/><path d="M${pts.join(' L')}" fill="none" stroke="var(--teal)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
      <input type="range" id="timer" min="0" max="${ms.length - 1}" value="${S.timeIdx ?? ms.length - 1}" style="padding:0;border:none;background:none;margin-top:2px" aria-label="${__('Ver la red en el tiempo')}"></div></div></div>`;
  }
  b += statsRow();
  return shell(b, 'red');
}
function mapLegend() {
  const mode = mapMode(), by = colorBy(), cs = S.data.contacts;
  if (mode === 'grupos' && (S.lens || 'todo') === 'todo' && !S.ideaFocus) return `<div class="legend"><span><span style="width:16px;border-top:2.5px solid var(--frost)"></span>${__('se enfrían')}</span><span><span style="width:16px;border-top:2.5px solid var(--amber)"></span>${__('relación cálida')}</span><span><span style="width:16px;border-top:4px solid var(--map-edge)"></span>${__('grosor = vínculos entre grupos')}</span><span>${__('tocá un grupo para abrirlo')}</span></div>`;
  if (mode === 'grafo' && by === 'rubro') return `<div class="legend"><span><span class="dot" style="background:var(--mut);width:12px;height:12px;border-radius:6px"></span>${__('más grande = une más grupos')}</span><span><span class="dot" style="background:var(--amber);box-shadow:0 0 6px 2px rgba(242,165,65,.45)"></span>${__('cálida')}</span><span><span class="dot" style="border:1.5px dashed var(--frost);width:10px;height:10px;border-radius:5px"></span>${__('se enfría')}</span><span><span style="width:16px;height:10px;border-radius:5px;background:var(--line2)"></span>${__('contorno = círculo que se conoce entre sí')}</span><span><span style="width:16px;border-top:2px dashed var(--amber)"></span>${__('tu camino')}</span></div>`;
  if (by === 'temp') { const n = (k) => cs.filter((c) => tempClass(c) === k).length; return `<div class="legend"><span><span class="dot" style="background:var(--amber);box-shadow:0 0 6px 2px rgba(242,165,65,.45)"></span>${__('Cálida {0}', n('warm'))}</span><span><span class="dot" style="background:var(--t-ok)"></span>${__('Bien {0}', n('ok'))}</span><span><span class="dot" style="background:var(--t-look)"></span>${__('Mirar {0}', n('look'))}</span><span><span class="dot" style="border:1.5px dashed var(--frost);width:10px;height:10px;border-radius:5px"></span>${__('Fría {0}', n('cold'))}</span><span><span class="dot" style="background:var(--map-edge)"></span>${__('Sin registro {0}', n('none'))}</span></div>`; }
  if (by === 'pais') { const ps = placeStats('country'); const none = cs.filter((c) => !c.country).length; return `<div class="legend">${ps.slice(0, 8).map(([n, k], i) => `<span><span class="dot" style="background:${PALETTE[i % PALETTE.length]}"></span>${esc(n)} ${k}</span>`).join('')}${none ? `<span><span class="dot" style="background:#6B7383"></span>${__('Sin país {0}', none)}</span>` : ''}</div>`; }
  if (by === 'cercania') return `<div class="legend">${CLOSE.map((l, i) => `<span><span class="dot" style="background:${CLOSE_RAMP[i]}"></span>${l}</span>`).join('')}</div>`;
  return `<div class="legend"><span><span class="dot" style="background:var(--mut);width:12px;height:12px;border-radius:6px"></span>${__('más grande = une más grupos {0}', gl('puente'))}</span><span><span class="dot" style="background:var(--amber);box-shadow:0 0 6px 2px rgba(242,165,65,.45)"></span>${__('cálida')}</span><span><span class="dot" style="border:1.5px dashed var(--frost);width:10px;height:10px;border-radius:5px"></span>${__('se enfría {0}', gl('temperatura'))}</span><span><span style="width:16px;border-top:2px dashed var(--amber)"></span>${__('intro sugerida · tocá +')}</span></div>`;
}
function groupInsights() {
  const L = groups().list; const tot = S.data.contacts.length; let h = '';
  const g = gaps()[0];
  if (g) h += `<div class="card row" style="align-items:flex-start"><span class="dot" style="background:var(--amber);margin-top:6px"></span><div class="grow"><div class="b small">${__('{0} y {1} no se tocan', esc(g.a), esc(g.b))}</div><div class="small" style="color:var(--tx2);line-height:1.4">${__('{0} personas y ningún vínculo entre ellas: sos el único nexo. Ahí hay intros con valor.', g.n)}</div></div></div>`;
  const big = L[0];
  if (big && tot >= 10) { const pct = Math.round((100 * big[1].length) / tot); h += `<button class="card row clickable" style="width:100%;text-align:left;color:inherit" data-go="grupo/${encodeURIComponent(big[0])}"><span class="dot" style="background:${groupColor(big[0])}"></span><span class="grow small">${__('<b>{0}</b> es el {1}% de tu red{2}. {3} grupos en total.', esc(big[0]), pct, pct >= 35 ? __(': está muy concentrada') : '', L.length)}</span><span class="muted">→</span></button>`; }
  return h;
}
function focusCard() {
  const f = S.ideaFocus;
  const rows = f.items.map((x) => {
    const c = x.id && C(x.id);
    if (!c) return `<div class="row small"><span class="muted" style="width:96px;flex:none">${esc(x.label)}</span><span class="grow" style="color:var(--amber)">${__('nadie en tu red')}</span></div>`;
    const p = warmPath(c.id); const chain = p ? p.path.slice(1, -1).map((v) => esc(firstName(cname(v)))) : [];
    return `<div class="row small"><span class="muted" style="width:96px;flex:none">${esc(x.label || '')}</span>${av(c, 'sm')}<span class="grow clickable" data-go="contacto/${c.id}">${esc(c.name)}<br><span class="tiny muted">${chain.length ? (__('vía') + ' ') + chain.join(' → ') : (c.closeness || 2) >= 3 ? __('directo') : __('lo conocés poco')}</span></span>${chain.length ? `<button class="btn sm" data-act="intro" data-a="${p.path[1]}" data-b="${p.path[2]}" data-t="puntual" data-why="${esc('Para ' + f.title)}">${__('Pedir intro')}</button>` : ''}</div>`;
  }).join('');
  return `<div class="card col focus"><div class="row" style="justify-content:space-between;align-items:flex-start"><div><div class="tiny" style="color:var(--amber)">${__('Idea en el mapa')}</div><div class="b">${esc(f.title)}</div></div><button class="icon-btn" style="width:36px;height:36px" data-act="ideaclose" aria-label="${__('Cerrar idea')}">${I.x}</button></div>${rows}<div class="tiny muted">${__('En el mapa: resaltados los que suman a la idea, con la cadena de intros más cálida desde vos.')}</div></div>`;
}
function timeLabel() { const cut = timeCut(); const n = visibleContacts().length; if (!cut) return __('Hoy · {0}', n); const [y, m] = cut.split('-'); return __('{0} {1} · {2} contactos', MES[+m - 1], y, n); }
function mapInner() {
  const mode = mapMode();
  if (mode === 'grafo') { const names = [...new Set(lensContacts(visibleContacts()).map((c) => c.name))].sort((a, b) => a.localeCompare(b));
    return `<div id="gwrap"><div class="row" style="gap:8px;margin:0 44px 6px 0"><input id="gsearch" list="gnames" placeholder="${__('Buscar a alguien en el grafo')}" autocomplete="off" aria-label="${__('Buscar a alguien en el grafo')}" style="flex:1;min-width:0"><button class="btn sm" data-act="greset" title="${__('Volver a ordenar el dibujo')}">${__('Reordenar')}</button></div><datalist id="gnames">${names.map((n) => `<option value="${esc(n)}">`).join('')}</datalist><svg id="gsvg" viewBox="0 0 360 400" width="100%" role="img" aria-label="${__('Grafo de tu red: cerca quiere decir que se conocen; los contornos son tus círculos')}"><g id="gview"></g></svg><div class="tiny muted" style="text-align:center">${__('Cerca = se conocen. Tocá a alguien para ver tu camino, o el nombre de un círculo para ver quién te abre la puerta.')}</div><div id="gcard"></div><div id="gask"></div></div>`; }
  if (mode === 'grupos' && (S.lens || 'todo') === 'todo' && !S.ideaFocus) return groupsSvg();
  return ringSvg();
}
function refreshMap() { const box = document.getElementById('mapbox'); if (!box) return; box.innerHTML = mapInner(); if (mapMode() === 'grafo') initGraph(); else bindZoom(box); const l = document.getElementById('timelbl'); if (l) l.textContent = timeLabel(); }
function afterRed() {
  if (mapMode() === 'grafo' && document.getElementById('gsvg')) initGraph();
  const t = document.getElementById('timer');
  if (t) t.addEventListener('input', () => { stopPlay(); S.timeIdx = +t.value; _sugs = null; _sugsMain = null; refreshMap(); });
  const sel = document.getElementById('colorby');
  if (sel) sel.addEventListener('change', () => { S.colorBy = sel.value; render(); });
  S.mapAnimated = true;
}
// ▶ evolución: recorre los meses y los nuevos de cada mes aparecen con un pulso
function stopPlay() { clearInterval(S.playTimer); S.playTimer = null; if (S.playing) { S.playing = false; const b = document.querySelector('[data-act=timeplay]'); if (b) { b.innerHTML = I.play; b.setAttribute('aria-label', __('Reproducir la evolución de tu red')); } } }
function togglePlay() {
  if (S.playing) { stopPlay(); return; }
  const ms = months(); if (ms.length < 2) return;
  S.playing = true; S.timeIdx = 0; S.mapAnimated = true;
  const b = document.querySelector('[data-act=timeplay]'); if (b) { b.innerHTML = I.pause; b.setAttribute('aria-label', __('Pausar')); }
  const step = () => {
    const t = document.getElementById('timer'); if (!t) { stopPlay(); return; }
    t.value = S.timeIdx; _sugs = null; _sugsMain = null; refreshMap();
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
  if (opts.tag) s += `<circle cx="${x}" cy="${y}" r="${r + 4}" fill="none" stroke="${TC.amber}" stroke-width="2"/>`;
  if (r >= 9) s += `<text x="${x}" y="${y + 3.2}" font-size="${r >= 12 ? 8.5 : 7.5}" font-weight="600" text-anchor="middle" fill="${cold && by !== 'cercania' ? TC.frost : '#0F1115'}" pointer-events="none">${esc(initials(c.name))}</text>`;
  s += '</g>';
  if (opts.label) s += nodeLabel(c, opts.label, opts.strong);
  if (opts.tag) s += `<text x="${x}" y="${y + r + 20}" font-size="8" font-weight="600" text-anchor="middle" fill="${TC.amber}" pointer-events="none">${esc(opts.tag.length > 22 ? opts.tag.slice(0, 21) + '…' : opts.tag)}</text>`;
  if (isNew(c) && !timeCut()) { // nuevo: un puntito verde fijo; el pulso se ve solo al entrar al mapa y se apaga
    const k = Math.SQRT1_2 * r; s += `<circle cx="${(x + k).toFixed(1)}" cy="${(y - k).toFixed(1)}" r="2.6" fill="${TC.green}" stroke="${TC.bg}" stroke-width="1.2" pointer-events="none"/>`;
    if (!S.mapAnimated) s += `<circle class="ping once" cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${TC.green}" stroke-width="1.5"/>`; }
  else if (S.playing && timeCut() && metAt(c).slice(0, 7) === timeCut()) s += `<circle class="ping" cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${TC.green}" stroke-width="1.5"/>`;
  return s + '</g>';
}
const glowSvg = (x, y, r) => `<circle class="glow" cx="${x}" cy="${y}" r="${r + 4}" fill="${TC.amber}" filter="url(#mblur)"/>`;
// Nombre con contorno del color del fondo: se lee aunque lo crucen líneas
const nodeLabel = (c, l, strong) => `<text x="${l.x}" y="${l.y}" font-size="8.5" text-anchor="${l.anchor}" fill="${strong ? TC.tx : TC.mut}" stroke="${TC.bg}" stroke-width="3" stroke-linejoin="round" paint-order="stroke" pointer-events="none">${esc(firstName(c.name))}</text>`;
const DEFS = `<defs><filter id="mblur" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="5"/></filter></defs>`;
function labelsFor(list, pos, strong, bounds, reserved) {
  const items = list.map((c) => { const [x, y] = pos.get(c.id); return { id: c.id, x, y, r: nodeR(c) + 1.5, text: firstName(c.name), size: 8.5, force: strong(c), prio: (strong(c) ? 10 : 0) + bridgeScore(c.id) * 3 + (c.closeness || 2) }; }).sort((a, b) => b.prio - a.prio);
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
  const by = new Map(); cs.forEach((c) => { const k = groupOf(c) || __('Sin rubro'); if (!by.has(k)) by.set(k, []); by.get(k).push(c); });
  const keys = [...by.keys()].sort((a, b) => by.get(b).length - by.get(a).length);
  const nodes = []; const sectors = []; let ang = -Math.PI / 2;
  keys.forEach((k) => {
    const g = by.get(k).sort((a, b) => (b.closeness || 1) - (a.closeness || 1)); const span = (2 * Math.PI * g.length) / cs.length;
    sectors.push({ k, a1: ang, a2: ang + span, n: g.length });
    const perRing = {}; g.forEach((c) => { const cl = c.closeness || 2; perRing[cl] = (perRing[cl] || 0) + 1; });
    const seen = {};
    g.forEach((c) => {
      const cl = c.closeness || 2; const i = (seen[cl] = (seen[cl] || 0) + 1) - 1; const n = perRing[cl];
      const a = ang + span * (i + 0.5) / n; const r = (RR[cl] || 140) + (n > 3 ? (i % 2 ? 7 : -7) : 0);
      nodes.push({ id: c.id, a, r, size: nodeR(c) + 1.5, a1: ang, a2: ang + span });
    });
    ang += span;
  });
  // que nadie se pise: se acomodan dentro de su sector y cerca de su anillo
  const pos = K.relaxPolar(nodes, RC, RC, { gap: 2.5, slack: 13, minR: 19 });
  return { pos, sectors };
}
function ringSvg() {
  const all = visibleContacts(); if (!all.length) return `<div class="empty">${__('Sin contactos en esa fecha.')}</div>`;
  const cs = lensContacts(all); if (!cs.length) return `<div class="empty">${__('Nadie en este filtro por ahora.')}</div>`;
  const { pos, sectors } = ringPositions(cs);
  const F = ideaFocus(); const on = (c) => (F ? F.ids.has(c.id) : inFilter(c));
  let s = `<svg class="ringmap" viewBox="-36 -8 472 416" width="100%" role="img" aria-label="${__('Mapa de tu red: anillos por cercanía y sectores por rubro')}">${DEFS}`;
  if (colorBy() === 'rubro') sectors.forEach((x) => { if (x.a2 - x.a1 > 0.02) s += `<path d="${K.annular(RC, RC, 24, 172, x.a1 + 0.008, x.a2 - 0.008)}" fill="${groupColor(x.k)}" opacity=".08"/>`; });
  else sectors.forEach((x) => { s += `<line x1="${RC + 24 * Math.cos(x.a1)}" y1="${RC + 24 * Math.sin(x.a1)}" x2="${RC + 172 * Math.cos(x.a1)}" y2="${RC + 172 * Math.sin(x.a1)}" stroke="${TC.line}"/>`; });
  [46, 78, 110, 140, 164].forEach((r) => (s += `<circle cx="${RC}" cy="${RC}" r="${r}" fill="none" stroke="${TC.line}"/>`));
  const ringBoxes = [[__('Íntimo'), 46], [__('Cercano'), 78], [__('Colega'), 110], [__('Conocido'), 140], [__('1 vez'), 164]].map(([l, r]) => ({ l, x: 196 - l.length * 3.9 - 1, y: RC - r - 4, w: l.length * 3.9 + 2, h: 8 }))
    .filter((b) => !cs.some((c) => { const [x, y] = pos.get(c.id); const rr = nodeR(c) + 1; const dx = x - Math.max(b.x, Math.min(x, b.x + b.w)), dy = y - Math.max(b.y, Math.min(y, b.y + b.h)); return dx * dx + dy * dy < rr * rr; }));
  s += `<g font-size="7" fill="${TC.dim}" text-anchor="end">${ringBoxes.map((b) => `<text x="196" y="${b.y + 7}">${b.l}</text>`).join('')}</g>`;
  const secBoxes = []; // los nombres de personas esquivan también las etiquetas de rubro
  sectors.forEach((x) => { if (x.a2 - x.a1 < 0.32) return; const m = (x.a1 + x.a2) / 2; const lx = RC + 192 * Math.cos(m), ly = RC + 192 * Math.sin(m) + 3; const anchor = lx < 150 ? 'end' : lx > 250 ? 'start' : 'middle';
    // que el nombre entre entero en el dibujo (viewBox de -36 a 436): si se pasa del borde, se corre hacia adentro
    const label = x.k.length > 14 ? x.k.slice(0, 13) + '…' : x.k; const w = label.length * 5.6 + 2;
    const tx = anchor === 'end' ? Math.max(lx, -34 + w) : anchor === 'start' ? Math.min(lx, 434 - w) : Math.min(Math.max(lx, -34 + w / 2), 434 - w / 2);
    // si pisa a alguien (pasa cuando se corre hacia adentro), se mueve arriba o abajo
    const bx = anchor === 'end' ? tx - w : anchor === 'start' ? tx : tx - w / 2;
    const hits = (y) => cs.some((c) => { const [nx, ny] = pos.get(c.id); const rr = nodeR(c) + 2; const dx = nx - Math.max(bx, Math.min(nx, bx + w)), dy = ny - Math.max(y - 9, Math.min(ny, y + 2)); return dx * dx + dy * dy < rr * rr; });
    const ty = [0, -12, 12, -24, 24, -36, 36].map((d) => Math.max(2, Math.min(404, ly + d))).find((y) => !hits(y)) ?? Math.max(2, Math.min(404, ly));
    secBoxes.push({ x: bx, y: ty - 9, w, h: 11 });
    s += `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" font-size="9" font-weight="600" text-anchor="${anchor}" fill="${colorBy() === 'rubro' ? labelCol(groupColor(x.k)) : TC.dim}">${esc(label)}</text>`; });
  const rels = visibleRelations(cs);
  // Vínculos tenues: con muchos se vuelve una maraña. Al pasar por una persona (o con un filtro) se ven los suyos.
  const base = F || S.mapFilter ? 0.5 : rels.length > 25 ? 0.16 : 0.3;
  s += `<g class="edges" fill="none" stroke="${TC['map-edge']}" stroke-width="1">`;
  rels.forEach((r) => { const p = pos.get(r.a), q = pos.get(r.b); if (!p || !q) return; const vis = F ? on(C(r.a)) && on(C(r.b)) : inFilter(C(r.a)) || inFilter(C(r.b)); s += `<path class="e${r.a} e${r.b}" d="${K.quad(p[0], p[1], q[0], q[1], RC, RC).d}" opacity="${vis ? base : 0.05}"/>`; });
  s += '</g>';
  const intros = !timeCut() && !F ? suggestions().filter((g) => pos.has(g.a) && pos.has(g.b)).slice(0, 4) : [];
  // El "+" de cada intro va sobre su curva, en el primer punto libre (no encima de VOS, de una persona ni de otro "+")
  const obst = [[RC, RC, 18], ...cs.map((c) => [...pos.get(c.id), nodeR(c) + 1])]; const plus = [];
  intros.forEach((g) => { const p = pos.get(g.a), q = pos.get(g.b); const cv = K.quad(p[0], p[1], q[0], q[1], RC, RC, 0.3);
    const free = ([x, y]) => obst.every(([ox, oy, or]) => Math.hypot(x - ox, y - oy) >= or + 9.5);
    const pt = [0.5, 0.4, 0.6, 0.32, 0.68, 0.25, 0.75].map(cv.at).find(free) || cv.at(0.5);
    obst.push([pt[0], pt[1], 8]); plus.push({ g, d: cv.d, x: pt[0], y: pt[1] }); });
  plus.forEach(({ d }) => { s += `<path class="flow" d="${d}" fill="none" stroke="${TC.amber}" stroke-width="1.8" stroke-dasharray="5 4" stroke-linecap="round" opacity="${S.mapFilter ? 0.3 : 0.95}"/>`; });
  if (F) s += focusLines((id) => (id === 0 ? [RC, RC] : pos.get(id)), F);
  if (colorBy() !== 'cercania') cs.forEach((c) => { if (tempClass(c) === 'warm' && on(c)) { const [x, y] = pos.get(c.id); s += glowSvg(x, y, nodeR(c)); } });
  s += `<circle cx="${RC}" cy="${RC}" r="18" fill="${TC.tx}"/><text x="${RC}" y="${RC + 3.5}" font-size="10" font-weight="600" text-anchor="middle" fill="${TC.bg}">${__('VOS')}</text>`;
  const avoid = [{ x: RC - 19, y: RC - 19, w: 38, h: 38 }, ...plus.map((p) => ({ x: p.x - 9, y: p.y - 9, w: 18, h: 18 }))];
  const labels = labelsFor(cs, pos, (c) => (F ? F.ids.has(c.id) : S.mapFilter ? inFilter(c) : false), [-36, -8, 436, 408], [...ringBoxes, ...secBoxes, ...avoid]);
  const strong = (c) => (c.closeness || 2) >= 4;
  cs.forEach((c) => { const [x, y] = pos.get(c.id); s += nodeSvg(c, x, y, on(c) ? 1 : 0.12, { tag: F?.tags.get(c.id), ring: 6 - (c.closeness || 2), go: 'mundo/' + c.id }); });
  // los nombres van arriba de todos los nodos, para que ninguno los tape
  s += `<g class="names">${cs.filter((c) => labels.has(c.id)).map((c) => `<g opacity="${on(c) ? 1 : 0.15}">${nodeLabel(c, labels.get(c.id), strong(c))}</g>`).join('')}</g>`;
  plus.forEach(({ g, x, y }) => { s += `<g class="clickable" data-act="intro" data-a="${g.a}" data-b="${g.b}" data-t="${g.type}" data-why="${esc(g.reason)}" role="button" aria-label="${__('Presentar a {0} y {1}', esc(cname(g.a)), esc(cname(g.b)))}"><circle cx="${x}" cy="${y}" r="8" fill="${TC.bg}" stroke="${TC.amber}" stroke-width="1.4"/><text x="${x}" y="${y + 4}" font-size="12" font-weight="700" text-anchor="middle" fill="${TC.amber}" pointer-events="none">+</text></g>`; });
  return s + '</svg>';
}

// ---- Grupos: la red grande resumida ----
const bubbleR = (n) => 9 + 3.3 * Math.sqrt(n);
function tempRing(x, y, r, members) {
  const n = members.length || 1; const cold = members.filter((c) => tempClass(c) === 'cold').length / n; const warm = members.filter((c) => tempClass(c) === 'warm').length / n;
  const R = r + 4, circ = 2 * Math.PI * R; const rot = `transform="rotate(-90 ${x} ${y})"`;
  return `<circle cx="${x}" cy="${y}" r="${R}" fill="none" stroke="${TC.line2}" stroke-width="2.5"/>${cold ? `<circle cx="${x}" cy="${y}" r="${R}" fill="none" stroke="${TC.frost}" stroke-width="2.5" stroke-dasharray="${(cold * circ).toFixed(1)} ${circ.toFixed(1)}" ${rot}/>` : ''}${warm ? `<circle cx="${x}" cy="${y}" r="${R}" fill="none" stroke="${TC.amber}" stroke-width="2.5" stroke-dasharray="${(warm * circ).toFixed(1)} ${circ.toFixed(1)}" stroke-dashoffset="${(-cold * circ).toFixed(1)}" ${rot}/>` : ''}`;
}
// Texto con contorno del color del fondo: se lee aunque pase por encima de líneas o círculos
const haloText = (x, y, text, fill, size = 9, weight = 600) => `<text x="${(+x).toFixed(1)}" y="${(+y).toFixed(1)}" font-size="${size}" font-weight="${weight}" text-anchor="middle" fill="${fill}" stroke="${TC.bg}" stroke-width="3.5" stroke-linejoin="round" paint-order="stroke" pointer-events="none">${esc(text)}</text>`;
function bubbleSvg(k, x, y, r, members, delay = null) {
  const col = groupColor(k);
  return `<g class="clickable${delay != null ? ' pop' : ''}" data-go="grupo/${encodeURIComponent(k)}" role="button" aria-label="${__('{0}: {1} personas', esc(k), members.length)}"${delay != null ? ` style="animation-delay:${delay}ms"` : ''}><circle cx="${x}" cy="${y}" r="${r}" fill="${col}" fill-opacity=".16" stroke="${col}" stroke-width="1.5"/>${tempRing(x, y, r, members)}<text x="${x}" y="${y + 4.5}" font-size="${r > 28 ? 14 : 12}" font-weight="700" text-anchor="middle" fill="${TC.tx}">${members.length}</text>${haloText(x, y + r + 15, k.length > 18 ? k.slice(0, 17) + '…' : k, labelCol(col), 8.5)}</g>`;
}
function groupsSvg() {
  const vis = new Set(visibleContacts().map((c) => c.id));
  const L = groups().list.map(([k, m]) => [k, m.filter((c) => vis.has(c.id))]).filter(([, m]) => m.length);
  if (!L.length) return `<div class="empty">${__('Sin contactos en esa fecha.')}</div>`;
  const cx = 200, cy = 214;
  const P = K.bubbleRing(L.map(([, m]) => bubbleR(m.length)), cx, cy, 150, 14); const at = new Map(L.map(([k], i) => [k, P[i]]));
  let s = `<svg viewBox="0 0 400 420" width="100%" role="img" aria-label="${__('Tu red resumida en {0} grupos y tu núcleo', L.length)}">${DEFS}`;
  const cl = crossLinks(); const maxL = Math.max(1, ...cl.values());
  s += `<g fill="none" stroke="${TC['map-edge']}" stroke-linecap="round" opacity=".75">`;
  cl.forEach((n, key) => { const [a, b] = key.split('|'); const p = at.get(a), q = at.get(b); if (p && q) s += `<path d="${K.quad(p.x, p.y, q.x, q.y, cx, cy, 0.45).d}" stroke-width="${(1 + (5 * n) / maxL).toFixed(1)}"/>`; });
  s += '</g>';
  const g = gaps().find((x) => at.has(x.a) && at.has(x.b));
  if (g) {
    const p = at.get(g.a), q = at.get(g.b); const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2; const ox = mx + (mx - cx) * 0.25, oy = my + (my - cy) * 0.25;
    const qx = 0.25 * p.x + 0.5 * ox + 0.25 * q.x, qy = 0.25 * p.y + 0.5 * oy + 0.25 * q.y;
    s += `<path class="flow" d="M${p.x} ${p.y} Q${ox.toFixed(1)} ${oy.toFixed(1)} ${q.x} ${q.y}" fill="none" stroke="${TC.amber}" stroke-width="1.6" stroke-dasharray="4 5" stroke-linecap="round"/><g><rect x="${(qx - 22).toFixed(1)}" y="${(qy - 8.5).toFixed(1)}" width="44" height="17" rx="8.5" fill="${TC.bg}" stroke="${TC.amber}"/><text x="${qx.toFixed(1)}" y="${(qy + 3).toFixed(1)}" font-size="8.5" font-weight="600" text-anchor="middle" fill="${TC.amber}">${__('Hueco')}</text></g>`;
  }
  // núcleo: los más cercanos, alrededor tuyo
  const core = S.data.contacts.filter((c) => vis.has(c.id) && (c.closeness || 2) >= 4).sort((a, b) => (b.closeness || 2) - (a.closeness || 2) || bridgeScore(b.id) - bridgeScore(a.id)).slice(0, 8);
  s += `<circle cx="${cx}" cy="${cy}" r="52" fill="none" stroke="${TC.line2}" stroke-dasharray="2 4"/><circle cx="${cx}" cy="${cy}" r="20" fill="${TC.tx}"/><text x="${cx}" y="${cy + 3.5}" font-size="10" font-weight="600" text-anchor="middle" fill="${TC.bg}">${__('VOS')}</text>`;
  core.forEach((c, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(core.length, 1); const x = +(cx + 52 * Math.cos(a)).toFixed(1), y = +(cy + 52 * Math.sin(a)).toFixed(1); if (tempClass(c) === 'warm') s += glowSvg(x, y, 7); s += nodeSvg(c, x, y, 1, { r: 9, go: 'mundo/' + c.id, noPop: true }); });
  if (core.length) s += `<text x="${cx}" y="${cy + 76}" font-size="8" text-anchor="middle" fill="${TC.mut}">${__('tu núcleo · {0} persona{1}', core.length, core.length > 1 ? 's' : '')}</text>`;
  L.forEach(([k, m], i) => { const p = P[i]; s += bubbleSvg(k, p.x, p.y, p.r, m, !S.mapAnimated ? i * 50 : null); });
  return s + '</svg>';
}

// ---- abrir un grupo ----
function vGrupo(key) {
  const k = decodeURIComponent(key || ''); const members = groups().members.get(k);
  if (!members) return shell(header(__('Grupo')) + `<div class="empty">${__('Ese grupo ya no existe.')}</div>`, 'form');
  const sort = S.groupSort || 'conectados'; const deg = (c) => (adjacency().get(c.id) || new Set()).size;
  const sorted = members.slice().sort(sort === 'frios' ? (a, b) => (temperature(b) ?? -1) - (temperature(a) ?? -1) : sort === 'nuevos' ? (a, b) => metAt(b).localeCompare(metAt(a)) : (a, b) => bridgeScore(b.id) - bridgeScore(a.id) || deg(b) - deg(a) || (b.closeness || 2) - (a.closeness || 2));
  const shown = sorted.slice(0, 14); const rest = members.length - shown.length; const col = groupColor(k);
  const cooling = members.filter((c) => (temperature(c) ?? 0) >= 1).length; const nuevos = members.filter((c) => daysSince(metAt(c)) <= 365).length;
  let b = `<div class="row" style="gap:10px;margin-bottom:6px"><button class="icon-btn" data-act="back" aria-label="${__('Volver')}">${I.back}</button><div><div class="tiny muted">${__('Tu red › Grupos')}</div><div style="font-family:'Space Grotesk',sans-serif;font-size:22px;font-weight:700;color:${labelCol(col)}">${esc(k)}</div></div></div>`;
  b += `<div class="statrow" style="grid-template-columns:repeat(3,1fr);margin:4px 0 10px"><div class="card stat"><div class="big">${members.length}</div><div class="tiny muted">${__('personas · {0}% de tu red', Math.round((100 * members.length) / Math.max(1, S.data.contacts.length)))}</div></div><div class="card stat"><div class="big" style="color:var(--frost)">${cooling}</div><div class="tiny muted">${__('se enfrían')}</div></div><div class="card stat"><div class="big" style="color:var(--green)">${nuevos}</div><div class="tiny muted">${__('nuevos en el año')}</div></div></div>`;
  b += `<div class="chips">${[['conectados', __('Más conectados')], ['frios', __('Se enfrían')], ['nuevos', __('Nuevos')]].map(([v, l]) => `<button class="chip ${sort === v ? 'on' : ''}" data-act="gsort" data-v="${v}">${l}</button>`).join('')}</div>`;
  // posiciones: 5 adentro, 9 afuera
  const cx = 200, cy = 200; const pos = new Map();
  shown.forEach((c, i) => { const inner = i < 5; const j = inner ? i : i - 5; const n = inner ? Math.min(5, shown.length) : shown.length - 5; const a = -Math.PI / 2 + (inner ? 0.3 : 0.15) + (j * 2 * Math.PI) / Math.max(n, 1); const R = inner ? 46 : 90; pos.set(c.id, [+(cx + R * Math.cos(a)).toFixed(1), +(cy + R * Math.sin(a)).toFixed(1)]); });
  // otros grupos conectados (y el hueco más grande)
  const cl = crossLinks(); const others = groups().list.filter(([o]) => o !== k).map(([o, m]) => ({ k: o, m, n: cl.get([k, o].sort().join('|')) || 0 }));
  const linked = others.filter((o) => o.n).sort((a, b) => b.n - a.n).slice(0, 6); const gap = others.filter((o) => !o.n && o.m.length >= 3 && o.k !== __('Otros')).sort((a, b) => b.m.length - a.m.length)[0];
  const ring = [...linked, ...(gap && linked.length < 7 ? [{ ...gap, gap: true }] : [])];
  // quién de este grupo llega a cada uno de los otros
  const bestLink = (o) => { let best = null; members.forEach((c) => { let n = 0; (adjacency().get(c.id) || new Set()).forEach((x) => { const xc = C(x); if (xc && groupOf(xc) === o.k) n++; }); if (n && (!best || n > best.n || (pos.has(c.id) && !pos.has(best.c.id) && n === best.n))) best = { c, n }; }); return best; };
  let s = `<svg viewBox="0 0 400 400" width="100%" role="img" aria-label="${__('Grupo {0} abierto', esc(k))}">${DEFS}<circle cx="${cx}" cy="${cy}" r="118" fill="${col}" fill-opacity=".07" stroke="${col}" stroke-opacity=".35" stroke-width="1.5"/>`;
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
  if (rest > 0) s += `<g class="clickable" data-act="grouplist" data-v="${esc(k)}" role="button" aria-label="${__('Ver los {0} en lista', members.length)}"><rect x="${cx - 40}" y="327" width="80" height="22" rx="11" fill="${TC.card}" stroke="${TC.line2}"/><text x="${cx}" y="341.5" font-size="9.5" font-weight="600" text-anchor="middle" fill="${TC.tx}">${__('+{0} más', rest)}</text></g>`;
  b += `<div id="mapwrap" class="mapwrap">${s}</svg></div>`;
  if (rows.length) b += `<div class="card col"><div class="tiny muted">${__('Quién conecta {0} con otros mundos', esc(k))}</div>${rows.map(({ o, bl }) => `<div class="row small">${bl ? `${av(bl.c, 'sm')}<span class="grow clickable" data-go="mundo/${bl.c.id}">${esc(bl.c.name)}</span><span style="color:${labelCol(groupColor(o.k))}">→ ${esc(o.k)} · ${o.n}</span>` : `<span class="dot" style="background:var(--amber)"></span><span class="grow">${esc(o.k)}</span><span style="color:var(--amber)">${__('nadie todavía: hueco')}</span>`}</div>`).join('')}</div>`;
  b += `<button class="btn full" data-act="grouplist" data-v="${esc(k)}">${__('Ver los {0} en lista', members.length)}</button>`;
  return shell(b, 'form');
}

// ---- una persona y su mundo ----
function vMundo(id) {
  const c = C(id); if (!c) return shell(header(__('Persona')) + `<div class="empty">${__('No existe ese contacto.')}</div>`, 'form');
  const nb = [...(adjacency().get(c.id) || new Set())].map(C).filter(Boolean).sort((a, b) => bridgeScore(b.id) - bridgeScore(a.id) || (b.closeness || 2) - (a.closeness || 2));
  const shown = nb.slice(0, 10); const restN = nb.length - shown.length;
  const nbIds = new Set(nb.map((x) => x.id)); const two = new Map(); // grupo → {n, via}
  nb.forEach((x) => (adjacency().get(x.id) || new Set()).forEach((y) => { if (y === c.id || nbIds.has(y)) return; const yc = C(y); if (!yc) return; const g = groupOf(yc); const v = two.get(g) || { n: 0, ids: new Set(), via: new Map() }; if (!v.ids.has(y)) { v.ids.add(y); v.n++; } v.via.set(x.id, (v.via.get(x.id) || 0) + 1); two.set(g, v); }));
  const twoTotal = new Set([...two.values()].flatMap((v) => [...v.ids])).size;
  const groupsJoined = new Set(nb.map(groupOf)); const cx = 200, cy = 170;
  const pos = new Map(); shown.forEach((x, i) => { const a = (-60 + (300 * (i + 0.5)) / shown.length) * Math.PI / 180; pos.set(x.id, [+(cx + 95 * Math.cos(a)).toFixed(1), +(cy + 95 * Math.sin(a)).toFixed(1), a]); });
  const lc = lastContact(c.id); const tl = tempClass(c);
  let s = `<svg viewBox="0 0 400 360" width="100%" role="img" aria-label="${__('{0} en el centro, sus vínculos alrededor y a qué grupos llega a un salto', esc(c.name))}">${DEFS}`;
  const pills = [...two.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 6).map(([g, v]) => { const via = [...v.via.entries()].sort((a, b) => b[1] - a[1]).find(([x]) => pos.has(x)); return { g, n: v.n, via: via ? via[0] : null }; }).filter((p) => p.via);
  pills.sort((a, b) => pos.get(a.via)[2] - pos.get(b.via)[2]);
  pills.forEach((p, i) => { const a = (-60 + (300 * (i + 0.5)) / pills.length) * Math.PI / 180; const x = cx + 162 * Math.cos(a), y = cy + 150 * Math.sin(a); const w = Math.min(96, (p.g.length + 4) * 5.2 + 10); const from = pos.get(p.via); const pc = groupColor(p.g);
    s += `<line x1="${from[0]}" y1="${from[1]}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${TC.line2}" stroke-dasharray="2 4"/><g class="clickable" data-go="grupo/${encodeURIComponent(p.g)}" role="button" aria-label="${__('{0}: {1} a un salto', esc(p.g), p.n)}"><rect x="${(Math.max(2, Math.min(398 - w, x - w / 2))).toFixed(1)}" y="${(y - 12).toFixed(1)}" width="${w.toFixed(1)}" height="24" rx="12" fill="${TC.card}" stroke="${pc}" stroke-opacity=".7"/><text x="${(Math.max(2 + w / 2, Math.min(398 - w / 2, x))).toFixed(1)}" y="${(y + 3.5).toFixed(1)}" font-size="8.5" text-anchor="middle" fill="${labelCol(pc)}">${esc(p.g.length > 13 ? p.g.slice(0, 12) + '…' : p.g)} · ${p.n}</text></g>`; });
  s += `<line class="${(c.closeness || 2) >= 3 ? 'flow' : ''}" x1="${cx}" y1="52" x2="${cx}" y2="${cy - 24}" stroke="${(c.closeness || 2) >= 3 ? TC.amber : TC.line2}" stroke-width="2" stroke-dasharray="5 4"/><text x="${cx + 7}" y="104" font-size="8" fill="${(c.closeness || 2) >= 3 ? TC.amber : TC.mut}">${esc(CLOSE[(c.closeness || 2) - 1].toLowerCase())}${lc ? (' ' + __('· hace') + ' ') + daysSince(lc) + (' ' + __('días')) : ''}</text>`;
  shown.forEach((x) => { const [px, py] = pos.get(x.id); s += `<line x1="${cx}" y1="${cy}" x2="${px}" y2="${py}" stroke="${TC.mut}" stroke-width="1.3" opacity=".7"/>`; });
  shown.forEach((x, i) => shown.slice(i + 1).forEach((y) => { if (related(x.id, y.id)) { const p = pos.get(x.id), q = pos.get(y.id); s += `<line x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}" stroke="${TC['map-edge']}" opacity=".6"/>`; } }));
  if (tl === 'warm') s += `<circle class="glow" cx="${cx}" cy="${cy}" r="30" fill="${TC.amber}" filter="url(#mblur)"/>`;
  s += `<circle cx="${cx}" cy="40" r="14" fill="${TC.tx}"/><text x="${cx}" y="43.5" font-size="8.5" font-weight="600" text-anchor="middle" fill="${TC.bg}">${__('VOS')}</text>`;
  s += nodeSvg(c, cx, cy, 1, { r: 22, noPop: true, go: 'contacto/' + c.id });
  const labels = labelsFor(shown, new Map(shown.map((x) => [x.id, pos.get(x.id)])), () => true, [0, 0, 400, 360]);
  shown.forEach((x) => { const [px, py] = pos.get(x.id); s += nodeSvg(x, px, py, 1, { r: Math.max(8, Math.min(13, nodeR(x))), label: labels.get(x.id), go: 'mundo/' + x.id, strong: true, noPop: true }); });
  if (restN > 0) s += `<text x="${cx}" y="${cy + 125}" font-size="9" text-anchor="middle" fill="${TC.mut}">${__('+{0} más', restN)}</text>`;
  const sug = suggestions().find((x) => x.a === c.id || x.b === c.id);
  let b = `<div class="row" style="justify-content:space-between;margin-bottom:4px"><button class="icon-btn" data-act="back" aria-label="${__('Volver')}">${I.back}</button><span class="small muted">${__('El mundo de {0}', esc(firstName(c.name)))}</span><span style="width:44px"></span></div>`;
  b += `<div class="mapwrap">${s}</svg></div>`;
  b += `<div class="card col" style="gap:12px"><div class="row">${av(c, 'lg')}<div class="grow"><div class="b" style="font-size:18px">${esc(c.name)}</div><div class="tiny muted">${esc(jobsText(c, ' · ') || __('Sin rubro'))}</div><div class="tiny" style="color:${tl === 'cold' ? 'var(--frost)' : tl === 'warm' ? 'var(--amber)' : 'var(--mut)'}">${TEMP[tl]}${lc ? (' ' + __('· hablaron hace') + ' ') + daysSince(lc) + (' ' + __('días')) : ''}</div></div></div>
    <div class="statrow" style="grid-template-columns:repeat(3,1fr);margin:0"><div class="card stat" style="background:var(--bg)"><div class="big">${nb.length}</div><div class="tiny muted">${__('conoce de tu red')}</div></div><div class="card stat" style="background:var(--bg)"><div class="big">${twoTotal}</div><div class="tiny muted">${__('a un salto')}</div></div><div class="card stat" style="background:var(--bg)"><div class="big" style="color:var(--amber)">${groupsJoined.size}</div><div class="tiny muted">${__('grupos que une')}</div></div></div>
    ${sug ? `<div class="card row" style="background:var(--bg);margin:0"><span class="dot" style="background:var(--amber)"></span><span class="grow small" style="color:var(--tx2);line-height:1.4"><b style="color:var(--tx)">${esc(cname(sug.a === c.id ? sug.b : sug.a))}</b>: ${esc(sug.reason)}</span><button class="btn sm amber" data-act="intro" data-a="${sug.a}" data-b="${sug.b}" data-t="${sug.type}" data-why="${esc(sug.reason)}">${__('Presentar')}</button></div>` : ''}
    ${extsOf(c.id).length ? `<div><div class="tiny muted" style="margin-bottom:6px">${__('Conoce afuera de tu red')}</div><div class="tags">${extsOf(c.id).map((e) => `<span class="person clickable" data-act="extedit" data-id="${e.id}" style="border-style:dashed">${esc(extTitle(e))}${e.relation ? ` <span class="muted">· ${esc(e.relation)}</span>` : ''}</span>`).join('')}</div></div>` : ''}
    <div class="grid2"><button class="btn" data-go="contacto/${c.id}">${__('Ver ficha')}</button><button class="btn primary" data-act="reconnect" data-id="${c.id}">${__('Escribirle')}</button></div></div>`;
  return shell(b, 'form');
}

// --- grafo: tus círculos reales (quién conoce a quién), dibujo estable, camino desde vos ---
// Los rubros solo dan el color; la posición la decide con quién se conoce cada uno. VOS no entra al dibujo
// (conocés a todos: tiraría a todos al centro). Las posiciones se guardan en el dispositivo para que el mapa no cambie.
// Con más de GBIG personas, cada círculo arranca cerrado como una burbuja; se abre al tocarlo.
const G = { nodes: [], edges: [], k: 1, tx: 0, ty: 0, sel: null, comm: null, open: new Set(), comms: new Map(), cof: new Map(), big: false, asks: null, skip: new Set() };
const GBIG = 80, GPOS = 'red.gpos';
function gSaved() { if (!G.saved) { G.saved = new Map(); try { Object.entries(JSON.parse(localStorage.getItem(GPOS) || '{}')).forEach(([k, v]) => G.saved.set(k, v)); } catch { /* sin almacenamiento */ } } return G.saved; }
function gSave() { const s = gSaved(); G.nodes.forEach((n) => s.set(String(n.id), [n.x, n.y])); try { localStorage.setItem(GPOS, JSON.stringify(Object.fromEntries(s))); } catch { /* lleno o bloqueado */ } }
function commName(mem, used) {
  const ids = new Set(mem.map((c) => c.id)); const adj = adjacency();
  const hub = mem.slice().sort((a, b) => [...(adj.get(b.id) || [])].filter((x) => ids.has(x)).length - [...(adj.get(a.id) || [])].filter((x) => ids.has(x)).length || (b.closeness || 2) - (a.closeness || 2))[0];
  const cnt = new Map(); mem.forEach((c) => { const k = groupOf(c); if (k && k !== __('Sin rubro') && k !== __('Otros')) cnt.set(k, (cnt.get(k) || 0) + 1); });
  const top = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0];
  let name = top && mem.length >= 3 && top[1] / mem.length >= 0.6 ? top[0] : __('Círculo de {0}', firstName(hub.name));
  if (used.has(name)) name = __('Círculo de {0}', hub.name); if (used.has(name)) name += ` (${mem.length})`; used.add(name); return name;
}
function graphComms(cs) {
  const m = K.communities(cs.map((c) => c.id), visibleRelations(cs).map((r) => [r.a, r.b]));
  const by = new Map(); cs.forEach((c) => { const g = m.get(c.id); const k = g < 0 ? 'z' : g; if (!by.has(k)) by.set(k, []); by.get(k).push(c); });
  const comms = new Map(), used = new Set();
  [...by.entries()].sort((a, b) => (a[0] === 'z') - (b[0] === 'z') || a[0] - b[0]).forEach(([g, mem]) => {
    const key = g === 'z' ? 'sueltos' : 'c' + Math.min(...mem.map((c) => c.id));
    comms.set(key, { key, members: mem, name: g === 'z' ? __('Sin vínculos cargados') : commName(mem, used) });
  });
  return comms;
}
// ¿Este círculo se ve como burbuja? (solo en redes grandes, y nunca si adentro está lo que estás mirando)
function gCollapsed(cm) {
  if (!G.big || G.open.has(cm.key) || cm.members.length <= 2) return false;
  const F = ideaFocus(); return !cm.members.some((c) => c.id === G.sel || F?.ids.has(c.id));
}
function initGraph() {
  const cs = lensContacts(visibleContacts()); const saved = gSaved();
  G.comms = graphComms(cs); G.cof = new Map(); G.comms.forEach((cm) => cm.members.forEach((c) => G.cof.set(c.id, cm.key)));
  G.big = cs.length > GBIG; if (G.sel && !G.cof.has(G.sel)) G.sel = null; if (G.comm && !G.comms.has(G.comm)) G.comm = null;
  // centro de cada círculo: alrededor del medio, con lugar según su tamaño
  const L = [...G.comms.values()]; const ring = L.length > 1 ? K.bubbleRing(L.map((cm) => 10 + 9 * Math.sqrt(cm.members.length)), 180, 200, Math.min(150, 30 + 22 * L.length), 10) : [{ x: 180, y: 200 }];
  const center = new Map(L.map((cm, i) => [cm.key, [ring[i].x, ring[i].y]]));
  const prev = new Map(G.nodes.map((n) => [String(n.id), n])); const N = []; const at = new Map(); let fresh = 0;
  const jit = (id, k) => (((id * 9301 + 49297 * k) % 233280) / 233280 - 0.5) * 30;
  L.forEach((cm) => {
    // un círculo que se abre se despliega donde estaba su burbuja
    const mp = prev.get('m:' + cm.key) || (saved.get('m:' + cm.key) && { x: saved.get('m:' + cm.key)[0], y: saved.get('m:' + cm.key)[1] });
    const [cx, cy] = !gCollapsed(cm) && mp ? [mp.x, mp.y] : center.get(cm.key);
    if (gCollapsed(cm)) { const id = 'm:' + cm.key; const p = prev.get(id) || (saved.get(id) && { x: saved.get(id)[0], y: saved.get(id)[1] }); if (!p) fresh++; N.push({ id, meta: true, key: cm.key, n: cm.members.length, r: bubbleR(cm.members.length) + 4, cx, cy, x: p ? p.x : cx, y: p ? p.y : cy }); cm.members.forEach((c) => at.set(c.id, N.length - 1)); return; }
    cm.members.forEach((c) => {
      const p = prev.get(String(c.id)) || (saved.get(String(c.id)) && { x: saved.get(String(c.id))[0], y: saved.get(String(c.id))[1] });
      let x = p?.x, y = p?.y;
      if (!p) { fresh++; const nb = [...(adjacency().get(c.id) || [])].map((v) => saved.get(String(v))).filter(Boolean); x = (nb.length ? nb.reduce((s, q) => s + q[0], 0) / nb.length : cx) + jit(c.id, 1); y = (nb.length ? nb.reduce((s, q) => s + q[1], 0) / nb.length : cy) + jit(c.id, 2); }
      N.push({ id: c.id, c, key: cm.key, r: nodeR(c), cx, cy, x, y }); at.set(c.id, N.length - 1);
    });
  });
  const ew = new Map(); visibleRelations(cs).forEach((r) => { const s = at.get(r.a), t = at.get(r.b); if (s == null || t == null || s === t) return; const k = s < t ? s + '-' + t : t + '-' + s; ew.set(k, (ew.get(k) || 0) + 1); });
  G.edges = [...ew.entries()].map(([k, n]) => { const [s, t] = k.split('-').map(Number); return { s, t, n, w: N[s].meta || N[t].meta ? Math.min(1.2, 0.3 + 0.15 * n) : 1 }; });
  G.nodes = N; G.at = at;
  // con todo ya ubicado, apenas se acomoda; si hay gente nueva, se reacomoda más (pero los de siempre quedan cerca de donde estaban)
  let sig = 5381; G.edges.map((e) => N[e.s].id + '-' + N[e.t].id).sort().join(',').split('').forEach((ch) => (sig = (sig * 33) ^ ch.charCodeAt(0)) | 0); sig = String(sig >>> 0); const same = saved.get('_sig') === sig; saved.set('_sig', sig);
  const opt = { gap: 9 }; if (!fresh) { if (!same) K.forceStep(N, G.edges, 30, { ...opt, alpha0: 0.12 }); } else K.forceStep(N, G.edges, fresh === N.length ? 320 : 160, { ...opt, alpha0: fresh === N.length ? 1 : 0.45 });
  gSave(); if (!prev.size || fresh) fitGraph();
  drawGraph(); bindGraph(); showGraphCard();
  const inp = document.getElementById('gsearch'); if (inp && !inp._b) { inp._b = true; const go2 = () => graphFind(inp.value); inp.addEventListener('change', go2); inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go2(); } }); }
}
// Buscar: centra y selecciona (si está dentro de una burbuja, la abre)
function graphFind(q) {
  q = norm(q).trim(); if (!q) return; const cs = lensContacts(visibleContacts());
  const c = cs.find((x) => norm(x.name) === q) || cs.find((x) => norm(x.name).startsWith(q)) || cs.find((x) => norm(x.name).includes(q));
  if (!c) { toast(__('No está en el grafo')); return; }
  G.sel = c.id; G.comm = null; const key = G.cof.get(c.id); if (key) G.open.add(key);
  if (!G.at?.has(c.id) || G.nodes[G.at.get(c.id)].meta) initGraph();
  const n = G.nodes[G.at.get(c.id)]; if (!n) return; G.k = Math.max(G.k, 1.25); G.tx = 180 - G.k * n.x; G.ty = 200 - G.k * n.y;
  drawGraph(); showGraphCard(); const inp = document.getElementById('gsearch'); if (inp) { inp.value = ''; inp.blur(); }
}
// Encuadre: que entre toda la red, sin agrandar las redes chicas
function fitGraph() {
  const N = G.nodes; if (!N.length) return;
  const x0 = Math.min(...N.map((n) => n.x - n.r)) - 20, x1 = Math.max(...N.map((n) => n.x + n.r)) + 20, y0 = Math.min(...N.map((n) => n.y - n.r)) - 26, y1 = Math.max(...N.map((n) => n.y + n.r)) + 24;
  const k = Math.max(0.3, Math.min(1.15, 360 / (x1 - x0), 400 / (y1 - y0)));
  G.k = k; G.tx = 180 - (k * (x0 + x1)) / 2; G.ty = 200 - (k * (y0 + y1)) / 2;
}
// Camino más cálido desde vos hasta la persona elegida
const gPath = () => (G.sel && C(G.sel) ? warmPath(G.sel) : null);
function drawGraph() {
  const v = document.getElementById('gview'); if (!v) return;
  const N = G.nodes; const sel = G.sel; const F = ideaFocus(); const P = !F && gPath();
  const pathSet = new Set(P ? P.path : []); const nb = sel ? adjacency().get(sel) || new Set() : new Set();
  const onId = (id) => (F ? F.ids.has(id) : sel ? id === sel || nb.has(id) || pathSet.has(id) : G.comm ? G.cof.get(id) === G.comm : true);
  const onN = (n) => (n.meta ? (F || sel ? false : !G.comm || G.comm === n.key) : onId(n.id));
  const vos = [(26 - G.tx) / G.k, (26 - G.ty) / G.k]; // VOS vive fijo en la esquina; en coordenadas del dibujo está acá
  const posOf = (id) => (id === 0 ? vos : G.at.has(id) ? [N[G.at.get(id)].x, N[G.at.get(id)].y] : null);
  let s = `${DEFS}<g transform="translate(${G.tx.toFixed(1)} ${G.ty.toFixed(1)}) scale(${G.k.toFixed(3)})">`;
  // contorno de cada círculo (su nombre se toca para ver quién te abre la puerta)
  const boxes = []; let hl = '';
  G.comms.forEach((cm) => {
    if (gCollapsed(cm)) return; const pts = cm.members.map((c) => N[G.at.get(c.id)]).filter(Boolean); if (pts.length < 2) return;
    const h = K.hull(pts.map((n) => [n.x, n.y])); const d = 'M' + h.map((p) => p.join(' ')).join('L') + (h.length > 2 ? 'Z' : '');
    const lit = G.comm === cm.key, dim = (G.comm && !lit) || sel || F; const pad = 14 + Math.max(...pts.map((n) => n.r)) * 0.4;
    s += `<g opacity="${lit ? 0.16 : dim ? 0.035 : 0.075}" pointer-events="none"><path d="${d}" fill="${TC.tx}" stroke="${TC.tx}" stroke-width="${(2 * pad).toFixed(1)}" stroke-linejoin="round" stroke-linecap="round"/></g>`;
    const top = Math.min(...pts.map((n) => n.y - n.r)) - pad + 2; const xs = pts.map((n) => n.x); const mx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const label = cm.name.length > 24 ? cm.name.slice(0, 23) + '…' : cm.name; const w = label.length * 4.6 + 8, box = { x: mx - w / 2, y: top - 9, w, h: 12 };
    if (dim && !lit) return; if (boxes.some((b) => box.x < b.x + b.w && b.x < box.x + box.w && box.y < b.y + b.h && b.y < box.y + box.h)) return; boxes.push(box);
    hl += `<g class="clickable" data-comm="${cm.key}" role="button" aria-label="${__('Círculo {0}: {1} personas', esc(cm.name), cm.members.length)}"><rect x="${box.x.toFixed(1)}" y="${box.y.toFixed(1)}" width="${w.toFixed(1)}" height="12" fill="transparent"/>${haloText(mx, top, label, lit ? TC.tx : TC.tx2, 8, lit ? 700 : 600)}</g>`;
  });
  G.edges.forEach((e) => {
    const a = N[e.s], b = N[e.t]; const onPath = P && !a.meta && !b.meta && P.path.some((x, i) => i && ((x === a.id && P.path[i - 1] === b.id) || (x === b.id && P.path[i - 1] === a.id)));
    const lit = !F && sel && (a.id === sel || b.id === sel); const vis = onN(a) && onN(b) && (!sel || lit || onPath); const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2; const qx = mx + (b.y - a.y) * 0.1, qy = my - (b.x - a.x) * 0.1;
    if (onPath) return;
    s += `<path d="M${a.x} ${a.y} Q${qx.toFixed(1)} ${qy.toFixed(1)} ${b.x} ${b.y}" fill="none" stroke="${lit ? TC['map-edge-lit'] : TC['map-edge']}" stroke-width="${a.meta || b.meta ? Math.min(5, 0.8 + Math.log2(e.n)).toFixed(1) : (lit ? 1.6 : 1) * ({ 1: 0.6, 3: 1.8 }[relMap().get(pairKey(a.id, b.id))?.strength] || 1)}" opacity="${vis ? (lit ? 0.9 : 0.45) : 0.06}"/>`;
  });
  if (P) for (let i = 1; i < P.path.length; i++) { const p = posOf(P.path[i - 1]), q = posOf(P.path[i]); if (p && q) s += `<line class="flow" x1="${p[0].toFixed(1)}" y1="${p[1].toFixed(1)}" x2="${q[0].toFixed(1)}" y2="${q[1].toFixed(1)}" stroke="${TC.amber}" stroke-width="${(2.4 / Math.max(G.k, 0.6)).toFixed(2)}" stroke-dasharray="6 4" stroke-linecap="round"/>`; }
  if (F) s += focusLines(posOf, F);
  if (colorBy() !== 'cercania') N.forEach((n) => { if (!n.meta && tempClass(n.c) === 'warm' && onN(n)) s += glowSvg(n.x, n.y, n.r); });
  const people = N.filter((n) => !n.meta); const pos = new Map(people.map((n) => [n.id, [n.x, n.y]]));
  // círculos cerrados (redes grandes): burbuja con la cantidad; el nombre se acomoda como el de las personas
  const metas = N.filter((n) => n.meta);
  const vb = [-G.tx / G.k, -G.ty / G.k, (360 - G.tx) / G.k, (400 - G.ty) / G.k];
  const mlab = K.placeLabels(metas.slice().sort((a, b) => b.n - a.n).map((n) => { const t = G.comms.get(n.key).name; return { id: n.id, x: n.x, y: n.y, r: n.r + 5, text: t.length > 22 ? t.slice(0, 21) + '…' : t, size: 8.5 }; }), vb, boxes);
  metas.forEach((n) => { const cm = G.comms.get(n.key); const l = mlab.get(n.id); const t = cm.name.length > 22 ? cm.name.slice(0, 21) + '…' : cm.name;
    s += `<g class="clickable" data-meta="${n.key}" role="button" aria-label="${__('Abrir {0}: {1} personas', esc(cm.name), n.n)}" opacity="${onN(n) ? 1 : 0.25}"><circle cx="${n.x}" cy="${n.y}" r="${n.r - 4}" fill="${TC.tx}" fill-opacity=".07" stroke="${TC['map-edge']}" stroke-width="1.2"/>${tempRing(n.x, n.y, n.r - 4, cm.members)}<text x="${n.x}" y="${n.y + 4.5}" font-size="${n.r > 32 ? 14 : 12}" font-weight="700" text-anchor="middle" fill="${TC.tx}" pointer-events="none">${n.n}</text>${l ? `<text x="${l.x}" y="${l.y}" font-size="8.5" font-weight="600" text-anchor="${l.anchor}" fill="${TC.tx2}" stroke="${TC.bg}" stroke-width="3" stroke-linejoin="round" paint-order="stroke" pointer-events="none">${esc(t)}</text>` : ''}</g>`;
    boxes.push({ x: n.x - n.r - 5, y: n.y - n.r - 5, w: 2 * n.r + 10, h: 2 * n.r + 10 }); if (l) boxes.push(l.box); });
  people.forEach((n) => { s += nodeSvg(n.c, n.x, n.y, onN(n) && (F || inFilter(n.c)) ? 1 : 0.12, { tag: F?.tags.get(n.id), noPop: true }); });
  const labels = G.k >= 1.4 ? null : labelsFor(people.map((n) => n.c), pos, (c) => (F ? F.ids.has(c.id) : c.id === sel), vb, boxes);
  s += `<g class="names">${people.map((n) => { const l = labels ? labels.get(n.id) : { x: n.x, y: +(n.y + n.r + 10).toFixed(1), anchor: 'middle' }; return l ? `<g opacity="${onN(n) ? 1 : 0.15}">${nodeLabel(n.c, l, (n.c.closeness || 2) >= 4 || n.id === sel)}</g>` : ''; }).join('')}</g>`;
  // conocidos del elegido que no están en tu red: puntitos alrededor
  if (sel && G.at?.has(sel) && !N[G.at.get(sel)].meta) { const n = N[G.at.get(sel)]; const xs = extsOf(sel).slice(0, 8); xs.forEach((e, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(xs.length, 1) + 0.4; const R2 = n.r + 22; const x = n.x + R2 * Math.cos(a), y = n.y + R2 * Math.sin(a); s += `<g class="clickable" data-ext="${e.id}"><title>${esc(extTitle(e))} · ${esc(extRel(e))}</title><line x1="${n.x}" y1="${n.y}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${TC.mut}" stroke-dasharray="2 3" opacity=".7"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.5" fill="${TC.bg}" stroke="${TC.mut}" stroke-dasharray="2 1.5"/>${haloText(x, y + 13, (e.role || '').slice(0, 18), TC.mut, 7, 500)}</g>`; }); }
  s += hl + '</g>';
  if (P || F) s += `<circle cx="26" cy="26" r="15" fill="${TC.tx}"/><text x="26" y="29.5" font-size="9" font-weight="700" text-anchor="middle" fill="${TC.bg}" pointer-events="none">${__('VOS')}</text>`;
  v.innerHTML = s;
}
function bindGraph() {
  const svg = document.getElementById('gsvg'); if (!svg || svg._bound) return; svg._bound = true;
  const ptrs = new Map(); let drag = null, moved = 0, pinch = null, raf = 0;
  const scale = () => 360 / svg.clientWidth;
  const redraw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; drawGraph(); }); };
  const zoomTo = (nk) => { G.tx = 180 - ((180 - G.tx) * nk) / G.k; G.ty = 200 - ((200 - G.ty) * nk) / G.k; G.k = nk; };
  svg.addEventListener('pointerdown', (e) => {
    svg.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = 0;
    if (ptrs.size === 2) { const [p, q] = [...ptrs.values()]; pinch = { d: Math.hypot(p.x - q.x, p.y - q.y), k: G.k }; drag = null; return; }
    const cm = e.target.closest('[data-comm]'); if (cm) { drag = { comm: cm.dataset.comm }; return; }
    const xe = e.target.closest('[data-ext]'); if (xe) { drag = { ext: +xe.dataset.ext }; return; }
    const g = e.target.closest('[data-nid],[data-meta]'); const n = g ? G.nodes.find((x) => String(x.id) === (g.dataset.nid || 'm:' + g.dataset.meta)) : null;
    drag = n ? { node: n } : { pan: true }; if (n) n.drag = true;
  });
  svg.addEventListener('pointermove', (e) => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    const dx = (e.clientX - p.x) * scale(), dy = (e.clientY - p.y) * scale(); moved += Math.abs(dx) + Math.abs(dy); p.x = e.clientX; p.y = e.clientY;
    if (pinch && ptrs.size === 2) { const [a, b] = [...ptrs.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); zoomTo(Math.max(0.3, Math.min(4, (pinch.k * d) / pinch.d))); redraw(); return; }
    if (!drag || drag.comm || drag.ext) return;
    if (drag.node) { drag.node.x += dx / G.k; drag.node.y += dy / G.k; if (moved > 6) K.forceStep(G.nodes, G.edges, 1, { alpha0: 0.08, gap: 9 }); } else { G.tx += dx; G.ty += dy; }
    redraw();
  });
  const up = (e) => {
    ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; const tap = moved < 6;
    if (drag?.node) {
      const n = drag.node; n.drag = false;
      if (!tap) gSave();
      else if (n.meta) { G.open.add(n.key); G.comm = n.key; G.sel = null; initGraph(); }
      else { G.sel = G.sel === n.id ? null : n.id; G.comm = null; showGraphCard(); drawGraph(); }
    } else if (drag?.ext && tap) { const x = S.data.exts.find((v) => v.id === drag.ext); if (x) sheetExt(x); }
    else if (drag?.comm && tap) { G.comm = G.comm === drag.comm ? null : drag.comm; G.sel = null; showGraphCard(); drawGraph(); }
    else if (drag?.pan && tap) { G.sel = null; G.comm = null; showGraphCard(); drawGraph(); }
    drag = null;
  };
  svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
  svg.addEventListener('wheel', (e) => { e.preventDefault(); zoomTo(Math.max(0.3, Math.min(4, G.k * (e.deltaY < 0 ? 1.12 : 0.89)))); redraw(); }, { passive: false });
}
// Tarjeta bajo el grafo: la persona elegida y tu camino hasta ella, o el círculo elegido y quién te abre la puerta
function showGraphCard() {
  const el = document.getElementById('gcard'); if (!el) return;
  const c = G.sel ? C(G.sel) : null; const cm = !c && G.comm ? G.comms.get(G.comm) : null;
  if (c) {
    const n = (adjacency().get(c.id) || new Set()).size; const p = warmPath(c.id); const chain = p ? p.path.slice(1) : [];
    const vl = p ? vigLine(p.path[1], chain.length > 1 ? c.id : null) : '';
    const route = (!p ? `<span style="color:var(--amber)">${__('Nadie de tu red te acerca: cargá a quién conoce.')}</span>` : chain.length === 1 ? __('Lo conocés directo.') : `${__('Tu camino:')} <b style="color:var(--tx)">${__('Vos → {0}</b>', chain.map((x) => esc(firstName(cname(x)))).join(' → '))}`) + (vl ? `<br><span class="tiny muted">${esc(vl)}</span>` : '');
    const act = p && chain.length > 1 ? `<button class="btn sm primary" data-act="intro" data-a="${p.path[1]}" data-b="${p.path[2]}" data-t="puntual" data-why="${esc(__('Para llegar a {0}', c.name))}">${__('Pedir intro a {0}', esc(firstName(cname(p.path[1]))))}</button>` : `<button class="btn sm primary" data-act="reconnect" data-id="${c.id}">${__('Escribirle')}</button>`;
    el.innerHTML = `<div class="card col" style="margin-top:8px;gap:8px"><div class="row">${av(c)}<div class="grow"><div class="b">${esc(c.name)}</div><div class="tiny muted">${__('{0} · conoce a {1} de tu red{2}', esc(rubrosOf(c).map((r) => r.name).join(' · ') || __('Sin rubro')), n, extsOf(c.id).length ? (' ' + __('y a {0} de afuera', extsOf(c.id).length)) : '')}</div></div><button class="btn sm" data-go="mundo/${c.id}">${__('Su mundo')}</button></div><div class="row small" style="color:var(--tx2);justify-content:space-between;gap:8px;flex-wrap:wrap"><span class="grow">${route}</span>${act}</div></div>`;
  } else if (cm) {
    const ids = new Set(cm.members.map((x) => x.id)); const adj = adjacency();
    const warmth = (x) => { const t = temperature(x); return t == null ? 2 : t; };
    const doors = cm.members.slice().sort((a, b) => (b.closeness || 2) - (a.closeness || 2) || warmth(a) - warmth(b)).slice(0, 3);
    const out = new Map(); cm.members.forEach((x) => (adj.get(x.id) || new Set()).forEach((y) => { if (!ids.has(y) && C(y)) out.set(y, (out.get(y) || 0) + 1); }));
    const bridges = [...out.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
    const rub = [...new Set(cm.members.map((x) => groupOf(x)).filter((k) => k && k !== __('Sin rubro')))].slice(0, 4);
    const cold = cm.members.filter((x) => tempClass(x) === 'cold').length;
    const person = (x, sub) => `<span class="person clickable" data-go="contacto/${x.id}">${av(x, 'sm')}${esc(firstName(x.name))}${sub ? ` <span class="muted">· ${sub}</span>` : ''}</span>`;
    el.innerHTML = `<div class="card col" style="margin-top:8px;gap:8px"><div class="row" style="justify-content:space-between;gap:8px"><div><div class="b">${esc(cm.name)}</div><div class="tiny muted">${__('{0} persona{1}{2}{3}', cm.members.length, cm.members.length > 1 ? 's' : '', rub.length ? ' · ' + esc(rub.join(', ')) : '', cold ? (' ' + __('· {0} se enfría{1}', cold, cold > 1 ? 'n' : '')) : '')}</div></div>${G.big && G.open.has(cm.key) ? `<button class="btn sm" data-act="gclose" data-v="${cm.key}">${__('Cerrar')}</button>` : ''}</div>
      ${cm.key === 'sueltos' ? `<div class="small" style="color:var(--tx2);line-height:1.4">${__('No cargaste a quién conocen. Abrí a alguno y tocá <b>+ Vínculo</b>, o respondé las preguntas de abajo.')}</div>` : `<div class="tiny muted">${__('Tu mejor puerta de entrada')}</div><div class="tags">${doors.map((x) => person(x, CLOSE[(x.closeness || 2) - 1].toLowerCase())).join('')}</div>
      <div class="tiny muted">${__('Te conectan desde afuera')}</div>${bridges.length ? `<div class="tags">${bridges.map(([y, k]) => person(C(y), __('conoce a {0}', k))).join('')}</div>` : `<div class="small" style="color:var(--amber)">${__('Nadie más de tu red los conoce: sos el único puente.')}</div>`}`}</div>`;
  } else el.innerHTML = '';
  showGraphAsk();
}
// "¿Se conocen?": el grafo vale lo que valen los vínculos cargados; preguntamos por las parejas más probables
function graphAsks() {
  const key = `${S.data.contacts.length}|${S.data.relations.length}|${(S.data.settings?.notKnown || []).length}|${S.data.interactions.length}|${S.data.gatherings.length}|${S.data.inboxs.length}`; if (G.asksKey !== key) { G.asks = null; G.asksKey = key; }
  // además de los encuentros: reuniones del calendario y mails donde estaban juntos (aunque todavía no los registraste)
  const seen = S.data.inboxs.filter((i) => (i.contactIds || []).length > 1).map((i) => ({ contactIds: i.contactIds, pts: 2, why: i.type === 'calendar' ? __('estuvieron en «{0}»', i.title || __('una reunión')) : __('estaban en el mismo mail') }));
  if (!G.asks) G.asks = K.likelyPairs({ contacts: S.data.contacts, relations: S.data.relations, gatherings: S.data.gatherings, interactions: [...S.data.interactions, ...seen], no: S.data.settings?.notKnown || [] });
  return G.asks.filter((p) => !G.skip.has(pairKey(p.a, p.b)) && C(p.a) && C(p.b));
}
function showGraphAsk() {
  const el = document.getElementById('gask'); if (!el) return; const L = graphAsks(); const p = L[0];
  const wa = `<div class="tiny muted" style="text-align:center;margin-top:8px">${__('¿Tenés un grupo de WhatsApp con varios?')} <span class="clickable" style="color:var(--teal)" data-go="importar">${__('Subilo')}</span> ${__('y anoto que se conocen.')}</div>`;
  if (!p) { const lone = G.comms.get('sueltos')?.members.length || 0; el.innerHTML = (lone ? `<div class="tiny muted" style="text-align:center;margin-top:8px">${__('{0} persona{1} sin vínculos cargados: tocá el círculo «Sin vínculos cargados» para verlas.', lone, lone > 1 ? 's' : '')}</div>` : '') + wa; return; }
  const a = C(p.a), b = C(p.b);
  el.innerHTML = `<div class="card col" style="margin-top:8px;gap:8px"><div class="row" style="justify-content:space-between"><span class="tiny muted">${__('¿Se conocen? Así el grafo y las intros mejoran')}</span><span class="tiny muted">${L.length > 1 ? __('quedan {0}', L.length) : ''}</span></div>
    <div class="row" style="gap:6px;flex-wrap:wrap"><span class="person">${av(a, 'sm')}${esc(a.name)}</span><span class="muted">y</span><span class="person">${av(b, 'sm')}${esc(b.name)}</span></div>
    <div class="tiny" style="color:var(--tx2)">${esc(p.why.join(' · '))}</div>
    <div class="row" style="gap:8px"><button class="btn sm primary" data-act="gknow" data-a="${p.a}" data-b="${p.b}" data-v="1" data-s="3">${__('Sí, mucho')}</button><button class="btn sm" data-act="gknow" data-a="${p.a}" data-b="${p.b}" data-v="1" data-s="1">${__('Un poco')}</button><button class="btn sm" data-act="gknow" data-a="${p.a}" data-b="${p.b}" data-v="0">No</button><button class="btn sm" data-act="gknow" data-a="${p.a}" data-b="${p.b}" data-v="skip">${__('No sé')}</button></div></div>` + wa;
}
// Zoom en mapas y gráficos (el grafo tiene el suyo): rueda del mouse o pellizco para acercar/alejar,
// arrastrar para moverse cuando está ampliado y doble toque para volver a ver todo. Se recuerda por pantalla.
const zoomState = new Map();
function bindZoom(root = $app) {
  const all = [...$app.querySelectorAll('svg[viewBox]')]; // índice siempre dentro de toda la pantalla: así la clave es la misma al redibujar solo el mapa
  [...root.querySelectorAll('svg[viewBox]')].forEach((svg) => { const idx = all.indexOf(svg);
    if (svg._zoom || svg.id === 'gsvg' || svg.getAttribute('aria-hidden') === 'true' || svg.getAttribute('preserveAspectRatio') === 'none') return;
    const vb0 = svg.getAttribute('viewBox').split(/[\s,]+/).map(Number); if (vb0.length !== 4 || !(vb0[2] >= 100)) return;
    svg._zoom = true; const key = `${location.hash}|${mapMode()}|${idx}|${vb0.join(',')}`;
    let vb = (zoomState.get(key) || vb0).slice(); const ptrs = new Map(); let pinch = null, moved = 0, lastTap = 0;
    const zoomed = () => vb[2] < vb0[2] - 0.5;
    const clamp = () => { vb[0] = Math.min(Math.max(vb[0], vb0[0]), vb0[0] + vb0[2] - vb[2]); vb[1] = Math.min(Math.max(vb[1], vb0[1]), vb0[1] + vb0[3] - vb[3]); };
    // con zoom, un dedo mueve el mapa; sin zoom, un dedo hace scroll de la página como siempre
    const set = () => { svg.setAttribute('viewBox', vb.map((x) => +x.toFixed(2)).join(' ')); svg.style.touchAction = zoomed() ? 'none' : 'pan-x pan-y'; svg.classList.toggle('zoomed', zoomed()); if (zoomed()) zoomState.set(key, vb.slice()); else zoomState.delete(key); };
    const zoomAt = (k, x, y) => {
      const r = svg.getBoundingClientRect(); if (!r.width) return;
      const px = vb[0] + ((x - r.left) / r.width) * vb[2], py = vb[1] + ((y - r.top) / r.height) * vb[3];
      const w = Math.min(vb0[2], Math.max(vb0[2] / 5, vb[2] / k)), h = (w * vb0[3]) / vb0[2];
      vb = [px - ((px - vb[0]) * w) / vb[2], py - ((py - vb[1]) * h) / vb[3], w, h]; clamp(); set();
    };
    set();
    svg.addEventListener('wheel', (e) => {
      const out = e.deltaY > 0; if (out && !zoomed()) return; // ya está todo a la vista: dejar que la página haga scroll
      if (!out && vb[2] <= vb0[2] / 5 + 0.5) return; // ya está en el zoom máximo: la página sigue scrolleando
      e.preventDefault(); zoomAt(Math.pow(1.0018, -e.deltaY * (e.deltaMode === 1 ? 16 : 1)), e.clientX, e.clientY);
    }, { passive: false });
    svg.addEventListener('pointerdown', (e) => {
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (ptrs.size === 1) moved = 0;
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, w: vb[2] }; }
    });
    svg.addEventListener('pointermove', (e) => {
      const p = ptrs.get(e.pointerId); if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
      if (pinch && ptrs.size === 2) { const [a, b] = [...ptrs.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y) || 1; moved += 20; zoomAt(vb[2] / ((pinch.w * pinch.d) / d), (a.x + b.x) / 2, (a.y + b.y) / 2); return; }
      if (ptrs.size === 1 && zoomed() && (e.buttons || e.pointerType !== 'mouse')) { const r = svg.getBoundingClientRect(); vb[0] -= (dx * vb[2]) / r.width; vb[1] -= (dy * vb[3]) / r.height; moved += Math.abs(dx) + Math.abs(dy); clamp(); set(); }
    });
    const up = (e) => {
      if (!ptrs.has(e.pointerId)) return; ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null;
      if (e.type === 'pointerup' && !ptrs.size && moved < 6) { const now = Date.now(); if (now - lastTap < 300 && zoomed()) { vb = vb0.slice(); set(); moved = 99; } lastTap = now; }
    };
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => svg.addEventListener(t, up));
    // después de arrastrar o pellizcar, soltar no cuenta como toque (no abre a nadie sin querer)
    svg.addEventListener('click', (e) => { if (moved > 6) { e.stopPropagation(); e.preventDefault(); } moved = 0; }, true);
  });
}
// ---------------- DINÁMICAS ----------------
function vDin() {
  const cs = S.data.contacts;
  let b = `<div class="eyebrow">${__('Dinámicas')}</div><h1>${__('Cómo se mueve tu red')}</h1><p class="sub">${__('Grupos, cruces entre mundos, puentes {0}, huecos y resultados.', gl('puente'))}</p>`;
  if (cs.length < 2) return shell(b + `<div class="empty">${__('Necesitás al menos un par de contactos con rubros y vínculos para ver dinámicas.')}</div>`, 'dinamicas');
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
    const W = 360, H = 290, n = rs.length, max = Math.max(...rs.map((x) => x[1]));
    const P = new Map(rs.map(([name, cnt], i) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n; return [name, { x: 180 + (n > 1 ? 118 : 0) * Math.cos(a), y: 132 + (n > 1 ? 88 : 0) * Math.sin(a), r: 13 + 17 * Math.sqrt(cnt / max), cnt }]; }));
    let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${__('Grupos por rubro y cruces entre ellos')}">`;
    const maxX = Math.max(1, ...cross.values());
    rs.forEach(([x], i) => rs.slice(i + 1).forEach(([y]) => { const v = cross.get([x, y].sort().join('|')) || 0, p = P.get(x), q = P.get(y); if (v) svg += `<line x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}" stroke="${TC['map-edge']}" stroke-width="${1 + 6 * v / maxX}"/>`; }));
    // el número va adentro; el nombre, completo y abajo del círculo, con contorno del color del fondo para que se lea aunque cruce una línea
    rs.forEach(([name]) => { const p = P.get(name), col = rubroColor(name); svg += `<circle cx="${p.x}" cy="${p.y}" r="${p.r}" fill="${TC.bg}"/><circle cx="${p.x}" cy="${p.y}" r="${p.r}" fill="${col}" fill-opacity="0.18" stroke="${col}" stroke-width="2"/><text x="${p.x}" y="${p.y + 4.5}" font-size="13" font-weight="700" text-anchor="middle" fill="${TC.tx}">${p.cnt}</text>`; });
    rs.forEach(([name]) => { const p = P.get(name); svg += haloText(p.x, p.y + p.r + 13, name.length > 20 ? name.slice(0, 19) + '…' : name, labelCol(rubroColor(name)), 10.5); });
    b += svg + `</svg><p class="tiny muted" style="margin:0 0 8px">${__('Grosor de cada línea = vínculos que cruzan esos dos grupos. Un contacto multi-rubro cuenta en cada grupo.')}</p>`;
  }
  { const sp = superSugs(); if (sp.length) b += `<div class="section">${__('Grupos que podrías juntar')}</div>` + sp.map(superCard).join(''); }
  const insights = [];
  const gaps = [];
  rs.forEach(([x, cx], i) => rs.slice(i + 1).forEach(([y, cy]) => { if (cx >= 2 && cy >= 2 && !cross.get([x, y].sort().join('|'))) gaps.push([x, y]); }));
  gaps.slice(0, 3).forEach(([x, y]) => insights.push(['var(--amber)', __('{0} y {1} no se tocan', x, y), __('Ningún vínculo cruza esos grupos: sos el único nexo. Ahí hay intros con valor.')]));
  rs.forEach(([name, cnt]) => { if (cnt < 3) return; const dens = within.get(name) / (cnt * (cnt - 1) / 2); if (dens >= 0.6) insights.push(['var(--teal)', __('{0} es un grupo cerrado', name), __('{0}% se conocen entre sí: te llegan las mismas ideas. Sumá gente de afuera.', Math.round(dens * 100))]); });
  rs.forEach(([name]) => { const nw = [...members.get(name)].filter((id) => daysSince(metAt(C(id))) <= 90).length; if (nw >= 3) insights.push(['var(--green)', __('{0} crece rápido', name), __('{0} personas nuevas en los últimos 90 días.', nw)]); });
  const bc = betweenness();
  [...bc.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).forEach(([id]) => { const c = C(id); const g = new Set(); adjacency().get(id).forEach((nid) => rubrosOf(C(nid)).forEach((r) => g.add(r.name.trim()))); insights.push(['var(--violet)', __('{0} es un puente', c.name), __('Conecta gente de {0}. Cuidá esa relación.', [...g].slice(0, 4).join(', ') || __('varios grupos')), id]); });
  if (!insights.length) insights.push(['var(--mut)', __('Todavía pocas señales'), __('Cargá rubros y quién conoce a quién para ver puentes, huecos y grupos cerrados.')]);
  b += `<div class="section">${__('Lo que se ve')}</div>` + insights.map(([col, t, d, id]) => `<div class="card ${id ? 'clickable' : ''}" ${id ? `data-go="contacto/${id}"` : ''} style="display:flex;gap:12px"><span class="dot" style="background:${col};margin-top:6px"></span><div><div class="b" style="font-size:14px">${esc(t)}</div><div class="small" style="color:var(--tx2);margin-top:2px;line-height:1.4">${esc(d)}</div></div></div>`).join('');

  // superconector + resultados de intros
  const done = S.data.intros.filter((i) => ['hecha', 'dio_fruto', 'no_funciono'].includes(i.status));
  const fruit = done.filter((i) => i.status === 'dio_fruto').length;
  b += `<div class="section">${__('Tu rol de superconector')}</div><div class="grid3">
    <div class="card"><div class="big">${rubroStats().length}</div><div class="tiny muted">${__('Grupos que tocás')}</div></div>
    <div class="card"><div class="big">${done.length}</div><div class="tiny muted">${__('Intros hechas')}</div></div>
    <div class="card"><div class="big" style="color:var(--green)">${done.length ? Math.round(100 * fruit / done.length) : 0}%</div><div class="tiny muted">${__('Dieron fruto')}</div></div></div>` + valueSummary();
  if (done.length) {
    const byType = ['puntual', 'negocio', 'afinidad'].map((t) => { const x = done.filter((i) => i.type === t); return [t, x.length, x.filter((i) => i.status === 'dio_fruto').length]; }).filter((x) => x[1]);
    const byRub = new Map(); done.forEach((i) => new Set([...rubrosOf(C(i.a)), ...rubrosOf(C(i.b))].map((r) => r.name.trim())).forEach((r) => { const v = byRub.get(r) || [0, 0]; v[0]++; if (i.status === 'dio_fruto') v[1]++; byRub.set(r, v); }));
    b += `<div class="card"><div class="tiny muted" style="margin-bottom:8px">${__('Qué intros funcionan')}</div>${byType.map(([t, n, f]) => `<div class="row small" style="margin-bottom:6px"><span style="width:76px">${t}</span><div class="grow bar" style="margin:0"><div style="width:${Math.round(100 * f / n)}%;background:var(--green)"></div></div><span class="tiny muted" style="width:70px;text-align:right">${__('{0}/{1} fruto', f, n)}</span></div>`).join('')}
    ${[...byRub.entries()].sort((a, b) => b[1][1] / b[1][0] - a[1][1] / a[1][0]).slice(0, 4).map(([r, [n, f]]) => `<div class="row small" style="margin-bottom:6px"><span style="width:76px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r)}</span><div class="grow bar" style="margin:0"><div style="width:${Math.round(100 * f / n)}%;background:${rubroColor(r)}"></div></div><span class="tiny muted" style="width:70px;text-align:right">${__('{0}/{1} fruto', f, n)}</span></div>`).join('')}</div>`;
  }

  // fuentes: quién te presenta gente
  const src = new Map(); cs.forEach((c) => c.introducedBy && C(c.introducedBy) && src.set(c.introducedBy, (src.get(c.introducedBy) || 0) + 1));
  const tr = introTree();
  b += `<div class="sec-row"><div class="section">${__('Tus mejores fuentes')}</div>${src.size ? `<button class="btn sm" data-go="arbol">${__('Ver el árbol')}</button>` : ''}</div>`;
  b += src.size ? [...src.entries()].sort((a, b) => tr.size(b[0]) - tr.size(a[0]) || b[1] - a[1]).slice(0, 5).map(([id, n]) => `<div class="card row clickable" data-go="arbol/${id}">${av(C(id), 'sm')}<span class="grow small b">${esc(cname(id))}</span><span class="small muted">${__('te presentó a {0}{1}', n, tr.size(id) > n ? (' ' + __('· {0} en total', tr.size(id))) : '')}</span></div>`).join('') : `<div class="empty">${__('Cargá "te lo presentó" en las fichas para ver de quién viene tu red.')}</div>`;

  // favores
  const owe = cs.map((c) => ({ c, ...favorBalance(c.id) })).filter((x) => x.received > x.given).sort((a, b) => (b.received - b.given) - (a.received - a.given)).slice(0, 4);
  if (owe.length) b += `<div class="section">${__('Devolvé la mano')}</div>` + owe.map((x) => `<div class="card row clickable" data-go="contacto/${x.c.id}">${av(x.c, 'sm')}<span class="grow small b">${esc(x.c.name)}</span><span class="small muted">${__('te dio {0} · le diste {1}', x.received, x.given)}</span></div>`).join('');

  const cool = cs.map((c) => ({ c, t: temperature(c) })).filter((x) => x.t != null && x.t >= 0.8 && (x.c.closeness || 0) >= 2).sort((a, b) => b.t * (b.c.closeness || 1) - a.t * (a.c.closeness || 1));
  b += `<div class="section">${__('Enfriándose · {0}', cool.length)}</div>`;
  b += cool.length ? cool.slice(0, 8).map(({ c, t }) => { const [, col] = tempLabel(t); return `<div class="card row clickable" data-go="contacto/${c.id}">${av(c)}<div class="grow"><div class="b">${esc(c.name)}</div><div class="tiny muted">${esc(rubrosOf(c).map((r) => r.name).join(' · '))}</div><div class="bar"><div style="width:${Math.max(8, 100 - Math.min(100, t * 50))}%;background:${col}"></div></div></div><div style="text-align:right"><div class="b" style="color:${col}">${daysSince(lastContact(c.id))}d</div><div class="tiny muted">${__('ritmo {0}d', cadence(c))}</div><button class="btn sm" style="margin-top:4px;height:30px" data-act="reconnect" data-id="${c.id}">${__('Escribir')}</button></div></div>`; }).join('') : `<div class="empty">${__('Nadie importante se está enfriando.')}</div>`;
  { const ps = placeStats('country'), pc = placeStats('city'); const known = cs.filter((c) => c.city || c.country).length;
    b += `<div class="section">${__('Dónde está tu red')}</div>`;
    if (!known) b += `<div class="small muted">${__('Cargá ciudad y país en tus contactos (o elegí varios en Buscar → Lugar) para ver en qué lugares tenés gente.')}</div>`;
    else { const max = Math.max(...ps.map((x) => x[1]), ...pc.map((x) => x[1]), 1); const bar = ([n, k]) => `<div class="row small clickable" style="gap:8px;margin:5px 0" data-act="placesearch" data-v="${esc(n)}"><span style="width:110px;flex:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(n)}</span><span class="grow" style="height:8px;border-radius:4px;background:var(--line)"><span style="display:block;height:8px;border-radius:4px;width:${Math.max(4, Math.round((100 * k) / max))}%;background:var(--teal)"></span></span><span class="tiny muted" style="width:28px;text-align:right">${k}</span></div>`;
      b += `<div class="card">${ps.length ? `<div class="tiny muted">${__('Países')}</div>${ps.slice(0, 6).map(bar).join('')}` : ''}${pc.length ? `<div class="tiny muted" style="margin-top:8px">${__('Ciudades')}</div>${pc.slice(0, 6).map(bar).join('')}` : ''}<div class="tiny muted" style="margin-top:6px">${__('{0} de {1} contactos con lugar cargado.', known, cs.length)}</div></div>`; } }
  // Lo que te dio tu red: por trimestre, y quién te abrió más puertas en el último año
  { const L = K.ledger({ intros: S.data.intros, favors: S.data.favors, requests: S.data.requests, contacts: S.data.contacts }, today());
    const rowsQ = [['intros', __('Intros que hiciste')], ['fruits', __('Dieron fruto')], ['given', __('Favores que diste')], ['received', __('Favores que recibiste')], ['solved', __('Pedidos resueltos')], ['met', __('Gente nueva')], ['referred', __('Te presentaron')]];
    const mx = (f) => Math.max(1, ...L.quarters.map((q) => q[f]));
    b += `<div class="section">${__('Lo que te dio tu red')}</div><div class="card" style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px"><thead><tr><th style="text-align:left;font-weight:500;color:var(--mut);padding:4px 0"></th>${L.quarters.map((q) => `<th style="text-align:right;font-weight:500;color:var(--mut);padding:4px 6px;white-space:nowrap">${q.key.replace(/^(\d{4})-T(\d)$/, 'T$2 $1')}</th>`).join('')}</tr></thead><tbody>${rowsQ.map(([f, l]) => `<tr style="border-top:1px solid var(--line)"><td style="padding:6px 0;color:var(--tx2)">${l}</td>${L.quarters.map((q) => `<td style="text-align:right;padding:6px;font-variant-numeric:tabular-nums${q[f] && q[f] === mx(f) ? ';color:var(--tx);font-weight:600' : ';color:var(--tx2)'}">${q[f] || '·'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    const op = L.openers.filter((o) => C(o.id)).slice(0, 5);
    if (op.length) b += `<div class="section">${__('Quién te abrió más puertas · último año')}</div>` + op.map((o) => { const c = C(o.id); const bits = [o.brought && __('te presentó a {0}', o.brought), o.fruits && __('{0} de esas dio fruto', o.fruits), o.favors && __('{0} favor{1}', o.favors, o.favors === 1 ? '' : __('es')), o.solved && __('resolvió {0} pedido{1}', o.solved, o.solved === 1 ? '' : 's')].filter(Boolean).join(' · ');
      return `<div class="card row">${av(c, 'sm')}<div class="grow small clickable" data-go="contacto/${c.id}"><b>${esc(c.name)}</b><div class="tiny muted">${esc(bits)}</div></div><button class="btn sm" data-act="thankopener" data-id="${c.id}">${__('Agradecerle')}</button></div>`; }).join('');
  }
  return shell(b, 'dinamicas');
}

// ---------------- CONECTAR ----------------
function vCon() {
  const f = S.connFilter;
  let b = `<div class="eyebrow">${__('Conectar')}</div><h1>${__('A quién presentar')}</h1><p class="sub">${__('Por negocio, por un favor puntual o porque se van a llevar bien.')}</p>
  <form id="fwho" class="card row" style="gap:8px;margin-bottom:8px"><input id="w-q" type="search" enterkeyhint="search" autocomplete="off" placeholder="${__('¿Quién hace…? abogados, UX, cocina')}" aria-label="${__('Quién de tu red hace algo')}"><button type="submit" class="btn primary">${__('Buscar')}</button></form>
  <div class="grid2" style="margin-bottom:8px"><button class="btn" data-go="mesa">${__('Mesa óptima')}</button><button class="btn" data-go="llegar">${__('Llegar a alguien')}</button></div>
  <div class="grid2" style="margin-bottom:8px"><button class="btn" data-go="viajes">${__('Viajes')}</button><button class="btn" data-go="eventos">${__('Eventos')}</button></div>`;
  const fu = followups();
  if (fu.length) b += `<div class="section">${__('¿Cómo salieron? · {0}', fu.length)}</div>` + fu.slice(0, 5).map(followupCard).join('');
  const curso = S.data.intros.filter((i) => i.status === 'consultando' && C(i.a) && C(i.b));
  if (curso.length) b += `<div class="section">${__('Intros en curso · {0}', curso.length)}</div>` + curso.map((i) => `<div class="card row"><div class="grow small"><b>${esc(cname(i.a))} × ${esc(cname(i.b))}</b><div class="tiny muted">${esc(introWaiting(i) || __('Esperando respuestas'))}</div></div><button class="btn sm" data-act="intro" data-a="${i.a}" data-b="${i.b}" data-t="${esc(i.type || 'negocio')}" data-why="${esc(i.reason || '')}">${__('Seguir')}</button></div>`).join('');
  b += `<div class="chips">${[['todas', __('Todas')], ['puntual', __('Puntual')], ['afinidad', __('Afinidad')], ['negocio', __('Negocio')]].map(([k, l]) => `<button class="chip ${f === k ? 'on' : ''}" data-act="connf" data-v="${k}">${l}</button>`).join('')}</div>`;
  if (f === 'todas' || f === 'puntual') {
    const open = S.data.requests.filter((r) => r.status !== 'resuelto');
    b += `<div class="sec-row"><div class="section">${__('Pedidos abiertos · {0}', open.length)}</div><button class="btn sm" data-act="newreq">${__('+ Pedido')}</button></div>`;
    b += open.length ? open.map(requestCard).join('') : `<div class="empty">${__('Cuando alguien te pida algo (un pediatra, un contador, un local), cargalo acá y la app busca quién lo resuelve.')}</div>`;
  }
  if (f !== 'puntual') {
    const sugs = suggestionsAll().filter((s) => f === 'todas' || s.type === f);
    if (f === 'todas') logShown(sugs.slice(0, 8)); // lo que se deja pasar cuenta en la lista de siempre, no en una filtrada
    b += `<div class="sec-row"><div class="section">${__('Deberían conocerse · {0}', sugs.length)}</div>${S.ai ? `<button class="btn sm" data-act="aimatch">${__('{0} Pensar con IA', I.spark)}</button>` : ''}</div>`;
    if (S.data.aiMatch?.at) b += `<div class="tiny muted" style="margin:-4px 0 8px">${__('Claude analizó tu red el {0}.', fmtDate(S.data.aiMatch.at.slice(0, 10)))}</div>`;
    b += sugs.length ? sugs.slice(0, 15).map((s) => { const a = C(s.a), c = C(s.b); const tc = s.type === 'afinidad' ? ['var(--tv-bg)', 'var(--tv)', __('Afinidad')] : s.type === 'puntual' ? ['var(--tt-bg)', 'var(--tt)', __('Puntual')] : ['var(--ta-bg)', 'var(--ta)', __('Negocio')]; return `<div class="card col"><div class="row">${av(a, 'sm')}<span class="dash"></span>${av(c, 'sm')}</div><div class="row" style="justify-content:space-between;align-items:flex-start"><div class="small" style="color:var(--tx2);line-height:1.45"><b style="color:var(--tx)">${esc(a.name)} × ${esc(c.name)}</b> — ${esc(s.reason)}</div><div class="col" style="gap:4px;align-items:flex-end"><span class="tag" style="background:${tc[0]};color:${tc[1]}">${tc[2]}</span>${s.ai ? aiBadge : ''}${s.explore ? `<span class="tag">${__('Para probar')}</span>` : ''}</div></div><div class="tiny muted">${__('Chance de que sirva:')} <b style="color:${{ alta: 'var(--green)', media: 'var(--amber)', baja: 'var(--mut)' }[K.fruitBand(s.pf)]}">${__(K.fruitBand(s.pf))}</b> · ${__('¿Aceptarán?')} <b style="color:${{ probable: 'var(--green)', puede: 'var(--amber)', dificil: 'var(--mut)' }[K.acceptBand(s.pa)]}">${{ probable: __('probable'), puede: __('puede ser'), dificil: __('difícil') }[K.acceptBand(s.pa)]}</b>${s.explore ? `<br>${__('De esta no estoy seguro: lo que hagas con ella me enseña.')}` : ''}</div><div class="row"><button class="btn sm amber grow" data-act="intro" data-a="${s.a}" data-b="${s.b}" data-t="${s.type}" data-why="${esc(s.reason)}">${__('Presentar')}</button><button class="btn sm" data-act="dismiss" data-a="${s.a}" data-b="${s.b}" data-t="${s.type}" data-why="${esc(s.reason)}" aria-label="${__('Descartar')}">${I.x}</button></div></div>`; }).join('')
      : `<div class="empty">${__('Cargá "ofrece", "busca" y "le interesa" en las fichas{0} para que aparezcan sugerencias.', S.ai ? __(', o tocá "Pensar con IA"') : '')}</div>`;
  }
  if (window.RedPro) b += window.RedPro.entryCard();
  b += askBox(__('Ej: ¿a quién presento con Paula para lo del local?'));
  const log = S.data.intros.filter((i) => !['descartada', 'propuesta', 'consultando', 'pospuesta'].includes(i.status)).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const fruit = log.filter((i) => i.status === 'dio_fruto').length;
  b += `<div class="section">${__('Intros hechas · {0} · {1} dieron fruto', log.length, fruit)}</div>`;
  b += log.length ? log.slice(0, 20).map((i) => `<div class="card col"><div class="small"><b>${esc(cname(i.a))} × ${esc(cname(i.b))}</b><div class="tiny muted">${esc(i.type)} · ${fmtDate(i.date)}${i.reason ? ' · ' + esc(i.reason) : ''}${i.value?.kind ? ` · <span style="color:var(--green)">${esc((VALUE_KINDS.find((v) => v[0] === i.value.kind) || ['', i.value.kind])[1])}${i.value.amount ? ' USD ' + Math.round(i.value.amount).toLocaleString(RedI18n.locale) : ''}</span>` : ''}</div></div><div class="chips" style="padding:0">${[['hecha', __('Hecha')], ['dio_fruto', __('Dio fruto')], ['no_funciono', __('No funcionó')]].map(([k, l]) => `<button class="chip ${i.status === k ? 'on' : ''}" data-act="introst" data-id="${i.id}" data-v="${k}">${l}</button>`).join('')}</div></div>`).join('') : `<div class="empty">${__('Todavía no registraste intros.')}</div>`;
  return shell(b, 'conectar');
}
// Intros hechas hace 2+ semanas sin resultado (y sin "todavía no" reciente)
const followups = () => S.data.intros.filter((i) => i.status === 'hecha' && i.date && daysSince(i.date) >= 14 && (!i.followupSnooze || daysSince(i.followupSnooze) >= 14) && C(i.a) && C(i.b)).sort((a, b) => a.date.localeCompare(b.date));
function requestCard(r) {
  const m = whoSolves(r.need, r.fromId); const ai = S.solve[r.id];
  const who = r.fromId ? esc(cname(r.fromId)) : r.fromName ? `${esc(r.fromName)}${r.fromContact ? ` <span class="tiny muted">· ${esc(r.fromContact)}</span>` : ''}` : __('Vos');
  const row = (c, viaC, why, tag) => `<div class="row small" style="color:var(--tx2)">${av(c, 'sm')}<span class="grow clickable" data-go="contacto/${c.id}">${esc(c.name)}${c.city ? ` <span class="tiny muted">(${esc(c.city)})</span>` : ''} · ${viaC ? `<span style="color:var(--amber)">${__('vía {0}', esc(viaC.name))}</span>` : (c.closeness || 0) >= 3 ? `<span style="color:var(--green)">${__('directo')}</span>` : `<span class="muted">${__('poco vínculo')}</span>`}${why ? `<br><span class="tiny muted">${esc(why)}</span>` : ''}</span>${tag || ''}${r.fromId ? `<button class="btn sm" data-act="intro" data-a="${r.fromId}" data-b="${c.id}" data-t="puntual" data-req="${r.id}" data-why="${esc(r.need)}">${__('Presentar')}</button>` : ''}</div>`;
  let h = `<div class="card col"><div class="row" style="justify-content:space-between"><div style="font-size:14px"><b>${who}</b> · ${esc(r.need)}</div><span class="tag" style="background:var(--tt-bg);color:var(--tt)">${r.source === 'link' ? __('Por tu link') : __('Puntual')}</span></div>${!r.fromId && r.fromName ? `<button class="btn sm" data-act="reqcontact" data-id="${r.id}">${__('Agregar a {0} como contacto', esc(firstName(r.fromName)))}</button>` : ''}`;
  if (ai) h += (ai.candidates || []).map((x) => C(x.id) && row(C(x.id), x.via && C(x.via), x.why, aiBadge)).filter(Boolean).join('') + (ai.missing ? `<div class="small" style="color:var(--amber)">${__('Falta: {0}', esc(ai.missing))}</div>` : '');
  else h += m.length ? m.map((x) => row(x.c, x.direct ? null : x.via, '')).join('') : `<div class="small muted">${__('Nadie tiene esto cargado en "ofrece".{0}', S.ai ? (' ' + __('Probá con IA.')) : '')}</div>`;
  return h + `<div class="row">${S.ai && !ai ? `<button class="btn sm" data-act="solve" data-id="${r.id}">${__('{0} Buscar con IA', I.spark)}</button>` : ''}<button class="btn sm" data-act="reqdone" data-id="${r.id}">${__('Resuelto')}</button><button class="btn sm danger" data-act="reqdel" data-id="${r.id}">${__('Borrar')}</button></div></div>`;
}
function askBox(ph) {
  if (!S.ai) return '';
  return `<div class="section">${__('Preguntale a tu red')}</div><div class="card col"><textarea id="ask" placeholder="${esc(ph)}" style="min-height:64px"></textarea><button class="btn primary" data-act="ask">${__('Preguntar al copiloto')}</button><div class="tiny muted">${__('Busca en tu red, cruza datos y te deja acciones listas para confirmar.')}</div></div>`;
}

// ---------------- COPILOTO ----------------
// Claude con herramientas: consulta la red y propone acciones (pendientes, encuentros, intros…) que confirmás con un toque.
// La conversación queda en el teléfono; al servidor viajan los últimos mensajes.
const CHAT_IDEAS = [__('¿Qué me conviene hacer hoy?'), __('¿A quién estoy descuidando y con qué excusa le escribo?'), __('Armame una cena de 6 personas que no se conozcan y tengan de qué hablar'), __('¿Quién de mi red puede ayudar con los pedidos abiertos?')];
function chat() { if (!S.chat) { const c = LS.get('red.chat', null); S.chat = c && Array.isArray(c.msgs) ? { msgs: c.msgs, refs: c.refs || {}, seq: +c.seq || 0 } : { msgs: [], refs: {}, seq: 0 }; } return S.chat; }
function saveChat() { const c = chat(); if (c.msgs.length > 40) c.msgs = c.msgs.slice(-40); LS.set('red.chat', c); }
const chatBusy = () => JOBS.some((j) => j.key === 'agent');
const scrollChat = () => setTimeout(() => { const el = document.getElementById('fchat'); if (el) el.scrollIntoView({ block: 'end' }); }, 30);
const ACT_STATE = { done: __('confirmada'), skip: __('descartada por el usuario'), todo: __('sin confirmar todavía') };
// lo que Claude recuerda de cada mensaje: el texto y qué pasó con las acciones que propuso
const chatHist = (m) => ({ role: m.role, text: m.text + ((m.actions || []).length ? '\n[Acciones que propusiste: ' + m.actions.map((x) => `${x.ref} "${x.label}" → ${x.state === 'error' ? __('falló: ') + x.error : ACT_STATE[x.state] + (x.state === 'done' && x.id ? ` (id ${x.id})` : '')}`).join('; ') + ']' : '') });
function chatActions(m, i) {
  if (!(m.actions || []).length) return '';
  const todo = m.actions.filter((x) => x.state === 'todo').length;
  return `<div class="col" style="gap:6px;margin-top:10px">${m.actions.map((x, k) => `<div class="card row small chat-act" style="margin:0"><span class="grow" style="line-height:1.4">${esc(x.label)}${x.state === 'error' ? `<div class="tiny" style="color:var(--red)">${esc(x.error)}</div>` : ''}</span>${x.state === 'done' ? `<span class="tiny b" style="color:var(--green)">${__('Hecho')}</span>${x.kind === 'contact' && x.id && C(x.id) ? `<button class="btn sm" data-go="contacto/${x.id}">${__('Ver')}</button>` : ''}`
    : x.state === 'skip' ? `<span class="tiny muted">${__('Descartada')}</span>`
    : `<button class="btn sm primary" data-act="chatdo" data-m="${i}" data-k="${k}">${x.state === 'error' ? __('Reintentar') : __('Hacer')}</button><button class="btn sm" data-act="chatskip" data-m="${i}" data-k="${k}" aria-label="${__('Descartar: {0}', esc(x.label))}">No</button>`}</div>`).join('')}${todo > 1 ? `<button class="btn primary full" data-act="chatdo" data-m="${i}" data-k="all">${__('Hacer las {0}', todo)}</button>` : ''}</div>`;
}
function vCopiloto() {
  const ch = chat(); let b = header(__('Copiloto'), ch.msgs.length ? `<button class="btn sm" data-act="chatnew">${__('Nueva')}</button>` : '');
  if (!S.ai) return shell(b + `<div class="empty">${__('El copiloto no está activado en esta instalación. El resto de la app funciona igual: sugerencias de intros, pedidos, mapa y pendientes.{0}', S.me && S.me.admin ? `<br><span class="tiny">${__('Para activarlo, quien administra el servidor tiene que cargar la clave de Claude (variable ANTHROPIC_API_KEY).')}</span>` : '')}</div>`, 'copiloto');
  if (!ch.msgs.length) b += `<p class="sub">${__('Pedile lo que necesites sobre tu red. Busca, cruza datos y te deja las acciones listas (un pendiente, un encuentro, una intro) para que las confirmes con un toque. Nada cambia sin tu OK.')}</p><div class="col" style="margin-bottom:10px">${CHAT_IDEAS.map((q) => `<button class="card clickable small" style="text-align:left;color:inherit;margin:0;width:100%" data-act="chatq" data-v="${esc(q)}">${esc(q)}</button>`).join('')}</div>`;
  b += `<div class="chat" role="log" aria-live="polite">${ch.msgs.map((m, i) => (m.role === 'user' ? `<div class="msg me">${esc(m.text)}</div>` : `<div class="msg${m.error ? ' err' : ''}"><div class="answer">${esc(m.text)}</div>${chatActions(m, i)}</div>`)).join('')}${chatBusy() ? `<div class="msg"><span class="spin"></span> <span class="small muted">${__('Mirando tu red…')}</span></div>` : ''}</div>`;
  b += `<form id="fchat" class="chat-in"><textarea id="chat-q" rows="2" placeholder="${ch.msgs.length ? __('Seguí la conversación…') : __('Ej: almorcé con Paula y quedé en pasarle un contador')}" aria-label="${__('Mensaje para el copiloto')}">${esc(S.chatDraft || '')}</textarea><button type="submit" class="btn primary">${__('Enviar')}</button></form>`;
  S.chatDraft = '';
  return shell(b, 'copiloto').replace('class="fab"', 'class="fab hidden"');
}
async function chatSend(q) {
  q = String(q || '').trim(); if (!q) return;
  if (chatBusy()) { toast(__('Todavía está respondiendo lo anterior')); return; }
  const ch = chat(); const history = ch.msgs.filter((m) => !m.error).slice(-12).map(chatHist);
  ch.msgs.push({ role: 'user', text: q }); saveChat();
  if (route()[0] !== 'copiloto') go('copiloto'); else render();
  scrollChat();
  // las primeras sugerencias de intros de la app (con lo que aprendió de tus intros), para que el copiloto las use. Sin
  // privados: a Claude nunca le llegan.
  let sugs = []; try { sugs = suggestions().filter((x) => !C(x.a)?.private && !C(x.b)?.private).slice(0, 10).map((x) => ({ a: x.a, b: x.b, type: x.type, reason: String(x.reason || '').slice(0, 240), pf: x.pf, pa: x.pa })); } catch (_) { /* sin sugerencias: el copiloto se arregla con la red */ }
  try { await aiJob('agent', '/api/ai/agent', { message: q, history, refs: ch.refs, seq: ch.seq, sugs }, { from: '#/copiloto' }, { btn: '#fchat button[type=submit]' }); }
  catch (e) { if (ch.msgs[ch.msgs.length - 1]?.text === q) ch.msgs.pop(); saveChat(); S.chatDraft = q; if (route()[0] === 'copiloto') render(); throw e; }
}
// Confirmar una acción propuesta (o todas las de un mensaje, en orden: una puede depender del contacto que crea otra)
async function chatApply(mi, k) {
  const ch = chat(); const m = ch.msgs[mi]; if (!m) return;
  const list = (m.actions || []).filter((x, i) => (k === 'all' ? x.state === 'todo' : i === +k && x.state !== 'done')); if (!list.length) return;
  const r = await api('POST', '/api/ai/agent/apply', { actions: list.map(({ ref, tool, input }) => ({ ref, tool, input })), refs: ch.refs });
  ch.refs = { ...ch.refs, ...(r.refs || {}) };
  (r.results || []).forEach((res, i) => { const x = list[i]; if (!x) return; if (res.ok) Object.assign(x, { state: 'done', id: res.id, kind: res.kind, error: '' }); else Object.assign(x, { state: 'error', error: res.error || __('No se pudo') }); });
  saveChat(); await reload().catch(() => {}); render();
  const ok = (r.results || []).filter((x) => x.ok).length; const bad = (r.results || []).length - ok;
  toast(bad ? __('{0}{1} con error', ok ? ok + (' ' + __('hecha')) + (ok === 1 ? '' : 's') + ', ' : '', bad) : ok === 1 ? __('Hecho') : __('{0} acciones hechas', ok));
}

// ---------------- MESA ÓPTIMA ----------------
function tableScore(ids) { let s = 0; for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) s += pairInfo(C(ids[i]), C(ids[j])).score; return s; }
function buildTable({ size, anchors, minClose, rubros, tags = [], cities = [] }) {
  let pool = S.data.contacts.filter((c) => (c.closeness || 2) >= minClose && (!rubros.length || rubrosOf(c).some((r) => rubros.includes(r.name.trim()))) && (!tags.length || (c.tags || []).some((t) => tags.includes(t))) && (!cities.length || cities.some((v) => inPlace(c, v)))).map((c) => c.id);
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
  let b = header(__('Mesa óptima')) + `<p class="sub">${__('Armá una cena o un evento que genere la mayor cantidad de conexiones útiles: mezcla grupos que no se tocan y gente que se necesita.')}</p>
  <div class="card"><div class="grid2"><div><label for="m-size">${__('Personas (sin vos)')}</label><input id="m-size" type="number" min="3" max="20" value="${o.size}"></div><div><label for="m-close">${__('Cercanía mínima')}</label><select id="m-close">${CLOSE.map((l, i) => `<option value="${i + 1}" ${o.minClose === i + 1 ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
  <label for="m-occ">${__('Ocasión')}</label><input id="m-occ" placeholder="${__('Ej: cena omakase, asado, after office…')}" value="${esc(o.occasion)}">
  ${placeStats('city').length ? `<label>${__('Ciudad (vacío = todas)')}</label><div class="chips" style="flex-wrap:wrap">${placeStats('city').slice(0, 10).map(([n]) => `<button type="button" class="chip ${(o.cities || []).includes(n) ? 'on' : ''}" data-act="mcity" data-v="${esc(n)}">${esc(n)}</button>`).join('')}</div>` : ''}
  <label>${__('Rubros (vacío = todos)')}</label><div class="chips" style="flex-wrap:wrap">${rs.map(([n]) => `<button type="button" class="chip ${o.rubros.includes(n) ? 'on' : ''}" data-act="mrub" data-v="${esc(n)}">${esc(n)}</button>`).join('')}</div>
  ${allTags().length ? `<label>${__('Listas (vacío = todas)')}</label><div class="chips" style="flex-wrap:wrap">${allTags().map((n) => `<button type="button" class="chip ${(o.tags || []).includes(n) ? 'on' : ''}" data-act="mtag" data-v="${esc(n)}">#${esc(n)}</button>`).join('')}</div>` : ''}
  <label for="m-anch-q">${__('Tienen que estar sí o sí')}</label>${cpick('m-anch', { multi: true, value: o.anchors, label: __('Quiénes tienen que estar') })}
  <button class="btn primary full" style="margin-top:12px" data-act="mbuild">${__('Armar mesa')}</button></div>`;
  if (t) {
    const n = t.ids.length; const R = 120, cx = 180, cy = 160;
    const pos = new Map([[0, [cx, cy - R]]]); t.ids.forEach((id, i) => { const a = -Math.PI / 2 + 2 * Math.PI * (i + 1) / (n + 1); pos.set(id, [cx + R * Math.cos(a), cy + R * Math.sin(a)]); });
    let svg = `<svg viewBox="0 0 360 320" width="100%" role="img" aria-label="${__('Mesa propuesta')}"><circle cx="${cx}" cy="${cy}" r="${R - 30}" fill="${TC.card}" stroke="${TC.line2}"/>`;
    t.pairs.slice(0, 6).forEach((p) => { const a = pos.get(p.a), c = pos.get(p.b); if (a && c) svg += `<line x1="${a[0]}" y1="${a[1]}" x2="${c[0]}" y2="${c[1]}" stroke="#F2A541" stroke-dasharray="4 4" opacity=".8"/>`; });
    svg += `<circle cx="${cx}" cy="${cy - R}" r="16" fill="${TC.tx}"/><text x="${cx}" y="${cy - R + 4}" font-size="9" font-weight="600" text-anchor="middle" fill="${TC.bg}">${__('VOS')}</text>`;
    t.ids.forEach((id) => { const [x, y] = pos.get(id); svg += nodeSvg(C(id), x, y, 1, { label: { x, y: +(y + nodeR(C(id)) + 10).toFixed(1), anchor: 'middle' }, go: 'mundo/' + id, noPop: true }); });
    b += `<div class="section">${__('Tu mesa · {0} conexiones nuevas posibles', t.newLinks)}</div>${svg}</svg>`;
    if (S.tableAi?.opening) b += `<div class="card small" style="color:var(--tx2);line-height:1.45">${aiBadge} ${esc(S.tableAi.opening)}</div>`;
    const pairs = S.tableAi?.pairs?.length ? S.tableAi.pairs.filter((p) => C(p.a) && C(p.b)).map((p) => ({ a: +p.a, b: +p.b, reason: p.why })) : t.pairs;
    b += `<div class="section">${__('Quiénes tienen que hablar')}</div>` + (pairs.length ? pairs.map((p) => `<div class="card small"><b>${esc(cname(p.a))} × ${esc(cname(p.b))}</b><div style="color:var(--tx2);margin-top:2px">${esc(p.reason)}</div></div>`).join('') : `<div class="empty">${__('Cargá más "ofrece / busca / le interesa" para que la mesa tenga motivos.')}</div>`);
    b += `<div class="col" style="margin-top:8px">${S.ai ? `<button class="btn full" data-act="mai">${__('{0} Cómo sentarlos y de qué hablar (IA)', I.spark)}</button>` : ''}<button class="btn full" data-act="mlog">${__('Ya fue: registrar como encuentro')}</button></div>`;
  }
  return shell(b, 'form');
}

// ---------------- LLEGAR A ALGUIEN ----------------
function vLlegar() {
  const r = S.reach;
  let b = header(__('Llegar a alguien')) + `<p class="sub">${__('Elegí un contacto o describí a quién querés llegar. Te muestro la cadena de presentaciones más cálida.')}</p>
  <div class="card"><label for="l-q">${__('A quién')}</label><input id="l-q" list="lcont" placeholder="${__('Nombre, o: alguien de iGaming en Malta')}" value="${esc(r?.q || '')}"><datalist id="lcont">${S.data.contacts.map((c) => `<option value="${esc(c.name)}">`).join('')}</datalist>
  <div class="row" style="margin-top:12px"><button class="btn primary grow" data-act="lgo">${__('Buscar camino')}</button>${S.ai ? `<button class="btn grow" data-act="lai">${__('{0} Con IA', I.spark)}</button>` : ''}</div></div>`;
  if (r) {
    if (r.ai) b += `<div class="card small" style="color:var(--tx2);line-height:1.45">${aiBadge} ${esc(r.ai.why || '')}${r.ai.ask ? `<div style="margin-top:6px"><b style="color:var(--tx)">${__('Qué pedir:</b> {0}', esc(r.ai.ask))}</div>` : ''}</div>`;
    if (!r.targets.length) b += `<div class="empty">${__('No encontré a nadie que encaje en tu red.{0}', S.ai && !r.ai ? (' ' + __('Probá "Con IA".')) : '')}</div>`;
    r.targets.forEach((id) => {
      const p = warmPath(id); const c = C(id);
      if (!p) { b += `<div class="card small">${__('{0}: no hay camino cargado.', esc(c.name))}</div>`; return; }
      const chain = p.path.map((x) => (x === 0 ? `<span class="person">${__('Vos')}</span>` : `<span class="person clickable" data-go="contacto/${x}">${av(C(x), 'sm')}${esc(firstName(C(x).name))}</span>`)).join('<span class="muted">→</span>');
      const steps = p.path.length === 2 ? ((c.closeness || 2) >= 3 ? __('Lo tenés cerca: escribile directo.') : __('Lo conocés poco: retomá el contacto con algo concreto.')) : __('Pedile a {0} que te presente a {1}{2}.', esc(cname(p.path[1])), esc(cname(p.path[2])), p.path.length > 3 ? __(', y así sigue la cadena') : '');
      const vl = vigLine(p.path[1], c.id);
      // otros caminos, por gente distinta: por si el primero no puede o no contesta
      const alts = warmPaths(id).filter((q) => q.path.length > 2 && q.path.join() !== p.path.join()).slice(0, 2).map((q) => `<div class="row small" style="gap:6px"><span class="grow" style="color:var(--tx2)">${__('Otro camino: {0}', q.path.slice(1).map((x) => esc(firstName(cname(x)))).join(' → '))}<br><span class="tiny muted">${esc(vigLine(q.path[1]))}</span></span><button class="btn sm" data-act="intro" data-a="${q.path[1]}" data-b="${q.path[2]}" data-t="puntual" data-why="${esc('Para llegar a ' + c.name)}">${__('Pedir')}</button></div>`).join('');
      b += `<div class="card col"><div class="b">${esc(c.name)}</div><div class="row" style="flex-wrap:wrap;gap:6px">${chain}</div><div class="small" style="color:var(--tx2)">${steps}</div>${vl ? `<div class="tiny muted">${esc(vl)}</div>` : ''}${p.path.length > 2 ? `<button class="btn sm" data-act="intro" data-a="${p.path[1]}" data-b="${p.path[2]}" data-t="puntual" data-why="${esc('Para llegar a ' + c.name)}">${__('Pedir esta intro')}</button>` : ''}${alts}</div>`;
    });
  }
  return shell(b, 'form');
}

// ---------------- ¿QUIÉN HACE…? ----------------
// "¿Qué contactos tengo que hagan X o algo afín?": quién lo hace, quién hace algo parecido, quién lo busca y quién te los presenta
const WHO_F = { empresa: __('Empresa'), rubro: __('Rubro'), pista: __('Por cómo lo agendaste'), ofrece: __('Ofrece'), sector: __('Sector'), interes: __('Le interesa'), notas: __('Notas'), busca: __('Busca') };
const FIT = { hace: [__('Lo hace'), 'var(--green)'], afin: [__('Afín'), 'var(--amber)'], conoce: [__('Conoce a alguien'), 'var(--teal)'] };
const whoPlaces = () => [...placeStats('city'), ...placeStats('country')].map((x) => x[0]);
const whoSearch = (q) => K.whoDoes(q, S.data.contacts, { relations: S.data.relations, places: whoPlaces() });
const whoStart = (q) => { S.who = { q, r: whoSearch(q), ai: null }; if (route()[0] === 'quien') render(); else go('quien'); };
const hitsText = (hits) => hits.map((h) => `<b style="color:var(--tx)">${esc(WHO_F[h.f] || h.f)}:</b> ${esc(h.text)}`).join(' · ');
// Una persona con lo que hace y lo que rodea a la relación: cómo están, quién te la presentó, favores, qué busca, a quién conoce
function whoCard(c, { hits = [], why = '', fit = '', via = null, knows = [], like = null, ai = false, q = '' } = {}) {
  const [tl, tc] = tempLabel(temperature(c)); const lc = lastContact(c.id); const fb = favorBalance(c.id);
  const meta = [jobsText(c), K.placeOf(c)].filter(Boolean).join(' · ');
  const seeks = seeksText(c); const intro = C(c.introducedBy);
  const facts = [
    CLOSE[(c.closeness || 2) - 1],
    intro ? `${__('te lo presentó')} <span class="clickable" data-go="contacto/${intro.id}">${esc(intro.name)}</span>` : '',
    fb.received > fb.given ? `<span style="color:var(--amber)">${__('le debés {0}', fb.received - fb.given === 1 ? __('un favor') : fb.received - fb.given + (' ' + __('favores')))}</span>` : fb.given > fb.received ? __('le hiciste {0} favor{1}', fb.given, fb.given > 1 ? __('es') : '') : '',
    like && C(like) ? __('mismo rubro que {0}', esc(C(like).name)) : '',
    knows.length ? __('conoce a {0}', knows.map((x) => esc(firstName(cname(x)))).join(', ')) : '',
  ].filter(Boolean);
  const showSeeks = seeks && !hits.some((h) => h.f === 'busca');
  const viaC = via && C(via);
  return `<div class="card col who-card" data-id="${c.id}"><div class="row">${av(c)}<div class="grow clickable" data-go="contacto/${c.id}"><div class="b">${esc(c.name)}${c.private ? ` <span class="muted" title="${__('Privado')}">${I.lock}</span>` : ''}</div>${meta ? `<div class="tiny muted">${esc(meta)}</div>` : ''}</div><div style="text-align:right;flex:none"><div class="tiny" style="color:${tc}">${tl}</div><div class="tiny muted">${lc ? __('hace {0}d', daysSince(lc)) : ''}</div></div></div>
  ${fit || ai ? `<div class="row" style="gap:6px">${fit ? `<span class="tag" style="background:transparent;border:1px solid ${FIT[fit][1]};color:${FIT[fit][1]}">${FIT[fit][0]}</span>` : ''}${ai ? aiBadge : ''}</div>` : ''}
  ${why ? `<div class="small" style="color:var(--tx2);line-height:1.45">${esc(why)}</div>` : ''}
  ${hits.length ? `<div class="${why ? 'tiny muted' : 'small'}" style="${why ? '' : 'color:var(--tx2);'}line-height:1.45">${hitsText(hits)}</div>` : ''}
  ${showSeeks ? `<div class="tiny muted">${__('Busca: {0}', esc(seeks.length > 110 ? seeks.slice(0, 108) + '…' : seeks))}</div>` : ''}
  <div class="tiny muted">${facts.join(' · ')}</div>
  ${viaC ? `<div class="row small" style="color:var(--amber)"><span class="grow">${__('Lo conocés poco: mejor que te lo presente {0}', esc(viaC.name))}</span><button class="btn sm" data-act="intro" data-a="${viaC.id}" data-b="${c.id}" data-t="puntual" data-why="${esc(q ? 'Por ' + q : '')}">${__('Pedir intro')}</button></div>` : ''}
  <div class="row" style="flex-wrap:wrap;gap:6px">${quickActions(c).replace(/^<div class="qa">|<\/div>$/g, '')}<button class="btn sm" data-go="contacto/${c.id}">${__('Ficha')}</button></div></div>`;
}
function vQuien() {
  const W = S.who; const q = W?.q || '';
  let b = header(__('¿Quién hace…?')) + `<p class="sub">${__('Preguntá qué contactos se dedican a algo o a algo afín. Te muestro qué hace cada uno, cómo estás con ellos, quién lo busca y quién te los presenta.')}</p>
  <form id="fwho" class="card"><label for="w-q">${__('Qué buscás')}</label><input id="w-q" type="search" enterkeyhint="search" autocomplete="off" placeholder="${__('Ej: abogados, alguien de UX en Madrid')}" value="${esc(q)}">
  <div class="row" style="margin-top:12px"><button type="submit" class="btn primary grow">${__('Buscar')}</button>${S.ai ? `<button type="button" class="btn grow" data-act="wai">${__('{0} Con IA', I.spark)}</button>` : ''}</div></form>`;
  if (!W) {
    const ex = rubroStats().slice(0, 6).map((x) => x[0]);
    if (ex.length) b += `<div class="section">${__('Por ejemplo')}</div><div class="chips">${ex.map((v) => `<button class="chip" data-act="wq" data-v="${esc(v)}">${esc(v)}</button>`).join('')}</div>`;
    return shell(b, 'form');
  }
  const r = W.r; const ai = W.ai;
  if (!r.terms.length && !r.short.length && !ai) return shell(b + `<div class="empty">${__('Contame qué buscás: un oficio, un tema o algo que alguien ofrezca (por ejemplo "contador" o "importación").')}</div>`, 'form');
  const local = new Map([...r.hace, ...r.afines].map((x) => [x.id, x]));
  const opts = (x, extra = {}) => ({ hits: x?.hits || [], knows: x?.knows || [], via: x?.via || null, like: x?.like || null, q, ...extra });
  let top = null; // quien mejor lo hace: para presentarle a quienes lo buscan
  if (ai) {
    const ms = ai.matches.filter((m) => C(m.id));
    top = ms.find((m) => m.fit === 'hace')?.id || null;
    b += `<div class="card small" style="color:var(--tx2);line-height:1.45">${aiBadge} ${ai.understood ? `${__('Buscás')} <b style="color:var(--tx)">${esc(ai.understood)}</b>.` : ''}${ai.related.length ? `<div class="chips" style="padding:6px 0 0">${ai.related.map((v) => `<button class="chip" data-act="wq" data-v="${esc(v)}">${esc(v)}</button>`).join('')}</div>` : ''}${ai.missing ? `<div style="margin-top:6px;color:var(--amber)">${__('Falta: {0}', esc(ai.missing))}</div>` : ''}</div>`;
    ['hace', 'afin', 'conoce'].forEach((f) => { const g = ms.filter((m) => m.fit === f); if (g.length) b += `<div class="section">${FIT[f][0]} · ${g.length}</div>` + g.map((m) => whoCard(C(m.id), opts(local.get(m.id), { why: m.why, fit: f, ai: true, via: m.via || local.get(m.id)?.via || null }))).join(''); });
    const ids = new Set(ms.map((m) => m.id)); const rest = [...r.hace, ...r.afines].filter((x) => !ids.has(x.id) && C(x.id));
    if (rest.length) b += `<div class="section">${__('También por lo que tienen cargado · {0}', rest.length)}</div>` + rest.slice(0, 10).map((x) => whoCard(C(x.id), opts(x, { fit: x.kind }))).join('');
    if (!ms.length && !rest.length) b += `<div class="empty">${__('No encontré a nadie que haga eso en tu red.')}</div>`;
  } else {
    top = r.hace[0]?.id || null;
    const n = r.hace.length + r.afines.length;
    b += `<div class="count" style="margin:0 0 8px">${n ? __('{0} lo hace{1} · {2} {3}', r.hace.length, r.hace.length === 1 ? '' : 'n', r.afines.length, r.afines.length === 1 ? __('afín') : __('afines')) : __('Nadie por ahora')}${r.seekers.length ? (' ' + __('· {0} lo busca{1}', r.seekers.length, r.seekers.length === 1 ? '' : 'n')) : ''}${r.place && !r.placeMiss ? (' ' + __('· en {0}', esc(r.place))) : ''}</div>`;
    if (r.placeMiss) b += `<div class="small" style="color:var(--amber);margin-bottom:8px">${__('Nadie en {0}: te muestro gente de otros lugares.', esc(r.place))}</div>`;
    const list = (xs, label) => (xs.length ? `<div class="section">${label} · ${xs.length}</div>` + xs.slice(0, 15).map((x) => whoCard(C(x.id), opts(x))).join('') + (xs.length > 15 ? `<div class="tiny muted" style="margin:4px 0 10px">${__('y {0} más', xs.length - 15)}</div>` : '') : '');
    b += list(r.hace, __('Lo hacen')) + list(r.afines, __('Afines'));
    if (!n && !extMatches(q).length) b += `<div class="empty">${__('No encontré a nadie con eso en lo que ofrece, su rubro o sus intereses.{0}', S.ai ? (' ' + __('Probá "Con IA": entiende sinónimos y oficios parecidos.')) : '')}</div>`;
  }
  // quiénes lo buscan: oportunidad de presentarlos con quien lo hace
  const seekers = ai ? [...ai.seekers.filter((s) => C(s.id)).map((s) => ({ id: s.id, why: s.why })), ...r.seekers.filter((s) => !ai.seekers.some((x) => x.id === s.id))] : r.seekers;
  if (seekers.length) b += `<div class="section">${__('Lo buscan · {0}', seekers.length)}</div>` + seekers.slice(0, 6).filter((s) => C(s.id)).map((s) => { const c = C(s.id); const why = s.why || (s.hits || []).map((h) => h.text).join(' · '); const canIntro = top && top !== c.id && !related(top, c.id) && !introExists(top, c.id); return `<div class="card row">${av(c, 'sm')}<div class="grow clickable small" data-go="contacto/${c.id}"><b>${esc(c.name)}</b>${why ? `<div class="tiny muted">${esc(why)}</div>` : ''}</div>${canIntro ? `<button class="btn sm amber" data-act="intro" data-a="${c.id}" data-b="${top}" data-t="negocio" data-why="${esc(`${firstName(c.name)} busca ${why || q}; ${cname(top)} lo hace`)}">${__('Presentar a {0}', esc(firstName(cname(top))))}</button>` : ''}</div>`; }).join('');
  // pedidos abiertos que piden esto
  const qt = new Set([...r.terms, ...(ai ? ai.related.flatMap((x) => [...tokens(x)]) : [])]);
  const reqs = S.data.requests.filter((x) => x.status !== 'resuelto' && overlap(tokens(x.need), qt).length);
  if (reqs.length) b += `<div class="section">${__('Pedidos abiertos de esto · {0}', reqs.length)}</div>` + reqs.slice(0, 5).map((x) => `<div class="card row"><div class="grow small">${__('<b>{0}</b> necesita {1}', x.fromId ? esc(cname(x.fromId)) : esc(x.fromName || __('Vos')), esc(x.need))}</div>${x.fromId && top && top !== x.fromId ? `<button class="btn sm" data-act="intro" data-a="${x.fromId}" data-b="${top}" data-t="puntual" data-req="${x.id}" data-why="${esc(x.need)}">${__('Presentar a {0}', esc(firstName(cname(top))))}</button>` : `<button class="btn sm" data-go="conectar">${__('Ver')}</button>`}</div>`).join('');
  // quiénes te pueden presentar a alguien de la lista
  if (r.connectors.length) b += `<div class="section">${__('Te pueden presentar')}</div>` + r.connectors.filter((x) => C(x.id)).map((x) => { const c = C(x.id); return `<div class="card row">${av(c, 'sm')}<div class="grow clickable small" data-go="contacto/${c.id}"><b>${esc(c.name)}</b><div class="tiny muted">${__('{0} · conoce a {1}', esc(CLOSE[(c.closeness || 2) - 1]), x.ids.map((i) => esc(firstName(cname(i)))).join(', '))}</div></div><button class="btn sm" data-act="intro" data-a="${c.id}" data-b="${x.ids[0]}" data-t="puntual" data-why="${esc('Por ' + q)}">${__('Pedir intro')}</button></div>`; }).join('');
  // gente que tus contactos conocen (red extendida) y, si nadie lo hace, a quién preguntarle
  const xm = extMatches(qt);
  if (xm.length) b += `<div class="section">${__('Conocidos de tus contactos · {0}', xm.length)}</div>` + xm.slice(0, 8).map(extCard).join('');
  b += peerSection(qt);
  const nobody = ai ? !ai.matches.some((m) => C(m.id) && m.fit !== 'conoce') && !r.hace.length : !r.hace.length && !r.afines.length;
  if (nobody && !xm.length && q) { const as = askers(r); if (as.length) b += `<div class="section">${__('Preguntale a quien más gente conoce')}</div><div class="small muted" style="margin:-4px 0 8px">${__('Te armo el mensaje; cuando te conteste, lo anotás en un toque desde Hoy.')}</div>` + as.map((c) => `<div class="card row">${av(c, 'sm')}<div class="grow small"><b>${esc(c.name)}</b><div class="tiny muted">${__('{0} · conoce a {1} de tu red', esc(CLOSE[(c.closeness || 2) - 1]), adjacency().get(c.id)?.size || 0)}</div></div><button class="btn sm" data-act="extask" data-id="${c.id}" data-q="${esc(q)}">${__('Preguntarle')}</button></div>`).join(''); }
  b += `<div class="row" style="margin-top:14px;flex-wrap:wrap">${S.ai && !ai ? `<button class="btn sm" data-act="wai">${__('{0} Buscar con IA', I.spark)}</button>` : ''}<button class="btn sm" data-act="wreq">${__('Cargarlo como pedido')}</button><button class="btn sm" data-act="wreach">${__('Cómo llegar a alguien así')}</button></div>`;
  return shell(b, 'form');
}

// ---------------- IDEAS ----------------
function vIdeas() {
  let b = `<div class="row" style="justify-content:space-between;align-items:flex-end"><div><div class="eyebrow">Ideas</div><h1>${__('Qué querés armar')}</h1></div><button class="icon-btn" data-act="newidea" aria-label="${__('Nueva idea')}">${I.plus}</button></div>
    <p class="sub">${__('Cargá una idea y lo que te falta. La red te dice quién lo resuelve, directo o a un salto.')}</p>`;
  const ideas = S.data.ideas;
  b += ideas.length ? ideas.map((idea) => {
    const needs = (idea.needs || []).map((n) => ({ ...n, m: n.contactId ? [{ c: C(n.contactId), direct: true, manual: true }].filter((x) => x.c) : whoSolves(n.label, idea.fromId).slice(0, 1) }));
    const covered = needs.filter((n) => n.m.length).length;
    const st = covered === needs.length && needs.length ? ['var(--tg-bg)', 'var(--tg)'] : covered ? ['var(--ta-bg)', 'var(--ta)'] : ['var(--tr-bg)', 'var(--tr)'];
    return `<div class="card col"><div class="row" style="justify-content:space-between"><div class="b" style="font-size:16px">${esc(idea.title)}</div><span class="tag" style="background:${st[0]};color:${st[1]}">${__('{0} de {1} cubiertos', covered, needs.length)}</span></div>
      ${idea.fromId ? `<div class="tiny muted">${__('Te la pasó {0}', esc(cname(idea.fromId)))}</div>` : ''}${idea.notes ? `<div class="small" style="color:var(--tx2)">${esc(idea.notes)}</div>` : ''}
      ${needs.map((n) => { const x = n.m[0]; return `<div class="row small"><span style="width:96px;flex:none" class="muted">${esc(n.label)}</span>${x ? `${av(x.c, 'sm')}<span class="grow clickable" data-go="contacto/${x.c.id}">${esc(x.c.name)}${!x.direct && x.via ? ` <span class="muted">${__('vía {0}', esc(firstName(x.via.name)))}</span>` : ''}</span><span class="tiny" style="color:${x.direct ? 'var(--green)' : 'var(--amber)'}">${x.manual ? __('asignado') : x.direct ? __('directo') : __('1 salto')}</span>` : `<span class="grow" style="color:var(--amber)">${__('nadie en tu red')}</span>`}</div>`; }).join('')}
      <div class="row"><button class="btn sm amber" data-act="ideamap" data-id="${idea.id}">${__('Ver en el mapa')}</button><button class="btn sm" data-act="editidea" data-id="${idea.id}">${__('Editar')}</button><button class="btn sm danger" data-act="delidea" data-id="${idea.id}">${__('Borrar')}</button></div></div>`;
  }).join('') : `<div class="empty">${__('Sumá tu primera idea con <b>+</b>: un proyecto, un evento, algo que te pasaron. Indicá qué te falta (inversor, arquitecto, proveedor…).')}</div>`;
  const m = S.data.aiMatch;
  if (S.ai) {
    b += `<div class="sec-row"><div class="section">${__('Ideas que salen de tu red')}</div><button class="btn sm" data-act="aimatch">${I.spark} ${m ? __('Actualizar') : __('Generar')}</button></div>`;
    const saved = new Set(ideas.map((i) => norm(i.title)));
    b += m?.ideas?.length ? m.ideas.map((x, i) => `<div class="card col"><div class="row" style="justify-content:space-between"><div class="b">${esc(x.title)}</div>${aiBadge}</div><div class="small" style="color:var(--tx2);line-height:1.45">${esc(x.why || '')}</div><div class="tags">${(x.people || []).filter((p) => C(p.id)).map((p) => `<span class="person clickable" data-go="contacto/${p.id}">${av(C(p.id), 'sm')}${esc(firstName(cname(p.id)))}<span class="muted"> · ${esc(p.role || '')}</span></span>`).join('')}</div><div class="row"><button class="btn sm amber" data-act="ideamap" data-ai="${i}">${__('Ver en el mapa')}</button>${saved.has(norm(x.title)) ? `<span class="tiny muted">${__('Guardada')}</span>` : `<button class="btn sm" data-act="saveaiidea" data-i="${i}">${__('Guardar idea')}</button>`}</div></div>`).join('') : `<div class="empty">${__('Claude cruza a tu gente y propone proyectos que podrían nacer de juntarlos.')}</div>`;
    if (m?.gaps?.length) b += `<div class="section">${__('Le falta a tu red')}</div>` + m.gaps.map((g) => `<div class="card small"><b>${esc(g.profile)}</b><div style="color:var(--tx2);margin-top:2px">${esc(g.why || '')}</div></div>`).join('');
  }
  b += askBox(__('Ej: ¿a quién le cuento la idea de la barra con pricing dinámico?'));
  return shell(b, 'ideas');
}

// ---------------- BUSCAR ----------------
const SEARCH_F = [['todos', __('Todos')], ['frios', __('Se enfrían')], ['cercanos', __('Cercanos')], ['incompletos', __('Perfil incompleto')]];
const SEARCH_O = [['az', 'A-Z'], ['ultimo', __('Último contacto')], ['cerca', __('Cercanía')]];
function vSearch() {
  const sf = S.searchF || 'todos', so = S.searchO || 'az';
  setTimeout(() => { const q = document.getElementById('q'); if (q) { q.addEventListener('input', () => { S.searchQ = q.value; drawResults(); }); drawResults(); if (matchMedia('(pointer:fine)').matches) q.focus(); } });
  return `<div class="wrap"><div class="row" style="margin-bottom:12px"><button class="icon-btn" data-act="back" aria-label="${__('Volver')}">${I.back}</button><input id="q" type="search" placeholder="${__('Nombre, rubro, qué ofrece…')}" value="${esc(S.searchQ || '')}" aria-label="${__('Buscar contactos')}"></div>
  <div class="chips" style="padding-bottom:4px">${[...SEARCH_F, ...allTags().map((t) => ['tag:' + t, '#' + t]), ...[...placeStats('city'), ...placeStats('country')].filter((x, i, arr) => x[1] >= 2 && arr.findIndex((y) => norm(y[0]) === norm(x[0])) === i).slice(0, 8).map(([v]) => ['place:' + v, '📍 ' + v])].map(([k, l]) => `<button class="chip ${sf === k ? 'on' : ''}" data-act="searchf" data-v="${esc(k)}">${esc(l)}</button>`).join('')}</div>
  <div class="row" style="justify-content:space-between;margin-bottom:8px"><span class="count grow" id="rcount" style="margin:0"></span><button class="btn sm${S.sel ? ' primary' : ''}" data-act="selmode" aria-pressed="${!!S.sel}">${S.sel ? __('Listo') : __('Elegir')}</button><label class="row tiny muted" style="margin:0;gap:6px">${__('Ordenar')}<select id="so" style="width:auto;padding:4px 8px;font-size:13px">${SEARCH_O.map(([k, l]) => `<option value="${k}" ${so === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
  ${extSearchLink()}<div id="results"></div>${S.sel ? `<div class="selbar" id="selbar" role="toolbar" aria-label="${__('Acciones con los elegidos')}"></div><div style="height:130px"></div>` : ''}</div>`;
}
const incomplete = (c) => !rubrosOf(c).length || (!c.canHelp && !c.seeks && !c.interests);
function drawResults() {
  const t = norm(S.searchQ || ''); const sf = S.searchF || 'todos', so = S.searchO || 'az';
  let list = S.data.contacts.filter((c) => !t || norm([c.name, jobsOf(c).map((r) => (r.name || '') + ' ' + (r.role || '')).join(' '), offersText(c), seeksText(c), interestsText(c), c.notes, K.methodsOf(c).map((m) => m.value).join(' '), (c.tags || []).join(' '), c.city, c.country, c.company, c.pastCompanies].join(' ')).includes(t) || (K.digits(t).length >= 6 && K.phonesOf(c).some((p) => p.includes(K.digits(t)))));
  if (sf === 'frios') list = list.filter((c) => (temperature(c) ?? 0) >= 1);
  if (sf === 'cercanos') list = list.filter((c) => (c.closeness || 2) >= 4);
  if (sf === 'incompletos') list = list.filter(incomplete);
  if (sf.startsWith('tag:')) list = list.filter((c) => (c.tags || []).includes(sf.slice(4)));
  if (sf.startsWith('place:')) list = list.filter((c) => inPlace(c, sf.slice(6)));
  const lc = (c) => lastContact(c.id) || '';
  list.sort(so === 'ultimo' ? (a, b) => lc(b).localeCompare(lc(a)) || a.name.localeCompare(b.name) : so === 'cerca' ? (a, b) => (b.closeness || 2) - (a.closeness || 2) || a.name.localeCompare(b.name) : (a, b) => a.name.localeCompare(b.name));
  S.lastList = list.map((c) => c.id);
  if (S.sel) { const vis = new Set(S.lastList); [...S.sel].forEach((id) => { if (!vis.has(id)) S.sel.delete(id); }); } // no actuar sobre contactos que no se ven
  document.getElementById('rcount').textContent = __('{0} contacto{1}', list.length, list.length === 1 ? '' : 's');
  const ask = t.length >= 3 && S.data.contacts.length ? `<button class="banner" data-act="wq" data-v="${esc(S.searchQ.trim())}">${__('¿Quién hace “{0}” o algo afín? →', esc(S.searchQ.trim()))}</button>` : '';
  document.getElementById('results').innerHTML = ask + (list.map((c) => { const [tl, tc] = tempLabel(temperature(c)); const d = lastContact(c.id); const on = S.sel?.has(c.id); return `<div class="card row clickable${on ? ' sel' : ''}" ${S.sel ? `data-act="selt" data-id="${c.id}" role="checkbox" aria-checked="${!!on}"` : `data-go="contacto/${c.id}"`}>${S.sel ? `<span class="selbox" aria-hidden="true">${on ? I.check : ''}</span>` : ''}${av(c)}<div class="grow"><div class="b">${esc(c.name)}${c.private ? ` <span class="muted" title="${__('Privado')}">${I.lock}</span>` : ''}</div><div class="tiny muted">${esc([rubrosOf(c).map((r) => r.name).join(' · ') || jobsText(c, ' · '), c.city || c.country, CLOSE[(c.closeness || 2) - 1]].filter(Boolean).join(' · '))}</div></div><div style="text-align:right;flex:none"><div class="tiny" style="color:${tc}">${tl}</div><div class="tiny muted">${d ? __('hace {0}d', daysSince(d)) : ''}</div></div></div>`; }).join('')
    || (S.data.contacts.length ? `<div class="empty">${__('Sin resultados.{0}', t ? ` <button class="btn sm" style="margin-top:10px" data-act="newfromsearch">${__('Crear "{0}"', esc(S.searchQ))}</button>` : '')}</div>` : `<div class="empty">${__('Todavía no cargaste contactos.')}<div class="row" style="justify-content:center;margin-top:10px;flex-wrap:wrap"><button class="btn sm primary" data-go="importar">${__('Importar agenda')}</button><button class="btn sm" data-act="s-newcontact">${__('Cargar a mano')}</button></div></div>`));
  const bar = document.getElementById('selbar');
  if (bar && S.sel) {
    const n = S.sel.size; const all = list.length && list.every((c) => S.sel.has(c.id)); const dis = n ? '' : ' disabled';
    const allPriv = n && [...S.sel].every((id) => C(id)?.private);
    bar.innerHTML = `<div class="row" style="justify-content:space-between"><span class="small b">${__('{0} elegido{1}', n, n === 1 ? '' : 's')}</span><button class="btn sm" data-act="selall">${all ? __('Ninguno') : __('Todos')}</button></div>
    <div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn sm grow" data-act="bulk" data-v="tag"${dis}>${__('+ Lista')}</button><button class="btn sm grow" data-act="bulk" data-v="close"${dis}>${__('Cercanía')}</button><button class="btn sm grow" data-act="bulk" data-v="place"${dis}>${__('Lugar')}</button><button class="btn sm grow" data-act="bulk" data-v="cad"${dis}>${__('Ritmo')}</button>${S.ai ? `<button class="btn sm grow" data-act="bulk" data-v="private"${dis}>${allPriv ? __('Quitar privado') : I.lock + (' ' + __('Privado'))}</button>` : ''}<button class="btn sm danger grow" data-act="bulk" data-v="trash"${dis}>${__('Borrar')}</button></div>`;
  }
}

// ---------------- FICHA ----------------
function vContact(id) {
  const c = C(id); if (!c) return shell(`<div class="empty">${__('No existe ese contacto.')}</div>`, '');
  const t = temperature(c); const [tl, tc] = c.quiet ? [__('En pausa'), 'var(--mut)'] : tempLabel(t); const lc = lastContact(c.id);
  const knows = [...(adjacency().get(c.id) || [])].map(C).filter(Boolean);
  const sugs = suggestions().filter((s) => s.a === c.id || s.b === c.id).slice(0, 3);
  const hist = S.data.interactions.filter((i) => (i.contactIds || []).includes(c.id)).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const fb = favorBalance(c.id);
  const brought = S.data.contacts.filter((x) => +x.introducedBy === c.id);
  const ai = c.ai || {};
  // lo que todavía está vacío no ocupa una sección: queda como un botón en "Sumar a la ficha"
  const exts = extsOf(c.id); const tasks = S.data.tasks.filter((t) => t.contactId === c.id && !t.done);
  const add = (act, l, tip) => `<button class="person clickable add-chip" data-act="${act}" data-id="${c.id}" title="${esc(tip)}">+ ${l}</button>`;
  const empties = [!knows.length && !sugs.length && add('addrel', __('Vínculo'), __('A quién de tu red conoce')), !exts.length && add('extadd', __('Conocido de afuera'), __('A quién conoce que te pueda servir: un escribano, un proveedor…')), !(fb.list.length || fb.introsGiven) && add('addfavor', __('Favor'), __('Algo que le diste o te dio')), !tasks.length && add('newtask', __('Pendiente'), __('Algo que quedaste en hacer')), !tasks.length && add('newremind', __('Recordatorio'), __('Un aviso para una fecha')), !(c.events || []).length && add('newevent', __('Novedad'), __('Cambios de trabajo, mudanzas, hijos: buenas excusas para escribir'))].filter(Boolean);
  let b = `<div class="row" style="justify-content:space-between;margin-bottom:14px"><button class="icon-btn" data-act="back" aria-label="${__('Volver')}">${I.back}</button><div class="row" style="gap:8px">${S.ai && !c.private ? `<button class="btn sm" data-act="brief" data-id="${c.id}">${__('{0} Brief', I.spark)}</button>` : ''}<button class="btn sm" data-go="mundo/${c.id}">${__('Su mundo')}</button><button class="btn sm" data-go="editar/${c.id}">${__('Editar')}</button></div></div>
  <div class="row" style="gap:14px;align-items:flex-start">${av(c, 'lg')}<div class="grow"><h1 style="font-size:24px;margin:0">${esc(c.name)}</h1>${lockBadge(c)}${quickActions(c)}<div class="tags" style="margin-top:8px">${rubrosOf(c).map((r, i) => `<span class="tag" style="border:1px solid ${rubroColor(r.name)};background:transparent;color:${rubroColor(r.name)}">${esc(r.name)}${r.role ? ' · ' + esc(r.role) : ''}${i === 0 && rubrosOf(c).length > 1 ? (' ' + __('· principal')) : ''}</span>`).join('')}${jobsOf(c).filter((r) => !(r.name || '').trim()).map((r) => `<span class="tag">${esc(r.role)}</span>`).join('')}</div>
  ${c.company || c.pastCompanies ? `<div class="tiny" style="margin-top:6px;color:var(--tx2)">${c.company ? `${__('En')} <button class="clickable" style="background:none;border:none;padding:0;color:var(--teal);font:inherit" data-act="wq" data-v="${esc(c.company)}" aria-label="${__('Quién más está en {0}', esc(c.company))}">${esc(c.company)}</button>` : ''}${c.pastCompanies ? __('{0}antes: {1}', c.company ? ' · ' : '', esc(c.pastCompanies)) : ''}</div>` : ''}
  ${(c.tags || []).length ? `<div class="tags" style="margin-top:6px">${c.tags.map((t) => `<button class="tag clickable" style="border:none" data-act="tagsearch" data-v="${esc(t)}">#${esc(t)}</button>`).join('')}</div>` : ''}
  ${K.placeOf(c) ? `<div class="tiny" style="margin-top:6px"><button class="clickable" style="background:none;border:none;padding:0;color:var(--tx2);display:inline-flex;gap:4px;align-items:center;font:inherit" data-act="placesearch" data-v="${esc(c.city || c.country)}" aria-label="${__('Ver quién más está en {0}', esc(c.city || c.country))}">${I.pin}${esc(K.placeOf(c))}</button></div>` : ''}
  ${c.birthday ? `<div class="tiny muted" style="margin-top:6px">${__('Cumple el {0}{1}', esc(K.fmtBirthday(c.birthday).replace(/\/\d{4}$/, '')), bdayNote(c))}</div>` : ''}
  ${c.introducedBy && C(c.introducedBy) ? `<div class="tiny muted" style="margin-top:6px">${__('Te lo presentó')} <span class="clickable" style="color:var(--teal)" data-go="contacto/${c.introducedBy}">${esc(cname(c.introducedBy))}</span>${c.metAt ? ' · ' + fmtDate(c.metAt) : ''}</div>` : c.metAt ? `<div class="tiny muted" style="margin-top:6px">${__('Lo conociste el {0}', fmtDate(c.metAt))}</div>` : ''}</div></div>
  ${extContactCard(c)}<div class="card" style="margin-top:14px"><div class="tiny muted" style="margin-bottom:8px">${__('Cuán bien lo conocés {0}', gl('cercania'))}</div><div class="seg">${CLOSE.map((l, i) => `<button class="${(c.closeness || 2) === i + 1 ? 'on' : ''}" data-act="setclose" data-id="${c.id}" data-v="${i + 1}">${l}</button>`).join('')}</div></div>
  <div class="${fb.given || fb.received ? 'grid2' : ''}"><div class="card"><div class="tiny muted">${__('Temperatura {0}', gl('temperatura'))}</div><div class="big" style="font-size:20px;color:${tc}">${tl}</div><div class="tiny muted">${lc ? __('hace {0} días', daysSince(lc)) : __('sin encuentros')}</div><button class="btn sm" style="margin-top:8px;width:100%" data-act="cadence" data-id="${c.id}" aria-label="${__('Cambiar cada cuánto hablar con {0}', esc(firstName(c.name)))}">${c.quiet ? __('Sin avisos') : (__('Hablar') + ' ') + esc(K.cadenceLabel(cadence(c)))}</button>${(t ?? 0) >= 0.8 ? `<button class="btn sm" style="margin-top:8px;width:100%" data-act="reconnect" data-id="${c.id}">${__('Excusa para escribir')}</button>` : ''}</div>
  ${fb.given || fb.received ? `<div class="card"><div class="tiny muted">${__('Favores')}</div><div class="big" style="font-size:20px">${fb.given} / ${fb.received}</div><div class="tiny muted">${__('diste / recibiste')}</div></div>` : ''}</div>
  ${!c.canHelp && !c.seeks && !c.interests ? `<div class="row tiny" style="color:var(--amber);margin:4px 0 8px;justify-content:space-between"><span>${__('Sin "ofrece / busca / le interesa", {0} no aparece en sugerencias ni en pedidos.', esc(firstName(c.name)))}</span><div class="row" style="gap:6px;flex:none"><button class="btn sm" data-act="claimlink" data-id="${c.id}">${__('Que lo cuente')}</button><button class="btn sm" data-act="profile" data-id="${c.id}">${__('Completar')}</button></div></div>` : ''}
  ${selfLine(c)}
  <div class="grid2">${field(c, __('Ofrece'), c.canHelp, 'canHelp')}${field(c, __('Ahora busca'), c.seeks, 'seeks')}</div>
  ${field(c, __('Le interesa'), c.interests, 'interests')}
  ${ai.offers || ai.seeks ? `<div class="card small" style="line-height:1.5">${aiBadge} <span class="muted">${__('Ofrece:')}</span> ${esc((ai.offers || []).join(', ') || '—')} · <span class="muted">${__('Busca:')}</span> ${esc((ai.seeks || []).join(', ') || '—')} · <span class="muted">${__('Le interesa:')}</span> ${esc((ai.interests || []).join(', ') || '—')}</div>` : ''}
  ${c.notes ? `<div class="card small clickable" style="color:var(--tx2);line-height:1.45;white-space:pre-wrap" data-act="inlineedit" data-id="${c.id}" data-f="notes" data-l="Notas" title="${__('Tocá para editar')}">${esc(c.notes)}</div>` : ''}
  ${methodsCard(c)}
  ${empties.length ? `<div class="section">${__('Sumar a la ficha')}</div><div class="tags add-row">${empties.join('')}</div>` : ''}
  ${knows.length || sugs.length ? `<div class="sec-row"><div class="section">${__('Conoce a (de tu red)')}</div><button class="btn sm" data-act="addrel" data-id="${c.id}">${__('+ Vínculo')}</button></div>
  <div class="tags">${knows.map((k) => `<span class="person clickable" data-go="contacto/${k.id}">${av(k, 'sm')}${esc(k.name)}</span>`).join('')}
  ${sugs.map((s) => { const o = C(s.a === c.id ? s.b : s.a); return `<span class="person clickable" style="border:1px dashed var(--amber);color:var(--amber)" data-act="intro" data-a="${s.a}" data-b="${s.b}" data-t="${s.type}" data-why="${esc(s.reason)}">${__('+ debería conocer a {0}', esc(firstName(o.name)))}</span>`; }).join('')}</div>` : ''}
  ${(S.peerIdx?.byContact.get(c.id) || []).length ? `<div class="tiny" style="color:var(--teal);margin:6px 0">${S.peerIdx.byContact.get(c.id).map((x) => __('También lo conoce {0} ({1})', esc(x.peer.from), esc(CLOSE[(x.p.cl || 2) - 1].toLowerCase()))).join(' · ')}</div>` : ''}
  ${exts.length ? `<div class="sec-row"><div class="section">${__('Conoce afuera de tu red')}</div><button class="btn sm" data-act="extadd" data-id="${c.id}">${__('+ Conocido')}</button></div>
  <div class="tags">${exts.map((e) => `<span class="person clickable" data-act="extedit" data-id="${e.id}" style="border-style:dashed">${esc(extTitle(e))}${e.relation ? ` <span class="muted">· ${esc(e.relation)}</span>` : ''}</span>`).join('')}</div>` : ''}
  ${brought.length ? `<div class="sec-row"><div class="section">${__('Te presentó a {0}{1}', brought.length, introTree().size(c.id) > brought.length ? (' ' + __('· {0} contando a los que siguieron', introTree().size(c.id))) : '')}</div><button class="btn sm" data-go="arbol/${c.id}">${__('Ver su árbol')}</button></div><div class="tags">${brought.map((k) => `<span class="person clickable" data-go="contacto/${k.id}">${av(k, 'sm')}${esc(k.name)}</span>`).join('')}</div>` : ''}
  ${fb.list.length || fb.introsGiven ? `<div class="sec-row"><div class="section">${__('Favores')}</div><button class="btn sm" data-act="addfavor" data-id="${c.id}">${__('+ Favor')}</button></div><div class="col" style="gap:6px">${fb.list.sort((a, b) => (b.date || '').localeCompare(a.date || '')).map((f) => `<div class="row small"><span class="tag" style="${f.dir === 'di' ? 'background:var(--tg-bg);color:var(--tg)' : 'background:var(--ta-bg);color:var(--ta)'}">${f.dir === 'di' ? __('Le diste') : __('Te dio')}</span><span class="grow">${esc(f.desc)}</span><span class="tiny muted">${fmtDate(f.date)}</span><button class="icon-btn" style="width:32px;height:32px" data-act="delfavor" data-id="${f.id}" aria-label="${__('Borrar favor')}">${I.x}</button></div>`).join('')}${fb.introsGiven ? `<div class="tiny muted">${__('+ {0} intro{1} que le hiciste', fb.introsGiven, fb.introsGiven > 1 ? 's' : '')}</div>` : ''}</div>` : ''}
  ${tasks.length ? `<div class="sec-row"><div class="section">${__('Pendientes y recordatorios')}</div><div class="row" style="gap:6px"><button class="btn sm" data-act="newremind" data-id="${c.id}">${__('+ Recordatorio')}</button><button class="btn sm" data-act="newtask" data-id="${c.id}">${__('+ Pendiente')}</button></div></div>${tasks.map((t) => taskRow(t, { snooze: false })).join('')}` : ''}
  ${(c.events || []).length ? `<div class="sec-row"><div class="section">${__('Novedades')}</div><button class="btn sm" data-act="newevent" data-id="${c.id}">${__('+ Novedad')}</button></div><div class="timeline">${c.events.slice().reverse().slice(0, 8).map((e) => `<div><div class="small">${esc(e.text)}</div><div class="tiny muted">${e.date ? fmtDate(e.date) : fmtDate(e.at || '')}</div></div>`).join('')}</div>` : ''}
  ${hist.length ? `<div class="section">${__('Historial')}</div><div class="timeline">${hist.slice(0, 15).map((i) => `<div><div class="small">${esc(i.summary || __('Contacto'))}</div><div class="tiny muted">${fmtDate(i.date)}${i.pending ? (' ' + __('· pendiente:') + ' ') + esc(i.pending) : ''}${(i.contactIds || []).length > 1 ? (' ' + __('· con') + ' ') + esc(i.contactIds.filter((x) => x !== c.id).map(cname).join(', ')) : ''}</div></div>`).join('')}</div>` : ''}
  <div class="col" style="margin-top:20px"><button class="btn primary full" data-act="quicklog" data-id="${c.id}">${__('Registrar contacto hoy')}</button><button class="btn full" data-go="encuentro/${c.id}">${__('Registrar encuentro con detalle')}</button><button class="btn full" data-act="reachme" data-id="${c.id}">${__('Cómo llego mejor a {0}', esc(firstName(c.name)))}</button><button class="btn full" data-act="claimlink" data-id="${c.id}">${__('Que {0} complete su ficha', esc(firstName(c.name)))}</button><button class="btn full danger" data-act="delcontact" data-id="${c.id}">${__('Borrar contacto')}</button></div>`;
  return shell(b, '');
}

// Reclamá tu ficha: lo que cargó la persona desde su link, y la hoja para mandárselo
// Lo que contó por el link de otra red: no se usa hasta que digas que sí (cualquiera con su teléfono podría haberlo escrito)
const SELF_LABEL = { canHelp: __('Ofrece'), role: __('Se dedica a'), company: __('Trabaja en'), seeks: __('Busca'), interests: __('Le interesa'), city: __('Ciudad'), country: __('País'), contactPref: __('Prefiere que le escriban por') };
function selfPendingCard(c) {
  const p = c.selfPending; if (!p) return '';
  const rows = Object.keys(SELF_LABEL).filter((k) => p[k] || (k === 'seeks' && c.seeks)).map((k) => `<div>${esc(SELF_LABEL[k])}: <b>${p[k] ? esc(p[k]) : __('nada por ahora')}</b></div>`).join('');
  return `<div class="card col small" style="gap:6px;border-color:var(--teal)"><div><b>${__('{0} contó qué hace y qué busca', esc(firstName(c.name)))}</b> <span class="tiny muted">${__('· por el link de otra red, el {0}', fmtDate(String(p.at).slice(0, 10)))}</span></div>${rows}
  <div class="tiny muted">${__('No lo uso hasta que me digas: si lo usás, reemplaza estos campos (lo tuyo queda guardado para volver atrás).')}</div>
  <div class="row"><button class="btn sm primary" data-act="selfpend" data-id="${c.id}" data-v="use">${__('Usar')}</button><button class="btn sm" data-act="selfpend" data-id="${c.id}" data-v="drop">${__('No usar')}</button></div></div>`;
}
function selfLine(c) {
  if (c.selfPending) return selfPendingCard(c);
  if (c.self) return `<div class="row tiny" style="color:var(--green);margin:4px 0 8px;justify-content:space-between;gap:8px"><span>${__('✓ Lo contó {0} el {1}', esc(firstName(c.name)), fmtDate(String(c.self.at).slice(0, 10)))}</span><button class="btn sm" data-act="selfuse" data-id="${c.id}" data-v="0">${__('No usar lo que carga')}</button></div>`;
  if (c.selfOff) return `<div class="row tiny muted" style="margin:4px 0 8px;justify-content:space-between;gap:8px"><span>${__('No estás usando lo que cuenta {0} de sí', esc(firstName(c.name)))}</span><button class="btn sm" data-act="selfuse" data-id="${c.id}" data-v="1">${__('Volver a usarlo')}</button></div>`;
  return '';
}
function sheetClaim(c, r) {
  const url = location.origin + r.path; const fn = firstName(c.name);
  // si ya lo contó, se le pregunta si sigue igual (con el mismo link, que le muestra lo que había cargado)
  const msg = c.self || c.selfOff ? __('¡Hola {0}! ¿Sigue igual lo que me contaste que hacés y que buscás? Si cambió algo, lo actualizás acá en un minuto: {1}', fn, url)
    : __('¡Hola {0}! Estoy ordenando mis contactos para poder presentarte gente que te sirva. ¿Me contás en un minuto qué hacés y qué estás buscando? {1}', fn, url);
  openSheet(`<h2>${__('Que {0} complete su ficha', esc(fn))}</h2><p class="sub">${__('Le llega un link para contar qué hace, qué busca y qué le interesa. Lo que cargue reemplaza esos campos en su ficha (lo tuyo queda guardado para volver atrás) y te aviso cuando lo actualice. No ve tus notas ni nada más de tu red.')} ${r.spread ? __('Si lo permite, también les llega a otras personas de esta instalación que lo tienen agendado con el mismo teléfono o mail.') : __('Como no tiene teléfono ni mail cargado, lo que cuente queda solo en tu red.')}</p>
  <textarea id="cl-msg" style="min-height:100px" aria-label="${__('Mensaje')}">${esc(msg)}</textarea>
  <div class="col" style="margin-top:10px"><button class="btn amber full" data-act="wa" data-c="${c.id}" data-src="cl-msg">${__('Enviar por WhatsApp')}</button>
  <button class="btn full" data-act="copy" data-v="${esc(url)}">${__('Copiar link')}</button>
  <button class="btn full" data-act="claimrenew" data-id="${c.id}">${__('Cambiar el link (el anterior deja de andar)')}</button></div>`);
}

const ext = (h) => /^https?:/.test(h) ? ' target="_blank" rel="noopener"' : '';
function quickActions(c) {
  const ms = K.methodsOf(c); const bs = [];
  const wa = ms.find((m) => m.type === 'whatsapp') || ms.find((m) => m.type === 'phone');
  const tel = ms.find((m) => m.type === 'phone') || ms.find((m) => m.type === 'whatsapp');
  const mail = ms.find((m) => m.type === 'email');
  // el medio que prefiere la persona va primero y resaltado (si es otra red, suma su botón)
  const pt = K.prefType(c.contactPref); const pm = K.prefMethod(c); const cls = (t) => (pt === t ? 'btn sm primary' : 'btn sm');
  if (wa) bs.push([`<a class="${cls('whatsapp')}" href="${esc(K.METHODS.whatsapp.href(wa.value))}" target="_blank" rel="noopener">WhatsApp</a>`, pt === 'whatsapp']);
  if (tel) bs.push([`<a class="${cls('phone')}" href="${esc(K.METHODS.phone.href(tel.value))}">${__('Llamar')}</a>`, pt === 'phone']);
  if (mail) bs.push([`<a class="${cls('email')}" href="${esc(K.METHODS.email.href(mail.value))}">Email</a>`, pt === 'email']);
  if (pm && !['whatsapp', 'phone', 'email'].includes(pt) && K.methodHref(pm)) bs.push([`<a class="btn sm primary" href="${esc(K.methodHref(pm))}" target="_blank" rel="noopener">${esc(K.METHODS[pm.type].label)}</a>`, true]);
  bs.sort((x, y) => y[1] - x[1]); bs.splice(0, bs.length, ...bs.map((x) => x[0]));
  return bs.length ? `<div class="qa">${bs.join('')}</div>` : '';
}
function methodsCard(c) {
  const ms = K.methodsOf(c); const pm = K.prefMethod(c);
  const pref = c.contactPref ? `<div class="small" style="margin:2px 0 4px;line-height:1.4"><span class="tiny muted">${__('Prefiere que le escriban por')}</span> <b>${esc(c.contactPref)}</b>${K.prefType(c.contactPref) && !pm ? ` <span class="tiny muted">${__('· no lo tenés cargado')}</span>` : ''}</div>` : '';
  if (!ms.length) return `<button class="card nudge clickable" style="text-align:left;color:inherit;width:100%" data-go="editar/${c.id}" data-focus="methods"><div class="tiny muted">${__('Contacto')}</div>${pref}<div class="small empty-cta" style="margin-top:4px">${__('+ Agregar teléfono, email o redes')}</div></button>`;
  return `<div class="card col" style="gap:2px"><div class="tiny muted">${__('Contacto')}</div>${pref}${ms.map((m) => { const h = K.methodHref(m); return `<div class="row mrow"><span class="tiny muted" style="width:84px;flex:none">${esc(K.METHODS[m.type].label)}${m.label ? '<br>' + esc(m.label) : ''}${m === pm ? `<br><b style="color:var(--teal)">${__('preferido')}</b>` : ''}</span><span class="grow small" style="word-break:break-all">${h ? `<a href="${esc(h)}"${ext(h)}>${esc(m.value)}</a>` : esc(m.value)}</span>${m.type === 'phone' && K.METHODS.whatsapp.href(m.value) ? `<a class="btn sm" href="${esc(K.METHODS.whatsapp.href(m.value))}" target="_blank" rel="noopener" aria-label="${__('WhatsApp a {0}', esc(m.value))}">${__('WA')}</a>` : ''}<button class="icon-btn" style="width:36px;height:36px" data-act="copy" data-v="${esc(m.value)}" aria-label="${__('Copiar {0}', esc(m.value))}">${I.copy}</button></div>`; }).join('')}</div>`;
}
function bdayNote(c) { const u = K.upcomingBirthdays([c], today(), 30)[0]; if (!u) return ''; return u.inDays === 0 ? ` · <b style="color:var(--amber)">${__('¡hoy!</b>')}` : (' ' + __('· en {0} día{1}', u.inDays, u.inDays > 1 ? 's' : '')); }
const allTags = () => [...new Set(S.data.contacts.flatMap((c) => c.tags || []))].sort((a, b) => a.localeCompare(b));
function methodRow(m = { type: 'phone', value: '' }) {
  const meta = K.METHODS[m.type] || K.METHODS.other;
  return `<div class="m-row"><select class="m-t" aria-label="${__('Tipo')}">${Object.entries(K.METHODS).map(([k, v]) => `<option value="${k}" ${m.type === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select><input class="m-v" type="${meta.input === 'email' ? 'email' : 'text'}" inputmode="${meta.input === 'tel' ? 'tel' : meta.input === 'email' ? 'email' : meta.input === 'url' ? 'url' : 'text'}" placeholder="${esc(meta.ph)}" value="${esc(m.value || '')}" data-label="${esc(m.label || '')}" aria-label="${__('Dato')}"><button type="button" class="icon-btn" style="width:36px;height:44px;border-radius:10px" data-act="rmmethod" aria-label="${__('Quitar')}">${I.x}</button></div>`;
}
// Campo de la ficha: se edita ahí mismo (tocándolo); si está vacío, invita a completarlo
const field = (c, label, val, key) => val
  ? `<div class="card clickable" data-act="inlineedit" data-id="${c.id}" data-f="${key}" data-l="${esc(label)}" title="${__('Tocá para editar')}"><div class="row" style="justify-content:space-between"><span class="tiny muted">${label}</span><span class="muted" aria-hidden="true" style="opacity:.6">${I.edit}</span></div><div class="small" style="margin-top:4px;line-height:1.4">${esc(val)}</div></div>`
  : `<button class="card nudge clickable" style="text-align:left;color:inherit;width:100%" data-act="inlineedit" data-id="${c.id}" data-f="${key}" data-l="${esc(label)}"><div class="tiny muted">${label}</div><div class="small empty-cta" style="margin-top:4px">${__('+ Agregar')}</div></button>`;
const INLINE_FIELDS = ['canHelp', 'seeks', 'interests', 'notes'];
// Ciudad y país, con lo que ya usaste en otros contactos como sugerencia
function placeInputs(c, pre) {
  const countries = [...new Set([...placeStats('country').map((x) => x[0]), ...COUNTRIES])];
  return `<div class="grid2"><div><label for="${pre}-city">${__('Ciudad')}</label><input id="${pre}-city" list="${pre}-cities" autocomplete="off" value="${esc(c.city || '')}" placeholder="${__('Ej: Buenos Aires')}"><datalist id="${pre}-cities">${placeStats('city').map(([n]) => `<option value="${esc(n)}">`).join('')}</datalist></div>
  <div><label for="${pre}-country">${__('País')}</label><input id="${pre}-country" list="${pre}-countries" autocomplete="off" value="${esc(c.country || '')}" placeholder="${__('Ej: Argentina')}"><datalist id="${pre}-countries">${countries.map((n) => `<option value="${esc(n)}">`).join('')}</datalist></div></div>`;
}
function rubroRow(r = {}) { return `<div class="rub-row"><input class="rb-n" data-rubsug autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-label="${__('Rubro')}" placeholder="${__('Rubro')}" value="${esc(r.name || '')}"><input class="rb-r" placeholder="${__('Rol (ej: inversor)')}" value="${esc(r.role || '')}"><button type="button" class="icon-btn" style="width:36px;height:44px;border-radius:10px" data-act="rmrub" aria-label="${__('Quitar rubro')}">${I.x}</button></div>`; }
function vEdit(id) {
  const c = id ? C(id) : { closeness: 2, rubros: [{}], name: S.newName || '' }; S.newName = '';
  if (!c) return shell(`<div class="empty">${__('No existe.')}</div>`, '');
  const rubs = c.rubros && c.rubros.length ? c.rubros : [{}];
  return shell(header(id ? __('Editar contacto') : __('Nuevo contacto')) + `${!id && S.ai ? `<button type="button" class="banner" style="margin:0 0 8px" data-act="vcontact" data-mic="1">${__('{0} Dictalo y Claude lo carga solo →', I.mic)}</button>` : ''}
  <form id="fc" data-id="${id || ''}" novalidate>
  <label for="f-name">${__('Nombre')}</label><input id="f-name" autocomplete="off" aria-describedby="f-name-err" value="${esc(c.name || '')}"${id ? '' : ` placeholder="${__('Ej: Paula Gómez')}"`}><div id="f-name-err" class="ferr hidden" role="alert">${__('Poné al menos el nombre para guardar.')}</div>
  <label>${__('Cuán bien lo conocés')}</label><div class="seg" id="f-close">${CLOSE.map((l, i) => `<button type="button" class="${(c.closeness || 2) === i + 1 ? 'on' : ''}" data-act="pickclose" data-v="${i + 1}">${l}</button>`).join('')}</div>
  <label>${__('Rubros (el primero es el principal)')}</label><div id="rubs">${rubs.map(rubroRow).join('')}</div><button type="button" class="btn sm" data-act="addrub">${__('+ Rubro')}</button>
  <label for="f-help">${__('Ofrece / puede ayudar con (separá con comas)')}</label><input id="f-help" placeholder="${__('Ej: capital, bancos, médicos del club')}" value="${esc(c.canHelp || '')}">
  <label for="f-seeks">${__('Ahora busca')}</label><input id="f-seeks" placeholder="${__('Ej: local en Núñez, socio técnico…')}" value="${esc(c.seeks || '')}">
  ${id ? '' : `<div class="tiny muted" style="margin-top:8px;line-height:1.45">${__('Con esto alcanza: lo que falte te lo voy preguntando en Hoy, de a una cosa por vez.')}</div>`}
  <details id="f-more" class="more"${id ? ' open' : ''}><summary><span class="b">${__('Más detalles')}</span><span class="tiny muted">${__('Teléfono, ciudad, cumpleaños, quién te lo presentó…')}</span></summary>
  <label>${__('Medios de contacto')} <span class="tiny">${__('(el email sirve para cruzar el calendario)')}</span></label><div id="methods">${(K.methodsOf(c).length ? K.methodsOf(c) : [{ type: 'phone', value: '' }]).map(methodRow).join('')}</div><button type="button" class="btn sm" data-act="addmethod">${__('+ Medio de contacto')}</button>
  <label for="f-pref">${__('Prefiere que le escriban por')}</label><input id="f-pref" maxlength="80" list="f-prefs" autocomplete="off" placeholder="${__('Ej: WhatsApp, mail, LinkedIn')}" value="${esc(c.contactPref || '')}"><datalist id="f-prefs">${K.PREF_OPTIONS.map((o) => `<option value="${esc(o)}">`).join('')}</datalist>
  ${placeInputs(c, 'f')}
  <div class="grid2"><div><label for="f-co">${__('Empresa donde está')}</label><input id="f-co" autocomplete="organization" value="${esc(c.company || '')}" placeholder="${__('Ej: Mercado Libre')}"></div><div><label for="f-pco">${__('Dónde estuvo antes')}</label><input id="f-pco" value="${esc(c.pastCompanies || '')}" placeholder="${__('separá con comas')}"></div></div>
  <label for="f-int">${__('Le interesa')}</label><input id="f-int" placeholder="${__('Ej: vinos naturales, pádel, deals gastro')}" value="${esc(c.interests || '')}">
  <label for="f-by-q">${__('Te lo presentó')}</label>${cpick('f-by', { value: c.introducedBy, exclude: id ? [id] : [], none: __('Nadie / no me acuerdo'), suggest: introducerSuggest(id), create: true, label: __('Quién te lo presentó') })}
  <div class="grid2"><div><label for="f-met">${__('Lo conociste')}</label><input id="f-met" type="date" value="${esc(c.metAt || '')}"></div><div><label for="f-cad">${__('Hablar cada (días)')}</label><input id="f-cad" placeholder="${__('según cercanía')}" type="number" inputmode="numeric" min="1" value="${esc(c.cadence || '')}"></div></div>
  <div class="grid2"><div><label for="f-bday">${__('Cumpleaños')}</label><input id="f-bday" placeholder="${__('dd/mm o dd/mm/aaaa')}" inputmode="numeric" value="${esc(K.fmtBirthday(c.birthday))}"></div><div><label for="f-tags">${__('Listas')}</label><input id="f-tags" placeholder="${__('Ej: cena, inversores')}" value="${esc((c.tags || []).join(', '))}"></div></div>
  ${allTags().length ? `<div class="chips" style="flex-wrap:wrap;padding-top:6px">${allTags().map((t) => `<button type="button" class="chip ${(c.tags || []).includes(t) ? 'on' : ''}" data-act="picktag" data-v="${esc(t)}">#${esc(t)}</button>`).join('')}</div>` : ''}
  <label for="f-notes">${__('Notas')}</label><textarea id="f-notes">${esc(c.notes || '')}</textarea>
  ${window.RedPro ? window.RedPro.noOfferField(c) : ''}
  ${S.ai ? `<label class="check" style="margin-top:12px;padding:0"><input type="checkbox" id="f-priv" ${c.private ? 'checked' : ''}><span>${__('{0} Privado: no compartir con Claude', I.lock)}<br><span class="tiny muted">${__('No entra en el análisis, los briefs ni los mensajes que redacta la IA. Sigue en tu red y en las sugerencias de la app.')}</span></span></label>` : ''}
  </details>
  <div class="col" style="margin-top:16px"><button class="btn primary full" type="submit">${__('Guardar')}</button>${id ? `<button type="button" class="btn danger full" data-act="delcontact" data-id="${id}">${__('Borrar contacto')}</button>` : `<button class="btn full" type="submit" data-again="1">${__('Guardar y cargar otro')}</button>`}</div>
  </form>`, 'form');
}

// ---------------- ENCUENTRO ----------------
function vEncuentro(preId) {
  const p = S.parsed; const pf = S.prefill || {};
  const pre = new Set([...(pf.ids || []), preId].filter(Boolean));
  let b = header(__('Registrar encuentro'));
  if (pf.title) b += `<div class="card small"><span class="muted">${__('Del calendario:')}</span> <b>${esc(pf.title)}</b> · ${fmtDate(pf.date)}${pf.attendees?.length ? `<div class="tiny muted">${__('Con: {0}', esc(pf.attendees.join(', ')))}</div>` : ''}</div>`;
  if (S.ai) {
    b += `<div class="card col"><div class="small muted">${__('Contá qué pasó como si fuera un audio, o pegá un chat de WhatsApp: con quién estuviste, de qué hablaron, qué quedó pendiente, qué necesita cada uno.')}</div>
    <textarea id="voice" placeholder="${__('Ej: Almorcé con Esteban y Paula. Esteban busca un pediatra para su hija. Paula tiene un local libre en Núñez…')}">${esc(S.voiceText || '')}</textarea>
    <div class="row"><button class="btn mic" id="micbtn" data-act="mic">${I.mic}<span>${__('Dictar')}</span></button><label class="btn" style="margin:0" aria-label="${__('Sacar o elegir una foto')}">${I.camera}<input type="file" accept="image/*" class="hidden photo-in"></label><button class="btn primary grow" data-act="parse">${__('Procesar con Claude')}</button></div><div class="tiny muted">${__('También podés sacarle una foto a una tarjeta personal o a una nota.')}</div></div>`;
    if (p) b += parsedPreview(p);
  }
  b += `<div class="section">${S.ai ? __('O cargalo a mano') : __('Cargalo a mano')}</div>
  <form id="fe" class="card"><label for="e-date">${__('Cuándo')}</label><div class="row" style="flex-wrap:wrap"><div class="chips" style="padding:0;overflow:visible"><button type="button" class="chip${(pf.date || today()) === today() ? ' on' : ''}" data-act="edate" data-v="0">${__('Hoy')}</button><button type="button" class="chip${pf.date === addDays(today(), -1) ? ' on' : ''}" data-act="edate" data-v="1">${__('Ayer')}</button></div><input id="e-date" type="date" class="grow" style="width:auto;min-width:150px" value="${esc(pf.date || today())}"></div>
  <label for="e-who-q">${__('Con quién')}</label>${cpick('e-who', { multi: true, value: [...pre], create: true, label: __('Con quién estuviste'), placeholder: S.data.contacts.length ? __('Escribí un nombre: si no está, lo creás acá') : __('Escribí el nombre y lo creás acá') })}
  <label class="check"><input type="checkbox" id="e-know" checked>${__('Si había varios: se conocen entre sí')}</label>
  <label for="e-sum">${__('De qué hablaron')}</label><textarea id="e-sum">${esc(pf.title || '')}</textarea>
  <label for="e-pend">${__('Qué quedó pendiente')}</label><input id="e-pend" placeholder="${__('Ej: mandarle el contacto del contador')}">
  <label for="e-pdue">${__('Para cuándo')} <span class="tiny">${__('(si ponés fecha, queda como pendiente con aviso)')}</span></label><div class="row" style="flex-wrap:wrap"><div class="chips" style="padding:0;overflow:visible">${[[__('Mañana'), addDays(today(), 1)], [__('El viernes'), nextWeekday(today(), 5)], [__('En una semana'), addDays(today(), 7)]].map(([l, v]) => `<button type="button" class="chip" data-act="epdue" data-v="${v}" aria-pressed="false">${l}</button>`).join('')}</div><input id="e-pdue" type="date" class="grow" style="width:auto;min-width:150px"></div>
  <button class="btn primary full" style="margin-top:14px" type="submit">${__('Guardar encuentro')}</button></form>`;
  setTimeout(() => { const f = document.getElementById('e-date'); if (f) f.addEventListener('input', () => document.querySelectorAll('[data-act="edate"]').forEach((x) => x.classList.toggle('on', f.value === addDays(today(), -(+x.dataset.v)))));
    const pd = document.getElementById('e-pdue'); if (pd) pd.addEventListener('input', () => document.querySelectorAll('[data-act="epdue"]').forEach((x) => { x.classList.toggle('on', pd.value === x.dataset.v); x.setAttribute('aria-pressed', String(pd.value === x.dataset.v)); })); });
  return shell(b, 'form');
}
function parsedPreview(p) {
  const ups = (p.updates || []).filter((u) => C(u.id) && (u.canHelp || u.interests || u.seeks || u.city || u.country));
  const favs = (p.favors || []).filter((f) => C(f.contactId) && f.desc);
  const sec = (title, arr, fn) => (arr.length ? `<label>${title}</label>${arr.map(fn).join('')}` : '');
  return `<div class="card col" id="pv"><div class="b">${__('Esto entendí — revisá y guardá')}</div>
  <label for="p-date">${__('Fecha')}</label><input id="p-date" type="date" value="${esc(p.date || today())}">
  <label for="p-sum">${__('Resumen')}</label><textarea id="p-sum" style="min-height:60px">${esc(p.summary || '')}</textarea>
  <label for="p-pend">${__('Pendiente')}</label><input id="p-pend" value="${esc(p.pending || '')}">
  ${sec(__('Contactos de tu red'), (p.existingIds || []).filter(C), (id) => `<label class="check"><input type="checkbox" class="p-ex" value="${id}" checked>${esc(cname(id))}</label>`)}
  ${sec(__('Contactos nuevos'), p.newContacts || [], (n, i) => `<label class="check"><input type="checkbox" class="p-new" value="${i}" checked><span>${esc(n.name)}<span class="tiny muted"> ${esc((n.rubros || []).map((r) => r.name + (r.role ? ' (' + r.role + ')' : '')).join(', '))}${n.city || n.country ? ' · ' + esc(K.placeOf(n)) : ''}${n.canHelp ? (' ' + __('· ofrece') + ' ') + esc(n.canHelp) : ''}${n.seeks ? (' ' + __('· busca') + ' ') + esc(n.seeks) : ''}${n.interests ? (' ' + __('· le interesa') + ' ') + esc(n.interests) : ''}${n.introducedById && C(n.introducedById) ? (' ' + __('· vía') + ' ') + esc(cname(n.introducedById)) : ''}</span></span></label>`)}
  ${sec(__('Datos nuevos'), ups, (u, i) => `<label class="check"><input type="checkbox" class="p-up" value="${i}" checked><span>${esc(cname(u.id))}<span class="tiny muted">${u.canHelp ? (' ' + __('· ofrece') + ' ') + esc(u.canHelp) : ''}${u.seeks ? (' ' + __('· busca') + ' ') + esc(u.seeks) : ''}${u.interests ? (' ' + __('· le interesa') + ' ') + esc(u.interests) : ''}${u.city || u.country ? (' ' + __('· vive en') + ' ') + esc(K.placeOf(u)) : ''}</span></span></label>`)}
  ${sec(__('Pedidos'), p.requests || [], (r, i) => `<label class="check"><input type="checkbox" class="p-req" value="${i}" checked><span>${esc(r.fromId && C(r.fromId) ? cname(r.fromId) : r.fromNewName || __('Vos'))}: ${esc(r.need)}</span></label>`)}
  ${sec(__('Favores'), favs, (f, i) => `<label class="check"><input type="checkbox" class="p-fav" value="${i}" checked><span>${f.dir === 'di' ? __('Le diste a') : __('Te dio')} ${esc(cname(f.contactId))}: ${esc(f.desc)}</span></label>`)}
  ${sec(__('Pendientes (con aviso)'), p.tasks || [], (t, i) => `<label class="check"><input type="checkbox" class="p-task" value="${i}" checked><span>${esc(t.title)}<span class="tiny muted"> · ${esc(t.due ? dueLabel(t.due) : __('sin fecha'))}${t.contactId && C(t.contactId) ? ' · ' + esc(cname(t.contactId)) : t.newName ? ' · ' + esc(t.newName) : ''}</span></span></label>`)}
  ${sec(__('Novedades'), p.lifeEvents || [], (x, i) => `<label class="check"><input type="checkbox" class="p-ev" value="${i}" checked><span>${esc(x.contactId && C(x.contactId) ? cname(x.contactId) : x.newName || '¿?')}: ${esc(x.event)}</span></label>`)}
  ${sec(__('Conocidos de tus contactos'), (p.extended || []).filter((x) => x.role && ((x.viaId && C(x.viaId)) || x.viaNewName)), (x) => { const i = p.extended.indexOf(x); return `<label class="check"><input type="checkbox" class="p-ext" value="${i}" checked><span>${esc(x.name ? x.name + ' · ' + x.role : x.role)}<span class="tiny muted"> · ${esc(x.relation ? x.relation + (' ' + __('de') + ' ') : (__('lo conoce') + ' '))}${esc(x.viaId && C(x.viaId) ? firstName(cname(x.viaId)) : x.viaNewName)}</span></span></label>`; })}
  ${sec('Ideas', p.ideas || [], (x, i) => `<label class="check"><input type="checkbox" class="p-idea" value="${i}" checked><span>${esc(x.title)}<span class="tiny muted"> ${__('· falta: {0}', esc((x.needs || []).join(', ')))}</span></span></label>`)}
  <label class="check"><input type="checkbox" id="p-know" ${p.togetherKnow ? 'checked' : ''}>${__('Se conocen entre sí')}</label>
  <div class="row"><button class="btn grow" data-act="parsecancel">${__('Descartar')}</button><button class="btn primary grow" data-act="parsesave">${__('Guardar todo')}</button></div></div>`;
}

// ---------------- BANDEJA ----------------
function vInbox() {
  const it = S.data.inboxs.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  let b = header(__('Para registrar')) + `<p class="sub">${__('Reuniones del calendario y chats que compartiste. Registrarlas te lleva 10 segundos.')}</p>`;
  b += it.length ? it.map((x) => x.type === 'calendar'
    ? `<div class="card col"><div class="row" style="justify-content:space-between"><div class="b">${__('¿Cómo te fue en "{0}"?', esc(x.title))}</div><span class="tiny muted">${fmtDate(x.date)}</span></div>${(x.contactIds || []).length ? `<div class="tags">${x.contactIds.filter(C).map((id) => `<span class="person">${av(C(id), 'sm')}${esc(cname(id))}</span>`).join('')}</div>` : ''}${x.attendees?.length ? `<div class="tiny muted">${__('Invitados: {0}', esc(x.attendees.join(', ')))}</div>` : ''}<div class="row"><button class="btn sm primary grow" data-act="inboxopen" data-id="${x.id}">${__('Registrar')}</button><button class="btn sm" data-act="inboxdel" data-id="${x.id}">${__('No importa')}</button></div></div>`
    : `<div class="card col"><div class="row" style="justify-content:space-between"><div class="b">${__('Chat compartido')}</div><span class="tiny muted">${fmtDate(x.date)}</span></div><div class="small" style="color:var(--tx2);white-space:pre-wrap;max-height:90px;overflow:hidden">${esc(String(x.text || '').slice(0, 300))}</div><div class="row"><button class="btn sm primary grow" data-act="inboxopen" data-id="${x.id}">${__('Procesar')}</button><button class="btn sm" data-act="inboxdel" data-id="${x.id}">${__('Borrar')}</button></div></div>`).join('')
    : `<div class="empty">${__('Nada pendiente. Conectá tu calendario en Ajustes, o compartí un chat de WhatsApp a la app (Exportar chat → Red).')}</div>`;
  return shell(b, 'form');
}
function openInbox(it) {
  S.parsed = null;
  if (it.type === 'calendar') { S.prefill = { inboxId: it.id, date: it.date, ids: it.contactIds || [], title: it.title, attendees: it.attendees }; const extra = (it.attendees || []).filter((n) => !norm(it.title).includes(norm(n))); S.voiceText = `${it.title}${extra.length ? ' ' + __('con') + ' ' + extra.join(', ') : ''}. `; }
  else { S.prefill = { inboxId: it.id, date: it.date, ids: it.contactIds || [] }; S.voiceText = it.text || ''; }
  history.replaceState(null, '', '#/encuentro'); render();
}
async function consumePrefill() { const id = S.prefill?.inboxId; S.prefill = null; if (id) { await del('inbox', id).catch(() => {}); S.data.inboxs = S.data.inboxs.filter((x) => x.id !== id); } }

// ---------------- IMPORTAR ----------------
function vImport() {
  const L = S.importList; const picker = 'contacts' in navigator && 'select' in navigator.contacts;
  let b = header(__('Importar contactos')) + `<p class="sub">${__('Traé tu agenda y después completá a los importantes. Los que parezcan repetidos quedan destildados.')}</p>
  <div class="card col"><label class="btn primary full" style="margin:0;color:var(--on-tx)">${__('Elegir archivo .vcf, .csv o .zip')}<input id="imp-file" type="file" accept=".vcf,.vcard,.csv,.zip,text/vcard,text/x-vcard,text/csv,application/zip,application/x-zip-compressed" class="hidden"></label>
  ${picker ? `<button class="btn full" data-act="imppick">${__('Elegir de la agenda del teléfono')}</button>` : ''}
  <div class="tiny muted" style="line-height:1.5">${__('<b>Google:</b> contacts.google.com → Exportar → vCard o CSV de Google.<br><b>iPhone:</b> icloud.com/contacts → seleccioná todos → Exportar vCard.<br><b>LinkedIn:</b> Configuración → Privacidad de datos → Obtener una copia de tus datos → <b>Contactos</b>. Te llega un mail con un .zip: subilo tal cual.<br><b>Outlook:</b> exportá a CSV.')}</div></div>`;
  if (L) {
    const { n: n0, u: u0 } = impCount(L); const n = n0 + u0, sug = L.filter((x) => x.sug && !x.dup).length;
    b += `<div class="section" id="imp-head">${__('{0} encontrados · {1} para importar', L.length, n)}</div>`;
    if (L.length > IMP_ALL_MAX) b += `<div class="card small" style="line-height:1.45;border-color:var(--teal)">${__('Arrancan todos sin marcar: elegí solo a quienes querés en tu red. El resto no se importa (podés volver a subir el archivo cuando quieras).')}${sug ? ' ' + __('<b>Sugeridos</b> son los que tienen favorito, cumpleaños, notas o más de un dato, y no parecen un servicio.') : ''}</div>`;
    b += `<input id="imp-q" type="search" placeholder="${__('Buscar por nombre, empresa, mail o teléfono')}" aria-label="${__('Buscar en la agenda')}" autocomplete="off" value="${esc(S.impQ || '')}">
    <div class="chips" id="imp-chips" style="flex-wrap:wrap;padding-top:8px">${impChips()}</div>
    <div class="card"><div class="grid2"><div><label for="imp-close" style="margin-top:0">${__('Cercanía')}</label><select id="imp-close">${CLOSE.map((l, i) => `<option value="${i + 1}" ${i + 1 === (S.impClose || 2) ? 'selected' : ''}>${l}</option>`).join('')}</select></div><div><label for="imp-tag" style="margin-top:0">${__('Agregar a la lista')}</label><input id="imp-tag" placeholder="${__('importados')}" value="${esc(S.impTag == null ? 'importados' : S.impTag)}"></div></div></div>
    <div id="imp-list">${impListHtml()}</div>
    <div class="imp-bar"><button class="btn primary full" data-act="impsave" ${n && !S.impBusy ? '' : 'disabled'}>${impBtnText(L)}</button></div>`;
  }
  b += `<div class="section">${__('Chats de WhatsApp')}</div><div class="card col"><div class="small" style="line-height:1.45">${__('<b>Chat con una persona:</b> queda anotado cuándo hablaron por última vez (así "se enfría" es real). <b>Grupo:</b> los de tu red quedan como que se conocen entre sí. En WhatsApp: el chat → Más → <b>Exportar chat</b> → <b>Sin archivos</b>. Podés subir varios a la vez.')}</div>
  <label class="btn full" style="margin:0">${__('Elegir uno o varios .txt')}<input id="wa-file" type="file" accept=".txt,text/plain" multiple class="hidden"></label>
  <textarea id="wa-text" style="min-height:70px" placeholder="${__('…o pegá un chat acá')}" aria-label="${__('Chat de WhatsApp')}"></textarea><button class="btn" data-act="waparse">${__('Leer el chat')}</button><div id="wa1-res">${wa1Result()}</div><div id="wa-res">${waResult()}</div></div>`;
  return shell(b, 'form');
}
// Una agenda grande arranca sin marcar: se elige a quién traer. Arriba los que parecen gente de verdad (favoritos, con
// cumpleaños, notas o más de un dato: K.agendaScore), al fondo lo que parece un servicio o un número suelto.
const IMP_ALL_MAX = 25, IMP_PAGE = 200;
function setImport(list, o = {}) {
  // Las agendas (Google, iPhone, LinkedIn) traen empresa y cargo, no rubro: se infiere del cargo (o el área, o la empresa)
  // y va a uno de tus rubros si es el mismo. Si no se puede saber, queda el cargo solo.
  { const R = K.rubroIndex(rubroStats()); list = list.map((c) => { if ((c.rubros || []).some((r) => r && String(r.name || '').trim())) return c; const role = c.rubros?.[0]?.role || ''; const n = R.infer([role, c.dept].filter(Boolean).join(' | '), c.company); return n ? { ...c, rubros: [{ name: n, role }] } : c; }); }
  // Los que ya están en tu red: quedan sin marcar; si los marcás, se completa su ficha con lo que trae el archivo (no se duplican)
  const dup = new Map(); K.findDuplicates(S.data.contacts, list).forEach(([c, x, why]) => { if (!dup.has(c)) dup.set(c, { name: x.name, id: x.id, why }); }); // el primero es el más seguro (LinkedIn, mail, teléfono, nombre)
  // Cada ficha tuya se completa con una sola fila: la de motivo más seguro (si dos del archivo apuntan a la misma, la otra queda como aviso)
  { const rank = (w) => (w === __('mismo nombre') ? 1 : 0); const owner = new Map(); dup.forEach((v, c) => { const o = owner.get(v.id); if (!o || rank(v.why) < rank(dup.get(o).why)) owner.set(v.id, c); });
    dup.forEach((v, c) => { if (owner.get(v.id) !== c) v.only = true; }); }
  const liKey = (c) => (c.methods || []).map((m) => m.type === 'linkedin' && K.linkedinKey(m.value)).find(Boolean) || '';
  const seen = new Set(); const all = o.picked || list.length <= IMP_ALL_MAX; // los elegiste en el teléfono, o son pocos: van marcados
  const batch = Date.now().toString(36) + Math.random().toString(36).slice(2, 7); // así un lote reenviado no se duplica
  S.importList = list.filter((c) => c.name).map((c, i) => {
    const k = liKey(c) || norm(c.name); const rep = seen.has(k); seen.add(k); // en LinkedIn dos "Juan Pérez" con otro perfil son dos personas
    const dx0 = dup.get(c); const dx = dx0 && !dx0.only ? dx0 : null; const d = dx ? dx.name : dx0 ? __('Ya está: {0}', dx0.name) + ' · ' + dx0.why : rep ? __('repetido en el archivo') : null; const svc = K.serviceName(c.name); const sc = K.agendaScore(c);
    return { ...c, dup: d, dupId: dx ? dx.id : null, dupWhy: dx ? dx.why : '', strong: !!dx && dx.why !== __('mismo nombre'), rep, svc, sc, sug: sc > 0 && !svc, ord: i, importKey: batch + ':' + i, on: all && !d,
      key: norm([c.name, c.company, ...(c.methods || []).map((m) => m.value), ...(c.rubros || []).map((r) => r.name + ' ' + r.role), c.city, c.country, String(c.metAt || '').slice(0, 4)].join(' ')) + ' ' + (c.methods || []).map((m) => String(m.value).replace(/\D/g, '')).join(' ') }; })
    .sort((x, y) => (!!x.dup - !!y.dup) || (x.svc - y.svc) || (y.sc - x.sc) || (o.linkedin ? String(y.metAt || '').localeCompare(String(x.metAt || '')) : 0) || x.name.localeCompare(y.name));
  S.importList.forEach((x, i) => (x.i = i));
  S.impQ = ''; S.impShow = IMP_PAGE; S.impTag = o.linkedin ? 'linkedin' : 'importados'; S.impClose = 2;
  if (!S.importList.length) toast(o.zip ? __('En ese .zip no encontré contactos: buscá Connections.csv adentro') : __('No encontré contactos en ese archivo'));
  render(); setTimeout(() => document.getElementById('imp-head')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50);
}
const impShown = () => { const q = norm(S.impQ || '').trim(); const L = S.importList || []; return q ? L.filter((x) => q.split(/\s+/).every((w) => x.key.includes(w))) : L; };
// a quién marcar de una: los sugeridos, todos los que se ven (con lo que buscaste: "globant", "ceo", "2024"), ninguno, o los que ya tenés para completarlos
function impChips() {
  const L = S.importList || []; const q = (S.impQ || '').trim(); const shown = impShown();
  const sug = L.filter((x) => x.sug && !x.dup).length, add = shown.filter((x) => !x.dup).length, have = L.filter((x) => x.dupId && x.strong).length;
  return [sug && !q ? `<button class="chip" data-act="impsel" data-v="sug">${__('Marcar sugeridos ({0})', sug)}</button>` : '',
    add ? `<button class="chip" data-act="impsel" data-v="shown">${q ? __('Marcar los que se ven ({0})', add) : __('Marcar todos ({0})', add)}</button>` : '',
    q && shown.some((x) => x.on) ? `<button class="chip" data-act="impsel" data-v="unshown">${__('Desmarcar los que se ven')}</button>` : '',
    `<button class="chip" data-act="impsel" data-v="none">${__('Desmarcar todos')}</button>`,
    have && !q ? `<button class="chip" data-act="impsel" data-v="have">${__('Completar los que ya tenés ({0})', have)}</button>` : ''].join('');
}
function impListHtml() {
  const L = S.importList || []; const shown = impShown(); const page = shown.slice(0, S.impShow || IMP_PAGE);
  const tagOf = (x) => x.dupId ? `<br><span class="tiny" style="color:var(--amber)">${__('Ya está: {0}', esc(x.dup))}${x.dupWhy ? ' · ' + esc(x.dupWhy) : ''}${x.on ? ' · ' + __('se completa su ficha') : ''}</span>` : x.dup ? `<br><span class="tiny" style="color:var(--amber)">${esc(x.dup)}</span>` : x.svc ? `<br><span class="tiny muted">${__('Parece un servicio o un número suelto')}</span>` : x.sug ? `<br><span class="tiny" style="color:var(--teal)">${[x.starred ? __('favorito') : '', x.birthday ? __('con cumpleaños') : '', String(x.notes || '').trim() ? __('con notas') : ''].filter(Boolean).join(' · ') || __('sugerido')}</span>` : '';
  if (!shown.length) return `<div class="empty">${__('Nadie con "{0}".', esc(S.impQ))}</div>`;
  const sub = (x) => [x.rubros?.[0] ? K.jobLabel(x.rubros[0]) : '', x.company && norm(x.company) !== norm(x.rubros?.[0]?.name || '') ? x.company : '', x.methods.filter((m) => m.type !== 'linkedin').slice(0, 2).map((m) => m.value).join(' · '), x.from === 'linkedin' && x.metAt ? __('conectados en {0}', x.metAt.slice(0, 4)) : ''].filter(Boolean).join(' · ');
  return `<div class="list-check" style="max-height:none">${page.map((x) => `<label class="check"><input type="checkbox" class="imp-on" data-i="${x.i}" ${x.on ? 'checked' : ''}><span class="grow">${esc(x.name)}<span class="tiny muted"> ${esc(sub(x))}</span>${tagOf(x)}</span></label>`).join('')}</div>
  ${shown.length > page.length ? `<button class="btn full" style="margin-top:8px" data-act="impmore">${__('Mostrar más ({0} más)', shown.length - page.length)}</button>` : ''}`;
}
const impCount = (L) => { let n = 0, u = 0; L.forEach((x) => { if (x.on) { if (x.dupId) u++; else n++; } }); return { n, u }; };
const impBtnText = (L) => { const { n, u } = impCount(L); return n && u ? __('Importar {0} y completar {1}', n, u) : n ? __('Importar {0} contacto{1}', n, n === 1 ? '' : 's') : u ? __('Completar {0} ficha{1}', u, u === 1 ? '' : 's') : __('Marcá a quién importar'); };
// cambia solo la lista y la cuenta (así no se pierde lo que estás escribiendo en el buscador)
function impRefresh(list = true) {
  const L = S.importList || []; const { n, u } = impCount(L);
  if (list) { const el = document.getElementById('imp-list'); if (el) el.innerHTML = impListHtml(); }
  const h = document.getElementById('imp-head'); if (h) h.textContent = __('{0} encontrados · {1} para importar', L.length, n + u);
  const ch = document.getElementById('imp-chips'); if (ch) ch.innerHTML = impChips();
  const bt = document.querySelector('[data-act=impsave]'); if (bt && !S.impBusy) { bt.textContent = impBtnText(L); bt.disabled = !(n + u); }
}
// Manda lo marcado de a IMP_CHUNK (una red de LinkedIn puede ser de 30.000). Cada lote se reintenta: lo que ya entró no
// se duplica (importKey). Si igual se corta, lo importado sale de la lista y lo que falta queda marcado para seguir.
const IMP_CHUNK = 500;
async function impSave() {
  if (S.impBusy) return; const L = S.importList || [];
  const close = +document.getElementById('imp-close').value || 2; const tag = document.getElementById('imp-tag').value.trim().toLowerCase();
  S.impClose = close; S.impTag = tag; // si se corta y seguís, el resto va con lo mismo que elegiste
  const strip = ({ dup, dupId, dupWhy, strong, rep, on, svc, sc, sug, ord, key, i, from, dept, done, ...c }) => c;
  const todo = L.filter((x) => x.on); const total = todo.length; let done = 0, made = 0, filled = 0;
  const bt = document.querySelector('[data-act=impsave]'); const show = () => { if (bt) { bt.disabled = true; bt.textContent = __('Importando {0} de {1}…', done, total); } };
  S.impBusy = true; show();
  try {
    for (let k = 0; k < todo.length; k += IMP_CHUNK) {
      const part = todo.slice(k, k + IMP_CHUNK);
      const contacts = part.filter((x) => !x.dupId).map((x) => ({ ...strip(x), closeness: close, tags: tag ? [tag] : [], metAt: x.metAt || today() }));
      const updates = part.filter((x) => x.dupId).map((x) => ({ id: x.dupId, contact: { ...strip(x), tags: tag ? [tag] : [] } }));
      let r, err;
      for (let t = 0; t < 4; t++) { try { r = await api('POST', '/api/contacts/bulk', { contacts, updates }); break; } catch (e) { err = e; if ((e.status && e.status < 500 && e.status !== 429) || t === 3) break; await new Promise((ok) => setTimeout(ok, 800 * 2 ** t)); } }
      if (!r) throw err;
      r.created.forEach((c) => S.data.contacts.push(c));
      (r.updated || []).forEach((c) => { const j = S.data.contacts.findIndex((y) => y.id === c.id); if (j >= 0) S.data.contacts[j] = c; });
      part.forEach((x) => { x.on = false; x.done = true; }); done += part.length; made += r.created.length; filled += r.filled ?? (r.updated || []).length; show();
    }
  } catch (e) {
    S.impBusy = false; S.importList = L.filter((x) => !x.done); S.importList.forEach((x, i) => (x.i = i)); invalidate();
    if (e.status === 401) return; // se venció la sesión: queda la pantalla de entrar (lo que ya entró no se vuelve a ofrecer)
    render();
    toast(done ? __('Se cortó: entraron {0} de {1}. Los que faltan siguen marcados: tocá Importar para seguir.', done, total) : (e.message || __('No pude importar')));
    return;
  }
  S.impBusy = false; S.importList = null; invalidate();
  toast(filled ? __('{0} contactos importados · {1} completados', made, filled) : __('{0} contactos importados', made));
  if (focus() || (!obState().steps.cercanos && !LS.get('red.ob.off', false))) { S.cercOpen = null; go('cercanos'); return; } // primeros pasos: elegir a los más cercanos
  S.searchQ = ''; S.searchF = tag && made ? 'tag:' + tag : 'todos'; go('buscar');
}

// ---------------- DUPLICADOS ----------------
// Con nombres parecidos además de iguales (y el % de certeza). Se guarda mientras no cambien los contactos: Ajustes lo cuenta en cada dibujo.
const dupKey = () => S.data.contacts.map((c) => c.id + '|' + c.name + '|' + (c.methods || []).length + '|' + (c.updatedAt || '')).join(';');
const dupPairs = () => { const no = new Set(S.data.settings?.notDup || []);
  const key = dupKey();
  if (S.dupCache?.key !== key) S.dupCache = { key, pairs: K.findDuplicates(S.data.contacts, null, { fuzzy: true }) };
  return S.dupCache.pairs.filter(([a, b]) => !no.has(pairKey(a.id, b.id))); };
// Para el número de Ajustes: en una red grande (una de LinkedIn de 30.000) buscarlos tarda un par de segundos, así que
// la pantalla se dibuja sin el número y se cuenta después; mientras no cambien los contactos, queda guardado.
const DUP_SYNC_MAX = 3000;
function dupCount() {
  if (S.data.contacts.length <= DUP_SYNC_MAX || S.dupCache?.key === dupKey()) return dupPairs().length;
  if (!S.dupLater) S.dupLater = setTimeout(() => { S.dupLater = null; dupPairs(); if (/^#\/ajustes/.test(location.hash) && !S.dirty) render(); }, 60);
  return 0;
}
function vDupes() {
  const P = dupPairs();
  let b = header(__('Posibles duplicados')) + `<p class="sub">${__('Al unir, se suman rubros, medios de contacto, notas, vínculos, encuentros, favores e intros en el que elijas.')}</p>`;
  const sum = (c) => esc([rubrosOf(c).map((r) => r.name).join(', '), K.methodsOf(c).slice(0, 2).map((m) => m.value).join(' · '), lastContact(c.id) ? 'visto ' + fmtDate(lastContact(c.id)) : ''].filter(Boolean).join(' · ') || __('Sin datos'));
  b += P.length ? P.map(([a, c, why]) => `<div class="card col"><div class="tiny" style="color:var(--amber)">${esc(why)}</div>
    ${[a, c].map((x) => `<div class="row">${av(x, 'sm')}<div class="grow"><div class="small b clickable" data-go="contacto/${x.id}">${esc(x.name)}</div><div class="tiny muted">${sum(x)}</div></div></div>`).join('')}
    <div class="grid2"><button class="btn sm" data-act="merge" data-keep="${a.id}" data-drop="${c.id}">${__('Quedarme con {0}', esc(firstName(a.name)))}</button><button class="btn sm" data-act="merge" data-keep="${c.id}" data-drop="${a.id}">${__('Quedarme con {0}', esc(firstName(c.name)))}</button></div>
    <button class="btn sm" data-act="notdup" data-a="${a.id}" data-b="${c.id}">${__('No son la misma persona')}</button></div>`).join('') : `<div class="empty">${__('No encontré duplicados.')}</div>`;
  return shell(b, 'form');
}

// ---------------- TU SEMANA ----------------
function vResumen() {
  const dg = S.data.digest;
  let b = header(__('Tu semana'));
  if (dg) {
    b += `<div class="card col"><div class="small" style="line-height:1.5;color:var(--tx2);white-space:pre-wrap">${esc(dg.text)}</div><div class="tiny muted">${__('Actualizado {0}', fmtDate(String(dg.at).slice(0, 10)))}</div></div>`;
    b += (dg.items || []).map((x) => { const act = x.kind === 'intro' ? `data-act="intro" data-a="${x.a}" data-b="${x.b}" data-t="${x.type || 'negocio'}" data-why="${esc(x.text)}"` : x.kind === 'cooling' || x.kind === 'birthday' ? `data-go="contacto/${x.id}"` : x.kind === 'inbox' ? 'data-go="bandeja"' : x.kind === 'agent' ? 'data-go="agentes"' : x.kind === 'news' && /^(conectar|contacto\/\d+)$/.test(x.go || '') ? `data-go="${x.go}"` : 'data-go="conectar"'; const col = { news: 'var(--green)', agent: 'var(--teal)', intro: 'var(--amber)', request: 'var(--teal)', cooling: 'var(--red)', outcome: 'var(--green)', inbox: 'var(--violet)', birthday: 'var(--pink)' }[x.kind]; return `<div class="card row clickable" ${act}><span class="dot" style="background:${col}"></span><span class="grow small">${esc(x.text)}</span><span class="muted">→</span></div>`; }).join('');
  } else b += `<div class="empty">${__('Todavía no hay resumen. Se genera solo los lunes a las 9, o tocá el botón.')}</div>`;
  b += `<button class="btn full" data-act="digest">${__('{0}Generar resumen ahora', S.ai ? I.spark + ' ' : '')}</button>`;
  b += `<div class="tiny muted" style="margin-top:10px;line-height:1.45">${__('Se genera solo los lunes a las 9. Los avisos y el resto de la configuración están en')} <span class="clickable" style="color:var(--teal)" data-go="ajustes">${__('Ajustes')}</span>.</div>`;
  return shell(b, 'form');
}

// ---------------- AJUSTES ----------------
// Un índice corto y una pantalla por grupo, en vez de una sola página larga
const AJUSTES = { avisos: __('Avisos'), calendario: __('Calendario'), cuenta: __('Tu cuenta'), datos: __('Tus datos'), sugerencias: __('Cómo sugiere la app'), ia: __('IA y privacidad'), conexiones: __('Atajos y conexiones') };
function vAjustes(g) {
  const st = S.data.settings || {}; const owner = !S.me || S.me.admin;
  const pushOk = 'serviceWorker' in navigator && 'PushManager' in window;
  if (!g || !AJUSTES[g] || (g === 'ia' && !S.ai)) {
    const tag = (ok, yes, no) => `<span class="tag" style="${ok ? 'background:var(--tg-bg);color:var(--tg)' : 'background:var(--ta-bg);color:var(--ta)'}">${ok ? yes : no}</span>`;
    const row = (k, sub, right = '<span class="muted">›</span>') => `<button class="srow clickable" data-go="ajustes/${k}"><span class="grow"><span class="b small">${AJUSTES[k]}</span><br><span class="tiny muted">${sub}</span></span>${right}</button>`;
    const dupes = dupCount();
    let b = header(__('Ajustes'));
    b += `<div class="section">${__('Para empezar')}</div><div class="card slist">${row('avisos', __('Lo del día a la mañana y el resumen del lunes'), tag(pushGranted(), __('Activos'), __('Activar')))}${row('calendario', __('Después de cada reunión te pregunto cómo fue'), tag(!!(st.icsUrl || st.icsEnv), __('Conectado'), __('Conectar')))}</div>`;
    b += installCard();
    b += `<div class="section">${__('Todo lo demás')}</div><div class="card slist">${row('cuenta', __('Nombre, seguridad, apariencia, idioma'))}${row('datos', __('Importar, duplicados{0}, papelera, backups', dupes ? ` (${dupes})` : ''))}${row('sugerencias', __('Ritmo de contacto, intros, puentes del mapa'))}${S.ai ? row('ia', __('Qué sabe Claude de vos y qué no ve')) : ''}${row('conexiones', owner ? __('Siri, mail, Claude (MCP), links, invitados') : __('Siri, mail, Claude (MCP), links'))}</div>`;
    b += `<div class="card slist" style="margin-top:8px"><button class="srow clickable" data-go="resumen"><span class="grow"><span class="b small">${__('Tu semana')}</span><br><span class="tiny muted">${__('El resumen de los lunes')}</span></span><span class="muted">›</span></button><button class="srow clickable" data-act="tour"><span class="grow"><span class="b small">${__('Recorrido de la app')}</span><br><span class="tiny muted">${__('Lo principal, paso a paso, en 2 minutos')}</span></span><span class="muted">›</span></button><button class="srow clickable" data-act="glos" data-v=""><span class="grow"><span class="b small">${__('Glosario')}</span><br><span class="tiny muted">${__('Puentes, temperatura, ronda, vigencia…')}</span></span><span class="muted">›</span></button></div>`;
    b += `<button class="btn full" style="margin-top:16px" data-act="logout">${__('Cerrar sesión')}</button>`;
    return shell(b, 'form');
  }
  let b = header(AJUSTES[g]);
  if (g === 'avisos') {
  b += `<div class="section">${__('Notificaciones')}</div><div class="card col"><div class="small muted">${__('Resumen de los lunes y avisos de "¿cómo te fue?" después de cada reunión. En iPhone, primero agregá la app a la pantalla de inicio.')}</div>${pushOk ? `<div class="row"><button class="btn primary grow" data-act="pushon">${__('Activar')}</button><button class="btn grow" data-act="pushtest">${__('Probar')}</button></div>` : `<div class="small" style="color:var(--amber)">${__('Este navegador no soporta notificaciones.')}</div>`}</div>`;
    b += adminCards('daily');
  }
  if (g === 'calendario') {
  b += `<div class="section">${__('Calendario')}</div><div class="card col">${st.icsEnv ? `<div class="small">${__('Conectado por variable de entorno.')}</div>` : `<div class="small muted">${__('Google Calendar → Configuración → tu calendario → "Dirección secreta en formato iCal". Pegala acá. Cada 30 minutos reviso las reuniones que terminaron y te pregunto cómo fueron.')}</div><input id="s-ics" placeholder="${__('https://calendar.google.com/calendar/ical/…/basic.ics')}" value="${esc(st.icsUrl || '')}"><button class="btn" data-act="saveics">${__('Guardar')}</button>`}<button class="btn" data-act="calsync">${__('Sincronizar ahora')}</button></div>`;
  }
  if (g === 'cuenta') {
  b += `<div class="section">${__('Tu nombre')}</div><div class="card col"><div class="small muted">${__('Se muestra en los links que mandás (para confirmar una intro) y es cómo te ven tus invitados en su red.')}</div><div class="row"><input id="s-name" class="grow" value="${esc(st.myName || '')}" placeholder="${__('Cómo te conocen')}" autocomplete="name"><button class="btn" data-act="savename">${__('Guardar')}</button></div></div>`;
    if (!owner) b += extResumen();
    b += adminCards('seguridad');
  b += `<div class="section">${__('Apariencia')}</div><div class="segtoggle" style="grid-template-columns:1fr 1fr 1fr">${[['auto', __('Automático')], ['light', __('Claro')], ['dark', __('Oscuro')]].map(([k, l]) => `<button class="${theme() === k ? 'on' : ''}" data-act="theme" data-v="${k}">${l}</button>`).join('')}</div>`;
  b += `<div class="section">${__('Idioma')}</div><div class="segtoggle" style="grid-template-columns:1fr 1fr 1fr">${[['', __('Automático')], ['es', 'Español'], ['en', 'English']].map(([k, l]) => `<button class="${(RedI18n.chosen || '') === k ? 'on' : ''}" data-act="lang" data-v="${k}">${l}</button>`).join('')}</div><div class="tiny muted" style="margin-top:6px">${__('Automático sigue el idioma de tu teléfono o computadora: español si está en español, inglés en cualquier otro caso.')}</div>`;
    b += `<div class="section">${__('Sesión')}</div><button class="btn full" data-act="logout">${__('Cerrar sesión')}</button>`;
  }
  if (g === 'datos') {
  const dupes = dupCount();
  b += `<div class="section">${__('Tus datos')}</div><div class="card col"><button class="btn" data-go="importar">${__('Importar contactos (vCard, CSV{0})', 'contacts' in navigator ? __(', agenda') : '')}</button><button class="btn" data-go="duplicados">${__('Revisar duplicados{0}', dupes ? ` · ${dupes}` : '')}</button><button class="btn" data-go="papelera">${__('Papelera{0}', (S.data.trash || []).length ? ` · ${S.data.trash.length}` : '')}</button>${S.data.contacts.some((c) => c.source === 'import' && !c.host) ? `<button class="btn danger" data-act="wipe">${__('Borrar contactos importados…')}</button>` : ''}<a class="btn" href="/api/export" download>${__('Descargar backup (JSON)')}</a><div class="tiny muted">${__('El backup incluye contactos, vínculos, encuentros, pedidos, ideas, intros y favores.')}</div></div>`;
    b += adminCards('backups');
  }
  if (g === 'sugerencias') {
  { const defs = K.cadenceDefaults(S.data.settings?.cadences);
    b += `<div class="section">${__('Ritmo de contacto')}</div><div class="card col"><div class="small" style="line-height:1.45">${__('Cada cuántos días querés hablar con alguien, según cuán bien lo conocés. Pasado ese tiempo, se enfría. Si alguien necesita otro ritmo, se cambia en su ficha.')}</div><form id="fcads" class="col" style="gap:6px">${CLOSE.map((l, i) => `<div class="row"><label class="grow small" style="margin:0" for="cd-${i + 1}">${l}</label><input id="cd-${i + 1}" type="number" inputmode="numeric" min="1" max="3650" required style="width:88px" value="${defs[i + 1]}"><span class="tiny muted" style="width:28px">${__('días')}</span></div>`).join('')}<div class="row" style="margin-top:6px"><button type="button" class="btn sm grow" data-act="cadreset">${__('Valores de fábrica')}</button><button type="submit" class="btn sm primary grow">${__('Guardar')}</button></div></form></div>`; }
  { const lv = sugLevel(); const n = (l) => (l === lv ? suggestions().length : computeSuggestions(l).length);
    b += `<div class="section">${__('Sugerencias de intros')}</div><div class="card col"><div class="small" style="line-height:1.45">${__('Qué tanto tienen que coincidir dos personas para que la app sugiera presentarlas.')}</div><div class="seg" style="grid-template-columns:repeat(3,1fr)" role="group" aria-label="${__('Exigencia de las sugerencias')}">${[['estricta', __('Estricta')], ['normal', 'Normal'], ['amplia', __('Amplia')]].map(([k, l]) => `<button style="height:auto;padding:7px 4px;line-height:1.3" class="${lv === k ? 'on' : ''}" data-act="suglevel" data-v="${k}" aria-pressed="${lv === k}">${l}<br><span style="font-weight:400">${__('{0} sugerencia{1}', n(k), n(k) === 1 ? '' : 's')}</span></button>`).join('')}</div><div class="tiny muted" style="line-height:1.45">${__('Estricta: solo cuando uno ofrece algo concreto que el otro busca. Normal: eso, o varias coincidencias de intereses. Amplia: cualquier coincidencia.')}</div></div>`; }
  { const opts = [2, 3, 4].map((n) => [n, S.data.contacts.filter((c) => isBridge(c, n)).length]);
    b += `<div class="section">${__('Mapa')}</div><div class="card col"><div class="small">${__('Quién cuenta como <b>puente</b>: alguien que conoce gente de…')}</div><div class="seg" style="grid-template-columns:repeat(3,1fr)" role="group" aria-label="${__('Mínimo de grupos para ser puente')}">${opts.map(([n, k]) => `<button style="height:auto;padding:7px 4px;line-height:1.3" class="${bridgeMin() === n ? 'on' : ''}" data-act="bridgemin" data-v="${n}" aria-pressed="${bridgeMin() === n}">${__('{0}+ grupos', n)}<br><span style="font-weight:400">${__('{0} persona{1}', k, k === 1 ? '' : 's')}</span></button>`).join('')}</div><div class="tiny muted">${__('Cambia el número de "Puentes", el filtro Puentes y el anillo que marca a los puentes en el mapa.')}</div></div>`; }
    b += learnedCard();
  }
  if (g === 'ia') {
  if (S.ai) b += `<div class="section">${__('Inteligencia')}</div><div class="card col"><label for="s-about" style="margin-top:0">${__('Sobre vos (Claude lo usa para pensar conexiones e ideas)')}</label><textarea id="s-about" placeholder="${__('A qué te dedicás, qué proyectos tenés, qué tipo de gente querés conocer…')}">${esc(st.about || '')}</textarea><button class="btn" data-act="saveabout">${__('Guardar')}</button><button class="btn primary" data-act="aianalyze">${__('{0} Analizar toda la red', I.spark)}</button><div class="tiny muted">${__('Normaliza qué ofrece, qué busca y qué le interesa a cada uno, y propone intros, ideas y huecos. Se actualiza solo cada semana.')}</div></div>`;
  if (S.ai) { const np = S.data.contacts.filter((c) => c.private).length;
    b += `<div class="section">${__('Privacidad con Claude')}</div><div class="card col"><label class="check" style="padding:0"><input type="checkbox" data-act="ainotes" ${st.aiNotes !== false ? 'checked' : ''}><span>${__('Compartir las notas de cada contacto')}<br><span class="tiny muted">${__('Si lo apagás, Claude ve rubros, qué ofrece y qué busca cada uno, pero no tus notas ni los motivos que escribís al descartar una intro.')}</span></span></label><label class="check" style="padding:0"><input type="checkbox" data-act="stylelearn" ${st.styleLearn !== false ? 'checked' : ''}><span>${__('Aprender cómo escribís')}<br><span class="tiny muted">${__('Cuando cambiás un mensaje que te dejé listo antes de mandarlo, Claude usa ese cambio como ejemplo de tu estilo (sin nombres, links, teléfonos ni mails). Nunca con contactos privados.')}${st.styleCount ? ' ' + __('{0} ejemplo{1} guardado{1}.', st.styleCount, st.styleCount === 1 ? '' : 's') : ''}</span></span></label>${st.styleCount ? `<div class="row"><button class="btn sm" data-act="styleview">${__('Ver ejemplos')}</button><button class="btn sm danger" data-act="styleforget">${__('Olvidar mi estilo')}</button></div>` : ''}<div class="tiny muted" style="line-height:1.45">${I.lock} ${np ? __('{0} contacto{1} privado{2}: nunca se comparte{3} con Claude.', np, np === 1 ? '' : 's', np === 1 ? '' : 's', np === 1 ? '' : 'n') : __('Para que alguien no se comparta nunca con Claude, marcalo como privado al editarlo (o elegí varios en Buscar).')}</div></div>`; }
    if (owner) b += `<div class="card row"><span class="grow small">${__('Presupuesto del mes y topes por invitado')}</span><button class="btn sm" data-go="admin">${__('Administración')}</button></div>`;
  }
  if (g === 'conexiones') {
    b += adminCards('integraciones') + adminCards('atajos') + adminCards('mcp') + adminCards('links');
    if (owner) b += extResumen();
    b += peerResumen();
  }
  return shell(b, 'form');
}

// Olvidé mi contraseña: pide el mail y el servidor manda el link (o le avisa a quien administra, si no manda mails).
// La respuesta es la misma exista o no la cuenta.
function renderForgot(email = '', sent = null) {
  const body = sent
    ? `<p class="sub">${sent.mail ? __('Si hay una cuenta con ese mail, en unos minutos te llega un link para elegir una contraseña nueva. Vence en una hora; fijate también en spam.') : __('Si hay una cuenta con ese mail, le avisamos a quien administra esta Red para que te mande un link y elijas una contraseña nueva.')}</p>`
    : `<p class="sub">${__('Poné el mail con el que entrás y te mandamos un link para elegir una nueva.')}</p><form id="fforgot"><input id="fem" type="email" placeholder="${__('Tu mail')}" aria-label="${__('Tu mail')}" autocomplete="username" value="${esc(email)}" autofocus><button class="btn primary full" style="margin-top:12px">${__('Mandarme el link')}</button></form>`;
  $app.innerHTML = `<div class="login"><div class="eyebrow">Red</div><h1>${__('Olvidé mi contraseña')}</h1>${body}<button type="button" class="btn full" style="margin-top:10px;border:none;color:var(--mut)" data-act="forgotback">${__('Volver a entrar')}</button><p class="tiny muted" style="margin-top:14px;line-height:1.45">${__('Si administrás esta Red, tu contraseña es la variable APP_PASSWORD del servidor.')}</p></div>`;
}
function renderLogin() {
  S.authed = false;
  $app.innerHTML = `<div class="login"><div class="eyebrow">Red</div><h1>${__('Entrar')}</h1><p class="sub">${__('Tu red de contactos para conectar gente: quién hace qué, quién se enfría y a quién conviene presentar.')}</p><form id="flogin"><input id="em" type="email" placeholder="${__('Tu mail (solo si te invitaron)')}" autocomplete="username" aria-label="${__('Tu mail, solo si te invitaron')}" style="margin-bottom:8px"><input id="pw" type="password" placeholder="${__('Contraseña')}" aria-label="${__('Contraseña')}" autocomplete="current-password webauthn" autofocus><button class="btn primary full" style="margin-top:12px">${__('Entrar')}</button></form><div id="pkbox"></div><button type="button" class="btn full" style="margin-top:10px;border:none;color:var(--mut)" data-act="forgot">${__('Olvidé mi contraseña')}</button></div>`;
  if (passkeysOk()) fetch('/api/passkey/available').then((r) => r.json()).then((j) => { const box = document.getElementById('pkbox'); if (box && j.count) box.innerHTML = `<button class="btn full" style="margin-top:10px" data-act="pklogin">${__('Entrar con Face ID')}</button>`; }).catch(() => {});
}

// ---------------- sheets ----------------
function openSheet(html) {
  $sheet.innerHTML = `<div class="panel" role="dialog" aria-modal="true" tabindex="-1"><div class="handle"></div>${html}</div>`; $sheet.classList.remove('hidden'); cpInit($sheet);
  document.body.style.overflow = 'hidden';
  const panel = $sheet.firstElementChild; const h = panel.querySelector('h2'); if (h) { h.id = h.id || 'sheet-title'; panel.setAttribute('aria-labelledby', h.id); }
  // el foco entra a la hoja: con teclado, al primer campo; si no, a la hoja misma (así el lector de pantalla la anuncia y Tab arranca adentro)
  const f = $sheet.querySelector('input:not([type=checkbox]):not([type=date]):not([type=hidden]):not(.hidden),textarea'); if (f && matchMedia('(pointer:fine)').matches) f.focus(); else panel.focus({ preventScroll: true });
  markJobButtons();
}
function closeSheet() { if (rec && $sheet.querySelector('.mic')) rec.stop(); $sheet.classList.add('hidden'); $sheet.innerHTML = ''; document.body.style.overflow = ''; }
// Con una hoja abierta, Tab da la vuelta adentro: no se va a lo que quedó atrás
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab' || $sheet.classList.contains('hidden') || document.querySelector('.tour')) return;
  const xs = [...$sheet.querySelectorAll('a[href],button:not([disabled]),input:not([type=hidden]):not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])')].filter((x) => x.getClientRects().length); if (!xs.length) return;
  const first = xs[0], last = xs[xs.length - 1]; const inside = $sheet.contains(document.activeElement) && document.activeElement !== $sheet.firstElementChild;
  if (!inside) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
  else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
// Teclado: Esc cierra, "/" busca, "n" agrega (fuera de campos de texto)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$sheet.classList.contains('hidden')) { closeSheet(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
  if (e.key === '/') { e.preventDefault(); go('buscar'); }
  else if ((e.key === 'n' || e.key === 'N') && document.querySelector('.fab')) { e.preventDefault(); sheetFab(); }
});
// Formulario de contacto con cambios sin guardar
document.addEventListener('input', (e) => {
  if (e.target.id === 'wipe-ok') { const bt = document.querySelector('[data-act=wipego]'); if (bt) bt.disabled = e.target.value.trim().toUpperCase() !== __('BORRAR'); return; }
  if (e.target.id === 'imp-q') { S.impQ = e.target.value; S.impShow = IMP_PAGE; clearTimeout(S.impT); S.impT = setTimeout(impRefresh, 120); return; }
  if (e.target.closest('#fc')) S.dirty = true;
  // al elegir (o terminar de escribir) una ciudad que ya usaste, completar el país si está vacío
  if (/-city$/.test(e.target.id)) { const co = document.getElementById(e.target.id.replace(/city$/, 'country')); const v = norm(e.target.value); if (co && !co.value.trim() && v) { const m = S.data.contacts.find((x) => x.country && norm(x.city || '') === v); if (m) co.value = m.country; } }
  if (e.target.id === 'att-q') { const q = norm(e.target.value); document.querySelectorAll('.att-row').forEach((r) => { r.style.display = !q || r.dataset.n.includes(q) ? '' : 'none'; }); }
});
document.addEventListener('change', (e) => {
  if (e.target.classList.contains('sp-m')) return superSum();
  if (e.target.matches('.rb-n, #pf-rub')) { rubroSameHint(e.target); return; }
  if (e.target.classList.contains('imp-on')) { if (S.impBusy) { e.target.checked = !e.target.checked; return; } S.importList[+e.target.dataset.i].on = e.target.checked; impRefresh(false); return; }
  if (e.target.id === 'peer-file' && e.target.files[0]) { e.target.files[0].text().then(importPeer).catch(() => toast(__('No pude leer el archivo'))); return; }
  if (e.target.id === 'wa-file' && e.target.files.length) { Promise.all([...e.target.files].map((f) => f.text().then((t) => ({ t, name: f.name })))).then((fs) => fs.forEach((f) => waRead(f.t, f.name))).catch(() => toast(__('No pude leer el archivo'))); return; }
  if (e.target.classList.contains('wa-on') && S.wa) { const x = S.wa.list.find((y) => y.id === +e.target.dataset.id); if (x) x.on = e.target.checked; const el = document.getElementById('wa-res'); if (el) el.innerHTML = waResult(); return; }
  if (e.target.id === 'imp-file' && e.target.files[0]) { const f = e.target.files[0]; e.target.value = ''; // así se puede volver a elegir el mismo archivo
    if (S.impBusy) return toast(__('Esperá a que termine la importación'));
    f.arrayBuffer().then((buf) => K.parseContactsFile(f.name, buf)).then((r) => setImport(r.contacts, { linkedin: r.linkedin, zip: r.zip })).catch((er) => toast(er && er.message === 'zip-method' ? __('Este navegador no abre ese .zip: descomprimilo y subí el Connections.csv de adentro') : __('No pude leer el archivo'))); return; }
  if (e.target.classList.contains('photo-in') || e.target.id === 'photo-in') { const f = e.target.files[0]; e.target.value = ''; closeSheet(); processPhoto(f); return; }
  if (e.target.id === 'restore-file' && e.target.files[0]) { const f = e.target.files[0]; e.target.value = ''; f.text().then((t) => doRestore(JSON.parse(t), __('del archivo'))).catch((err) => toast(err instanceof SyntaxError ? __('Ese archivo no es un backup válido') : err.message)); return; }
  if (e.target.id === 'so') { S.searchO = e.target.value; drawResults(); }
  if (e.target.id === 'rel-b') { const n = cpVal('rel-b').length; const b = document.getElementById('rel-ok'); if (b) { b.disabled = !n; b.textContent = n > 1 ? __('Agregar {0} vínculos', n) : __('Agregar'); } }

  if (e.target.classList.contains('m-t')) { const m = K.METHODS[e.target.value]; const inp = e.target.parentNode.querySelector('.m-v'); inp.placeholder = m.ph; inp.type = m.input === 'email' ? 'email' : 'text'; inp.inputMode = m.input === 'tel' ? 'tel' : m.input === 'email' ? 'email' : m.input === 'url' ? 'url' : 'text'; S.dirty = true; }
});
window.addEventListener('beforeunload', (e) => { if (S.dirty) e.preventDefault(); });
$sheet.addEventListener('click', (e) => { if (e.target === $sheet) closeSheet(); });
// ---------------- sugerencias de rubro al escribir ----------------
// En los campos de rubro ([data-rubsug]): los que ya usás y unos genéricos, sin importar tildes ni mayúsculas ("musi" →
// "Música"). Reemplaza al <datalist>, que distingue tildes y en el celular casi no se ve. Flota sobre la hoja (fixed).
const RS = { el: null, inp: null, hi: -1, list: [] };
function rsClose() { if (RS.el) RS.el.remove(); if (RS.inp) RS.inp.setAttribute('aria-expanded', 'false'); RS.el = null; RS.inp = null; RS.hi = -1; RS.list = []; }
function rsDraw(inp) {
  const list = K.rubroSuggest(inp.value, rubroStats(), { limit: 7 });
  if (!list.length) return rsClose();
  if (RS.inp !== inp) { rsClose(); RS.inp = inp; }
  if (!RS.el) { RS.el = document.createElement('div'); RS.el.className = 'rs-list'; RS.el.id = 'rs-list'; RS.el.setAttribute('role', 'listbox'); document.body.appendChild(RS.el); }
  RS.list = list; RS.hi = Math.min(RS.hi, list.length - 1);
  RS.el.innerHTML = list.map((x, i) => `<button type="button" tabindex="-1" class="cp-item${i === RS.hi ? ' hi' : ''}" role="option" id="rs-${i}" aria-selected="${i === RS.hi}" data-i="${i}"><span class="grow"><span class="cp-n">${esc(x.name)}</span></span><span class="tiny muted">${x.mine ? __('{0} contacto{1}', x.n, x.n === 1 ? '' : 's') : __('sugerido')}</span></button>`).join('');
  inp.setAttribute('aria-expanded', 'true'); inp.setAttribute('aria-controls', 'rs-list');
  if (RS.hi >= 0) inp.setAttribute('aria-activedescendant', 'rs-' + RS.hi); else inp.removeAttribute('aria-activedescendant');
  rsPlace();
}
// debajo del campo; si no entra (el teclado del celular tapa la mitad de abajo), arriba
function rsPlace() {
  if (!RS.el || !RS.inp) return; const r = RS.inp.getBoundingClientRect(); if (!RS.inp.isConnected || !r.width) return rsClose();
  const vh = window.visualViewport ? window.visualViewport.height : innerHeight; const w = Math.min(Math.max(r.width, 220), innerWidth - 16); const h = RS.el.offsetHeight;
  const below = r.bottom + 4 + h <= vh || r.top - 4 - h < 0;
  Object.assign(RS.el.style, { left: Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px', width: w + 'px', top: (below ? r.bottom + 4 : r.top - 4 - h) + 'px' });
}
function rsPick(i) {
  const x = RS.list[i]; const inp = RS.inp; if (!x || !inp) return;
  inp.value = x.name; if (inp.closest('#fc')) S.dirty = true; rsClose(); if (inp.id === 'sp-name') superSum();
  const h = (inp.closest('.rub-row') || inp).nextElementSibling; if (h?.classList.contains('rb-hint')) h.remove(); // eligió uno que ya existe
}
document.addEventListener('input', (e) => { if (e.target.matches?.('[data-rubsug]')) { RS.hi = -1; rsDraw(e.target); if (e.target.id === 'sp-name') superSum(); } });
document.addEventListener('keydown', (e) => {
  if (!RS.el || e.target !== RS.inp) return; const n = RS.list.length;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); RS.hi = e.key === 'ArrowDown' ? (RS.hi + 1) % n : RS.hi <= 0 ? n - 1 : RS.hi - 1; rsDraw(e.target); }
  else if (e.key === 'Enter' && RS.hi >= 0) { e.preventDefault(); e.stopPropagation(); rsPick(RS.hi); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); rsClose(); } // cierra la lista, no la hoja
  else if (e.key === 'Tab') rsClose();
}, true);
document.addEventListener('pointerdown', (e) => { const b = e.target.closest?.('.rs-list .cp-item'); if (b) { e.preventDefault(); rsPick(+b.dataset.i); } }, true); // sin perder el foco del campo
document.addEventListener('focusout', (e) => { if (e.target === RS.inp) setTimeout(() => { if (RS.inp && document.activeElement !== RS.inp) rsClose(); }, 120); });
window.addEventListener('scroll', rsPlace, true); window.addEventListener('resize', rsPlace); window.visualViewport?.addEventListener('resize', rsPlace);
// ---------------- selector de contactos ----------------
// Reemplaza a los <select> de personas, que con una red grande no se pueden usar: se busca escribiendo (nombre, rubro,
// ciudad o lista), muestra sugeridos, no ofrece a quien no corresponde (ej: a los que ya conoce) y deja sumar a alguien
// nuevo sin salir. El valor queda en <input type=hidden id=…>: "" o un id (varios separados por coma si es múltiple).
const CP = {};
function cpick(id, { multi = false, value = [], exclude = [], none = '', suggest = null, create = false, open = false, placeholder = '', label = '' } = {}) {
  const sel = [].concat(value || []).map(Number).filter((x) => C(x));
  CP[id] = { multi, exclude: new Set(exclude.map(Number)), none, suggest, create, open, hi: 0 };
  return `<div class="cpick${open ? ' open keep' : ''}" data-cp="${id}"><input type="hidden" id="${id}" value="${sel.join(',')}"><div class="cp-sel"></div><input class="cp-q" id="${id}-q" type="search" autocomplete="off" enterkeyhint="done" role="combobox" aria-expanded="${open}" aria-controls="${id}-list" aria-label="${esc(label || __('Buscar persona'))}" placeholder="${esc(placeholder || (multi ? __('Buscá por nombre, rubro o ciudad') : __('Buscar por nombre, rubro o ciudad')))}"><div class="cp-list" id="${id}-list" role="listbox"></div></div>`;
}
const cpVal = (id) => (document.getElementById(id)?.value || '').split(',').map(Number).filter(Boolean);
const cpHay = (c) => norm([c.name, jobsOf(c).map((r) => (r.name || '') + ' ' + (r.role || '')).join(' '), c.city, c.country, (c.tags || []).join(' ')].join(' '));
function cpDraw(box) {
  const id = box.dataset.cp; const st = CP[id]; if (!st) return;
  const hid = document.getElementById(id); const sel = cpVal(id); const qi = box.querySelector('.cp-q'); const q = norm(qi.value).trim();
  box.querySelector('.cp-sel').innerHTML = sel.map((x) => `<span class="cp-chip">${av(C(x), 'sm')}<span>${esc(C(x).name)}</span><button type="button" data-act="cpdel" data-cp="${id}" data-id="${x}" aria-label="${__('Quitar a {0}', esc(C(x).name))}">${I.x}</button></span>`).join('');
  const single = !st.multi && sel.length; qi.classList.toggle('hidden', !!single); if (single) box.classList.remove('open');
  if (st.none && !st.multi) qi.placeholder = __('{0} · escribí para elegir a alguien', st.none);
  const pool = S.data.contacts.filter((c) => !st.exclude.has(c.id) && !sel.includes(c.id));
  let list, head = '';
  if (q) {
    const ws = q.split(/\s+/);
    const rank = (c) => { const n = norm(c.name); return n.startsWith(q) ? 0 : n.split(/\s+/).some((w) => w.startsWith(ws[0])) ? 1 : 2; };
    list = pool.filter((c) => { const h = cpHay(c); return ws.every((w) => h.includes(w)); }).sort((a, b) => rank(a) - rank(b) || (b.closeness || 2) - (a.closeness || 2) || a.name.localeCompare(b.name)).slice(0, 8);
  } else {
    const sug = (st.suggest || []).map(C).filter((c) => c && pool.includes(c));
    list = (sug.length ? sug : pool.slice().sort((a, b) => (b.closeness || 2) - (a.closeness || 2) || (lastContact(b.id) || '').localeCompare(lastContact(a.id) || '') || a.name.localeCompare(b.name))).slice(0, 6);
    head = sug.length ? __('Sugeridos') : pool.length > 6 ? __('Más cercanos · escribí para buscar') : '';
  }
  const items = list.map((c) => ({ act: 'cppick', id: c.id, html: `${av(c, 'sm')}<span class="grow"><span class="cp-n">${esc(c.name)}</span>${[rubrosOf(c)[0]?.name, c.city || c.country].filter(Boolean).length ? `<span class="tiny muted">${esc([rubrosOf(c)[0]?.name, c.city || c.country].filter(Boolean).join(' · '))}</span>` : ''}</span>` }));
  const raw = qi.value.trim();
  if (st.create && raw && !S.data.contacts.some((c) => norm(c.name) === norm(raw))) items.push({ act: 'cpnew', id: '', html: `<span class="av sm cp-plus">${I.plus}</span><span class="grow"><span>${__('Agregar a <b>{0}</b> como contacto nuevo', esc(raw))}</span></span>` });
  st.hi = Math.min(st.hi, Math.max(0, items.length - 1));
  box.querySelector('.cp-list').innerHTML = (head ? `<div class="cp-head">${head}</div>` : '') + (items.length ? items.map((x, i) => `<button type="button" class="cp-item${i === st.hi ? ' hi' : ''}" role="option" aria-selected="${i === st.hi}" data-act="${x.act}" data-cp="${id}" data-id="${x.id}">${x.html}</button>`).join('') : `<div class="cp-empty">${q ? __('Nadie con “{0}”', esc(raw)) : st.multi && sel.length ? __('No queda nadie más para elegir') : __('No hay a quién elegir')}</div>`);
  qi.setAttribute('aria-expanded', box.classList.contains('open'));
  hid.dispatchEvent(new Event('change', { bubbles: true }));
}
const cpInit = (root = document) => root.querySelectorAll('.cpick').forEach(cpDraw);
function cpSet(id, ids, focus = true) {
  const box = document.querySelector(`.cpick[data-cp="${id}"]`); if (!box) return; const st = CP[id];
  document.getElementById(id).value = (st.multi ? [...new Set(ids)] : ids.slice(-1)).join(',');
  const qi = box.querySelector('.cp-q'); qi.value = ''; st.hi = 0;
  if (box.closest('#fc')) S.dirty = true;
  cpDraw(box); if (focus && st.multi && matchMedia('(pointer:fine)').matches) qi.focus();
}
document.addEventListener('focusin', (e) => { const b = e.target.closest?.('.cpick'); if (b && e.target.classList.contains('cp-q')) { b.classList.add('open'); cpDraw(b); } });
// Al salir del buscador (por ejemplo, a escribir en otro campo) la lista se cierra sola: si quedara abierta, el próximo toque
// la cerraría y correría todo para arriba, y el toque caería en otro lado. Con un margen, para no perder el toque en un resultado.
document.addEventListener('focusout', (e) => { const b = e.target.closest?.('.cpick'); if (!b || !e.target.classList.contains('cp-q') || b.classList.contains('keep')) return;
  setTimeout(() => { if (!b.contains(document.activeElement) && b.classList.contains('open')) { b.classList.remove('open'); e.target.setAttribute('aria-expanded', 'false'); } }, 200); });
document.addEventListener('pointerdown', (e) => { document.querySelectorAll('.cpick.open:not(.keep)').forEach((b) => { if (!b.contains(e.target)) { b.classList.remove('open'); b.querySelector('.cp-q')?.setAttribute('aria-expanded', 'false'); } }); });
document.addEventListener('input', (e) => { if (e.target.classList?.contains('cp-q')) { const b = e.target.closest('.cpick'); CP[b.dataset.cp].hi = 0; b.classList.add('open'); cpDraw(b); } });
document.addEventListener('keydown', (e) => {
  if (!e.target.classList?.contains('cp-q')) return;
  const b = e.target.closest('.cpick'); const st = CP[b.dataset.cp]; const n = b.querySelectorAll('.cp-item').length;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); b.classList.add('open'); st.hi = n ? (st.hi + (e.key === 'ArrowDown' ? 1 : -1) + n) % n : 0; cpDraw(b); b.querySelector('.cp-item.hi')?.scrollIntoView({ block: 'nearest' }); }
  else if (e.key === 'Enter') { e.preventDefault(); b.querySelector('.cp-item.hi')?.click(); }
  else if (e.key === 'Escape' && (e.target.value || b.classList.contains('open'))) { e.stopPropagation(); e.target.value = ''; if (!b.classList.contains('keep')) b.classList.remove('open'); cpDraw(b); }
  else if (e.key === 'Backspace' && !e.target.value && st.multi) { const v = cpVal(b.dataset.cp); if (v.length) cpSet(b.dataset.cp, v.slice(0, -1)); }
});
// A quién es probable que conozca alguien: con quién estuvo en encuentros, quién se lo presentó y a quién presentó, mismo rubro y ciudad
function relSuggest(id) {
  const c = C(id); if (!c) return [];
  const sc = new Map(); const add = (x, v) => { if (x && +x !== +id) sc.set(+x, (sc.get(+x) || 0) + v); };
  S.data.interactions.forEach((i) => { const ids = i.contactIds || []; if (ids.includes(+id)) ids.forEach((x) => add(x, 3)); });
  add(c.introducedBy, 4); S.data.contacts.forEach((x) => { if (+x.introducedBy === +id) add(x.id, 4); if (c.introducedBy && +x.introducedBy === +c.introducedBy) add(x.id, 1); });
  const rub = new Set(rubrosOf(c).map((r) => norm(r.name)));
  S.data.contacts.forEach((x) => { if (rubrosOf(x).some((r) => rub.has(norm(r.name)))) add(x.id, 1.5); if (K.samePlace(c, x) === 'city') add(x.id, 1); });
  return [...sc.entries()].sort((a, b) => b[1] - a[1] || (C(b[0])?.closeness || 2) - (C(a[0])?.closeness || 2)).map((x) => x[0]).slice(0, 6);
}
// Quiénes suelen presentarte gente (para "Te lo presentó")
const introducerSuggest = (excl) => S.data.contacts.filter((x) => x.id !== excl).map((x) => ({ id: x.id, n: S.data.contacts.filter((y) => +y.introducedBy === x.id).length, c: x.closeness || 2 })).filter((x) => x.n || x.c >= 4).sort((a, b) => b.n - a.n || b.c - a.c).map((x) => x.id).slice(0, 6);


// ---------------- CONTACTO POR VOZ ----------------
// "Conocí a Juan Pérez, es abogado societario, me lo presentó Ana, su WhatsApp es…": Claude arma la ficha y se guarda sola
function sheetVoiceContact(mic = false) {
  openSheet(`<h2>${mic ? __('Contacto por voz') : __('Nuevo contacto')}</h2><div class="small muted" style="margin-bottom:8px">${__('Dictá o escribí a quién conociste: nombre, a qué se dedica, qué hace, dónde vive, quién te lo presentó, su número o mail. Claude arma la ficha y la guarda.')}</div>
  <textarea id="vc-text" style="min-height:110px" placeholder="${__('Ej: Conocí a Juan Pérez en el cumple de Ana. Es abogado societario en un estudio, ayuda a startups a armar sociedades. Vive en Palermo. Su WhatsApp es 11 5555 1234 y su mail juan@estudio.com')}" aria-label="${__('Qué sabés de la persona')}">${esc(S.vcText || '')}</textarea>
  <div class="row" style="margin-top:8px"><button type="button" class="btn mic" id="vc-mic" data-act="vcmic">${I.mic}<span>${__('Dictar')}</span></button><button type="button" class="btn primary grow" data-act="vcgo">${__('Cargar contacto')}</button></div>
  <div class="row" style="margin-top:8px"><button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="button" class="btn grow" data-act="s-newcontact">${__('Ficha a mano')}</button></div>`);
  if (mic && (window.SpeechRecognition || window.webkitSpeechRecognition)) toggleMic(document.getElementById('vc-mic'), document.getElementById('vc-text'));
  else setTimeout(() => document.getElementById('vc-text')?.focus(), 50);
}
async function saveVoiceContact(obj, open = true) {
  const r = await save('contact', obj); S.data.contacts.push(r); S.vcText = '';
  if (r.introducedBy && C(r.introducedBy)) await ensureRelation(r.id, +r.introducedBy, 'presentado');
  if (!open) { if (route()[0] !== 'contacto') render(); toast(__('Cargué a {0}', r.name), { label: __('Ver'), fn: () => go('contacto/' + r.id) }); return; } // te fuiste a otra cosa: no te saco de ahí
  go('contacto/' + r.id);
  toast(__('Cargué a {0}', r.name), { label: __('Deshacer'), fn: async () => { await api('DELETE', `/api/contact/${r.id}?hard=1`); await reload(); go('hoy'); toast(__('Listo, no quedó cargado')); } });
}
// Lo dictado parece ser alguien que ya tenés: sumar los datos o crear igual
function sheetVoiceDup(obj, old, why) {
  S.vcPending = { obj, old: old.id };
  const bits = [obj.rubros.map((r) => r.name + (r.role ? ' · ' + r.role : '')).join(', '), obj.canHelp, K.placeOf(obj), K.methodsOf(obj).map((m) => m.value).join(', ')].filter(Boolean);
  openSheet(`<h2>${__('¿Es {0}?', esc(old.name))}</h2><div class="small muted">${__('Ya tenés a <b>{0}</b> ({1}).', esc(old.name), esc(why))}</div>
  <div class="card small" style="margin:10px 0;color:var(--tx2);line-height:1.45"><b style="color:var(--tx)">${esc(obj.name)}</b>${bits.length ? '<br>' + esc(bits.join(' · ')) : ''}</div>
  <div class="col"><button class="btn primary full" data-act="vcmerge">${__('Sumar los datos a {0}', esc(firstName(old.name)))}</button><button class="btn full" data-act="vcnew">${__('Es otra persona: crearla')}</button><button class="btn full" data-act="close">${__('Cancelar')}</button></div>`);
}
async function voiceContactReady(r, x) {
  const obj = K.voiceContact(r, today());
  if (!obj.name) { S.vcText = x.t; toast(__('No entendí el nombre: decilo de nuevo')); sheetVoiceContact(); return; }
  const old = (r.existingId && C(r.existingId)) || null; const dup = old ? [obj, old, __('Claude cree que es la misma persona')] : K.findDuplicates(S.data.contacts, [obj])[0];
  if (dup) { const open = () => sheetVoiceDup(obj, dup[1], dup[2]); if ($sheet.classList.contains('hidden') || document.getElementById('vc-text')) open(); else toast(__('¿{0} es alguien que ya tenés?', obj.name), { label: __('Revisar'), fn: open }); return; }
  const waiting = !!document.getElementById('vc-text'); if (waiting) closeSheet();
  await saveVoiceContact(obj, waiting);
}

function sheetFab() {
  const t = (act, ic, l, extra = '') => `<button class="card clickable add-tile" data-act="${act}"${extra}>${ic}<span>${l}</span></button>`;
  const grp = (title, tiles) => `<div class="section" style="margin:14px 0 8px">${title}</div><div class="add-grid">${tiles.filter(Boolean).join('')}</div>`;
  openSheet(`<h2>${__('Agregar')}</h2>
  ${grp(__('Personas'), [t('s-newcontact', I.plus, __('Contacto')), `<button class="card clickable add-tile" data-go="importar">${I.download}<span>${__('Importar agenda')}</span></button>`, t('meet', I.qr, __('Mi QR')), S.ai && t('vcontact', I.mic, __('Contacto por voz'), ' data-mic="1"'), S.ai && `<label class="card clickable add-tile">${I.camera}<span>${__('Foto de tarjeta')}</span><input type="file" accept="image/*" class="hidden photo-in"></label>`])}
  ${grp(__('Registrar'), [t('s-encuentro', I.today, S.ai ? __('Encuentro (con voz)') : __('Encuentro')), t('newtask', I.check, __('Pendiente'))])}
  ${S.ai ? grp('Claude', [t('s-copiloto', I.spark, __('Copiloto'))]) : ''}
  ${grp(__('Conectar'), [t('newreq', I.con, __('Pedido')), t('newtrip', I.pin, __('Viaje')), t('newgathering', I.red, __('Evento')), t('newidea', I.idea, __('Idea'))])}
  <button class="btn full" style="margin-top:14px" data-act="close">${__('Cancelar')}</button>`);
}
function sheetReq(need = '') {
  openSheet(`<h2>${__('Nuevo pedido')}</h2><form id="freq"><label for="r-from-q">${__('¿Quién lo necesita?')}</label>${cpick('r-from', { none: __('Vos'), label: __('Quién lo necesita') })}
  <label for="r-need">${__('¿Qué necesita?')}</label><input id="r-need" required placeholder="${__('Ej: pediatra en Núñez, contador que sepa cripto…')}" value="${esc(need)}">
  <div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow">${__('Guardar')}</button></div></form>`);
}
function sheetIdea(id) {
  const i = id ? S.data.ideas.find((x) => x.id === id) : { needs: [] };
  openSheet(`<h2>${id ? __('Editar idea') : __('Nueva idea')}</h2><form id="fidea" data-id="${id || ''}"><label for="i-t">${__('Idea')}</label><input id="i-t" required value="${esc(i.title || '')}" placeholder="${__('Ej: Omakase de 13 cubiertos')}">
  <label for="i-needs">${__('Qué hace falta (separado por comas)')}</label><input id="i-needs" value="${esc((i.needs || []).map((n) => n.label).join(', '))}" placeholder="${__('Ej: inversor, arquitecto, proveedor de pescado')}">
  <label for="i-from-q">${__('¿Te la pasó alguien?')}</label>${cpick('i-from', { value: i.fromId, none: __('Es mía'), label: __('Quién te pasó la idea') })}
  <label for="i-notes">${__('Notas')}</label><textarea id="i-notes" style="min-height:60px">${esc(i.notes || '')}</textarea>
  <div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow">${__('Guardar')}</button></div></form>`);
}
function sheetRel(id) {
  const known = [...(adjacency().get(+id) || [])];
  openSheet(`<h2>${__('¿A quién conoce {0}?', esc(firstName(cname(id))))}</h2><div class="small muted" style="margin:-4px 0 10px">${__('Elegí una o varias personas.{0}', known.length ? (' ' + __('Las {0}.', known.length === 1 ? __('que ya conoce no aparecen') : known.length + (' ' + __('que ya conoce no aparecen')))) : '')}</div>
  <form id="frel" data-id="${id}">${cpick('rel-b', { multi: true, exclude: [+id, ...known], suggest: relSuggest(id), create: true, open: true, label: __('A quién conoce') })}
  <div class="row sheet-actions"><button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow" id="rel-ok" disabled>${__('Agregar')}</button></div></form>`);
}
function sheetFavor(id) {
  openSheet(`<h2>${__('Favor con {0}', esc(firstName(cname(id))))}</h2><form id="ffav" data-id="${id}"><div class="seg" style="grid-template-columns:1fr 1fr" id="fav-dir"><button type="button" class="on" data-act="pickdir" data-v="di">${__('Le di')}</button><button type="button" data-act="pickdir" data-v="recibi">${__('Me dio')}</button></div>
  <label for="fav-d">${__('Qué')}</label><input id="fav-d" required placeholder="${__('Ej: me pasó el contacto del arquitecto')}"><label for="fav-date">${__('Cuándo')}</label><input id="fav-date" type="date" value="${today()}">
  <div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow">${__('Guardar')}</button></div></form>`);
}
// Por qué le conviene a x conocer a y, dicho para x: "Beto busca contactos en bancos, que es lo tuyo". El motivo de una
// sugerencia habla de los dos en tercera persona ("Ana ofrece…, que Beto busca"), y así le llegaba a Ana. Si el motivo
// lo escribió alguien (vos, Claude, un pedido) y no nombra a quien lo recibe, queda como está.
function introWhy(x, y, why0) {
  const w = String(why0 || '').trim().replace(/\.$/, '');
  if (w && !norm(w).includes(norm(firstName(x.name)))) return w;
  const m = K.matchPair(T(x), T(y), wordWeight, 'amplia'); const list = (txt, ts) => words(txt, new Set(ts)).join(', ');
  if (m.ab.length) return __('{0} busca {1}, que es lo tuyo', firstName(y.name), list(offersText(x), m.ab));
  if (m.ba.length) return __('{0} tiene {1}, que vos buscás', firstName(y.name), list(offersText(y), m.ba));
  if (m.bi.length) return __('{0} puede ayudarte con {1}, que te interesa', firstName(y.name), list(offersText(y), m.bi));
  if (m.shared.length) return __('a los dos les interesa {0}', list(interestsText(x), m.shared));
  return '';
}
function sheetIntro(d) {
  // si la intro ya existe, usar su orden: los botones de cada lado (preguntado, sí/no, link) van a esa persona
  const ex = introFor(+d.a, +d.b); if (ex && +ex.a !== +d.a) d = { ...d, a: ex.a, b: ex.b };
  const a = C(+d.a), b = C(+d.b); if (!a || !b) return;
  // si el panel ya está abierto para este par, se conservan los mensajes que editaste
  const prev = S.introCtx; const keep = {};
  if (prev && pairKey(prev.a, prev.b) === pairKey(a.id, b.id) && !$sheet.classList.contains('hidden')) ['ia-a', 'ia-b', 'ia-g'].forEach((k) => { const el = document.getElementById(k); if (el) keep[k] = el.value; });
  S.introCtx = { a: a.id, b: b.id, t: d.t || 'negocio', why: d.why || '', req: d.req || '' };
  const i = introFor(a.id, b.id); const why = d.why ? ` (${String(d.why).replace(/\.$/, '')})` : '';
  const whyFor = (x, y) => { const w = introWhy(x, y, d.why); return w ? ` (${w})` : ''; };
  const link = (side) => { const o = i?.optin?.[side]; return o?.token && !o.answer ? __('\n\nSi te copa, decime acá con un toque: {0}/si/{1}', location.origin, o.token) : ''; };
  const msg = (x, y) => __('Hola {0}! Te quiero presentar a {1}{2}. Creo que les puede servir conocerse. ¿Te parece si los conecto?{3}', firstName(x.name), y.name, whyFor(x, y), link(x.id === a.id ? 'a' : 'b'));
  const optin = (side) => { const o = i?.optin?.[side];
    if (o?.answer) return `<div class="tiny" style="margin-top:4px;color:${o.answer === 'si' ? 'var(--green)' : 'var(--red)'}">${__('Respondió por el link: {0}{1}', o.answer === 'si' ? __('sí') : __('no'), o.note ? ` · "${esc(o.note)}"` : '')}</div>`;
    if (o?.token) return `<div class="tiny muted" style="margin-top:4px">${__('El link para responder va en el mensaje. Te aviso cuando conteste.')}</div>`;
    return `<button class="btn sm" style="margin-top:6px" data-act="optinlink" data-side="${side}">${__('+ Link para que responda sí o no')}</button>`; };
  const both = i && i.aOk && i.bOk; const no = i && (i.aOk === false || i.bOk === false);
  openSheet(`<h2>${esc(a.name)} × ${esc(b.name)}</h2><p class="sub">${__('Doble opt-in: primero preguntale a cada uno si quiere. La app te recuerda si alguno no contesta.')}</p>
  ${introStepper(i, a, b)}
  <label for="ia-a">${__('Para {0}', esc(firstName(a.name)))}</label><textarea id="ia-a" style="min-height:70px">${esc(msg(a, b))}</textarea><div class="row" style="margin-top:6px"><button class="btn sm" data-act="wa" data-c="${a.id}" data-src="ia-a" data-mark="a">${__('Enviar por WhatsApp')}</button><button class="btn sm" data-act="introasked" data-side="a">${__('Ya le pregunté')}</button></div>${optin('a')}
  <label for="ia-b">${__('Para {0}', esc(firstName(b.name)))}</label><textarea id="ia-b" style="min-height:70px">${esc(msg(b, a))}</textarea><div class="row" style="margin-top:6px"><button class="btn sm" data-act="wa" data-c="${b.id}" data-src="ia-b" data-mark="b">${__('Enviar por WhatsApp')}</button><button class="btn sm" data-act="introasked" data-side="b">${__('Ya le pregunté')}</button></div>${optin('b')}
  ${[b, a].filter((x) => K.methodsOf(x).length).length ? `<div class="row" style="margin-top:10px;flex-wrap:wrap">${[[b, a], [a, b]].filter(([x]) => K.methodsOf(x).length).map(([x, y]) => `<button class="btn sm" data-act="vcard" data-id="${x.id}">${__('Pasarle a {0} el contacto de {1}', esc(firstName(y.name)), esc(firstName(x.name)))}</button>`).join('')}</div><div class="tiny muted" style="margin-top:4px">${__('Se comparte como tarjeta de contacto (nombre, rubro y medios), sin tus notas.')}</div>` : ''}
  <label for="ia-g">${__('Para el grupo (cuando los dos digan que sí)')}</label><textarea id="ia-g" style="min-height:60px">${esc(__('{0}, te presento a {1}. {2}, {3}.{4} ¡Los dejo charlar!', firstName(a.name), b.name, firstName(b.name), a.name, (why ? (' ' + __('Los conecto')) + why + '.' : '') + [a, b].filter((x) => x.contactPref).map((x) => ' ' + __('A {0} le queda mejor que le escriban por {1}.', firstName(x.name), x.contactPref)).join('')))}</textarea><button class="btn sm" style="margin-top:6px" data-act="wa" data-c="" data-src="ia-g">${__('Copiar / compartir')}</button>
  <div class="col" style="margin-top:14px">${S.ai && !a.private && !b.private ? `<button class="btn full" data-act="introai" data-a="${a.id}" data-b="${b.id}" data-why="${esc(d.why || '')}">${__('{0} Redactar con Claude', I.spark)}</button>` : ''}
  <button class="btn ${both ? 'primary' : ''} full" data-act="introsave" data-a="${a.id}" data-b="${b.id}" data-t="${esc(d.t || 'negocio')}" data-why="${esc(d.why || '')}" data-req="${esc(d.req || '')}">${both ? __('Los presenté') : __('Ya los presenté')}</button>${no ? `<button class="btn danger full" data-act="introarchive">${__('Alguno no quiso: archivar')}</button>` : ''}<button class="btn full" data-act="close">${__('Cerrar')}</button></div>`);
  ['ia-a', 'ia-b'].forEach((k) => { if (!(k in keep)) draftMark(k, document.getElementById(k)?.value || '', false); });
  Object.entries(keep).forEach(([k, v]) => { const el = document.getElementById(k); if (el) el.value = v; });
  const dr = S.drafts['ia:' + pairKey(a.id, b.id)]; if (dr) { delete S.drafts['ia:' + pairKey(a.id, b.id)]; fillIntro(dr); }
}

// Excusa para retomar contacto: plantilla al instante, Claude la mejora si está disponible
function reconnectTemplate(c) {
  const fn = firstName(c.name);
  const last = S.data.interactions.filter((i) => (i.contactIds || []).includes(c.id)).sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0];
  const bd = K.upcomingBirthdays([c], today(), 7)[0];
  const helper = c.seeks ? whoSolves(c.seeks, c.id)[0] : null;
  if (bd) return [bd.inDays === 0 ? __('Hoy es su cumpleaños.') : __('Cumple en {0} días.', bd.inDays), bd.inDays === 0 ? __('¡Feliz cumple, {0}! Que sea un gran año. ¿Cuándo nos vemos para festejar?', fn) : __('Hola {0}! Se viene tu cumple, ¿cómo andás? Tenemos que vernos.', fn)];
  const ev = (c.events || []).filter((e) => e.at && daysSince(e.at) <= 45).slice(-1)[0];
  if (ev) return [__('Novedad: {0}.', ev.text), __('Hola {0}! Me enteré: {1}. ¡Qué bueno! Contame cómo va, me encantaría ponernos al día.', fn, ev.text.charAt(0).toLowerCase() + ev.text.slice(1))];
  if (helper) return [__('Busca {0} y {1} lo puede ayudar.', c.seeks, helper.c.name), __('Hola {0}! Me acordé de vos: ¿seguís buscando {1}? Conozco a {2}, que te puede servir. Si querés los conecto.', fn, c.seeks, helper.c.name)];
  if (last?.pending) return [__('Quedó algo pendiente la última vez.'), __('Hola {0}! ¿Cómo quedó lo de {1}? Me quedé pensando. ¿Un café esta semana?', fn, last.pending)];
  if (c.seeks) return [__('Busca {0}.', c.seeks), __('Hola {0}! ¿Cómo va lo de {1}? Contame si te puedo dar una mano con algo.', fn, c.seeks)];
  return [__('Hace rato que no hablan.'), __('Hola {0}! Hace mil que no hablamos, ¿cómo andás? ¿Un café la semana que viene?', fn)];
}
// Cada cuánto hablar con alguien: opciones rápidas, el ritmo que se ve en el historial y la opción de no recibir avisos
function sheetCadence(c) {
  if (!c) return; const own = K.cadenceDays(c.cadence); const def = K.cadenceOf({ closeness: c.closeness }, S.data.settings?.cadences); const fn = esc(firstName(c.name));
  const sug = K.suggestCadence(S.data.interactions.filter((i) => (i.contactIds || []).includes(c.id)).map((i) => i.date));
  const opt = (v, t, sub, on) => `<button class="btn full opt" data-act="cadset" data-id="${c.id}" data-v="${v}"${on ? ' aria-current="true" style="border-color:var(--teal)"' : ''}><b>${on ? '✓ ' : ''}${t}</b>${sub ? `<span class="tiny muted">${sub}</span>` : ''}</button>`;
  openSheet(`<h2>${__('Cada cuánto hablar con {0}', fn)}</h2><p class="sub">${__('Si pasa ese tiempo sin un encuentro registrado, aparece entre los que se enfrían y en Hoy.')}</p>
  ${sug && sug.days !== cadence(c) ? `<div class="card col" style="border-color:var(--amber)"><div class="small" style="line-height:1.45">${__('Por lo que registraste, se hablan más o menos <b>cada {0} días</b> ({1} encuentros).', sug.median, sug.count)}</div><button class="btn sm" data-act="cadset" data-id="${c.id}" data-v="${sug.days}">${__('Usar "{0}"', K.cadenceLabel(sug.days))}</button></div>` : ''}
  <div class="col">${opt(0, __('Según su cercanía'), `${CLOSE[(c.closeness || 2) - 1]}: ${K.cadenceLabel(def)}`, !own && !c.quiet)}${K.CADENCE_PRESETS.map(([n, l]) => opt(n, l, '', own === n && !c.quiet)).join('')}</div>
  <form id="fcad" data-id="${c.id}" class="row" style="margin-top:10px;align-items:flex-end"><div class="grow"><label for="cad-n">${__('Otro: cada cuántos días')}</label><input id="cad-n" type="number" inputmode="numeric" min="1" max="3650" placeholder="45" value="${own && !K.CADENCE_PRESETS.some((x) => x[0] === own) ? own : ''}"></div><button type="submit" class="btn">${__('Guardar')}</button></form>
  <button class="btn full" style="margin-top:14px" data-act="cadquiet" data-id="${c.id}">${c.quiet ? __('Volver a avisarme por {0}', fn) : __('No avisarme por {0}', fn)}</button>
  <button class="btn full" style="margin-top:8px" data-act="close">${__('Cancelar')}</button>`);
}
// Pedirle a un invitado, desde la app, que te presente a alguien de su red. Le llega a quién es (es su contacto) aunque
// no comparta nombres con vos; vos te enterás del nombre cuando la intro se hace.
function sheetExtAsk(peer, d) {
  const f = firstName(peer.from);
  openSheet(`<h2>${__('Pedirle a {0} que te presente', esc(f))}</h2><p class="sub">${esc(d.n)}${d.anon ? `<br><span class="tiny">${__('{0} no comparte nombres: en la app le llega a quién te referís.', esc(f))}</span>` : ''}</p>
  <label for="xa-why">${__('Para qué (lo ven {0} y la persona)', esc(f))}</label><textarea id="xa-why" style="min-height:70px" placeholder="${__('Ej: estoy armando un local y necesito alguien que sepa de habilitaciones')}"></textarea>
  <div class="col" style="margin-top:10px"><button class="btn primary full" data-act="extaskgo" data-member="${peer.member}" data-pk="${esc(d.pk)}" data-n="${esc(d.n)}" data-to="${esc(peer.from)}">${__('Pedírselo en Red')}</button>
  <button class="btn full" data-act="peerwa" data-peer="${peer.id}" data-n="${esc(d.n)}"${d.anon ? ' data-anon="1"' : ''}>${__('Mejor por WhatsApp')}</button><button class="btn full" data-act="close">${__('Cancelar')}</button></div>`);
}
// ---------- ¿lo mandaste? y cómo escribís ----------
// La app arma el mensaje y abre WhatsApp, pero no se entera de si lo mandaste. Al volver, una barra chica pregunta:
// "sí" lo anota como lo haría "Ya le escribí" (el vínculo queda al día, se cierra el pendiente), "no" deshace lo que se
// marcó al tocar el botón (en una intro, que ya le preguntaste). Queda en el teléfono por si la app se recarga al volver.
const SENTQ = 'red.sentq', SENT_TTL = 30 * 60e3;
// cada caja de mensaje recuerda con qué texto arrancó (la plantilla o lo que redactó Claude), para saber qué cambiaste
S.draftOrig = {};
function draftMark(src, text, ai) { S.draftOrig[src] = { text: String(text || ''), ai: !!ai }; }
const draftKind = (src) => (src === 'rc-msg' ? 'reconnect' : src === 'th-msg' ? 'thank' : /^ia-/.test(src) ? 'intro' : 'other');
// Si cambiaste el borrador antes de mandarlo, el par queda como ejemplo de cómo escribís (el servidor saca nombres y links)
function styleLearn(src, final, ids, names = []) {
  const o = S.draftOrig[src]; if (!S.ai || !o || !o.text || S.data.settings?.styleLearn === false) return;
  const sq = (t) => norm(String(t || '')).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (sq(o.text) === sq(final) || ids.some((id) => C(id)?.private)) return;
  draftMark(src, final, o.ai); // la próxima vez que lo mandes así, no cuenta de nuevo
  api('POST', '/api/style', { kind: draftKind(src), ai: o.ai, draft: o.text, final, ids, names }).then((r) => { if (r && r.ok && !r.skipped && S.data.settings) S.data.settings.styleCount = Math.min(12, (S.data.settings.styleCount || 0) + 1); }).catch(() => {});
}
function sentStart(src, cid, text, side) {
  let q = { src, c: cid, text, at: Date.now() };
  if (src === 'rc-msg' && S.rcOpen?.id === cid) q = { ...q, kind: 'rc', o: { taskId: +S.rcOpen.o?.taskId || 0, gatherId: +S.rcOpen.o?.gatherId || 0 } };
  else if (src === 'th-msg' && S.thankCtx?.p === cid) q = { ...q, kind: 'thank', i: S.thankCtx.i };
  else if (side && S.introCtx) { const i = introFor(S.introCtx.a, S.introCtx.b); q = { ...q, kind: 'intro', a: S.introCtx.a, b: S.introCtx.b, side, was: !!(i && i[side + 'Asked']) }; }
  else return; // otros mensajes: nada que anotar
  const ids = q.kind === 'intro' ? [q.a, q.b] : [cid]; styleLearn(src, text, ids, q.kind === 'thank' ? S.thankCtx.names : []);
  LS.set(SENTQ, q); document.getElementById('sentq')?.remove();
  clearTimeout(sentStart.t); sentStart.t = setTimeout(() => { if (document.visibilityState === 'visible') sentShow(); }, 6000); // en la compu WhatsApp abre en otra pestaña o ventana
}
function sentClear(cid) { const q = LS.get(SENTQ, null); if (q && (cid == null || q.c === cid)) { LS.set(SENTQ, null); document.getElementById('sentq')?.remove(); } }
// Lo mismo que "Ya le escribí: registrar"
async function wroteLog(id, text, o = {}) {
  if (o.gatherId) { const e = S.data.gatherings.find((x) => x.id === o.gatherId); if (e) Object.assign(e, await save('gathering', { ...e, followed: [...new Set([...(e.followed || []), id])] })); }
  if (o.taskId) { const t = S.data.tasks.find((x) => x.id === o.taskId); if (t && !t.done) Object.assign(t, await save('task', { ...t, done: true, doneAt: today() })); }
  S.data.interactions.push(await save('interaction', { date: today(), contactIds: [id], summary: __('Le escribí: ') + String(text || '').slice(0, 140), pending: '' }));
  { const R0 = LS.get('red.ronda', null); if (R0 && R0.ids.includes(id)) { R0.sent = { ...R0.sent, [id]: today() }; rondaSave(R0); } }
  invalidate();
}
function sentShow() {
  const q = LS.get(SENTQ, null); if (!q || document.getElementById('sentq')) return;
  if (Date.now() - q.at > SENT_TTL) { LS.set(SENTQ, null); return; }
  if (Date.now() - q.at < 1500 || !S.data?.contacts) return; // todavía no se fue a WhatsApp, o la app está cargando
  const c = C(q.c); if (!c) { LS.set(SENTQ, null); return; }
  const el = document.createElement('div'); el.id = 'sentq'; el.className = 'upd sentq'; el.setAttribute('role', 'status');
  if (document.getElementById('upd')) el.style.top = 'calc(62px + env(safe-area-inset-top, 0px))';
  el.innerHTML = `<span>${__('¿Le mandaste el mensaje a {0}?', esc(firstName(c.name)))}</span><button type="button" class="upd-go" data-v="1">${__('Sí')}</button><button type="button" class="upd-go" data-v="0">${__('No')}</button><button type="button" class="upd-x" aria-label="${__('Cerrar')}">×</button>`;
  el.querySelector('.upd-x').onclick = () => sentClear();
  el.querySelectorAll('.upd-go').forEach((b) => { b.onclick = () => { el.querySelectorAll('button').forEach((x) => (x.disabled = true)); sentAnswer(q, b.dataset.v === '1').catch((e) => toast(e.message)).finally(() => sentClear()); }; });
  document.body.appendChild(el);
}
async function sentAnswer(q, yes) {
  const name = firstName(cname(q.c));
  if (q.kind === 'rc') {
    if (!yes) return;
    await wroteLog(q.c, q.text, q.o); if (S.rcOpen?.id === q.c && document.getElementById('rc-msg')) closeSheet();
    toast(__('Anotado: le escribiste a {0}', name)); return render();
  }
  if (q.kind === 'thank') {
    if (!yes) return;
    const i = S.data.intros.find((x) => x.id === q.i); if (i) Object.assign(i, await save('intro', { ...i, thanked: [...new Set([...(i.thanked || []), q.c])] }));
    await wroteLog(q.c, q.text); if (document.getElementById('th-msg')) closeSheet();
    toast(__('Anotado: le contaste a {0}', name)); return render();
  }
  if (q.kind === 'intro') {
    if (yes) { toast(__('Anotado: le preguntaste a {0}', name)); return; }
    const i = introFor(q.a, q.b); if (!i || q.was || !i[q.side + 'Asked'] || i[q.side + 'Ok'] != null) return; // ya estaba preguntado, o ya contestó
    Object.assign(i, await save('intro', { ...i, [q.side + 'Asked']: false, [q.side + 'AskedAt']: null }));
    if (S.introCtx && pairKey(S.introCtx.a, S.introCtx.b) === pairKey(q.a, q.b) && document.getElementById('ia-a')) sheetIntro({ a: i.a, b: i.b, t: S.introCtx.t, why: S.introCtx.why, req: S.introCtx.req });
    toast(__('Queda como que todavía no le preguntaste a {0}', name)); render();
  }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(sentShow, 400); });
function sheetReconnect(id, o = {}) {
  const c = C(id); if (!c) return; let [why, msg] = reconnectTemplate(c);
  if (o.reason) { why = __('Te anotaste: {0}.', o.reason); msg = __('Hola {0}! ¿Cómo andás?', firstName(c.name)); }
  if (o.why) why = o.why; if (o.msg) msg = o.msg;
  const lc = lastContact(id);
  openSheet(`<h2>${__('Escribirle a {0}', esc(firstName(c.name)))}</h2><p class="sub">${lc ? (__('Última vez: hace {0} días.', daysSince(lc)) + ' ') : ''}<span id="rc-why">${esc(why)}</span></p>
  <textarea id="rc-msg" style="min-height:90px">${esc(msg)}</textarea>
  <div class="col" style="margin-top:10px">${S.ai && !c.private ? `<button class="btn full" data-act="rcai" data-id="${id}" data-reason="${esc(o.reason || '')}">${__('{0} Redactar con Claude', I.spark)}</button>` : ''}
  <button class="btn amber full" data-act="wa" data-c="${id}" data-src="rc-msg">${__('Enviar por WhatsApp')}</button>
  <button class="btn full" data-act="rcdone" data-id="${id}" data-task="${o.taskId || ''}" data-gather="${o.gatherId || ''}">${__('Ya le escribí: registrar')}</button><button class="btn full" data-act="close">${__('Cancelar')}</button></div>`);
  S.rcOpen = { id, o }; draftMark('rc-msg', msg, false); const dr = S.drafts['rc:' + id]; if (dr) { delete S.drafts['rc:' + id]; fillReconnect(dr); }
}

// ---------------- pendientes (lo que quedaste en hacer) ----------------
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const nextWeekday = (d, wd) => { const x = new Date(d + 'T12:00:00Z'); const diff = (wd - x.getUTCDay() + 7) % 7 || 7; return addDays(d, diff); };
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'].map((d) => __(d));
// días desde hoy hasta una fecha (negativo si ya pasó); daysSince() no sirve acá porque no baja de 0
const daysUntil = (d) => Math.round((new Date(d + 'T12:00:00Z') - new Date(today() + 'T12:00:00Z')) / 864e5);
function dueLabel(due) {
  if (!due) return __('sin fecha'); const n = daysUntil(due);
  if (n < 0) return __('venció hace {0} día{1}', -n, n === -1 ? '' : 's'); if (n === 0) return 'hoy'; if (n === 1) return __('mañana');
  if (n < 7) return DIAS[new Date(due + 'T12:00:00Z').getUTCDay()]; return fmtDate(due);
}
const openTasks = () => S.data.tasks.filter((t) => !t.done).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
// "Escribirle a X: motivo" con el nombre de hoy (si lo renombraste o uniste, se actualiza)
const taskTitle = (t) => (t.type === 'escribir' && C(t.contactId) ? __('Escribirle a {0}{1}', firstName(C(t.contactId).name), t.reason ? ': ' + t.reason : '') : t.title);
function taskRow(t, opts = {}) {
  const c = t.contactId && C(t.contactId); const late = t.due && t.due < today();
  return `<div class="card row task" style="align-items:flex-start"><button class="check-btn" data-act="taskdone" data-id="${t.id}" aria-label="${__('Marcar hecho: {0}', esc(taskTitle(t)))}"></button><div class="grow"><div class="small" style="line-height:1.4">${esc(taskTitle(t))}</div><div class="tiny" style="color:${late ? 'var(--red)' : 'var(--mut)'}">${esc(dueLabel(t.due))}${t.time ? ' · ' + esc(t.time) : ''}${c ? ` · <span class="clickable" data-go="contacto/${c.id}" style="color:var(--teal)">${esc(c.name)}</span>` : ''}</div>${t.type === 'escribir' && c ? `<button class="btn sm amber" style="margin-top:6px" data-act="remwrite" data-id="${t.id}">${__('Escribirle')}</button>` : ''}</div>${opts.snooze !== false ? `<button class="btn sm" data-act="tasksnooze" data-id="${t.id}" aria-label="${__('Posponer')}">${__('Mañana')}</button>` : ''}<button class="icon-btn" style="width:36px;height:36px" data-act="taskedit" data-id="${t.id}" aria-label="${__('Editar pendiente')}">${I.edit}</button></div>`;
}
// Recordatorio: "escribirle a X el día tal por tal motivo" (es un pendiente con tipo 'escribir')
function sheetRemind(c, t = {}) {
  const d0 = today(); const quick = [[__('Mañana'), addDays(d0, 1)], [__('En una semana'), addDays(d0, 7)], [__('En un mes'), addDays(d0, 30)], [__('En 3 meses'), addDays(d0, 91)]];
  openSheet(`<h2>${__('Recordarme escribirle a {0}', esc(firstName(c.name)))}</h2><form id="fremind" data-c="${c.id}" data-id="${t.id || ''}">
  <label for="rm-why">${__('Por qué')}</label><input id="rm-why" value="${esc(t.reason || '')}" placeholder="${__('Ej: preguntarle cómo le fue con la mudanza')}">
  <label for="rm-due">${__('Cuándo')}</label><div class="chips" style="flex-wrap:wrap;padding-bottom:6px">${quick.map(([l, v]) => `<button type="button" class="chip ${(t.due || '') === v ? 'on' : ''}" data-act="remdue" data-v="${v}">${l}</button>`).join('')}</div><input id="rm-due" type="date" required value="${esc(t.due || '')}">
  <label for="rm-time">${__('Hora')} <span class="tiny">${__('(opcional: te aviso a esa hora; si no, en el aviso de la mañana)')}</span></label><input id="rm-time" type="time" value="${esc(t.time || '')}">
  <div class="row" style="margin-top:14px">${t.id ? `<button type="button" class="btn danger" data-act="taskdel" data-id="${t.id}">${__('Borrar')}</button>` : ''}<button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow">${__('Guardar')}</button></div></form>`);
}
function sheetTask(t = {}) {
  const d0 = today(); const quick = [[__('Hoy'), d0], [__('Mañana'), addDays(d0, 1)], [__('Viernes'), nextWeekday(d0, 5)], [__('En una semana'), addDays(d0, 7)], [__('Sin fecha'), '']];
  openSheet(`<h2>${t.id ? __('Editar pendiente') : __('Nuevo pendiente')}</h2><form id="ftask" data-id="${t.id || ''}"><label for="t-title">${__('Qué tenés que hacer')}</label><input id="t-title" required value="${esc(t.title || '')}" placeholder="${__('Ej: mandarle a Paula el contacto del contador')}">
  <label for="t-who-q">${__('Con quién (opcional)')}</label>${cpick('t-who', { value: t.contactId, none: __('Con nadie en particular'), label: __('Con quién') })}
  <label for="t-due">${__('Cuándo')}</label><div class="chips" style="flex-wrap:wrap;padding-bottom:6px">${quick.map(([l, v]) => `<button type="button" class="chip ${(t.due || '') === v ? 'on' : ''}" data-act="taskdue" data-v="${v}">${l}</button>`).join('')}</div><input id="t-due" type="date" value="${esc(t.due || '')}">
  <label for="t-time">${__('Hora')} <span class="tiny">${__('(opcional: te aviso a esa hora)')}</span></label><input id="t-time" type="time" value="${esc(t.time || '')}">
  <div class="row" style="margin-top:14px">${t.id ? `<button type="button" class="btn danger" data-act="taskdel" data-id="${t.id}">${__('Borrar')}</button>` : ''}<button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow">${__('Guardar')}</button></div></form>`);
}

// ---------------- PRIMEROS PASOS ----------------
// La guía vive en Hoy hasta que la red tiene con qué trabajar (o la ocultás). Los contactos de ejemplo no cuentan.
const SAMPLE_TAG = K.SAMPLE_TAG;
const isSample = K.isSample;
const realContacts = () => S.data.contacts.filter((c) => !isSample(c));
const sampleContacts = () => S.data.contacts.filter(isSample);
const hasProfile = (c) => !!(c.canHelp || c.seeks || c.interests);
const OB_GOAL = 5, OB_MIN = 3; // cuántos cercanos completar; con OB_MIN se puede dar el paso por hecho
const pushGranted = () => typeof Notification !== 'undefined' && Notification.permission === 'granted';
function obState() {
  const cs = realContacts().filter((c) => !c.host); const ids = new Set(cs.map((c) => c.id)); const st = S.data.settings || {}; // quien te invitó no cuenta como "tu agenda"
  const done = cs.filter(hasProfile).sort((a, b) => (b.closeness || 2) - (a.closeness || 2));
  const enough = !!LS.get('red.ob.enough', false) && done.length >= OB_MIN; // "Con 3 alcanza": el paso queda hecho con 3
  const steps = {
    agenda: cs.length > 0,
    cercanos: done.length >= OB_GOAL || enough,
    encuentro: S.data.interactions.some((i) => (i.contactIds || []).some((x) => ids.has(x))),
    avisos: pushGranted() || !!(st.icsUrl || st.icsEnv) || !!LS.get('red.ob.avisos', false),
  };
  // con PRO, un paso más (opcional, como los avisos): pedirle algo a tu agente
  if (S.me && S.me.pro) steps.agente = !!(S.pro && ((S.pro.quests || []).length || (S.pro.signals || []).length)) || !!LS.get('red.ob.agente', false);
  const total = Object.keys(steps).length;
  const pct = Math.round((100 * (+steps.agenda + (steps.cercanos ? 1 : Math.min(done.length, OB_GOAL) / OB_GOAL) + +steps.encuentro + +steps.avisos + +!!steps.agente)) / total);
  return { cs, done, steps, pct, total, n: Object.values(steps).filter(Boolean).length, hidden: !!LS.get('red.ob.off', false) || (steps.agenda && steps.cercanos && steps.encuentro) };
}
// De la comunidad: tres pasos hasta el primer pedido. Traer la agenda, contar qué hacen tus más cercanos (eso es lo que tu
// agente puede ofrecer) y pedir algo. Cada paso se tilda solo, con lo que ya hiciste.
function focusState() {
  const R = K.agentReadiness(S.data.contacts, S.data.interactions); const cs = realContacts().filter((c) => !c.host);
  const steps = { agenda: cs.length > 0, gente: R.ready >= 3, pedido: !!(S.pro && (S.pro.quests || []).length) || !!LS.get('red.focus.asked', false),
    vos: !!(S.pro && S.pro.self && S.pro.self.on) || !!LS.get('red.focus.self', false) }; // qué puede hacer él: así le llegan preguntas y oportunidades
  return { R, cs, steps, n: Object.values(steps).filter(Boolean).length, hidden: !!LS.get('red.focus.off', false) || Object.values(steps).every(Boolean) };
}
function agentStartCard() {
  const f = focusState(); if (f.hidden) return '';
  const name = typeof S.me.community === 'string' && S.me.community ? S.me.community : __('tu comunidad');
  const cur = ['agenda', 'gente', 'pedido', 'vos'].find((k) => !f.steps[k]); const tick = `<span class="ob-n ok">${I.check}</span>`;
  const row = (k, n, title, sub, doneTxt, go) => { const act = go.includes('=') ? go : `data-go="${go}"`; return f.steps[k] ? `<div class="ob-step done">${tick}<span class="grow small muted">${doneTxt}</span></div>`
    : k === cur ? `<div class="ob-step cur"><span class="ob-n on">${n}</span><div class="grow"><div class="b">${title}</div><div class="small muted" style="line-height:1.4;margin:2px 0 10px">${sub}</div><button class="btn primary sm" ${act}>${__('Empezar')}</button></div></div>`
    : `<button class="ob-step clickable" ${act}><span class="ob-n">${n}</span><span class="grow"><span class="small b">${title}</span><br><span class="tiny muted">${sub}</span></span></button>`; };
  return `<div class="card ob"><div class="row" style="justify-content:space-between;align-items:baseline"><h2 style="margin:0">${__('Tu agente en un minuto')}</h2><span class="tiny muted">${__('{0} de 4', f.n)}</span></div>
    <div class="small muted" style="line-height:1.45;margin:4px 0 8px">${S.me.community ? __('En {0}, tu agente les pregunta a los de los demás si llegan a alguien. Los demás miembros no ven tu red.', esc(name)) : __('Tu agente les pregunta a los agentes de tu gente de confianza si llegan a alguien. Nadie ve la red de nadie.')}</div>
    ${row('agenda', 1, __('Traé tu agenda'), __('Desde Google, iCloud, LinkedIn o el teléfono. Se queda en tu red: no se comparte.'), __('Tu agenda · {0} contacto{1}', f.cs.length, f.cs.length === 1 ? '' : 's'), 'importar')}
    ${row('gente', 2, __('Contá qué hacen tus más cercanos'), __('Con 3 alcanza. Es lo que tu agente puede ofrecer cuando alguien busca.'), __('Tu agente puede ofrecer a {0}', f.R.ready), 'cercanos')}
    ${row('pedido', 3, __('Pedí tu primera presentación'), __('Escribí a quién necesitás llegar. Si hoy no hay camino, tu agente sigue preguntando todos los días.'), __('Primer pedido hecho'), 'agentes')}
    ${row('vos', 4, __('Contá en qué podés ayudar vos'), __('Una línea. Así te llegan las preguntas y oportunidades que son para vos; tu agente te pregunta antes de decir nada.'), __('Tu agente sabe en qué podés ayudar'), 'data-act="pro-goself"')}
    <div class="row" style="justify-content:flex-end"><button class="btn sm" data-act="focusoff">${__('Ocultar')}</button></div></div>`;
}
function obCard() {
  const o = obState(); if (o.hidden) return '';
  const cur = ['agenda', 'cercanos', 'encuentro', 'avisos', 'agente'].find((k) => k in o.steps && !o.steps[k]);
  const pushOk = 'serviceWorker' in navigator && 'PushManager' in window;
  const tick = `<span class="ob-n ok">${I.check}</span>`;
  const row = (k, n, title, sub, doneTxt, body, act) => {
    if (o.steps[k]) return `<div class="ob-step done">${tick}<span class="grow small muted">${doneTxt}</span></div>`;
    if (k === cur) return `<div class="ob-step cur"><span class="ob-n on">${n}</span><div class="grow"><div class="b">${title}</div><div class="small muted" style="line-height:1.4;margin:2px 0 10px">${sub}</div>${body}</div></div>`;
    return `<button class="ob-step clickable" ${act}><span class="ob-n">${n}</span><span class="grow"><span class="small b">${title}</span><br><span class="tiny muted">${sub}</span></span></button>`;
  };
  const left = OB_GOAL - o.done.length;
  const slots = o.done.slice(0, OB_GOAL).map((c) => av(c, 'sm')).join('') + '<span class="ob-slot"></span>'.repeat(Math.max(0, left));
  const b = `<div class="card ob"><div class="row" style="justify-content:space-between;align-items:baseline"><h2 style="margin:0">${__('Armá tu red')}</h2><span class="tiny muted">${o.total === 5 ? __('{0} de 5 · unos 10 min', o.n) : __('{0} de 4 · unos 10 min', o.n)}</span></div>
    <div class="ob-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${o.pct}" aria-label="${__('Avance de los primeros pasos')}"><span style="width:${Math.max(4, o.pct)}%"></span></div>
    ${row('agenda', 1, __('Traé tu agenda'), __('Desde Google, iCloud, LinkedIn o el teléfono. No hace falta cargar a nadie a mano.'), __('Tu agenda · {0} contacto{1}', o.cs.length, o.cs.length === 1 ? '' : 's'),
      `<div class="row" style="flex-wrap:wrap"><button class="btn primary grow" data-go="importar">${__('Importar contactos')}</button><button class="btn" data-act="s-newcontact">${__('Cargar a mano')}</button></div>`, 'data-go="importar"')}
    ${row('cercanos', 2, __('Completá a tus {0} más cercanos', OB_GOAL), __('Qué hacen y qué buscan, en una línea. Con eso aparecen las intros sugeridas.'), __('{0} cercanos completos', Math.min(o.done.length, OB_GOAL)),
      `<div class="row" style="gap:6px;margin-bottom:10px" aria-label="${__('{0} de {1} completos', o.done.length, OB_GOAL)}">${slots}<span class="small b" style="color:var(--teal);margin-left:auto">${__('{0} de {1}', o.done.length, OB_GOAL)}</span></div><button class="btn primary full" data-go="cercanos">${o.done.length ? __('Seguir · falta{0} {1}', left === 1 ? '' : 'n', left) : __('Elegirlos')}</button>`, 'data-go="cercanos"')}
    ${row('encuentro', 3, __('Contá tu último encuentro'), S.ai ? __('Dictalo o pegá un chat: Claude saca contactos, pedidos y pendientes.') : __('Con quién estuviste y de qué hablaron. Así la app sabe quién se enfría.'), __('Registraste un encuentro'),
      `<button class="btn primary full" data-act="s-encuentro">${__('Contar un encuentro')}</button>`, 'data-act="s-encuentro"')}
    ${row('avisos', 4, __('Activá avisos y calendario'), __('Opcional. Lo del día a la mañana, y después de cada reunión te pregunto cómo fue.'), __('Avisos y calendario'),
      `<div class="row" style="flex-wrap:wrap">${pushOk ? `<button class="btn primary" data-act="pushon">${__('Activar avisos')}</button>` : ''}<button class="btn" data-go="ajustes/calendario">${__('Conectar calendario')}</button>${installEvt ? `<button class="btn" data-act="install">${__('Instalar app')}</button>` : ''}<button class="btn" data-act="obskip">${__('Ahora no')}</button></div>${!installEvt && !standalone() && /iphone|ipad|ipod/i.test(navigator.userAgent) ? `<div class="tiny muted" style="margin-top:8px;line-height:1.4">${__('En iPhone, primero tocá Compartir → Agregar a pantalla de inicio: así llegan los avisos.')}</div>` : ''}`, 'data-go="ajustes/avisos"')}
    ${'agente' in o.steps ? row('agente', 5, __('Pedile algo a tu agente'), __('Opcional. Buscá un camino por tu gente de confianza, haceles una pregunta o pasales una oportunidad. Nadie ve la red de nadie.'), __('Ya usaste la red de agentes'),
      `<div class="row" style="flex-wrap:wrap"><button class="btn primary" data-go="agentes">${__('Ir a la red de agentes')}</button><button class="btn" data-act="obskipagent">${__('Ahora no')}</button></div>`, 'data-go="agentes"') : ''}
    ${o.steps.agenda ? `<button class="btn sm full" style="margin-top:4px;border:none;color:var(--mut)" data-act="obhide">${__('Ocultar esta guía')}</button>` : ''}</div>`;
  return b;
}
// Recorrido guiado (tour.js): la primera vez arranca solo. Con la red vacía, Hoy y Red lo ofrecen arriba de la guía; después queda en Ajustes.
const tourCard = () => `<div class="card row tour-invite"><span class="grow"><span class="b">${__('¿Primera vez acá?')}</span><br><span class="small muted">${__('Mirá cómo funciona con una red de ejemplo. 2 minutos.')}</span></span><button class="btn primary" data-act="tour">${__('Ver el recorrido')}</button></div>`;
// Datos de ejemplo: una red chica para ver el mapa, las sugerencias y Hoy antes de cargar nada. Se borran con un toque.
const SAMPLE_PEOPLE = [
  ['Ana Abre', 5, __('Finanzas'), __('inversora'), __('capital, contactos en bancos'), __('startups de salud'), __('vinos, pádel'), 20],
  ['Beto Local', 3, __('Gastronomía'), __('dueño de bar'), __('local comercial en Núñez'), __('socio gastronómico'), __('vinos'), 200],
  ['Caro Chef', 4, __('Gastronomía'), __('chef'), __('cocina, catering'), __('local comercial'), __('viajes'), 40],
  ['Dani Dev', 3, __('Tecnología'), 'CTO', __('desarrollo, socio técnico'), __('diseñador UX'), __('pádel'), 400],
  ['Eli UX', 2, __('Diseño'), __('diseñadora UX'), __('diseño UX, branding'), __('clientes'), __('arte'), 90],
  ['Fede Legal', 3, __('Legal'), __('abogado'), __('sociedades, contratos'), __('contador'), __('golf'), 10],
  ['Gabi Conta', 2, __('Finanzas'), __('contadora'), __('impuestos, contador'), __('clientes pyme'), __('running'), 300],
  ['Hugo Salud', 4, __('Salud'), __('médico'), __('startups de salud'), __('capital'), __('vinos'), 15],
];
async function sampleLoad() {
  const ids = [];
  for (const [name, closeness, rub, role, canHelp, seeks, interests, ago] of SAMPLE_PEOPLE) {
    const c = await save('contact', { name, closeness, rubros: [{ name: rub, role }], canHelp, seeks, interests, city: __('Buenos Aires'), country: 'Argentina', tags: [SAMPLE_TAG], metAt: addDays(today(), -(ago + 300)), introducedBy: name === 'Hugo Salud' ? ids[0] : null });
    S.data.contacts.push(c); ids.push(c.id);
    S.data.interactions.push(await save('interaction', { date: addDays(today(), -ago), contactIds: [c.id], summary: __('Café (ejemplo)'), pending: '' }));
  }
  await ensureRelations([[ids[1], ids[2]], [ids[0], ids[7]], [ids[3], ids[4]], [ids[5], ids[6]]], 'ejemplo');
  S.data.requests.push(await save('request', { fromId: ids[1], need: __('un contador'), status: 'abierto', date: addDays(today(), -5) }));
  invalidate();
}
async function sampleClear() {
  const ids = new Set(sampleContacts().map((c) => c.id));
  for (const r of S.data.requests.filter((r) => ids.has(+r.fromId))) await del('request', r.id).catch(() => {});
  for (const i of S.data.intros.filter((i) => ids.has(+i.a) || ids.has(+i.b))) await del('intro', i.id).catch(() => {});
  for (const i of S.data.interactions.filter((i) => (i.contactIds || []).length && (i.contactIds || []).every((x) => ids.has(+x)))) await del('interaction', i.id).catch(() => {});
  for (const id of ids) await api('DELETE', `/api/contact/${id}?hard=1`);
  await reload();
}
const sampleBanner = () => (sampleContacts().length ? `<div class="card row ob-sample"><span class="grow small" style="line-height:1.4">${__('<b>Estás viendo datos de ejemplo.</b> Mirá el mapa, Conectar y esta pantalla; cuando quieras, empezá con tu gente.')}</span><button class="btn sm primary" data-act="sampleclear">${__('Borrar ejemplos')}</button></div>` : '');

// ¿Quiénes son tus más cercanos?: elegirlos de la agenda y contar en una línea qué hacen y qué buscan
// ---------- ¿son cercanos? ----------
// La agenda importada arranca toda en "Conocido". Con encuentros, mails (la conexión de mail) y lo que quedó en la bandeja
// (reuniones del calendario, chats), la app propone subir a quien claramente conocés más (core.closenessSuggestions).
// Lo confirmás en una sola pantalla. Con PRO eso es lo que deja a tu agente ofrecer a tu gente desde el primer día.
let _cs = null;
const closeSugs = () => _cs || (_cs = K.closenessSuggestions(S.data.contacts, S.data.interactions, S.data.inboxs, { today: today() }));
const closeLater = () => (LS.get('red.close.later', '') || '') > today();
function closeWhy(x) {
  const out = [];
  if (x.meet) out.push(x.meet === 1 ? __('1 encuentro') : __('{0} encuentros', x.meet));
  if (x.cal) out.push(x.cal === 1 ? __('1 reunión o chat sin registrar') : __('{0} reuniones o chats sin registrar', x.cal));
  if (x.mails) out.push(x.mails === 1 ? __('1 mail') : x.months > 1 ? __('{0} mails en {1} meses', x.mails, x.months) : __('{0} mails este último año', x.mails));
  if (x.last) out.push(__('el último: {0}', fmtDate(x.last)));
  return out.join(' · ');
}
function closeBanner() {
  const n = closeSugs().length; if (n < 3 || closeLater()) return '';
  return `<button class="banner" data-act="closereview">${S.me && S.me.pro ? __('<b>{0}</b> personas parecen más cercanas de lo que dice tu agenda. Revisalo en 10 segundos, así tu agente las puede ofrecer →', n) : __('<b>{0}</b> personas parecen más cercanas de lo que dice tu agenda. Revisalo en 10 segundos →', n)}</button>`;
}
function sheetClose() {
  const list = closeSugs().filter((x) => C(x.id)).slice(0, 40);
  if (!list.length) { toast(__('Nada para revisar por ahora')); return; }
  let b = `<h2>${__('¿Son cercanos?')}</h2><p class="sub">${__('Por tus encuentros, mails y reuniones, conocés a esta gente más de lo que dice tu agenda. Destildá a quien no: no te vuelvo a preguntar por 6 meses.')}</p><form id="fclose" class="col" style="gap:6px">`;
  b += list.map((x) => { const c = C(x.id); return `<label class="card row" style="margin:0;cursor:pointer"><input type="checkbox" name="cl" value="${x.id}" data-to="${x.to}" checked style="width:20px;height:20px;flex:none"><span class="grow small"><b>${esc(c.name)}</b> <span class="muted">${esc(CLOSE[x.from - 1])} →</span> <b style="color:var(--teal)">${esc(CLOSE[x.to - 1])}</b><div class="tiny muted">${esc(closeWhy(x))}</div></span></label>`; }).join('');
  if (S.me && S.me.pro) b += `<div class="tiny muted" style="line-height:1.45">${__('Tu agente puede ofrecer a quien tenés de colega para arriba. Nunca dice quién es: solo que hay un camino, y presentar siempre lo decidís vos.')}</div>`;
  b += `<div class="row" style="margin-top:10px"><button type="button" class="btn grow" data-act="closelater">${__('Ahora no')}</button><button type="submit" class="btn primary grow">${__('Confirmar')}</button></div></form>`;
  openSheet(b);
}

function vCercanos() {
  const o = obState(); const open = S.cercOpen;
  // El orden se fija al entrar, para que la lista no salte mientras completás: primero los cercanos (4+), después con los
  // que más hablás (cantidad de encuentros y el último), y el resto por cercanía. Recién importada la agenda, todos
  // empatan en eso: desempata lo que dice la agenda (favorito, cumpleaños, notas, varios medios; los servicios al fondo,
  // ver K.agendaScore) y recién después el nombre.
  const talks = new Map(); S.data.interactions.forEach((i) => (i.contactIds || []).forEach((x) => talks.set(+x, (talks.get(+x) || 0) + 1)));
  if (!S.cercOrder) { const ag = new Map(o.cs.map((c) => [c.id, K.agendaScore(c)]));
    S.cercOrder = o.cs.slice().sort((a, b) => ((b.closeness || 2) >= 4) - ((a.closeness || 2) >= 4) || (talks.get(b.id) || 0) - (talks.get(a.id) || 0) || (lastContact(b.id) || '').localeCompare(lastContact(a.id) || '') || (b.closeness || 2) - (a.closeness || 2) || ag.get(b.id) - ag.get(a.id) || a.name.localeCompare(b.name)).map((c) => c.id); }
  const pos = new Map(S.cercOrder.map((id, i) => [id, i]));
  const list = o.cs.slice().sort((a, b) => (pos.has(a.id) ? pos.get(a.id) : 1e9) - (pos.has(b.id) ? pos.get(b.id) : 1e9) || a.name.localeCompare(b.name));
  let b = header(__('Tus más cercanos')) + `<h1 style="font-size:22px;line-height:1.2">${__('¿Quiénes son tus {0} más cercanos?', OB_GOAL)}</h1><p class="sub">${__('Elegí con quiénes arrancar y contá en una línea qué hacen y qué buscan, o mandales un link para que lo cuenten ellos. El resto queda guardado y lo completás cuando quieras.')}</p>`;
  if (!list.length) return shell(b + `<div class="empty">${__('Todavía no cargaste a nadie.')}<div class="row" style="justify-content:center;margin-top:10px;flex-wrap:wrap"><button class="btn sm primary" data-go="importar">${__('Importar contactos')}</button><button class="btn sm" data-act="s-newcontact">${__('Cargar a mano')}</button></div></div>`, 'form');
  const waiting = (c) => !hasProfile(c) && !!c.claim?.token; // tiene el link para completar su ficha y todavía no contestó
  if (list.length > 8) b += `<label for="cerc-q">${__('Buscar en tu agenda')}</label><input id="cerc-q" type="search" autocomplete="off" placeholder="${__('Nombre o empresa')}">`;
  b += `${talks.size ? `<div class="section">${__('Con los que más hablás')}</div>` : ''}<div class="col" id="cerc-list" style="margin-top:12px">${list.map((c, i) => {
    const sub = [jobsOf(c)[0] ? K.jobLabel(jobsOf(c)[0]) : c.company || '', c.canHelp ? 'ofrece ' + c.canHelp : '', c.seeks ? 'busca ' + c.seeks : ''].filter(Boolean).join(' · ');
    const dn = `data-name="${esc(norm(c.name + ' ' + (c.company || '')))}"`; const hide = i >= 30 && c.id !== open ? ' hidden' : '';
    if (c.id === open) return `<form id="fcerc" data-id="${c.id}" class="card sel cerc${hide}" ${dn} style="margin:0"><div class="row">${av(c, 'sm')}<span class="grow b">${esc(c.name)}</span><button type="button" class="btn sm" data-act="cercpick" data-id="">${__('Cerrar')}</button></div>
      <label for="cq-help">${__('Qué hace u ofrece')}</label><input id="cq-help" value="${esc(c.canHelp || '')}" placeholder="${__('Ej: chef, hace catering')}">
      <label for="cq-seeks">${__('Qué anda buscando')}</label><input id="cq-seeks" value="${esc(c.seeks || '')}" placeholder="${__('Ej: un local en Núñez')}">
      <div class="row" style="margin-top:12px">${S.ai && !c.private ? `<button type="button" class="btn" data-act="profile" data-id="${c.id}">${__('{0} Contarlo libre', I.mic)}</button>` : ''}<button type="submit" class="btn primary grow">${__('Guardar')}</button></div>
      <button type="button" class="btn full" style="margin-top:8px" data-act="cercclaim" data-id="${c.id}">${__('Que {0} complete su ficha', esc(firstName(c.name)))}</button></form>`;
    return `<button class="card row clickable cerc${hasProfile(c) ? ' sel' : ''}${hide}" ${dn} style="margin:0;width:100%;text-align:left;color:inherit" data-act="cercpick" data-id="${c.id}" aria-pressed="${hasProfile(c)}">${av(c, 'sm')}<span class="grow"><span class="b small">${esc(c.name)}</span>${sub ? `<br><span class="tiny muted">${esc(sub)}</span>` : ''}${waiting(c) ? `<br><span class="tiny" style="color:var(--teal)">${__('Esperando que la complete')}</span>` : ''}</span><span class="selbox">${hasProfile(c) ? I.check : ''}</span></button>`;
  }).join('')}</div>`;
  if (list.length > 30) b += `<div class="tiny muted" style="text-align:center;margin-top:8px">${__('Se muestran 30 de {0}: buscá por nombre para ver al resto.', list.length)}</div>`;
  b += `<button class="btn full" style="margin-top:12px" data-act="s-newcontact">${__('+ Cargar a alguien que no está')}</button>
    <div class="cerc-bar"><span class="grow small"><b>${__('{0} de {1}', Math.min(o.done.length, OB_GOAL), OB_GOAL)}</b> <span class="muted">${__('completos')}</span>${list.some(waiting) ? ` <span class="muted">· ${__('{0} esperando', list.filter(waiting).length)}</span>` : ''}</span>${o.done.length >= OB_GOAL || o.steps.cercanos ? `<button class="btn primary" data-act="cercdone">${__('Listo')}</button>` : o.done.length >= OB_MIN ? `<button class="btn" data-act="cercdone">${__('Después')}</button><button class="btn primary" data-act="obenough">${__('Con {0} alcanza', o.done.length)}</button>` : `<button class="btn primary" data-act="cercdone">${o.done.length ? __('Seguir después') : __('Después')}</button>`}</div>`;
  setTimeout(() => { const f = document.getElementById('cerc-q'); if (!f) return; f.addEventListener('input', () => { const t = norm(f.value).trim(); let n = 0; document.querySelectorAll('#cerc-list .cerc').forEach((l) => { const ok = !t || l.dataset.name.includes(t); l.classList.toggle('hidden', !(ok && n < 30)); if (ok) n++; }); }); });
  return shell(b, 'form');
}

// Glosario: las palabras propias de la app, explicadas una vez donde aparecen
const GLOS = {
  anillos: [__('Anillos'), __('El mapa te pone en el centro. Cuanto más cerca tuyo está alguien, mejor lo conocés. Cada porción es un rubro.')],
  cercania: [__('Cercanía'), __('Cuán bien conocés a alguien, de "Lo vi 1 vez" a "Íntimo". Define en qué anillo aparece y cada cuánto conviene hablarle.')],
  temperatura: [__('Temperatura'), __('Qué tan al día está el vínculo. Compara cuándo hablaron por última vez con el ritmo que le toca por cercanía: si pasó más tiempo, se enfría.')],
  puente: [__('Puente'), __('Alguien que conoce gente de varios grupos distintos. Son quienes más intros te pueden abrir.')],
  ronda: [__('Ronda de la semana'), __('Unas pocas personas para escribirles esta semana, con el motivo y el mensaje listos.')],
  repaso: [__('Repaso'), __('Cinco minutos para confirmar qué anda buscando tu gente. Lo que alguien busca se da por viejo a los 3 meses.')],
  vigencia: [__('Vigencia'), __('Qué tan frescos están un vínculo o un dato. Para llegar a alguien, la app prefiere caminos por gente con la que hablaste hace poco.')],
  intro: ['Intro', __('Presentar a dos personas. La app las sugiere cuando lo que uno ofrece coincide con lo que el otro busca, o comparten intereses.')],
  // las de la red de agentes (solo con PRO)
  camino: [__('Camino'), __('Una forma de llegar a alguien que no conocés: por una persona de tu gente que sí la conoce. Ves que hay un camino y por quién pasa; quién es la persona, recién cuando ella dice que sí.'), true],
  enpie: [__('En pie'), __('Una búsqueda que sigue abierta. Si hoy no hay camino, tu agente vuelve a preguntar una vez por día y te avisa si aparece uno. Dura hasta 90 días y se puede renovar una vez.'), true],
  salto: [__('Salto'), __('Cada persona por la que pasa un pedido. Un salto: alguien de tu gente conoce a quien buscás. Dos saltos: lo conoce alguien de la gente de tu gente, y la persona del medio responde por vos.'), true],
  recibo: [__('Recibo'), __('Prueba firmada de que una presentación dio fruto: quién buscó, quién conectó y a quién conoció. Lo tienen solo quienes participaron.'), true],
  credencial: [__('Credencial'), __('Lo mismo que un recibo pero sin nombres: tu papel, el tema y el mes. Sirve para mostrarle a quien le pedís algo que ya te fue bien antes, sin contar con quién.'), true],
  referencia: [__('Referencia'), __('Alguien de tu gente responde por vos ante una persona que vos nombrás. La pedís vos; nadie puede pedir una referencia sobre otro.'), true],
  puerta: [__('Puerta'), __('Una dirección privada para el asistente (Claude u otro) de una persona que no usa Red. Por ahí su agente le pide caminos al tuyo, con las mismas reglas. La cerrás cuando quieras.'), true],
};
const glosKeys = (k) => (k === 'pro' ? Object.keys(GLOS).filter((x) => GLOS[x][2]) : k && GLOS[k] ? [k] : Object.keys(GLOS).filter((x) => !GLOS[x][2] || (window.RedPro && window.RedPro.on())));
const gl = (k) => `<button type="button" class="glos" data-act="glos" data-v="${k}" aria-label="${__('Qué es {0}', esc(GLOS[k][0].toLowerCase()))}">?</button>`;
function sheetGlos(k) {
  const ks = glosKeys(k);
  openSheet(`<h2>${ks.length === 1 ? esc(GLOS[k][0]) : __('Glosario')}</h2>${ks.map((x) => `<div class="small" style="line-height:1.5;margin-bottom:10px;color:var(--tx2)">${ks.length > 1 ? `<b style="color:var(--tx)">${esc(GLOS[x][0])}.</b> ` : ''}${esc(GLOS[x][1])}</div>`).join('')}<div class="row sheet-actions">${ks.length === 1 ? `<button class="btn grow" data-act="glos" data-v="">${__('Ver todo el glosario')}</button>` : ''}<button class="btn primary grow" data-act="close">${__('Entendido')}</button></div>`);
}

// ---------------- HOY ----------------
// Lo que conviene hacer hoy, en orden: pendientes, cumpleaños, intros esperando respuesta, novedades, gente que se enfría, una intro.
const hoyKey = () => 'red.hoy.' + today();
const hoyHidden = () => new Set(LS.get(hoyKey(), []));
function hoyItems() {
  const out = []; const hide = hoyHidden(); const d0 = today();
  openTasks().filter((t) => t.due && t.due <= d0).forEach((t) => out.push({ k: 't' + t.id, kind: 'task', t }));
  K.upcomingBirthdays(S.data.contacts, d0, 0).forEach((x) => out.push({ k: 'b' + x.c.id, kind: 'bday', c: x.c, age: x.age }));
  S.data.intros.filter((i) => i.status === 'consultando' && C(i.a) && C(i.b)).forEach((i) => { const wait = introWaiting(i); if (wait) out.push({ k: 'i' + i.id, kind: 'intro', i, wait }); });
  followups().slice(0, 2).forEach((i) => out.push({ k: 'f' + i.id, kind: 'followup', i }));
  S.data.contacts.forEach((c) => (c.events || []).forEach((e, n) => { if (!e.ack && e.at && daysSince(e.at) <= 21) out.push({ k: `e${c.id}.${n}`, kind: 'event', c, e, n }); }));
  const gi = goalIndex(); const gw = (c) => (gi.has(c.id) ? 2 : 1); // los que te acercan a un objetivo, primero
  S.data.contacts.filter((c) => (c.closeness || 2) >= 3 && (temperature(c) ?? 0) >= 1.2).sort((a, b) => (temperature(b) || 0) * (b.closeness || 2) * gw(b) - (temperature(a) || 0) * (a.closeness || 2) * gw(a)).slice(0, 2).forEach((c) => out.push({ k: 'c' + c.id, kind: 'cold', c }));
  giveBack().slice(0, 2).forEach((x) => out.push({ k: 'g' + x.c.id, kind: 'giveback', ...x }));
  S.data.trips.forEach((t) => { const n = t.from ? daysUntil(t.from) : 99, end = t.to ? daysUntil(t.to) : n; if (n <= 14 && end >= 0) out.push({ k: 'tr' + t.id, kind: 'trip', t, n }); });
  S.data.gatherings.forEach((e) => { if (!e.date) return; const n = daysUntil(e.date);
    if (n >= 0 && n <= 1 && (e.attendees || []).length) out.push({ k: 'ev' + e.id, kind: 'gathering', e, n });
    else if (n < 0 && n >= -3 && (e.attendees || []).length && !(e.met || []).length) out.push({ k: 'ea' + e.id, kind: 'gathered', e }); });
  thanks().slice(0, 2).forEach((x) => out.push({ k: `th${x.i.id}.${x.p.id}`, kind: 'thank', ...x }));
  staleRequests().slice(0, 2).forEach((r) => out.push({ k: 'r' + r.id, kind: 'stale', r }));
  { const q = meetNew(); if (q.length) out.push({ k: 'qr' + q[0].id, kind: 'qrnew', cs: q }); }
  const inc = profileToAsk(); if (inc) out.push({ k: 'p' + inc.id, kind: 'profile', c: inc });
  if (reviewDue()) { const n = reviewList().length; if (n) out.push({ k: 'rev', kind: 'review', n }); }
  (S.data.extAsks?.inbox || []).forEach((a) => out.push({ k: 'xa' + a.id, kind: 'extask', a }));
  S.data.contacts.filter((c) => c.selfPending).slice(0, 2).forEach((c) => out.push({ k: 'sp' + c.id + ':' + c.selfPending.at, kind: 'selfpend', c })); // contó por otro lado: ¿lo usás? // te piden una presentación desde la red extendida
  const sug = suggestions()[0]; if (sug) out.push({ k: 's' + pairKey(sug.a, sug.b), kind: 'sug', s: sug });
  return out.filter((x) => !hide.has(x.k));
}
// Cerrar el círculo: una intro dio fruto y a uno de los dos te lo había presentado alguien → contale y agradecele
function thanks() {
  const out = []; const seen = new Set();
  S.data.intros.filter((i) => i.status === 'dio_fruto' && (i.fruitAt || i.date) && daysSince(i.fruitAt || i.date) <= 120).forEach((i) => [i.a, i.b].forEach((x) => {
    const c = C(x); const p = c && c.introducedBy && C(c.introducedBy); const other = C(x === i.a ? i.b : i.a);
    if (!p || !other || p.id === i.a || p.id === i.b || (i.thanked || []).includes(p.id) || seen.has(p.id)) return;
    seen.add(p.id); out.push({ i, c, p, other });
  }));
  return out;
}
// Pedidos abiertos hace 2+ semanas sin novedad: ¿siguen en pie?
const staleRequests = () => S.data.requests.filter((r) => r.status !== 'resuelto' && r.date && daysSince(r.date) >= 14 && (!r.checkedAt || daysSince(r.checkedAt) >= 14)).sort((a, b) => a.date.localeCompare(b.date));
// Un perfil vacío por día (los más cercanos primero); "no sé" lo saltea un mes
const profileToAsk = () => S.data.contacts.some((c) => c.profileAskedAt === today()) ? null : S.data.contacts.filter((c) => !c.canHelp && !c.seeks && !c.interests && (c.closeness || 2) >= 2 && !(c.profileAskedAt && daysSince(c.profileAskedAt) < 30)).sort((a, b) => (b.closeness || 2) - (a.closeness || 2) || a.id - b.id)[0];
// Devolvé la mano: gente que te hizo un favor (hace 3 días a un año) y todavía no le devolviste nada
function giveBack() {
  // una sola pasada por favores e intros (Hoy se dibuja seguido y la red puede ser grande)
  const by = new Map(); const at = (id) => by.get(id) || by.set(id, { got: null, received: 0, given: 0, gave: '' }).get(id);
  S.data.favors.forEach((f) => { const x = at(f.contactId); if (f.dir === 'recibi') { x.received++; if (!x.got || (f.date || '') > (x.got.date || '')) x.got = f; } else { x.given++; if ((f.date || '') > x.gave) x.gave = f.date || ''; } });
  S.data.intros.forEach((i) => { if (['hecha', 'dio_fruto', 'no_funciono'].includes(i.status)) [i.a, i.b].forEach((id) => { if (by.has(id)) by.get(id).given++; }); });
  const out = [];
  by.forEach((x, id) => {
    const c = C(id); const owed = x.received - x.given; if (!c || owed < 1 || !x.got) return;
    if (x.gave && x.gave >= (x.got.date || '')) return;
    const ago = x.got.date ? daysSince(x.got.date) : 30; if (ago < 3 || ago > 365) return;
    out.push({ c, owed, last: x.got });
  });
  return out.sort((a, b) => b.owed - a.owed || (b.c.closeness || 2) - (a.c.closeness || 2));
}
function hoyCard(x) {
  const hideBtn = `<button class="icon-btn" style="width:36px;height:36px" data-act="hoyhide" data-k="${esc(x.k)}" aria-label="${__('Ocultar por hoy')}">${I.x}</button>`;
  const card = (dot, body, actions) => `<div class="card col" style="gap:8px"><div class="row" style="align-items:flex-start"><span class="dot" style="background:${dot};margin-top:6px"></span><div class="grow small" style="line-height:1.45">${body}</div>${hideBtn}</div>${actions ? `<div class="row" style="flex-wrap:wrap">${actions}</div>` : ''}</div>`;
  if (x.kind === 'task') return taskRow(x.t);
  if (x.kind === 'bday') return card('var(--pink)', `${__('<b>Hoy cumple {0}</b>{1}', esc(x.c.name), x.age ? (' ' + __('· {0} años', x.age)) : '')}`, `<button class="btn sm amber" data-act="reconnect" data-id="${x.c.id}">${__('Saludarlo')}</button>`);
  if (x.kind === 'intro') { const late = introLate(x.i); const no = x.i.aOk === false || x.i.bOk === false;
    return card('var(--amber)', `<b>${esc(cname(x.i.a))} × ${esc(cname(x.i.b))}</b><br><span class="muted">${esc(x.wait)}</span>`, `<button class="btn sm" data-act="intro" data-a="${x.i.a}" data-b="${x.i.b}" data-t="${esc(x.i.type || 'negocio')}" data-why="${esc(x.i.reason || '')}">${__('Seguir la intro')}</button>`
      + (late && !late.reminded ? `<button class="btn sm amber" data-act="introremind" data-id="${x.i.id}" data-side="${late.side}" data-days="${late.days}">${__('Recordarle a {0}', esc(firstName(cname(x.i[late.side]))))}</button>` : '')
      + ((late && late.days >= 10) || no ? `<button class="btn sm" data-act="introarchiveid" data-id="${x.i.id}">${__('Archivar')}</button>` : '')); }
  if (x.kind === 'followup') return card('var(--green)', `<b>${__('¿Cómo salió la intro de {0} y {1}?', esc(cname(x.i.a)), esc(cname(x.i.b)))}</b><br><span class="muted">${__('Los presentaste hace {0} días.', daysSince(x.i.date))}</span>`, `<button class="btn sm" style="color:var(--green)" data-act="introst" data-id="${x.i.id}" data-v="dio_fruto">${__('Dio fruto')}</button><button class="btn sm" data-act="introst" data-id="${x.i.id}" data-v="no_funciono">${__('No funcionó')}</button><button class="btn sm" data-act="snooze" data-id="${x.i.id}">${__('Todavía no')}</button>`);
  if (x.kind === 'event') return card('var(--violet)', `<b>${esc(x.c.name)}</b>: ${esc(x.e.text)}${x.e.date ? ` <span class="muted">· ${fmtDate(x.e.date)}</span>` : ''}`, `<button class="btn sm amber" data-act="reconnect" data-id="${x.c.id}">${__('Escribirle')}</button><button class="btn sm" data-act="eventack" data-id="${x.c.id}" data-n="${x.n}">${__('Listo')}</button>`);
  if (x.kind === 'cold') { const lc = lastContact(x.c.id); return card('var(--frost)', `${__('<b>{0}</b> se enfría', esc(x.c.name))}<br><span class="muted">${lc ? __('hace {0} días', daysSince(lc)) : __('sin registro')} · ${esc(CLOSE[(x.c.closeness || 2) - 1].toLowerCase())}</span>`, `<button class="btn sm amber" data-act="reconnect" data-id="${x.c.id}">${__('Escribirle')}</button>`); }
  if (x.kind === 'sug') return card('var(--amber)', `<b>${__('Presentá a {0} y {1}', esc(cname(x.s.a)), esc(cname(x.s.b)))}</b><br><span class="muted">${esc(x.s.reason)}</span>`, `<button class="btn sm amber" data-act="intro" data-a="${x.s.a}" data-b="${x.s.b}" data-t="${x.s.type}" data-why="${esc(x.s.reason)}">${__('Presentar')}</button><button class="btn sm" data-act="dismiss" data-a="${x.s.a}" data-b="${x.s.b}" data-t="${x.s.type}" data-why="${esc(x.s.reason)}">No</button>`);
  if (x.kind === 'giveback') {
    const help = x.c.seeks ? whoSolves(x.c.seeks, x.c.id).find((h) => !related(h.c.id, x.c.id)) : null;
    return card('var(--green)', `<b>${__('Devolvé la mano a {0}', esc(x.c.name))}</b><br><span class="muted">${__('Te dio: {0}{1}{2}', esc(x.last.desc), x.last.date ? ` · ${fmtDate(x.last.date)}` : '', x.owed > 1 ? (' ' + __('· {0} favores sin devolver', x.owed)) : '')}</span>${help ? `<br>${__('Busca {0} y {1} lo puede ayudar.', esc(x.c.seeks), esc(help.c.name))}` : x.c.seeks ? `<br>${__('Busca {0}.', esc(x.c.seeks))}` : ''}`,
      `${help ? `<button class="btn sm amber" data-act="intro" data-a="${x.c.id}" data-b="${help.c.id}" data-t="puntual" data-why="${esc(x.c.seeks)}">${__('Presentarle a {0}', esc(firstName(help.c.name)))}</button>` : `<button class="btn sm amber" data-act="reconnect" data-id="${x.c.id}">${__('Escribirle')}</button>`}<button class="btn sm" data-act="addfavor" data-id="${x.c.id}">${__('Ya le devolví')}</button>`);
  }
  if (x.kind === 'trip') { const L = tripLocals(x.t).length; const where = esc(x.t.city || x.t.country);
    return card('var(--teal)', `<b>${x.n > 0 ? __('Viajás a {0} en {1} día{2}', where, x.n, x.n > 1 ? 's' : '') : __('Estás en {0}', where)}</b><br><span class="muted">${L ? __('{0} persona{1} de tu red {2}', L, L > 1 ? 's' : '', x.n > 0 ? __('para ver') : (L > 1 ? __('están ahí') : __('está ahí'))) : __('Nadie de tu red cargado ahí: mirá a quién pedirle contactos')}.</span>`, `<button class="btn sm primary" data-go="viaje/${x.t.id}">${__('Ver')}</button>`); }
  if (x.kind === 'gathering') return card('var(--violet)', `<b>${x.n ? __('Mañana') : __('Hoy')}: ${esc(x.e.title)}</b><br><span class="muted">${__('Van {0} de tu red. Mirá a quién buscar.', x.e.attendees.length)}</span>`, `<button class="btn sm primary" data-go="evento/${x.e.id}">${__('Ver')}</button>`);
  if (x.kind === 'gathered') return card('var(--violet)', `<b>${__('¿Con quién hablaste en {0}?', esc(x.e.title))}</b><br><span class="muted">${__('Anotalo y armá los seguimientos.')}</span>`, `<button class="btn sm primary" data-go="evento/${x.e.id}">${__('Anotar')}</button>`);
  if (x.kind === 'selfpend') return `<div>${selfPendingCard(x.c)}</div>`;
  if (x.kind === 'qrnew') return card('var(--teal)', `<b>${__('Te dejaron sus datos con tu QR')}</b><br>${x.cs.slice(0, 6).map((c) => `<span class="clickable" style="text-decoration:underline" data-go="contacto/${c.id}">${esc(c.name)}</span>`).join(', ')}${x.cs.length > 6 ? ' ' + __('y {0} más', x.cs.length - 6) : ''}<br><span class="tiny muted">${__('Quedaron como Conocido. Si alguno es más que eso, subilo, y anotá de qué hablaron mientras te acordás.')}</span>`, `<button class="btn sm" data-act="qrseen" data-id="${x.cs[0].id}">${__('Listo')}</button>`);
  if (x.kind === 'extask') return card('var(--amber)', `<b>${__('{0} te pide que le presentes a {1}', esc(x.a.from), esc(x.a.who.name || __('alguien de tu red')))}</b>${x.a.why ? `<br><span class="muted">${__('Para: {0}', esc(x.a.why))}</span>` : ''}<br><span class="tiny muted">${__('Si decís que sí, la intro queda en Conectar con el link para que {0} decida.', esc(firstName(x.a.who.name || '')))}</span>`, `<button class="btn sm amber" data-act="extaskyes" data-id="${x.a.id}">${__('Presentar')}</button><button class="btn sm" data-act="extaskno" data-id="${x.a.id}">${__('Ahora no')}</button>`);
  if (x.kind === 'thank') return card('var(--green)', `<b>${__('Contale a {0}', esc(x.p.name))}</b><br><span class="muted">${__('Te presentó a {0}, y la intro de {1} con {2} dio fruto.', esc(x.c.name), esc(firstName(x.c.name)), esc(x.other.name))}</span>`, `<button class="btn sm amber" data-act="thank" data-i="${x.i.id}" data-p="${x.p.id}" data-c="${x.c.id}">${__('Agradecerle')}</button><button class="btn sm" data-act="thankdone" data-i="${x.i.id}" data-p="${x.p.id}">${__('Listo')}</button>`);
  if (x.kind === 'stale') { const r = x.r; const who = r.fromId && C(r.fromId) ? C(r.fromId) : null; const name = who ? who.name : r.fromName || '';
    return card('var(--teal)', `<b>${name ? __('¿{0} sigue necesitando', esc(firstName(name))) : __('¿Seguís necesitando')} ${esc(r.need)}?</b><br><span class="muted">${__('Pedido abierto hace {0} días.', daysSince(r.date))}</span>`, `${who ? `<button class="btn sm amber" data-act="staleask" data-id="${r.id}">${__('Preguntarle')}</button>` : ''}<button class="btn sm" data-act="stalekeep" data-id="${r.id}">${__('Sigue')}</button><button class="btn sm" data-act="reqdone" data-id="${r.id}">${__('Ya está')}</button>`); }
  if (x.kind === 'profile') return card('var(--violet)', `<b>${__('¿A qué se dedica {0} y qué anda buscando?', esc(x.c.name))}</b><br><span class="muted">${__('Sin eso no aparece en sugerencias ni en pedidos.')}</span>`, `<button class="btn sm primary" data-act="profile" data-id="${x.c.id}">${__('Contame')}</button><button class="btn sm" data-act="profileskip" data-id="${x.c.id}">${__('No sé')}</button>`);
  if (x.kind === 'review') return card('var(--teal)', `${__('<b>Repaso de 5 minutos</b> {0}', gl('repaso'))}<br><span class="muted">${__('Confirmá qué anda buscando tu gente ({0} persona{1}), así las sugerencias siguen al día.', x.n, x.n === 1 ? '' : 's')}</span>`, `<button class="btn sm primary" data-act="revstart">${__('Empezar')}</button>`);
  return '';
}
function vHoy() {
  const d = new Date(); const items = hoyItems(); const inbox = S.data.inboxs.length; const soon = openTasks().filter((t) => t.due > today() && t.due <= addDays(today(), 7)); const undated = openTasks().filter((t) => !t.due);
  const ob = obState(); const hello = !ob.hidden && !Object.values(ob.steps).some(Boolean) && S.data.settings?.myName; // el primer día, la guía saluda
  let b = `<div class="row" style="justify-content:space-between;align-items:flex-end"><div><div class="eyebrow">${DIAS[d.getDay()]} ${d.getDate()} ${MES[d.getMonth()]}</div><h1>${hello ? __('Hola, {0}', esc(firstName(S.data.settings.myName))) : __('Hoy')}</h1></div>
    <div class="row m-only" style="gap:8px">${proEntry()}${S.ai ? `<button class="icon-btn" data-go="copiloto" aria-label="${__('Copiloto')}">${I.spark}</button>` : ''}<button class="icon-btn" data-go="ajustes" aria-label="${__('Ajustes')}">${I.gear}</button><button class="icon-btn" data-go="buscar" aria-label="${__('Buscar')}">${I.search}</button></div></div>`;
  if (!S.data.contacts.length) return shell(b + `<p class="sub" style="margin-top:6px">${__('Acá vas a ver cada día a quién escribirle, qué quedó pendiente y a quién conviene presentar. Primero, armemos tu red.')}</p>` + seedBanner() + tourCard() + obCard(), 'hoy');
  b += `<div class="${S.ai ? 'grid4' : 'grid3'} capture">${S.ai ? `<button class="card clickable cap" data-act="s-encuentro">${I.mic}<span>${__('Contar')}</span><small>${__('por voz')}</small></button><button class="card clickable cap" data-act="vcontact">${I.plus}<span>${__('Contacto')}</span><small>${__('voz o texto')}</small></button><label class="card clickable cap">${I.camera}<span>${__('Foto')}</span><small>${__('de tarjeta')}</small><input type="file" accept="image/*" id="photo-in" class="hidden"></label>` : `<button class="card clickable cap" data-act="s-encuentro">${I.mic}<span>${__('Encuentro')}</span><small>${__('una charla')}</small></button><button class="card clickable cap" data-act="s-newcontact">${I.plus}<span>${__('Contacto')}</span><small>${__('nuevo')}</small></button>`}<button class="card clickable cap" data-act="newtask">${I.check}<span>${__('Pendiente')}</span><small>${__('con aviso')}</small></button></div>`;
  b += sampleBanner() + (focus() ? agentStartCard() : obCard());
  if (window.RedPro) b += window.RedPro.hoyBanner();
  b += closeBanner();
  b += seedBanner() + seedNews();
  if (inbox) b += `<button class="banner" data-go="bandeja">${__('<b>{0}</b> para registrar (calendario, chats, atajos y mails) →', inbox)}</button>`;
  b += meetingsBlock();
  const ck = (focus() ? '' : goalCards()) + rondaCard() + checkinCard(); // en la comunidad no hay objetivos: esa pantalla no aparece
  b += `<div class="section">${items.length ? __('Para hoy · {0}', items.length) : __('Para hoy')}</div>` + ck;
  b += items.length ? items.map(hoyCard).join('') : `<div class="empty">${__('Todo al día. Buen momento para')} <span class="clickable" style="color:var(--teal)" data-go="conectar">${__('hacer una intro')}</span>.</div>`;
  if (soon.length) b += `<div class="section">${__('Esta semana · {0}', soon.length)}</div>` + soon.map((t) => taskRow(t, { snooze: false })).join('');
  if (undated.length) b += `<div class="section">${__('Sin fecha · {0}', undated.length)}</div>` + undated.slice(0, 10).map((t) => taskRow(t, { snooze: false })).join('');
  if (S.data.digest?.text) b += `<div class="section">${__('Tu semana')}</div><button class="card clickable" style="width:100%;text-align:left;color:inherit" data-go="resumen"><div class="small" style="color:var(--tx2);line-height:1.45">${esc(S.data.digest.text.slice(0, 200))}${S.data.digest.text.length > 200 ? '…' : ''}</div><div class="tiny" style="color:var(--teal);margin-top:6px">${__('Ver el resumen completo →')}</div></button>`;
  return shell(b, 'hoy');
}

// Reuniones de hoy (del calendario) con gente de tu red: brief antes de entrar
function loadMeetings() {
  const st = S.data.settings || {}; if (!S.authed || S.offline || !(st.icsUrl || st.icsEnv)) return;
  if (S.meetAt && Date.now() - S.meetAt < 15 * 60e3) return; S.meetAt = Date.now();
  api('GET', '/api/calendar/today').then((r) => { const was = JSON.stringify(S.meetings || []); S.meetings = r.meetings || []; if (route()[0] === 'hoy' && JSON.stringify(S.meetings) !== was) render(); }).catch(() => {});
}
function meetingsBlock() {
  const ms = (S.meetings || []).filter((m) => new Date(m.end).getTime() > Date.now() && m.contactIds.some((id) => C(id)));
  if (!ms.length) return '';
  const hm = (iso) => new Date(iso).toLocaleTimeString(RedI18n.locale, { hour: '2-digit', minute: '2-digit', hour12: false });
  return `<div class="section">${__('Reuniones de hoy · {0}', ms.length)}</div>` + ms.map((m) => {
    const people = m.contactIds.map(C).filter(Boolean); const now = new Date(m.start).getTime() <= Date.now();
    const briefs = S.ai ? people.filter((p) => !p.private).slice(0, 3) : [];
    return `<div class="card col" style="gap:8px"><div class="row" style="align-items:flex-start"><span class="small b" style="width:48px;flex:none;color:${now ? 'var(--green)' : 'var(--teal)'}">${now ? __('Ahora') : hm(m.start)}</span><div class="grow small" style="line-height:1.45"><b>${esc(m.title)}</b><br>${people.map((p) => `<span class="clickable" style="color:var(--tx2)" data-go="contacto/${p.id}">${esc(p.name)}</span>`).join(', ')}</div></div>${briefs.length ? `<div class="row" style="flex-wrap:wrap">${briefs.map((p) => `<button class="btn sm" data-act="brief" data-id="${p.id}">${__('{0} Brief{1}', I.spark, people.length > 1 ? (' ' + __('de') + ' ') + esc(firstName(p.name)) : '')}</button>`).join('')}</div>` : ''}</div>`;
  }).join('');
}
async function openBrief(id) {
  const c = C(id); if (!c) return;
  const dr = S.drafts['brief:' + id]; const fresh = dr && Date.now() - dr.at < 30 * 60e3; S.briefFor = id;
  openSheet(`<h2>${__('Antes de ver a {0}', esc(firstName(c.name)))}</h2><div class="${fresh ? 'answer' : 'empty'}" id="brief-box">${fresh ? esc(dr.text) : `<span class="spin"></span> ${__('Pensando…')}`}</div><button class="btn full" style="margin-top:14px" data-act="close">${__('Cerrar')}</button>`);
  if (!fresh) await aiJob('brief', '/api/ai/brief', { contactId: id }, { id }, { key: 'brief:' + id }).catch((e) => showBrief(e.message, 'small'));
}

// ---------------- REPASO SEMANAL ----------------
// 5 minutos: confirmar qué busca tu gente, así las sugerencias y los pedidos siguen al día
const reviewDue = () => { const r = S.data.settings?.reviewAt; return !r || daysSince(r) >= 7; };
function reviewList() {
  const fresh = (c) => !c.reviewedAt || daysSince(c.reviewedAt) >= 30;
  const seeking = S.data.contacts.filter((c) => c.seeks && fresh(c)).sort((a, b) => (b.closeness || 2) - (a.closeness || 2) || String(a.reviewedAt || '').localeCompare(String(b.reviewedAt || '')));
  const unknown = S.data.contacts.filter((c) => !c.seeks && (c.closeness || 2) >= 3 && fresh(c)).sort((a, b) => (b.closeness || 2) - (a.closeness || 2));
  return [...seeking.slice(0, 5), ...unknown].slice(0, 5).map((c) => c.id);
}
function vRepaso() {
  if (!S.rev) S.rev = { ids: reviewList(), i: 0, done: 0 };
  const R = S.rev; let b = header(__('Repaso de la semana'));
  while (R.i < R.ids.length && !C(R.ids[R.i])) R.i++;
  const c = C(R.ids[R.i]);
  if (!c) {
    if (!R.marked) { R.marked = true; S.data.settings.reviewAt = today(); api('PUT', '/api/settings', { reviewAt: today() }).catch(() => {}); }
    b += `<div class="empty" style="margin-top:20px"><div class="b" style="font-size:20px;color:var(--tx)">${__('Listo')}</div><div class="small" style="margin-top:6px;line-height:1.45">${__('{0}{1} Nos vemos la semana que viene.', R.done ? (__('Actualizaste {0} persona{1}.', R.done, R.done > 1 ? 's' : '') + ' ') : '', R.ids.length ? __('Las sugerencias ya usan lo nuevo.') : __('Tu red está al día.'))}</div><button class="btn primary" style="margin-top:14px" data-go="hoy">${__('Volver a Hoy')}</button></div>`;
    return shell(b, 'form');
  }
  b += `<div class="tiny muted" style="text-align:center;margin:4px 0 12px">${__('{0} de {1}', R.i + 1, R.ids.length)}</div><div class="card col" style="gap:12px;align-items:center;text-align:center;padding:22px 16px">${av(c, 'lg')}<div class="b clickable" style="font-size:18px" data-go="contacto/${c.id}">${esc(c.name)}</div>`;
  b += c.seeks
    ? `<div class="small" style="line-height:1.45">${__('¿Sigue buscando <b>{0}</b>?', esc(c.seeks))}</div><div class="col" style="width:100%"><button class="btn primary full" data-act="revyes" data-id="${c.id}">${__('Sí, sigue')}</button><button class="btn full" data-act="revgot" data-id="${c.id}">${__('Ya lo consiguió')}</button><button class="btn full" data-act="revchange" data-id="${c.id}">${__('Ahora busca otra cosa')}</button></div>`
    : `<div class="small" style="line-height:1.45">${__('¿Sabés qué anda buscando ahora?')}</div><div class="col" style="width:100%"><button class="btn primary full" data-act="revchange" data-id="${c.id}">${__('Sí, anotarlo')}</button></div>`;
  b += `<button class="btn sm" data-act="claimlink" data-id="${c.id}">${__('Que lo cuente {0}', esc(firstName(c.name)))}</button><button class="btn sm" style="border:none" data-act="revskip">${__('Saltear')}</button></div>`;
  return shell(b, 'form');
}
const revNext = (changed) => { S.rev.i++; if (changed) S.rev.done++; render(); };

function sheetThank(i, p, c) {
  const other = C(+i.a === c.id ? i.b : i.a); if (!other) return;
  const msg = __('¡Hola {0}! Te quería contar que gracias a que me presentaste a {1}, terminé conectándolo con {2} y salió algo muy bueno. ¡Gracias por eso!', firstName(p.name), c.name, other.name);
  openSheet(`<h2>${__('Contale a {0}', esc(firstName(p.name)))}</h2><p class="sub">${__('A quien te abre puertas le encanta saber que sirvió.')}</p><textarea id="th-msg" style="min-height:90px">${esc(msg)}</textarea>
  <div class="col" style="margin-top:10px"><button class="btn amber full" data-act="wa" data-c="${p.id}" data-src="th-msg">${__('Enviar por WhatsApp')}</button><button class="btn full" data-act="thankdone" data-i="${i.id}" data-p="${p.id}">${__('Ya le conté')}</button><button class="btn full" data-act="close">${__('Cancelar')}</button></div>`);
  S.thankCtx = { i: i.id, p: p.id, names: [c.name, other.name] }; draftMark('th-msg', msg, false);
}
// Completar un perfil: dictado o escrito, y Claude lo ordena en ofrece / busca / le interesa
function sheetProfile(c) {
  const noRub = !rubrosOf(c).length; const ai = S.ai && !c.private;
  openSheet(`<h2>${esc(c.name)}</h2><p class="sub">${ai ? __('Contalo como te salga y Claude lo ordena, o completalo directo.') : __('Con esto aparece en sugerencias y pedidos.')}</p><form id="fprof" data-id="${c.id}">
  ${ai ? `<textarea id="voice" style="min-height:80px" placeholder="${__('Ej: «es contadora, trabaja con pymes, busca clientes nuevos y le encanta el pádel»')}" aria-label="${__('Contá a qué se dedica')}"></textarea><div class="row" style="margin-top:6px"><button type="button" class="btn sm mic" id="micbtn" data-act="mic">${I.mic}<span>${__('Dictar')}</span></button><button type="button" class="btn sm" data-act="profai" data-id="${c.id}">${__('{0} Ordenar con Claude', I.spark)}</button></div>` : ''}
  ${noRub ? `<div class="grid2"><div><label for="pf-rub">${__('Rubro')}</label><input id="pf-rub" data-rubsug autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" placeholder="${__('Ej: Contabilidad')}"></div><div><label for="pf-role">${__('Rol')}</label><input id="pf-role" placeholder="${__('Ej: contadora')}" value="${esc(jobsOf(c)[0]?.role || '')}"></div></div>` : ''}
  ${!c.city || !c.country ? placeInputs(c, 'pf') : ''}
  <label for="pf-help">${__('Ofrece / puede ayudar con')}</label><input id="pf-help" value="${esc(c.canHelp || '')}" placeholder="${__('Ej: impuestos, sociedades')}">
  <label for="pf-seeks">${__('Ahora busca')}</label><input id="pf-seeks" value="${esc(c.seeks || '')}" placeholder="${__('Ej: clientes nuevos')}">
  <label for="pf-int">${__('Le interesa')}</label><input id="pf-int" value="${esc(c.interests || '')}" placeholder="${__('Ej: pádel')}">
  <div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow">${__('Guardar')}</button></div></form>`);
  const dr = S.drafts['pf:' + c.id]; if (dr) { delete S.drafts['pf:' + c.id]; fillProfile(dr); }
}

// ---------------- ÁRBOL DE PRESENTACIONES ----------------
// Quién te presentó a quién: cada uno cuelga de quien te lo presentó (o de vos si lo conociste directo)
function introTree() {
  if (_tree) return _tree;
  const kids = new Map(); const ids = new Set(S.data.contacts.map((c) => c.id));
  S.data.contacts.forEach((c) => { const p = c.introducedBy && ids.has(+c.introducedBy) && +c.introducedBy !== c.id ? +c.introducedBy : 0; if (!kids.has(p)) kids.set(p, []); kids.get(p).push(c.id); });
  const size = new Map();
  const count = (id, stack) => { if (size.has(id)) return size.get(id); stack.add(id); let n = 0; (kids.get(id) || []).forEach((k) => { if (!stack.has(k)) n += 1 + count(k, stack); }); stack.delete(id); size.set(id, n); return n; };
  S.data.contacts.forEach((c) => count(c.id, new Set()));
  // los que quedan en un círculo (A presentó a B y B a A) no cuelgan de nadie alcanzable: van arriba
  const reach = new Set(); const walk = (id) => (kids.get(id) || []).forEach((k) => { if (!reach.has(k)) { reach.add(k); walk(k); } }); walk(0);
  const roots = [...(kids.get(0) || []), ...S.data.contacts.filter((c) => !reach.has(c.id) && !(kids.get(0) || []).includes(c.id)).map((c) => c.id)];
  return (_tree = { kids, roots, size: (id) => size.get(id) || 0 });
}
function treeHtml(ids, depth, seen) {
  const t = introTree();
  return `<ul class="tree">${ids.slice().sort((a, b) => t.size(b) - t.size(a) || cname(a).localeCompare(cname(b))).map((id) => {
    if (seen.has(id)) return ''; seen.add(id); const c = C(id); const n = t.size(id); const ks = t.kids.get(id) || [];
    return `<li><span class="person clickable" data-go="contacto/${id}">${av(c, 'sm')}${esc(c.name)}</span>${n ? ` <span class="tiny muted">+${n}</span>` : ''}${ks.length && depth < 8 ? treeHtml(ks, depth + 1, seen) : ''}</li>`;
  }).join('')}</ul>`;
}
function vArbol(id) {
  const t = introTree();
  if (id) {
    const c = C(id); if (!c) return shell(header(__('Árbol')) + `<div class="empty">${__('No existe ese contacto.')}</div>`, 'form');
    const up = []; let x = c; const seen = new Set([c.id]); while (x.introducedBy && C(x.introducedBy) && !seen.has(+x.introducedBy)) { x = C(x.introducedBy); seen.add(x.id); up.unshift(x); }
    let b = header(__('Lo que vino de ') + esc(firstName(c.name)));
    if (up.length) b += `<div class="tiny muted" style="margin-bottom:8px">${__('Llegaste por: Vos → {0} → {1}', up.map((u) => `<span class="clickable" style="color:var(--teal)" data-go="arbol/${u.id}">${esc(u.name)}</span>`).join(' → '), esc(c.name))}</div>`;
    b += `<div class="card">${t.size(id) ? `<div class="small" style="margin-bottom:6px">${__('A través de {0} conociste a <b>{1}</b> persona{2}.', esc(firstName(c.name)), t.size(id), t.size(id) === 1 ? '' : 's')}</div>${treeHtml([id], 0, new Set())}` : `<div class="small muted">${__('{0} todavía no te presentó a nadie.', esc(firstName(c.name)))}</div>`}</div>`;
    return shell(b + `<button class="btn full" data-go="arbol">${__('Ver el árbol completo')}</button>`, 'form');
  }
  let b = header(__('Árbol de presentaciones'));
  const top = S.data.contacts.filter((c) => t.size(c.id) > 0).sort((a, b2) => t.size(b2.id) - t.size(a.id)).slice(0, 5);
  if (!top.length) return shell(b + `<div class="empty">${__('Cuando cargues "Te lo presentó" en tus contactos, acá vas a ver quién te abrió más puertas y cómo creció tu red.')}</div>`, 'form');
  b += `<div class="section">${__('Quién te abrió más puertas')}</div>` + top.map((c) => `<div class="card row clickable" data-go="arbol/${c.id}">${av(c)}<div class="grow"><div class="b">${esc(c.name)}</div><div class="tiny muted">${__('{0} directo{1} · {2} en total', (t.kids.get(c.id) || []).length, (t.kids.get(c.id) || []).length === 1 ? '' : 's', t.size(c.id))}</div></div><span class="muted">→</span></div>`).join('');
  const withKids = t.roots.filter((r) => t.size(r) > 0), alone = t.roots.filter((r) => !t.size(r));
  b += `<div class="section">${__('Cómo creció tu red')}</div><div class="card"><div class="small b" style="margin-bottom:4px">${__('Vos')}</div>${treeHtml(withKids, 0, new Set())}${alone.length ? `<details style="margin-top:8px"><summary class="small muted" style="cursor:pointer">${__('{0} que conociste directo y no te presentaron a nadie', alone.length)}</summary>${treeHtml(alone, 0, new Set())}</details>` : ''}</div>`;
  return shell(b, 'form');
}

// ---------------- VIAJES Y EVENTOS: por qué ver a alguien ----------------
const fmtRange = (a, b) => { if (!a) return ''; if (!b || a === b) return fmtDate(a); const [, m1, d1] = a.split('-'), [, m2] = b.split('-'); return m1 === m2 && a.slice(0, 4) === b.slice(0, 4) ? `${+d1}–${fmtDate(b)}` : `${fmtDate(a)} – ${fmtDate(b)}`; };
// Razones para buscar a alguien (en un viaje o en un evento), con un puntaje para ordenar
function meetReasons(c, solvers) {
  const r = []; let sc = (c.closeness || 2) * 0.5;
  const lc = lastContact(c.id), t = temperature(c);
  if (t != null && t >= 1) { r.push(__('hace {0} días que no hablan', daysSince(lc))); sc += 2; }
  S.data.requests.filter((q) => q.status !== 'resuelto' && q.fromId === c.id).slice(0, 1).forEach((q) => { r.push(__('te pidió {0}', q.need)); sc += 1.5; });
  openTasks().filter((k) => k.contactId === c.id).slice(0, 1).forEach((k) => { r.push(__('pendiente: {0}', taskTitle(k))); sc += 1.5; });
  const sol = solvers && solvers.get(c.id); if (sol) { r.push(__('puede ayudar con "{0}"', sol.need)); sc += 1.5; }
  const sg = suggestions().find((x) => x.a === c.id || x.b === c.id); if (sg) { r.push(__('debería conocer a {0}', firstName(cname(sg.a === c.id ? sg.b : sg.a)))); sc += 1; }
  if ((c.closeness || 2) >= 4) r.push('cercano');
  return { r, sc };
}
// quién de tu red resuelve cada pedido abierto (una vez por pantalla)
function solversMap() { const m = new Map(); S.data.requests.filter((q) => q.status !== 'resuelto').forEach((q) => whoSolves(q.need, q.fromId).slice(0, 2).forEach((x) => { if (!m.has(x.c.id)) m.set(x.c.id, q); })); return m; }
const tripLocals = (t) => S.data.contacts.filter((c) => (t.city ? K.samePlace(c, t) === 'city' : !!t.country && K.samePlace(c, t) !== ''));

function sheetTrip(t = {}) {
  openSheet(`<h2>${t.id ? __('Editar viaje') : __('Nuevo viaje')}</h2><form id="ftrip" data-id="${t.id || ''}">${placeInputs(t, 'tr')}
  <div class="grid2"><div><label for="tr-from">${__('Desde')}</label><input id="tr-from" type="date" required value="${esc(t.from || '')}"></div><div><label for="tr-to">${__('Hasta')}</label><input id="tr-to" type="date" value="${esc(t.to || '')}"></div></div>
  <label for="tr-notes">${__('Para qué vas (opcional)')}</label><input id="tr-notes" value="${esc(t.notes || '')}" placeholder="${__('Ej: feria de vinos, reuniones con inversores…')}">${window.RedPro ? window.RedPro.tripField(t) : ''}
  <div class="row" style="margin-top:14px">${t.id ? `<button type="button" class="btn danger" data-act="tripdel" data-id="${t.id}">${__('Borrar')}</button>` : ''}<button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow">${__('Guardar')}</button></div></form>`);
}
function vViajes() {
  const d0 = today(); const all = S.data.trips.slice().sort((a, b) => (a.from || '').localeCompare(b.from || ''));
  const up = all.filter((t) => (t.to || t.from || '') >= d0), past = all.filter((t) => (t.to || t.from || '') < d0).reverse();
  const row = (t) => { const L = tripLocals(t).length; return `<div class="card row clickable" data-go="viaje/${t.id}"><span style="color:var(--teal)">${I.pin}</span><div class="grow"><div class="b">${esc(K.placeOf(t) || __('Viaje'))}</div><div class="tiny muted">${__('{0} · {1} persona{2} de tu red', fmtRange(t.from, t.to), L, L === 1 ? '' : 's')}</div></div><span class="muted">→</span></div>`; };
  let b = header(__('Viajes'), `<button class="btn sm" data-act="newtrip">${__('+ Viaje')}</button>`);
  b += up.length ? up.map(row).join('') : `<div class="empty">${__('Cargá un viaje y te armo a quién ver allá, a quién presentar y a quién pedirle contactos.')}</div>`;
  if (past.length) b += `<div class="section">${__('Anteriores')}</div>` + past.slice(0, 10).map(row).join('');
  return shell(b, 'form');
}
function vViaje(id) {
  const t = S.data.trips.find((x) => x.id === id); if (!t) return shell(header(__('Viaje')) + `<div class="empty">${__('No existe ese viaje.')}</div>`, 'form');
  const where = t.city || t.country; const locals = tripLocals(t); const seen = new Set(t.seen || []); const solvers = solversMap();
  const ranked = locals.map((c) => ({ c, ...meetReasons(c, solvers) })).sort((a, b) => b.sc - a.sc);
  const msg = (c) => __('Hola {0}! Voy a estar en {1}{2}. ¿Te va que nos veamos?', firstName(c.name), where, t.from ? ` ${t.to && t.to !== t.from ? __('del {0} al {1}', fmtDate(t.from), fmtDate(t.to)) : `el ${fmtDate(t.from)}`}` : '');
  let b = header(esc(K.placeOf(t) || __('Viaje')), `<button class="btn sm" data-act="tripedit" data-id="${t.id}">${__('Editar')}</button>`);
  b += `<div class="small muted" style="margin-bottom:8px">${fmtRange(t.from, t.to)}${t.notes ? ' · ' + esc(t.notes) : ''}</div>`;
  b += `<div class="section">${__('Para ver · {0}', ranked.length)}</div>`;
  b += ranked.length ? ranked.map((x) => `<div class="card col" style="gap:6px"><div class="row">${av(x.c, 'sm')}<span class="grow small"><b class="clickable" data-go="contacto/${x.c.id}">${esc(x.c.name)}</b>${x.r.length ? `<br><span class="tiny muted">${esc(x.r.slice(0, 3).join(' · '))}</span>` : ''}</span></div><div class="row" style="flex-wrap:wrap">${seen.has(x.c.id) ? `<span class="tiny row" style="gap:4px;color:var(--green)">${__('{0}Lo viste', sv('<path d="M5 12l5 5L20 7"/>', 14))}</span>` : `<button class="btn sm amber" data-act="tripwrite" data-id="${x.c.id}" data-msg="${esc(msg(x.c))}" data-why="${esc('Viaje a ' + where)}">${__('Escribirle')}</button><button class="btn sm" data-act="tripseen" data-trip="${t.id}" data-id="${x.c.id}">${__('Lo vi')}</button>`}</div></div>`).join('')
    : `<div class="empty">${__('No tenés a nadie cargado en {0}. Si alguien vive ahí, cargale la ciudad en su ficha (o elegí varios en Buscar → Lugar).', esc(where))}</div>`;
  // presentar entre ellos aprovechando el viaje
  const ids = new Set(locals.map((c) => c.id)); const pairs = suggestions().filter((x) => ids.has(x.a) && ids.has(x.b)).slice(0, 3);
  if (pairs.length) b += `<div class="section">${__('Presentalos en persona')}</div>` + pairs.map((x) => `<div class="card col" style="gap:6px"><div class="small"><b>${esc(cname(x.a))} × ${esc(cname(x.b))}</b><br><span class="muted">${esc(x.reason)}</span></div><div><button class="btn sm amber" data-act="intro" data-a="${x.a}" data-b="${x.b}" data-t="${x.type}" data-why="${esc(x.reason)}">${__('Presentar')}</button></div></div>`).join('');
  // quién te puede abrir puertas allá: conoce a gente del lugar, o lo menciona
  const adj = adjacency(); const k = norm(where).trim(); const kre = new RegExp(`(^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`); // "Roma" no matchea "aroma"
  const bridges = S.data.contacts.filter((c) => !ids.has(c.id)).map((c) => ({ c, n: [...(adj.get(c.id) || [])].filter((x) => ids.has(x)).length, m: norm([offersText(c), c.notes, (c.events || []).map((e) => e.text).join(' ')].join(' ')).match(kre) })).filter((x) => x.n || x.m).sort((a, b) => b.n - a.n).slice(0, 5);
  // conocidos de tus contactos que están allá
  const xc = S.data.exts.filter((e) => extOk(e) && e.city && kre.test(norm(e.city)));
  xc.forEach((e) => { const x = bridges.find((y) => y.c.id === +e.via); if (x) (x.ext = x.ext || []).push(e); else if (!ids.has(+e.via)) bridges.push({ c: C(e.via), n: 0, ext: [e] }); });
  if (bridges.length) b += `<div class="section">${__('Te pueden abrir puertas allá')}</div>` + bridges.map((x) => `<div class="card row clickable" data-go="contacto/${x.c.id}">${av(x.c, 'sm')}<span class="grow small"><b>${esc(x.c.name)}</b><br><span class="tiny muted">${x.ext ? __('conoce allá a {0}', esc(x.ext.map(extTitle).join(', '))) : x.n ? __('conoce a {0} en {1}', x.n, esc(where)) : __('tiene que ver con {0}', esc(where))}</span></span></div>`).join('');
  if (S.ai) {
    const A = S.tripAi?.[t.id];
    b += `<div class="section">${__('Con Claude')}</div>`;
    if (A) b += `<div class="card col" style="gap:8px">${A.tip ? `<div class="small" style="line-height:1.45">${esc(A.tip)}</div>` : ''}${A.see.map((x) => `<div class="row small">${av(C(x.id), 'sm')}<span class="grow"><b class="clickable" data-go="contacto/${x.id}">${esc(cname(x.id))}</b><br><span class="tiny muted">${__('Verlo: {0}', esc(x.why))}</span></span></div>`).join('')}${A.ask.map((x) => `<div class="row small">${av(C(x.id), 'sm')}<span class="grow"><b class="clickable" data-go="contacto/${x.id}">${esc(cname(x.id))}</b><br><span class="tiny muted">${__('Pedirle contactos: {0}', esc(x.why))}</span></span></div>`).join('')}</div>`;
    b += `<button class="btn full" data-act="tripai" data-id="${t.id}">${I.spark} ${A ? __('Pensar de nuevo') : __('Pensar el viaje con Claude')}</button>`;
  }
  return shell(b, 'form');
}

function sheetGathering(e = {}) {
  openSheet(`<h2>${e.id ? __('Editar evento') : __('Nuevo evento')}</h2><form id="fgath" data-id="${e.id || ''}"><label for="ga-t">${__('Qué')}</label><input id="ga-t" required value="${esc(e.title || '')}" placeholder="${__('Ej: conferencia de fintech, cena de ex alumnos…')}">
  <div class="grid2"><div><label for="ga-d">${__('Cuándo')}</label><input id="ga-d" type="date" required value="${esc(e.date || '')}"></div><div><label for="ga-p">${__('Dónde (opcional)')}</label><input id="ga-p" value="${esc(e.place || '')}" placeholder="${__('Ej: Hotel Faena')}"></div></div>
  <label for="ga-n">${__('Notas (opcional)')}</label><input id="ga-n" value="${esc(e.notes || '')}" placeholder="${__('Qué querés sacar de este evento')}">
  <div class="row" style="margin-top:14px">${e.id ? `<button type="button" class="btn danger" data-act="gathdel" data-id="${e.id}">${__('Borrar')}</button>` : ''}<button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow">${__('Guardar')}</button></div></form>`);
}
function sheetAttendees(e) {
  const on = new Set(e.attendees || []);
  openSheet(`<h2>${__('Quiénes van')}</h2><form id="fatt" data-id="${e.id}"><label for="att-paste">${__('¿Tenés la lista de asistentes? Pegala (un nombre por línea)')}</label><textarea id="att-paste" style="min-height:70px" placeholder="${__('Ej:&#10;Paula Ríos&#10;Esteban Gil')}"></textarea>
  <label for="att-q">${__('O elegí de tu red')}</label><input id="att-q" type="search" placeholder="${__('Buscar…')}" autocomplete="off">
  <div class="col" id="att-list" style="gap:0;max-height:40vh;overflow:auto;margin-top:6px">${S.data.contacts.slice().sort((a, b) => (on.has(b.id) - on.has(a.id)) || a.name.localeCompare(b.name)).map((c) => `<label class="check att-row" data-n="${esc(norm(c.name + ' ' + rubrosOf(c).map((r) => r.name).join(' ')))}"><input type="checkbox" class="att-c" value="${c.id}" ${on.has(c.id) ? 'checked' : ''}><span>${esc(c.name)}</span></label>`).join('')}</div>
  <div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow">${__('Guardar')}</button></div></form>`);
}
// ---------------- tu QR: quien conocés en persona te deja sus datos ----------------
// Lo escanea con la cámara, completa en su teléfono y queda en tu red. Si hay un evento de hoy (o ayer/mañana), lo
// anota ahí como alguien con quien hablaste. Mientras está abierto, va mostrando quiénes llegaron.
const meetEvents = () => S.data.gatherings.filter((e) => e.date && Math.abs(daysUntil(e.date)) <= 1).sort((a, b) => Math.abs(daysUntil(a.date)) - Math.abs(daysUntil(b.date)) || b.id - a.id);
const meetUrl = (ev) => { const l = S.data.settings?.meetLink; return l && l.enabled ? `${location.origin}/conoceme/${l.token}${ev ? '?e=' + ev.id : ''}` : ''; };
function sheetMeet(evId) {
  const l = S.data.settings?.meetLink;
  if (!l || !l.enabled) return openSheet(`<h2>${__('Tu QR')}</h2><p class="sub">${__('Mostralo cuando conocés a alguien: lo escanea con la cámara, deja sus datos desde su teléfono y queda en tu red, sin que tipees nada. Si estás en un evento, lo anota ahí.')}</p><div class="col"><button class="btn primary full" data-act="meeton">${__('Crear mi QR')}</button><button class="btn full" data-act="close">${__('Cancelar')}</button></div>`);
  const evs = meetEvents(); const ev = evId === 0 ? null : evs.find((e) => e.id === +evId) || (evId == null ? evs[0] || null : null);
  const url = meetUrl(ev); const prev = S.meetOpen;
  openSheet(`<h2>${__('Tu QR')}</h2><p class="sub">${ev ? __('Que lo escaneen con la cámara: quedan en tu red y anotados en {0}.', esc(ev.title)) : __('Que lo escaneen con la cámara: dejan sus datos y quedan en tu red.')}</p>
  ${evs.length ? `<div class="chips" style="flex-wrap:wrap;padding-bottom:8px">${evs.map((e) => `<button class="chip${ev && ev.id === e.id ? ' on' : ''}" data-act="meetev" data-v="${e.id}">${esc(e.title)}</button>`).join('')}<button class="chip${ev ? '' : ' on'}" data-act="meetev" data-v="0">${__('Sin evento')}</button></div>` : ''}
  <div id="meet-qr" class="qr-box">${RedQR.svg(url, { label: __('Código QR para dejarte sus datos') })}</div>
  <div id="meet-got" class="col" style="gap:4px;margin-top:10px" aria-live="polite"></div>
  <div class="row" style="margin-top:10px"><code class="grow tiny muted" style="word-break:break-all">${esc(url)}</code><button class="icon-btn" style="width:36px;height:36px" data-act="sharelink" data-v="${esc(url)}" aria-label="${__('Compartir link')}">${I.copy}</button></div>
  <div class="col" style="margin-top:12px"><button class="btn full" data-act="close">${__('Listo')}</button></div>`);
  S.meetOpen = { ev: ev ? ev.id : 0, after: prev ? prev.after : null, got: prev ? prev.got : [] };
  meetGot(); meetPoll();
}
function meetGot() {
  const box = document.getElementById('meet-got'); const m = S.meetOpen; if (!box || !m) return;
  box.innerHTML = m.got.map((p) => `<div class="row small" style="gap:6px;color:var(--green)">${sv('<path d="M5 12l5 5L20 7"/>', 16)}<span>${__('{0} te dejó sus datos', esc(p.name))}</span></div>`).join('');
}
async function meetPoll() {
  clearTimeout(S.meetT); const m = S.meetOpen; if (!m) return;
  if (!document.getElementById('meet-qr')) { S.meetOpen = null; return; } // se cerró
  if (document.visibilityState === 'visible' && navigator.onLine !== false) {
    try {
      const r = await api('GET', '/api/meet/recent' + (m.after != null ? '?after=' + m.after : ''));
      if (S.meetOpen !== m) return;
      if (m.after == null) m.after = r.last; else { m.after = r.last; const fresh = r.people.filter((p) => !m.got.some((x) => x.id === p.id)); fresh.forEach((p) => { m.got.push(p); toast(__('{0} te dejó sus datos', p.name)); }); meetGot(); if (fresh.length) reload().then(render).catch(() => {}); } // la pantalla de abajo (Hoy, el evento) ya los muestra
    } catch (_) { /* sin conexión: sigue mostrando el QR */ }
  }
  S.meetT = setTimeout(meetPoll, 5000);
}
// Hoy: los que llegaron por el QR en los últimos días, para completarlos (cercanía, notas)
const QR_SEEN = 'red.qrseen';
const meetNew = () => S.data.contacts.filter((c) => c.source === 'qr' && c.metAt && daysSince(c.metAt) <= 3 && c.id > (+LS.get(QR_SEEN, 0) || 0)).sort((a, b) => b.id - a.id);
function vEventos() {
  const d0 = today(); const all = S.data.gatherings.slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const up = all.filter((e) => (e.date || '') >= d0), past = all.filter((e) => (e.date || '') < d0).reverse();
  const row = (e) => `<div class="card row clickable" data-go="evento/${e.id}"><span style="color:var(--violet)">${I.today}</span><div class="grow"><div class="b">${esc(e.title)}</div><div class="tiny muted">${__('{0}{1} · {2} de tu red{3}', fmtDate(e.date), e.place ? ' · ' + esc(e.place) : '', (e.attendees || []).length, (e.met || []).length ? (' ' + __('· hablaste con {0}', e.met.length)) : '')}</div></div><span class="muted">→</span></div>`;
  let b = header(__('Eventos'), `<button class="btn sm" data-act="newgathering">${__('+ Evento')}</button>`);
  b += up.length ? up.map(row).join('') : `<div class="empty">${__('Cargá un evento con quiénes van: te digo a quién buscar y qué intros hacer ahí mismo, y después te armo los seguimientos.')}</div>`;
  if (past.length) b += `<div class="section">${__('Anteriores')}</div>` + past.slice(0, 15).map(row).join('');
  return shell(b, 'form');
}
function vEvento(id) {
  const e = S.data.gatherings.find((x) => x.id === id); if (!e) return shell(header(__('Evento')) + `<div class="empty">${__('No existe ese evento.')}</div>`, 'form');
  const att = (e.attendees || []).map(C).filter(Boolean); const ids = new Set(att.map((c) => c.id)); const after = e.date && e.date <= today();
  const met = new Set(e.met || []), fol = new Set(e.followed || []); const un = (S.evUnmatched || {})[e.id] || [];
  let b = header(esc(e.title), `<button class="btn sm" data-act="gathedit" data-id="${e.id}">${__('Editar')}</button>`);
  b += `<div class="small muted" style="margin-bottom:8px">${fmtDate(e.date)}${e.place ? ' · ' + esc(e.place) : ''}${e.notes ? ' · ' + esc(e.notes) : ''}</div>`;
  if (e.date && Math.abs(daysUntil(e.date)) <= 1) b += `<button class="btn full" style="margin-bottom:10px" data-act="meet" data-id="${e.id}">${I.qr} ${__('Mostrar mi QR: que te dejen sus datos')}</button>`;
  b += `<div class="sec-row"><div class="section">${__('Van de tu red · {0}', att.length)}</div><button class="btn sm" data-act="gathatt" data-id="${e.id}">${__('+ Agregar')}</button></div>`;
  b += att.length ? `<div class="tags">${att.map((c) => `<span class="person clickable" data-go="contacto/${c.id}">${av(c, 'sm')}${esc(c.name)}</span>`).join('')}</div>` : `<div class="small muted">${__('Agregá quiénes van (o pegá la lista de asistentes).')}</div>`;
  if (un.length) b += `<div class="card col" style="margin-top:8px;gap:6px"><div class="small">${__('No están en tu red: {0}', esc(un.join(', ')))}</div><div><button class="btn sm" data-act="gathcreate" data-id="${e.id}">${__('Agregarlos como contactos')}</button></div></div>`;
  if (after) {
    b += `<div class="section">${__('¿Con quién hablaste?')}</div>`;
    b += att.length ? `<div class="card col" style="gap:0">${att.map((c) => `<label class="check"><input type="checkbox" class="ev-met" value="${c.id}" ${met.has(c.id) ? 'checked' : ''}><span>${esc(c.name)}</span></label>`).join('')}<button class="btn primary" style="margin-top:8px" data-act="gathmet" data-id="${e.id}">${__('Guardar')}</button></div>` : '';
    const M = [...met].map(C).filter(Boolean);
    if (M.length) {
      b += `<div class="sec-row"><div class="section">${__('Seguimientos · {0}/{1}', M.filter((c) => fol.has(c.id)).length, M.length)}</div>${M.some((c) => !fol.has(c.id) && !openTasks().some((t) => t.contactId === c.id && t.gatherId === e.id)) ? `<button class="btn sm" data-act="gathtasks" data-id="${e.id}">${__('Pendientes para todos')}</button>` : ''}</div>`;
      b += M.map((c) => `<div class="card row">${av(c, 'sm')}<span class="grow small"><b class="clickable" data-go="contacto/${c.id}">${esc(c.name)}</b></span>${fol.has(c.id) ? `<span class="tiny row" style="gap:4px;color:var(--green)">${__('{0}Le escribiste', sv('<path d="M5 12l5 5L20 7"/>', 14))}</span>` : `<button class="btn sm amber" data-act="gathwrite" data-ev="${e.id}" data-id="${c.id}">${__('Escribirle')}</button>`}</div>`).join('');
    }
  }
  if (!after || !(e.met || []).length) {
    const solvers = solversMap(); const ranked = att.map((c) => ({ c, ...meetReasons(c, solvers) })).filter((x) => x.r.length).sort((a, b) => b.sc - a.sc).slice(0, 8);
    if (ranked.length) b += `<div class="section">${__('A quién buscar')}</div>` + ranked.map((x) => `<div class="card row">${av(x.c, 'sm')}<span class="grow small"><b class="clickable" data-go="contacto/${x.c.id}">${esc(x.c.name)}</b><br><span class="tiny muted">${esc(x.r.slice(0, 3).join(' · '))}</span></span></div>`).join('');
    const pairs = suggestions().filter((x) => ids.has(x.a) && ids.has(x.b)).slice(0, 4);
    if (pairs.length) b += `<div class="section">${__('Presentalos ahí mismo')}</div>` + pairs.map((x) => `<div class="card col" style="gap:6px"><div class="small"><b>${esc(cname(x.a))} × ${esc(cname(x.b))}</b><br><span class="muted">${esc(x.reason)}</span></div><div><button class="btn sm amber" data-act="intro" data-a="${x.a}" data-b="${x.b}" data-t="${x.type}" data-why="${esc(x.reason)}">${__('Presentar')}</button></div></div>`).join('');
    if (S.ai && att.length) {
      const A = S.gathAi?.[e.id];
      if (A) b += `<div class="section">${__('Con Claude')}</div><div class="card col" style="gap:8px">${A.seek.map((x) => `<div class="small"><b>${esc(cname(x.id))}</b>: <span class="muted">${esc(x.why)}</span></div>`).join('')}${A.intros.map((x) => `<div class="small">${__('Presentá a <b>{0}</b> y <b>{1}</b>:', esc(cname(x.a)), esc(cname(x.b)))} <span class="muted">${esc(x.why)}</span></div>`).join('')}${A.talk.length ? `<div class="small"><span class="muted">${__('Para abrir conversaciones:')}</span><br>${A.talk.map((t) => '· ' + esc(t)).join('<br>')}</div>` : ''}</div>`;
      b += `<button class="btn full" data-act="gathai" data-id="${e.id}">${I.spark} ${A ? __('Pensar de nuevo') : __('Preparar el evento con Claude')}</button>`;
    }
  }
  return shell(b, 'form');
}

// ---------------- BORRAR CONTACTOS ----------------
// Solo lo importado (todo, o lo de un día si importaste más de una vez): lo que cargaste a mano, por voz o con tu QR no se
// toca. Va a la papelera: se recupera durante 30 días, de a uno o todo junto.
function wipeGroups() {
  const cs = S.data.contacts.filter((c) => !c.host); const imp = cs.filter((c) => c.source === 'import'); const out = [];
  const days = new Map(); imp.forEach((c) => { const t = c.createdAt ? new Date(c.createdAt) : null; if (t) t.setMinutes(t.getMinutes() - t.getTimezoneOffset()); const d = t && !isNaN(t) ? t.toISOString().slice(0, 10) : ''; if (d) days.set(d, [...(days.get(d) || []), c.id]); });
  if (imp.length) out.push({ k: 'imp', ids: imp.map((c) => c.id), t: __('Todos los importados'), sub: __('{0} contacto{1}', imp.length, imp.length === 1 ? '' : 's') });
  if (days.size > 1) [...days.entries()].sort((a, b) => b[0].localeCompare(a[0])).forEach(([d, ids]) => out.push({ k: 'd' + d, ids, t: __('Los que importaste el {0}', fmtDate(d)), sub: __('{0} contacto{1}', ids.length, ids.length === 1 ? '' : 's') }));
  return out;
}
function sheetWipe() {
  const gs = wipeGroups();
  openSheet(`<h2>${__('Borrar contactos importados')}</h2><p class="sub">${__('Solo los que trajiste al importar tu agenda: los que cargaste a mano, por voz o con tu QR no se tocan. Van a la papelera y los recuperás durante 30 días, de a uno o todos juntos.')}</p>
  <div class="col">${gs.map((g) => `<button class="btn full opt" data-act="wipepick" data-v="${g.k}"><b>${esc(g.t)}</b><span class="tiny muted">${esc(g.sub)}</span></button>`).join('')}<button class="btn full" data-act="close">${__('Cancelar')}</button></div>`);
}
function sheetWipeConfirm(g) {
  S.wipe = g; const names = g.ids.slice(0, 4).map((id) => cname(id)).filter(Boolean);
  openSheet(`<h2>${__('¿Borrar {0} contacto{1}?', g.ids.length, g.ids.length === 1 ? '' : 's')}</h2><p class="sub">${esc(g.t)}${names.length ? ': ' + esc(names.join(', ')) + (g.ids.length > names.length ? ' ' + __('y {0} más', g.ids.length - names.length) : '') : ''}.<br>${__('Se van con sus encuentros, intros y favores a la papelera, y los podés recuperar durante 30 días.')}</p>
  <label for="wipe-ok">${__('Escribí {0} para confirmar', `<b>${__('BORRAR')}</b>`)}</label><input id="wipe-ok" autocomplete="off" autocapitalize="characters">
  <div class="row" style="margin-top:14px"><button class="btn grow" data-act="wipe">${__('Volver')}</button><button class="btn danger grow" data-act="wipego" disabled>${__('Borrar {0}', g.ids.length)}</button></div>`);
  document.getElementById('wipe-ok').focus();
}
// ---------------- PAPELERA ----------------
function vPapelera() {
  const t = (S.data.trash || []).slice().sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)));
  let b = header(__('Papelera'), t.length > 1 ? `<button class="btn sm" data-act="trashall">${__('Recuperar todos')}</button>` : '') + `<div class="small muted" style="margin-bottom:10px;line-height:1.45">${__('Los contactos borrados quedan acá 30 días con sus vínculos, intros y favores. Después se borran solos.')}</div>`;
  b += t.length ? t.map((c) => { const left = Math.max(0, 30 - daysSince(String(c.deletedAt).slice(0, 10))); return `<div class="card row">${av(c)}<div class="grow"><div class="b">${esc(c.name)}</div><div class="tiny muted">${__('Borrado el {0} · se elimina en {1} día{2}', fmtDate(String(c.deletedAt).slice(0, 10)), left, left === 1 ? '' : 's')}</div></div><button class="btn sm" data-act="trashrestore" data-id="${c.id}">${__('Recuperar')}</button><button class="icon-btn" style="width:36px;height:36px" data-act="trashpurge" data-id="${c.id}" aria-label="${__('Borrar {0} para siempre', esc(c.name))}">${I.x}</button></div>`; }).join('') : `<div class="empty">${__('La papelera está vacía.')}</div>`;
  return shell(b, 'form');
}
// sin conexión no se puede recargar: sacar al contacto (y lo que cuelga de él) de lo que se ve
function dropLocal(id) {
  const D = S.data; const c = C(id); if (c) D.trash = [...(D.trash || []), { id: c.id, name: c.name, rubros: c.rubros || [], deletedAt: new Date().toISOString() }];
  D.contacts = D.contacts.filter((x) => x.id !== id); D.relations = D.relations.filter((r) => r.a !== id && r.b !== id);
  D.intros = D.intros.filter((r) => r.a !== id && r.b !== id); D.favors = D.favors.filter((f) => f.contactId !== id); invalidate();
}
async function restoreContact(id) { const c = await api('POST', `/api/contacts/${id}/restore`); await reload(); toast(__('{0} volvió a tu red', c.name)); go('contacto/' + id); }
async function bulkUpdate(patch, msg) {
  const ids = [...(S.sel || [])]; if (!ids.length) return;
  const r = await api('POST', '/api/contacts/bulk-update', { ids, ...patch }); await reload();
  toast(msg(r.updated.length)); render();
}
// ¿Por qué no? Cada motivo enseña algo distinto
function sheetDismiss(d) {
  const a = C(d.a), b = C(d.b); if (!a || !b) return;
  const opt = (v, t, sub) => `<button class="btn full opt" data-act="dismisswhy" data-v="${v}" data-a="${a.id}" data-b="${b.id}" data-t="${esc(d.t || '')}" data-why="${esc(d.why || '')}"><b>${t}</b><span class="tiny muted">${sub}</span></button>`;
  openSheet(`<h2>${__('¿Por qué no?')}</h2><p class="sub">${__('{0} × {1}. Así la app aprende qué te sirve.', esc(a.name), esc(b.name))}</p>
  <label for="dw-note">${__('Contame por qué (opcional)')}</label><textarea id="dw-note" maxlength="300" style="min-height:56px" placeholder="${__('Ej: compiten por los mismos clientes · {0} ya no hace eso · se pelearon', esc(firstName(a.name)))}"></textarea>
  <div class="tiny muted" style="margin:4px 0 10px;line-height:1.4">${S.data.settings?.aiNotes === false ? __('Escribí el motivo si querés y elegí abajo qué hago con la sugerencia. Queda guardado en tu red; no se lo paso a Claude porque apagaste las notas.') : __('Escribí el motivo si querés y elegí abajo qué hago con la sugerencia. Lo que cuentes se lo paso a Claude para que no proponga cruces parecidos.')}</div><div class="col">
  ${opt('conocidos', __('Ya se conocen'), __('Lo anoto como vínculo y no la sugiero más'))}
  ${opt('sin-sentido', __('No tiene sentido'), __('Voy a sugerir menos cruces como este'))}
  ${opt('momento', __('No es el momento'), __('Te la vuelvo a sugerir en un mes'))}
  ${opt('miedo', __('No me animo / no quiero'), __('No la sugiero más'))}
  <button class="btn full" data-act="close">${__('Cancelar')}</button></div>`);
}

// ---------------- intros con doble opt-in, paso a paso ----------------
// estados: consultando (con aAsked/aOk/bAsked/bOk) → hecha → dio_fruto / no_funciono; o descartada si alguno dijo que no
// Lo que contó cada uno desde su link sobre si le sirvió (o nada, si no contestó)
const saidOutcome = (i, side) => i.optin?.[side]?.outcome || null;
function followupCard(i) {
  const said = ['a', 'b'].map((s) => [s, saidOutcome(i, s)]).filter(([, o]) => o);
  const lines = said.map(([s, o]) => `<div class="tiny" style="color:${o === 'si' ? 'var(--green)' : 'var(--amber)'}">${o === 'si' ? __('{0} contó que le sirvió', esc(firstName(cname(i[s])))) : __('{0} contó que no le sirvió', esc(firstName(cname(i[s]))))}</div>`).join('');
  const yes = said.some(([, o]) => o === 'si'), no = said.some(([, o]) => o === 'no');
  return `<div class="card col"><div class="small"><b>${esc(cname(i.a))} × ${esc(cname(i.b))}</b> <span class="tiny muted">${__('· presentados hace {0} días', daysSince(i.date))}</span></div>${lines}<div class="row"><button class="btn sm grow${yes ? ' primary' : ''}" style="${yes ? '' : 'color:var(--green)'}" data-act="introst" data-id="${i.id}" data-v="dio_fruto">${__('Dio fruto')}</button><button class="btn sm grow${no && !yes ? ' primary' : ''}" data-act="introst" data-id="${i.id}" data-v="no_funciono">${__('No funcionó')}</button><button class="btn sm" data-act="snooze" data-id="${i.id}">${__('Todavía no')}</button></div>${said.length < 2 ? `<button class="btn sm" data-act="askoutcome" data-id="${i.id}">${__('Preguntarles cómo les fue')}</button>` : ''}</div>`;
}
// Pedirles a los dos (a quien no contestó) que cuenten cómo les fue, con su link de siempre
async function sheetAskOutcome(i) {
  const sides = ['a', 'b'].filter((s) => !saidOutcome(i, s) && C(i[s]));
  // el motivo que va a leer en su link, dicho para esa persona (igual que en el link de sí o no): nunca el de la intro tal cual
  for (const s of sides) if (!i.optin?.[s]?.token) { const x = C(i[s]), y = C(i[s === 'a' ? 'b' : 'a']); const r = await api('POST', `/api/intro/${i.id}/optin`, { side: s, why: y ? introWhy(x, y, i.reason) : '' }); i.optin = { ...(i.optin || {}), [s]: { ...(i.optin?.[s] || {}), token: r.token } }; }
  const msg = (s) => { const x = C(i[s]), y = C(i[s === 'a' ? 'b' : 'a']); return __('Hola {0}! ¿Cómo te fue con {1}? Contame acá con un toque, me sirve para saber a quién presentarte: {2}', firstName(x.name), y ? y.name : '', `${location.origin}/si/${i.optin[s].token}`); };
  openSheet(`<h2>${__('¿Cómo les fue?')}</h2><p class="sub">${__('Cada uno contesta desde su link. Te aviso y queda anotado en la intro.')}</p>${sides.map((s) => `<label for="ao-${s}">${__('Para {0}', esc(firstName(cname(i[s]))))}</label><textarea id="ao-${s}" style="min-height:70px">${esc(msg(s))}</textarea><div class="row" style="margin-top:6px"><button class="btn sm" data-act="wa" data-c="${i[s]}" data-src="ao-${s}">${__('Enviar por WhatsApp')}</button></div>`).join('')}<div class="col" style="margin-top:12px"><button class="btn full" data-act="close">${__('Listo')}</button></div>`);
}
// Quién no contestó todavía y hace cuántos días (para recordarle o, pasados 10, archivar). null si nadie está demorado.
function introLate(i) {
  if (i.aOk === false || i.bOk === false || (i.aOk && i.bOk)) return null;
  for (const s of ['a', 'b']) { const ref = i[s + 'AskedAt'] || i.askedAt || i.date; if (i[s + 'Asked'] && i[s + 'Ok'] == null && ref && daysSince(ref) >= 2) return { side: s, days: daysSince(ref), reminded: i[s + 'RemindedAt'] && daysSince(i[s + 'RemindedAt']) < 3 }; }
  return null;
}
function introWaiting(i) {
  const A = firstName(cname(i.a)), B = firstName(cname(i.b));
  if (i.aOk === false || i.bOk === false) return __('{0} dijo que no: archivala', i.aOk === false ? A : B);
  if (i.aOk && i.bOk) return __('Los dos dijeron que sí: falta presentarlos');
  const late = (s) => { const ref = i[s + 'AskedAt'] || i.askedAt || i.date; return i[s + 'Asked'] && i[s + 'Ok'] == null && ref && daysSince(ref) >= 2 ? daysSince(ref) : 0; };
  if (late('a')) return __('{0} no contestó todavía (hace {1} días)', A, late('a'));
  if (late('b')) return __('{0} no contestó todavía (hace {1} días)', B, late('b'));
  const ref = i.askedAt || i.date;
  if ((!i.aAsked || !i.bAsked) && ref && daysSince(ref) >= 2) return __('Falta preguntarle a {0}', !i.aAsked ? A : B);
  return '';
}
const introFor = (a, b) => S.data.intros.find((i) => pairKey(i.a, i.b) === pairKey(a, b) && i.status === 'consultando');
function introStepper(i, a, b) {
  const st = (asked, ok, who) => ok === true ? `<span style="color:var(--green)">${__('{0} dijo que sí', esc(firstName(who.name)))}</span>` : ok === false ? `<span style="color:var(--red)">${__('{0} dijo que no', esc(firstName(who.name)))}</span>` : asked ? `<span style="color:var(--amber)">${__('Esperando a {0}', esc(firstName(who.name)))}</span>` : `<span class="muted">${__('Falta preguntarle a {0}', esc(firstName(who.name)))}</span>`;
  const btns = (side, ok) => `<div class="row" style="gap:6px"><button class="btn sm ${ok === true ? 'primary' : ''}" data-act="introok" data-side="${side}" data-v="1">${__('Dijo que sí')}</button><button class="btn sm ${ok === false ? 'danger' : ''}" data-act="introok" data-side="${side}" data-v="0">${__('Dijo que no')}</button></div>`;
  return `<div class="card col steps-intro" style="gap:8px"><div class="tiny muted">${__('Estado')}</div><div class="small">1 · ${st(i?.aAsked, i?.aOk, a)}</div>${i?.aAsked ? btns('a', i.aOk) : ''}<div class="small">2 · ${st(i?.bAsked, i?.bOk, b)}</div>${i?.bAsked ? btns('b', i.bOk) : ''}<div class="small">3 · ${i?.aOk && i?.bOk ? `<b>${__('Listo para presentarlos')}</b>` : `<span class="muted">${__('Presentarlos cuando los dos digan que sí')}</span>`}</div></div>`;
}
const VALUE_KINDS = [['negocio', __('Negocio')], ['cliente', __('Cliente')], ['trabajo', __('Trabajo')], ['socio', __('Socio')], ['inversion', __('Inversión')], ['proveedor', __('Proveedor')], ['amistad', __('Amistad')], ['otro', __('Otro')]];
function sheetValue(i) {
  const v = i.value || {};
  openSheet(`<h2>${__('¿Qué generó?')}</h2><p class="sub">${__('{0} × {1}. Así ves el impacto real de tus intros.', esc(cname(i.a)), esc(cname(i.b)))}</p><form id="fvalue" data-id="${i.id}"><div class="chips" style="flex-wrap:wrap" role="group" aria-label="${__('Tipo de resultado')}">${VALUE_KINDS.map(([k, l]) => `<button type="button" class="chip ${v.kind === k ? 'on' : ''}" data-act="valkind" data-v="${k}">${l}</button>`).join('')}</div>
  <label for="v-amount">${__('Monto aproximado en USD (opcional)')}</label><input id="v-amount" type="number" inputmode="decimal" min="0" step="any" value="${esc(v.amount ?? '')}" placeholder="0">
  <label for="v-note">${__('Nota (opcional)')}</label><input id="v-note" value="${esc(v.note || '')}" placeholder="${__('Ej: cerraron la obra del local')}">
  <div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">${__('Ahora no')}</button><button type="submit" class="btn primary grow">${__('Guardar')}</button></div></form>`);
}
function valueSummary() {
  const won = S.data.intros.filter((i) => i.status === 'dio_fruto'); if (!won.length) return '';
  const by = new Map(); let total = 0; won.forEach((i) => { const k = i.value?.kind || __('sin dato'); by.set(k, (by.get(k) || 0) + 1); total += +i.value?.amount || 0; });
  const label = (k) => (VALUE_KINDS.find((x) => x[0] === k) || [k, k === 'sin dato' ? __('Sin detalle') : k])[1];
  return `<div class="card"><div class="tiny muted" style="margin-bottom:8px">${__('Valor que generaron tus intros')}</div>${total ? `<div class="big" style="color:var(--green)">${__('USD {0}', Math.round(total).toLocaleString(RedI18n.locale))}</div>` : ''}<div class="tags" style="margin-top:6px">${[...by.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `<span class="tag">${esc(label(k))} · ${n}</span>`).join('')}</div></div>`;
}

// ---------------- novedades de vida ----------------
function sheetEvent(id) {
  openSheet(`<h2>${__('Novedad de {0}', esc(firstName(cname(id))))}</h2><form id="fevent" data-id="${id}"><label for="ev-t">${__('Qué pasó')}</label><input id="ev-t" required placeholder="${__('Ej: cambió de trabajo, se mudó, tuvo un hijo…')}"><label for="ev-d">${__('Cuándo')}</label><input id="ev-d" type="date" value="${today()}">
  <div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow">${__('Guardar')}</button></div></form>`);
}

// ---------------- foto: tarjeta personal, nota o captura ----------------
async function photoToDataUrl(file) {
  const img = await createImageBitmap(file).catch(() => null);
  if (!img) { if (file.size > 4e6) throw new Error(__('La foto es muy grande')); return await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); }); }
  const k = Math.min(1, 1600 / Math.max(img.width, img.height)); const cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height); return cv.toDataURL('image/jpeg', 0.85);
}
async function processPhoto(file) {
  if (!file) return;
  if (!S.ai) { toast(__('Para leer fotos hace falta la IA activada')); return; }
  toast(__('Leyendo la foto…'));
  try {
    const image = await photoToDataUrl(file);
    await aiJob('photo', '/api/ai/parse-image', { image });
  } catch (e) { toast(e.message || __('No pude leer la foto')); }
}

// ---------------- Face ID (passkeys) ----------------
const b64uToBuf = (s) => { const b = atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)).buffer; };
const bufToB64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const passkeysOk = () => !!(window.PublicKeyCredential && navigator.credentials?.create);
function credToJSON(cred) {
  const r = cred.response; const out = { id: cred.id, rawId: bufToB64u(cred.rawId), type: cred.type, clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {}, authenticatorAttachment: cred.authenticatorAttachment || undefined, response: { clientDataJSON: bufToB64u(r.clientDataJSON) } };
  if (r.attestationObject) { out.response.attestationObject = bufToB64u(r.attestationObject); out.response.transports = r.getTransports ? r.getTransports() : []; }
  if (r.authenticatorData) { out.response.authenticatorData = bufToB64u(r.authenticatorData); out.response.signature = bufToB64u(r.signature); out.response.userHandle = r.userHandle ? bufToB64u(r.userHandle) : undefined; }
  return out;
}
async function registerPasskey() {
  const { options: o, challengeId } = await api('POST', '/api/passkey/register/options');
  const publicKey = { ...o, challenge: b64uToBuf(o.challenge), user: { ...o.user, id: b64uToBuf(o.user.id) }, excludeCredentials: (o.excludeCredentials || []).map((c) => ({ ...c, id: b64uToBuf(c.id) })) };
  const cred = await navigator.credentials.create({ publicKey });
  const name = /iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : /Android/.test(navigator.userAgent) ? 'Android' : /Mac/.test(navigator.userAgent) ? 'Mac' : __('Este dispositivo');
  await api('POST', '/api/passkey/register/verify', { challengeId, response: credToJSON(cred), name });
}
async function loginPasskey() {
  const r = await fetch('/api/passkey/login/options', { method: 'POST' }); const j = await r.json(); if (!r.ok) throw new Error(j.error || __('No se pudo'));
  const o = j.options; const publicKey = { ...o, challenge: b64uToBuf(o.challenge), allowCredentials: (o.allowCredentials || []).map((c) => ({ ...c, id: b64uToBuf(c.id) })) };
  const cred = await navigator.credentials.get({ publicKey });
  const v = await fetch('/api/passkey/login/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ challengeId: j.challengeId, response: credToJSON(cred) }) });
  const vj = await v.json().catch(() => ({})); if (!v.ok) throw new Error(vj.error || __('No se pudo entrar'));
}

// ---------------- ajustes que viven en el servidor (tokens, passkeys, backups) ----------------
async function loadAdmin() {
  const [tokens, keys, backups, mail, discord, slack] = await Promise.all([api('GET', '/api/tokens').catch(() => []), api('GET', '/api/passkeys').catch(() => []), api('GET', '/api/backups').catch(() => ({ list: [] })), api('GET', '/api/mail').catch(() => null), api('GET', '/api/discord').catch(() => null), api('GET', '/api/slack').catch(() => null)]);
  S.admin = { tokens, keys, backups: backups.list || [], email: backups.email, mail, discord, slack };
}
// Lo que aprendió de tus descartes y de las intros que dieron fruto (con la palabra legible, no la raíz)
function stemWord(t) {
  if (!_sw) { _sw = new Map(); S.data.contacts.forEach((c) => [offersText(c), seeksText(c), interestsText(c)].join(' , ').split(/[^\p{L}\p{N}]+/u).forEach((w) => { if (w.length > 2) tokens(w).forEach((x) => { if (!_sw.has(x)) _sw.set(x, w.toLowerCase()); }); })); }
  return _sw.get(t) || t;
}
// El predictor de fruto: con cuántas intros tuyas aprendió, qué señales le pesan distinto que de fábrica, y la capa colectiva
function predictorCard() {
  const F = fruit(); const st = S.data.settings || {}; const co = st.collective ? Object.keys(st.collective).length : 0;
  let b = `<div class="section">${__('Chance de que una intro sirva')}</div><div class="card col"><div class="small" style="line-height:1.45">${__('Cada sugerencia lleva una chance (alta, media o baja) que sale de todo lo que se sabe del par: qué ofrece y busca cada uno, qué tan cerca y al día los tenés, amigos en común y cómo te fue con cruces parecidos. Cada intro que hacés o descartás guarda esas señales, y de lo que pasa después aprende.')}</div>`;
  b += `<div class="small">${F.n ? `${__('Aprendió de <b>{0}</b> {1}.', F.n, F.n === 1 ? __('intro tuya') : __('intros tuyas'))}` : __('Todavía usa los pesos de fábrica: no hay intros tuyas con resultado.')}</div>`;
  { // ¿acierta?: de las que ya tienen resultado, cuántas dieron fruto según la chance que se les había dado
    const cal = K.calibration(S.data.intros, today()); const line = (k, l) => (cal.bands[k].n ? `<div class="row small"><span class="grow">${l}</span><span>${__('{0} de {1} dieron fruto', cal.bands[k].ok, cal.bands[k].n)}</span></div>` : '');
    b += `<div class="small b" style="margin-top:4px">${__('¿Acierta?')}</div>` + (cal.n ? line('alta', __('Las que marqué alta')) + line('media', __('Las que marqué media')) + line('baja', __('Las que marqué baja')) + `<div class="tiny muted" style="line-height:1.45">${cal.verdict === 'bien' ? __('Va bien: las que marqué alta dieron más fruto que el resto.') : cal.verdict === 'mal' ? __('Todavía no acierta: las que marqué alta no dieron más fruto que el resto. Con más resultados se corrige.') : __('Con pocos resultados todavía no se puede decir si acierta.')}</div>` : `<div class="tiny muted" style="line-height:1.45">${__('Cuando marques cómo terminaron las intros, acá vas a ver si las de chance alta dieron más fruto que las demás.')}</div>`); }
  { const A = accept(); if (A.n) b += `<div class="small">${__('Para saber si van a aceptar, aprendió de <b>{0}</b> {1}.', A.n, A.n === 1 ? __('respuesta') : __('respuestas'))}</div>`; }
  if (F.learned.length) b += `<div class="tags">${F.learned.slice(0, 6).map((x) => `<span class="tag">${esc(x.label)} <span class="muted">${x.delta > 0 ? __('pesa más') : __('pesa menos')}</span></span>`).join('')}</div>`;
  b += `<label class="check" style="margin:0;padding:0"><input type="checkbox" data-act="sharestats" ${st.shareStats ? 'checked' : ''}><span class="small">${__('Sumar lo que les funciona a otros')}<br><span class="tiny muted" style="line-height:1.45">${__('Compartís y recibís solo cuentas por cruce de rubros (por ejemplo "inversión × software: 3 de 10 dieron fruto"). Nunca nombres, personas ni fechas, y un cruce se comparte recién cuando lo aportan al menos dos personas. Apagado, no sale nada de tu red.')}</span></span></label>`;
  if (st.shareStats) b += `<div class="tiny muted">${co ? __('Hay datos de {0} {1} de rubros.', co, co === 1 ? __('cruce') : __('cruces')) : __('Todavía no hay cruces con datos de dos personas o más.')}</div>`;
  return b + '</div>';
}
function learnedCard() {
  const L = K.learnedWeights(S.data.intros, today()).entries; const less = L.filter((x) => x[1] < 1).sort((a, b) => a[1] - b[1]), more = L.filter((x) => x[1] > 1).sort((a, b) => b[1] - a[1]);
  const taught = S.data.intros.filter((i) => (i.tokens || []).length && ((i.status === 'descartada' && i.why === 'sin-sentido') || i.status === 'dio_fruto') && C(i.a) && C(i.b)).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const chips = (xs) => xs.slice(0, 12).map(([t, f]) => `<span class="tag">${esc(stemWord(t))} <span class="muted">×${f.toFixed(1)}</span></span>`).join('');
  // los motivos que escribiste al descartar: van a Claude tal cual, así que se pueden ver y borrar
  const WHY = { conocidos: __('Ya se conocen'), 'sin-sentido': __('No tiene sentido'), momento: __('No es el momento'), miedo: __('No me animo / no quiero') };
  const noted = S.data.intros.filter((i) => i.note && ['descartada', 'pospuesta'].includes(i.status) && C(i.a) && C(i.b)).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const notes = noted.length ? `<details><summary class="small b" style="cursor:pointer">${__('Tus motivos al descartar ({0})', noted.length)}</summary>${noted.slice(0, 30).map((i) => `<div class="row small" style="margin-top:6px;align-items:flex-start"><span class="grow" style="line-height:1.4">${esc(cname(i.a))} × ${esc(cname(i.b))} <span class="tiny muted">· ${esc(WHY[i.status === 'pospuesta' ? 'momento' : i.why] || __('Descartada'))}</span><br><span style="color:var(--tx2)">«${esc(i.note)}»</span></span><button class="btn sm" data-act="unnote" data-id="${i.id}">${__('Borrar')}</button></div>`).join('')}</details>` : '';
  let b = predictorCard() + `<div class="section">${__('Lo que aprendí de vos')}</div><div class="card col">`;
  if (!L.length) return b + `<div class="small muted" style="line-height:1.45">${__('Todavía nada. Cuando descartes una sugerencia por "no tiene sentido" o una intro dé fruto, acá vas a ver qué palabras pesan menos o más al sugerir.')}</div>${notes}</div>`;
  if (less.length) b += `<div class="small">${__('Sugiero <b>menos</b> cruces por:')}</div><div class="tags">${chips(less)}</div>`;
  if (more.length) b += `<div class="small">${__('Y <b>más</b> por:')}</div><div class="tags">${chips(more)}</div>`;
  b += `<details><summary class="small b" style="cursor:pointer">${__('De dónde salió ({0})', taught.length)}</summary>${taught.slice(0, 30).map((i) => `<div class="row small" style="margin-top:6px"><span class="grow">${i.status === 'dio_fruto' ? `<span style="color:var(--green)">${__('Dio fruto')}</span>` : `<span class="muted">${__('No tenía sentido')}</span>`} · ${esc(cname(i.a))} × ${esc(cname(i.b))}</span><button class="btn sm" data-act="unlearn" data-id="${i.id}">${__('Olvidar')}</button></div>`).join('')}</details>${notes}
  <button class="btn sm" data-act="unlearnall">${__('Olvidar todo lo aprendido')}</button></div>`;
  return b;
}
function adminCards(which) {
  const A = S.admin; const st = S.data.settings || {}; const origin = location.origin;
  let b = '';
  // Hoy
  if (which === 'daily') return `<div class="section">${__('Aviso del día')}</div><div class="card col"><label class="check" style="padding:0"><input type="checkbox" data-act="dailypush" ${st.dailyPush !== false ? 'checked' : ''}><span>${__('Aviso a la mañana con lo que hay para hacer')}<br><span class="tiny muted">${__('Pendientes que vencen, cumpleaños e intros esperando respuesta. Necesita las notificaciones activadas.')}</span></span></label>${st.mailOn ? `<label class="check" style="padding:10px 0 0;border-top:1px solid var(--line)"><input type="checkbox" data-act="mailnotif" ${st.mailNotif !== false ? 'checked' : ''}><span>${__('Por mail, si no tenés los avisos activados')}<br><span class="tiny muted">${__('El resumen del lunes y cuando alguien te contesta (dijo que sí, le sirvió una intro, completó su ficha). Como mucho {0} por día.', 4)}</span></span></label>` : ''}</div>`;
  if (!A) return `<div class="empty" style="margin-top:12px"><span class="spin"></span></div>`;
  // Gmail / Outlook (solo metadatos) y Discord
  if (which === 'integraciones') {
    const M = A.mail; const D = A.discord;
    { // el servidor vuelve del permiso con ?mail=…: se avisa una vez y se limpia la dirección
      const q = new URLSearchParams(location.search).get('mail');
      if (q) { history.replaceState(null, '', location.pathname + location.hash); setTimeout(() => toast({ ok: __('Mail conectado. En unos minutos se anota con quién te escribiste.'), cancelado: __('No se conectó: cancelaste el permiso.'), vencido: __('El pedido se venció. Probá de nuevo.'), 'sin-permiso': __('El proveedor no dio permiso para seguir leyendo. Probá de nuevo.') }[q] || __('No se pudo conectar el mail.')), 300); }
    }
    b += `<div class="section">${__('Mail: Gmail u Outlook')}</div><div class="card col"><div class="small" style="line-height:1.45">${__('Red mira con quién te escribís y cuándo, y lo anota solo: así sabe con quién estás en contacto sin que registres cada charla. Lee únicamente de quién es cada mail, para quién y la fecha. Nunca el asunto ni el texto: el permiso que pide no lo deja. Los mails a muchas personas no cuentan.')}</div>`;
    if (!M) b += `<div class="small muted">${__('No se pudo consultar el estado.')}</div>`;
    else if (M.connected) {
      const c = M.connected; b += `<div class="small"><b>${esc(c.email)}</b> · ${c.provider === 'gmail' ? 'Gmail' : 'Outlook'}<br><span class="tiny muted">${c.at ? __('Última lectura: {0} · {1} mails mirados', fmtDate(c.at.slice(0, 10)), c.n) : __('Todavía no se leyó nada.')}</span></div>`;
      if (c.err) b += `<div class="tiny" style="color:var(--amber)">${__('La última lectura falló: {0}. Si sigue, desconectá y volvé a conectar.', esc(c.err))}</div>`;
      b += `<div class="row"><button class="btn sm grow" data-act="mailsync">${__('Leer ahora')}</button><button class="btn sm danger grow" data-act="maildel">${__('Desconectar')}</button></div>`;
    } else if (M.providers.gmail || M.providers.outlook) b += `<div class="row">${M.providers.gmail ? `<a class="btn sm grow" href="/api/mail/connect/gmail">${__('Conectar Gmail')}</a>` : ''}${M.providers.outlook ? `<a class="btn sm grow" href="/api/mail/connect/outlook">${__('Conectar Outlook')}</a>` : ''}</div>`;
    else b += `<div class="tiny muted" style="line-height:1.45">${__('Para usarlo, quien administra el servidor tiene que cargar las credenciales de Google o de Microsoft (está en el README).')}</div>`;
    b += '</div>';
    if (D && D.admin) {
      b += `<div class="section">Discord</div><div class="card col"><div class="small" style="line-height:1.45">${__('Un bot para tu comunidad. Cada miembro cuenta qué ofrece y qué busca con <code>/red perfil</code> y pide una presentación con <code>/red match</code>. El bot le pregunta a la otra persona por privado, y recién si dice que sí se conocen los nombres. Los miembros quedan en tu red (lista "discord") y cada presentación, como una intro.')}</div>`;
      if (D.configured) b += `<div class="tiny muted">${__('Dirección para "Interactions Endpoint URL":')}</div><div class="row"><code class="grow tiny" style="word-break:break-all">${esc(D.url)}</code><button class="btn sm" data-act="copy" data-v="${esc(D.url)}">${__('Copiar')}</button></div>
        <div class="row"><button class="btn sm grow" data-act="discordreg">${D.registeredAt ? __('Volver a registrar los comandos') : __('Registrar los comandos')}</button><a class="btn sm grow" href="${esc(D.invite)}" target="_blank" rel="noopener">${__('Sumar el bot a un servidor')}</a></div>
        <div class="tiny muted">${D.registeredAt ? __('Comandos registrados el {0}.', fmtDate(D.registeredAt.slice(0, 10))) + ' ' : ''}${__('{0} {1} con perfil.', D.members, D.members === 1 ? __('miembro') : __('miembros'))}</div>`;
      else b += `<div class="tiny muted" style="line-height:1.45">${__('Para usarlo hay que crear una aplicación en Discord y cargar sus datos en el servidor (está en el README).')}</div>`;
      b += '</div>';
    }
    const SL = A.slack;
    if (SL && SL.admin) {
      b += `<div class="section">Slack</div><div class="card col"><div class="small" style="line-height:1.45">${__('Un bot para comunidades en Slack. Los miembros cargan su perfil con <code>/red perfil ofrezco: … | busco: …</code> y piden intros con doble opt-in usando <code>/red match</code>.')}</div>`;
      if (SL.configured) b += `<div class="tiny muted">${__('Slash Command URL (/red):')}</div><div class="row"><code class="grow tiny" style="word-break:break-all">${esc(SL.commandUrl)}</code><button class="btn sm" data-act="copy" data-v="${esc(SL.commandUrl)}">${__('Copiar')}</button></div>
        <div class="tiny muted">${__('Interactivity Request URL:')}</div><div class="row"><code class="grow tiny" style="word-break:break-all">${esc(SL.interactiveUrl)}</code><button class="btn sm" data-act="copy" data-v="${esc(SL.interactiveUrl)}">${__('Copiar')}</button></div>
        <div class="tiny muted">${__('{0} {1} con perfil.', SL.members, SL.members === 1 ? __('miembro') : __('miembros'))}</div>`;
      else b += `<div class="tiny muted" style="line-height:1.45">${__('Para activarlo cargá SLACK_SIGNING_SECRET y SLACK_BOT_TOKEN en el servidor.')}</div>`;
      b += '</div>';
    }
    return b;
  }
  // Atajos
  if (which === 'atajos') { b += `<div class="section">${__('Atajos: Siri y mail')}</div><div class="card col"><div class="small" style="line-height:1.45">${__('Anotá cosas en Red sin abrir la app: "Oye Siri, anotá en Red…" o reenviando un mail. Todo cae en la bandeja para procesarlo.')}</div>`;
  if (S.newToken) b += `<div class="card col" style="background:var(--bg);border-color:var(--amber)"><div class="tiny" style="color:var(--amber)">${__('Copiá este token ahora: no se vuelve a mostrar')}</div><div class="row"><code class="grow small" style="word-break:break-all">${esc(S.newToken)}</code><button class="icon-btn" style="width:36px;height:36px" data-act="copy" data-v="${esc(S.newToken)}" aria-label="${__('Copiar token')}">${I.copy}</button></div></div>`;
  b += A.tokens.filter((t) => t.scope !== 'mcp').map((t) => `<div class="row small"><span class="grow">${esc(t.name)} <span class="tiny muted">…${esc(t.hint || '')} · ${t.lastUsed ? (__('usado') + ' ') + fmtDate(t.lastUsed.slice(0, 10)) : __('sin usar')}</span></span><button class="btn sm danger" data-act="tokdel" data-id="${t.id}">${__('Revocar')}</button></div>`).join('');
  b += `<div class="row"><button class="btn sm" data-act="toknew" data-v="Siri">${__('+ Token para Siri')}</button><button class="btn sm" data-act="toknew" data-v="Mail">${__('+ Token para mail')}</button></div>
  <details><summary class="small b" style="cursor:pointer">${__('Cómo armar el atajo de Siri (iPhone)')}</summary><ol class="small" style="line-height:1.6;padding-left:18px;color:var(--tx2)"><li>${__('Abrí la app <b>Atajos</b> → <b>+</b> → nombre: <i>Anotá en Red</i>.')}</li><li>${__('Agregá <b>Dictar texto</b>.')}</li><li>${__('Agregá <b>Obtener contenido de URL</b>: URL')} <code>${__('{0}/api/hook/capture', esc(origin))}</code>${__(', método <b>POST</b>, encabezado')} <code>${__('Authorization')}</code> = <code>${__('Bearer TU_TOKEN')}</code>${__(', cuerpo <b>JSON</b> con')} <code>${__('text')}</code> ${__('= <i>Texto dictado</i>.')}</li><li>${__('Listo: "Oye Siri, anotá en Red". También lo podés poner en el botón de Acción del iPhone.')}</li></ol></details>
  <details><summary class="small b" style="cursor:pointer">${__('Compartir a Red desde cualquier app (iPhone)')}</summary><ol class="small" style="line-height:1.6;padding-left:18px;color:var(--tx2)"><li>${__('En <b>Atajos</b> creá uno nuevo (nombre: <i>Mandar a Red</i>), tocá la <b>(i)</b> y activá <b>Mostrar en la hoja de compartir</b> (que reciba Texto, URL y Archivos).')}</li><li>${__('Agregá <b>Obtener texto de</b> <i>Entrada del atajo</i>. Para chats exportados de WhatsApp (vienen en .zip), poné antes <b>Extraer archivo</b>.')}</li><li>${__('Agregá <b>Obtener contenido de URL</b>, igual que en el atajo de Siri:')} <code>${__('{0}/api/hook/capture', esc(origin))}</code>${__(', <b>POST</b>,')} <code>${__('Authorization')}</code> = <code>${__('Bearer TU_TOKEN')}</code>${__(', cuerpo <b>JSON</b> con')} <code>${__('text')}</code> ${__('= el texto del paso anterior.')}</li><li>${__('Listo: en WhatsApp, Mail, Notas o Safari → Compartir → <i>Mandar a Red</i>. Cae en la bandeja.')}</li></ol></details>
  <details><summary class="small b" style="cursor:pointer">${__('Reenviar mails a Red')}</summary><div class="small" style="line-height:1.6;color:var(--tx2)">${__('Con un servicio de mail entrante (Postmark, SendGrid, Mailgun o Cloudflare Email Workers), configurá el webhook a')} <code style="word-break:break-all">${__('{0}/api/hook/email?token=TU_TOKEN', esc(origin))}</code>${__('. Cada mail reenviado entra a la bandeja.')}</div></details><div class="small" style="line-height:1.45;color:var(--tx2)"><b style="color:var(--tx)">${__('Contacto automático:</b> poné esa dirección en copia oculta (CCO) cuando le escribís a alguien y queda anotado que hablaron, sin pasar por la bandeja. Para reconocer que el mail es tuyo, decime tus direcciones:')}</div><div class="row"><input id="s-myemails" class="grow" placeholder="${__('vos@mail.com, vos@trabajo.com')}" value="${esc((st.myEmails || []).join(', '))}" aria-label="${__('Tus direcciones de mail')}"><button class="btn sm" data-act="savemyemails">${__('Guardar')}</button></div></div>`; return b; }
  // Conector MCP: usar la red desde las apps de Claude
  if (which === 'mcp') { const mt = A.tokens.filter((t) => t.scope === 'mcp'); const url = S.newMcp ? `${origin}/mcp/${S.newMcp}` : '';
    b += `<div class="section">${__('Claude (MCP)')}</div><div class="card col"><div class="small" style="line-height:1.45">${__('Conectá tu Red a Claude (la app del teléfono, la de la compu o Claude Code) y pedile cosas desde cualquier conversación: "¿a quién le presento a este tipo?", "anotá que almorcé con Paula". Ve lo mismo que el copiloto de acá: nunca tus contactos privados, ni teléfonos ni mails.')}</div>`;
    if (url) b += `<div class="card col" style="background:var(--bg);border-color:var(--amber)"><div class="tiny" style="color:var(--amber)">${__('Copiá esta dirección ahora: no se vuelve a mostrar. Quien la tenga puede leer y cambiar tu red, así que no la compartas.')}</div><div class="row"><code class="grow small" style="word-break:break-all">${esc(url)}</code><button class="icon-btn" style="width:36px;height:36px" data-act="copy" data-v="${esc(url)}" aria-label="${__('Copiar dirección del conector')}">${I.copy}</button></div></div>`;
    b += mt.map((t) => `<div class="row small"><span class="grow">${esc(t.name)} <span class="tiny muted">…${esc(t.hint || '')} · ${t.lastUsed ? (__('usado') + ' ') + fmtDate(t.lastUsed.slice(0, 10)) : __('sin usar')}</span></span><button class="btn sm danger" data-act="tokdel" data-id="${t.id}">${__('Revocar')}</button></div>`).join('');
    b += `<div class="row"><button class="btn sm" data-act="mcpnew">${__('+ Conectar Claude')}</button></div>
  <details><summary class="small b" style="cursor:pointer">${__('Cómo conectarlo en la app de Claude')}</summary><ol class="small" style="line-height:1.6;padding-left:18px;color:var(--tx2)"><li>${__('Tocá <b>+ Conectar Claude</b> y copiá la dirección.')}</li><li>${__('En Claude (claude.ai o la app de escritorio): <b>Configuración → Conectores → Agregar conector personalizado</b>.')}</li><li>${__('Nombre: <i>Red</i>. En la URL pegá la dirección y guardá. No hace falta completar nada de OAuth.')}</li><li>${__('En un chat, activá el conector Red y pedile lo que necesites. En el teléfono aparece solo una vez que lo agregaste desde la web.')}</li></ol></details>
  <details><summary class="small b" style="cursor:pointer">${__('Cómo conectarlo en Claude Code')}</summary><div class="small" style="line-height:1.6;color:var(--tx2)">${__('En la terminal, con la dirección que copiaste:')}<br><code style="word-break:break-all">${__('claude mcp add --transport http red {0}', esc(url || origin + '/mcp/red_…'))}</code></div></details></div>`; return b; }
  // Link de pedidos
  if (which === 'links') { const rl = st.requestLink; const link = rl ? `${origin}/pedir/${rl.token}` : ''; const xlink = rl ? `${origin}/conocidos/${rl.token}` : ''; const ml = st.meetLink;
  b += `<div class="section">${__('Tu QR para conocer gente')}</div><div class="card col"><div class="small" style="line-height:1.45">${__('Cuando conocés a alguien en persona, lo escanea y deja sus datos desde su teléfono. Queda en tu red como Conocido; si ya lo tenías, lo que contó espera tu OK. También está en el + y en cada evento del día.')}</div>${ml && ml.enabled ? `<div class="row"><button class="btn sm primary" data-act="meet">${__('Mostrar mi QR')}</button><button class="btn sm" data-act="meetlink" data-v="new">${__('Generar otro (el anterior deja de andar)')}</button><button class="btn sm danger" data-act="meetlink" data-v="off">${__('Desactivar')}</button></div>` : `<button class="btn" data-act="meetlink" data-v="${ml ? 'on' : 'new'}">${ml ? __('Activar el QR') : __('Crear mi QR')}</button>`}</div>`;
  b += `<div class="section">${__('Link para que te pidan intros')}</div><div class="card col"><div class="small" style="line-height:1.45">${__('Pasale este link a quien quieras: completa qué necesita y el pedido te cae en Conectar.')}</div>${rl && rl.enabled ? `<div class="row"><code class="grow small" style="word-break:break-all">${esc(link)}</code><button class="icon-btn" style="width:36px;height:36px" data-act="sharelink" data-v="${esc(link)}" aria-label="${__('Compartir link')}">${I.copy}</button></div><div class="row"><button class="btn sm" data-act="reqlink" data-v="new">${__('Generar otro (el anterior deja de andar)')}</button><button class="btn sm danger" data-act="reqlink" data-v="off">${__('Desactivar')}</button></div>` : `<button class="btn" data-act="reqlink" data-v="${rl ? 'on' : 'new'}">${rl ? __('Activar el link') : __('Crear mi link')}</button>`}</div>`;
  if (rl && rl.enabled) b += `<div class="card col"><div class="small" style="line-height:1.45">${__('<b>¿A quién me podrías presentar?</b> Con este otro link tu gente te cuenta a quién conoce que te pueda servir (solo qué hace y qué es suyo). Te llega a Hoy para confirmarlo.')}</div><div class="row"><code class="grow small" style="word-break:break-all">${esc(xlink)}</code><button class="icon-btn" style="width:36px;height:36px" data-act="sharelink" data-v="${esc(xlink)}" aria-label="${__('Compartir link de conocidos')}">${I.copy}</button></div></div>`; return b; }
  // Seguridad
  if (which === 'seguridad') return `<div class="section">${__('Seguridad')}</div><div class="card col"><div class="small">${__('Entrar con Face ID o huella en vez de la contraseña.')}</div>${A.keys.map((k) => `<div class="row small"><span class="grow">${esc(k.name)} <span class="tiny muted">· ${k.lastUsed ? (__('usado') + ' ') + fmtDate(k.lastUsed.slice(0, 10)) : (__('creado') + ' ') + fmtDate(String(k.createdAt).slice(0, 10))}</span></span><button class="btn sm danger" data-act="pkdel" data-id="${k.id}">${__('Quitar')}</button></div>`).join('')}${passkeysOk() ? `<button class="btn" data-act="pkadd">${A.keys.length ? __('Agregar este dispositivo') : __('Activar Face ID en este dispositivo')}</button>` : `<div class="tiny muted">${__('Este navegador no soporta passkeys.')}</div>`}</div>`;
  // Backups
  if (which === 'backups') b += `<div class="section">${__('Backups')}</div><div class="card col"><div class="small" style="line-height:1.45">${__('Se hace uno automático por semana y se guardan los últimos 8{0}. Antes de restaurar se guarda una copia de lo actual.', A.email ? __(', y te llega por mail') : '')}</div>
  ${A.backups.map((x) => `<div class="row small"><span class="grow">${fmtDate(String(x.at).slice(0, 10))} · ${esc(x.reason)} <span class="tiny muted">${__('· {0} contactos', x.counts?.contacts ?? 0)}</span></span><a class="btn sm" href="/api/backups/${x.id}" download aria-label="${__('Descargar backup')}">${I.download}</a><button class="btn sm" data-act="restore" data-id="${x.id}">${__('Restaurar')}</button></div>`).join('') || `<div class="tiny muted">${__('Todavía no hay backups guardados.')}</div>`}
  <div class="row"><button class="btn sm" data-act="backupnow">${__('Hacer un backup ahora')}</button><label class="btn sm" style="margin:0">${__('Restaurar desde archivo')}<input type="file" accept="application/json,.json" id="restore-file" class="hidden"></label></div></div>`;
  return b;
}
async function doRestore(payload, label) {
  const ok = prompt(__('Esto reemplaza TODOS tus datos por los del backup {0}. Antes se guarda una copia de lo actual.\n\nEscribí RESTAURAR para seguir.', label));
  if (String(ok || '').trim().toUpperCase() !== 'RESTAURAR') return;
  const r = await api('POST', '/api/restore', payload); await reload(); S.admin = null; toast(__('Restaurado: {0} contactos', r.counts?.contacts ?? 0)); render();
}

// ---------------- voz ----------------
let rec = null;
function toggleMic(btn = document.getElementById('micbtn'), ta = document.getElementById('voice')) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!btn || !ta) return;
  if (!SR) { toast(__('Tu navegador no dicta: usá el micrófono del teclado')); ta.focus(); return; }
  if (rec) { rec.stop(); return; }
  rec = new SR(); rec.lang = RedI18n.locale; rec.continuous = true; rec.interimResults = true;
  const base = ta.value ? ta.value.trim() + ' ' : '';
  rec.onresult = (e) => { let t = ''; for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript; ta.value = base + t; };
  rec.onend = () => { rec = null; btn.classList.remove('on'); btn.querySelector('span').textContent = __('Dictar'); };
  rec.onerror = (e) => { if (e?.error !== 'aborted' && e?.error !== 'no-speech') toast(__('No pude usar el micrófono')); };
  try { rec.start(); } catch (_) { rec = null; ta.focus(); return; }
  btn.classList.add('on'); btn.querySelector('span').textContent = __('Parar');
}

// ---------------- push ----------------
async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error(__('No soportado en este navegador'));
  const perm = await Notification.requestPermission(); if (perm !== 'granted') throw new Error(__('Permiso denegado'));
  const reg = await navigator.serviceWorker.ready; const { key } = await api('GET', '/api/push/key');
  const pad = '='.repeat((4 - (key.length % 4)) % 4); const raw = atob((key + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) });
  await api('POST', '/api/push/subscribe', sub.toJSON()); toast(__('Notificaciones activadas'));
}

// ---------------- acciones ----------------
// Vínculos en un solo pedido al servidor (antes era uno por par)
async function ensureRelations(pairs, source, strength = null) {
  const have = new Set(S.data.relations.map((r) => pairKey(r.a, r.b)));
  const todo = []; pairs.forEach(([a, b]) => { if (!a || !b || +a === +b) return; const k = pairKey(a, b); if (have.has(k)) return; have.add(k); todo.push([+a, +b]); });
  if (!todo.length) return;
  const r = await api('POST', '/api/relations/bulk', { pairs: todo, source, ...(strength ? { strength } : {}) }); S.data.relations.push(...(r.created || [])); invalidate();
}
const allPairs = (ids) => { const out = []; for (let x = 0; x < ids.length; x++) for (let y = x + 1; y < ids.length; y++) out.push([ids[x], ids[y]]); return out; };
const ensureRelation = (a, b, source, strength = null) => ensureRelations([[a, b]], source, strength);
function appendText(old, add) { if (!add) return old || ''; if (!old) return add; return norm(old).includes(norm(add)) ? old : old + ', ' + add; }
// Estado de carga: spinner sin que el botón cambie de tamaño; las llamadas a Claude dicen "Pensando…"
async function busy(btn, fn) {
  const t = btn?.innerHTML;
  if (btn) {
    const ai = btn.innerHTML.includes('<svg') && /IA|Claude|Brief|Generar|Actualizar|Analizar/.test(btn.textContent);
    btn.style.minWidth = btn.offsetWidth + 'px'; btn.disabled = true; btn.setAttribute('aria-busy', 'true');
    btn.innerHTML = `<span class="spin"></span>${ai ? __('Pensando…') : ''}`;
  }
  try { await fn(); } catch (e) { toast(e.message); }
  finally { if (btn && document.body.contains(btn)) { btn.disabled = false; btn.removeAttribute('aria-busy'); btn.style.minWidth = ''; btn.innerHTML = t; } }
}
// ---------------- Claude en segundo plano ----------------
// Cada pedido a Claude corre como trabajo en el servidor: podés cambiar de pantalla (o dejar la app de fondo)
// y cuando termina el resultado queda guardado donde corresponde; si estás en otro lado, te avisa con "Ver".
// Los trabajos en curso se guardan en el teléfono, así se retoman aunque la app se recargue.
const JOBS = LS.get('red.jobs', []).filter((j) => Date.now() - j.at < 30 * 60e3);
const jobRun = new Map(); // id -> promesa que sigue el trabajo
const saveJobs = () => LS.set('red.jobs', JOBS);
S.drafts = {}; // respuestas de Claude que esperan a que vuelvas a abrir su panel
const sleepOrVisible = (ms) => new Promise((res) => {
  const done = () => { clearTimeout(t); document.removeEventListener('visibilitychange', vis); res(); };
  const vis = () => { if (document.visibilityState === 'visible') done(); };
  const t = setTimeout(done, ms); document.addEventListener('visibilitychange', vis);
});
// Botones de trabajos en curso: siguen con el spinner aunque la pantalla se vuelva a dibujar
function markJobButtons() {
  const on = new Set(JOBS.map((j) => j.btn).filter(Boolean));
  document.querySelectorAll('[data-job-busy]').forEach((b) => { if (!on.has(b.dataset.jobBusy)) { b.disabled = false; b.innerHTML = b.dataset.jobHtml; delete b.dataset.jobBusy; delete b.dataset.jobHtml; } });
  on.forEach((sel) => document.querySelectorAll(sel).forEach((b) => {
    if (b.dataset.jobBusy || b.getAttribute('aria-busy')) return;
    b.dataset.jobBusy = sel; b.dataset.jobHtml = b.innerHTML; b.disabled = true; b.innerHTML = `<span class="spin"></span>${__('Pensando…')}`;
  }));
  let pill = document.getElementById('jobs');
  if (!pill) { pill = document.createElement('div'); pill.id = 'jobs'; pill.className = 'jobs-pill hidden'; pill.setAttribute('role', 'status'); document.body.appendChild(pill); }
  pill.innerHTML = `<span class="spin"></span>${__('Claude está pensando{0}…', JOBS.length > 1 ? ` (${JOBS.length})` : '')}`;
  pill.classList.toggle('hidden', !JOBS.length);
}
// Arranca un pedido a Claude. kind elige qué hacer con la respuesta (AI_DONE); key evita lanzar dos veces lo mismo.
async function aiJob(kind, url, body, ctx = {}, { key = kind, btn = '' } = {}) {
  const dup = JOBS.find((j) => j.key === key);
  if (dup) { toast(__('Claude ya está en eso')); return followJob(dup); }
  const { jobId } = await api('POST', url, body, { 'x-job': '1' });
  const j = { id: jobId, kind, key, btn, ctx: { from: location.hash, ...ctx }, at: Date.now() };
  JOBS.push(j); saveJobs(); markJobButtons();
  return followJob(j);
}
function followJob(j) {
  if (jobRun.has(j.id)) return jobRun.get(j.id);
  const p = (async () => {
    let wait = 500, result, error;
    try {
      for (;;) {
        await sleepOrVisible(wait); wait = Math.min(wait * 1.4, 4000);
        let r;
        try { r = await api('GET', '/api/jobs/' + j.id); }
        catch (e) { if (e.status === 404 || e.status === 401 || Date.now() - j.at > 30 * 60e3) throw e; continue; } // sin señal: se reintenta
        if (r.status === 'running') continue;
        if (r.status === 'error') throw new Error(r.error || __('Error de Claude'));
        result = r.result; break;
      }
    } catch (e) { error = e; }
    const i = JOBS.indexOf(j); if (i >= 0) JOBS.splice(i, 1); saveJobs(); jobRun.delete(j.id); markJobButtons();
    const h = AI_DONE[j.kind];
    try {
      if (error) { if (h?.fail) h.fail(error.message, j.ctx); else toast(error.message); }
      else if (h) await h.done(result, j.ctx);
    } catch (e) { toast(e.message); }
  })();
  jobRun.set(j.id, p); return p;
}
const resumeJobs = () => { JOBS.forEach(followJob); markJobButtons(); };
// Ya está la respuesta: si seguís en la misma pantalla se ve ahí; si no, aviso con acceso directo
function aiReady(ctx, msg, open, after) {
  if (location.hash === ctx.from && !open) { render(); if (after) setTimeout(after); return; }
  toast(msg, { label: __('Ver'), fn: open || (() => { go(ctx.from.replace(/^#\/?/, '')); if (after) setTimeout(after, 50); }) });
}
const AI_DONE = {
  agent: {
    done: (r, x) => { const ch = chat(); ch.msgs.push({ role: 'assistant', text: r.answer || '', actions: (r.actions || []).map((y) => ({ ...y, state: 'todo' })) }); ch.seq = +r.seq || ch.seq; saveChat(); aiReady(x, __('El copiloto te respondió'), null, scrollChat); },
    fail: (msg) => { chat().msgs.push({ role: 'assistant', text: __('No pude responder: ') + msg, error: true }); saveChat(); if (route()[0] === 'copiloto') { render(); scrollChat(); } else toast(msg); },
  },
  solve: { done: (r, x) => { S.solve[x.id] = r; aiReady(x, __('Claude encontró a quién preguntarle por tu pedido')); } },
  match: { done: async (r, x) => { S.data.aiMatch = r; await reload().catch(() => {}); aiReady(x, __('Red analizada')); if (location.hash === x.from) toast(__('Red analizada')); } },
  table: { done: (r, x) => {
    if (!S.table || [...S.table.ids].sort().join() !== [...x.ids].sort().join()) return; // armaste otra mesa mientras tanto
    S.tableAi = r; const ord = (r.order || []).map(Number).filter((id) => S.table.ids.includes(id)); if (ord.length === S.table.ids.length) S.table.ids = ord;
    aiReady(x, __('Claude ordenó la mesa'));
  } },
  vcontact: { done: (r, x) => voiceContactReady(r, x), fail: (m, x) => { S.vcText = x.t; toast(m || __('No pude cargarlo'), { label: __('Reintentar'), fn: () => sheetVoiceContact() }); } },
  who: { done: (r, x) => { S.who = { q: x.q, r: whoSearch(x.q), ai: r }; aiReady(x, __('Claude encontró quién hace "{0}"', x.q)); } },
  reach: { done: (r, x) => { S.reach = { q: x.q, targets: r.targetIds?.length ? r.targetIds : reachTargets(x.q), ai: r }; aiReady(x, __('Claude encontró caminos para llegar a {0}', x.q)); } },
  parse: { done: (r, x) => { S.voiceText = x.t; S.parsed = r; aiReady(x, __('Claude ordenó lo que contaste'), null, () => document.getElementById('pv')?.scrollIntoView()); } },
  photo: { done: (r, x) => {
    S.parsed = r; S.prefill = S.prefill || {}; S.voiceText = S.voiceText || '';
    const show = () => { if (route()[0] !== 'encuentro') go('encuentro'); else render(); setTimeout(() => document.getElementById('pv')?.scrollIntoView()); };
    if (route()[0] === 'encuentro' || location.hash === x.from) show(); else toast(__('Ya leí la foto'), { label: __('Ver'), fn: show });
  }, fail: (m) => toast(m || __('No pude leer la foto')) },
  digest: { done: (r, x) => { S.data.digest = r; aiReady(x, __('Tu resumen está listo')); } },
  profile: { done: (r, x) => {
    const c = C(x.id); if (!c) return;
    if (document.getElementById('fprof')?.dataset.id === String(x.id)) { fillProfile(r); toast(__('Listo, revisalo y guardá')); return; }
    S.drafts['pf:' + x.id] = r; toast(__('Claude ordenó el perfil de {0}', firstName(c.name)), { label: __('Ver'), fn: () => sheetProfile(c) });
  } },
  reconnect: { done: (r, x) => {
    const c = C(x.id); if (!c) return;
    if (S.rcOpen?.id === x.id && document.getElementById('rc-msg')) { fillReconnect(r); return; }
    S.drafts['rc:' + x.id] = r; toast(__('Mensaje para {0} listo', firstName(c.name)), { label: __('Ver'), fn: () => sheetReconnect(x.id, x.o) });
  } },
  intro: { done: (r, x) => {
    const k = pairKey(x.d.a, x.d.b);
    if (S.introCtx && pairKey(S.introCtx.a, S.introCtx.b) === k && document.getElementById('ia-a')) { fillIntro(r); toast(__('Listo, revisalos')); return; }
    S.drafts['ia:' + k] = r; toast(__('Mensajes para {0} y {1} listos', cname(x.d.a), cname(x.d.b)), { label: __('Ver'), fn: () => sheetIntro(x.d) });
  } },
  brief: {
    done: (r, x) => {
      S.drafts['brief:' + x.id] = { text: r.text, at: Date.now() };
      if (S.briefFor === x.id && document.getElementById('brief-box')) return showBrief(r.text, 'answer');
      toast(__('Brief de {0} listo', firstName(cname(x.id))), { label: __('Ver'), fn: () => openBrief(x.id) });
    },
    fail: (m, x) => { if (S.briefFor === x.id && document.getElementById('brief-box')) showBrief(m, 'small'); else toast(m); },
  },
};
function fillProfile(r) {
  const set = (id, v) => { const el2 = document.getElementById(id); if (el2 && v) el2.value = appendText(el2.value.trim(), v); };
  set('pf-help', r.canHelp); set('pf-seeks', r.seeks); set('pf-int', r.interests);
  [['pf-city', r.city], ['pf-country', r.country]].forEach(([id, v]) => { const el2 = document.getElementById(id); if (el2 && v && !el2.value) el2.value = v; });
  const rb = document.getElementById('pf-rub'); if (rb && r.rubro && !rb.value) { rb.value = r.rubro; const pr = document.getElementById('pf-role'); pr.value = r.role || pr.value; }
}
function fillReconnect(r) { if (r.message) { document.getElementById('rc-msg').value = r.message; draftMark('rc-msg', r.message, true); } if (r.why) document.getElementById('rc-why').textContent = r.why; }
function fillIntro(r) { [['ia-a', r.toA], ['ia-b', r.toB], ['ia-g', r.group]].forEach(([id, v]) => { const el2 = document.getElementById(id); if (el2 && v) { el2.value = v; draftMark(id, v, true); } }); }
function showBrief(txt, cls) { const box = document.getElementById('brief-box'); if (box) { box.className = cls; box.textContent = txt; } }
function readTableOpts() {
  const o = S.tableOpts || { rubros: [], tags: [], cities: [] };
  return { size: Math.max(3, Math.min(20, +document.getElementById('m-size').value || 8)), minClose: +document.getElementById('m-close').value || 1, occasion: document.getElementById('m-occ').value.trim(), rubros: o.rubros || [], tags: o.tags || [], cities: o.cities || [], anchors: cpVal('m-anch') };
}
function reachTargets(q) {
  const exact = S.data.contacts.find((c) => norm(c.name) === norm(q)); if (exact) return [exact.id];
  const t = tokens(q); if (!t.size) return [];
  return S.data.contacts.map((c) => ({ c, s: overlap(t, tokens(c.name + ' ' + (c.company || '') + ' ' + (c.pastCompanies || '') + ' ' + rubrosOf(c).map((r) => r.name + ' ' + r.role).join(' ') + ' ' + offersText(c) + ' ' + (c.ai?.sectors || []).join(' ') + ' ' + (c.notes || '') + ' ' + K.placeOf(c))).length })).filter((x) => x.s).sort((a, b) => b.s - a.s).slice(0, 4).map((x) => x.c.id);
}

// Anillos: con el mouse sobre una persona se encienden sus vínculos y sus conocidos
function ringHover(e, enter) {
  if (e.pointerType && e.pointerType !== 'mouse') return;
  const nd = e.target.closest?.('.ringmap [data-nid]'); if (!nd) return;
  const svg = nd.closest('.ringmap'); svg.querySelectorAll('.on').forEach((x) => x.classList.remove('on')); svg.classList.toggle('hl', enter);
  if (!enter) return;
  const id = +nd.dataset.nid; const near = adjacency().get(id) || new Set(); nd.classList.add('on');
  svg.querySelectorAll(`.edges .e${id}`).forEach((x) => x.classList.add('on'));
  svg.querySelectorAll('[data-nid]').forEach((x) => { if (near.has(+x.dataset.nid)) x.classList.add('on'); });
}
document.addEventListener('pointerover', (e) => ringHover(e, true));
document.addEventListener('pointerout', (e) => ringHover(e, false));

document.addEventListener('click', async (e) => {
  const nd = e.target.closest('[data-nid]');
  if (nd && !nd.closest('#gsvg')) { go(nd.dataset.go || 'mundo/' + nd.dataset.nid); return; }
  const el0 = e.target.closest('[data-act],[data-go]'); if (!el0) return;
  if (el0.dataset.go && !el0.dataset.act) { e.preventDefault(); closeSheet(); go(el0.dataset.go); if (el0.dataset.focus) setTimeout(() => { const f = el0.dataset.focus === 'methods' ? document.querySelector('#methods .m-v') : document.getElementById(el0.dataset.focus); if (f) { const dt = f.closest('details'); if (dt) dt.open = true; f.focus(); f.scrollIntoView({ block: 'center' }); } }); return; }
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act, d = el.dataset;
  if (el.tagName === 'BUTTON' && el.type !== 'submit') e.preventDefault();
  if (a[0] === 'x' || a.startsWith('pro-') || a.startsWith('pf-')) return; // invitados, red extendida y administración: ext.js; PRO: pro.js; plataforma: platform-ui.js
  switch (a) {
    case 'fab': return sheetFab();
    // primeros pasos, glosario y mapa simple
    case 'glos': return sheetGlos(d.v);
    case 'mapadv': S.mapAdv = true; return render();
    case 'obenough': LS.set('red.ob.enough', true); S.cercOrder = null; toast(__('Con eso alcanza para arrancar')); return go(focus() && !focusState().steps.pedido ? 'agentes' : 'hoy');
    case 'cercdone': S.cercOrder = null; return go(focus() && !focusState().steps.pedido ? 'agentes' : 'hoy');
    case 'closereview': return sheetClose();
    case 'closelater': LS.set('red.close.later', addDays(today(), 7)); closeSheet(); return render();
    case 'focusoff': LS.set('red.focus.off', true); return render();
    case 'obskip': LS.set('red.ob.avisos', true); return render();
    case 'obskipagent': LS.set('red.ob.agente', true); return render();
    case 'obhide': LS.set('red.ob.off', true); render(); return toast(__('Guía oculta'), { label: __('Deshacer'), fn: () => { LS.set('red.ob.off', false); render(); } });
    case 'cercpick': S.cercOpen = +d.id || null; render(); if (S.cercOpen && matchMedia('(pointer:fine)').matches) document.getElementById('cq-help')?.focus(); return;
    case 'epdue': { const f = document.getElementById('e-pdue'); if (!f) return; const off = el.classList.contains('on'); f.value = off ? '' : d.v; // tocar la elegida la saca
      el.parentElement.querySelectorAll('button').forEach((x) => { const on = !off && x === el; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); }); return; }
    case 'edate': { const f = document.getElementById('e-date'); if (f) f.value = addDays(today(), -(+d.v || 0)); el.parentElement.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === el)); return; }
    // red extendida y minuto de la semana
    case 'sharenet': return shareFile(document.getElementById('share-scope')?.value || 'cercanos');
    case 'peerask': case 'peerwa': {
      const peer = allPeers().find((x) => x.id === +d.peer); if (!peer) return;
      // a un invitado de esta instalación se le pide desde la app (le llega a quién, aunque no comparta nombres); a un
      // socio que solo compartió un archivo, por WhatsApp
      if (d.act === 'peerask' && peer.member != null && d.pk) return sheetExtAsk(peer, d);
      closeSheet(); const msg = __('Hola {0}! ¿Me presentarías a {1}? Te cuento para qué cuando hablemos.', firstName(peer.from), d.n); const pm = (peer.contactId && C(peer.contactId)) || K.matchNames([peer.from], S.data.contacts)[0];
      if (pm?.id) return sheetReconnect(pm.id, { msg, why: d.anon ? __('Está en la red de {0}, que no comparte nombres: se la describís y te dice quién es.', peer.from) : __('{0} está en la red de {1}.', d.n, peer.from) }); navigator.clipboard?.writeText(msg).then(() => toast(__('Mensaje copiado: mandáselo a ') + peer.from)); return; }
    case 'extaskgo': {
      const why = (document.getElementById('xa-why')?.value || '').trim();
      const r = await api('POST', '/api/ext/ask', { member: +d.member, k: d.pk, why, desc: d.n }); closeSheet();
      toast(r.existing ? __('Ya se lo habías pedido: está en curso') : __('Listo: le llegó a {0}', firstName(d.to || ''))); await reload().catch(() => {}); render(); return; }
    case 'extaskyes': case 'extaskno': {
      const r = await api('POST', `/api/ext/ask/${+d.id}/answer`, { ok: d.act === 'extaskyes' }); await reload().catch(() => {});
      if (r.intro) { const it = S.data.intros.find((i) => i.id === r.intro); toast(__('Quedó en Conectar: mandale el link a {0}', firstName(cname(it?.b) || ''))); if (it) return sheetIntro({ a: it.a, b: it.b, t: it.type, why: it.reason }); }
      else toast(__('Listo, no se la pedimos a nadie')); render(); return; }
    case 'thankopener': { const c = C(+d.id); if (!c) return; return sheetReconnect(c.id, { why: __('Te abrió muchas puertas este año: vale la pena que lo sepa.'), msg: __('Hola {0}! Estaba repasando el año y me di cuenta de cuántas puertas me abriste. ¡Gracias de verdad! ¿Te puedo ayudar con algo?', firstName(c.name)) }); }
    case 'rondawrite': { const c = C(+d.id); if (!c) return; const rs = rondaReasons(c); return sheetReconnect(c.id, { why: rs.length ? __('Por qué ahora: ') + rs.map((r) => r.why).join(' · ') + '.' : '' }); }
    case 'rondanew': { const R0 = ronda(); const more = rondaPick(R0.ids); if (!more.length) { toast(__('No hay más para esta semana')); return; } R0.ids = [...R0.ids.filter((id) => R0.sent[id]), ...more]; rondaSave(R0); return render(); }
    case 'goaladd': return sheetGoal();
    case 'goaledit': return sheetGoal(S.data.goals.find((g) => g.id === +d.id) || {});
    case 'extadd': return sheetExt({ via: +d.id });
    case 'extedit': { const x = S.data.exts.find((x) => x.id === +d.id); if (x) sheetExt(x); return; }
    case 'extaccept': { const x = S.data.exts.find((x) => x.id === +d.id); if (x) sheetExt(x); return; }
    case 'extintro': { const x = S.data.exts.find((x) => x.id === +d.id); if (x && C(x.via)) { closeSheet(); sheetReconnect(+x.via, { msg: extIntroMsg(x), why: __('Conoce a {0}.', extTitle(x)) }); } return; }
    case 'ckskip': { LS.set(hoyKey(), [...hoyHidden(), d.k]); return render(); }
    case 'waparse': { const t = document.getElementById('wa-text')?.value || ''; if (!t.trim()) { toast(__('Pegá el chat o elegí el archivo')); return; } return waRead(t); }
    case 'close': return closeSheet();
    case 'back': if (S.dirty && !confirm(__('Tenés cambios sin guardar. ¿Salir igual?'))) return; S.dirty = false; return history.length > 1 ? history.back() : go('red');
    case 's-newcontact': closeSheet(); return go('editar/nuevo');
    case 's-encuentro': closeSheet(); S.prefill = null; return go('encuentro');
    case 'impsel': { const L = S.importList || []; if (S.impBusy) return;
      if (d.v === 'none') L.forEach((x) => (x.on = false)); else if (d.v === 'sug') L.forEach((x) => { if (x.sug && !x.dup) x.on = true; }); else if (d.v === 'have') L.forEach((x) => { if (x.dupId && x.strong) x.on = true; }); /* solo los seguros (LinkedIn, mail, teléfono): por el nombre, uno por uno */ else if (d.v === 'unshown') impShown().forEach((x) => (x.on = false)); else impShown().forEach((x) => { if (!x.dup) x.on = true; });
      return impRefresh(); }
    case 'wipe': return sheetWipe();
    case 'wipepick': { const g = wipeGroups().find((x) => x.k === d.v); if (g && g.ids.length) sheetWipeConfirm(g); return; }
    case 'impmore': S.impShow = (S.impShow || IMP_PAGE) + IMP_PAGE; return impRefresh();
    case 'ideamap': {
      let f;
      if (d.ai != null && d.ai !== '') { const x = S.data.aiMatch.ideas[+d.ai]; f = { title: x.title, items: (x.people || []).filter((p) => C(p.id)).map((p) => ({ label: p.role || '', id: +p.id })) }; }
      else { const idea = S.data.ideas.find((x) => x.id === +d.id); f = { title: idea.title, items: (idea.needs || []).map((n) => { const m = n.contactId && C(n.contactId) ? { c: C(n.contactId) } : whoSolves(n.label, idea.fromId)[0]; return { label: n.label, id: m ? m.c.id : null }; }) }; if (idea.fromId && C(idea.fromId)) f.items.unshift({ label: __('te la pasó'), id: idea.fromId }); }
      S.ideaFocus = f; S.mapFilter = null; S.lens = 'todo'; S.timeIdx = null; G.sel = null; if (mapMode() === 'grupos') S.mapMode = 'anillos'; return go('red');
    }
    case 'theme': LS.set('red.theme', d.v); applyTheme(); return setTimeout(render, 30);
    case 'lang': RedI18n.choose(d.v || null); return location.reload();
    case 'install': installEvt?.prompt(); installEvt?.userChoice.finally(() => { installEvt = null; render(); }); return;
    case 'newtask': closeSheet(); return sheetTask(d.id ? { contactId: +d.id } : {});
    case 'taskedit': { const t = S.data.tasks.find((x) => x.id === +d.id) || {}; return t.type === 'escribir' && C(t.contactId) ? sheetRemind(C(t.contactId), t) : sheetTask(t); }
    case 'newtrip': closeSheet(); return sheetTrip();
    case 'tripedit': return sheetTrip(S.data.trips.find((x) => x.id === +d.id) || {});
    case 'newgathering': closeSheet(); return sheetGathering();
    case 'meet': closeSheet(); return sheetMeet(d.id ? +d.id : undefined);
    case 'meetev': return sheetMeet(+d.v);
    case 'qrseen': LS.set(QR_SEEN, +d.id); return render();
    case 'gathedit': return sheetGathering(S.data.gatherings.find((x) => x.id === +d.id) || {});
    case 'gathatt': { const e = S.data.gatherings.find((x) => x.id === +d.id); if (e) sheetAttendees(e); return; }
    case 'tripwrite': return sheetReconnect(+d.id, { msg: d.msg, why: d.why });
    case 'gathwrite': { const e = S.data.gatherings.find((x) => x.id === +d.ev); const c = C(+d.id); if (!e || !c) return; return sheetReconnect(c.id, { msg: __('¡Qué bueno verte en {0}, {1}! Me quedé con ganas de seguir la charla. ¿Nos tomamos un café en estos días?', e.title, firstName(c.name)), why: __('Seguimiento de {0}.', e.title), gatherId: e.id }); }
    case 'newremind': closeSheet(); return C(+d.id) && sheetRemind(C(+d.id));
    case 'remdue': { document.getElementById('rm-due').value = d.v; document.querySelectorAll('[data-act=remdue]').forEach((x) => x.classList.toggle('on', x === el)); return; }
    case 'remwrite': { const t = S.data.tasks.find((x) => x.id === +d.id); if (t) sheetReconnect(t.contactId, { reason: t.reason, taskId: t.id }); return; }
    case 'thank': { const i = S.data.intros.find((x) => x.id === +d.i); if (i && C(+d.p) && C(+d.c)) sheetThank(i, C(+d.p), C(+d.c)); return; }
    case 'profile': { const c = C(+d.id); if (c) sheetProfile(c); return; }
    case 'staleask': {
      const r = S.data.requests.find((x) => x.id === +d.id); const c = r && C(r.fromId); if (!c) return;
      const ph = K.methodsOf(c).find((m) => m.type === 'whatsapp') || K.methodsOf(c).find((m) => m.type === 'phone'); const href = ph && K.METHODS.whatsapp.href(ph.value);
      const text = encodeURIComponent(__('Hola {0}! ¿Seguís necesitando {1}? Contame así te sigo buscando, o lo saco de mi lista si ya lo resolviste.', firstName(c.name), r.need));
      window.open(href ? `${href}?text=${text}` : `https://wa.me/?text=${text}`, '_blank', 'noopener');
      save('request', { ...r, checkedAt: today() }).then((x) => { Object.assign(r, x); render(); }).catch((e2) => toast(e2.message)); return;
    }
    case 'taskdue': { const inp = document.getElementById('t-due'); inp.value = d.v; document.querySelectorAll('[data-act=taskdue]').forEach((x) => x.classList.toggle('on', x === el)); return; }
    case 'newevent': return sheetEvent(+d.id);
    case 'hoyhide': { const h = [...hoyHidden(), d.k]; LS.set(hoyKey(), h); return render(); }
    case 'sharestats': { const on = el.checked; api('PUT', '/api/settings', { shareStats: on }).then(async () => { S.data.settings.shareStats = on; await reload().catch(() => {}); toast(on ? __('Sumás y recibís lo que les funciona a otros') : __('Ya no compartís cuentas')); render(); }).catch((e2) => { el.checked = !on; toast(e2.message); }); return; }
    case 'mailnotif': { const on = el.checked; api('PUT', '/api/settings', { mailNotif: on }).then(() => { S.data.settings.mailNotif = on; toast(on ? __('Avisos por mail activados') : __('Avisos por mail apagados')); }).catch((e2) => { el.checked = !on; toast(e2.message); }); return; }
    case 'dailypush': { const on = el.checked; api('PUT', '/api/settings', { dailyPush: on }).then(() => { S.data.settings.dailyPush = on; toast(on ? __('Aviso diario activado') : __('Aviso diario apagado')); }).catch((e2) => { el.checked = !on; toast(e2.message); }); return; }
    case 'valkind': document.querySelectorAll('[data-act=valkind]').forEach((x) => x.classList.toggle('on', x === el && !x.classList.contains('on'))); return;
    case 'sharelink': if (navigator.share) { navigator.share({ title: __('Pedime una intro'), url: d.v }).catch(() => {}); } else { navigator.clipboard?.writeText(d.v).then(() => toast(__('Link copiado'))); } return;
    case 'ideaclose': S.ideaFocus = null; return render();
    case 'searchf': S.searchF = d.v; document.querySelectorAll('[data-act=searchf]').forEach((b) => b.classList.toggle('on', b === el)); return drawResults();
    case 'newfromsearch': S.newName = S.searchQ; return go('editar/nuevo');
    case 'gclose': G.open.delete(d.v); G.comm = null; return initGraph();
    case 'greset': { G.saved = new Map(); try { localStorage.removeItem(GPOS); } catch { /* sin almacenamiento */ } G.nodes = []; G.sel = null; G.comm = null; return initGraph(); }
    case 'mapf': S.mapFilter = d.v || null; S.lens = 'todo'; if (mapMode() === 'grupos') S.mapMode = 'anillos'; return render();
    case 'mapmode': stopPlay(); S.mapMode = d.v; G.sel = null; return render();
    case 'lens': S.lens = d.v; S.mapFilter = null; return render();
    case 'colorby': S.colorBy = d.v; return render();
    case 'gofrios': S.searchQ = ''; S.searchF = 'frios'; return go('buscar');
    case 'timeplay': return togglePlay();
    case 'mapfs': { const w = document.getElementById('mapwrap'); const fs = w.classList.toggle('fs'); el.setAttribute('aria-label', fs ? __('Salir de pantalla completa') : __('Pantalla completa')); document.body.style.overflow = fs ? 'hidden' : ''; return; }
    case 'gsort': S.groupSort = d.v; return render();
    case 'grouplist': S.searchQ = [__('Otros'), __('Sin rubro')].includes(d.v) ? '' : d.v; S.searchF = 'todos'; return go('buscar');
    case 'connf': S.connFilter = d.v; return render();
    case 'newreq': return sheetReq();
    case 'newidea': return sheetIdea();
    case 'editidea': return sheetIdea(+d.id);
    case 'addrel': return sheetRel(+d.id);
    case 'addfavor': return sheetFavor(+d.id);
    case 'intro': return sheetIntro(d);
    case 'dismiss': return sheetDismiss(d);
    case 'brief': closeSheet(); return openBrief(+d.id);
    case 'revstart': S.rev = null; return go('repaso');
    case 'revskip': return revNext(false);
    case 'revchange': { const box = el.closest('.col'); box.innerHTML = `<form id="frev" data-id="${esc(d.id)}" class="col" style="width:100%"><label for="rev-v" class="tiny muted" style="margin:0">${__('Qué busca ahora')}</label><input id="rev-v" placeholder="${__('Ej: local en Palermo, socio técnico, inversor…')}"><button class="btn primary full" type="submit">${__('Guardar')}</button></form>`; document.getElementById('rev-v').focus(); return; }
    case 'inlineedit': {
      const c = C(+d.id); if (!c || !INLINE_FIELDS.includes(d.f)) return; const big = d.f === 'notes';
      const f = document.createElement('form'); f.className = 'card col'; f.id = 'finline'; f.dataset.id = c.id; f.dataset.f = d.f; f.style.gap = '8px';
      f.innerHTML = `<label for="inl-v" class="tiny muted" style="margin:0">${esc(d.l)}${big ? '' : (' ' + __('· separá con comas'))}</label><textarea id="inl-v" style="min-height:${big ? 110 : 70}px">${esc(c[d.f] || '')}</textarea><div class="row"><button type="button" class="btn sm grow" data-act="inlinecancel">${__('Cancelar')}</button><button type="submit" class="btn sm primary grow">${__('Guardar')}</button></div>`;
      el.replaceWith(f); const t = f.querySelector('textarea'); t.focus(); t.setSelectionRange(t.value.length, t.value.length); return;
    }
    case 'inlinecancel': return render();
    case 'selmode': S.sel = S.sel ? null : new Set(); return render();
    case 'selt': { const id = +d.id; S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id); return drawResults(); }
    case 'selall': { const ids = S.lastList || []; const all = ids.length && ids.every((x) => S.sel.has(x)); ids.forEach((x) => (all ? S.sel.delete(x) : S.sel.add(x))); return drawResults(); }
    case 'stylelearn': { const on = el.checked; if (!on && (S.data.settings.styleCount || 0) && !confirm(__('Se borran los ejemplos que ya aprendió. ¿Apagar?'))) { el.checked = true; return; } api('PUT', '/api/settings', { styleLearn: on }).then(() => { S.data.settings.styleLearn = on; if (!on) S.data.settings.styleCount = 0; toast(on ? __('Claude aprende de cómo corregís los mensajes') : __('Listo: no aprende más y se borró lo aprendido')); render(); }).catch((e2) => { el.checked = !on; toast(e2.message); }); return; }
    case 'ainotes': { const on = el.checked; api('PUT', '/api/settings', { aiNotes: on }).then(() => { S.data.settings.aiNotes = on; toast(on ? __('Claude ve tus notas') : __('Tus notas ya no se comparten con Claude')); }).catch((e2) => { el.checked = !on; toast(e2.message); }); return; }
    case 'vcard': {
      const c = C(+d.id); if (!c) return; const vcf = K.buildVcard(c); const fname = (c.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 ._-]+/g, '').trim() || 'contacto') + '.vcf'; // sin acentos: algunos navegadores ignoran el nombre si los tiene
      let file = null; try { file = new File([vcf], fname, { type: 'text/vcard' }); } catch (_) {}
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) { navigator.share({ files: [file], title: c.name }).catch(() => {}); return; }
      const u = URL.createObjectURL(new Blob([vcf], { type: 'text/vcard' })); const x = document.createElement('a'); x.href = u; x.download = fname; document.body.appendChild(x); x.click(); x.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
      toast(__('Tarjeta descargada: adjuntala en el chat')); return;
    }
    case 'bulk': {
      if (!S.sel?.size) return;
      if (d.v === 'tag') return openSheet(`<h2>${__('Agregar a una lista')}</h2><p class="sub">${__('{0} contacto{1}', S.sel.size, S.sel.size === 1 ? '' : 's')}</p><form id="fbulktag"><label for="bk-tag">${__('Lista')}</label><input id="bk-tag" required list="bk-tags" placeholder="${__('Ej: cena, inversores…')}" autocomplete="off"><datalist id="bk-tags">${allTags().map((t) => `<option value="${esc(t)}">`).join('')}</datalist>${allTags().length ? `<div class="chips" style="flex-wrap:wrap;padding-top:8px">${allTags().map((t) => `<button type="button" class="chip" data-act="bktag" data-v="${esc(t)}">#${esc(t)}</button>`).join('')}</div>` : ''}<div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow">${__('Agregar')}</button></div></form>`);
      if (d.v === 'place') return openSheet(`<h2>${__('Dónde viven')}</h2><p class="sub">${__('{0} contacto{1}. Lo que dejes vacío no se cambia.', S.sel.size, S.sel.size === 1 ? '' : 's')}</p><form id="fbulkplace">${placeInputs({}, 'bp')}<div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow">${__('Guardar')}</button></div></form>`);
      if (d.v === 'cad') return openSheet(`<h2>${__('Cada cuánto hablarles')}</h2><p class="sub">${__('{0} contacto{1}', S.sel.size, S.sel.size === 1 ? '' : 's')}</p><div class="col"><button class="btn full" data-act="bulkcad" data-v="0">${__('Según su cercanía')}</button>${K.CADENCE_PRESETS.map(([n, l]) => `<button class="btn full" data-act="bulkcad" data-v="${n}">${l}</button>`).join('')}<button class="btn full" data-act="bulkcad" data-v="quiet">${__('No avisarme por ellos')}</button><button class="btn full" data-act="close">${__('Cancelar')}</button></div>`);
      if (d.v === 'close') return openSheet(`<h2>${__('Cercanía')}</h2><p class="sub">${__('{0} contacto{1}', S.sel.size, S.sel.size === 1 ? '' : 's')}</p><div class="col">${CLOSE.map((l, i) => `<button class="btn full" data-act="bulkclose" data-v="${i + 1}">${l}</button>`).join('')}<button class="btn full" data-act="close">${__('Cancelar')}</button></div>`);
      break;
    }
    case 'bktag': document.getElementById('bk-tag').value = d.v; return;
    case 'reconnect': return sheetReconnect(+d.id);
    case 'cadence': return sheetCadence(C(+d.id));
    case 'chatq': return chatSend(d.v);
    case 'chatnew': if (JOBS.some((j) => j.key === 'agent')) return toast(__('Esperá a que termine de responder')); S.chat = { msgs: [], refs: {}, seq: 0 }; saveChat(); return render();
    case 'chatskip': { const x = chat().msgs[+d.m]?.actions?.[+d.k]; if (x) { x.state = 'skip'; saveChat(); render(); } return; }
    case 's-copiloto': closeSheet(); return go('copiloto');
    case 'mic': return toggleMic();
    case 'cppick': return cpSet(d.cp, [...cpVal(d.cp), +d.id]);
    case 'cpdel': return cpSet(d.cp, cpVal(d.cp).filter((x) => x !== +d.id), false);
    case 'vcontact': return sheetVoiceContact(!!d.mic);
    case 'vcmic': return toggleMic(document.getElementById('vc-mic'), document.getElementById('vc-text'));
    case 'supopen': return sheetSuper(d.i);
    case 'superno': return superNo(d.v);
    case 'supmapno': return superMapNo();
    case 'rbsame': { const h = el.closest('.rb-hint'); const inp = h?._inp; if (inp) { inp.value = d.v; if (inp.closest('#fc')) S.dirty = true; } h?.remove(); return; }
    case 'addrub': S.dirty = true; document.getElementById('rubs').insertAdjacentHTML('beforeend', rubroRow()); return;
    case 'addmethod': S.dirty = true; document.getElementById('methods').insertAdjacentHTML('beforeend', methodRow()); document.querySelector('#methods .m-row:last-child .m-t').focus(); return;
    case 'rmmethod': S.dirty = true; el.closest('.m-row').remove(); return;
    case 'picktag': { S.dirty = true; const inp = document.getElementById('f-tags'); const ts = inp.value.split(',').map((t) => t.trim()).filter(Boolean); const i = ts.indexOf(d.v); i < 0 ? ts.push(d.v) : ts.splice(i, 1); inp.value = ts.join(', '); el.classList.toggle('on', i < 0); return; }
    case 'tagsearch': S.searchQ = ''; S.searchF = 'tag:' + d.v; return go('buscar');
    case 'copy': navigator.clipboard?.writeText(d.v).then(() => toast(__('Copiado')), () => toast(d.v)); return;
    case 'rmrub': S.dirty = true; el.closest('.rub-row').remove(); return;
    case 'pickclose': S.dirty = true; document.querySelectorAll('#f-close button').forEach((b) => b.classList.toggle('on', b === el)); return;
    case 'pickdir': document.querySelectorAll('#fav-dir button').forEach((b) => b.classList.toggle('on', b === el)); return;
    case 'mtag': { S.tableOpts = readTableOpts(); const r = S.tableOpts.tags; const i = r.indexOf(d.v); i < 0 ? r.push(d.v) : r.splice(i, 1); el.classList.toggle('on'); return; }
    case 'mcity': { S.tableOpts = readTableOpts(); const r = S.tableOpts.cities; const i = r.indexOf(d.v); i < 0 ? r.push(d.v) : r.splice(i, 1); el.classList.toggle('on'); return; }
    case 'placesearch': S.searchQ = ''; S.searchF = 'place:' + d.v; return go('buscar');
    case 'mrub': { S.tableOpts = readTableOpts(); const r = S.tableOpts.rubros; const i = r.indexOf(d.v); i < 0 ? r.push(d.v) : r.splice(i, 1); el.classList.toggle('on'); return; }
    case 'mbuild': S.tableOpts = readTableOpts(); S.table = buildTable(S.tableOpts); S.tableAi = null; render(); setTimeout(() => document.querySelector('.section:last-of-type')?.scrollIntoView({ block: 'start' })); return;
    case 'mlog': S.prefill = { ids: S.table.ids, title: S.tableOpts.occasion || __('Mesa'), date: today() }; S.voiceText = ''; return go('encuentro');
    case 'wq': return whoStart(d.v);
    case 'wreq': return sheetReq(S.who?.q || '');
    case 'wreach': { const q = S.who?.q || ''; S.reach = q ? { q, targets: reachTargets(q) } : null; return go('llegar'); }
    case 'lgo': { const q = document.getElementById('l-q').value.trim(); if (!q) return; S.reach = { q, targets: reachTargets(q) }; return render(); }
    case 'reachme': S.reach = { q: cname(d.id), targets: [+d.id] }; return go('llegar');
    case 'inboxopen': return openInbox(S.data.inboxs.find((x) => x.id === +d.id));
    case 'wa': {
      const text = document.getElementById(d.src).value; const c = C(d.c);
      if (d.c) sentStart(d.src, +d.c, text, d.mark);
      if (d.mark && S.introCtx) { const x = S.introCtx; const i = introFor(x.a, x.b); const patch = { [d.mark + 'Asked']: true, [d.mark + 'AskedAt']: today() }; (i ? save('intro', { ...i, ...patch }).then((r) => Object.assign(i, r)) : save('intro', { a: x.a, b: x.b, type: x.t, reason: x.why, date: today(), status: 'consultando', ...patch }).then((r) => S.data.intros.push(r))).then(() => setTimeout(() => sheetIntro({ a: x.a, b: x.b, t: x.t, why: x.why, req: x.req }), 600)).catch((e) => toast(e.message)); }
      if (!d.c && navigator.share) { navigator.share({ text }).catch(() => {}); return; }
      if (!d.c) { navigator.clipboard?.writeText(text); toast(__('Copiado')); return; }
      window.open(c?.phone ? `https://wa.me/${c.phone.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener'); return;
    }
  }
  await busy(el, async () => {
    switch (a) {
      case 'setclose': { const c = C(+d.id); Object.assign(c, await save('contact', { ...c, closeness: +d.v })); render(); break; }
      case 'cercclaim': { // desde Tus más cercanos: lo eligió como cercano (como al guardar) y le manda el link para que lo cuente
        const c = C(+d.id); if (!c) break;
        if ((c.closeness || 2) < 4) { Object.assign(c, await save('contact', { ...c, closeness: 4 })); invalidate(); }
        const r = await api('POST', `/api/contacts/${c.id}/claim`, {}); c.claim = { ...(c.claim || {}), token: r.token };
        S.cercOpen = null; render(); sheetClaim(c, r); break;
      }
      case 'claimlink': case 'claimrenew': { const c = C(+d.id); if (!c) break; const r = await api('POST', `/api/contacts/${c.id}/claim`, { renew: a === 'claimrenew' }); c.claim = { token: r.token }; sheetClaim(c, r); if (a === 'claimrenew') toast(__('Link nuevo: el anterior ya no anda')); break; }
      case 'selfpend': { const c = C(+d.id); if (!c) break; const r = await api('POST', `/api/contacts/${c.id}/self`, { pending: d.v }); delete c.selfPending; Object.assign(c, r); invalidate(); toast(d.v === 'use' ? __('Listo: usás lo que contó') : __('Listo: queda lo tuyo')); render(); break; }
      case 'selfuse': { const c = C(+d.id); if (!c) break; Object.assign(c, await api('POST', `/api/contacts/${c.id}/self`, { use: d.v === '1' })); if (d.v !== '1') { delete c.self; } else { delete c.selfOff; } invalidate(); render(); toast(d.v === '1' ? __('Listo: usás lo que cuenta {0}', firstName(c.name)) : __('Listo: volvió lo que tenías anotado')); break; }
      case 'quicklog': { const it = await save('interaction', { date: today(), contactIds: [+d.id], summary: __('Contacto'), pending: '' }); S.data.interactions.push(it); render(); toast(__('Contacto registrado hoy'), { fn: async () => { await del('interaction', it.id); S.data.interactions = S.data.interactions.filter((x) => x.id !== it.id); render(); } }); break; }
      case 'delcontact': { const id = +d.id; const nm = cname(id); S.dirty = false; await del('contact', id); try { await reload(); } catch (_) { dropLocal(id); } go('red'); toast(__('{0} fue a la papelera', nm), { fn: () => restoreContact(id) }); break; }
      case 'trashrestore': await restoreContact(+d.id); break;
      case 'trashpurge': { const c = (S.data.trash || []).find((x) => x.id === +d.id); if (!confirm(__('¿Borrar a {0} para siempre? No se puede deshacer.', c ? c.name : __('este contacto')))) return; await api('DELETE', `/api/contact/${+d.id}?hard=1`); await reload(); toast(__('Borrado para siempre')); render(); break; }
      case 'bulk': {
        const ids = [...S.sel];
        if (d.v === 'private') { const all = ids.every((id) => C(id)?.private); await bulkUpdate({ private: !all }, (n) => (all ? __('{0} ya no son privados', n) : __('{0} privado{1}: no se comparten con Claude', n, n === 1 ? '' : 's'))); break; }
        if (d.v === 'trash') {
          if (!confirm(__('¿Mandar {0} contacto{1} a la papelera? Podés recuperarlos durante 30 días.', ids.length, ids.length === 1 ? '' : 's'))) return;
          await api('POST', '/api/contacts/bulk-update', { ids, trash: true }); await reload(); S.sel = new Set(); render();
          toast(__('{0} a la papelera', ids.length), { fn: async () => { for (const id of ids) await api('POST', `/api/contacts/${id}/restore`).catch(() => {}); await reload(); render(); toast(__('Recuperados')); } });
        }
        break;
      }
      case 'bulkcad': closeSheet(); await bulkUpdate(d.v === 'quiet' ? { quiet: true } : { cadence: +d.v || null, quiet: false }, (n) => __('{0} contacto{1}: {2}', n, n === 1 ? '' : 's', d.v === 'quiet' ? __('sin avisos') : +d.v ? K.cadenceLabel(+d.v) : __('ritmo según su cercanía'))); break;
      case 'cadset': case 'cadquiet': { const c = C(+d.id); if (!c) return; closeSheet(); const patch = a === 'cadquiet' ? { quiet: !c.quiet } : { cadence: K.cadenceDays(d.v), quiet: false }; Object.assign(c, await save('contact', { ...c, ...patch })); render(); toast(c.quiet ? __('No te aviso más por {0}', firstName(c.name)) : __('{0}: hablar {1}', firstName(c.name), K.cadenceLabel(cadence(c)))); break; }
      case 'cadreset': { await api('PUT', '/api/settings', { cadences: {} }); S.data.settings.cadences = K.cadenceDefaults(); toast(__('Ritmos de fábrica')); render(); break; }
      case 'bulkclose': closeSheet(); await bulkUpdate({ closeness: +d.v }, (n) => __('{0} contacto{1}: {2}', n, n === 1 ? '' : 's', CLOSE[+d.v - 1].toLowerCase())); break;
      case 'dismisswhy': {
        const A = +d.a, B = +d.b; const note = (document.getElementById('dw-note')?.value || '').trim().slice(0, 300); closeSheet();
        const base = { a: A, b: B, type: d.t || 'negocio', reason: d.why || '', date: today(), ...(note ? { note } : {}) };
        if (d.v === 'conocidos') {
          await ensureRelation(A, B, 'manual'); const rel = S.data.relations.find((r) => pairKey(r.a, r.b) === pairKey(A, B));
          // con comentario queda también la intro descartada, para que Claude lo lea ("se conocen pero se pelearon"); sin motivo de cruce no le enseña nada al predictor
          const it = note ? await save('intro', { ...base, status: 'descartada', why: 'conocidos' }) : null; if (it) { S.data.intros.push(it); invalidate(); } render();
          toast(__('Anotado: ya se conocen'), rel || it ? { fn: async () => { if (rel) { await del('relation', rel.id); S.data.relations = S.data.relations.filter((x) => x.id !== rel.id); } if (it) { await del('intro', it.id); S.data.intros = S.data.intros.filter((x) => x.id !== it.id); invalidate(); } render(); } } : undefined); break;
        }
        const it = await save('intro', d.v === 'momento' ? { ...base, status: 'pospuesta', until: addDays(today(), 30) } : { ...base, status: 'descartada', why: d.v, ...(d.v === 'sin-sentido' ? { tokens: pairTokens(A, B) } : {}) });
        S.data.intros.push(it); invalidate(); render();
        toast(d.v === 'momento' ? __('Te la vuelvo a sugerir en un mes') : d.v === 'sin-sentido' ? __('Listo: voy a sugerir menos cruces así') : __('Sugerencia descartada'), { fn: async () => { await del('intro', it.id); S.data.intros = S.data.intros.filter((x) => x.id !== it.id); invalidate(); render(); } });
        break;
      }
      case 'optinlink': {
        const x = S.introCtx; if (!x) return; let i = introFor(x.a, x.b);
        if (!i) { i = await save('intro', { a: x.a, b: x.b, type: x.t, reason: x.why, date: today(), status: 'consultando', askedAt: today() }); S.data.intros.push(i); }
        if (i.id < 0) { toast(__('Sin conexión: el link se crea cuando vuelva la señal')); return; }
        const me = C(d.side === 'a' ? i.a : i.b), other = C(d.side === 'a' ? i.b : i.a); // lo que ve en su link, dicho para esa persona
        const r = await api('POST', `/api/intro/${i.id}/optin`, { side: d.side, why: me && other ? introWhy(me, other, x.why) : x.why }); i.optin = { ...(i.optin || {}), [d.side]: { token: r.token } };
        const ta = document.getElementById('ia-' + d.side); const url = location.origin + r.path; if (ta && !ta.value.includes(url)) ta.value = ta.value.trim() + __('\n\nSi te copa, decime acá con un toque: {0}', url);
        sheetIntro({ a: x.a, b: x.b, t: x.t, why: x.why, req: x.req }); toast(__('Link agregado al mensaje')); break;
      }
      case 'savemyemails': { const v = document.getElementById('s-myemails').value.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter((x) => x.includes('@')); await api('PUT', '/api/settings', { myEmails: v }); S.data.settings.myEmails = v; toast(v.length ? __('Guardado') : __('Sin direcciones: no se anota solo')); break; }
      case 'savename': { const v = document.getElementById('s-name').value.trim(); await api('PUT', '/api/settings', { myName: v }); S.data.settings.myName = v; toast(__('Guardado')); break; }
      case 'tripseen': { const t = S.data.trips.find((x) => x.id === +d.trip); const c = C(+d.id); if (!t || !c) return;
        Object.assign(t, await save('trip', { ...t, seen: [...new Set([...(t.seen || []), c.id])] }));
        S.data.interactions.push(await save('interaction', { date: today(), contactIds: [c.id], summary: __('Nos vimos en {0}', t.city || t.country), pending: '' })); toast(__('Anotado')); render(); break; }
      case 'tripai': { S.tripAi = { ...(S.tripAi || {}), [+d.id]: await api('POST', '/api/ai/trip', { id: +d.id }) }; render(); break; }
      case 'gathai': { S.gathAi = { ...(S.gathAi || {}), [+d.id]: await api('POST', '/api/ai/gathering', { id: +d.id }) }; render(); break; }
      case 'tripdel': { if (!confirm(__('¿Borrar este viaje?'))) return; await del('trip', +d.id); S.data.trips = S.data.trips.filter((x) => x.id !== +d.id); closeSheet(); go('viajes'); break; }
      case 'gathdel': { if (!confirm(__('¿Borrar este evento?'))) return; await del('gathering', +d.id); S.data.gatherings = S.data.gatherings.filter((x) => x.id !== +d.id); closeSheet(); go('eventos'); break; }
      case 'gathmet': {
        const e = S.data.gatherings.find((x) => x.id === +d.id); const now = [...document.querySelectorAll('.ev-met:checked')].map((x) => +x.value); const fresh = now.filter((x) => !(e.met || []).includes(x));
        Object.assign(e, await save('gathering', { ...e, met: now }));
        if (fresh.length) S.data.interactions.push(await save('interaction', { date: e.date || today(), contactIds: fresh, summary: __('En {0}', e.title), pending: '' }));
        toast(now.length ? __('Anotado: hablaste con {0}', now.length) : __('Guardado')); render(); break;
      }
      case 'gathtasks': {
        const e = S.data.gatherings.find((x) => x.id === +d.id); const todo = (e.met || []).filter((x) => !(e.followed || []).includes(x) && C(x) && !openTasks().some((t) => t.contactId === x && t.gatherId === e.id));
        for (const x of todo) S.data.tasks.push(await save('task', { title: __('Seguimiento: {0} ({1})', firstName(cname(x)), e.title), contactId: x, due: addDays(today(), 2), done: false, gatherId: e.id }));
        toast(todo.length ? __('{0} pendiente{1} para pasado mañana', todo.length, todo.length > 1 ? 's' : '') : __('Ya tenían pendiente')); render(); break;
      }
      case 'gathcreate': {
        const e = S.data.gatherings.find((x) => x.id === +d.id); const names = (S.evUnmatched || {})[e.id] || []; const made = [];
        if (names.length) { const r = await api('POST', '/api/contacts/bulk', { contacts: names.map((n) => ({ name: n, closeness: 1, metAt: e.date || today(), notes: __('Del evento: {0}', e.title) })) }); S.data.contacts.push(...r.created); made.push(...r.created.map((c) => c.id)); }
        Object.assign(e, await save('gathering', { ...e, attendees: [...new Set([...(e.attendees || []), ...made])] })); S.evUnmatched = { ...(S.evUnmatched || {}), [e.id]: [] }; invalidate(); toast(__('{0} contacto{1} nuevo{2}', made.length, made.length === 1 ? '' : 's', made.length === 1 ? '' : 's')); render(); break;
      }
      case 'thankdone': { const i = S.data.intros.find((x) => x.id === +d.i); if (!i) return; sentClear(+d.p); Object.assign(i, await save('intro', { ...i, thanked: [...new Set([...(i.thanked || []), +d.p])] })); closeSheet(); toast(__('Bien ahí')); render(); break; }
      case 'stalekeep': { const r = S.data.requests.find((x) => x.id === +d.id); Object.assign(r, await save('request', { ...r, checkedAt: today() })); toast(__('Te pregunto de nuevo en dos semanas')); render(); break; }
      case 'profileskip': { const c = C(+d.id); Object.assign(c, await save('contact', { ...c, profileAskedAt: today() })); render(); break; }
      case 'profai': {
        const text = document.getElementById('voice').value.trim(); if (!text) { toast(__('Contame algo primero')); return; }
        await aiJob('profile', '/api/ai/profile', { contactId: +d.id, text }, { id: +d.id }, { key: 'pf:' + d.id, btn: `[data-act="profai"][data-id="${+d.id}"]` }); break;
      }
      case 'unlearn': { const i = S.data.intros.find((x) => x.id === +d.id); Object.assign(i, await save('intro', { ...i, tokens: [] })); toast(__('Olvidado')); render(); break; }
      case 'unnote': { const i = S.data.intros.find((x) => x.id === +d.id); if (!i) return; const prev = i.note; Object.assign(i, await save('intro', { ...i, note: '' })); render(); toast(__('Motivo borrado'), { fn: async () => { Object.assign(i, await save('intro', { ...i, note: prev })); render(); } }); break; }
      case 'unlearnall': { if (!confirm(__('¿Olvidar todo lo que aprendió de tus descartes y de las intros que dieron fruto?'))) return; await Promise.all(S.data.intros.filter((x) => (x.tokens || []).length || x.note).map(async (i) => Object.assign(i, await save('intro', { ...i, tokens: [], note: '' })))); toast(__('Empezamos de cero')); render(); break; }
      case 'revyes': { const c = C(+d.id); Object.assign(c, await save('contact', { ...c, reviewedAt: today() })); revNext(false); break; }
      case 'revgot': { const c = C(+d.id); Object.assign(c, await save('contact', { ...c, seeks: '', reviewedAt: today(), events: [...(c.events || []), { text: __('Consiguió {0}', c.seeks), date: today(), at: today(), ack: true }] })); revNext(true); toast(__('Anotado: {0} ya lo consiguió', firstName(c.name))); break; }
      case 'reqdone': { const r = S.data.requests.find((x) => x.id === +d.id); const prev = r.status; Object.assign(r, await save('request', { ...r, status: 'resuelto' })); render(); toast(__('Pedido resuelto'), { fn: async () => { Object.assign(r, await save('request', { ...r, status: prev || 'abierto' })); render(); } }); break; }
      case 'reqdel': { const r = S.data.requests.find((x) => x.id === +d.id); await del('request', +d.id); S.data.requests = S.data.requests.filter((x) => x.id !== +d.id); render(); toast(__('Pedido borrado'), { fn: async () => { S.data.requests.push(await save('request', strip(r))); render(); } }); break; }
      case 'delidea': if (!confirm(__('¿Borrar la idea?'))) return; await del('idea', +d.id); S.data.ideas = S.data.ideas.filter((x) => x.id !== +d.id); render(); break;
      case 'delfavor': { const f = S.data.favors.find((x) => x.id === +d.id); await del('favor', +d.id); S.data.favors = S.data.favors.filter((x) => x.id !== +d.id); render(); toast(__('Favor borrado'), { fn: async () => { S.data.favors.push(await save('favor', strip(f))); render(); } }); break; }
      case 'inboxdel': { const it = S.data.inboxs.find((x) => x.id === +d.id); await del('inbox', +d.id); S.data.inboxs = S.data.inboxs.filter((x) => x.id !== +d.id); render(); toast(__('Quitado de la bandeja'), { fn: async () => { S.data.inboxs.push(await save('inbox', strip(it))); render(); } }); break; }
      case 'introsave': {
        const cur = introFor(+d.a, +d.b);
        if (cur) Object.assign(cur, await save('intro', { ...cur, status: 'hecha', date: today(), reason: cur.reason || d.why }));
        else S.data.intros.push(await save('intro', { a: +d.a, b: +d.b, type: d.t, reason: d.why, date: today(), status: 'hecha' }));
        await ensureRelation(+d.a, +d.b, 'intro');
        if (d.req) { const r = S.data.requests.find((x) => x.id === +d.req); if (r) Object.assign(r, await save('request', { ...r, status: 'resuelto', resolvedBy: +d.b, resolvedAt: today() })); }
        closeSheet(); toast(__('Intro registrada')); render(); break;
      }
      case 'askoutcome': { const i = S.data.intros.find((x) => x.id === +d.id); if (i) await sheetAskOutcome(i); break; }
      case 'snooze': { const i = S.data.intros.find((x) => x.id === +d.id); Object.assign(i, await save('intro', { ...i, followupSnooze: today() })); render(); toast(__('Te pregunto en dos semanas')); break; }
      case 'rcai': { const id = +d.id; await aiJob('reconnect', '/api/ai/reconnect', { contactId: id, reason: d.reason || '' }, { id, o: S.rcOpen?.id === id ? S.rcOpen.o : { reason: d.reason || '' } }, { key: 'rc:' + id, btn: `[data-act="rcai"][data-id="${id}"]` }); break; }
      case 'rcdone': { const text = document.getElementById('rc-msg').value; styleLearn('rc-msg', text, [+d.id]); sentClear(+d.id);
        await wroteLog(+d.id, text, { taskId: +d.task || 0, gatherId: +d.gather || 0 }); closeSheet(); toast(__('Registrado')); render(); break; }
      case 'introst': { const i = S.data.intros.find((x) => x.id === +d.id); Object.assign(i, await save('intro', { ...i, status: d.v, ...(d.v === 'dio_fruto' ? { fruitAt: today(), ...(!i.tokens ? { tokens: pairTokens(i.a, i.b) } : {}) } : {}) })); render(); if (d.v === 'dio_fruto') sheetValue(i); break; }
      case 'introasked': case 'introok': {
        const x = S.introCtx; if (!x) return; let i = introFor(x.a, x.b); sentClear(x[d.side]);
        const patch = a === 'introasked' ? { [d.side + 'Asked']: true, [d.side + 'AskedAt']: today() } : { [d.side + 'Ok']: d.v === '1', [d.side + 'Asked']: true };
        if (i) Object.assign(i, await save('intro', { ...i, ...patch }));
        else S.data.intros.push(await save('intro', { a: x.a, b: x.b, type: x.t, reason: x.why, date: today(), status: 'consultando', askedAt: today(), ...patch }));
        sheetIntro({ a: x.a, b: x.b, t: x.t, why: x.why, req: x.req }); render(); break;
      }
      case 'introarchive': case 'introarchiveid': {
        const x = S.introCtx; const i = a === 'introarchiveid' ? S.data.intros.find((y) => y.id === +d.id) : x && introFor(x.a, x.b);
        if (i) Object.assign(i, await save('intro', { ...i, status: 'descartada' })); closeSheet(); toast(__('Intro archivada')); render();
        // a quien dijo que sí no lo dejes esperando: un mensaje listo para contarle que no se dio
        const yes = i && (i.aOk === true && i.bOk !== true ? 'a' : i.bOk === true && i.aOk !== true ? 'b' : null);
        if (yes && C(i[yes])) { const other = C(i[yes === 'a' ? 'b' : 'a']); setTimeout(() => sheetReconnect(i[yes], { why: __('Te había dicho que sí a conocer a {0}.', other ? other.name : ''), msg: __('Hola {0}! Te cuento que al final la intro con {1} no se dio. Igual sigo atento por si aparece alguien que te sirva.', firstName(cname(i[yes])), other ? firstName(other.name) : '') }), 150); }
        break; }
      case 'introremind': {
        const i = S.data.intros.find((y) => y.id === +d.id); if (!i) break; const s0 = d.side; const x = C(i[s0]), y = C(i[s0 === 'a' ? 'b' : 'a']); if (!x) break;
        Object.assign(i, await save('intro', { ...i, [s0 + 'RemindedAt']: today() })); // no vuelve a pedirte que le recuerdes por unos días
        const tok = i.optin?.[s0]?.token && !i.optin[s0].answer ? `${location.origin}/si/${i.optin[s0].token}` : '';
        sheetReconnect(x.id, { why: __('Le preguntaste hace {0} días si quería conocer a {1}.', d.days, y ? y.name : ''), msg: __('Hola {0}! ¿Pudiste ver lo de conocer a {1}? Si te copa, decime y los conecto.{2}', firstName(x.name), y ? firstName(y.name) : '', tok ? __('\n\nTe dejo el link: {0}', tok) : '') }); break; }
      case 'introai': { const x = S.introCtx && pairKey(S.introCtx.a, S.introCtx.b) === pairKey(d.a, d.b) ? { ...S.introCtx } : { a: +d.a, b: +d.b, why: d.why || '' }; await aiJob('intro', '/api/ai/intro', { a: +d.a, b: +d.b, reason: d.why }, { d: x }, { key: 'ia:' + pairKey(d.a, d.b), btn: '[data-act="introai"]' }); break; }
      case 'ask': { const q = document.getElementById('ask').value.trim(); if (!q) return; await chatSend(q); break; }
      case 'chatdo': await chatApply(+d.m, d.k); break;
      case 'solve': { const r = S.data.requests.find((x) => x.id === +d.id); await aiJob('solve', '/api/ai/solve', { need: r.need, fromId: r.fromId }, { id: r.id }, { key: 'solve:' + r.id, btn: `[data-act="solve"][data-id="${r.id}"]` }); break; }
      case 'aimatch': case 'aianalyze': await aiJob('match', '/api/ai/match', { force: a === 'aianalyze' }, {}, { btn: '[data-act="aimatch"],[data-act="aianalyze"]' }); break;
      case 'saveaiidea': { const x = S.data.aiMatch.ideas[+d.i]; S.data.ideas.push(await save('idea', { title: x.title, notes: x.why, fromId: null, needs: (x.people || []).filter((p) => C(p.id)).map((p) => ({ label: p.role || 'participa', contactId: p.id })) })); toast(__('Idea guardada')); render(); break; }
      case 'mai': await aiJob('table', '/api/ai/table', { ids: S.table.ids, occasion: S.tableOpts.occasion }, { ids: [...S.table.ids] }, { btn: '[data-act="mai"]' }); break;
      case 'wai': { const q = (document.getElementById('w-q')?.value || S.who?.q || '').trim(); if (!q) return toast(__('Escribí qué buscás')); S.who = { q, r: whoSearch(q), ai: null }; render(); await aiJob('who', '/api/ai/who', { question: q }, { q }, { btn: '[data-act="wai"]' }); break; }
      case 'vcmerge': { const v = S.vcPending; const old = v && C(v.old); if (!old) { closeSheet(); break; } closeSheet(); const r = await save('contact', K.mergeVoice(old, v.obj)); Object.assign(old, r); S.vcPending = null; S.vcText = '';
      if (r.introducedBy && C(r.introducedBy)) await ensureRelation(r.id, +r.introducedBy, 'presentado');
        go('contacto/' + r.id); toast(__('Sumé los datos a {0}', r.name)); break; }
      case 'vcnew': { const v = S.vcPending; if (!v) { closeSheet(); break; } closeSheet(); S.vcPending = null; await saveVoiceContact(v.obj); break; }
      case 'cpnew': { const box = document.querySelector(`.cpick[data-cp="${d.cp}"]`); const name = box?.querySelector('.cp-q').value.trim(); if (!name) break;
        const c = await save('contact', { name, closeness: 1, rubros: [], metAt: today() }); S.data.contacts.push(c); invalidate(); cpSet(d.cp, [...cpVal(d.cp), c.id]); toast(__('{0} quedó cargado: completá su ficha cuando puedas', c.name)); break; }
      case 'vcgo': { const ta = document.getElementById('vc-text'); if (rec) rec.stop(); const t = (ta?.value || '').trim(); if (!t) { ta?.focus(); return toast(__('Contá a quién conociste')); } S.vcText = t; await aiJob('vcontact', '/api/ai/contact', { text: t }, { t }, { btn: '[data-act="vcgo"]' }); break; }
      case 'lai': { const q = document.getElementById('l-q').value.trim(); if (!q) return; await aiJob('reach', '/api/ai/reach', { target: q }, { q }, { btn: '[data-act="lai"]' }); break; }
      case 'digest': await aiJob('digest', '/api/digest', {}, {}, { btn: '[data-act="digest"]' }); break;
      case 'pushon': await enablePush(); if (['hoy', 'red', 'ajustes'].includes(route()[0])) render(); break;
      case 'sampleclear': { if (!confirm(__('¿Borrar los contactos de ejemplo? Tu gente no se toca.'))) return; await sampleClear(); go('hoy'); toast(__('Ejemplos borrados')); break; }
      case 'pushtest': { const r = await api('POST', '/api/push/test'); toast(r.sent ? __('Enviada') : __('No hay dispositivos suscriptos')); break; }
      case 'saveics': await api('PUT', '/api/settings', { icsUrl: document.getElementById('s-ics').value }); S.data.settings.icsUrl = document.getElementById('s-ics').value; S.meetAt = 0; toast(__('Guardado')); break;
      case 'calsync': { const r = await api('POST', '/api/calendar/sync'); await reload(); toast(r.added ? __('{0} reuniones para registrar', r.added) : __('Nada nuevo')); render(); break; }
      case 'saveabout': await api('PUT', '/api/settings', { about: document.getElementById('s-about').value }); S.data.settings.about = document.getElementById('s-about').value; toast(__('Guardado')); break;
      case 'logout': // lo guardado en este dispositivo se borra aunque el servidor no conteste (sin conexión, o la sesión ya había vencido)
        try { const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null; const sub = reg && reg.pushManager ? await reg.pushManager.getSubscription() : null; if (sub) { await api('POST', '/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe().catch(() => {}); } } catch (_) { /* sin avisos en este dispositivo */ }
        try { await api('POST', '/api/logout'); } catch (_) { /* igual se borra lo local */ }
        finally { JOBS.length = 0; ['red.queue', 'red.tmpmap', 'red.jobs', 'red.chat'].forEach((k) => { try { localStorage.removeItem(k); } catch (_) {} }); S.chat = null; await IDB.del('cache').catch(() => {}); S.data = normData({}); S.sync = null; S.admin = null; S.newToken = null; invalidate(); history.replaceState(null, '', '#/hoy'); renderLogin(); }
        break;
      case 'parse': { const t = document.getElementById('voice').value.trim(); if (!t) return toast(__('Escribí o dictá algo primero')); S.voiceText = t; await aiJob('parse', '/api/ai/parse', { text: t }, { t }, { btn: '[data-act="parse"]' }); break; }
      case 'parsecancel': S.parsed = null; render(); break;
      case 'impsave': await impSave(); break;
      case 'imppick': {
        const got = await navigator.contacts.select(['name', 'email', 'tel'], { multiple: true });
        setImport(got.map((x) => ({ name: (x.name || [])[0] || '', methods: [...(x.tel || []).map((v) => ({ type: 'phone', value: v })), ...(x.email || []).map((v) => ({ type: 'email', value: v }))], rubros: [], notes: '', birthday: '' })), { picked: true }); break;
      }
      case 'merge': {
        const k = C(+d.keep), x = C(+d.drop);
        if (!confirm(__('¿Unir {0} dentro de {1}? {2} se borra y todo su historial pasa a {3}.', x.name, k.name, x.name, k.name))) return;
        await api('POST', '/api/contacts/merge', { keep: +d.keep, drop: +d.drop }); await reload(); toast(__('Contactos unidos')); render(); break;
      }
      case 'suglevel': { await api('PUT', '/api/settings', { sugLevel: d.v }); S.data.settings.sugLevel = d.v; _sugs = null; _sugsMain = null; toast(__('Sugerencias: {0}', d.v)); render(); break; }
      case 'bridgemin': { await api('PUT', '/api/settings', { bridgeMin: +d.v }); S.data.settings.bridgeMin = +d.v; toast(__('Puente = {0}+ grupos', d.v)); render(); break; }
      case 'extask': { // "¿conocés a alguien que…?": queda pendiente la respuesta y te la pregunto en Hoy
        const c = C(+d.id); if (!c) break; const r = await save('ext', { via: c.id, role: d.q, status: 'pendiente', source: 'pregunta', date: today() }); S.data.exts.push(r);
        sheetReconnect(c.id, { msg: __('Hola {0}! ¿Cómo andás? Te hago una consulta: ¿conocés a alguien que sepa de {1}? Si se te ocurre alguien, ¿me lo presentarías?', firstName(c.name), d.q), why: __('Le preguntás por {0}. Cuando te conteste, anotalo desde Hoy.', d.q) }); break; }
      case 'peerdel': { const peer = S.data.peers.find((x) => x.id === +d.id); if (!peer || !confirm(__('¿Quitar la red de {0}?', peer.from))) break; await del('peer', peer.id); S.data.peers = S.data.peers.filter((x) => x.id !== peer.id); S.peerIdx = null; render(); break; }
      case 'rreply': { const R0 = LS.get('red.ronda', null) || { replied: {} }; R0.replied = { ...(R0.replied || {}), [d.id]: d.v }; rondaSave(R0); if (d.v === 'si') S.data.interactions.push(await save('interaction', { date: today(), contactIds: [+d.id], summary: __('Me contestó'), source: 'ronda' })); checkinDone(); render(); break; }
      case 'goalst': { const g = S.data.goals.find((x) => x.id === +d.id); if (!g) break; if (d.v === 'activa' && activeGoals().length >= GOAL_MAX) { toast(__('Ya tenés {0} activos: pausá uno primero', GOAL_MAX)); break; } Object.assign(g, await save('goal', { ...g, status: d.v, ...(d.v === 'lograda' ? { doneAt: today() } : {}) })); render(); if (d.v === 'lograda') toast(__('¡Bien! Queda en Logrados')); break; }
      case 'goaldel': { if (!confirm(__('¿Borrar este objetivo?'))) break; await del('goal', +d.id); S.data.goals = S.data.goals.filter((g) => g.id !== +d.id); go('objetivos'); break; }
      case 'extdel': { const x = S.data.exts.find((x) => x.id === +d.id); if (!x || (!d.ck && !confirm(__('¿Borrar este conocido?')))) break; await del('ext', x.id); S.data.exts = S.data.exts.filter((e) => e.id !== x.id); if (d.ck) checkinDone(); closeSheet(); render(); break; }
      case 'extlater': { const x = S.data.exts.find((x) => x.id === +d.id); if (!x) break; Object.assign(x, await save('ext', { ...x, date: today() })); render(); break; }
      case 'extkeep': { const x = S.data.exts.find((x) => x.id === +d.id); if (!x) break; Object.assign(x, await save('ext', { ...x, reviewedAt: today() })); checkinDone(); render(); break; }
      case 'extpromote': { const x = S.data.exts.find((x) => x.id === +d.id); if (x) await extPromote(x); break; }
      case 'ckseek': { const c = C(+d.id); if (!c) break; Object.assign(c, await save('contact', { ...c, ...(d.v === 'no' ? { seeks: '' } : {}), seeksAt: today(), reviewedAt: today() })); checkinDone(); _sugs = null; render(); toast(d.v === 'no' ? __('Listo: ya no lo busca') : __('Anotado: lo sigue buscando')); break; }
      case 'wa1save': { let n = 0; for (const x of (S.wa1 || []).filter((y) => y.id && y.last && (!lastContact(y.id) || y.last > lastContact(y.id)))) { S.data.interactions.push(await save('interaction', { date: x.last, contactIds: [x.id], summary: __('WhatsApp · {0} mensaje{1}', x.count, x.count === 1 ? '' : 's'), source: 'whatsapp' })); n++; } S.wa1 = null; render(); toast(n ? __('Listo: {0} contacto{1} al día', n, n === 1 ? '' : 's') : __('Ya estaba todo al día')); break; }
      case 'wasave': { const ids = (S.wa?.list || []).filter((x) => x.id && x.on).map((x) => x.id); if (ids.length < 2) break; const before = S.data.relations.length; await ensureRelations(allPairs([...new Set(ids)]), 'grupo'); const n = S.data.relations.length - before; S.wa = null; render(); toast(n ? __('Listo: {0} vínculo{1} nuevo{2}', n, n === 1 ? '' : 's', n === 1 ? '' : 's') : __('Ya estaban todos anotados')); break; }
      case 'gknow': { // ¿se conocen? sí → vínculo; no → no se vuelve a preguntar; no sé → se saltea por ahora
        const k = pairKey(d.a, d.b);
        if (d.v === '1') { await ensureRelation(+d.a, +d.b, 'grafo', +d.s || null); toast(__('Anotado: {0} y {1} se conocen{2}', firstName(cname(+d.a)), firstName(cname(+d.b)), +d.s === 3 ? (' ' + __('bien')) : '')); }
        else if (d.v === '0') { const no = [...(S.data.settings.notKnown || []), k]; await api('PUT', '/api/settings', { notKnown: no }); S.data.settings.notKnown = no; }
        else G.skip.add(k);
        G.asks = null; if (route()[0] === 'hoy') { if (d.v !== 'skip') checkinDone(); render(); break; } if (d.v === '1') return refreshMap(); showGraphAsk(); break; }
      case 'notdup': { const no = [...(S.data.settings.notDup || []), pairKey(d.a, d.b)]; await api('PUT', '/api/settings', { notDup: no }); S.data.settings.notDup = no; render(); break; }
      case 'parsesave': await saveParsed(); break;
      case 'taskdone': { const t = S.data.tasks.find((x) => x.id === +d.id); Object.assign(t, await save('task', { ...t, done: true, doneAt: today() })); render(); toast(__('Hecho'), { fn: async () => { Object.assign(t, await save('task', { ...t, done: false, doneAt: null })); render(); } }); break; }
      case 'tasksnooze': { const t = S.data.tasks.find((x) => x.id === +d.id); const was = t.due; Object.assign(t, await save('task', { ...t, due: addDays(today(), 1) })); render(); toast(__('Para mañana'), { fn: async () => { Object.assign(t, await save('task', { ...t, due: was })); render(); } }); break; }
      case 'taskdel': { const t = S.data.tasks.find((x) => x.id === +d.id); await del('task', t.id); S.data.tasks = S.data.tasks.filter((x) => x.id !== t.id); closeSheet(); render(); toast(__('Pendiente borrado'), { fn: async () => { S.data.tasks.push(await save('task', strip(t))); render(); } }); break; }
      case 'eventack': { const c = C(+d.id); const ev = (c.events || []).map((e, n) => (n === +d.n ? { ...e, ack: true } : e)); Object.assign(c, await save('contact', { ...c, events: ev })); render(); break; }
      case 'reqcontact': { const r = S.data.requests.find((x) => x.id === +d.id); const v = r.fromContact || ''; const methods = v ? [{ type: /@/.test(v) ? 'email' : 'whatsapp', value: v }] : []; const c = await save('contact', { name: r.fromName, rubros: [], closeness: 1, methods, ...K.legacyFields(methods), metAt: today(), source: 'link' }); S.data.contacts.push(c); Object.assign(r, await save('request', { ...r, fromId: c.id, fromName: '' })); toast(__('Contacto agregado')); render(); break; }
      case 'mailsync': { el.disabled = true; const r = await api('POST', '/api/mail/sync'); await loadAdmin(); await reload().catch(() => {}); toast(__('{0} mails mirados, {1} {2} al día', r.messages, r.contacts, r.contacts === 1 ? __('contacto') : __('contactos'))); render(); break; }
      case 'maildel': { if (!confirm(__('¿Desconectar el mail? Red deja de leerlo. Lo que ya anotó queda.'))) return; await api('DELETE', '/api/mail'); await loadAdmin(); toast(__('Mail desconectado')); render(); break; }
      case 'discordreg': { el.disabled = true; await api('POST', '/api/discord/register'); await loadAdmin(); toast(__('Comandos registrados en Discord')); render(); break; }
      case 'mcpnew': { const r = await api('POST', '/api/tokens', { name: 'Claude', scope: 'mcp' }); S.newMcp = r.token; await loadAdmin(); render(); break; }
      case 'toknew': { const r = await api('POST', '/api/tokens', { name: d.v }); S.newToken = r.token; await loadAdmin(); render(); break; }
      case 'tokdel': if (!confirm(__('¿Revocar este token? Los atajos que lo usen dejan de andar.'))) return; await api('DELETE', '/api/tokens/' + d.id); S.newToken = null; S.newMcp = null; await loadAdmin(); render(); break;
      case 'reqlink': await api('PUT', '/api/settings', { requestLink: d.v === 'new' ? 'new' : d.v === 'on' }); await reload(); render(); break;
      case 'styleview': { const r = await api('GET', '/api/style'); const kinds = { reconnect: __('Retomar contacto'), intro: __('Intro'), thank: __('Agradecer'), other: __('Mensaje') };
        openSheet(`<h2>${__('Cómo escribís')}</h2><p class="sub">${__('Lo que cambiaste antes de mandar. Claude ve los últimos {0} como ejemplo de tu estilo al redactar.', 6)}</p>${(r.samples || []).map((x) => `<div class="card col" style="gap:6px"><div class="tiny muted">${esc(kinds[x.kind] || kinds.other)} · ${fmtDate(x.at)}${x.ai ? ' · ' + __('borrador de Claude') : ''}</div><div class="small muted" style="text-decoration:line-through;line-height:1.45">${esc(x.draft)}</div><div class="small" style="line-height:1.45">${esc(x.final)}</div></div>`).join('') || `<div class="empty">${__('Todavía no hay ejemplos.')}</div>`}<div class="col" style="margin-top:12px"><button class="btn danger full" data-act="styleforget">${__('Olvidar mi estilo')}</button><button class="btn full" data-act="close">${__('Cerrar')}</button></div>`); break; }
      case 'styleforget': if (!confirm(__('¿Borrar los ejemplos de cómo escribís?'))) break; await api('DELETE', '/api/style'); S.data.settings.styleCount = 0; closeSheet(); toast(__('Listo: se borró lo aprendido')); render(); break;
      case 'wipego': {
        const g = S.wipe; if (!g || document.getElementById('wipe-ok')?.value.trim().toUpperCase() !== __('BORRAR')) break;
        for (let i = 0; i < g.ids.length; i += 3000) await api('POST', '/api/contacts/bulk-update', { ids: g.ids.slice(i, i + 3000), trash: true });
        S.wipe = null; closeSheet(); await reload(); render();
        toast(__('{0} contacto{1} a la papelera', g.ids.length, g.ids.length === 1 ? '' : 's'), { fn: async () => { await api('POST', '/api/contacts/restore-many', { ids: g.ids }); await reload(); render(); toast(__('Recuperados')); } });
        break;
      }
      case 'trashall': { const n = (S.data.trash || []).length; if (!confirm(__('¿Recuperar los {0} contactos de la papelera?', n))) break; const r = await api('POST', '/api/contacts/restore-many', { all: true }); await reload(); render(); toast(__('{0} recuperados', r.restored)); break; }
      case 'meeton': await api('PUT', '/api/settings', { meetLink: true }); await reload(); sheetMeet(); break;
      case 'meetlink': await api('PUT', '/api/settings', { meetLink: d.v === 'new' ? 'new' : d.v === 'on' }); await reload(); render(); if (d.v === 'new') toast(__('QR nuevo: el anterior ya no anda')); break;
      case 'pkadd': await registerPasskey(); await loadAdmin(); toast(__('Face ID activado en este dispositivo')); render(); break;
      case 'pkdel': if (!confirm(__('¿Quitar este acceso?'))) return; await api('DELETE', '/api/passkeys/' + d.id); await loadAdmin(); render(); break;
      case 'pklogin': await loginPasskey(); await boot(); break;
      case 'forgot': renderForgot((document.getElementById('em')?.value || '').trim()); break;
      case 'forgotback': renderLogin(); break;
      case 'backupnow': { const r = await api('POST', '/api/backups'); await loadAdmin(); toast(r.mailed ? __('Backup guardado y enviado por mail') : __('Backup guardado')); render(); break; }
      case 'restore': await doRestore({ backupId: +d.id }, 'del ' + (el.closest('.row')?.querySelector('.grow')?.textContent.split('·')[0].trim() || '')); break;
    }
  });
});

async function saveParsed() {
  const p = S.parsed; const q = (s) => [...document.querySelectorAll(s)].filter((x) => x.checked).map((x) => +x.value);
  const ids = q('.p-ex'); const newMap = {};
  for (const i of q('.p-new')) {
    const n = p.newContacts[i];
    const methods = [n.phone && { type: 'phone', value: n.phone }, n.email && { type: 'email', value: n.email }, n.web && { type: /linkedin/i.test(n.web) ? 'linkedin' : 'web', value: n.web }].filter(Boolean);
    const c = await save('contact', { name: n.name, company: n.company || '', rubros: (n.rubros || []).filter((r) => r.name), closeness: Math.min(5, Math.max(1, +n.closeness || 2)), city: n.city || '', country: n.country || '', canHelp: n.canHelp || '', seeks: n.seeks || '', interests: n.interests || '', introducedBy: n.introducedById && C(n.introducedById) ? +n.introducedById : null, metAt: p.date || today(), methods, ...K.legacyFields(methods) });
    S.data.contacts.push(c); ids.push(c.id); newMap[norm(n.name)] = c.id;
    if (c.introducedBy) await ensureRelation(c.id, c.introducedBy, 'presentado');
  }
  const ups = (p.updates || []).filter((u) => C(u.id) && (u.canHelp || u.interests || u.seeks || u.city || u.country));
  for (const i of q('.p-up')) { const u = ups[i]; const c = C(u.id); Object.assign(c, await save('contact', { ...c, canHelp: appendText(c.canHelp, u.canHelp), seeks: appendText(c.seeks, u.seeks), interests: appendText(c.interests, u.interests), ...(u.city ? { city: u.city, country: u.country || (norm(u.city) === norm(c.city || '') ? c.country || '' : '') } : u.country ? { country: u.country } : {}) })); }
  S.data.interactions.push(await save('interaction', { date: document.getElementById('p-date').value || today(), contactIds: ids, summary: document.getElementById('p-sum').value, pending: document.getElementById('p-pend').value, source: 'ia' }));
  if (document.getElementById('p-know').checked) await ensureRelations(allPairs(ids), 'encuentro');
  for (const i of q('.p-req')) { const r = p.requests[i]; const fromId = r.fromId && C(r.fromId) ? +r.fromId : (r.fromNewName ? newMap[norm(r.fromNewName)] || null : null); S.data.requests.push(await save('request', { fromId, need: r.need, status: 'abierto', date: today() })); }
  const favs = (p.favors || []).filter((f) => C(f.contactId) && f.desc);
  for (const i of q('.p-fav')) { const f = favs[i]; S.data.favors.push(await save('favor', { contactId: +f.contactId, dir: f.dir === 'recibi' ? 'recibi' : 'di', desc: f.desc, date: p.date || today() })); }
  for (const i of q('.p-idea')) { const x = p.ideas[i]; S.data.ideas.push(await save('idea', { title: x.title, needs: (x.needs || []).map((l) => ({ label: l })), fromId: null })); }
  const who = (id, name) => (id && C(id) ? +id : name ? newMap[norm(name)] || null : null);
  for (const i of q('.p-ext')) { const x = p.extended[i]; const via = who(x.viaId, x.viaNewName); if (via && x.role) S.data.exts.push(await save('ext', { via, role: x.role, name: x.name || '', relation: x.relation || '', rubro: x.rubro || '', city: x.city || '', status: 'ok', source: 'nota', date: p.date || today(), reviewedAt: today() })); }
  for (const i of q('.p-task')) { const t = p.tasks[i]; if (t.title) S.data.tasks.push(await save('task', { title: t.title, contactId: who(t.contactId, t.newName), due: /^\d{4}-\d{2}-\d{2}$/.test(t.due || '') ? t.due : '', done: false, source: 'ia' })); }
  for (const i of q('.p-ev')) { const x = p.lifeEvents[i]; const c = C(who(x.contactId, x.newName)); if (c && x.event) Object.assign(c, await save('contact', { ...c, events: [...(c.events || []), { text: x.event, date: /^\d{4}-\d{2}-\d{2}$/.test(x.date || '') ? x.date : '', at: today() }] })); }
  await consumePrefill();
  S.parsed = null; S.voiceText = ''; toast(__('Guardado')); go('hoy');
}

document.addEventListener('submit', async (e) => {
  if (e.target.id === 'fquest' || e.target.id === 'fprolink') return; // PRO: los atiende pro.js
  e.preventDefault(); const f = e.target; const btn = e.submitter || f.querySelector('button[type=submit]') || f.querySelector('button:not([type=button])');
  await busy(btn, async () => {
    if (f.id === 'fsuper') return superApply(f);
    if (f.id === 'fwho') { const q = document.getElementById('w-q').value.trim(); if (!q) { document.getElementById('w-q').focus(); return; } whoStart(q); return; }
    if (f.id === 'fforgot') { const em = document.getElementById('fem').value.trim(); if (!em) { document.getElementById('fem').focus(); return; } const r = await api('POST', '/api/public/forgot', { email: em }); renderForgot(em, r); return; }
    if (f.id === 'flogin') { await api('POST', '/api/login', { email: (document.getElementById('em')?.value || '').trim(), password: document.getElementById('pw').value }); await boot(); return; }
    if (f.id === 'finline') {
      const c = C(+f.dataset.id); const k = f.dataset.f; if (!c || !INLINE_FIELDS.includes(k)) return;
      const val = document.getElementById('inl-v').value.trim();
      Object.assign(c, await save('contact', { ...c, [k]: val, ...(k === 'seeks' ? { reviewedAt: today() } : {}) })); toast(__('Guardado')); render(); return;
    }
    if (f.id === 'frev') {
      const c = C(+f.dataset.id); const val = document.getElementById('rev-v').value.trim(); if (!c) return; if (!val) { document.getElementById('rev-v').focus(); return; }
      Object.assign(c, await save('contact', { ...c, seeks: val, reviewedAt: today() })); revNext(true); return;
    }
    if (f.id === 'fbulkplace') {
      const city = document.getElementById('bp-city').value.trim(), country = document.getElementById('bp-country').value.trim(); if (!city && !country) return; closeSheet();
      await bulkUpdate({ ...(city ? { city } : {}), ...(country ? { country } : {}) }, (n) => __('{0} contacto{1} en {2}', n, n === 1 ? '' : 's', [city, country].filter(Boolean).join(', '))); return;
    }
    if (f.id === 'fcad') { const c = C(+f.dataset.id); const n = K.cadenceDays(document.getElementById('cad-n').value); if (!c || !n) { document.getElementById('cad-n').focus(); return; } closeSheet(); Object.assign(c, await save('contact', { ...c, cadence: n, quiet: false })); render(); toast(__('{0}: hablar {1}', firstName(c.name), K.cadenceLabel(n))); return; }
    if (f.id === 'fcads') { const cadences = Object.fromEntries([1, 2, 3, 4, 5].map((k) => [k, K.cadenceDays(document.getElementById('cd-' + k).value)])); if (Object.values(cadences).some((x) => !x)) { toast(__('Poné un número de días en cada uno')); return; } await api('PUT', '/api/settings', { cadences }); S.data.settings.cadences = cadences; toast(__('Ritmos guardados')); render(); return; }
    if (f.id === 'fchat') { const el = document.getElementById('chat-q'); const q = el.value.trim(); if (!q) { el.focus(); return; } await chatSend(q); return; }
    if (f.id === 'fbulktag') {
      const t = document.getElementById('bk-tag').value.trim().toLowerCase(); if (!t) return; closeSheet();
      await bulkUpdate({ addTag: t }, (n) => __('{0} contacto{1} en #{2}', n, n === 1 ? '' : 's', t)); return;
    }
    if (f.id === 'fc') {
      const id = +f.dataset.id || null; const old = id ? C(id) : {};
      { const nm = document.getElementById('f-name'); const bad = !nm.value.trim(); document.getElementById('f-name-err').classList.toggle('hidden', !bad); nm.classList.toggle('bad', bad); nm.setAttribute('aria-invalid', bad); if (bad) { nm.focus(); nm.scrollIntoView({ block: 'center' }); return; } }
      const rubros = [...document.querySelectorAll('#rubs .rub-row')].map((r) => ({ name: snapRubro(r.querySelector('.rb-n').value), role: r.querySelector('.rb-r').value.trim() })).filter((r) => r.name || r.role); // un rol sin rubro también vale
      const newRub = rubrosNew(rubros.map((r) => r.name));
      const on = document.querySelector('#f-close button.on'); const v = (x) => document.getElementById(x).value.trim();
      const methods = [...document.querySelectorAll('#methods .m-row')].map((r) => ({ type: r.querySelector('.m-t').value, value: r.querySelector('.m-v').value.trim(), ...(r.querySelector('.m-v').dataset.label ? { label: r.querySelector('.m-v').dataset.label } : {}) })).filter((m) => m.value);
      const bday = K.parseBirthday(v('f-bday')); if (bday === null) { toast(__('Cumpleaños: usá dd/mm o dd/mm/aaaa')); document.getElementById('f-more').open = true; document.getElementById('f-bday').focus(); return; }
      const tags = [...new Set(v('f-tags').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))];
      const obj = { ...old, id: id || undefined, name: v('f-name'), rubros, closeness: on ? +on.dataset.v : 2, canHelp: v('f-help'), seeks: v('f-seeks'), interests: v('f-int'), introducedBy: +v('f-by') || null, metAt: v('f-met') || (id ? old.metAt || '' : today()), cadence: +v('f-cad') || null, methods, ...K.legacyFields(methods), birthday: bday, tags, notes: v('f-notes'), city: v('f-city'), country: v('f-country'), company: v('f-co'), pastCompanies: v('f-pco'), contactPref: v('f-pref'), private: document.getElementById('f-priv') ? document.getElementById('f-priv').checked : !!old.private, noOffer: document.getElementById('f-nooffer') ? document.getElementById('f-nooffer').checked : !!old.noOffer };
      if (!id) { const d = K.findDuplicates(S.data.contacts, [obj], { fuzzy: true })[0]; if (d && !confirm(__('Ya tenés a {0} ({1}). ¿Crear igual?', d[1].name, d[2]))) return; }
      const r = await save('contact', obj); S.dirty = false;
      if (id) Object.assign(old, r); else S.data.contacts.push(r);
      if (newRub) unifyRubros();
      // quien te lo presentó lo conoce (y viceversa): el vínculo se crea solo
      if (r.introducedBy && C(r.introducedBy)) await ensureRelation(r.id, +r.introducedBy, 'presentado');
      if (!id && e.submitter?.dataset.again) { toast(__('Guardé a {0}', r.name), { label: __('Ver'), fn: () => go('contacto/' + r.id) }); go('editar/nuevo'); return; }
      toast(__('Guardado')); history.replaceState(null, '', '#/contacto/' + r.id); render(); return;
    }
    if (f.id === 'fclose') {
      const boxes = [...f.querySelectorAll('input[name=cl]')]; const by = new Map(); const no = [];
      boxes.forEach((x) => { if (x.checked) by.set(+x.dataset.to, [...(by.get(+x.dataset.to) || []), +x.value]); else no.push(+x.value); });
      for (const [closeness, ids] of by) await api('POST', '/api/contacts/bulk-update', { ids, closeness, closenessReviewed: true });
      if (no.length) await api('POST', '/api/contacts/bulk-update', { ids: no, closenessReviewed: true });
      const n = boxes.length - no.length; closeSheet(); await reload(); render();
      toast(n ? (n === 1 ? __('Listo: 1 persona más cerca') : __('Listo: {0} personas más cerca', n)) : __('Listo: no te pregunto por ellos'));
      if (window.RedPro && window.RedPro.on()) window.RedPro.load(true);
      return;
    }
    if (f.id === 'fcerc') {
      const c = C(+f.dataset.id); if (!c) return; const help = document.getElementById('cq-help').value.trim(), seeks = document.getElementById('cq-seeks').value.trim();
      if (!help && !seeks) { document.getElementById('cq-help').focus(); toast(__('Contá al menos qué hace o qué busca')); return; }
      Object.assign(c, await save('contact', { ...c, canHelp: help, seeks, closeness: Math.max(c.closeness || 2, 4), ...(seeks !== (c.seeks || '') ? { reviewedAt: today() } : {}) }));
      S.cercOpen = null; invalidate(); render(); const o = obState(); toast(o.done.length >= OB_GOAL ? __('Listo: {0} cercanos completos', OB_GOAL) : __('{0} listo · van {1} de {2}', firstName(c.name), o.done.length, OB_GOAL)); return;
    }
    if (f.id === 'fe') {
      const ids = cpVal('e-who').filter((x) => C(x));
      if (!ids.length) { toast(__('Elegí con quién estuviste (o escribí su nombre para crearlo)')); document.getElementById('e-who-q')?.focus(); return; }
      const pend = document.getElementById('e-pend').value.trim(), pdue = document.getElementById('e-pdue').value;
      S.data.interactions.push(await save('interaction', { date: document.getElementById('e-date').value || today(), contactIds: ids, summary: document.getElementById('e-sum').value.trim(), pending: pend }));
      if (pend && pdue) S.data.tasks.push(await save('task', { title: pend, contactId: ids.length === 1 ? ids[0] : null, due: pdue, done: false, source: 'encuentro' }));
      if (document.getElementById('e-know').checked) await ensureRelations(allPairs(ids), 'encuentro');
      await consumePrefill(); S.voiceText = '';
      toast(__('Encuentro guardado')); go(ids.length === 1 ? 'contacto/' + ids[0] : 'red'); return;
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
    if (f.id === 'ftrip') {
      const id = +f.dataset.id || null; const old = id ? S.data.trips.find((x) => x.id === id) : {}; const v = (x) => document.getElementById(x).value.trim();
      if (!v('tr-city') && !v('tr-country')) { toast(__('Poné la ciudad o el país')); return; }
      const from = v('tr-from'), to = v('tr-to') && v('tr-to') >= from ? v('tr-to') : from;
      const r = await save('trip', { ...old, id: id || undefined, city: v('tr-city'), country: v('tr-country'), from, to, notes: v('tr-notes'), seen: old.seen || [], share: document.getElementById('tr-share') ? document.getElementById('tr-share').checked : !!old.share });
      if (id) Object.assign(old, r); else S.data.trips.push(r); closeSheet(); go('viaje/' + r.id); return;
    }
    if (f.id === 'fgath') {
      const id = +f.dataset.id || null; const old = id ? S.data.gatherings.find((x) => x.id === id) : {}; const v = (x) => document.getElementById(x).value.trim();
      const r = await save('gathering', { ...old, id: id || undefined, title: v('ga-t'), date: v('ga-d'), place: v('ga-p'), notes: v('ga-n'), attendees: old.attendees || [], met: old.met || [], followed: old.followed || [] });
      if (id) Object.assign(old, r); else S.data.gatherings.push(r); closeSheet(); go('evento/' + r.id); return;
    }
    if (f.id === 'fatt') {
      const e = S.data.gatherings.find((x) => x.id === +f.dataset.id); if (!e) return;
      const picked = [...document.querySelectorAll('.att-c:checked')].map((x) => +x.value); const unmatched = [], ambiguous = [];
      document.getElementById('att-paste').value.split(/\n|;/).map((x) => x.replace(/^[\s\-•*\d.)]+/, '').trim()).filter((x) => x.length > 1).forEach((n) => {
        const k = norm(n); const exact = S.data.contacts.filter((x) => norm(x.name) === k);
        const loose = exact.length ? exact : S.data.contacts.filter((x) => norm(x.name).startsWith(k + ' ') || k.startsWith(norm(x.name) + ' '));
        if (loose.length === 1) picked.push(loose[0].id); else if (loose.length > 1) ambiguous.push(n); else unmatched.push(n); // si hay dos "Ana", que elija de la lista
      });
      Object.assign(e, await save('gathering', { ...e, attendees: [...new Set(picked)] }));
      S.evUnmatched = { ...(S.evUnmatched || {}), [e.id]: [...new Set(unmatched)] }; closeSheet(); toast(__('{0} de tu red van{1}', new Set(picked).size, ambiguous.length ? (' ' + __('· elegí de la lista a {0} (hay más de uno)', ambiguous.join(', '))) : '')); render(); return;
    }
    if (f.id === 'fremind') {
      const c = C(+f.dataset.c); const id = +f.dataset.id || null; const old = id ? S.data.tasks.find((t) => t.id === id) : {}; if (!c) return;
      const reason = document.getElementById('rm-why').value.trim(), due = document.getElementById('rm-due').value, time = document.getElementById('rm-time').value || '';
      if (!due) { toast(__('Elegí cuándo')); return; }
      const r = await save('task', { ...old, id: id || undefined, type: 'escribir', title: __('Escribirle a {0}{1}', firstName(c.name), reason ? ': ' + reason : ''), reason, contactId: c.id, due, time, done: false, pushed: old.due === due && old.time === time ? old.pushed || null : null });
      if (id) Object.assign(old, r); else S.data.tasks.push(r);
      closeSheet(); toast(__('Te aviso {0}{1}', dueLabel(due), time ? (' ' + __('a las') + ' ') + time : '')); render(); return;
    }
    if (f.id === 'fprof') {
      const c = C(+f.dataset.id); if (!c) return; const v = (x) => (document.getElementById(x)?.value || '').trim();
      const rub = snapRubro(v('pf-rub')); const newRub = rubrosNew([rub]); const rest = jobsOf(c).filter((r, i) => !(i === 0 && !r.name)); // si tenía solo un rol, el rubro nuevo lo completa
      const role = v('pf-role'); const rubros = rub ? [{ name: rub, role }, ...rest] : document.getElementById('pf-role') ? [...(role ? [{ name: '', role }] : []), ...rest] : c.rubros || [];
      Object.assign(c, await save('contact', { ...c, rubros, ...(document.getElementById('pf-city') ? { city: v('pf-city'), country: v('pf-country') } : {}), canHelp: v('pf-help'), seeks: v('pf-seeks'), interests: v('pf-int'), profileAskedAt: today(), ...(v('pf-seeks') ? { reviewedAt: today() } : {}) }));
      closeSheet(); toast(__('Perfil completo')); render(); if (newRub) unifyRubros(); return;
    }
    if (f.id === 'ftask') {
      const id = +f.dataset.id || null; const old = id ? S.data.tasks.find((t) => t.id === id) : {};
      const due = document.getElementById('t-due').value || '', time = document.getElementById('t-time').value || '';
      const r = await save('task', { ...old, id: id || undefined, title: document.getElementById('t-title').value.trim(), contactId: +document.getElementById('t-who').value || null, due, time, pushed: old.due === due && old.time === time ? old.pushed || null : null, done: old.done || false });
      if (id) Object.assign(old, r); else S.data.tasks.push(r);
      closeSheet(); toast(r.due ? __('Pendiente para {0}', dueLabel(r.due)) : __('Pendiente guardado')); render(); return;
    }
    if (f.id === 'fvalue') {
      const i = S.data.intros.find((x) => x.id === +f.dataset.id); const kind = document.querySelector('[data-act=valkind].on')?.dataset.v || 'otro';
      Object.assign(i, await save('intro', { ...i, value: { kind, amount: +document.getElementById('v-amount').value || null, note: document.getElementById('v-note').value.trim() } }));
      closeSheet(); toast(__('Guardado')); render(); return;
    }
    if (f.id === 'fevent') {
      const c = C(+f.dataset.id); const text = document.getElementById('ev-t').value.trim(); if (!text) return;
      Object.assign(c, await save('contact', { ...c, events: [...(c.events || []), { text, date: document.getElementById('ev-d').value || '', at: today() }] }));
      closeSheet(); render(); return;
    }
    if (f.id === 'fext') { await extSaveForm(f); return; }
    if (f.id === 'fgoal') {
      const id = +f.dataset.id || null; const old = id ? S.data.goals.find((g) => g.id === id) : {}; const v = (x) => document.getElementById(x).value.trim();
      if (!v('g-title')) return;
      const full = !id && activeGoals().length >= GOAL_MAX;
      const r = await save('goal', { ...old, title: v('g-title'), query: v('g-q'), due: v('g-due'), status: old.status || (full ? 'pausada' : 'activa'), date: old.date || today(), notes: old.notes || [] });
      S.data.goals = S.data.goals.filter((g) => g.id !== r.id).concat(r); closeSheet(); if (full) toast(__('Ya tenés {0} activos: este queda en pausa', GOAL_MAX)); go('objetivo/' + r.id); return;
    }
    if (f.id === 'fgoalnote') { const g = S.data.goals.find((x) => x.id === +f.dataset.id); const t = document.getElementById('gn-text').value.trim(); if (!g || !t) return; Object.assign(g, await save('goal', { ...g, notes: [...(g.notes || []), { date: today(), text: t }] })); render(); return; }
    if (f.id === 'frel') {
      const ids = cpVal('rel-b'); if (!ids.length) { toast(__('Elegí al menos una persona')); return; }
      await ensureRelations(ids.map((b) => [+f.dataset.id, b]), 'manual'); closeSheet(); render();
      toast(ids.length === 1 ? __('Listo: conoce a {0}', cname(ids[0])) : __('Listo: {0} vínculos nuevos', ids.length)); return;
    }
    if (f.id === 'ffav') { const dir = document.querySelector('#fav-dir button.on')?.dataset.v || 'di'; S.data.favors.push(await save('favor', { contactId: +f.dataset.id, dir, desc: document.getElementById('fav-d').value.trim(), date: document.getElementById('fav-date').value || today() })); closeSheet(); render(); return; }
  });
});

// ---------------- boot ----------------
// La sesión terminó (venció o la cerraron desde otro lado): la copia de la red y la charla con el copiloto no quedan en
// el dispositivo. Lo que estaba esperando para sincronizar se conserva, así no se pierde lo cargado sin conexión.
function dropCache() { try { ['red.jobs', 'red.chat'].forEach((k) => localStorage.removeItem(k)); } catch (_) { /* sin almacenamiento */ } S.chat = null; IDB.del('cache').catch(() => {}); }
async function boot() {
  applyTheme();
  const me = await fetch('/api/me').then((r) => r.json()).catch(() => null);
  let cache = await IDB.get('cache');
  if (!me) { // sin conexión: abrir con lo último guardado
    if (!cache) { $app.innerHTML = `<div class="login"><div class="eyebrow">Red</div><h1>${__('Sin conexión')}</h1><p class="sub">${__('La primera vez necesitás internet para entrar. Probá de nuevo cuando tengas señal.')}</p><button class="btn primary full" id="retry-boot">${__('Reintentar')}</button></div>`; document.getElementById('retry-boot').addEventListener('click', () => location.reload()); return; }
    S.data = normData(cache.data); S.ai = false; S.offline = true; S.authed = true; S.me = LS.get('red.me', { admin: true, name: '' }); invalidate(); offlineBar(); await pickShared(); render(); return;
  }
  if (!me.authed) { dropCache(); return renderLogin(); }
  S.ai = !!me.ai; S.authed = true; S.me = { admin: me.admin !== false, name: me.name || '', pro: !!me.pro, welcome: !!me.welcome, community: me.community || false, hosted: !!me.hosted }; LS.set('red.me', S.me);
  // otra cuenta en este mismo aparato: lo guardado (y lo que esperaba para sincronizar) era de la anterior, no se mezcla
  // (sin registro previo, lo guardado solo puede ser de quien administra)
  const who = 'u' + (me.uid ?? 0); const before = LS.get('red.who', null); LS.set('red.who', who);
  if (before != null ? before !== who : !S.me.admin) { ['red.queue', 'red.tmpmap', 'red.jobs', 'red.chat'].forEach((k) => { try { localStorage.removeItem(k); } catch (_) {} }); S.chat = null; await IDB.del('cache').catch(() => {}); cache = null; S.data = normData({}); S.sync = null; invalidate(); }
  if (cache?.data && cache.sync) { S.data = normData(cache.data); S.sync = cache.sync; } // se completa con los cambios
  await flushQueue().catch(() => {});
  try { await reload(); } catch (e) { if (!cache) throw e; S.data = normData(cache.data); S.offline = true; invalidate(); }
  offlineBar(); await pickShared(); render(); resumeJobs();
  if (rubroNames().spell.size > 1 || (S.data.members || []).length) setTimeout(unifyRubros, 3000); // rubros cargados antes (o desde otro lado) que Claude todavía no vio: si no hay nada nuevo, no lo llama
  setTimeout(sentShow, 800); // volvió de WhatsApp y el teléfono había cerrado la app
  if (typeof askVig === 'function') askVig(me); // ext.js: una pregunta pendiente para invitados
}
// Chat compartido desde WhatsApp mientras no había conexión (lo guardó el service worker)
async function pickShared() {
  if (!('caches' in window)) return;
  try {
    const c = await caches.open('red-share'); const r = await c.match('/__share'); if (!r) return;
    const { text } = await r.json(); await c.delete('/__share');
    if (text) { S.prefill = {}; S.parsed = null; S.voiceText = text; history.replaceState(null, '', '#/encuentro'); toast(__('Chat recibido: procesalo cuando tengas conexión')); }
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
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; if (['ajustes', 'hoy'].includes(route()[0]) && S.authed && $sheet.classList.contains('hidden')) render(); });
window.addEventListener('appinstalled', () => { installEvt = null; toast(__('Red instalada')); });
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function installCard() {
  if (standalone()) return '';
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (installEvt) return `<div class="section">${__('Instalar')}</div><div class="card col install"><div class="small">${__('Instalá Red como app: abre más rápido, funciona sin conexión y recibe notificaciones.')}</div><button class="btn primary" data-act="install">${__('Instalar app')}</button></div>`;
  if (ios) return `<div class="section">${__('Instalar')}</div><div class="card col install"><div class="small">${__('En iPhone: tocá <b>Compartir</b> y después <b>Agregar a pantalla de inicio</b>. Así funcionan las notificaciones y el modo sin conexión.')}</div></div>`;
  return '';
}
// al volver a la app, mandar lo pendiente y traer cambios (etiquetas de IA, calendario)
document.addEventListener('visibilitychange', async () => { if (document.visibilityState === 'visible' && S.data.contacts && !$sheet.innerHTML && !S.dirty && !['editar', 'encuentro', 'mesa', 'llegar', 'importar'].includes(route()[0])) { try { await flushQueue(); await reload(); S.offline = false; offlineBar(); render(); } catch (e) {} } });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
// lo que usa ext.js (invitados, red extendida, administración), que se carga después de este archivo
window.RedApp = { I, closeSugs, askCostOf, startCostOf, LS, realContacts, sampleLoad, sampleClear, sampleContacts, S, K, C, cname, vig, norm, api, toast, openSheet, closeSheet, render, go, header, shell, firstName, fmtDate, CLOSE, rubrosOf, extRubro, route, daysSince, initials, esc, reload, IDB, cpick, cpVal, peerTitle, peerSub, peerDesc };
boot();
})();
