/* Red — invitados, red extendida y administración. Usa lo que define app.js (S, K, api, esc, openSheet…). */
const { S, K, C, cname, vig, startCostOf, norm, api, toast, openSheet, closeSheet, render, go, header, shell, firstName, fmtDate, CLOSE, rubrosOf, extRubro, route, daysSince, initials, esc, reload, IDB, cpick, cpVal, peerTitle, peerSub, peerDesc } = window.RedApp;
const MEMBER_COLORS = ['var(--amber)', 'var(--teal)', 'var(--violet)', 'var(--pink)', 'var(--green)', 'var(--frost)', 'var(--red)', 'var(--t-ok)'];
const members = () => S.data.members || [];
const isOwner = () => !S.me || S.me.admin !== false; // quien administra esta Red (el resto son invitados)
const memberColor = (m) => MEMBER_COLORS[Math.max(0, members().indexOf(m)) % MEMBER_COLORS.length];
const memberById = (uid) => members().find((m) => m.member === +uid);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// Qué tan vigente está tu vínculo con el invitado (solo lo sabe quien administra, que lo tiene como contacto).
// Es un dato tuyo: no viaja a nadie ni dice nada del vínculo del invitado con su gente.
const memberLink = (m) => (m && m.contactId && C(m.contactId) ? vig(C(m.contactId)).link : null);
// Cuánto cuesta llegar a alguien por un invitado, en las mismas unidades que el camino más cálido de tu red
// (K.warmPath): vos → invitado como cualquier primer paso (6 - cercanía, más la vigencia y lo que cuesta pedirle:
// favores que le debés, intros recientes) e invitado → persona (6 - cuán bien la conoce, más si están en contacto: vg;
// sin dato cuenta como "sin registro"). Si el invitado no tiene ficha en tu red, el primer paso vale como un conocido.
const NO_CARD = 3;
const memberCost = (m) => { const c = m && m.contactId && C(m.contactId); return c ? 6 - (c.closeness || 2) + startCostOf(c) : NO_CARD; };
const viaCost = (v) => memberCost(v.m) + 6 - (v.cl || 2) + K.vigenciaCost(v.vg);
const bestVia = (e) => e.via.map((v, i) => [v, viaCost(v), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2])[0][0];
const VG_SHOWN = new Set(['vigente', 'tibia', 'vieja']);
const SHARED_FIELDS = __('empresa, rubro, qué ofrece, ciudad y cuán bien la conoce'); // el nombre no: solo si el invitado lo prende

// ---------- índice de las redes extendidas ----------
// Una entrada por persona (si dos invitados conocen a la misma, es una sola), con por quién llegás, si ya está en tu red
// y por qué te puede interesar: calza con un pedido abierto, con una idea, con lo que busca alguien cercano, cubre un
// rubro que no tenés o la conocen varios.
function extIndex() {
  // S.ver cambia con cada cambio en los datos (editar lo que busca alguien, su rubro…), no solo cuando cambia cuántos hay
  const key = [S.ver || 0, S.data.membersKey || members().length, S.peerIdx?.key || '', S.data.requests.map((r) => r.id + (r.status || '') + String(r.need || '').length).join(','), S.data.ideas.map((i) => i.id + ':' + (i.needs || []).length).join(','), S.data.contacts.length, S.data.interactions.length].join('|');
  if (S.extIdx?.key === key && S.extIdx.src === S.data.members) return S.extIdx; // si llegó otra copia de las redes, se rearma
  const byG = new Map(); const list = []; S.extP = null; // el índice cambió: lo elegido en el mapa ya no vale
  members().forEach((m) => (m.people || []).forEach((p, i) => {
    let e = p.g != null ? byG.get(p.g) : null; // g: la misma persona en la red de varios invitados (lo cruza el servidor)
    if (!e) { e = { n: p.n || '', co: p.co || '', r: p.r || '', ro: p.ro || '', o: p.o || '', ci: p.ci || '', cl: 0, via: [], mine: null, pct: 0, maybe: null, seed: [], ks: [], why: [], score: 0 }; list.push(e); }
    if (p.g != null) byG.set(p.g, e);
    if (!e.via.some((v) => v.m === m)) e.via.push({ m, cl: p.cl || 2, vg: p.vg || null, k: p.k || null }); // vg: si el invitado está en contacto con esa persona (si lo aceptó); k: su clave para pedirle la intro
    e.cl = Math.max(e.cl, p.cl || 2);
    ['n', 'co', 'r', 'ro', 'o', 'ci'].forEach((f) => { if (!e[f] && p[f]) e[f] = p[f]; });
    const mine = p.m || S.peerIdx?.mineOf?.get(m.id + ':' + i); if (mine && C(mine)) { e.mine = mine; if (p.c) e.pct = Math.max(e.pct, p.c); else e.sure = true; } // sin c: lo confirma un teléfono, un mail o vos
    // k: la clave de esa persona para contestar "es la misma / no es"; pm + c: se parece a un contacto tuyo (c: % de certeza);
    // s: tu invitado la sumó porque vos marcaste que la conoce
    if (p.k) e.ks.push(p.k);
    if (p.pm && C(p.pm) && (!e.maybe || p.c > e.maybe.pct)) e.maybe = { id: p.pm, pct: p.c || 0 };
    if (p.s && !e.seed.includes(m)) e.seed.push(m);
  }));
  list.forEach((e) => { if (e.mine) e.maybe = null; if (e.sure) e.pct = 0; e.rx = [...new Set(String(e.r).split(',').map((x) => extRubro(x.trim())).filter(Boolean))].join(', '); }); // rx: sus rubros en tus palabras, para buscar
  const fresh = list.filter((e) => !e.mine);
  const short = (t) => (String(t).length > 60 ? String(t).slice(0, 58) + '…' : String(t));
  const tag = (text, why, kind, w, max = 6) => K.peerMatches(fresh, text || '').slice(0, max).forEach((e, i) => { if (e.why.some((x) => x.text === why)) return; e.why.push({ kind, text: why }); e.score += Math.max(0.5, w - i * 0.3); });
  S.data.requests.filter((r) => r.status !== 'resuelto').slice(0, 40).forEach((r) => tag(r.need, `${r.fromId && C(r.fromId) ? __('Por el pedido de ') + firstName(cname(r.fromId)) : __('Por tu pedido')}: ${short(r.need)}`, 'pedido', 5));
  S.data.ideas.forEach((i) => (i.needs || []).filter((n) => n && n.label && !n.contactId).forEach((n) => tag(n.label, __('Por tu idea «{0}»: {1}', short(i.title), short(n.label)), 'pedido', 4)));
  S.data.contacts.filter((c) => !c.private && (c.closeness || 2) >= 3 && String(c.seeks || '').trim()).slice(0, 80).forEach((c) => tag(c.seeks, __('{0} busca: {1}', firstName(c.name), short(c.seeks)), 'pedido', 2.5, 3));
  // un rubro es un hueco si no tenés a nadie de ese rubro ni de uno equivalente ("abogado" en su red y tu "Legal" son el mismo)
  const myRubros = [...new Set(S.data.contacts.flatMap((c) => rubrosOf(c).map((r) => String(r.name || '').trim())).filter(Boolean))];
  fresh.forEach((e) => {
    const gap = String(e.r).split(',').map((x) => x.trim()).filter(Boolean).find((x) => isGap(x, myRubros));
    if (gap) { e.why.push({ kind: 'hueco', text: __('{0}: no tenés a nadie de ese rubro', gap) }); e.score += 2; }
    if (e.via.length > 1) { e.why.push({ kind: 'varios', text: __('La conocen {0}', e.via.map((v) => firstName(v.m.from)).join(' y ')) }); e.score += 3; }
    e.score += Math.max(0, 12 - Math.min(...e.via.map(viaCost))) / 6; // cuanto más barato llegar, más interesa
  });
  list.forEach((e) => e.why.sort((a, b) => (a.kind === 'pedido' ? 0 : 1) - (b.kind === 'pedido' ? 0 : 1)));
  S.extIdx = { key, list, fresh, src: S.data.members };
  return S.extIdx;
}
const EXT_CHIPS = [['todos', __('Interesantes')], ['pedido', __('Para tus pedidos')], ['hueco', __('Huecos de tu red')], ['varios', __('Los conocen 2 o más')], ['quizas', __('Puede que ya conozcas')], ['comun', __('Ya están en tu red')]];
function extResults(q, chip, uid) {
  let L = extIndex().list;
  if (uid) L = L.filter((e) => e.via.some((v) => v.m.member === +uid));
  L = chip === 'comun' ? L.filter((e) => e.mine) : L.filter((e) => !e.mine);
  if (chip === 'varios') L = L.filter((e) => e.via.length > 1);
  else if (chip === 'quizas') L = L.filter((e) => e.maybe);
  else if (chip === 'pedido' || chip === 'hueco') L = L.filter((e) => e.why.some((w) => w.kind === chip));
  if (String(q || '').trim()) return K.peerMatches(L, q);
  return L.slice().sort((a, b) => b.score - a.score || peerTitle(a).localeCompare(peerTitle(b)));
}
// Si ya está en tu red (y con qué certeza, cuando salió del nombre y no de un teléfono o mail) o si se parece a alguien tuyo
function sameLine(e) {
  const ks = esc(e.ks.join(','));
  const no = `<button class="btn sm" data-act="xsame" data-ks="${ks}" data-id="0">${__('No es')}</button>`;
  if (e.mine) {
    const who = `<b>${esc(cname(e.mine))}</b>`;
    if (e.seed.length) return `<div class="tiny" style="color:var(--teal)">${__('Ya está en tu red: {0}. {1} la {2?sumaron:sumó} porque marcaste que se conocen.', who, esc(e.seed.map((m) => firstName(m.from)).join(', ')), e.seed.length > 1 ? 's' : '')}</div>`;
    if (!e.pct) return `<div class="tiny" style="color:var(--teal)">${__('Ya está en tu red: {0}', who)}</div>`;
    return `<div class="tiny" style="color:var(--teal)">${__('Ya está en tu red: {0} · {1}% de certeza, por el nombre', who, e.pct)}</div><div class="row" style="gap:6px;margin-top:4px">${no}</div>`;
  }
  if (e.maybe) return `<div class="tiny" style="color:var(--amber)">${__('Puede que ya la conozcas: se parece a {0} · {1}% de certeza', `<b>${esc(cname(e.maybe.id))}</b>`, e.maybe.pct)}</div>
    <div class="row" style="gap:6px;margin-top:4px"><button class="btn sm" data-act="xsame" data-ks="${ks}" data-id="${e.maybe.id}">${__('Es la misma')}</button>${no}</div>`;
  return '';
}
// En qué está el pedido de intro que hiciste por esta persona (el último), si hay uno
const askOf = (e) => (S.data.extAsks?.mine || []).filter((a) => e.ks.includes(a.k)).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] || null;
function askLine(a) {
  if (!a) return '';
  const t = { pendiente: __('Se lo pediste a {0}: falta que conteste.', esc(firstName(a.to))), aceptada: __('{0} aceptó: le está preguntando a la persona.', esc(firstName(a.to))),
    hecha: __('{0} te presentó a {1}.', esc(firstName(a.to)), `<b>${esc(a.revealed)}</b>`), rechazada: esc(a.why || __('No se hizo.')), vencida: esc(a.why || __('Venció.')) }[a.state];
  return t ? `<div class="tiny" style="color:${a.state === 'hecha' ? 'var(--green)' : 'var(--amber)'}">${t}</div>` : '';
}
function extRow(e) {
  const best = bestVia(e); const bl = memberLink(best.m); const ask = askOf(e);
  const k = extIndex().list.indexOf(e);
  return `<div class="card row" style="align-items:flex-start"><div class="grow small" style="min-width:0"><b>${esc(peerTitle(e))}</b>
    <div class="tiny muted">${esc(peerSub(e) || (e.n ? __('Sin datos de a qué se dedica') : e.ro || e.r || e.co ? '' : __('Sin datos de a qué se dedica')))}</div>
    <div class="tiny" style="color:var(--tx2)">${e.via.map((v) => `<span aria-hidden="true" style="color:${memberColor(v.m)}">●</span> ${__('Vía {0} · {1}{2}', esc(firstName(v.m.from)), esc(CLOSE[(v.cl || 2) - 1].toLowerCase()), VG_SHOWN.has(v.vg) ? ' · ' + esc(K.VIG_LINK_LABEL[v.vg]) : '')}`).join(' &nbsp; ')}</div>
    ${bl === 'tibia' || bl === 'vieja' ? `<div class="tiny muted">${__('Con {0}: {1}', esc(firstName(best.m.from)), esc(K.VIG_LINK_LABEL[bl]))}</div>` : ''}
    ${e.why.slice(0, 2).map((w) => `<div class="tiny" style="color:var(--teal)">${esc(w.text)}</div>`).join('')}
    ${e.o ? `<div class="tiny muted">${__('Ofrece: {0}', esc(e.o))}</div>` : ''}
    ${sameLine(e)}${askLine(ask)}</div>
    ${e.mine ? `<button class="btn sm" data-go="contacto/${e.mine}">${__('Ver ficha')}</button>` : ask && ['pendiente', 'aceptada'].includes(ask.state) ? `<span class="tag">${__('Pedida')}</span>` : `<button class="btn sm" data-act="peerask" data-peer="${best.m.id}" data-n="${esc(peerDesc(e))}"${e.n ? '' : ' data-anon="1"'} data-k="${k}" data-pk="${esc(best.k || '')}">${__('Pedir intro')}</button>`}</div>`;
}
function drawExt() {
  const box = document.getElementById('xres'); if (!box) return;
  const L = extResults(S.extQ, S.extChip || 'todos', S.extMem);
  const cnt = document.getElementById('xcount');
  if (cnt) cnt.textContent = String(S.extQ || '').trim() ? plural(L.length, __('resultado'), __('resultados')) : plural(L.length, __('persona'), __('personas'));
  box.innerHTML = L.length ? L.slice(0, 60).map(extRow).join('') + (L.length > 60 ? `<div class="tiny muted" style="text-align:center;padding:8px">${__('Y {0} más: afiná la búsqueda para verlas.', L.length - 60)}</div>` : '')
    : `<div class="card small muted" style="line-height:1.45">${__('Nadie en esas redes coincide. Probá con un rubro, un rol, una empresa o una ciudad.')}</div>`;
}
const extTabs = (on) => `<div class="seg" style="grid-template-columns:repeat(2,1fr);margin-bottom:12px"><button class="${on === 'mapa' ? 'on' : ''}" data-go="extendida"${on === 'mapa' ? ' aria-current="page"' : ''}>${__('Mapa')}</button><button class="${on === 'buscar' ? 'on' : ''}" data-go="extendida/buscar"${on === 'buscar' ? ' aria-current="page"' : ''}>${__('Buscar')}</button></div>`;
const extNote = () => `<div class="tiny muted" style="margin-top:10px;line-height:1.45">${__('De cada persona ves {0}{1}. Nunca teléfonos, mails, notas ni contactos privados: para llegar, se lo pedís a quien la conoce.', SHARED_FIELDS.replace('la conoce', __('la conoce quien te la comparte')), isOwner() ? __('; el nombre, solo si ese invitado eligió mostrártelo') : __(', sin nombres'))}</div>`;

