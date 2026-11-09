/* Red — app de superconector. Vanilla JS, sin build. */
(() => {
'use strict';

// ---------------- estado ----------------
const S = {
  data: { contacts: [], relations: [], interactions: [], requests: [], ideas: [], intros: [] },
  ai: false,
  mapFilter: null,
  connFilter: 'todas',
  askAnswer: null,
  parsed: null,
};
const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet');
const $toast = document.getElementById('toast');

// ---------------- utils ----------------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => new Date().toISOString().slice(0, 10);
const daysSince = (d) => Math.floor((Date.now() - new Date(d + 'T12:00:00').getTime()) / 864e5);
const fmtDate = (d) => { if (!d) return ''; const [y, m, dd] = d.split('-'); const M = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic']; return `${+dd} ${M[+m - 1]}${y !== today().slice(0, 4) ? ' ' + y : ''}`; };
const initials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const firstName = (n) => String(n || '').split(/\s+/)[0];
function toast(msg) { $toast.textContent = msg; $toast.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => $toast.classList.add('hidden'), 2200); }

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && url !== '/api/login') { renderLogin(); throw new Error('No autorizado'); }
  if (!r.ok) throw new Error(j.error || 'Error');
  return j;
}
async function reload() { S.data = await api('GET', '/api/all'); }
async function save(kind, obj) {
  const r = obj.id ? await api('PUT', `/api/${kind}/${obj.id}`, obj) : await api('POST', `/api/${kind}`, obj);
  return r;
}
async function del(kind, id) { await api('DELETE', `/api/${kind}/${id}`); }

// ---------------- texto / matching ----------------
const STOP = new Set('para pero como este esta estos estas tiene tienen sobre entre desde hasta todo toda todos todas cosa cosas algo alguien porque cuando donde quien quienes mucho muchos poco otro otra otros otras mismo misma bien solo tambien muy mas menos hace hacer tener puede pueden quiere busca buscan necesita necesitan anda andan algun alguna algunos algunas nuevo nueva gente persona personas sabe saber cerca'.split(' '));
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
function tokens(s) {
  const out = new Set();
  norm(s).split(/[^a-z0-9ñ]+/).forEach((w) => {
    if (w.length < 4 || STOP.has(w)) return;
    out.add(w.length > 5 ? w.slice(0, 5) : w.replace(/s$/, ''));
  });
  return out;
}
const overlap = (A, B) => { const r = []; A.forEach((t) => B.has(t) && r.push(t)); return r; };
function words(text, toks) { // palabras originales que matchean (para mostrar el motivo)
  const r = []; String(text || '').split(/[,;\n]+/).forEach((p) => { const t = tokens(p); if (overlap(t, toks).length) r.push(p.trim()); });
  return [...new Set(r)].slice(0, 3);
}

// ---------------- modelo derivado ----------------
const C = (id) => S.data.contacts.find((c) => c.id === +id);
const cname = (id) => (C(id) ? C(id).name : '¿?');
const rubrosOf = (c) => (c?.rubros || []).filter((r) => r.name && r.name.trim());
const PALETTE = ['#F2A541', '#4FB3BF', '#A78BFA', '#7DD87D', '#F47C7C', '#6FA8FF', '#E58AD6', '#D4C35A', '#8FD9C2', '#FF9F6B'];
function rubroStats() {
  const m = new Map();
  S.data.contacts.forEach((c) => rubrosOf(c).forEach((r) => { const k = r.name.trim(); m.set(k, (m.get(k) || 0) + 1); }));
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
function rubroColor(name) {
  if (!name) return '#6B7383';
  const list = rubroStats().map((x) => x[0]);
  const i = list.indexOf(name.trim());
  return i < 0 ? '#6B7383' : PALETTE[i % PALETTE.length];
}
const colorOf = (c) => rubroColor(rubrosOf(c)[0]?.name);
const CLOSE = ['Lo vi 1 vez', 'Conocido', 'Colega', 'Cercano', 'Íntimo'];
const DEFAULT_CADENCE = { 1: 365, 2: 120, 3: 60, 4: 30, 5: 14 };
const cadence = (c) => +c.cadence || DEFAULT_CADENCE[c.closeness || 2] || 90;

function lastContact(id) {
  let d = null;
  S.data.interactions.forEach((i) => { if ((i.contactIds || []).includes(+id) && (!d || i.date > d)) d = i.date; });
  return d;
}
function temperature(c) {
  const d = lastContact(c.id);
  if (!d) return null;
  return daysSince(d) / cadence(c);
}
function tempLabel(t) { if (t == null) return ['Sin registro', 'var(--mut)']; if (t < 0.8) return ['Bien', 'var(--green)']; if (t < 1.5) return ['Mirar', 'var(--amber)']; return ['Fría', 'var(--red)']; }

function adjacency() {
  const adj = new Map(); S.data.contacts.forEach((c) => adj.set(c.id, new Set()));
  S.data.relations.forEach((r) => { if (adj.has(r.a) && adj.has(r.b)) { adj.get(r.a).add(r.b); adj.get(r.b).add(r.a); } });
  return adj;
}
const related = (adj, a, b) => adj.get(a)?.has(b);
function introExists(a, b) { return S.data.intros.some((i) => (i.a === a && i.b === b) || (i.a === b && i.b === a)); }

// Quién resuelve una necesidad: directo (cercanía ≥3) o a un salto vía alguien cercano.
function whoSolves(need, excludeId) {
  const nt = tokens(need); if (!nt.size) return [];
  const adj = adjacency();
  const res = [];
  S.data.contacts.forEach((c) => {
    if (c.id === excludeId) return;
    const hay = [c.canHelp, rubrosOf(c).map((r) => r.name + ' ' + (r.role || '')).join(' '), c.notes].join(' ');
    const ov = overlap(nt, tokens(hay));
    if (!ov.length) return;
    let via = null;
    if ((c.closeness || 0) < 3) {
      let best = null;
      (adj.get(c.id) || new Set()).forEach((n) => { const nc = C(n); if (nc && nc.id !== excludeId && (nc.closeness || 0) >= 3 && (!best || nc.closeness > best.closeness)) best = nc; });
      via = best;
    }
    res.push({ c, score: ov.length + (c.closeness || 1) / 10, via, direct: (c.closeness || 0) >= 3 });
  });
  return res.sort((a, b) => b.score - a.score).slice(0, 4);
}

// Pares que deberían conocerse
function suggestions() {
  const adj = adjacency();
  const cs = S.data.contacts;
  const T = new Map(cs.map((c) => [c.id, { i: tokens(c.interests), h: tokens(c.canHelp) }]));
  const out = [];
  for (let x = 0; x < cs.length; x++) for (let y = x + 1; y < cs.length; y++) {
    const a = cs[x], b = cs[y];
    if (related(adj, a.id, b.id) || introExists(a.id, b.id)) continue;
    const ta = T.get(a.id), tb = T.get(b.id);
    const ab = overlap(ta.h, tb.i), ba = overlap(tb.h, ta.i);
    const shared = overlap(ta.i, tb.i);
    if (ab.length || ba.length) {
      const reason = ab.length ? `${firstName(a.name)} puede ayudar con ${words(a.canHelp, new Set(ab)).join(', ')}, que a ${firstName(b.name)} le interesa.`
        : `${firstName(b.name)} puede ayudar con ${words(b.canHelp, new Set(ba)).join(', ')}, que a ${firstName(a.name)} le interesa.`;
      out.push({ a: a.id, b: b.id, type: 'negocio', reason, score: ab.length + ba.length + 1 + ((a.closeness || 1) + (b.closeness || 1)) / 10 });
    } else if (shared.length) {
      out.push({ a: a.id, b: b.id, type: 'afinidad', reason: `Comparten: ${words(a.interests, new Set(shared)).join(', ')}.`, score: shared.length + ((a.closeness || 1) + (b.closeness || 1)) / 10 });
    }
  }
  return out.sort((p, q) => q.score - p.score).slice(0, 30);
}

// Betweenness (Brandes) para detectar puentes
function betweenness() {
  const adj = adjacency(); const V = [...adj.keys()]; const CB = new Map(V.map((v) => [v, 0]));
  V.forEach((s) => {
    const St = [], P = new Map(V.map((v) => [v, []])), sig = new Map(V.map((v) => [v, 0])), d = new Map(V.map((v) => [v, -1]));
    sig.set(s, 1); d.set(s, 0); const Q = [s];
    while (Q.length) { const v = Q.shift(); St.push(v); adj.get(v).forEach((w) => { if (d.get(w) < 0) { Q.push(w); d.set(w, d.get(v) + 1); } if (d.get(w) === d.get(v) + 1) { sig.set(w, sig.get(w) + sig.get(v)); P.get(w).push(v); } }); }
    const dl = new Map(V.map((v) => [v, 0]));
    while (St.length) { const w = St.pop(); P.get(w).forEach((v) => dl.set(v, dl.get(v) + (sig.get(v) / sig.get(w)) * (1 + dl.get(w)))); if (w !== s) CB.set(w, CB.get(w) + dl.get(w)); }
  });
  return CB;
}

// ---------------- iconos ----------------
const I = {
  red: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="9"/></svg>',
  din: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 18l6-6 4 4 6-8"/></svg>',
  con: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="6" cy="12" r="3"/><circle cx="18" cy="12" r="3"/><path d="M9 12h6"/></svg>',
  idea: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 00-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0012 3z"/></svg>',
  plus: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  back: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
  mic: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/></svg>',
  x: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  search: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
};
const av = (c, cls = '') => `<div class="av ${cls}" style="background:${colorOf(c)}">${esc(initials(c?.name))}</div>`;

// ---------------- router ----------------
function route() { return (location.hash.replace(/^#\/?/, '') || 'red').split('/'); }
function go(h) { location.hash = '#/' + h; }
window.addEventListener('hashchange', render);

function shell(content, tab) {
  if (tab === 'form') return `<div class="wrap">${content}</div>`;
  const tabs = [['red', 'Red', I.red], ['dinamicas', 'Dinámicas', I.din], ['conectar', 'Conectar', I.con], ['ideas', 'Ideas', I.idea]];
  return `<div class="wrap">${content}</div>
  <button class="fab" data-act="fab" aria-label="Agregar">${I.plus}</button>
  <nav class="nav">${tabs.map(([k, l, ic]) => `<button class="${tab === k ? 'on' : ''}" data-go="${k}">${ic}${l}</button>`).join('')}</nav>`;
}

function render() {
  const [p, id] = route();
  const views = { red: vRed, dinamicas: vDin, conectar: vCon, ideas: vIdeas, contacto: () => vContact(+id), editar: () => vEdit(id === 'nuevo' ? null : +id), encuentro: () => vEncuentro(id ? +id : null), buscar: vSearch };
  ($app.innerHTML = (views[p] || vRed)());
  window.scrollTo(0, 0);
}

// ---------------- vistas ----------------
function vRed() {
  const cs = S.data.contacts;
  const rs = rubroStats();
  const sugs = suggestions();
  const cooling = cs.filter((c) => (temperature(c) ?? 0) >= 1 && (c.closeness || 0) >= 2).length;
  let body = `<div class="row" style="justify-content:space-between;align-items:flex-end">
      <div><div class="eyebrow">Tu red</div><h1>${cs.length} contacto${cs.length === 1 ? '' : 's'}</h1></div>
      <button class="icon-btn" data-go="buscar" aria-label="Buscar">${I.search}</button></div>`;
  if (!cs.length) {
    body += `<div class="empty" style="margin-top:20px">Todavía no cargaste a nadie.<br>Tocá <b>+</b> para sumar tu primer contacto o registrar un encuentro.</div>`;
    return shell(body, 'red');
  }
  body += `<div class="chips"><button class="chip ${!S.mapFilter ? 'on' : ''}" data-act="mapf" data-v="">Todos</button>${rs.map(([n]) => `<button class="chip ${S.mapFilter === n ? 'on' : ''}" data-act="mapf" data-v="${esc(n)}"><span class="dot" style="background:${rubroColor(n)}"></span>${esc(n)}</button>`).join('')}</div>`;
  body += mapSvg(sugs.slice(0, 4));
  body += `<div class="legend"><span><span class="dot" style="background:var(--mut)"></span>Activo</span><span><span class="dot" style="border:2px dashed var(--mut);width:10px;height:10px;border-radius:5px"></span>Enfriándose</span><span><span class="dot" style="background:linear-gradient(90deg,var(--teal) 50%,var(--amber) 50%)"></span>Multi-rubro</span><span><span style="width:16px;border-top:2px dashed var(--amber)"></span>Para conectar</span></div>`;
  const bridges = rs.length;
  body += `<div class="grid3">
    <div class="card"><div class="big">${S.data.relations.length}</div><div class="tiny muted">Vínculos mapeados</div></div>
    <button class="card clickable" style="text-align:left;color:inherit" data-go="dinamicas"><div class="big" style="color:var(--red)">${cooling}</div><div class="tiny muted">Enfriándose</div></button>
    <button class="card clickable" style="text-align:left;color:inherit" data-go="conectar"><div class="big" style="color:var(--amber)">${sugs.length + S.data.requests.filter((r) => r.status !== 'resuelto').length}</div><div class="tiny muted">Para conectar</div></button></div>`;
  return shell(body, 'red');
}

function mapSvg(sugs) {
  const W = 360, cx = 180, cy = 180;
  const R = { 5: 42, 4: 78, 3: 112, 2: 142, 1: 168 };
  const cs = S.data.contacts;
  const groups = new Map();
  cs.forEach((c) => { const k = rubrosOf(c)[0]?.name?.trim() || 'Sin rubro'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c); });
  const keys = [...groups.keys()].sort((a, b) => groups.get(b).length - groups.get(a).length);
  const pos = new Map(); let ang = -Math.PI / 2;
  keys.forEach((k) => {
    const g = groups.get(k).sort((a, b) => (b.closeness || 1) - (a.closeness || 1));
    const span = (2 * Math.PI * g.length) / cs.length;
    g.forEach((c, i) => {
      const a = ang + span * (i + 0.5) / g.length;
      const r = (R[c.closeness || 2] || 142) + (i % 2 ? 9 : -9) * (g.length > 3 ? 1 : 0);
      pos.set(c.id, [cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    });
    ang += span;
  });
  const f = S.mapFilter;
  const inF = (c) => !f || rubrosOf(c).some((r) => r.name.trim() === f);
  let s = `<svg viewBox="0 0 ${W} ${W}" width="100%" role="img" aria-label="Mapa de tu red por cercanía y rubro">`;
  [168, 142, 112, 78, 42].forEach((r) => (s += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#232733"/>`));
  S.data.relations.forEach((r) => { const p = pos.get(r.a), q = pos.get(r.b); if (!p || !q) return; const vis = inF(C(r.a)) || inF(C(r.b)); s += `<line x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}" stroke="#4A5160" stroke-width="1" opacity="${vis ? 0.9 : 0.12}"/>`; });
  sugs.forEach((g) => { const p = pos.get(g.a), q = pos.get(g.b); if (p && q) s += `<line x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}" stroke="#F2A541" stroke-width="1.6" stroke-dasharray="4 4" opacity="${f ? 0.3 : 0.9}"/>`; });
  s += `<circle cx="${cx}" cy="${cy}" r="18" fill="#E8EAF0"/><text x="${cx}" y="${cy + 4}" font-size="10" font-weight="600" text-anchor="middle" fill="#0F1115">VOS</text>`;
  cs.forEach((c) => {
    const [x, y] = pos.get(c.id); const r = 6 + (c.closeness || 2) * 1.8; const rb = rubrosOf(c); const col = colorOf(c);
    const t = temperature(c); const cold = t != null && t >= 1.5; const op = inF(c) ? 1 : 0.15;
    s += `<g class="clickable" data-go="contacto/${c.id}" opacity="${op}">`;
    if (cold) s += `<circle cx="${x}" cy="${y}" r="${r}" fill="#0F1115" stroke="${col}" stroke-width="2" stroke-dasharray="3 2"/>`;
    else {
      s += `<circle cx="${x}" cy="${y}" r="${r}" fill="${col}"/>`;
      if (rb[1]) s += `<path d="M${x} ${y - r} A${r} ${r} 0 0 1 ${x} ${y + r} Z" fill="${rubroColor(rb[1].name)}"/>`;
    }
    if (r >= 11) s += `<text x="${x}" y="${y + 3.5}" font-size="9" font-weight="600" text-anchor="middle" fill="${cold ? col : '#0F1115'}">${esc(initials(c.name))}</text>`;
    s += `<text x="${x}" y="${y + r + 10}" font-size="8.5" text-anchor="middle" fill="#9AA3B2">${esc(firstName(c.name))}</text></g>`;
  });
  return s + '</svg>';
}

function vDin() {
  const cs = S.data.contacts;
  let b = `<div class="eyebrow">Dinámicas</div><h1>Cómo se mueve tu red</h1><p class="sub">Grupos, cruces entre mundos, puentes y huecos.</p>`;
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
  // dibujo de grupos
  const W = 360, H = 270, n = rs.length, max = Math.max(...rs.map((x) => x[1]));
  const P = new Map(rs.map(([name, cnt], i) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n; return [name, { x: 180 + (n > 1 ? 112 : 0) * Math.cos(a), y: 135 + (n > 1 ? 92 : 0) * Math.sin(a), r: 16 + 22 * Math.sqrt(cnt / max), cnt }]; }));
  let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Grupos por rubro y cruces entre ellos">`;
  const maxX = Math.max(1, ...cross.values());
  rs.forEach(([x], i) => rs.slice(i + 1).forEach(([y]) => {
    const k = [x, y].sort().join('|'), v = cross.get(k) || 0, p = P.get(x), q = P.get(y);
    if (v) svg += `<line x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}" stroke="#5A6170" stroke-width="${1 + 6 * v / maxX}"/>`;
  }));
  rs.forEach(([name]) => { const p = P.get(name), col = rubroColor(name);  svg += `<circle cx="${p.x}" cy="${p.y}" r="${p.r}" fill="#0F1115"/><circle cx="${p.x}" cy="${p.y}" r="${p.r}" fill="${col}" fill-opacity="0.18" stroke="${col}" stroke-width="2"/><text x="${p.x}" y="${p.y - 1}" font-size="11" font-weight="600" text-anchor="middle" fill="${col}">${esc(name.length > 11 ? name.slice(0, 10) + '…' : name)}</text><text x="${p.x}" y="${p.y + 13}" font-size="10" text-anchor="middle" fill="#E8EAF0">${p.cnt}</text>`; });
  svg += '</svg>';
  b += svg + `<p class="tiny muted" style="margin:0 0 8px">El grosor de cada línea = cuántos vínculos cruzan esos dos grupos. Un contacto multi-rubro cuenta en cada grupo.</p>`;

  const insights = [];
  // huecos
  const gaps = [];
  rs.forEach(([x, cx], i) => rs.slice(i + 1).forEach(([y, cy]) => { if (cx >= 2 && cy >= 2 && !cross.get([x, y].sort().join('|'))) gaps.push([x, y]); }));
  gaps.slice(0, 3).forEach(([x, y]) => insights.push(['var(--amber)', `${x} y ${y} no se tocan`, `Ningún vínculo cruza esos grupos: sos el único nexo. Ahí hay intros con valor.`]));
  // grupos cerrados
  rs.forEach(([name, cnt]) => { if (cnt < 3) return; const dens = within.get(name) / (cnt * (cnt - 1) / 2); if (dens >= 0.6) insights.push(['var(--teal)', `${name} es un grupo cerrado`, `${Math.round(dens * 100)}% de sus integrantes se conocen entre sí: te llegan las mismas ideas. Sumá gente de afuera.`]); });
  // crecimiento
  const firstSeen = new Map();
  S.data.contacts.forEach((c) => firstSeen.set(c.id, (c.createdAt || '').slice(0, 10)));
  rs.forEach(([name]) => { const nw = [...members.get(name)].filter((id) => firstSeen.get(id) && daysSince(firstSeen.get(id)) <= 90).length; if (nw >= 3) insights.push(['var(--green)', `${name} crece rápido`, `${nw} personas nuevas en los últimos 90 días.`]); });
  // puentes
  const bc = betweenness();
  const bridges = [...bc.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);
  bridges.forEach(([id]) => { const c = C(id); const groupsTouched = new Set(); adjacency().get(id).forEach((nid) => rubrosOf(C(nid)).forEach((r) => groupsTouched.add(r.name.trim()))); insights.push(['var(--violet)', `${c.name} es un puente`, `Conecta gente de ${[...groupsTouched].slice(0, 4).join(', ') || 'varios grupos'}. Cuidá esa relación.`, id]); });
  if (!insights.length) insights.push(['var(--mut)', 'Todavía pocas señales', 'Cargá rubros y quién conoce a quién (en cada ficha o al registrar encuentros) para ver puentes, huecos y grupos cerrados.']);
  b += `<div class="section">Lo que se ve</div>` + insights.map(([col, t, d, id]) => `<div class="card ${id ? 'clickable' : ''}" ${id ? `data-go="contacto/${id}"` : ''} style="display:flex;gap:12px"><span class="dot" style="background:${col};margin-top:6px"></span><div><div class="b" style="font-size:14px">${esc(t)}</div><div class="small" style="color:var(--tx2);margin-top:2px;line-height:1.4">${esc(d)}</div></div></div>`).join('');

  // rol superconector
  const intros = S.data.intros.filter((i) => i.status !== 'descartada' && i.status !== 'propuesta');
  const fruit = intros.filter((i) => i.status === 'dio_fruto').length;
  b += `<div class="section">Tu rol de superconector</div><div class="grid3">
    <div class="card"><div class="big">${rubroStats().length}</div><div class="tiny muted">Grupos que tocás</div></div>
    <div class="card"><div class="big">${intros.length}</div><div class="tiny muted">Intros hechas</div></div>
    <div class="card"><div class="big" style="color:var(--green)">${fruit}</div><div class="tiny muted">Dieron fruto</div></div></div>`;

  // enfriándose (feature secundario)
  const cool = cs.map((c) => ({ c, t: temperature(c) })).filter((x) => x.t != null && x.t >= 0.8 && (x.c.closeness || 0) >= 2).sort((a, b) => b.t * (b.c.closeness || 1) - a.t * (a.c.closeness || 1));
  b += `<div class="section">Enfriándose · ${cool.length}</div>`;
  b += cool.length ? cool.slice(0, 8).map(({ c, t }) => { const [l, col] = tempLabel(t); const dd = daysSince(lastContact(c.id)); return `<div class="card row clickable" data-go="contacto/${c.id}">${av(c)}<div class="grow"><div class="b">${esc(c.name)}</div><div class="tiny muted">${esc(rubrosOf(c).map((r) => r.name).join(' · '))}</div><div class="bar"><div style="width:${Math.max(8, 100 - Math.min(100, t * 50))}%;background:${col}"></div></div></div><div style="text-align:right"><div class="b" style="color:${col}">${dd}d</div><div class="tiny muted">ritmo ${cadence(c)}d</div></div></div>`; }).join('') : `<div class="empty">Nadie importante se está enfriando.</div>`;
  return shell(b, 'dinamicas');
}

function vCon() {
  const f = S.connFilter;
  let b = `<div class="eyebrow">Conectar</div><h1>A quién presentar</h1><p class="sub">Por negocio, por un favor puntual o porque se van a llevar bien.</p>`;
  b += `<div class="chips">${[['todas', 'Todas'], ['puntual', 'Puntual'], ['afinidad', 'Afinidad'], ['negocio', 'Negocio']].map(([k, l]) => `<button class="chip ${f === k ? 'on' : ''}" data-act="connf" data-v="${k}">${l}</button>`).join('')}</div>`;
  if (f === 'todas' || f === 'puntual') {
    const open = S.data.requests.filter((r) => r.status !== 'resuelto');
    b += `<div class="row" style="justify-content:space-between"><div class="section">Pedidos abiertos · ${open.length}</div><button class="btn sm" data-act="newreq">+ Pedido</button></div>`;
    b += open.length ? open.map((r) => {
      const m = whoSolves(r.need, r.fromId);
      const who = r.fromId ? esc(cname(r.fromId)) : 'Vos';
      return `<div class="card col"><div class="row" style="justify-content:space-between"><div style="font-size:14px"><b>${who}</b> · ${esc(r.need)}</div><span class="tag" style="background:#1C3A3E;color:#8FD9E2">Puntual</span></div>
        ${m.length ? m.map((x) => `<div class="row small" style="color:var(--tx2)">${av(x.c, 'sm')}<span class="grow clickable" data-go="contacto/${x.c.id}">${esc(x.c.name)} · ${x.direct ? '<span style="color:var(--green)">directo</span>' : x.via ? `<span style="color:var(--amber)">vía ${esc(x.via.name)}</span>` : '<span class="muted">poco vínculo</span>'}</span>${r.fromId ? `<button class="btn sm" data-act="intro" data-a="${r.fromId}" data-b="${x.c.id}" data-t="puntual" data-req="${r.id}" data-why="${esc(r.need)}">Presentar</button>` : ''}</div>`).join('') : `<div class="small muted">Nadie en tu red tiene esto cargado en "puede ayudar con". Preguntale a Claude o sumá a alguien.</div>`}
        <div class="row"><button class="btn sm" data-act="reqdone" data-id="${r.id}">Resuelto</button><button class="btn sm danger" data-act="reqdel" data-id="${r.id}">Borrar</button></div></div>`;
    }).join('') : `<div class="empty">Cuando alguien te pida algo (un pediatra, un contador, un local), cargalo acá y la app busca quién lo resuelve.</div>`;
  }
  if (f !== 'puntual') {
    const sugs = suggestions().filter((s) => f === 'todas' || s.type === f);
    b += `<div class="section">Deberían conocerse · ${sugs.length}</div>`;
    b += sugs.length ? sugs.slice(0, 12).map((s) => { const a = C(s.a), c = C(s.b); const tc = s.type === 'afinidad' ? ['#2A2440', '#C9B8FC', 'Afinidad'] : ['#2E2A1F', '#F2C27A', 'Negocio']; return `<div class="card col"><div class="row">${av(a, 'sm')}<span class="dash"></span>${av(c, 'sm')}</div><div class="row" style="justify-content:space-between;align-items:flex-start"><div class="small" style="color:var(--tx2);line-height:1.45"><b style="color:var(--tx)">${esc(a.name)} × ${esc(c.name)}</b> — ${esc(s.reason)}</div><span class="tag" style="background:${tc[0]};color:${tc[1]}">${tc[2]}</span></div><div class="row"><button class="btn sm amber grow" data-act="intro" data-a="${s.a}" data-b="${s.b}" data-t="${s.type}" data-why="${esc(s.reason)}">Presentar</button><button class="btn sm" data-act="dismiss" data-a="${s.a}" data-b="${s.b}" data-t="${s.type}" aria-label="Descartar">${I.x}</button></div></div>`; }).join('')
      : `<div class="empty">Cargá "le interesa" y "puede ayudar con" en las fichas para que aparezcan sugerencias.</div>`;
  }
  b += askBox('Ej: ¿a quién presento con Paula para lo del local?');
  const log = S.data.intros.filter((i) => i.status !== 'descartada').sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const fruit = log.filter((i) => i.status === 'dio_fruto').length;
  b += `<div class="section">Intros hechas · ${log.length} · ${fruit} dieron fruto</div>`;
  b += log.length ? log.slice(0, 20).map((i) => `<div class="card col"><div class="row"><div class="grow small"><b>${esc(cname(i.a))} × ${esc(cname(i.b))}</b><div class="tiny muted">${esc(i.type)} · ${fmtDate(i.date)}${i.reason ? ' · ' + esc(i.reason) : ''}</div></div></div><div class="chips" style="padding:0">${[['hecha', 'Hecha'], ['dio_fruto', 'Dio fruto'], ['no_funciono', 'No funcionó']].map(([k, l]) => `<button class="chip ${i.status === k ? 'on' : ''}" data-act="introst" data-id="${i.id}" data-v="${k}">${l}</button>`).join('')}</div></div>`).join('') : `<div class="empty">Todavía no registraste intros.</div>`;
  return shell(b, 'conectar');
}

function askBox(ph) {
  if (!S.ai) return '';
  return `<div class="section">Preguntale a tu red</div><div class="card col"><textarea id="ask" placeholder="${esc(ph)}" style="min-height:64px"></textarea><button class="btn primary" data-act="ask">Preguntar a Claude</button>${S.askAnswer ? `<div class="answer">${esc(S.askAnswer)}</div>` : ''}</div>`;
}

function vIdeas() {
  let b = `<div class="row" style="justify-content:space-between;align-items:flex-end"><div><div class="eyebrow">Ideas</div><h1>Qué querés armar</h1></div><button class="icon-btn" data-act="newidea" aria-label="Nueva idea">${I.plus}</button></div>
    <p class="sub">Cargá una idea y lo que te falta. La red te dice quién lo resuelve, directo o a un salto.</p>`;
  const ideas = S.data.ideas;
  b += ideas.length ? ideas.map((idea) => {
    const needs = (idea.needs || []).map((n) => ({ ...n, m: n.contactId ? [{ c: C(n.contactId), direct: true, manual: true }].filter((x) => x.c) : whoSolves(n.label, idea.fromId).slice(0, 1) }));
    const covered = needs.filter((n) => n.m.length).length;
    const st = covered === needs.length && needs.length ? ['#1F3320', '#A8E8A8'] : covered ? ['#2E2A1F', '#F2C27A'] : ['#3A2222', '#F8A9A9'];
    return `<div class="card col"><div class="row" style="justify-content:space-between"><div class="b" style="font-size:16px">${esc(idea.title)}</div><span class="tag" style="background:${st[0]};color:${st[1]}">${covered} de ${needs.length} cubiertos</span></div>
      ${idea.fromId ? `<div class="tiny muted">Te la pasó ${esc(cname(idea.fromId))}</div>` : ''}
      ${idea.notes ? `<div class="small" style="color:var(--tx2)">${esc(idea.notes)}</div>` : ''}
      ${needs.map((n) => { const x = n.m[0]; return `<div class="row small"><span style="width:96px;flex:none" class="muted">${esc(n.label)}</span>${x ? `${av(x.c, 'sm')}<span class="grow clickable" data-go="contacto/${x.c.id}">${x.direct ? esc(x.c.name) : x.via ? `${esc(x.c.name)} <span class="muted">vía ${esc(firstName(x.via.name))}</span>` : esc(x.c.name)}</span><span class="tiny" style="color:${x.direct ? 'var(--green)' : 'var(--amber)'}">${x.manual ? 'asignado' : x.direct ? 'directo' : '1 salto'}</span>` : `<span class="grow" style="color:var(--amber)">nadie en tu red</span>`}</div>`; }).join('')}
      <div class="row"><button class="btn sm" data-act="editidea" data-id="${idea.id}">Editar</button><button class="btn sm danger" data-act="delidea" data-id="${idea.id}">Borrar</button></div></div>`;
  }).join('') : `<div class="empty">Sumá tu primera idea con <b>+</b>: un proyecto, un evento, algo que te pasaron. Indicá qué te falta (inversor, arquitecto, proveedor…).</div>`;
  b += askBox('Ej: ¿a quién le cuento la idea de la barra con pricing dinámico?');
  return shell(b, 'ideas');
}

function vSearch() {
  let b = `<div class="row" style="margin-bottom:12px"><button class="icon-btn" data-go="red" aria-label="Volver">${I.back}</button><input id="q" placeholder="Buscar por nombre, rubro, interés…" autofocus></div><div id="results"></div>`;
  setTimeout(() => { const q = document.getElementById('q'); if (q) { q.addEventListener('input', () => drawResults(q.value)); drawResults(''); } });
  return b;
}
function drawResults(q) {
  const t = norm(q);
  const list = S.data.contacts.filter((c) => !t || norm([c.name, rubrosOf(c).map((r) => r.name + ' ' + r.role).join(' '), c.canHelp, c.interests, c.notes].join(' ')).includes(t)).sort((a, b) => a.name.localeCompare(b.name));
  document.getElementById('results').innerHTML = list.map((c) => `<div class="card row clickable" data-go="contacto/${c.id}">${av(c)}<div class="grow"><div class="b">${esc(c.name)}</div><div class="tiny muted">${esc(rubrosOf(c).map((r) => r.name).join(' · '))} · ${CLOSE[(c.closeness || 2) - 1]}</div></div></div>`).join('') || `<div class="empty">Sin resultados.</div>`;
}

function vContact(id) {
  const c = C(id); if (!c) return shell(`<div class="empty">No existe ese contacto.</div>`, '');
  const adj = adjacency(); const t = temperature(c); const [tl, tc] = tempLabel(t); const lc = lastContact(c.id);
  const knows = [...(adj.get(c.id) || [])].map(C).filter(Boolean);
  const sugs = suggestions().filter((s) => s.a === c.id || s.b === c.id).slice(0, 3);
  const hist = S.data.interactions.filter((i) => (i.contactIds || []).includes(c.id)).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  let b = `<div class="row" style="justify-content:space-between;margin-bottom:14px"><button class="icon-btn" data-act="back" aria-label="Volver">${I.back}</button><button class="btn sm" data-go="editar/${c.id}">Editar</button></div>
  <div class="row" style="gap:14px;align-items:flex-start">${av(c, 'lg')}<div class="grow"><h1 style="font-size:24px;margin:0">${esc(c.name)}</h1>${c.phone ? `<div class="small muted">${esc(c.phone)}</div>` : ''}<div class="tags" style="margin-top:8px">${rubrosOf(c).map((r, i) => `<span class="tag" style="border:1px solid ${rubroColor(r.name)};background:transparent;color:${rubroColor(r.name)}">${esc(r.name)}${r.role ? ' · ' + esc(r.role) : ''}${i === 0 && rubrosOf(c).length > 1 ? ' · principal' : ''}</span>`).join('')}</div></div></div>
  <div class="card" style="margin-top:14px"><div class="tiny muted" style="margin-bottom:8px">Cuán bien lo conocés</div><div class="seg">${CLOSE.map((l, i) => `<button class="${(c.closeness || 2) === i + 1 ? 'on' : ''}" data-act="setclose" data-id="${c.id}" data-v="${i + 1}">${l}</button>`).join('')}</div></div>
  <div class="grid2"><div class="card"><div class="tiny muted">Temperatura</div><div class="big" style="font-size:20px;color:${tc}">${tl}</div><div class="tiny muted">${lc ? daysSince(lc) + ' días' : 'nunca'} · ritmo ${cadence(c)}d</div></div>
  <div class="card"><div class="tiny muted">Último contacto</div><div class="big" style="font-size:20px">${lc ? fmtDate(lc) : '—'}</div><div class="tiny muted">${hist.length} encuentro${hist.length === 1 ? '' : 's'}</div></div></div>
  <div class="grid2"><div class="card"><div class="tiny muted">Puede ayudar con</div><div class="small" style="margin-top:4px;line-height:1.4">${esc(c.canHelp || '—')}</div></div><div class="card"><div class="tiny muted">Le interesa</div><div class="small" style="margin-top:4px;line-height:1.4">${esc(c.interests || '—')}</div></div></div>
  ${c.notes ? `<div class="card small" style="color:var(--tx2);line-height:1.45">${esc(c.notes)}</div>` : ''}
  <div class="row" style="justify-content:space-between"><div class="section">Conoce a (de tu red)</div><button class="btn sm" data-act="addrel" data-id="${c.id}">+ Vínculo</button></div>
  <div class="tags">${knows.map((k) => `<span class="person clickable" data-go="contacto/${k.id}">${av(k, 'sm')}${esc(k.name)}</span>`).join('') || '<span class="small muted">Nadie cargado todavía.</span>'}
  ${sugs.map((s) => { const o = C(s.a === c.id ? s.b : s.a); return `<span class="person clickable" style="border:1px dashed var(--amber);color:var(--amber)" data-go="conectar">+ debería conocer a ${esc(firstName(o.name))}</span>`; }).join('')}</div>
  <div class="section">Historial</div>
  ${hist.length ? `<div class="timeline">${hist.slice(0, 15).map((i) => `<div><div class="small">${esc(i.summary || 'Contacto')}</div><div class="tiny muted">${fmtDate(i.date)}${i.pending ? ' · pendiente: ' + esc(i.pending) : ''}${(i.contactIds || []).length > 1 ? ' · con ' + esc(i.contactIds.filter((x) => x !== c.id).map(cname).join(', ')) : ''}</div></div>`).join('')}</div>` : '<div class="small muted">Sin encuentros registrados.</div>'}
  <div class="col" style="margin-top:20px"><button class="btn primary full" data-act="quicklog" data-id="${c.id}">Registrar contacto hoy</button><button class="btn full" data-go="encuentro/${c.id}">Registrar encuentro con detalle</button></div>`;
  return shell(b, '');
}

function rubroRow(r = {}) { return `<div class="rub-row"><input class="rb-n" list="rubros" placeholder="Rubro" value="${esc(r.name || '')}"><input class="rb-r" placeholder="Rol (ej: inversor)" value="${esc(r.role || '')}"><button type="button" class="icon-btn" style="width:36px;height:44px;border-radius:10px" data-act="rmrub" aria-label="Quitar rubro">${I.x}</button></div>`; }
function vEdit(id) {
  const c = id ? C(id) : { closeness: 2, rubros: [{}] };
  if (!c) return shell(`<div class="empty">No existe.</div>`, '');
  const rubs = (c.rubros && c.rubros.length ? c.rubros : [{}]);
  return shell(`<div class="row" style="justify-content:space-between;margin-bottom:8px"><button class="icon-btn" data-act="back" aria-label="Volver">${I.back}</button><div class="b">${id ? 'Editar contacto' : 'Nuevo contacto'}</div><span style="width:44px"></span></div>
  <form id="fc" data-id="${id || ''}">
  <label for="f-name">Nombre</label><input id="f-name" required value="${esc(c.name || '')}">
  <label>Rubros (el primero es el principal)</label><div id="rubs">${rubs.map(rubroRow).join('')}</div><button type="button" class="btn sm" data-act="addrub">+ Rubro</button>
  <datalist id="rubros">${rubroStats().map(([n]) => `<option value="${esc(n)}">`).join('')}</datalist>
  <label>Cuán bien lo conocés</label><div class="seg" id="f-close">${CLOSE.map((l, i) => `<button type="button" class="${(c.closeness || 2) === i + 1 ? 'on' : ''}" data-act="pickclose" data-v="${i + 1}">${l}</button>`).join('')}</div>
  <label for="f-help">Puede ayudar con (separá con comas)</label><input id="f-help" placeholder="capital, bancos, médicos del club" value="${esc(c.canHelp || '')}">
  <label for="f-int">Le interesa</label><input id="f-int" placeholder="vinos naturales, pádel, deals gastro" value="${esc(c.interests || '')}">
  <label for="f-cad">Cada cuántos días querés hablar (vacío = según cercanía)</label><input id="f-cad" type="number" inputmode="numeric" min="1" value="${esc(c.cadence || '')}">
  <label for="f-phone">Teléfono (opcional, para WhatsApp)</label><input id="f-phone" inputmode="tel" value="${esc(c.phone || '')}">
  <label for="f-notes">Notas</label><textarea id="f-notes">${esc(c.notes || '')}</textarea>
  <div class="col" style="margin-top:16px"><button class="btn primary full" type="submit">Guardar</button>${id ? `<button type="button" class="btn danger full" data-act="delcontact" data-id="${id}">Borrar contacto</button>` : ''}</div>
  </form>`, 'form');
}

function vEncuentro(preId) {
  const p = S.parsed;
  let b = `<div class="row" style="justify-content:space-between;margin-bottom:8px"><button class="icon-btn" data-act="back" aria-label="Volver">${I.back}</button><div class="b">Registrar encuentro</div><span style="width:44px"></span></div>`;
  if (S.ai) {
    b += `<div class="card col"><div class="small muted">Contá qué pasó, como un audio: con quién estuviste, de qué hablaron, qué quedó pendiente, qué necesita cada uno.</div>
    <textarea id="voice" placeholder="Ej: Almorcé con Esteban y Paula. Esteban busca un pediatra para su hija. Paula tiene un local libre en Núñez…">${esc(S.voiceText || '')}</textarea>
    <div class="row"><button class="btn mic" id="micbtn" data-act="mic">${I.mic}<span>Dictar</span></button><button class="btn primary grow" data-act="parse">Procesar con Claude</button></div></div>`;
    if (p) b += parsedPreview(p);
  }
  b += `<div class="section">${S.ai ? 'O cargalo a mano' : 'Cargalo a mano'}</div>
  <form id="fe" class="card"><label for="e-date">Fecha</label><input id="e-date" type="date" value="${today()}">
  <label for="e-filter">Con quién</label><input id="e-filter" placeholder="Filtrar…"><div class="list-check" id="e-list">${S.data.contacts.slice().sort((a, b) => a.name.localeCompare(b.name)).map((c) => `<label class="check" data-name="${esc(norm(c.name))}"><input type="checkbox" value="${c.id}" ${c.id === preId ? 'checked' : ''}>${esc(c.name)}</label>`).join('') || '<div class="small muted" style="padding:8px 0">Primero cargá contactos.</div>'}</div>
  <label class="check"><input type="checkbox" id="e-know" checked>Si había varios: se conocen entre sí</label>
  <label for="e-sum">De qué hablaron</label><textarea id="e-sum"></textarea>
  <label for="e-pend">Qué quedó pendiente</label><input id="e-pend">
  <button class="btn primary full" style="margin-top:14px" type="submit">Guardar encuentro</button></form>`;
  setTimeout(() => { const f = document.getElementById('e-filter'); if (f) f.addEventListener('input', () => { const t = norm(f.value); document.querySelectorAll('#e-list .check').forEach((l) => l.classList.toggle('hidden', !!t && !l.dataset.name.includes(t))); }); });
  return shell(b, 'form');
}

function parsedPreview(p) {
  return `<div class="card col" id="pv"><div class="b">Esto entendí — revisá y guardá</div>
  <label for="p-date">Fecha</label><input id="p-date" type="date" value="${esc(p.date || today())}">
  <label for="p-sum">Resumen</label><textarea id="p-sum" style="min-height:60px">${esc(p.summary || '')}</textarea>
  <label for="p-pend">Pendiente</label><input id="p-pend" value="${esc(p.pending || '')}">
  ${(p.existingIds || []).filter(C).length ? `<label>Contactos de tu red</label>${p.existingIds.filter(C).map((id) => `<label class="check"><input type="checkbox" class="p-ex" value="${id}" checked>${esc(cname(id))}</label>`).join('')}` : ''}
  ${(p.newContacts || []).length ? `<label>Contactos nuevos</label>${p.newContacts.map((n, i) => `<label class="check"><input type="checkbox" class="p-new" value="${i}" checked><span>${esc(n.name)}<span class="tiny muted"> ${esc((n.rubros || []).map((r) => r.name + (r.role ? ' (' + r.role + ')' : '')).join(', '))}${n.canHelp ? ' · ayuda con ' + esc(n.canHelp) : ''}${n.interests ? ' · le interesa ' + esc(n.interests) : ''}</span></span></label>`).join('')}` : ''}
  ${(p.updates || []).filter((u) => C(u.id) && (u.canHelp || u.interests)).length ? `<label>Datos nuevos de contactos</label>${p.updates.filter((u) => C(u.id) && (u.canHelp || u.interests)).map((u, i) => `<label class="check"><input type="checkbox" class="p-up" value="${i}" checked><span>${esc(cname(u.id))}<span class="tiny muted">${u.canHelp ? ' · ayuda con ' + esc(u.canHelp) : ''}${u.interests ? ' · le interesa ' + esc(u.interests) : ''}</span></span></label>`).join('')}` : ''}
  ${(p.requests || []).length ? `<label>Pedidos</label>${p.requests.map((r, i) => `<label class="check"><input type="checkbox" class="p-req" value="${i}" checked><span>${esc(r.fromId ? cname(r.fromId) : r.fromNewName || 'Vos')}: ${esc(r.need)}</span></label>`).join('')}` : ''}
  ${(p.ideas || []).length ? `<label>Ideas</label>${p.ideas.map((x, i) => `<label class="check"><input type="checkbox" class="p-idea" value="${i}" checked><span>${esc(x.title)}<span class="tiny muted"> · falta: ${esc((x.needs || []).join(', '))}</span></span></label>`).join('')}` : ''}
  <label class="check"><input type="checkbox" id="p-know" ${p.togetherKnow ? 'checked' : ''}>Se conocen entre sí</label>
  <div class="row"><button class="btn grow" data-act="parsecancel">Descartar</button><button class="btn primary grow" data-act="parsesave">Guardar todo</button></div></div>`;
}

function renderLogin() {
  $app.innerHTML = `<div class="login"><div class="eyebrow">Red</div><h1>Entrar</h1><p class="sub">Tu red de contactos para conectar gente.</p><form id="flogin"><input id="pw" type="password" placeholder="Contraseña" autocomplete="current-password" autofocus><button class="btn primary full" style="margin-top:12px">Entrar</button></form></div>`;
}

// ---------------- sheets ----------------
function openSheet(html) { $sheet.innerHTML = `<div class="panel">${html}</div>`; $sheet.classList.remove('hidden'); }
function closeSheet() { $sheet.classList.add('hidden'); $sheet.innerHTML = ''; }
$sheet.addEventListener('click', (e) => { if (e.target === $sheet) closeSheet(); });
const contactOptions = (sel, excl) => S.data.contacts.filter((c) => c.id !== excl).sort((a, b) => a.name.localeCompare(b.name)).map((c) => `<option value="${c.id}" ${+sel === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('');

function sheetFab() {
  openSheet(`<h2>Agregar</h2><div class="col"><button class="btn primary full" data-act="s-newcontact">Nuevo contacto</button><button class="btn full" data-act="s-encuentro">Registrar encuentro${S.ai ? ' (con voz)' : ''}</button><button class="btn full" data-act="newreq">Nuevo pedido</button><button class="btn full" data-act="newidea">Nueva idea</button><button class="btn full" data-act="close">Cancelar</button></div>`);
}
function sheetReq() {
  openSheet(`<h2>Nuevo pedido</h2><form id="freq"><label for="r-from">¿Quién lo necesita?</label><select id="r-from"><option value="">Vos</option>${contactOptions()}</select>
  <label for="r-need">¿Qué necesita?</label><input id="r-need" required placeholder="pediatra en Núñez, contador que sepa cripto…">
  <div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">Cancelar</button><button class="btn primary grow">Guardar</button></div></form>`);
}
function sheetIdea(id) {
  const i = id ? S.data.ideas.find((x) => x.id === id) : { needs: [] };
  openSheet(`<h2>${id ? 'Editar idea' : 'Nueva idea'}</h2><form id="fidea" data-id="${id || ''}"><label for="i-t">Idea</label><input id="i-t" required value="${esc(i.title || '')}" placeholder="Omakase de 13 cubiertos">
  <label for="i-needs">Qué hace falta (separado por comas)</label><input id="i-needs" value="${esc((i.needs || []).map((n) => n.label).join(', '))}" placeholder="inversor, arquitecto, proveedor de pescado">
  <label for="i-from">¿Te la pasó alguien?</label><select id="i-from"><option value="">Es mía</option>${contactOptions(i.fromId)}</select>
  <label for="i-notes">Notas</label><textarea id="i-notes" style="min-height:60px">${esc(i.notes || '')}</textarea>
  <div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">Cancelar</button><button class="btn primary grow">Guardar</button></div></form>`);
}
function sheetRel(id) {
  openSheet(`<h2>¿A quién conoce ${esc(firstName(cname(id)))}?</h2><form id="frel" data-id="${id}"><select id="rel-b">${contactOptions(null, id)}</select>
  <div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">Cancelar</button><button class="btn primary grow">Agregar vínculo</button></div></form>`);
}
function sheetIntro(d) {
  const a = C(+d.a), b = C(+d.b);
  const msg = (x, y) => `Hola ${firstName(x.name)}! Te quiero presentar a ${y.name}${d.why ? ` (${d.why.replace(/\.$/, '')})` : ''}. Creo que les puede servir conocerse. ¿Te parece si los conecto?`;
  const wa = (c, text) => c.phone ? `https://wa.me/${c.phone.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;
  openSheet(`<h2>${esc(a.name)} × ${esc(b.name)}</h2><p class="sub">Doble opt-in: primero preguntale a cada uno si quiere.</p>
  <div class="col"><a class="btn full" target="_blank" rel="noopener" href="${wa(a, msg(a, b))}">Preguntarle a ${esc(firstName(a.name))} por WhatsApp</a><a class="btn full" target="_blank" rel="noopener" href="${wa(b, msg(b, a))}">Preguntarle a ${esc(firstName(b.name))} por WhatsApp</a>
  <button class="btn primary full" data-act="introsave" data-a="${a.id}" data-b="${b.id}" data-t="${esc(d.t)}" data-why="${esc(d.why || '')}" data-req="${esc(d.req || '')}">Marcar intro como hecha</button><button class="btn full" data-act="close">Cancelar</button></div>`);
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

// ---------------- acciones ----------------
async function ensureRelation(a, b, source) {
  if (!a || !b || a === b) return;
  if (S.data.relations.some((r) => (r.a === a && r.b === b) || (r.a === b && r.b === a))) return;
  const r = await save('relation', { a, b, source }); S.data.relations.push(r);
}
function appendText(old, add) { if (!add) return old || ''; if (!old) return add; return norm(old).includes(norm(add)) ? old : old + ', ' + add; }

async function busy(btn, fn) { const t = btn?.innerHTML; if (btn) { btn.disabled = true; btn.innerHTML = '…'; } try { await fn(); } catch (e) { toast(e.message); } finally { if (btn && document.body.contains(btn)) { btn.disabled = false; btn.innerHTML = t; } } }

document.addEventListener('click', async (e) => {
  const g = e.target.closest('[data-go]');
  if (g) { e.preventDefault(); closeSheet(); go(g.dataset.go); return; }
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act, d = el.dataset;
  if (el.tagName === 'BUTTON' && el.type !== 'submit') e.preventDefault();
  switch (a) {
    case 'fab': return sheetFab();
    case 'close': return closeSheet();
    case 'back': return history.length > 1 ? history.back() : go('red');
    case 's-newcontact': closeSheet(); return go('editar/nuevo');
    case 's-encuentro': closeSheet(); return go('encuentro');
    case 'mapf': S.mapFilter = d.v || null; return render();
    case 'connf': S.connFilter = d.v; return render();
    case 'newreq': return sheetReq();
    case 'newidea': return sheetIdea();
    case 'editidea': return sheetIdea(+d.id);
    case 'addrel': return sheetRel(+d.id);
    case 'intro': return sheetIntro(d);
    case 'mic': return toggleMic();
    case 'addrub': document.getElementById('rubs').insertAdjacentHTML('beforeend', rubroRow()); return;
    case 'rmrub': el.closest('.rub-row').remove(); return;
    case 'pickclose': document.querySelectorAll('#f-close button').forEach((b) => b.classList.toggle('on', b === el)); return;
  }
  await busy(el, async () => {
    switch (a) {
      case 'setclose': { const c = C(+d.id); const u = await save('contact', { ...c, closeness: +d.v }); Object.assign(c, u); render(); break; }
      case 'quicklog': { const i = await save('interaction', { date: today(), contactIds: [+d.id], summary: 'Contacto', pending: '' }); S.data.interactions.push(i); toast('Registrado'); render(); break; }
      case 'delcontact': if (!confirm('¿Borrar este contacto y sus vínculos?')) return; await del('contact', +d.id); await reload(); go('red'); break;
      case 'reqdone': { const r = S.data.requests.find((x) => x.id === +d.id); Object.assign(r, await save('request', { ...r, status: 'resuelto' })); render(); break; }
      case 'reqdel': await del('request', +d.id); S.data.requests = S.data.requests.filter((x) => x.id !== +d.id); render(); break;
      case 'delidea': if (!confirm('¿Borrar la idea?')) return; await del('idea', +d.id); S.data.ideas = S.data.ideas.filter((x) => x.id !== +d.id); render(); break;
      case 'dismiss': { const i = await save('intro', { a: +d.a, b: +d.b, type: d.t, date: today(), status: 'descartada' }); S.data.intros.push(i); render(); break; }
      case 'introsave': {
        const i = await save('intro', { a: +d.a, b: +d.b, type: d.t, reason: d.why, date: today(), status: 'hecha' }); S.data.intros.push(i);
        await ensureRelation(+d.a, +d.b, 'intro');
        if (d.req) { const r = S.data.requests.find((x) => x.id === +d.req); if (r) Object.assign(r, await save('request', { ...r, status: 'resuelto', resolvedBy: +d.b })); }
        closeSheet(); toast('Intro registrada'); render(); break;
      }
      case 'introst': { const i = S.data.intros.find((x) => x.id === +d.id); Object.assign(i, await save('intro', { ...i, status: d.v })); render(); break; }
      case 'ask': {
        const q = document.getElementById('ask').value.trim(); if (!q) return;
        const r = await api('POST', '/api/ai/ask', { question: q }); S.askAnswer = r.answer; render(); setTimeout(() => { const t = document.getElementById('ask'); if (t) { t.value = q; t.scrollIntoView({ block: 'center' }); } }); break;
      }
      case 'parse': {
        const t = document.getElementById('voice').value.trim(); if (!t) return toast('Escribí o dictá algo primero');
        S.voiceText = t; S.parsed = await api('POST', '/api/ai/parse', { text: t }); render(); setTimeout(() => document.getElementById('pv')?.scrollIntoView()); break;
      }
      case 'parsecancel': S.parsed = null; render(); break;
      case 'parsesave': await saveParsed(); break;
    }
  });
});

async function saveParsed() {
  const p = S.parsed; const q = (s) => [...document.querySelectorAll(s)].filter((x) => x.checked).map((x) => +x.value);
  const ids = q('.p-ex');
  const newMap = {};
  for (const i of q('.p-new')) {
    const n = p.newContacts[i];
    const c = await save('contact', { name: n.name, rubros: (n.rubros || []).filter((r) => r.name), closeness: Math.min(5, Math.max(1, +n.closeness || 2)), canHelp: n.canHelp || '', interests: n.interests || '' });
    S.data.contacts.push(c); ids.push(c.id); newMap[norm(n.name)] = c.id;
  }
  for (const i of q('.p-up')) {
    const u = p.updates.filter((x) => C(x.id) && (x.canHelp || x.interests))[i]; const c = C(u.id);
    Object.assign(c, await save('contact', { ...c, canHelp: appendText(c.canHelp, u.canHelp), interests: appendText(c.interests, u.interests) }));
  }
  const inter = await save('interaction', { date: document.getElementById('p-date').value || today(), contactIds: ids, summary: document.getElementById('p-sum').value, pending: document.getElementById('p-pend').value, source: 'voz' });
  S.data.interactions.push(inter);
  if (document.getElementById('p-know').checked) for (let x = 0; x < ids.length; x++) for (let y = x + 1; y < ids.length; y++) await ensureRelation(ids[x], ids[y], 'encuentro');
  for (const i of q('.p-req')) {
    const r = p.requests[i]; const fromId = r.fromId && C(r.fromId) ? r.fromId : (r.fromNewName ? newMap[norm(r.fromNewName)] || null : null);
    S.data.requests.push(await save('request', { fromId, need: r.need, status: 'abierto', date: today() }));
  }
  for (const i of q('.p-idea')) { const x = p.ideas[i]; S.data.ideas.push(await save('idea', { title: x.title, needs: (x.needs || []).map((l) => ({ label: l })), fromId: null })); }
  S.parsed = null; S.voiceText = ''; toast('Guardado'); go('red');
}

document.addEventListener('submit', async (e) => {
  e.preventDefault(); const f = e.target; const btn = f.querySelector('button[type=submit]') || f.querySelector('button:not([type=button])');
  await busy(btn, async () => {
    if (f.id === 'flogin') { await api('POST', '/api/login', { password: document.getElementById('pw').value }); await boot(); return; }
    if (f.id === 'fc') {
      const id = +f.dataset.id || null; const old = id ? C(id) : {};
      const rubros = [...document.querySelectorAll('#rubs .rub-row')].map((r) => ({ name: r.querySelector('.rb-n').value.trim(), role: r.querySelector('.rb-r').value.trim() })).filter((r) => r.name);
      const on = document.querySelector('#f-close button.on');
      const obj = { ...old, id: id || undefined, name: document.getElementById('f-name').value.trim(), rubros, closeness: on ? +on.dataset.v : 2, canHelp: document.getElementById('f-help').value.trim(), interests: document.getElementById('f-int').value.trim(), cadence: +document.getElementById('f-cad').value || null, phone: document.getElementById('f-phone').value.trim(), notes: document.getElementById('f-notes').value.trim() };
      const r = await save('contact', obj);
      if (id) Object.assign(old, r); else S.data.contacts.push(r);
      toast('Guardado'); history.replaceState(null, '', '#/contacto/' + r.id); render(); return;
    }
    if (f.id === 'fe') {
      const ids = [...document.querySelectorAll('#e-list input:checked')].map((x) => +x.value);
      if (!ids.length) { toast('Elegí al menos una persona'); return; }
      S.data.interactions.push(await save('interaction', { date: document.getElementById('e-date').value || today(), contactIds: ids, summary: document.getElementById('e-sum').value.trim(), pending: document.getElementById('e-pend').value.trim() }));
      if (document.getElementById('e-know').checked) for (let x = 0; x < ids.length; x++) for (let y = x + 1; y < ids.length; y++) await ensureRelation(ids[x], ids[y], 'encuentro');
      toast('Encuentro guardado'); go(ids.length === 1 ? 'contacto/' + ids[0] : 'red'); return;
    }
    if (f.id === 'freq') { S.data.requests.push(await save('request', { fromId: +document.getElementById('r-from').value || null, need: document.getElementById('r-need').value.trim(), status: 'abierto', date: today() })); closeSheet(); S.connFilter = 'todas'; go('conectar'); render(); return; }
    if (f.id === 'fidea') {
      const id = +f.dataset.id || null; const old = id ? S.data.ideas.find((x) => x.id === id) : {};
      const oldNeeds = new Map((old.needs || []).map((n) => [norm(n.label), n]));
      const needs = document.getElementById('i-needs').value.split(',').map((s) => s.trim()).filter(Boolean).map((l) => oldNeeds.get(norm(l)) || { label: l });
      const r = await save('idea', { ...old, id: id || undefined, title: document.getElementById('i-t').value.trim(), needs, fromId: +document.getElementById('i-from').value || null, notes: document.getElementById('i-notes').value.trim() });
      if (id) Object.assign(old, r); else S.data.ideas.push(r);
      closeSheet(); go('ideas'); render(); return;
    }
    if (f.id === 'frel') { await ensureRelation(+f.dataset.id, +document.getElementById('rel-b').value, 'manual'); closeSheet(); render(); return; }
  });
});

// ---------------- boot ----------------
async function boot() {
  const me = await fetch('/api/me').then((r) => r.json()).catch(() => ({}));
  if (!me.authed) return renderLogin();
  S.ai = !!me.ai;
  await reload();
  render();
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
boot();
})();