// ---------- pantallas ----------
function vExt(id, sub) {
  const ms = members();
  if (!ms.length) return shell(header(__('Red extendida')) + `<div class="card small" style="line-height:1.5">${isOwner() ? __('Todavía no invitaste a nadie. Cuando alguien que invites cree su cuenta, acá vas a ver su red: a quiénes llegás a través de esa persona.') : __('Acá vas a ver las redes de otros invitados si quien administra esta Red lo habilita.')}</div>${isOwner() ? `<button class="btn primary full" data-go="admin">${__('Invitar a alguien')}</button>` : ''}`, 'form');
  if (id && /^\d+$/.test(id)) return vExtMember(+id);
  return id === 'buscar' ? vExtSearch() : vExtMap();
}
function vExtSearch() {
  const chip = S.extChip || 'todos'; const ms = members();
  setTimeout(() => { const q = document.getElementById('xq'); if (!q) return; q.addEventListener('input', () => { S.extQ = q.value; drawExt(); }); drawExt(); if (matchMedia('(pointer:fine)').matches) q.focus(); });
  return shell(header(__('Red extendida')) + extTabs('buscar') + `
  <input id="xq" type="search" placeholder="${__('Ej: abogada societaria, vinos en Mendoza, una empresa…')}" value="${esc(S.extQ || '')}" aria-label="${__('Buscar en las redes de tus invitados')}">
  <div class="chips" style="margin-top:8px">${EXT_CHIPS.map(([k, l]) => `<button class="chip ${chip === k ? 'on' : ''}" data-act="xchip" data-v="${k}" aria-pressed="${chip === k}">${l}</button>`).join('')}</div>
  ${ms.length > 1 ? `<div class="chips"><button class="chip ${!S.extMem ? 'on' : ''}" data-act="xmem" data-v="" aria-pressed="${!S.extMem}">${__('Todas las redes')}</button>${ms.map((m) => `<button class="chip ${S.extMem === m.member ? 'on' : ''}" data-act="xmem" data-v="${m.member}" aria-pressed="${S.extMem === m.member}"><span aria-hidden="true" style="color:${memberColor(m)}">●</span>${esc(firstName(m.from))}</button>`).join('')}</div>` : ''}
  <div class="count" id="xcount"></div><div id="xres"></div>${extNote()}`, 'form');
}
function extMapSvg() {
  const ms = members(); const idx = extIndex(); const n = ms.length; const cx = 200, cy = 200, RM = n > 6 ? 96 : 80; const sel = S.extSel;
  const rows = [130, 150, 170, 188]; const cap = Math.max(8, Math.min(36, Math.floor(150 / n)));
  const span = n === 1 ? Math.PI * 1.7 : Math.min((2 * Math.PI / n) * 0.88, Math.PI * 0.95);
  const P = (a, r) => [(cx + r * Math.cos(a)).toFixed(1), (cy + r * Math.sin(a)).toFixed(1)];
  const pos = new Map(ms.map((m, i) => [m, -Math.PI / 2 + (i * 2 * Math.PI) / n]));
  let edges = '', dots = '', nodes = '', more = '';
  ms.forEach((m) => {
    const a0 = pos.get(m), col = memberColor(m), dim = sel && sel !== m.member; const [mx, my] = P(a0, RM);
    edges += `<line x1="${cx}" y1="${cy}" x2="${mx}" y2="${my}" stroke="var(--map-edge)" stroke-width="1.2" opacity="${dim ? 0.3 : 0.9}"/>`;
    const all = idx.list.filter((e) => e.via[0].m === m).sort((a, b) => b.score - a.score || b.cl - a.cl); const ppl = all.slice(0, cap);
    ppl.forEach((e, k) => {
      const [x, y] = P(a0 + ((k + 0.5) / ppl.length - 0.5) * span, rows[k % rows.length]); const multi = e.via.length > 1;
      const off = dim && !e.via.some((v) => v.m.member === sel);
      edges += `<line x1="${mx}" y1="${my}" x2="${x}" y2="${y}" stroke="${col}" stroke-width="1" opacity="${off ? 0.1 : 0.4}"/>`;
      e.via.slice(1).forEach((v) => { const [ox, oy] = P(pos.get(v.m), RM); edges += `<line x1="${ox}" y1="${oy}" x2="${x}" y2="${y}" stroke="${memberColor(v.m)}" stroke-width="1" opacity="${off ? 0.1 : 0.5}"/>`; });
      dots += `<circle class="clickable" data-act="xperson" data-k="${idx.list.indexOf(e)}" cx="${x}" cy="${y}" r="${multi ? 7 : 4.5}" fill="${e.mine ? col : multi ? 'var(--dim)' : 'var(--bg)'}" stroke="${multi ? 'var(--tx)' : col}" stroke-width="1.8" opacity="${off ? 0.2 : 1}"><title>${esc([peerTitle(e), peerSub(e)].filter(Boolean).join(' · '))}</title></circle>`;
    });
    if (all.length > cap) { const [tx, ty] = P(a0, 198); more += `<text x="${tx}" y="${ty}" text-anchor="middle" dominant-baseline="middle" font-size="10" fill="var(--mut)" opacity="${dim ? 0.4 : 1}">+${all.length - cap}</text>`; }
    const [lx, ly] = P(a0, RM); const up = Math.sin(a0) < 0;
    nodes += `<g class="clickable" data-act="xsel" data-id="${m.member}" role="button" tabindex="0" aria-pressed="${sel === m.member}" aria-label="${__('Ver la red de {0}', esc(m.from))}" opacity="${dim ? 0.5 : 1}"><circle cx="${mx}" cy="${my}" r="22" fill="transparent"/><circle cx="${mx}" cy="${my}" r="17" fill="${col}" stroke="${sel === m.member ? 'var(--tx)' : 'var(--bg)'}" stroke-width="3"/><text x="${mx}" y="${my}" text-anchor="middle" dominant-baseline="central" font-size="13" font-weight="700" fill="#0F1115">${esc(initials(m.from).slice(0, 2))}</text><text x="${lx}" y="${(+ly + (up ? -25 : 33)).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--tx)" stroke="var(--bg)" stroke-width="3" paint-order="stroke">${esc(firstName(m.from))}</text></g>`;
  });
  return `<svg viewBox="0 0 400 400" style="width:100%;max-width:560px;display:block;margin:0 auto" role="group" aria-label="${__('Mapa de redes extendidas: vos en el centro, tus invitados alrededor y la gente de cada uno afuera')}">
    <circle cx="${cx}" cy="${cy}" r="${RM}" fill="none" stroke="var(--line2)" stroke-dasharray="3 4"/><circle cx="${cx}" cy="${cy}" r="192" fill="none" stroke="var(--line)" stroke-dasharray="3 4"/>
    ${edges}${dots}${more}<circle cx="${cx}" cy="${cy}" r="20" fill="var(--tx)"/><text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="central" font-size="11" font-weight="700" fill="var(--on-tx)">${__('Vos')}</text>${nodes}</svg>`;
}
function memberStats(m) {
  const L = extIndex().list.filter((e) => e.via.some((v) => v.m === m));
  return { all: L, total: L.length, common: L.filter((e) => e.mine).length, fresh: L.filter((e) => !e.mine).length, maybe: L.filter((e) => !e.mine && e.maybe).length, seeded: L.filter((e) => e.mine && e.seed.includes(m)) };
}
function vExtMap() {
  const ms = members(); const idx = extIndex(); const m = S.extSel ? memberById(S.extSel) : null; const e = S.extP != null ? idx.list[S.extP] : null;
  let b = header(__('Red extendida')) + extTabs('mapa') + `<div class="small" style="color:var(--tx2);margin-bottom:6px">${__('Llegás a')} <b style="color:var(--tx)">${__('{0}</b> a través de {1}.', plural(idx.fresh.length, __('persona más'), __('personas más')), isOwner() ? plural(ms.length, __('invitado'), __('invitados')) : plural(ms.length, __('red'), __('redes')))}</div>`;
  b += extMapSvg();
  b += `<div class="row tiny muted" style="gap:14px;flex-wrap:wrap;margin:6px 0 12px"><span>${__('● Ya está en tu red')}</span><span>${__('○ Nueva para vos')}</span><span>${__('◉ La conocen dos o más')}</span></div>`;
  if (e) b += `<div class="tiny muted" style="margin-bottom:4px">${__('Elegiste en el mapa')}</div>` + extRow(e);
  if (m) {
    const st = memberStats(m); const groups = rubroGroups(st.all).slice(0, 3).map((g) => g.name).join(', ');
    b += `<div class="card col"><div class="row" style="gap:10px"><div class="av" style="background:${memberColor(m)};color:#0F1115">${esc(initials(m.from))}</div><div class="grow"><div class="b">${esc(m.from)}</div><div class="tiny muted">${__('Usa Red desde el {0}{1}', fmtDate(m.at), m.status === 'paused' ? (' ' + __('· acceso en pausa')) : '')}</div></div></div>
      <div class="statrow" style="grid-template-columns:repeat(3,minmax(0,1fr));margin:0"><div class="card" style="margin:0"><div class="b">${st.total}</div><div class="tiny muted">${__('te comparte')}</div></div><div class="card" style="margin:0"><div class="b">${st.common}</div><div class="tiny muted">${__('en común')}</div></div><div class="card" style="margin:0"><div class="b">${st.fresh}</div><div class="tiny muted">${__('nuevas para vos')}</div></div></div>
      ${groups ? `<div class="small" style="color:var(--tx2)">${__('Te abre: {0}', esc(groups))}</div>` : ''}
      <div class="row"><button class="btn sm primary grow" data-go="extendida/${m.member}">${__('Ver su red')}</button><button class="btn sm grow" data-act="xfind" data-v="${m.member}">${__('Buscar en su red')}</button></div></div>`;
  } else if (!e) b += `<div class="card small muted" style="line-height:1.45">${__('Tocá a {0} para ver a quiénes llegás por esa persona, o un punto para ver quién es.', isOwner() ? __('un invitado') : __('alguien'))}</div>`;
  return shell(b + extNote(), 'form');
}
// ¿Un rubro de la red de otro es un hueco en la tuya? No, si es uno tuyo escrito distinto o del mismo grupo de sinónimos.
const isGap = (x, myRubros) => !extRubro(x) && !myRubros.some((m) => K.sameRubro(x, m));
// Sus grupos por rubro principal, con tus nombres cuando es el mismo rubro ("abogado" se ve como tu "Legal")
function rubroGroups(list) {
  const myRubros = [...new Set(S.data.contacts.flatMap((c) => rubrosOf(c).map((r) => r.name.trim())))]; const by = new Map();
  list.forEach((e) => { const raw = String(e.r).split(',')[0].trim(); const r = raw ? extRubro(raw) || raw : __('Sin rubro'); const k = K.rubKey(r) || r; if (!by.has(k)) by.set(k, { name: r, n: 0, gap: !!raw && isGap(raw, myRubros) }); by.get(k).n++; });
  return [...by.values()].sort((a, b) => b.n - a.n);
}
function vExtMember(uid) {
  const m = memberById(uid); if (!m) return shell(header(__('Red extendida')) + `<div class="empty">${__('Esa red ya no está.')}</div>`, 'form');
  const st = memberStats(m); const groups = rubroGroups(st.all); const top = groups.slice(0, 6); const max = top[0]?.n || 1;
  const good = st.all.filter((e) => !e.mine && e.why.some((w) => w.kind === 'pedido')).sort((a, b) => b.score - a.score).slice(0, 5);
  const common = st.all.filter((e) => e.mine);
  setTimeout(() => { const q = document.getElementById('xmq'); const box = document.getElementById('xmres'); if (!q || !box) return;
    const draw = () => { const L = q.value.trim() ? K.peerMatches(st.all, q.value) : st.all.slice().sort((a, b) => !!a.mine - !!b.mine || b.score - a.score); box.innerHTML = L.slice(0, 80).map(extRow).join('') + (L.length > 80 ? `<div class="tiny muted" style="text-align:center;padding:8px">${__('Y {0} más: escribí para filtrar.', L.length - 80)}</div>` : '') || `<div class="card small muted">${__('Nadie coincide.')}</div>`; };
    q.addEventListener('input', draw); draw(); });
  seedAck(m); // ya viste a quiénes sumó: el aviso de Hoy se va
  const maybe = st.all.filter((e) => !e.mine && e.maybe).sort((a, b) => b.maybe.pct - a.maybe.pct);
  let b = header(__('La red de {0}', esc(firstName(m.from)))) + `<div class="small" style="color:var(--tx2)">${__('{0} · {1} en común · {2} nuevas para vos', plural(st.total, __('persona'), __('personas')), st.common, st.fresh)}</div>`;
  if (m.contactId && C(m.contactId)) b += `<button class="btn sm" style="margin-top:8px" data-go="contacto/${m.contactId}">${__('Ficha de {0}', esc(firstName(m.from)))}</button>`;
  if (top.length) b += `<div class="section">${__('Sus grupos')}</div><div class="card col">${top.map((g) => `<div><div class="row small" style="gap:8px"><span class="grow">${esc(g.name)}</span>${g.gap ? `<span class="tag" style="background:var(--tv-bg);color:var(--tv)">${__('hueco en tu red')}</span>` : ''}<span class="muted">${g.n}</span></div><div style="height:6px;border-radius:3px;background:var(--line);margin-top:4px"><div style="height:6px;border-radius:3px;background:${memberColor(m)};width:${Math.max(4, Math.round((100 * g.n) / max))}%"></div></div></div>`).join('')}</div>`;
  if (good.length) b += `<div class="section">${__('Cubren algo que hoy buscás')}</div>` + good.map(extRow).join('');
  if (m.seedN) b += `<div class="section">${__('Los que marcaste que conoce')}</div><div class="card col"><div class="small" style="line-height:1.45">${__('Le sugerimos {0} de tu red.', plural(m.seedN, __('persona'), __('personas')))} ${st.seeded.length ? __('Sumó a <b>{0}</b>: ya figuran en su red y acá, en común.', st.seeded.length) : __('Todavía no sumó a ninguna.')}</div>
    ${st.seeded.length ? `<div class="tags">${st.seeded.slice(0, 40).map((e) => `<button class="tag clickable" style="border:none" data-go="contacto/${e.mine}">${esc(cname(e.mine))}</button>`).join('')}</div>` : ''}</div>`;
  if (maybe.length) b += `<div class="section">${__('Puede que ya los conozcas · {0}', maybe.length)}</div><div class="tiny muted" style="margin:-4px 0 8px;line-height:1.45">${__('Se parecen a alguien de tu red por el nombre, sin un teléfono o mail que lo confirme. Decí si es la misma persona y no te la vuelvo a ofrecer para una intro.')}</div>` + maybe.slice(0, 8).map(extRow).join('');
  if (common.length) b += `<div class="section">${__('En común · {0}', common.length)}</div><div class="card"><div class="tags">${common.slice(0, 30).map((e) => `<button class="tag clickable" style="border:none" data-go="contacto/${e.mine}">${esc(cname(e.mine))}</button>`).join('')}</div></div>`;
  b += `<div class="section">${__('Toda su red')}</div><input id="xmq" type="search" placeholder="${__('Filtrar por rubro, rol, empresa o ciudad')}" aria-label="${__('Filtrar la red de {0}', esc(m.from))}" style="margin-bottom:8px"><div id="xmres"></div>${extNote()}`;
  return shell(b, 'form');
}

// ---------- lo que aparece en otras pantallas ----------
function extBanner() {
  const ms = members(); if (!ms.length) return '';
  return `<button class="banner" data-go="extendida">${__('Red extendida: llegás a <b>{0}</b> por {1} ›', plural(extIndex().fresh.length, __('persona más'), __('personas más')), isOwner() ? plural(ms.length, __('invitado'), __('invitados')) : plural(ms.length, __('red'), __('redes')))}</button>`;
}
const extSearchLink = () => (members().length ? `<button class="btn sm full" style="margin-bottom:10px" data-go="extendida/buscar">${__('Buscar también en redes extendidas · {0}', plural(extIndex().fresh.length, __('persona'), __('personas')))}</button>` : '');
function extContactCard(c) {
  if (!isOwner()) return c.host ? `<div class="card small" style="margin-top:14px;color:var(--tx2);line-height:1.45">${__('{0} te invitó a Red y ve tu red, sin nombres salvo que vos los muestres ({1}). El detalle está en Ajustes › Tu cuenta.', esc(firstName(c.name)), SHARED_FIELDS.replace('la conoce', __('conocés a cada persona')))}</div>` : '';
  const m = c.memberId ? memberById(c.memberId) : null;
  if (m) { const st = memberStats(m); return `<div class="card row" style="margin-top:14px"><div class="grow small"><b>${__('Usa Red')}</b><div class="tiny muted">${__('Ves su red: {0}, {1} nuevas para vos', plural(st.total, __('persona'), __('personas')), st.fresh)}${st.seeded.length ? ' · ' + __('sumó a {0} de los que marcaste que conoce', st.seeded.length) : ''}</div></div><button class="btn sm primary" data-go="extendida/${m.member}">${__('Ver su red')}</button></div>`; }
  if (c.memberId || c.private) return '';
  return `<div class="card row" style="margin-top:14px"><div class="grow small"><b>${__('¿Lo sumás a Red?')}</b><div class="tiny muted">${__('Tiene su propia red, queda como Cercano y ves su red extendida')}</div></div><button class="btn sm" data-act="xinvite" data-id="${c.id}">${__('Invitar')}</button></div>`;
}
function extResumen() {
  if (isOwner()) {
    const ms = members();
    return `<div class="section">${__('Invitados y red extendida')}</div><div class="card col"><div class="small" style="line-height:1.45">${ms.length ? `${__('{0} Red. Llegás a <b>{1}</b> a través de ellos.', plural(ms.length, __('invitado usa'), __('invitados usan')), plural(extIndex().fresh.length, __('persona más'), __('personas más')))}` : __('Invitá a gente cercana a usar Red: cada uno tiene su red aparte, queda como Cercano en la tuya y vos ves su red extendida.')}</div>
      <div class="row" style="gap:8px;flex-wrap:wrap">${ms.length ? `<button class="btn sm primary" data-go="extendida">${__('Red extendida')}</button>` : ''}<button class="btn sm${ms.length ? '' : ' primary'}" data-go="admin">${__('Administración')}</button></div></div>`;
  }
  if (!S.acct && !S.acctBusy && navigator.onLine !== false) { S.acctBusy = true; api('GET', '/api/account').then((a) => { S.acct = a; }).catch(() => {}).finally(() => { S.acctBusy = false; if (route()[0] === 'ajustes' && S.acct) render(); }); }
  // Si este servidor guarda cifrado lo de cada uno (lo decide quien lo administra, con DATA_KEY): que cada miembro lo sepa
  const sealLine = (a) => (a && 'sealed' in a ? `<div class="tiny muted" style="line-height:1.45">${a.sealed ? __('Este servidor guarda cifrados tus teléfonos, mails y notas, lo que buscás por la red de agentes y las claves de tu agente. Quien lo administra tiene la llave.') : __('Este servidor guarda tus datos sin cifrar. Cifrarlos depende de quien lo administra.')}</div>` : '');
  const a = S.acct;
  // de una comunidad creada por un miembro: nadie ve su red, y no hay nada que prender
  if (a && a.hosted) return `<div class="section">${__('Tu cuenta')}</div><div class="card col"><div class="small" style="line-height:1.5">${__('<b>Nadie ve tu red en la app.</b> Ni quien organiza tu comunidad ni los demás miembros; sus agentes solo le preguntan al tuyo si llegás a alguien, y vos decidís. Tus datos se guardan en el servidor de {0}, que tiene acceso técnico a la base. Los bajás cuando quieras en Ajustes › Tus datos.', esc(a.host))}</div>
    ${sealLine(a)}<div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn sm" data-act="xpass">${__('Cambiar contraseña')}</button><button class="btn sm danger" data-act="xacctdel">${__('Borrar mi cuenta y mi red')}</button></div></div>`;
  // de la comunidad, y la dejó de mostrar: su red es suya hasta que la vuelva a prender
  if (a && a.community && !a.netShare) return `<div class="section">${__('Tu cuenta')}</div><div class="card col"><div class="small" style="line-height:1.5">${__('<b>{0} no ve tu red:</b> la dejaste de mostrar. Los otros miembros tampoco la ven; sus agentes solo le preguntan al tuyo si llegás a alguien, y vos decidís.', esc(a.host))}</div>
    <div class="small" style="line-height:1.5;border-top:1px solid var(--line);padding-top:10px">${__('Si querés que {0} te pueda pedir intros por tu gente, mostrale tu red: de cada contacto, {1}. Sin nombres, teléfonos, mails, notas ni privados. Lo apagás cuando quieras.', esc(firstName(a.host)), SHARED_FIELDS.replace('la conoce', __('lo conocés')))}</div>
    <button class="btn sm" data-act="xshare-net" data-v="on">${__('Mostrarle mi red a {0}', esc(firstName(a.host)))}</button>
    ${hostRow(a)}
    ${sealLine(a)}<div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn sm" data-act="xpass">${__('Cambiar contraseña')}</button><button class="btn sm danger" data-act="xacctdel">${__('Borrar mi cuenta y mi red')}</button></div></div>`;
  return `<div class="section">${__('Tu cuenta')}</div><div class="card col"><div class="small" style="line-height:1.5">${a ? `${__('<b>{0} ve tu red.</b> De {1}: {2}. {3}No ve teléfonos, mails, notas ni el detalle de tus encuentros{4}.<br>{5}<br>Tus datos se guardan en el servidor de {6}. Los bajás cuando quieras en Ajustes › Tus datos.', esc(a.host), plural(a.shared, __('contacto'), __('contactos')), SHARED_FIELDS.replace('la conoce', __('lo conocés')), a.names ? '' : `<b>${__('No ve cómo se llaman.')}</b> `, a.privates ? __(', ni tus {0}', plural(a.privates, __('contacto privado'), __('contactos privados'))) : __(', ni los contactos que marques como privados'), a.shareOthers ? `${__('<b>Los otros invitados de {0} también ven eso mismo</b>, y vos ves lo de ellos.', esc(firstName(a.host)))}` : __('Los otros invitados no ven tu red, y vos no ves la de {0} ni la de ellos.', esc(firstName(a.host))), esc(firstName(a.host)))}` : __('Quien te invitó ve tu red (sin nombres, teléfonos, mails, notas ni privados).')}</div>
    ${a && a.community ? `<button class="btn sm" data-act="xshare-net" data-v="off">${__('Dejar de mostrarle mi red')}</button>` : ''}
    ${a ? `<div class="small" style="line-height:1.5;border-top:1px solid var(--line);padding-top:10px">${a.names ? `${__('<b>También ve el nombre de cada contacto</b> (menos los privados). Los otros invitados no los ven.')}` : `${__('<b>Los nombres de tus contactos no se comparten.</b> {0} ve que conocés a "una abogada laboral en Rosario", no quién es: para llegar, te lo pide a vos. Si querés, le podés mostrar los nombres.', esc(firstName(a.host)))}`}</div>
    <button class="btn sm" data-act="xnames" data-v="${a.names ? 'off' : 'on'}">${a.names ? __('Dejar de mostrarle los nombres') : __('Mostrarle los nombres a {0}', esc(firstName(a.host)))}</button>` : ''}
    ${a ? `<div class="small" style="line-height:1.5;border-top:1px solid var(--line);padding-top:10px">${a.vig ? `${__('<b>También ve si estás en contacto</b> con cada uno, en rangos (hace poco, hace meses, hace más de un año), para pedirte intros por el camino más cálido. Nunca fechas ni lo que hablaron. Los otros invitados no lo ven.')}` : `${__('<b>No ve si estás en contacto con tu gente.</b> Si se lo mostrás, ve en rangos (hace poco, hace meses, hace más de un año) cuándo hablaste con cada uno, y te pide intros por el camino más cálido. Nunca fechas ni lo que hablaron.')}`}</div>
    <button class="btn sm${a.vig ? '' : ' primary'}" data-act="xvig" data-v="${a.vig ? 'off' : 'on'}">${a.vig ? __('Dejar de mostrarle si estoy en contacto') : __('Mostrarle a {0} si estoy en contacto', esc(firstName(a.host)))}</button>` : ''}
    ${hostRow(a)}
    ${sealLine(a)}<div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn sm" data-act="xpass">${__('Cambiar contraseña')}</button><button class="btn sm danger" data-act="xacctdel">${__('Borrar mi cuenta y mi red')}</button></div></div>`;
}

// Quien te invitó, en tu red: la ficha que se creó sola al aceptar, o una que ya tenías (lo mismo que hace quien
// administra con la tuya, al revés)
const hostFicha = () => S.data.contacts.find((c) => c.host && !c.deletedAt);
const nameWords = (s) => norm(s).split(/[^a-z0-9ñ]+/).filter(Boolean);
const sameName = (x, y) => { const A = nameWords(x), B = nameWords(y); return !!A.length && !!B.length && A[0] === B[0] && (A.length === 1 || B.length === 1 || A[A.length - 1] === B[B.length - 1]); };
function hostRow(a) {
  const h = hostFicha(); const who = a ? firstName(a.host) : __('Quien te invitó');
  const dup = h && S.data.contacts.some((c) => c.id !== h.id && !c.deletedAt && sameName(c.name, h.name));
  return `<div class="row small" style="border-top:1px solid var(--line);padding-top:10px;gap:8px;align-items:flex-start"><span class="grow" style="line-height:1.45">${__('<b>{0} en tu red:</b> {1}', esc(who), h ? esc(h.name) : __('sin ficha'))}
    <div class="tiny ${dup ? '' : 'muted'}" ${dup ? 'style="color:var(--amber)"' : ''}>${dup ? __('Parece que ya tenías otra ficha suya: atalas y queda una sola.') : __('Si ya lo tenías cargado, atalo a esa ficha y queda una sola.')}</div></span>
    <button class="btn sm" data-act="xhost" aria-label="${__('Elegir la ficha de quien te invitó')}">${__('Cambiar')}</button></div>`;
}
function sheetHost() {
  const h = hostFicha(); const name = S.acct ? S.acct.host : h ? h.name : '';
  const sug = S.data.contacts.filter((c) => !c.host && !c.deletedAt && sameName(c.name, name)).map((c) => c.id);
  openSheet(`<h2>${__('{0} en tu red', esc(firstName(name) || __('Quien te invitó')))}</h2><div class="small muted" style="margin:-4px 0 10px;line-height:1.45">${__('Al aceptar la invitación se creó una ficha para quien te invitó. Si ya tenías la suya, elegila y queda una sola.')}</div>
  <label for="xh-c-q">${__('Es esta persona de tu red')}</label>${cpick('xh-c', { value: h ? h.id : null, suggest: sug, label: __('La ficha de quien te invitó') })}
  ${h ? `<label class="check" style="margin:6px 0 0;padding:0"><input type="checkbox" id="xh-merge" checked><span class="small">${__('Unir con la ficha que tiene hoy ({0}): pasan sus encuentros, vínculos e intros', esc(h.name))}</span></label>` : ''}
  <div class="tiny muted" style="margin-top:4px;line-height:1.45">${__('Sin unir, la ficha de hoy queda como un contacto más. La ficha de quien te invitó no cuenta como tu red: no la ve en tu red extendida.')}</div>
  <div class="row sheet-actions"><button type="button" class="btn grow" data-act="close">${__('Cerrar')}</button><button type="button" class="btn primary grow" data-act="xhostgo">${__('Guardar')}</button></div>`);
}

// Para quien administra: qué invitados sumaron a gente que marcaste que conocen. Se muestra en Hoy hasta que lo ves
// (lo visto queda en el teléfono: cuántos había sumado cada uno).
const seedSeen = () => { try { return JSON.parse(localStorage.getItem('red.seedAck') || '{}'); } catch (e) { return {}; } };
function seedAck(m) { const n = memberStats(m).seeded.length; const seen = seedSeen(); if ((seen[m.member] || 0) === n) return; seen[m.member] = n; try { localStorage.setItem('red.seedAck', JSON.stringify(seen)); } catch (e) { /* sin lugar: se vuelve a avisar */ } }
function seedNews() {
  if (!isOwner() || !members().length) return '';
  const seen = seedSeen();
  return members().map((m) => { const L = memberStats(m).seeded; const fresh = L.length - (seen[m.member] || 0); if (fresh <= 0) return '';
    const names = L.slice(-fresh).map((e) => firstName(cname(e.mine)));
    const who = `<b>${esc(firstName(m.from))}</b>`;
    return `<button class="banner" data-go="extendida/${m.member}">${fresh === 1 ? __('{0} sumó a su red a {1}, que marcaste que conoce ›', who, esc(names[0])) : __('{0} sumó a su red a {1} personas{2}, que marcaste que conoce ›', who, fresh, fresh <= 3 ? ` (${esc(names.join(', '))})` : '')}</button>`; }).join('');
}

// Gente que quien te invitó marcó que conocés: solo los nombres, para que sumes sus fichas a tu red con un toque
function seedBanner() {
  if (isOwner() || S.offline) return '';
  if (S.seeds === undefined && !S.seedsBusy) { S.seedsBusy = true; api('GET', '/api/account/seeds').then((r) => { S.seeds = r; }).catch(() => { S.seeds = null; }).finally(() => { S.seedsBusy = false; if (S.seeds && S.seeds.list.length && route()[0] === 'hoy') render(); }); }
  const r = S.seeds; if (!r || !r.list.length) return '';
  return `<button class="banner" data-act="xseeds">${__('<b>{0}</b> marcó que conocés a {1} de su red. ¿Las sumás a la tuya? →', esc(firstName(r.from)), plural(r.list.length, __('persona'), __('personas')))}</button>`;
}
function sheetSeeds() {
  const r = S.seeds; if (!r || !r.list.length) return;
  openSheet(`<h2>${__('¿Conocés a esta gente?')}</h2><div class="small muted" style="margin:-4px 0 10px;line-height:1.45">${__('En la red de {0} figura que los conocés. Tildá a quienes conozcas y se crea su ficha en tu red, solo con el nombre ({1} no comparte teléfonos, mails ni notas). Las fichas son tuyas: completalas como quieras.', esc(firstName(r.from)), esc(firstName(r.from)))} ${__('{0} va a ver a quiénes sumaste, así no te pide que le presentes a alguien que ya conoce.', esc(firstName(r.from)))}</div>
  <div class="col" style="gap:0;max-height:46vh;overflow:auto">${r.list.map((x) => `<label class="check" style="margin:0;padding:8px 0;border-bottom:1px solid var(--line)"><input type="checkbox" name="xseed" value="${esc(x.k)}" checked><span>${esc(x.n)}</span></label>`).join('')}</div>
  <div class="row sheet-actions"><button type="button" class="btn grow" data-act="xseedsgo" data-v="none">${__('No conozco a ninguno')}</button><button type="button" class="btn primary grow" data-act="xseedsgo">${__('Agregar')}</button></div>`);
}

// Al entrar, a quien todavía no eligió (entró antes de esta opción): una sola pregunta. Cerrarla sin elegir la vuelve a hacer otro día.
function askVig(me) {
  if (!me || !me.vigAsk || isOwner()) return;
  try { const k = 'red.vigAsk'; if (localStorage.getItem(k) === new Date().toISOString().slice(0, 10)) return; localStorage.setItem(k, new Date().toISOString().slice(0, 10)); } catch (_) {}
  openSheet(`<h2>${__('¿Le mostrás a quien te invitó si estás en contacto con tu gente?')}</h2>
  <div class="small" style="line-height:1.5;color:var(--tx2)">${__('Hoy ve de tus contactos la empresa, el rubro, qué ofrece, la ciudad y cuán bien conocés a cada uno. Red puede sumar,')} <b style="color:var(--tx)">${__('en rangos</b>, si hablaste con cada uno hace poco, hace meses o hace más de un año.')}</div>
  <ul class="small" style="margin:10px 0;padding-left:20px;line-height:1.5;color:var(--tx2)"><li>${__('Sirve para que, cuando necesite llegar a alguien, te pida la intro solo si estás en contacto.')}</li><li>${__('Nunca ve fechas, ni lo que hablaron, ni tus notas.')}</li><li>${__('Los otros invitados no lo ven.')}</li><li>${__('Lo cambiás cuando quieras en Ajustes › Tu cuenta.')}</li></ul>
  <div class="row sheet-actions"><button type="button" class="btn grow" data-act="xvigask" data-v="off">${__('No, gracias')}</button><button type="button" class="btn primary grow" data-act="xvigask" data-v="on">${__('Sí, mostrarle')}</button></div>`);
}

// ---------- invitar ----------
const myName = () => (S.data.settings && S.data.settings.myName) || '';
// Cómo te ven tus invitados: la ficha tuya que se crea en su red al aceptar. El nombre siempre (es lo que hace que entiendan
// que sos vos); lo demás solo si lo completás.
function hostCardForm(A) {
  const h = A.settings.hostCard || {}; const f = (id, label, v, ph, extra = '') => `<div><label for="hc-${id}">${label}</label><input id="hc-${id}" value="${esc(v || '')}" placeholder="${ph}" autocomplete="off" ${extra}></div>`;
  return `<div class="section">${__('Cómo te ven tus invitados')}</div><div class="card col">
    <div class="tiny muted" style="line-height:1.45">${__('Al aceptar, en su red se crea una ficha tuya, marcada como quien lo invitó. Siempre lleva tu nombre, para que entienda que sos vos. Lo demás es opcional: lo que dejes vacío no se comparte.')}</div>
    ${f('name', __('Tu nombre'), A.settings.myName, __('Ej: Gustavo Milstein'), 'autocomplete="name"')}
    <div class="grid2">${f('email', __('Mail'), h.email, __('Ej: vos@mail.com'), 'inputmode="email"')}${f('phone', __('Teléfono'), h.phone, __('Ej: +54 9 11 …'), 'inputmode="tel"')}</div>
    <div class="grid2">${f('rubro', __('Rubro'), h.rubro, __('Ej: Inversiones'))}${f('role', __('Rol'), h.role, __('Ej: socio'))}</div>
    <div class="grid2">${f('company', __('Empresa'), h.company, __('Ej: Mi empresa'))}${f('city', __('Ciudad'), h.city, __('Ej: Buenos Aires'))}</div>
    ${f('contactPref', __('Por dónde preferís que te escriban'), h.contactPref, __('Ej: WhatsApp, mail, LinkedIn'), 'maxlength="80" list="hc-prefs"')}<datalist id="hc-prefs">${K.PREF_OPTIONS.map((o) => `<option value="${esc(o)}">`).join('')}</datalist>
    <div class="tiny muted" style="line-height:1.45">${__('Si lo cambiás, se completa en las fichas que ya tienen, sin pisar lo que cada uno haya cambiado. Lo que ya compartiste no se borra de sus redes.')}</div>
    <button class="btn sm primary" data-act="xhostcard">${__('Guardar')}</button></div>`;
}
// Fichas que ya son de alguien que usa Red (salvo la de uid): no se pueden elegir para otra persona
const memberFichas = (uid = null) => S.data.contacts.filter((x) => x.memberId && +x.memberId !== uid).map((x) => x.id);
function sheetInvite(c) {
  const who = c ? esc(firstName(c.name)) : 'alguien';
  openSheet(`<h2>${__('Invitar a {0} a usar Red', who)}</h2><div class="small muted" style="margin:-4px 0 10px">${__('Cuando acepte la invitación:')}</div>
  <ol class="small" style="margin:0 0 12px;padding-left:20px;line-height:1.5;color:var(--tx2)"><li><b style="color:var(--tx)">${__('Tiene su propia Red.</b> Sus contactos, notas y contraseña son suyos. No ve tus contactos.')}</li>
  <li><b style="color:var(--tx)">${__('Queda como Cercano en tu red</b>{0}, y vos sos su primer contacto{1}.', c && (c.closeness || 2) < 4 ? (' ' + __('(hoy es {0})', CLOSE[(c.closeness || 2) - 1])) : '', myName() ? `: <b style="color:var(--tx)">${__('{0}</b>, con lo que elegiste compartir en Administración', esc(myName()))}` : '')}</li>
  <li><b style="color:var(--tx)">${__('Le sugerimos sumar a quienes marcaste que conoce</b> (solo los que marcaste vos, no los que salen solos de un encuentro o un grupo): solo los nombres, sin teléfonos, mails ni notas. Nunca tus privados.')} ${__('A quienes sume los ves en su red como «en común», y te avisamos.')}</li>
  <li><b style="color:var(--tx)">${__('Ves su red extendida, sola.</b> De sus contactos: {0}. Sin nombres (salvo que elija mostrártelos), teléfonos, mails, notas ni privados. Y, salvo que lo apague, si está en contacto con cada uno (en rangos, nunca fechas). Se le avisa antes de crear la cuenta.', SHARED_FIELDS.replace('la conoce', __('los conoce')))}</li></ol>
  ${myName() ? '' : `<label for="xi-me">${__('Tu nombre')}</label><input id="xi-me" placeholder="${__('Ej: Gustavo Milstein')}" autocomplete="name"><div class="tiny muted" style="margin-top:4px;line-height:1.45">${__('Así te ve en su red: la ficha que se crea para vos lleva tu nombre.')}</div>`}
  ${c ? '' : `<label for="xi-name">${__('Cómo se llama')}</label><input id="xi-name" placeholder="${__('Nombre y apellido')}" autocomplete="off">
  <label for="xi-c-q">${__('¿Ya está en tu red?')}</label>${cpick('xi-c', { none: __('Es alguien nuevo'), exclude: memberFichas(), label: __('¿Ya está en tu red?') })}
  <div class="tiny muted" style="margin-top:4px;line-height:1.45">${__('Si ya lo tenés, elegí su ficha: al aceptar queda atado a ella, con todo lo que ya anotaste, en vez de crear otra.')}</div>`}
  <div id="xi-out"></div>
  <div class="row sheet-actions"><button type="button" class="btn grow" data-act="close">${__('Cerrar')}</button><button type="button" class="btn primary grow" id="xi-go" data-act="xinvitego" data-id="${c ? c.id : ''}">${__('Crear link de invitación')}</button></div>`);
}
async function inviteCreate(el) {
  const fromFicha = !!el.dataset.id; const c = fromFicha ? C(+el.dataset.id) : C(cpVal('xi-c')[0]) || null;
  const name = fromFicha ? c.name : (document.getElementById('xi-name')?.value || '').trim() || (c ? c.name : '');
  if (!name) { document.getElementById('xi-name')?.focus(); return toast(__('Poné el nombre')); }
  const me = (document.getElementById('xi-me')?.value || '').trim(); if (!myName() && !me) { document.getElementById('xi-me')?.focus(); return toast(__('Poné tu nombre: así te ve en su red')); }
  const r = await api('POST', '/api/admin/invites', { contactId: c ? c.id : null, name, ...(me ? { myName: me } : {}) });
  if (me) S.data.settings = { ...(S.data.settings || {}), myName: me };
  const url = location.origin + r.path;
  const msg = __('Hola {0}! Te invito a usar Red, la app donde llevo mi red de contactos. Con este link creás tu cuenta: {1}', firstName(name), url);
  const wa = c ? K.digits(K.phonesOf(c)[0] || '') : '';
  const out = document.getElementById('xi-out'); if (!out) return;
  out.innerHTML = `<div class="card row" style="margin-top:4px"><span class="grow small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(url)}</span><button type="button" class="btn sm" data-act="copy" data-v="${esc(url)}">${__('Copiar')}</button></div>
    <a class="btn primary full" style="text-decoration:none" href="https://wa.me/${wa}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">${__('Mandar por WhatsApp')}</a>
    <div class="tiny muted" style="margin-top:8px;line-height:1.45">${__('Sirve para una sola persona y vence en 7 días. Este link no se vuelve a mostrar: si lo perdés, creá otro. Lo anulás en Administración.')}</div>`;
  document.getElementById('xi-go')?.remove(); document.getElementById('xi-name')?.setAttribute('disabled', ''); document.querySelector('.cpick[data-cp="xi-c"]')?.classList.add('hidden');
  S.adm = null;
}

// ---------- administración ----------
async function loadAdmin() {
  S.admBusy = true;
  try { S.adm = await api('GET', '/api/admin'); S.admErr = null; } catch (e) { S.admErr = e.message; }
  S.admBusy = false; if (route()[0] === 'admin') render();
}
const money = (u) => (u.cost ? `US$ ${u.cost < 10 ? u.cost.toFixed(2) : Math.round(u.cost)}${u.unpriced ? '+' : ''}` : u.unpriced ? __('sin precio') : 'US$ 0');
const cents = (v) => (v >= 1 ? 'US$ ' + v.toFixed(2) : v >= 0.01 ? Math.round(v * 100) + '¢' : '<1¢');
// Presupuesto del mes para toda la instalación: barra de avance y qué pasa al llegar
function budgetCard(A) {
  const b = A.settings.aiBudget; const spent = A.budget?.spent || 0; const pct = b ? Math.min(100, Math.round((100 * spent) / b)) : 0; const col = pct >= 100 ? 'var(--red)' : pct >= 80 ? 'var(--amber)' : 'var(--green)';
  return `<div class="row" style="gap:8px"><label for="xbudget" class="grow small b" style="margin:0;color:var(--tx)">${__('Presupuesto del mes (US$)')}</label><input id="xbudget" inputmode="decimal" value="${b ?? ''}" placeholder="${__('sin tope')}" style="width:84px;text-align:right"><button class="btn sm" data-act="xbudget">${__('Guardar')}</button></div>
      ${b ? `<div class="bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${__('Presupuesto de IA usado')}"><div style="width:${Math.max(2, pct)}%;background:${col}"></div></div><div class="tiny" style="color:${pct >= 80 ? col : 'var(--mut)'}">${__('Van US$ {0} de {1} ({2} %).{3}', spent.toFixed(2), b, pct, pct >= 100 ? (' ' + __('En pausa: tareas automáticas e invitados.')) : '')}</div>` : ''}
      <div class="tiny muted" style="line-height:1.45">${__('Para todo: lo tuyo y lo de tus invitados. Al 80 % te llega un aviso. Al 100 % se pausan las tareas automáticas (etiquetado, matchmaker, resumen) y la IA de los invitados hasta el mes siguiente.')}</div>
      <label class="check" style="margin:0;padding:0"><input type="checkbox" data-act="xbudgethard" ${A.settings.aiBudgetHard ? 'checked' : ''}><span class="small">${__('Al 100 %, cortar también lo que pido yo')}</span></label>`;
}
const agentLine = (A) => { const g = A.agent; const r = A.usage.routes.find((x) => x.route === 'ai/agent'); if (!g || !g.asks) return ''; return `<div class="tiny muted" style="margin-top:4px;line-height:1.45">${__('Copiloto: {0}, {1} acciones propuestas y {2} confirmadas{3}.', plural(g.asks, __('pedido'), __('pedidos')), g.proposed, g.done, r && r.cost && g.done ? (' ' + __('({0} por acción confirmada)', cents(r.cost / g.done))) : '')}</div>`; };
const ROUTE_NAMES = { 'ai/agent': __('Copiloto'), 'ai/match': __('Pensar intros (matchmaker)'), matchmaker: __('Matchmaker semanal'), etiquetado: __('Etiquetado de contactos'), rubros: __('Unificar rubros'), 'resumen semanal': __('Resumen semanal'), 'ai/ask': __('Preguntas libres'), 'ai/who': __('¿Quién hace…?'), 'ai/brief': 'Briefs', 'ai/parse': __('Registrar encuentros'), 'ai/parse-image': __('Fotos y tarjetas'), 'ai/contact': __('Contacto por voz'), 'ai/profile': __('Completar perfiles'), 'ai/solve': __('Resolver pedidos'), 'ai/reach': __('Llegar a alguien'), 'ai/intro': __('Mensajes de intro'), 'ai/reconnect': __('Excusas para escribir'), 'ai/trip': __('Viajes'), 'ai/gathering': __('Eventos'), 'ai/table': __('Mesa óptima'), digest: __('Resumen semanal') };
// Comunidad: un link para que se sume todo un grupo; los agentes de todos se hablan entre sí y nadie ve la red de nadie
function communityBlock(A) {
  const c = A.community; let b = `<div class="section">${__('Comunidad')}</div>`;
  if (c) {
    const url = c.path ? location.origin + c.path : '';
    b += `<div class="card col" style="gap:8px"><div class="row"><span class="grow small"><b>${esc(c.name)}</b><div class="tiny muted">${__('{0} de {1} lugares usados · vence el {2}', c.uses, c.max, fmtDate(String(c.expiresAt).slice(0, 10)))}</div></span></div>
      ${url ? `<div class="row"><code class="grow tiny" style="word-break:break-all">${esc(url)}</code><button class="btn sm" data-act="copy" data-v="${esc(url)}">${__('Copiar')}</button></div>` : ''}
      <div class="tiny muted" style="line-height:1.45">${__('Mandalo al grupo de la comunidad. Quien entra crea su cuenta y su agente ya habla con los de todos. Entre miembros nadie ve la red de nadie: solo viajan pedidos y "hay un camino". Vos ves la red de cada uno sin nombres, salvo que la apague. Los datos de todos quedan en tu servidor y tenés acceso técnico a la base: cuidalo.')}</div>
      <div class="row"><button class="btn sm grow" data-act="xcomnew">${__('Crear otro link')}</button><button class="btn sm danger" data-act="xcomdel">${__('Anular el link')}</button></div></div>`;
    return b;
  }
  return b + `<div class="card col" style="gap:8px"><div class="small" style="line-height:1.45">${__('Para una cohorte, una asociación o un grupo de fundadores: un solo link y todos se suman. Sus agentes se hablan entre sí desde el primer minuto, sin que los miembros vean la red de los demás.')}</div>
    <label for="xc-name">${__('Nombre de la comunidad')}</label><input id="xc-name" placeholder="${__('Ej: Cohorte otoño 2026')}" maxlength="80">
    <div class="row"><span class="grow"><label for="xc-max">${__('Lugares')}</label><input id="xc-max" type="number" min="2" max="500" value="100"></span><span class="grow"><label for="xc-days">${__('Días que sirve')}</label><input id="xc-days" type="number" min="1" max="90" value="30"></span></div>
    <button class="btn primary" data-act="xcomnew">${__('Crear el link de la comunidad')}</button></div>`;
}
// ¿Vuelven?: cuántos entran, cuántos volvieron en su semana 1 y 4, en qué paso de la guía quedaron y cómo les llegan los avisos
const GUIDE_STEP = () => ({ agenda: __('traer su agenda'), cercanos: __('completar a 3 cercanos'), encuentro: __('contar un encuentro') });
function retentionCard(A) {
  const R = A.retention; if (!R || !R.users) return '';
  const of = (w) => (w.of ? __('{0} de {1}', w.yes, w.of) : '—'); const stat = (v, l) => `<div class="card" style="margin:0"><div class="b">${v}</div><div class="tiny muted">${l}</div></div>`;
  const left = ['agenda', 'cercanos', 'encuentro'].filter((k) => R.steps[k]).map((k) => `${GUIDE_STEP()[k]}: ${R.steps[k]}`);
  const noReach = R.reach[''] || 0;
  return `<div class="section">${__('¿Vuelven?')}</div><div class="card col">
    <div class="statrow" style="grid-template-columns:repeat(3,minmax(0,1fr));margin:0">${stat(__('{0} de {1}', R.active7, R.users), __('entraron esta semana'))}${stat(of(R.w1), __('volvieron en su semana 1'))}${stat(of(R.w4), __('volvieron en su semana 4'))}</div>
    <div class="tiny muted" style="line-height:1.45">${__('En los últimos 30 días entraron {0} de {1}.', R.active30, R.users)}${R.never ? ' ' + __('Nunca entraron: {0}.', R.never) : ''} ${__('La semana 1 son los días 1 a 7 desde que creó la cuenta; la 4, los días 22 a 28. Cuenta a quienes ya pasaron esa semana; de las cuentas anteriores a esta medición solo lo que se sabe.')}</div>
    <div class="small" style="border-top:1px solid var(--line);padding-top:10px"><b>${__('Dónde se quedan en la guía')}</b><div class="tiny muted" style="line-height:1.45">${left.length ? __('Les falta {0}.', left.join(' · ')) : ''} ${__('La terminaron: {0}.', R.steps.listo || 0)}</div></div>
    <div class="small" style="border-top:1px solid var(--line);padding-top:10px"><b>${__('Cómo les llegan los avisos')}</b><div class="tiny muted" style="line-height:1.45">${__('En el teléfono o la compu: {0} · por mail: {1} · de ninguna forma: {2}.', R.reach.push || 0, R.reach.mail || 0, noReach)}${noReach && !R.mailOn ? ' ' + __('Para que les lleguen por mail, el servidor tiene que poder mandar mails (SMTP_URL y APP_ORIGIN).') : ''}</div></div></div>`;
}
// Quiénes usan Red desde Claude (u otra app) por MCP: cuántos, quiénes, desde qué app y cuándo
function mcpCard(A) {
  const M = A.mcp; if (!M) return '';
  const stat = (v, l) => `<div class="card" style="margin:0"><div class="b">${v}</div><div class="tiny muted">${l}</div></div>`;
  const ago = (iso) => { if (!iso) return __('todavía no la usó'); const d = daysSince(String(iso).slice(0, 10)); return __('la usó') + ' ' + (d < 1 ? __('hoy') : __('hace {0}', plural(d, __('día'), __('días')))); };
  const row = (r) => `<div class="row small" style="border-top:1px solid var(--line);padding-top:8px;align-items:flex-start"><span class="grow" style="min-width:0"><b>${r.owner ? esc(r.name || __('Vos')) + ` <span class="tag">${__('vos')}</span>` : esc(r.name)}</b>
      <div class="tiny muted">${r.lastUsed ? `${esc(r.clients.join(', ') || __('app sin identificar'))} · ` : ''}${ago(r.lastUsed)}</div></span>
      <span class="tiny muted" style="text-align:right;white-space:nowrap">${plural(r.calls, __('uso'), __('usos'))}${r.tokens > 1 ? `<div>${plural(r.tokens, __('conexión'), __('conexiones'))}</div>` : ''}</span></div>`;
  return `<div class="section">${__('Conectados por MCP')}</div><div class="card col">
    <div class="statrow" style="grid-template-columns:repeat(3,minmax(0,1fr));margin:0">${stat(__('{0} de {1}', M.connected, M.people), __('tienen Red conectada'))}${stat(M.active7, __('la usaron esta semana'))}${stat(M.calls, __('usos de herramientas'))}</div>
    ${M.rows.length ? M.rows.map(row).join('') : `<div class="tiny muted" style="line-height:1.45">${__('Nadie conectó Red a Claude todavía.')}</div>`}
    <div class="tiny muted" style="line-height:1.45">${__('Cuenta a quien tiene un token de Claude (MCP) creado en Ajustes → Atajos y conexiones, vos incluido. La app es la que se presenta al conectarse; los usos se cuentan desde esta versión. Si alguien revoca su token, deja de aparecer.')}</div></div>`;
}
function vAdmin() {
  if (!isOwner()) return shell(header(__('Administración')) + `<div class="empty">${__('Esto lo ve solo quien administra esta Red.')}</div>`, 'form');
  if (!S.adm && !S.admBusy && !S.admErr) loadAdmin();
  const tab = S.admTab || 'usuarios'; const A = S.adm;
  let b = header(__('Administración')) + `<div class="seg" style="grid-template-columns:repeat(3,1fr);margin-bottom:12px"><button class="${tab === 'usuarios' ? 'on' : ''}" data-act="xtab" data-v="usuarios">${__('Usuarios')}</button><button class="${tab === 'uso' ? 'on' : ''}" data-act="xtab" data-v="uso">${__('Privacidad y uso')}</button><button class="${tab === 'plataforma' ? 'on' : ''}" data-act="xtab" data-v="plataforma">${__('Plataforma')}</button></div>`;
  if (tab === 'plataforma') return shell(b + (window.RedPlatform ? window.RedPlatform.adminTab() : `<div class="card small muted">${__('Cargando…')}</div>`), 'form');
  if (!A) return shell(b + (S.admErr ? `<div class="card small">${esc(S.admErr)}</div><button class="btn full" data-act="xreload">${__('Reintentar')}</button>` : `<div class="card small muted">${__('Cargando…')}</div>`), 'form');
  if (tab === 'usuarios') {
    b += retentionCard(A);
    b += mcpCard(A);
    b += `<div class="section">${__('Usan Red · {0}', A.users.length)}</div>`;
    b += A.users.length ? A.users.map((u) => { const m = memberById(u.id); const cap = u.aiCap ?? A.settings.aiCap;
      return `<div class="card row" style="align-items:flex-start"><div class="av" style="background:${m ? memberColor(m) : 'var(--line2)'};color:#0F1115">${esc(initials(u.name))}</div><div class="grow small" style="min-width:0"><b>${esc(u.name)}</b>${u.status === 'paused' ? ` <span class="tag" style="background:var(--tr-bg);color:var(--tr)">${__('En pausa')}</span>` : ''}
        <div class="tiny muted">${esc(u.email)} · ${C(u.contactId) ? __('su ficha: {0}', esc(C(u.contactId).name)) : __('sin ficha en tu red')}</div>
        <div class="tiny muted">${plural(u.contacts, __('contacto'), __('contactos'))}${u.privates ? `, ${plural(u.privates, __('privado'), __('privados'))}` : ''} · ${u.lastSeen ? (__('entró') + ' ') + (daysSince(String(u.lastSeen).slice(0, 10)) < 1 ? __('hoy') : __('hace {0}', plural(daysSince(String(u.lastSeen).slice(0, 10)), __('día'), __('días')))) : __('todavía no entró')}${u.step && u.step !== 'listo' ? ' · ' + __('en la guía le falta: {0}', GUIDE_STEP()[u.step]) : ''} · ${u.reach === 'push' ? __('recibe avisos') : u.reach === 'mail' ? __('le llegan por mail') : __('no le llegan avisos')}</div>
        ${u.hosted ? `<div class="tiny muted">${__('De una comunidad creada por un miembro: no ves su red')}</div>` : u.hidden ? `<div class="tiny muted">${__('De la comunidad: dejó de mostrarte su red')}</div>` : `${u.community ? `<div class="tiny muted">${__('De la comunidad: te muestra su red, sin nombres. La puede dejar de mostrar.')}</div>` : ''}<div class="tiny muted">${u.names ? __('Te muestra los nombres de sus contactos') : __('No te muestra los nombres de sus contactos')}</div>
        <div class="tiny muted">${u.vig ? __('Te muestra si está en contacto con su gente') : u.vigAsked ? __('No te muestra si está en contacto con su gente') : __('Todavía no eligió si te muestra si está en contacto')}</div>`}
        <div class="tiny muted">${__('Aceptó el aviso el {0} · IA este mes: {1} de {2} · {3}', fmtDate(String(u.acceptedAt || '').slice(0, 10)), u.usage.counted, cap, money(u.usage))}</div></div>
        <button class="btn sm" data-act="xuser" data-id="${u.id}" aria-label="${__('Opciones de {0}', esc(u.name))}">${__('Opciones')}</button></div>`; }).join('')
      : `<div class="card small muted" style="line-height:1.45">${__('Todavía nadie. Invitá a alguien cercano: tiene su red aparte y vos ves su red extendida.')}</div>`;
    if (A.invites.length) b += `<div class="section">${__('Invitaciones sin usar · {0}', A.invites.length)}</div>` + A.invites.map((i) => `<div class="card row"><div class="grow small"><b>${esc(i.name || __('Sin nombre'))}</b><div class="tiny muted">${__('Creada el {0} · vence el {1}', fmtDate(String(i.createdAt).slice(0, 10)), fmtDate(String(i.expiresAt).slice(0, 10)))}</div><div class="tiny muted">${C(i.contactId) ? __('Al aceptar queda atada a {0}', esc(C(i.contactId).name)) : __('Al aceptar se crea una ficha nueva')}</div></div><button class="btn sm" data-act="xinvficha" data-id="${i.id}" aria-label="${__('Elegir la ficha de {0}', esc(i.name || __('esta invitación')))}">${__('Ficha')}</button><button class="btn sm danger" data-act="xinvdel" data-id="${i.id}">${__('Anular')}</button></div>`).join('');
    b += hostCardForm(A);
    b += communityBlock(A);
    b += `<button class="btn primary full" style="margin-top:12px" data-act="xinvite">${__('Invitar a alguien')}</button><div class="tiny muted" style="margin-top:8px;line-height:1.45">${__('También podés invitar desde la ficha de un contacto: así queda atado a esa ficha. Si alguien ya usa Red y quedó con una ficha nueva, en Opciones lo atás a la que ya tenías.')}</div>`;
  } else {
    const us = A.usage;
    b += `<div class="section">${__('Qué ves vos')}</div><div class="card col"><div class="row"><span class="grow b small">${__('La red de cada invitado')}</span><span class="tag" style="background:var(--ta-bg);color:var(--ta)">${__('Siempre')}</span></div><div class="tiny muted" style="line-height:1.45">${__('De cada contacto suyo: {0}. Sin nombres, teléfonos, mails, notas, el detalle de sus encuentros ni privados. Lo aceptan al crear la cuenta (aviso versión {1}).', SHARED_FIELDS.replace('la conoce', __('lo conoce')), A.noticeVersion)}</div>
      <div class="row" style="border-top:1px solid var(--line);padding-top:10px"><span class="grow b small">${__('El nombre de cada persona')}</span><span class="tag">${__('Si lo prende')}</span></div><div class="tiny muted" style="line-height:1.45">${__('Apagado para todos: ves "abogada laboral · Rosario · vía Laura" y le pedís la intro describiéndola. Cada invitado puede mostrarte los nombres desde su Ajustes › Tu cuenta; no se prende desde acá. {0}.', plural(A.users.filter((u) => u.names).length, __('invitado te los muestra'), __('invitados te los muestran')))}</div>
      <div class="row" style="border-top:1px solid var(--line);padding-top:10px"><span class="grow b small">${__('Si está en contacto con cada persona')}</span><span class="tag">${__('Si lo acepta')}</span></div><div class="tiny muted" style="line-height:1.45">${__('En rangos (hace poco, hace meses, hace más de un año), nunca fechas ni lo que hablaron. Sirve para que la intro vaya por quien está en contacto. Cada invitado lo puede apagar; quien entró antes de esta opción la elige la próxima vez que abre Red. {0}.', plural(A.users.filter((u) => u.vig).length, __('invitado te lo muestra'), __('invitados te lo muestran')))}</div></div>
    <div class="section">${__('Qué ven los invitados')}</div><div class="card col">
      <div class="row"><span class="grow small"><b>${__('Tus contactos')}</b><div class="tiny muted">${__('Nadie ve tu red.')}</div></span><span class="tag">${__('Nunca')}</span></div>
      <label class="check" style="border-top:1px solid var(--line);padding-top:10px;margin:0"><input type="checkbox" data-act="xshare" ${A.settings.shareOthers ? 'checked' : ''}><span style="color:var(--tx)"><b>${__('Las redes de otros invitados')}</b><div class="tiny muted" style="line-height:1.45">${A.settings.shareOthers ? __('Prendido: cada invitado ve las redes de los demás (no la tuya).') : __('Apagado. Si lo prendés, a cada invitado le llega un aviso, porque cambia lo que aceptó.')}</div></span></label></div>
    <div class="section">${__('Cifrado en la base')}</div><div class="card col"><div class="row"><span class="grow b small">${__('Teléfonos, mails, notas y lo que hablaste')}</span><span class="tag"${A.sealed ? ' style="background:var(--ta-bg);color:var(--ta)"' : ''}>${A.sealed ? __('Cifrado') : __('Sin cifrar')}</span></div><div class="tiny muted" style="line-height:1.45">${A.sealed ? __('Se guardan cifrados, en tu red y en la de cada invitado, junto con los backups internos y la bandeja: quien se lleve la base sin la clave no los puede leer. La clave es la variable DATA_KEY del servidor: guardala aparte, porque sin ella no se recuperan. Nombre, empresa, rubro y ciudad quedan en claro (de ahí sale la búsqueda).') : __('Hoy se guardan en claro en la base. Para cifrarlos, definí la variable DATA_KEY en el servidor (una frase larga y al azar) y reinicialo: lo que ya está cargado se cifra solo al arrancar.')}</div></div>
    <div class="section">${__('Versión')}</div><div class="card col">
      <label class="check" style="margin:0;padding:0"><input type="checkbox" data-act="xpro" ${A.settings.pro ? 'checked' : ''}><span style="color:var(--tx)"><b>${__('Red PRO: la red de agentes')}</b><div class="tiny muted" style="line-height:1.45">${__('{0} Con PRO, el agente de cada uno puede preguntarles a los de su gente de confianza si llegan a alguien, sin que nadie vea la red de nadie. No usa IA.', A.settings.pro ? __('Prendida para vos y tus invitados. Cada uno elige si su agente participa.') : __('Apagada: Red funciona como siempre (LITE).'))}</div></span></label>
      <label class="check" style="margin:0;padding:0;border-top:1px solid var(--line);padding-top:10px"><input type="checkbox" data-act="xopencomms" ${A.settings.openComms ? 'checked' : ''} ${A.settings.pro ? '' : 'disabled'}><span style="color:var(--tx)"><b>${__('Página pública para crear comunidades')}</b><div class="tiny muted" style="line-height:1.45">${A.settings.openComms ? __('Prendida: cualquiera que abra {0}/crear puede hacerse una cuenta en este servidor y crear su comunidad. Sus datos quedan acá. Esas cuentas arrancan sin IA.', esc(location.origin)) : __('Apagada: solo quien ya tiene cuenta puede crear una comunidad. Al prenderla, cualquiera en internet puede hacerse una cuenta en este servidor.')}</div></span></label></div>
    <div class="section">${__('Claude · lo pagás vos')}</div><div class="card col">
      ${budgetCard(A)}
      <div class="row" style="gap:8px;border-top:1px solid var(--line);padding-top:10px"><label for="xcap" class="grow small b" style="margin:0;color:var(--tx)">${__('Consultas por invitado, por mes')}</label><input id="xcap" inputmode="numeric" value="${A.settings.aiCap}" style="width:84px;text-align:right"><button class="btn sm" data-act="xcapall">${__('Guardar')}</button></div>
      <div class="tiny muted" style="line-height:1.45">${__('Al llegar al tope, su Red sigue andando sin IA hasta el mes siguiente. Las tareas automáticas (etiquetar contactos, el resumen semanal) no cuentan. A cada uno le podés poner otro tope desde Opciones.')}</div>
      <div class="row" style="gap:8px"><label for="xcapusd" class="grow small b" style="margin:0;color:var(--tx)">${__('Y en dólares por invitado, por mes')}</label><input id="xcapusd" inputmode="decimal" value="${A.settings.aiCapUsd ?? ''}" placeholder="${__('sin tope')}" style="width:84px;text-align:right"><button class="btn sm" data-act="xcapusd">${__('Guardar')}</button></div>
      <div class="tiny muted" style="line-height:1.45">${__('Corta lo que llegue primero. Un pedido largo al copiloto cuenta como una consulta pero cuesta más: este tope lo cubre. Vacío: sin tope en dólares.')}</div>
      <label class="check" style="border-top:1px solid var(--line);padding-top:10px;margin:0"><input type="checkbox" data-act="xagentfast" ${A.settings.agentFast ? 'checked' : ''}><span style="color:var(--tx)"><b>${__('Copiloto: modelo rápido para consultas simples')}</b><div class="tiny muted" style="line-height:1.45">${__('"¿Qué pendientes tengo?" o "¿quién es Paula?" van al modelo barato; lo que pide criterio o cambia algo, al principal. Si notás respuestas flojas, apagalo.')}</div></span></label>
      <div class="statrow" style="grid-template-columns:repeat(3,minmax(0,1fr));margin:4px 0 0"><div class="card" style="margin:0"><div class="b">${money(us.total)}</div><div class="tiny muted">${__('este mes, estimado')}</div></div><div class="card" style="margin:0"><div class="b">${money(us.mine)}</div><div class="tiny muted">${__('vos · {0} llamadas', us.mine.calls)}</div></div><div class="card" style="margin:0"><div class="b">${money(us.members)}</div><div class="tiny muted">${__('invitados · {0}', us.members.calls)}</div></div></div>
      ${us.routes.length ? `<div class="tiny muted" style="margin-top:4px">${__('En qué se va')}</div>${us.routes.slice(0, 8).map((r) => `<div class="row small"><span class="grow">${esc(ROUTE_NAMES[r.route] || r.route)}</span><span class="muted tiny">${__('{0} · {1} mil tokens · {2}{3}', r.calls, Math.round(r.tokens / 1000), money(r), r.cost && r.calls > 1 ? ` · ${cents(r.cost / r.calls)} c/u` : '')}</span></div>`).join('')}${agentLine(A)}` : `<div class="tiny muted">${__('Todavía no hay uso registrado este mes.')}</div>`}
      <div class="tiny muted" style="line-height:1.45">${__('El costo es una estimación con los precios de lista; el número exacto está en la consola de Anthropic.')}</div></div>`;
  }
  return shell(b, 'form');
}
function sheetUser(u) {
  const A = S.adm; const cur = C(u.contactId);
  openSheet(`<h2>${esc(u.name)}</h2><div class="small muted" style="margin:-4px 0 12px">${esc(u.email)}</div>
  <label for="xu-cap">${__('Tope de IA por mes (vacío: el general, {0})', A.settings.aiCap)}</label><div class="row" style="gap:8px"><input id="xu-cap" inputmode="numeric" value="${u.aiCap ?? ''}" placeholder="${A.settings.aiCap}"><button type="button" class="btn sm" data-act="xucap" data-id="${u.id}">${__('Guardar')}</button></div>
  <div class="section" style="margin-top:14px">${__('Su ficha en tu red')}</div>
  <label for="xu-c-q">${__('Es esta persona de tu red')}</label>${cpick('xu-c', { value: u.contactId, exclude: memberFichas(u.id), label: __('Su ficha en tu red') })}
  ${cur ? `<label class="check" style="margin:6px 0 0;padding:0"><input type="checkbox" id="xu-merge" checked><span class="small">${__('Unir con la ficha que tiene hoy ({0}): pasan sus encuentros, vínculos e intros', esc(cur.name))}</span></label>` : ''}
  <div class="tiny muted" style="margin-top:4px;line-height:1.45">${__('Sirve si al aceptar quedó con una ficha nueva y ya la tenías cargada. Sin unir, la ficha de hoy queda como un contacto más.')}</div>
  <button type="button" class="btn full" style="margin-top:8px" data-act="xulink" data-id="${u.id}">${__('Atar a esta ficha')}</button>
  <div class="section" style="margin-top:14px">${__('Si olvidó su contraseña')}</div>
  <button type="button" class="btn full" data-act="xureset" data-id="${u.id}">${__('Crear link para que elija una nueva')}</button>
  <div id="xu-reset"></div>
  <div class="tiny muted" style="margin-top:4px;line-height:1.45">${__('El link sirve una sola vez y vence en 24 horas. Vos no ves su contraseña. Al usarlo se cierran sus sesiones abiertas.')}</div>
  <div class="col" style="margin-top:14px"><button type="button" class="btn full" data-act="xpause" data-id="${u.id}" data-v="${u.status === 'paused' ? 'active' : 'paused'}">${u.status === 'paused' ? __('Devolverle el acceso') : __('Pausar su acceso')}</button>
  <button type="button" class="btn full danger" data-act="xuserdel" data-id="${u.id}">${__('Borrar su cuenta y su red')}</button></div>
  <div class="tiny muted" style="margin-top:10px;line-height:1.45">${__('En pausa no puede entrar, pero su red sigue guardada y la seguís viendo. Borrar la cuenta elimina su red para siempre; en tu red sigue como contacto. Sus datos completos solo los puede bajar esa persona, desde sus Ajustes.')}</div>
  <div class="row sheet-actions"><button type="button" class="btn grow" data-act="close">${__('Cerrar')}</button></div>`);
}

function sheetInviteFicha(i) {
  openSheet(`<h2>${__('Invitación de {0}', esc(i.name || __('sin nombre')))}</h2>
  <label for="xv-c-q">${__('Es esta persona de tu red')}</label>${cpick('xv-c', { value: i.contactId, none: __('Es alguien nuevo'), exclude: memberFichas(), label: __('Su ficha en tu red') })}
  <div class="tiny muted" style="margin-top:4px;line-height:1.45">${__('Al aceptar queda atada a esa ficha (como Cercano), con todo lo que ya anotaste, en vez de crear una nueva. El link no cambia.')}</div>
  <div class="row sheet-actions"><button type="button" class="btn grow" data-act="close">${__('Cerrar')}</button><button type="button" class="btn primary grow" data-act="xinvlink" data-id="${i.id}">${__('Guardar')}</button></div>`);
}

// ---------- acciones ----------
document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('g[data-act="xsel"]')) { e.preventDefault(); e.target.dispatchEvent(new MouseEvent('click', { bubbles: true })); } });
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]'); if (!el) return; const a = el.dataset.act, d = el.dataset;
  if (a[0] !== 'x') return;
  const fail = (err) => toast(err.message || __('No se pudo'));
  try {
    switch (a) {
      case 'xsel': S.extSel = S.extSel === +d.id ? null : +d.id; S.extP = null; return render();
      case 'xperson': S.extP = S.extP === +d.k ? null : +d.k; return render();
      case 'xchip': S.extChip = d.v; return render();
      case 'xmem': S.extMem = d.v ? +d.v : null; return render();
      case 'xfind': S.extMem = +d.v; S.extChip = 'todos'; return go('extendida/buscar');
      case 'xtab': S.admTab = d.v; return render();
      case 'xreload': S.admErr = null; return render();
      case 'xinvite': return sheetInvite(d.id ? C(+d.id) : null);
      case 'xinvitego': el.disabled = true; try { await inviteCreate(el); } finally { el.disabled = false; } return;
      case 'xcomnew': {
        const nm = document.getElementById('xc-name'); const name = nm ? nm.value.trim() : (S.adm?.community?.name || '');
        if (!name) { toast(__('Ponele un nombre a la comunidad')); nm?.focus(); return; }
        if (!nm && !confirm(__('¿Crear un link nuevo? El anterior deja de servir.'))) return;
        const r = await api('POST', '/api/admin/community', { name, max: +(document.getElementById('xc-max')?.value || S.adm?.community?.max || 100), days: +(document.getElementById('xc-days')?.value || 30) });
        await loadAdmin(); try { await navigator.clipboard.writeText(location.origin + r.path); toast(__('Link copiado: mandalo al grupo')); } catch (_) { toast(__('Link listo')); } return;
      }
      case 'xcomdel': if (!confirm(__('¿Anular el link de la comunidad? Quienes ya se sumaron siguen adentro.'))) return; await api('DELETE', '/api/admin/community'); return loadAdmin();
      case 'xinvdel': if (!confirm(__('¿Anular esta invitación? El link deja de servir.'))) return; await api('DELETE', '/api/admin/invites/' + d.id); return loadAdmin();
      case 'xinvficha': { const i = S.adm?.invites.find((x) => x.id === +d.id); if (i) sheetInviteFicha(i); return; }
      case 'xinvlink': { const cid = cpVal('xv-c')[0] || null; await api('PUT', '/api/admin/invites/' + d.id, { contactId: cid }); closeSheet(); toast(cid ? __('Al aceptar queda atada a {0}', C(cid).name) : __('Al aceptar se crea una ficha nueva')); return loadAdmin(); }
      case 'xulink': { const u = S.adm?.users.find((x) => x.id === +d.id); const cid = cpVal('xu-c')[0]; if (!u) return; if (!cid) return toast(__('Elegí su ficha'));
        if (cid === u.contactId) return toast(__('Ya está atada a esa ficha'));
        const cur = C(u.contactId); const merge = document.getElementById('xu-merge') ? document.getElementById('xu-merge').checked : true;
        if (cur && merge && !confirm(__('¿Unir «{0}» con «{1}»? Queda una sola ficha, con todo lo de las dos. No se puede deshacer.', cur.name, C(cid).name))) return;
        await api('PUT', `/api/admin/users/${u.id}/contact`, { contactId: cid, merge }); closeSheet(); toast(__('Listo: la ficha de {0} ahora es {1}', firstName(u.name), C(cid).name)); await loadAdmin(); return reload(true).then(render); }
      case 'xhost': return sheetHost();
      case 'xseeds': return sheetSeeds();
      case 'xsame': { const id = +d.id || 0; await api('POST', '/api/ext/same', { ks: String(d.ks || '').split(',').filter(Boolean), id });
        toast(id ? __('Listo: es {0}, ya está en tu red', cname(id)) : __('Listo, no es la misma persona')); S.extP = null; return reload(true).then(render); }
      case 'xseedsgo': { const boxes = [...document.querySelectorAll('input[name=xseed]')]; const none = d.v === 'none';
        const add = none ? [] : boxes.filter((b) => b.checked).map((b) => b.value); const skip = boxes.map((b) => b.value).filter((k) => !add.includes(k));
        const r = await api('POST', '/api/account/seeds', { add, skip }); S.seeds = undefined; closeSheet();
        toast(r.created ? __('Sumaste {0} a tu red', plural(r.created, __('persona'), __('personas'))) : __('Listo, no se vuelven a sugerir')); return reload(true).then(render); }
      case 'xhostcard': { const v = (k) => (document.getElementById('hc-' + k)?.value || '').trim(); const nm = v('name'); if (!nm) { document.getElementById('hc-name')?.focus(); return toast(__('Tu nombre es lo mínimo: así entienden que sos vos')); }
        if (nm !== myName()) { await api('PUT', '/api/settings', { myName: nm }); S.data.settings = { ...(S.data.settings || {}), myName: nm }; }
        const r = await api('PUT', '/api/admin/settings', { hostCard: { email: v('email'), phone: v('phone'), rubro: v('rubro'), role: v('role'), company: v('company'), city: v('city'), contactPref: v('contactPref') } });
        if (r && r.error) return toast(r.error); toast(__('Guardado: así te ven tus invitados')); return loadAdmin(); }
      case 'xhostgo': { const cid = cpVal('xh-c')[0]; const h = hostFicha(); if (!cid) return toast(__('Elegí su ficha')); if (h && cid === h.id) return toast(__('Ya es esa ficha'));
        const merge = document.getElementById('xh-merge') ? document.getElementById('xh-merge').checked : true;
        if (h && merge && !confirm(__('¿Unir «{0}» con «{1}»? Queda una sola ficha, con todo lo de las dos. No se puede deshacer.', h.name, C(cid).name))) return;
        await api('PUT', '/api/account/host', { contactId: cid, merge }); closeSheet(); toast(__('Listo: {0} es quien te invitó', C(cid).name)); return reload(true).then(render); }
      case 'xuser': { const u = S.adm?.users.find((x) => x.id === +d.id); if (u) sheetUser(u); return; }
      case 'xucap': { const v = document.getElementById('xu-cap').value.trim(); if (v !== '' && !/^\d+$/.test(v)) return toast(__('Poné un número, o dejalo vacío para usar el tope general')); await api('PUT', '/api/admin/users/' + d.id, { aiCap: v === '' ? null : +v }); closeSheet(); toast(__('Tope guardado')); return loadAdmin(); }
      case 'xureset': { const u = S.adm?.users.find((x) => x.id === +d.id); if (!u) return; const r = await api('POST', `/api/admin/users/${u.id}/reset`); const url = location.origin + r.path;
        const msg = __('Hola {0}! Con este link elegís una contraseña nueva para Red (sirve una vez, por 24 horas): {1}', firstName(u.name), url); const c = C(u.contactId); const wa = c ? K.digits(K.phonesOf(c)[0] || '') : '';
        const out = document.getElementById('xu-reset'); if (out) out.innerHTML = `<div class="card row" style="margin-top:8px"><span class="grow small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(url)}</span><button type="button" class="btn sm" data-act="copy" data-v="${esc(url)}">${__('Copiar')}</button></div>
    <a class="btn primary full" style="text-decoration:none;margin-top:8px" href="https://wa.me/${wa}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">${__('Mandar por WhatsApp')}</a>`;
        return; }
      case 'xpause': await api('PUT', '/api/admin/users/' + d.id, { status: d.v }); closeSheet(); toast(d.v === 'paused' ? __('Acceso en pausa') : __('Acceso devuelto')); await loadAdmin(); return reload().then(render);
      case 'xuserdel': { const u = S.adm?.users.find((x) => x.id === +d.id); if (!u || !confirm(__('¿Borrar la cuenta de {0} y toda su red? No se puede deshacer. Si quiere una copia, que baje un backup desde sus Ajustes antes.', u.name))) return;
        await api('DELETE', '/api/admin/users/' + u.id); closeSheet(); toast(__('Cuenta borrada')); S.extSel = null; S.extMem = null; await loadAdmin(); return reload(true).then(render); }
      case 'xopencomms': if (el.checked && !confirm(__('¿Prender la página pública? Cualquiera en internet va a poder hacerse una cuenta en este servidor.'))) { el.checked = false; return; } await api('PUT', '/api/admin/settings', { openComms: el.checked }); toast(el.checked ? __('Página pública prendida') : __('Página pública apagada')); return loadAdmin();
      case 'xpro': await api('PUT', '/api/admin/settings', { pro: el.checked }); S.me = { ...S.me, pro: el.checked }; try { localStorage.setItem('red.me', JSON.stringify(S.me)); } catch (_) {} S.pro = null; toast(el.checked ? __('Red PRO prendida') : __('Red PRO apagada: queda LITE')); await loadAdmin(); return render();
      case 'xbudget': await api('PUT', '/api/admin/settings', { aiBudget: document.getElementById('xbudget').value.trim() }); toast(__('Presupuesto guardado')); return loadAdmin();
      case 'xbudgethard': await api('PUT', '/api/admin/settings', { aiBudgetHard: el.checked }); toast(el.checked ? __('Al 100 % se corta todo') : __('Al 100 % lo tuyo sigue')); return loadAdmin();
      case 'xcapusd': await api('PUT', '/api/admin/settings', { aiCapUsd: document.getElementById('xcapusd').value.trim() }); toast(__('Tope guardado')); return loadAdmin();
      case 'xagentfast': await api('PUT', '/api/admin/settings', { agentFast: el.checked }); toast(el.checked ? __('Consultas simples con el modelo rápido') : __('El copiloto usa siempre el modelo principal')); return loadAdmin();
      case 'xcapall': { const v = document.getElementById('xcap').value.trim(); if (!/^\d+$/.test(v)) return toast(__('Poné un número (0 = sin IA para los invitados)')); await api('PUT', '/api/admin/settings', { aiCap: +v }); } toast(__('Tope guardado')); return loadAdmin();
      case 'xshare': { const on = el.checked;
        if (on && !confirm(__('Cada invitado va a ver las redes de los demás (no la tuya), y a todos les llega un aviso del cambio. ¿Seguir?'))) { el.checked = false; return; }
        await api('PUT', '/api/admin/settings', { shareOthers: on }); toast(on ? __('Listo: se les avisó a los invitados') : __('Listo: cada invitado ve solo su red')); return loadAdmin(); }
      case 'xshare-net': { const on = d.v === 'on';
        if (on && !confirm(__('{0} va a ver de cada contacto tuyo la empresa, el rubro, qué ofrece y la ciudad (sin nombres, teléfonos, mails, notas ni privados). ¿Seguir?', S.acct?.host || __('Quien administra')))) return;
        await api('POST', '/api/account/share', { on }); S.acct = null; toast(on ? __('Listo: ve tu red, sin nombres') : __('Listo: ya no ve tu red')); return render(); }
      case 'xnames': { const on = d.v === 'on';
        if (on && !confirm(__('Quien te invitó va a ver el nombre de cada contacto tuyo (menos los privados). ¿Seguir?'))) return;
        await api('POST', '/api/account/names', { on }); S.acct = null; toast(on ? __('Listo: ve los nombres de tus contactos') : __('Listo: ya no ve los nombres')); return render(); }
      case 'xvig': case 'xvigask': { const on = d.v === 'on';
        await api('POST', '/api/account/vig', { on }); S.acct = null; if (a === 'xvigask') closeSheet();
        toast(on ? __('Listo: ve si estás en contacto, en rangos') : a === 'xvigask' ? __('Listo: no se lo mostramos. Lo podés cambiar en Tu cuenta') : __('Listo: ya no lo ve')); return render(); }
      case 'xpass': { const cur = prompt(__('Tu contraseña actual')); if (!cur) return; const nx = prompt(__('La contraseña nueva (8 caracteres o más)')); if (!nx) return; await api('POST', '/api/account/password', { current: cur, next: nx }); return toast(__('Contraseña cambiada')); }
      case 'xacctdel': { if (!confirm(__('¿Borrar tu cuenta y toda tu red? No se puede deshacer. Si querés una copia, bajá un backup antes.'))) return; const pw = prompt(__('Para confirmar, escribí tu contraseña')); if (!pw) return;
        await api('POST', '/api/account/delete', { password: pw }); ['red.queue', 'red.tmpmap', 'red.jobs', 'red.who', 'red.me'].forEach((k) => { try { localStorage.removeItem(k); } catch (_) {} }); await IDB.del('cache').catch(() => {}); location.href = '/'; return; }
    }
  } catch (err) { fail(err); if (a === 'xshare') el.checked = !el.checked; }
});
