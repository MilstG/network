/* Red — invitados, red extendida y administración. Usa lo que define app.js (S, K, api, esc, openSheet…). */
const { S, K, C, cname, vig, norm, api, toast, openSheet, closeSheet, render, go, header, shell, firstName, fmtDate, CLOSE, rubrosOf, route, daysSince, initials, esc, reload, IDB, cpick, cpVal, peerTitle, peerSub, peerDesc } = window.RedApp;
const MEMBER_COLORS = ['var(--amber)', 'var(--teal)', 'var(--violet)', 'var(--pink)', 'var(--green)', 'var(--frost)', 'var(--red)', 'var(--t-ok)'];
const members = () => S.data.members || [];
const isOwner = () => !S.me || S.me.admin !== false; // quien administra esta Red (el resto son invitados)
const memberColor = (m) => MEMBER_COLORS[Math.max(0, members().indexOf(m)) % MEMBER_COLORS.length];
const memberById = (uid) => members().find((m) => m.member === +uid);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// Qué tan vigente está tu vínculo con el invitado (solo lo sabe quien administra, que lo tiene como contacto).
// Es un dato tuyo: no viaja a nadie ni dice nada del vínculo del invitado con su gente.
const memberLink = (m) => (m && m.contactId && C(m.contactId) ? vig(C(m.contactId)).link : null);
const LINK_BONUS = { vigente: 0.5, tibia: 0, vieja: -0.5, sin_registro: 0 };
// Cuánto vale llegar por un invitado: cuán bien conoce a la persona, si están en contacto (vg; sin dato cuenta como
// "sin registro") y cómo está tu vínculo con el invitado. Las mismas unidades que el camino más cálido de tu red.
const viaScore = (v) => (v.cl || 2) - K.vigenciaCost(v.vg) + (LINK_BONUS[memberLink(v.m)] || 0);
const bestVia = (e) => e.via.slice().sort((a, b) => viaScore(b) - viaScore(a))[0];
const VG_SHOWN = new Set(['vigente', 'tibia', 'vieja']);
const SHARED_FIELDS = 'empresa, rubro, qué ofrece, ciudad y cuán bien la conoce'; // el nombre no: solo si el invitado lo prende

// ---------- índice de las redes extendidas ----------
// Una entrada por persona (si dos invitados conocen a la misma, es una sola), con por quién llegás, si ya está en tu red
// y por qué te puede interesar: calza con un pedido abierto, con una idea, con lo que busca alguien cercano, cubre un
// rubro que no tenés o la conocen varios.
function extIndex() {
  const key = [S.data.membersKey || members().length, S.peerIdx?.key || '', S.data.requests.map((r) => r.id + (r.status || '') + String(r.need || '').length).join(','), S.data.ideas.map((i) => i.id + ':' + (i.needs || []).length).join(','), S.data.contacts.length, S.data.interactions.length].join('|');
  if (S.extIdx?.key === key && S.extIdx.src === S.data.members) return S.extIdx; // si llegó otra copia de las redes, se rearma
  const byG = new Map(); const list = []; S.extP = null; // el índice cambió: lo elegido en el mapa ya no vale
  members().forEach((m) => (m.people || []).forEach((p, i) => {
    let e = p.g != null ? byG.get(p.g) : null; // g: la misma persona en la red de varios invitados (lo cruza el servidor)
    if (!e) { e = { n: p.n || '', co: p.co || '', r: p.r || '', ro: p.ro || '', o: p.o || '', ci: p.ci || '', cl: 0, via: [], mine: null, pct: 0, maybe: null, seed: [], ks: [], why: [], score: 0 }; list.push(e); }
    if (p.g != null) byG.set(p.g, e);
    if (!e.via.some((v) => v.m === m)) e.via.push({ m, cl: p.cl || 2, vg: p.vg || null }); // vg: si el invitado está en contacto con esa persona (si lo aceptó)
    e.cl = Math.max(e.cl, p.cl || 2);
    ['n', 'co', 'r', 'ro', 'o', 'ci'].forEach((f) => { if (!e[f] && p[f]) e[f] = p[f]; });
    const mine = p.m || S.peerIdx?.mineOf?.get(m.id + ':' + i); if (mine && C(mine)) { e.mine = mine; if (p.c) e.pct = Math.max(e.pct, p.c); else e.sure = true; } // sin c: lo confirma un teléfono, un mail o vos
    // k: la clave de esa persona para contestar "es la misma / no es"; pm + c: se parece a un contacto tuyo (c: % de certeza);
    // s: tu invitado la sumó porque vos marcaste que la conoce
    if (p.k) e.ks.push(p.k);
    if (p.pm && C(p.pm) && (!e.maybe || p.c > e.maybe.pct)) e.maybe = { id: p.pm, pct: p.c || 0 };
    if (p.s && !e.seed.includes(m)) e.seed.push(m);
  }));
  list.forEach((e) => { if (e.mine) e.maybe = null; if (e.sure) e.pct = 0; });
  const fresh = list.filter((e) => !e.mine);
  const short = (t) => (String(t).length > 60 ? String(t).slice(0, 58) + '…' : String(t));
  const tag = (text, why, kind, w, max = 6) => K.peerMatches(fresh, text || '').slice(0, max).forEach((e, i) => { if (e.why.some((x) => x.text === why)) return; e.why.push({ kind, text: why }); e.score += Math.max(0.5, w - i * 0.3); });
  S.data.requests.filter((r) => r.status !== 'resuelto').slice(0, 40).forEach((r) => tag(r.need, `${r.fromId && C(r.fromId) ? 'Por el pedido de ' + firstName(cname(r.fromId)) : 'Por tu pedido'}: ${short(r.need)}`, 'pedido', 5));
  S.data.ideas.forEach((i) => (i.needs || []).filter((n) => n && n.label && !n.contactId).forEach((n) => tag(n.label, `Por tu idea «${short(i.title)}»: ${short(n.label)}`, 'pedido', 4)));
  S.data.contacts.filter((c) => !c.private && (c.closeness || 2) >= 3 && String(c.seeks || '').trim()).slice(0, 80).forEach((c) => tag(c.seeks, `${firstName(c.name)} busca: ${short(c.seeks)}`, 'pedido', 2.5, 3));
  const myRubros = new Set(S.data.contacts.flatMap((c) => rubrosOf(c).map((r) => norm(r.name).trim())));
  fresh.forEach((e) => {
    const gap = String(e.r).split(',').map((x) => x.trim()).filter(Boolean).find((x) => !myRubros.has(norm(x)));
    if (gap) { e.why.push({ kind: 'hueco', text: `${gap}: no tenés a nadie de ese rubro` }); e.score += 2; }
    if (e.via.length > 1) { e.why.push({ kind: 'varios', text: `La conocen ${e.via.map((v) => firstName(v.m.from)).join(' y ')}` }); e.score += 3; }
    e.score += Math.max(...e.via.map(viaScore)) / 3;
  });
  list.forEach((e) => e.why.sort((a, b) => (a.kind === 'pedido' ? 0 : 1) - (b.kind === 'pedido' ? 0 : 1)));
  S.extIdx = { key, list, fresh, src: S.data.members };
  return S.extIdx;
}
const EXT_CHIPS = [['todos', 'Interesantes'], ['pedido', 'Para tus pedidos'], ['hueco', 'Huecos de tu red'], ['varios', 'Los conocen 2 o más'], ['quizas', 'Puede que ya conozcas'], ['comun', 'Ya están en tu red']];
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
  if (e.mine) {
    const who = `<b>${esc(cname(e.mine))}</b>`;
    if (e.seed.length) return `<div class="tiny" style="color:var(--teal)">Ya está en tu red: ${who}. ${esc(e.seed.map((m) => firstName(m.from)).join(' y '))} ${e.seed.length > 1 ? 'la sumaron' : 'la sumó'} porque marcaste que se conocen.</div>`;
    if (!e.pct) return `<div class="tiny" style="color:var(--teal)">Ya está en tu red: ${who}</div>`;
    return `<div class="tiny" style="color:var(--teal)">Ya está en tu red: ${who} · ${e.pct}% de certeza, por el nombre</div><div class="row" style="gap:6px;margin-top:4px"><button class="btn sm" data-act="xsame" data-ks="${ks}" data-id="0">No es</button></div>`;
  }
  if (e.maybe) return `<div class="tiny" style="color:var(--amber)">Puede que ya la conozcas: se parece a <b>${esc(cname(e.maybe.id))}</b> · ${e.maybe.pct}% de certeza</div>
    <div class="row" style="gap:6px;margin-top:4px"><button class="btn sm" data-act="xsame" data-ks="${ks}" data-id="${e.maybe.id}">Es la misma</button><button class="btn sm" data-act="xsame" data-ks="${ks}" data-id="0">No es</button></div>`;
  return '';
}
function extRow(e) {
  const best = bestVia(e); const bl = memberLink(best.m);
  const k = extIndex().list.indexOf(e);
  return `<div class="card row" style="align-items:flex-start"><div class="grow small" style="min-width:0"><b>${esc(peerTitle(e))}</b>
    <div class="tiny muted">${esc(peerSub(e) || (e.n ? 'Sin datos de a qué se dedica' : e.ro || e.r || e.co ? '' : 'Sin datos de a qué se dedica'))}</div>
    <div class="tiny" style="color:var(--tx2)">${e.via.map((v) => `<span aria-hidden="true" style="color:${memberColor(v.m)}">●</span> Vía ${esc(firstName(v.m.from))} · ${esc(CLOSE[(v.cl || 2) - 1].toLowerCase())}${VG_SHOWN.has(v.vg) ? ' · ' + esc(K.VIG_LINK_LABEL[v.vg]) : ''}`).join(' &nbsp; ')}</div>
    ${bl === 'tibia' || bl === 'vieja' ? `<div class="tiny muted">Con ${esc(firstName(best.m.from))}: ${esc(K.VIG_LINK_LABEL[bl])}</div>` : ''}
    ${e.why.slice(0, 2).map((w) => `<div class="tiny" style="color:var(--teal)">${esc(w.text)}</div>`).join('')}
    ${e.o ? `<div class="tiny muted">Ofrece: ${esc(e.o)}</div>` : ''}
    ${sameLine(e)}</div>
    ${e.mine ? `<button class="btn sm" data-go="contacto/${e.mine}">Ver ficha</button>` : `<button class="btn sm" data-act="peerask" data-peer="${best.m.id}" data-n="${esc(peerDesc(e))}"${e.n ? '' : ' data-anon="1"'} data-k="${k}">Pedir intro</button>`}</div>`;
}
function drawExt() {
  const box = document.getElementById('xres'); if (!box) return;
  const L = extResults(S.extQ, S.extChip || 'todos', S.extMem);
  const cnt = document.getElementById('xcount');
  if (cnt) cnt.textContent = String(S.extQ || '').trim() ? plural(L.length, 'resultado', 'resultados') : plural(L.length, 'persona', 'personas');
  box.innerHTML = L.length ? L.slice(0, 60).map(extRow).join('') + (L.length > 60 ? `<div class="tiny muted" style="text-align:center;padding:8px">Y ${L.length - 60} más: afiná la búsqueda para verlas.</div>` : '')
    : `<div class="card small muted" style="line-height:1.45">Nadie en esas redes coincide. Probá con un rubro, un rol, una empresa o una ciudad.</div>`;
}
const extTabs = (on) => `<div class="seg" style="grid-template-columns:repeat(2,1fr);margin-bottom:12px"><button class="${on === 'mapa' ? 'on' : ''}" data-go="extendida"${on === 'mapa' ? ' aria-current="page"' : ''}>Mapa</button><button class="${on === 'buscar' ? 'on' : ''}" data-go="extendida/buscar"${on === 'buscar' ? ' aria-current="page"' : ''}>Buscar</button></div>`;
const extNote = () => `<div class="tiny muted" style="margin-top:10px;line-height:1.45">De cada persona ves ${SHARED_FIELDS.replace('la conoce', 'la conoce quien te la comparte')}${isOwner() ? '; el nombre, solo si ese invitado eligió mostrártelo' : ', sin nombres'}. Nunca teléfonos, mails, notas ni contactos privados: para llegar, se lo pedís a quien la conoce.</div>`;

// ---------- pantallas ----------
function vExt(id, sub) {
  const ms = members();
  if (!ms.length) return shell(header('Red extendida') + `<div class="card small" style="line-height:1.5">${isOwner() ? 'Todavía no invitaste a nadie. Cuando alguien que invites cree su cuenta, acá vas a ver su red: a quiénes llegás a través de esa persona.' : 'Acá vas a ver las redes de otros invitados si quien administra esta Red lo habilita.'}</div>${isOwner() ? '<button class="btn primary full" data-go="admin">Invitar a alguien</button>' : ''}`, 'form');
  if (id && /^\d+$/.test(id)) return vExtMember(+id);
  return id === 'buscar' ? vExtSearch() : vExtMap();
}
function vExtSearch() {
  const chip = S.extChip || 'todos'; const ms = members();
  setTimeout(() => { const q = document.getElementById('xq'); if (!q) return; q.addEventListener('input', () => { S.extQ = q.value; drawExt(); }); drawExt(); if (matchMedia('(pointer:fine)').matches) q.focus(); });
  return shell(header('Red extendida') + extTabs('buscar') + `
  <input id="xq" type="search" placeholder="Ej: abogada societaria, vinos en Mendoza, una empresa…" value="${esc(S.extQ || '')}" aria-label="Buscar en las redes de tus invitados">
  <div class="chips" style="margin-top:8px">${EXT_CHIPS.map(([k, l]) => `<button class="chip ${chip === k ? 'on' : ''}" data-act="xchip" data-v="${k}" aria-pressed="${chip === k}">${l}</button>`).join('')}</div>
  ${ms.length > 1 ? `<div class="chips"><button class="chip ${!S.extMem ? 'on' : ''}" data-act="xmem" data-v="" aria-pressed="${!S.extMem}">Todas las redes</button>${ms.map((m) => `<button class="chip ${S.extMem === m.member ? 'on' : ''}" data-act="xmem" data-v="${m.member}" aria-pressed="${S.extMem === m.member}"><span aria-hidden="true" style="color:${memberColor(m)}">●</span>${esc(firstName(m.from))}</button>`).join('')}</div>` : ''}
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
    nodes += `<g class="clickable" data-act="xsel" data-id="${m.member}" role="button" tabindex="0" aria-pressed="${sel === m.member}" aria-label="Ver la red de ${esc(m.from)}" opacity="${dim ? 0.5 : 1}"><circle cx="${mx}" cy="${my}" r="22" fill="transparent"/><circle cx="${mx}" cy="${my}" r="17" fill="${col}" stroke="${sel === m.member ? 'var(--tx)' : 'var(--bg)'}" stroke-width="3"/><text x="${mx}" y="${my}" text-anchor="middle" dominant-baseline="central" font-size="13" font-weight="700" fill="#0F1115">${esc(initials(m.from).slice(0, 2))}</text><text x="${lx}" y="${(+ly + (up ? -25 : 33)).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--tx)" stroke="var(--bg)" stroke-width="3" paint-order="stroke">${esc(firstName(m.from))}</text></g>`;
  });
  return `<svg viewBox="0 0 400 400" style="width:100%;max-width:560px;display:block;margin:0 auto" role="group" aria-label="Mapa de redes extendidas: vos en el centro, tus invitados alrededor y la gente de cada uno afuera">
    <circle cx="${cx}" cy="${cy}" r="${RM}" fill="none" stroke="var(--line2)" stroke-dasharray="3 4"/><circle cx="${cx}" cy="${cy}" r="192" fill="none" stroke="var(--line)" stroke-dasharray="3 4"/>
    ${edges}${dots}${more}<circle cx="${cx}" cy="${cy}" r="20" fill="var(--tx)"/><text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="central" font-size="11" font-weight="700" fill="var(--on-tx)">Vos</text>${nodes}</svg>`;
}
function memberStats(m) {
  const L = extIndex().list.filter((e) => e.via.some((v) => v.m === m));
  return { all: L, total: L.length, common: L.filter((e) => e.mine).length, fresh: L.filter((e) => !e.mine).length, maybe: L.filter((e) => !e.mine && e.maybe).length, seeded: L.filter((e) => e.mine && e.seed.includes(m)) };
}
function vExtMap() {
  const ms = members(); const idx = extIndex(); const m = S.extSel ? memberById(S.extSel) : null; const e = S.extP != null ? idx.list[S.extP] : null;
  let b = header('Red extendida') + extTabs('mapa') + `<div class="small" style="color:var(--tx2);margin-bottom:6px">Llegás a <b style="color:var(--tx)">${plural(idx.fresh.length, 'persona más', 'personas más')}</b> a través de ${isOwner() ? plural(ms.length, 'invitado', 'invitados') : plural(ms.length, 'red', 'redes')}.</div>`;
  b += extMapSvg();
  b += `<div class="row tiny muted" style="gap:14px;flex-wrap:wrap;margin:6px 0 12px"><span>● Ya está en tu red</span><span>○ Nueva para vos</span><span>◉ La conocen dos o más</span></div>`;
  if (e) b += `<div class="tiny muted" style="margin-bottom:4px">Elegiste en el mapa</div>` + extRow(e);
  if (m) {
    const st = memberStats(m); const groups = rubroGroups(st.all).slice(0, 3).map((g) => g.name).join(', ');
    b += `<div class="card col"><div class="row" style="gap:10px"><div class="av" style="background:${memberColor(m)};color:#0F1115">${esc(initials(m.from))}</div><div class="grow"><div class="b">${esc(m.from)}</div><div class="tiny muted">Usa Red desde el ${fmtDate(m.at)}${m.status === 'paused' ? ' · acceso en pausa' : ''}</div></div></div>
      <div class="statrow" style="grid-template-columns:repeat(3,minmax(0,1fr));margin:0"><div class="card" style="margin:0"><div class="b">${st.total}</div><div class="tiny muted">te comparte</div></div><div class="card" style="margin:0"><div class="b">${st.common}</div><div class="tiny muted">en común</div></div><div class="card" style="margin:0"><div class="b">${st.fresh}</div><div class="tiny muted">nuevas para vos</div></div></div>
      ${groups ? `<div class="small" style="color:var(--tx2)">Te abre: ${esc(groups)}</div>` : ''}
      <div class="row"><button class="btn sm primary grow" data-go="extendida/${m.member}">Ver su red</button><button class="btn sm grow" data-act="xfind" data-v="${m.member}">Buscar en su red</button></div></div>`;
  } else if (!e) b += `<div class="card small muted" style="line-height:1.45">Tocá a ${isOwner() ? 'un invitado' : 'alguien'} para ver a quiénes llegás por esa persona, o un punto para ver quién es.</div>`;
  return shell(b + extNote(), 'form');
}
function rubroGroups(list) {
  const mine = new Set(S.data.contacts.flatMap((c) => rubrosOf(c).map((r) => norm(r.name).trim()))); const by = new Map();
  list.forEach((e) => { const r = String(e.r).split(',')[0].trim() || 'Sin rubro'; const k = norm(r); if (!by.has(k)) by.set(k, { name: r, n: 0, gap: r !== 'Sin rubro' && !mine.has(k) }); by.get(k).n++; });
  return [...by.values()].sort((a, b) => b.n - a.n);
}
function vExtMember(uid) {
  const m = memberById(uid); if (!m) return shell(header('Red extendida') + '<div class="empty">Esa red ya no está.</div>', 'form');
  const st = memberStats(m); const groups = rubroGroups(st.all); const top = groups.slice(0, 6); const max = top[0]?.n || 1;
  const good = st.all.filter((e) => !e.mine && e.why.some((w) => w.kind === 'pedido')).sort((a, b) => b.score - a.score).slice(0, 5);
  const common = st.all.filter((e) => e.mine);
  setTimeout(() => { const q = document.getElementById('xmq'); const box = document.getElementById('xmres'); if (!q || !box) return;
    const draw = () => { const L = q.value.trim() ? K.peerMatches(st.all, q.value) : st.all.slice().sort((a, b) => !!a.mine - !!b.mine || b.score - a.score); box.innerHTML = L.slice(0, 80).map(extRow).join('') + (L.length > 80 ? `<div class="tiny muted" style="text-align:center;padding:8px">Y ${L.length - 80} más: escribí para filtrar.</div>` : '') || '<div class="card small muted">Nadie coincide.</div>'; };
    q.addEventListener('input', draw); draw(); });
  seedAck(m); // ya viste a quiénes sumó: el aviso de Hoy se va
  const maybe = st.all.filter((e) => !e.mine && e.maybe).sort((a, b) => b.maybe.pct - a.maybe.pct);
  let b = header(`La red de ${esc(firstName(m.from))}`) + `<div class="small" style="color:var(--tx2)">${plural(st.total, 'persona', 'personas')} · ${st.common} en común · ${st.fresh} nuevas para vos</div>`;
  if (m.contactId && C(m.contactId)) b += `<button class="btn sm" style="margin-top:8px" data-go="contacto/${m.contactId}">Ficha de ${esc(firstName(m.from))}</button>`;
  if (top.length) b += `<div class="section">Sus grupos</div><div class="card col">${top.map((g) => `<div><div class="row small" style="gap:8px"><span class="grow">${esc(g.name)}</span>${g.gap ? '<span class="tag" style="background:var(--tv-bg);color:var(--tv)">hueco en tu red</span>' : ''}<span class="muted">${g.n}</span></div><div style="height:6px;border-radius:3px;background:var(--line);margin-top:4px"><div style="height:6px;border-radius:3px;background:${memberColor(m)};width:${Math.max(4, Math.round((100 * g.n) / max))}%"></div></div></div>`).join('')}</div>`;
  if (good.length) b += `<div class="section">Cubren algo que hoy buscás</div>` + good.map(extRow).join('');
  if (m.seedN) b += `<div class="section">Los que marcaste que conoce</div><div class="card col"><div class="small" style="line-height:1.45">Le sugerimos ${plural(m.seedN, 'persona', 'personas')} de tu red. ${st.seeded.length ? `Sumó a <b>${st.seeded.length}</b>: ya figuran en su red y acá, en común.` : 'Todavía no sumó a ninguna.'}</div>
    ${st.seeded.length ? `<div class="tags">${st.seeded.slice(0, 40).map((e) => `<button class="tag clickable" style="border:none" data-go="contacto/${e.mine}">${esc(cname(e.mine))}</button>`).join('')}</div>` : ''}</div>`;
  if (maybe.length) b += `<div class="section">Puede que ya los conozcas · ${maybe.length}</div><div class="tiny muted" style="margin:-4px 0 8px;line-height:1.45">Se parecen a alguien de tu red por el nombre, sin un teléfono o mail que lo confirme. Decí si es la misma persona y no te la vuelvo a ofrecer para una intro.</div>` + maybe.slice(0, 8).map(extRow).join('');
  if (common.length) b += `<div class="section">En común · ${common.length}</div><div class="card"><div class="tags">${common.slice(0, 30).map((e) => `<button class="tag clickable" style="border:none" data-go="contacto/${e.mine}">${esc(cname(e.mine))}</button>`).join('')}</div></div>`;
  b += `<div class="section">Toda su red</div><input id="xmq" type="search" placeholder="Filtrar por rubro, rol, empresa o ciudad" aria-label="Filtrar la red de ${esc(m.from)}" style="margin-bottom:8px"><div id="xmres"></div>${extNote()}`;
  return shell(b, 'form');
}

// ---------- lo que aparece en otras pantallas ----------
function extBanner() {
  const ms = members(); if (!ms.length) return '';
  return `<button class="banner" data-go="extendida">Red extendida: llegás a <b>${plural(extIndex().fresh.length, 'persona más', 'personas más')}</b> por ${isOwner() ? plural(ms.length, 'invitado', 'invitados') : plural(ms.length, 'red', 'redes')} ›</button>`;
}
const extSearchLink = () => (members().length ? `<button class="btn sm full" style="margin-bottom:10px" data-go="extendida/buscar">Buscar también en redes extendidas · ${plural(extIndex().fresh.length, 'persona', 'personas')}</button>` : '');
function extContactCard(c) {
  if (!isOwner()) return c.host ? `<div class="card small" style="margin-top:14px;color:var(--tx2);line-height:1.45">${esc(firstName(c.name))} te invitó a Red y ve tu red, sin nombres salvo que vos los muestres (${SHARED_FIELDS.replace('la conoce', 'conocés a cada persona')}). El detalle está en Ajustes › Tu cuenta.</div>` : '';
  const m = c.memberId ? memberById(c.memberId) : null;
  if (m) { const st = memberStats(m); return `<div class="card row" style="margin-top:14px"><div class="grow small"><b>Usa Red</b><div class="tiny muted">Ves su red: ${plural(st.total, 'persona', 'personas')}, ${st.fresh} nuevas para vos${st.seeded.length ? ` · sumó a ${st.seeded.length} de los que marcaste que conoce` : ''}</div></div><button class="btn sm primary" data-go="extendida/${m.member}">Ver su red</button></div>`; }
  if (c.memberId || c.private) return '';
  if ((c.closeness || 2) < 3 && !(c.canHelp || c.seeks || c.interests)) return ''; // apenas lo conocés y la ficha está vacía: todavía no es momento de invitarlo
  return `<div class="card row" style="margin-top:14px"><div class="grow small"><b>¿Lo sumás a Red?</b><div class="tiny muted">Tiene su propia red, queda como Cercano y ves su red extendida</div></div><button class="btn sm" data-act="xinvite" data-id="${c.id}">Invitar</button></div>`;
}
function extResumen() {
  if (isOwner()) {
    const ms = members();
    return `<div class="section">Invitados y red extendida</div><div class="card col"><div class="small" style="line-height:1.45">${ms.length ? `${plural(ms.length, 'invitado usa', 'invitados usan')} Red. Llegás a <b>${plural(extIndex().fresh.length, 'persona más', 'personas más')}</b> a través de ellos.` : 'Invitá a gente cercana a usar Red: cada uno tiene su red aparte, queda como Cercano en la tuya y vos ves su red extendida.'}</div>
      <div class="row" style="gap:8px;flex-wrap:wrap">${ms.length ? '<button class="btn sm primary" data-go="extendida">Red extendida</button>' : ''}<button class="btn sm${ms.length ? '' : ' primary'}" data-go="admin">Administración</button></div></div>`;
  }
  if (!S.acct && !S.acctBusy && navigator.onLine !== false) { S.acctBusy = true; api('GET', '/api/account').then((a) => { S.acct = a; }).catch(() => {}).finally(() => { S.acctBusy = false; if (route()[0] === 'ajustes' && S.acct) render(); }); }
  const a = S.acct;
  return `<div class="section">Tu cuenta</div><div class="card col"><div class="small" style="line-height:1.5">${a ? `<b>${esc(a.host)} ve tu red.</b> De ${plural(a.shared, 'contacto', 'contactos')}: ${SHARED_FIELDS.replace('la conoce', 'lo conocés')}. ${a.names ? '' : '<b>No ve cómo se llaman.</b> '}No ve teléfonos, mails, notas ni el detalle de tus encuentros${a.privates ? `, ni tus ${plural(a.privates, 'contacto privado', 'contactos privados')}` : ', ni los contactos que marques como privados'}.<br>${a.shareOthers ? `<b>Los otros invitados de ${esc(firstName(a.host))} también ven eso mismo</b>, y vos ves lo de ellos.` : `Los otros invitados no ven tu red, y vos no ves la de ${esc(firstName(a.host))} ni la de ellos.`}<br>Tus datos se guardan en el servidor de ${esc(firstName(a.host))}. Los bajás cuando quieras en Ajustes › Tus datos.` : 'Quien te invitó ve tu red (sin nombres, teléfonos, mails, notas ni privados).'}</div>
    ${a ? `<div class="small" style="line-height:1.5;border-top:1px solid var(--line);padding-top:10px">${a.names ? `<b>También ve el nombre de cada contacto</b> (menos los privados). Los otros invitados no los ven.` : `<b>Los nombres de tus contactos no se comparten.</b> ${esc(firstName(a.host))} ve que conocés a "una abogada laboral en Rosario", no quién es: para llegar, te lo pide a vos. Si querés, le podés mostrar los nombres.`}</div>
    <button class="btn sm" data-act="xnames" data-v="${a.names ? 'off' : 'on'}">${a.names ? 'Dejar de mostrarle los nombres' : `Mostrarle los nombres a ${esc(firstName(a.host))}`}</button>` : ''}
    ${a ? `<div class="small" style="line-height:1.5;border-top:1px solid var(--line);padding-top:10px">${a.vig ? `<b>También ve si estás en contacto</b> con cada uno, en rangos (hace poco, hace meses, hace más de un año), para pedirte intros por el camino más cálido. Nunca fechas ni lo que hablaron. Los otros invitados no lo ven.` : `<b>No ve si estás en contacto con tu gente.</b> Si se lo mostrás, ve en rangos (hace poco, hace meses, hace más de un año) cuándo hablaste con cada uno, y te pide intros por el camino más cálido. Nunca fechas ni lo que hablaron.`}</div>
    <button class="btn sm${a.vig ? '' : ' primary'}" data-act="xvig" data-v="${a.vig ? 'off' : 'on'}">${a.vig ? 'Dejar de mostrarle si estoy en contacto' : `Mostrarle a ${esc(firstName(a.host))} si estoy en contacto`}</button>` : ''}
    ${hostRow(a)}
    <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn sm" data-act="xpass">Cambiar contraseña</button><button class="btn sm danger" data-act="xacctdel">Borrar mi cuenta y mi red</button></div></div>`;
}

// Quien te invitó, en tu red: la ficha que se creó sola al aceptar, o una que ya tenías (lo mismo que hace quien
// administra con la tuya, al revés)
const hostFicha = () => S.data.contacts.find((c) => c.host && !c.deletedAt);
const nameWords = (s) => norm(s).split(/[^a-z0-9ñ]+/).filter(Boolean);
const sameName = (x, y) => { const A = nameWords(x), B = nameWords(y); return !!A.length && !!B.length && A[0] === B[0] && (A.length === 1 || B.length === 1 || A[A.length - 1] === B[B.length - 1]); };
function hostRow(a) {
  const h = hostFicha(); const who = a ? firstName(a.host) : 'Quien te invitó';
  const dup = h && S.data.contacts.some((c) => c.id !== h.id && !c.deletedAt && sameName(c.name, h.name));
  return `<div class="row small" style="border-top:1px solid var(--line);padding-top:10px;gap:8px;align-items:flex-start"><span class="grow" style="line-height:1.45"><b>${esc(who)} en tu red:</b> ${h ? esc(h.name) : 'sin ficha'}
    <div class="tiny ${dup ? '' : 'muted'}" ${dup ? 'style="color:var(--amber)"' : ''}>${dup ? 'Parece que ya tenías otra ficha suya: atalas y queda una sola.' : 'Si ya lo tenías cargado, atalo a esa ficha y queda una sola.'}</div></span>
    <button class="btn sm" data-act="xhost" aria-label="Elegir la ficha de quien te invitó">Cambiar</button></div>`;
}
function sheetHost() {
  const h = hostFicha(); const name = S.acct ? S.acct.host : h ? h.name : '';
  const sug = S.data.contacts.filter((c) => !c.host && !c.deletedAt && sameName(c.name, name)).map((c) => c.id);
  openSheet(`<h2>${esc(firstName(name) || 'Quien te invitó')} en tu red</h2><div class="small muted" style="margin:-4px 0 10px;line-height:1.45">Al aceptar la invitación se creó una ficha para quien te invitó. Si ya tenías la suya, elegila y queda una sola.</div>
  <label for="xh-c-q">Es esta persona de tu red</label>${cpick('xh-c', { value: h ? h.id : null, suggest: sug, label: 'La ficha de quien te invitó' })}
  ${h ? `<label class="check" style="margin:6px 0 0;padding:0"><input type="checkbox" id="xh-merge" checked><span class="small">Unir con la ficha que tiene hoy (${esc(h.name)}): pasan sus encuentros, vínculos e intros</span></label>` : ''}
  <div class="tiny muted" style="margin-top:4px;line-height:1.45">Sin unir, la ficha de hoy queda como un contacto más. La ficha de quien te invitó no cuenta como tu red: no la ve en tu red extendida.</div>
  <div class="row sheet-actions"><button type="button" class="btn grow" data-act="close">Cerrar</button><button type="button" class="btn primary grow" data-act="xhostgo">Guardar</button></div>`);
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
    return `<button class="banner" data-go="extendida/${m.member}"><b>${esc(firstName(m.from))}</b> sumó a su red a ${fresh === 1 ? esc(names[0]) : `${fresh} personas`}${fresh > 1 && fresh <= 3 ? ` (${esc(names.join(', '))})` : ''}, que marcaste que conoce ›</button>`; }).join('');
}

// Gente que quien te invitó marcó que conocés: solo los nombres, para que sumes sus fichas a tu red con un toque
function seedBanner() {
  if (isOwner() || S.offline) return '';
  if (S.seeds === undefined && !S.seedsBusy) { S.seedsBusy = true; api('GET', '/api/account/seeds').then((r) => { S.seeds = r; }).catch(() => { S.seeds = null; }).finally(() => { S.seedsBusy = false; if (S.seeds && S.seeds.list.length && route()[0] === 'hoy') render(); }); }
  const r = S.seeds; if (!r || !r.list.length) return '';
  return `<button class="banner" data-act="xseeds"><b>${esc(firstName(r.from))}</b> marcó que conocés a ${plural(r.list.length, 'persona', 'personas')} de su red. ¿Las sumás a la tuya? →</button>`;
}
function sheetSeeds() {
  const r = S.seeds; if (!r || !r.list.length) return;
  openSheet(`<h2>¿Conocés a esta gente?</h2><div class="small muted" style="margin:-4px 0 10px;line-height:1.45">En la red de ${esc(firstName(r.from))} figura que los conocés. Tildá a quienes conozcas y se crea su ficha en tu red, solo con el nombre (${esc(firstName(r.from))} no comparte teléfonos, mails ni notas). Las fichas son tuyas: completalas como quieras. ${esc(firstName(r.from))} va a ver a quiénes sumaste, así no te pide que le presentes a alguien que ya conoce.</div>
  <div class="col" style="gap:0;max-height:46vh;overflow:auto">${r.list.map((x) => `<label class="check" style="margin:0;padding:8px 0;border-bottom:1px solid var(--line)"><input type="checkbox" name="xseed" value="${esc(x.k)}" checked><span>${esc(x.n)}</span></label>`).join('')}</div>
  <div class="row sheet-actions"><button type="button" class="btn grow" data-act="xseedsgo" data-v="none">No conozco a ninguno</button><button type="button" class="btn primary grow" data-act="xseedsgo">Agregar</button></div>`);
}

// Al entrar, a quien todavía no eligió (entró antes de esta opción): una sola pregunta. Cerrarla sin elegir la vuelve a hacer otro día.
function askVig(me) {
  if (!me || !me.vigAsk || isOwner()) return;
  try { const k = 'red.vigAsk'; if (localStorage.getItem(k) === new Date().toISOString().slice(0, 10)) return; localStorage.setItem(k, new Date().toISOString().slice(0, 10)); } catch (_) {}
  openSheet(`<h2>¿Le mostrás a quien te invitó si estás en contacto con tu gente?</h2>
  <div class="small" style="line-height:1.5;color:var(--tx2)">Hoy ve de tus contactos la empresa, el rubro, qué ofrece, la ciudad y cuán bien conocés a cada uno. Red puede sumar, <b style="color:var(--tx)">en rangos</b>, si hablaste con cada uno hace poco, hace meses o hace más de un año.</div>
  <ul class="small" style="margin:10px 0;padding-left:20px;line-height:1.5;color:var(--tx2)"><li>Sirve para que, cuando necesite llegar a alguien, te pida la intro solo si estás en contacto.</li><li>Nunca ve fechas, ni lo que hablaron, ni tus notas.</li><li>Los otros invitados no lo ven.</li><li>Lo cambiás cuando quieras en Ajustes › Tu cuenta.</li></ul>
  <div class="row sheet-actions"><button type="button" class="btn grow" data-act="xvigask" data-v="off">No, gracias</button><button type="button" class="btn primary grow" data-act="xvigask" data-v="on">Sí, mostrarle</button></div>`);
}

// ---------- invitar ----------
const myName = () => (S.data.settings && S.data.settings.myName) || '';
// Cómo te ven tus invitados: la ficha tuya que se crea en su red al aceptar. El nombre siempre (es lo que hace que entiendan
// que sos vos); lo demás solo si lo completás.
function hostCardForm(A) {
  const h = A.settings.hostCard || {}; const f = (id, label, v, ph, extra = '') => `<div><label for="hc-${id}">${label}</label><input id="hc-${id}" value="${esc(v || '')}" placeholder="${ph}" autocomplete="off" ${extra}></div>`;
  return `<div class="section">Cómo te ven tus invitados</div><div class="card col">
    <div class="tiny muted" style="line-height:1.45">Al aceptar, en su red se crea una ficha tuya, marcada como quien lo invitó. Siempre lleva tu nombre, para que entienda que sos vos. Lo demás es opcional: lo que dejes vacío no se comparte.</div>
    ${f('name', 'Tu nombre', A.settings.myName, 'Ej: Gustavo Milstein', 'autocomplete="name"')}
    <div class="grid2">${f('email', 'Mail', h.email, 'Ej: vos@mail.com', 'inputmode="email"')}${f('phone', 'Teléfono', h.phone, 'Ej: +54 9 11 …', 'inputmode="tel"')}</div>
    <div class="grid2">${f('rubro', 'Rubro', h.rubro, 'Ej: Inversiones')}${f('role', 'Rol', h.role, 'Ej: socio')}</div>
    <div class="grid2">${f('company', 'Empresa', h.company, 'Ej: Mi empresa')}${f('city', 'Ciudad', h.city, 'Ej: Buenos Aires')}</div>
    <div class="tiny muted" style="line-height:1.45">Si lo cambiás, se completa en las fichas que ya tienen, sin pisar lo que cada uno haya cambiado. Lo que ya compartiste no se borra de sus redes.</div>
    <button class="btn sm primary" data-act="xhostcard">Guardar</button></div>`;
}
// Fichas que ya son de alguien que usa Red (salvo la de uid): no se pueden elegir para otra persona
const memberFichas = (uid = null) => S.data.contacts.filter((x) => x.memberId && +x.memberId !== uid).map((x) => x.id);
function sheetInvite(c) {
  const who = c ? esc(firstName(c.name)) : 'alguien';
  openSheet(`<h2>Invitar a ${who} a usar Red</h2><div class="small muted" style="margin:-4px 0 10px">Cuando acepte la invitación:</div>
  <ol class="small" style="margin:0 0 12px;padding-left:20px;line-height:1.5;color:var(--tx2)"><li><b style="color:var(--tx)">Tiene su propia Red.</b> Sus contactos, notas y contraseña son suyos. No ve tus contactos.</li>
  <li><b style="color:var(--tx)">Queda como Cercano en tu red</b>${c && (c.closeness || 2) < 4 ? ` (hoy es ${CLOSE[(c.closeness || 2) - 1]})` : ''}, y vos sos su primer contacto${myName() ? `: <b style="color:var(--tx)">${esc(myName())}</b>, con lo que elegiste compartir en Administración` : ''}.</li>
  <li><b style="color:var(--tx)">Le sugerimos sumar a quienes marcaste que conoce</b> (solo los que marcaste vos, no los que salen solos de un encuentro o un grupo): solo los nombres, sin teléfonos, mails ni notas. Nunca tus privados. A quienes sume los ves en su red como «en común», y te avisamos.</li>
  <li><b style="color:var(--tx)">Ves su red extendida, sola.</b> De sus contactos: ${SHARED_FIELDS.replace('la conoce', 'los conoce')}. Sin nombres (salvo que elija mostrártelos), teléfonos, mails, notas ni privados. Y, salvo que lo apague, si está en contacto con cada uno (en rangos, nunca fechas). Se le avisa antes de crear la cuenta.</li></ol>
  ${myName() ? '' : '<label for="xi-me">Tu nombre</label><input id="xi-me" placeholder="Ej: Gustavo Milstein" autocomplete="name"><div class="tiny muted" style="margin-top:4px;line-height:1.45">Así te ve en su red: la ficha que se crea para vos lleva tu nombre.</div>'}
  ${c ? '' : `<label for="xi-name">Cómo se llama</label><input id="xi-name" placeholder="Nombre y apellido" autocomplete="off">
  <label for="xi-c-q">¿Ya está en tu red?</label>${cpick('xi-c', { none: 'Es alguien nuevo', exclude: memberFichas(), label: '¿Ya está en tu red?' })}
  <div class="tiny muted" style="margin-top:4px;line-height:1.45">Si ya lo tenés, elegí su ficha: al aceptar queda atado a ella, con todo lo que ya anotaste, en vez de crear otra.</div>`}
  <div id="xi-out"></div>
  <div class="row sheet-actions"><button type="button" class="btn grow" data-act="close">Cerrar</button><button type="button" class="btn primary grow" id="xi-go" data-act="xinvitego" data-id="${c ? c.id : ''}">Crear link de invitación</button></div>`);
}
async function inviteCreate(el) {
  const fromFicha = !!el.dataset.id; const c = fromFicha ? C(+el.dataset.id) : C(cpVal('xi-c')[0]) || null;
  const name = fromFicha ? c.name : (document.getElementById('xi-name')?.value || '').trim() || (c ? c.name : '');
  if (!name) { document.getElementById('xi-name')?.focus(); return toast('Poné el nombre'); }
  const me = (document.getElementById('xi-me')?.value || '').trim(); if (!myName() && !me) { document.getElementById('xi-me')?.focus(); return toast('Poné tu nombre: así te ve en su red'); }
  const r = await api('POST', '/api/admin/invites', { contactId: c ? c.id : null, name, ...(me ? { myName: me } : {}) });
  if (me) S.data.settings = { ...(S.data.settings || {}), myName: me };
  const url = location.origin + r.path;
  const msg = `Hola ${firstName(name)}! Te invito a usar Red, la app donde llevo mi red de contactos. Con este link creás tu cuenta: ${url}`;
  const wa = c ? K.digits(K.phonesOf(c)[0] || '') : '';
  const out = document.getElementById('xi-out'); if (!out) return;
  out.innerHTML = `<div class="card row" style="margin-top:4px"><span class="grow small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(url)}</span><button type="button" class="btn sm" data-act="copy" data-v="${esc(url)}">Copiar</button></div>
    <a class="btn primary full" style="text-decoration:none" href="https://wa.me/${wa}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">Mandar por WhatsApp</a>
    <div class="tiny muted" style="margin-top:8px;line-height:1.45">Sirve para una sola persona y vence en 7 días. Este link no se vuelve a mostrar: si lo perdés, creá otro. Lo anulás en Administración.</div>`;
  document.getElementById('xi-go')?.remove(); document.getElementById('xi-name')?.setAttribute('disabled', ''); document.querySelector('.cpick[data-cp="xi-c"]')?.classList.add('hidden');
  S.adm = null;
}

// ---------- administración ----------
async function loadAdmin() {
  S.admBusy = true;
  try { S.adm = await api('GET', '/api/admin'); S.admErr = null; } catch (e) { S.admErr = e.message; }
  S.admBusy = false; if (route()[0] === 'admin') render();
}
const money = (u) => (u.cost ? `US$ ${u.cost < 10 ? u.cost.toFixed(2) : Math.round(u.cost)}${u.unpriced ? '+' : ''}` : u.unpriced ? 'sin precio' : 'US$ 0');
const cents = (v) => (v >= 1 ? 'US$ ' + v.toFixed(2) : v >= 0.01 ? Math.round(v * 100) + '¢' : '<1¢');
// Presupuesto del mes para toda la instalación: barra de avance y qué pasa al llegar
function budgetCard(A) {
  const b = A.settings.aiBudget; const spent = A.budget?.spent || 0; const pct = b ? Math.min(100, Math.round((100 * spent) / b)) : 0; const col = pct >= 100 ? 'var(--red)' : pct >= 80 ? 'var(--amber)' : 'var(--green)';
  return `<div class="row" style="gap:8px"><label for="xbudget" class="grow small b" style="margin:0;color:var(--tx)">Presupuesto del mes (US$)</label><input id="xbudget" inputmode="decimal" value="${b ?? ''}" placeholder="sin tope" style="width:84px;text-align:right"><button class="btn sm" data-act="xbudget">Guardar</button></div>
      ${b ? `<div class="bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Presupuesto de IA usado"><div style="width:${Math.max(2, pct)}%;background:${col}"></div></div><div class="tiny" style="color:${pct >= 80 ? col : 'var(--mut)'}">Van US$ ${spent.toFixed(2)} de ${b} (${pct} %).${pct >= 100 ? ' En pausa: tareas automáticas e invitados.' : ''}</div>` : ''}
      <div class="tiny muted" style="line-height:1.45">Para todo: lo tuyo y lo de tus invitados. Al 80 % te llega un aviso. Al 100 % se pausan las tareas automáticas (etiquetado, matchmaker, resumen) y la IA de los invitados hasta el mes siguiente.</div>
      <label class="check" style="margin:0;padding:0"><input type="checkbox" data-act="xbudgethard" ${A.settings.aiBudgetHard ? 'checked' : ''}><span class="small">Al 100 %, cortar también lo que pido yo</span></label>`;
}
const agentLine = (A) => { const g = A.agent; const r = A.usage.routes.find((x) => x.route === 'ai/agent'); if (!g || !g.asks) return ''; return `<div class="tiny muted" style="margin-top:4px;line-height:1.45">Copiloto: ${plural(g.asks, 'pedido', 'pedidos')}, ${g.proposed} acciones propuestas y ${g.done} confirmadas${r && r.cost && g.done ? ` (${cents(r.cost / g.done)} por acción confirmada)` : ''}.</div>`; };
const ROUTE_NAMES = { 'ai/agent': 'Copiloto', 'ai/match': 'Pensar intros (matchmaker)', matchmaker: 'Matchmaker semanal', etiquetado: 'Etiquetado de contactos', 'resumen semanal': 'Resumen semanal', 'ai/ask': 'Preguntas libres', 'ai/who': '¿Quién hace…?', 'ai/brief': 'Briefs', 'ai/parse': 'Registrar encuentros', 'ai/parse-image': 'Fotos y tarjetas', 'ai/contact': 'Contacto por voz', 'ai/profile': 'Completar perfiles', 'ai/solve': 'Resolver pedidos', 'ai/reach': 'Llegar a alguien', 'ai/intro': 'Mensajes de intro', 'ai/reconnect': 'Excusas para escribir', 'ai/trip': 'Viajes', 'ai/gathering': 'Eventos', 'ai/table': 'Mesa óptima', digest: 'Resumen semanal' };
function vAdmin() {
  if (!isOwner()) return shell(header('Administración') + '<div class="empty">Esto lo ve solo quien administra esta Red.</div>', 'form');
  if (!S.adm && !S.admBusy && !S.admErr) loadAdmin();
  const tab = S.admTab || 'usuarios'; const A = S.adm;
  let b = header('Administración') + `<div class="seg" style="grid-template-columns:repeat(2,1fr);margin-bottom:12px"><button class="${tab === 'usuarios' ? 'on' : ''}" data-act="xtab" data-v="usuarios">Usuarios</button><button class="${tab === 'uso' ? 'on' : ''}" data-act="xtab" data-v="uso">Privacidad y uso</button></div>`;
  if (!A) return shell(b + (S.admErr ? `<div class="card small">${esc(S.admErr)}</div><button class="btn full" data-act="xreload">Reintentar</button>` : '<div class="card small muted">Cargando…</div>'), 'form');
  if (tab === 'usuarios') {
    b += `<div class="section">Usan Red · ${A.users.length}</div>`;
    b += A.users.length ? A.users.map((u) => { const m = memberById(u.id); const cap = u.aiCap ?? A.settings.aiCap;
      return `<div class="card row" style="align-items:flex-start"><div class="av" style="background:${m ? memberColor(m) : 'var(--line2)'};color:#0F1115">${esc(initials(u.name))}</div><div class="grow small" style="min-width:0"><b>${esc(u.name)}</b>${u.status === 'paused' ? ' <span class="tag" style="background:var(--tr-bg);color:var(--tr)">En pausa</span>' : ''}
        <div class="tiny muted">${esc(u.email)} · ${C(u.contactId) ? `su ficha: ${esc(C(u.contactId).name)}` : 'sin ficha en tu red'}</div>
        <div class="tiny muted">${plural(u.contacts, 'contacto', 'contactos')}${u.privates ? `, ${plural(u.privates, 'privado', 'privados')}` : ''} · ${u.lastSeen ? 'entró ' + (daysSince(String(u.lastSeen).slice(0, 10)) < 1 ? 'hoy' : 'hace ' + plural(daysSince(String(u.lastSeen).slice(0, 10)), 'día', 'días')) : 'todavía no entró'}</div>
        <div class="tiny muted">${u.names ? 'Te muestra los nombres de sus contactos' : 'No te muestra los nombres de sus contactos'}</div>
        <div class="tiny muted">${u.vig ? 'Te muestra si está en contacto con su gente' : u.vigAsked ? 'No te muestra si está en contacto con su gente' : 'Todavía no eligió si te muestra si está en contacto'}</div>
        <div class="tiny muted">Aceptó el aviso el ${fmtDate(String(u.acceptedAt || '').slice(0, 10))} · IA este mes: ${u.usage.counted} de ${cap} · ${money(u.usage)}</div></div>
        <button class="btn sm" data-act="xuser" data-id="${u.id}" aria-label="Opciones de ${esc(u.name)}">Opciones</button></div>`; }).join('')
      : '<div class="card small muted" style="line-height:1.45">Todavía nadie. Invitá a alguien cercano: tiene su red aparte y vos ves su red extendida.</div>';
    if (A.invites.length) b += `<div class="section">Invitaciones sin usar · ${A.invites.length}</div>` + A.invites.map((i) => `<div class="card row"><div class="grow small"><b>${esc(i.name || 'Sin nombre')}</b><div class="tiny muted">Creada el ${fmtDate(String(i.createdAt).slice(0, 10))} · vence el ${fmtDate(String(i.expiresAt).slice(0, 10))}</div><div class="tiny muted">${C(i.contactId) ? `Al aceptar queda atada a ${esc(C(i.contactId).name)}` : 'Al aceptar se crea una ficha nueva'}</div></div><button class="btn sm" data-act="xinvficha" data-id="${i.id}" aria-label="Elegir la ficha de ${esc(i.name || 'esta invitación')}">Ficha</button><button class="btn sm danger" data-act="xinvdel" data-id="${i.id}">Anular</button></div>`).join('');
    b += hostCardForm(A);
    b += `<button class="btn primary full" style="margin-top:12px" data-act="xinvite">Invitar a alguien</button><div class="tiny muted" style="margin-top:8px;line-height:1.45">También podés invitar desde la ficha de un contacto: así queda atado a esa ficha. Si alguien ya usa Red y quedó con una ficha nueva, en Opciones lo atás a la que ya tenías.</div>`;
  } else {
    const us = A.usage;
    b += `<div class="section">Qué ves vos</div><div class="card col"><div class="row"><span class="grow b small">La red de cada invitado</span><span class="tag" style="background:var(--ta-bg);color:var(--ta)">Siempre</span></div><div class="tiny muted" style="line-height:1.45">De cada contacto suyo: ${SHARED_FIELDS.replace('la conoce', 'lo conoce')}. Sin nombres, teléfonos, mails, notas, el detalle de sus encuentros ni privados. Lo aceptan al crear la cuenta (aviso versión ${A.noticeVersion}).</div>
      <div class="row" style="border-top:1px solid var(--line);padding-top:10px"><span class="grow b small">El nombre de cada persona</span><span class="tag">Si lo prende</span></div><div class="tiny muted" style="line-height:1.45">Apagado para todos: ves "abogada laboral · Rosario · vía Laura" y le pedís la intro describiéndola. Cada invitado puede mostrarte los nombres desde su Ajustes › Tu cuenta; no se prende desde acá. ${plural(A.users.filter((u) => u.names).length, 'invitado te los muestra', 'invitados te los muestran')}.</div>
      <div class="row" style="border-top:1px solid var(--line);padding-top:10px"><span class="grow b small">Si está en contacto con cada persona</span><span class="tag">Si lo acepta</span></div><div class="tiny muted" style="line-height:1.45">En rangos (hace poco, hace meses, hace más de un año), nunca fechas ni lo que hablaron. Sirve para que la intro vaya por quien está en contacto. Cada invitado lo puede apagar; quien entró antes de esta opción la elige la próxima vez que abre Red. ${plural(A.users.filter((u) => u.vig).length, 'invitado te lo muestra', 'invitados te lo muestran')}.</div></div>
    <div class="section">Qué ven los invitados</div><div class="card col">
      <div class="row"><span class="grow small"><b>Tus contactos</b><div class="tiny muted">Nadie ve tu red.</div></span><span class="tag">Nunca</span></div>
      <label class="check" style="border-top:1px solid var(--line);padding-top:10px;margin:0"><input type="checkbox" data-act="xshare" ${A.settings.shareOthers ? 'checked' : ''}><span style="color:var(--tx)"><b>Las redes de otros invitados</b><div class="tiny muted" style="line-height:1.45">${A.settings.shareOthers ? 'Prendido: cada invitado ve las redes de los demás (no la tuya).' : 'Apagado. Si lo prendés, a cada invitado le llega un aviso, porque cambia lo que aceptó.'}</div></span></label></div>
    <div class="section">Cifrado en la base</div><div class="card col"><div class="row"><span class="grow b small">Teléfonos, mails, notas y lo que hablaste</span><span class="tag"${A.sealed ? ' style="background:var(--ta-bg);color:var(--ta)"' : ''}>${A.sealed ? 'Cifrado' : 'Sin cifrar'}</span></div><div class="tiny muted" style="line-height:1.45">${A.sealed ? 'Se guardan cifrados, en tu red y en la de cada invitado, junto con los backups internos y la bandeja: quien se lleve la base sin la clave no los puede leer. La clave es la variable DATA_KEY del servidor: guardala aparte, porque sin ella no se recuperan. Nombre, empresa, rubro y ciudad quedan en claro (de ahí sale la búsqueda).' : 'Hoy se guardan en claro en la base. Para cifrarlos, definí la variable DATA_KEY en el servidor (una frase larga y al azar) y reinicialo: lo que ya está cargado se cifra solo al arrancar.'}</div></div>
    <div class="section">Versión</div><div class="card col">
      <label class="check" style="margin:0;padding:0"><input type="checkbox" data-act="xpro" ${A.settings.pro ? 'checked' : ''}><span style="color:var(--tx)"><b>Red PRO: la red de agentes</b><div class="tiny muted" style="line-height:1.45">${A.settings.pro ? 'Prendida para vos y tus invitados. Cada uno elige si su agente participa.' : 'Apagada: Red funciona como siempre (LITE).'} Con PRO, el agente de cada uno puede preguntarles a los de su gente de confianza si llegan a alguien, sin que nadie vea la red de nadie. No usa IA.</div></span></label></div>
    <div class="section">Claude · lo pagás vos</div><div class="card col">
      ${budgetCard(A)}
      <div class="row" style="gap:8px;border-top:1px solid var(--line);padding-top:10px"><label for="xcap" class="grow small b" style="margin:0;color:var(--tx)">Consultas por invitado, por mes</label><input id="xcap" inputmode="numeric" value="${A.settings.aiCap}" style="width:84px;text-align:right"><button class="btn sm" data-act="xcapall">Guardar</button></div>
      <div class="tiny muted" style="line-height:1.45">Al llegar al tope, su Red sigue andando sin IA hasta el mes siguiente. Las tareas automáticas (etiquetar contactos, el resumen semanal) no cuentan. A cada uno le podés poner otro tope desde Opciones.</div>
      <div class="row" style="gap:8px"><label for="xcapusd" class="grow small b" style="margin:0;color:var(--tx)">Y en dólares por invitado, por mes</label><input id="xcapusd" inputmode="decimal" value="${A.settings.aiCapUsd ?? ''}" placeholder="sin tope" style="width:84px;text-align:right"><button class="btn sm" data-act="xcapusd">Guardar</button></div>
      <div class="tiny muted" style="line-height:1.45">Corta lo que llegue primero. Un pedido largo al copiloto cuenta como una consulta pero cuesta más: este tope lo cubre. Vacío: sin tope en dólares.</div>
      <label class="check" style="border-top:1px solid var(--line);padding-top:10px;margin:0"><input type="checkbox" data-act="xagentfast" ${A.settings.agentFast ? 'checked' : ''}><span style="color:var(--tx)"><b>Copiloto: modelo rápido para consultas simples</b><div class="tiny muted" style="line-height:1.45">"¿Qué pendientes tengo?" o "¿quién es Paula?" van al modelo barato; lo que pide criterio o cambia algo, al principal. Si notás respuestas flojas, apagalo.</div></span></label>
      <div class="statrow" style="grid-template-columns:repeat(3,minmax(0,1fr));margin:4px 0 0"><div class="card" style="margin:0"><div class="b">${money(us.total)}</div><div class="tiny muted">este mes, estimado</div></div><div class="card" style="margin:0"><div class="b">${money(us.mine)}</div><div class="tiny muted">vos · ${us.mine.calls} llamadas</div></div><div class="card" style="margin:0"><div class="b">${money(us.members)}</div><div class="tiny muted">invitados · ${us.members.calls}</div></div></div>
      ${us.routes.length ? `<div class="tiny muted" style="margin-top:4px">En qué se va</div>${us.routes.slice(0, 8).map((r) => `<div class="row small"><span class="grow">${esc(ROUTE_NAMES[r.route] || r.route)}</span><span class="muted tiny">${r.calls} · ${Math.round(r.tokens / 1000)} mil tokens · ${money(r)}${r.cost && r.calls > 1 ? ` · ${cents(r.cost / r.calls)} c/u` : ''}</span></div>`).join('')}${agentLine(A)}` : '<div class="tiny muted">Todavía no hay uso registrado este mes.</div>'}
      <div class="tiny muted" style="line-height:1.45">El costo es una estimación con los precios de lista; el número exacto está en la consola de Anthropic.</div></div>`;
  }
  return shell(b, 'form');
}
function sheetUser(u) {
  const A = S.adm; const cur = C(u.contactId);
  openSheet(`<h2>${esc(u.name)}</h2><div class="small muted" style="margin:-4px 0 12px">${esc(u.email)}</div>
  <label for="xu-cap">Tope de IA por mes (vacío: el general, ${A.settings.aiCap})</label><div class="row" style="gap:8px"><input id="xu-cap" inputmode="numeric" value="${u.aiCap ?? ''}" placeholder="${A.settings.aiCap}"><button type="button" class="btn sm" data-act="xucap" data-id="${u.id}">Guardar</button></div>
  <div class="section" style="margin-top:14px">Su ficha en tu red</div>
  <label for="xu-c-q">Es esta persona de tu red</label>${cpick('xu-c', { value: u.contactId, exclude: memberFichas(u.id), label: 'Su ficha en tu red' })}
  ${cur ? `<label class="check" style="margin:6px 0 0;padding:0"><input type="checkbox" id="xu-merge" checked><span class="small">Unir con la ficha que tiene hoy (${esc(cur.name)}): pasan sus encuentros, vínculos e intros</span></label>` : ''}
  <div class="tiny muted" style="margin-top:4px;line-height:1.45">Sirve si al aceptar quedó con una ficha nueva y ya la tenías cargada. Sin unir, la ficha de hoy queda como un contacto más.</div>
  <button type="button" class="btn full" style="margin-top:8px" data-act="xulink" data-id="${u.id}">Atar a esta ficha</button>
  <div class="col" style="margin-top:14px"><button type="button" class="btn full" data-act="xpause" data-id="${u.id}" data-v="${u.status === 'paused' ? 'active' : 'paused'}">${u.status === 'paused' ? 'Devolverle el acceso' : 'Pausar su acceso'}</button>
  <button type="button" class="btn full danger" data-act="xuserdel" data-id="${u.id}">Borrar su cuenta y su red</button></div>
  <div class="tiny muted" style="margin-top:10px;line-height:1.45">En pausa no puede entrar, pero su red sigue guardada y la seguís viendo. Borrar la cuenta elimina su red para siempre; en tu red sigue como contacto. Sus datos completos solo los puede bajar esa persona, desde sus Ajustes.</div>
  <div class="row sheet-actions"><button type="button" class="btn grow" data-act="close">Cerrar</button></div>`);
}

function sheetInviteFicha(i) {
  openSheet(`<h2>Invitación de ${esc(i.name || 'sin nombre')}</h2>
  <label for="xv-c-q">Es esta persona de tu red</label>${cpick('xv-c', { value: i.contactId, none: 'Es alguien nuevo', exclude: memberFichas(), label: 'Su ficha en tu red' })}
  <div class="tiny muted" style="margin-top:4px;line-height:1.45">Al aceptar queda atada a esa ficha (como Cercano), con todo lo que ya anotaste, en vez de crear una nueva. El link no cambia.</div>
  <div class="row sheet-actions"><button type="button" class="btn grow" data-act="close">Cerrar</button><button type="button" class="btn primary grow" data-act="xinvlink" data-id="${i.id}">Guardar</button></div>`);
}

// ---------- acciones ----------
document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('g[data-act="xsel"]')) { e.preventDefault(); e.target.dispatchEvent(new MouseEvent('click', { bubbles: true })); } });
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]'); if (!el) return; const a = el.dataset.act, d = el.dataset;
  if (a[0] !== 'x') return;
  const fail = (err) => toast(err.message || 'No se pudo');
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
      case 'xinvdel': if (!confirm('¿Anular esta invitación? El link deja de servir.')) return; await api('DELETE', '/api/admin/invites/' + d.id); return loadAdmin();
      case 'xinvficha': { const i = S.adm?.invites.find((x) => x.id === +d.id); if (i) sheetInviteFicha(i); return; }
      case 'xinvlink': { const cid = cpVal('xv-c')[0] || null; await api('PUT', '/api/admin/invites/' + d.id, { contactId: cid }); closeSheet(); toast(cid ? `Al aceptar queda atada a ${C(cid).name}` : 'Al aceptar se crea una ficha nueva'); return loadAdmin(); }
      case 'xulink': { const u = S.adm?.users.find((x) => x.id === +d.id); const cid = cpVal('xu-c')[0]; if (!u) return; if (!cid) return toast('Elegí su ficha');
        if (cid === u.contactId) return toast('Ya está atada a esa ficha');
        const cur = C(u.contactId); const merge = document.getElementById('xu-merge') ? document.getElementById('xu-merge').checked : true;
        if (cur && merge && !confirm(`¿Unir «${cur.name}» con «${C(cid).name}»? Queda una sola ficha, con todo lo de las dos. No se puede deshacer.`)) return;
        await api('PUT', `/api/admin/users/${u.id}/contact`, { contactId: cid, merge }); closeSheet(); toast(`Listo: la ficha de ${firstName(u.name)} ahora es ${C(cid).name}`); await loadAdmin(); return reload(true).then(render); }
      case 'xhost': return sheetHost();
      case 'xseeds': return sheetSeeds();
      case 'xsame': { const id = +d.id || 0; await api('POST', '/api/ext/same', { ks: String(d.ks || '').split(',').filter(Boolean), id });
        toast(id ? `Listo: es ${cname(id)}, ya está en tu red` : 'Listo, no es la misma persona'); S.extP = null; return reload(true).then(render); }
      case 'xseedsgo': { const boxes = [...document.querySelectorAll('input[name=xseed]')]; const none = d.v === 'none';
        const add = none ? [] : boxes.filter((b) => b.checked).map((b) => b.value); const skip = boxes.map((b) => b.value).filter((k) => !add.includes(k));
        const r = await api('POST', '/api/account/seeds', { add, skip }); S.seeds = undefined; closeSheet();
        toast(r.created ? `Sumaste ${plural(r.created, 'persona', 'personas')} a tu red` : 'Listo, no se vuelven a sugerir'); return reload(true).then(render); }
      case 'xhostcard': { const v = (k) => (document.getElementById('hc-' + k)?.value || '').trim(); const nm = v('name'); if (!nm) { document.getElementById('hc-name')?.focus(); return toast('Tu nombre es lo mínimo: así entienden que sos vos'); }
        if (nm !== myName()) { await api('PUT', '/api/settings', { myName: nm }); S.data.settings = { ...(S.data.settings || {}), myName: nm }; }
        const r = await api('PUT', '/api/admin/settings', { hostCard: { email: v('email'), phone: v('phone'), rubro: v('rubro'), role: v('role'), company: v('company'), city: v('city') } });
        if (r && r.error) return toast(r.error); toast('Guardado: así te ven tus invitados'); return loadAdmin(); }
      case 'xhostgo': { const cid = cpVal('xh-c')[0]; const h = hostFicha(); if (!cid) return toast('Elegí su ficha'); if (h && cid === h.id) return toast('Ya es esa ficha');
        const merge = document.getElementById('xh-merge') ? document.getElementById('xh-merge').checked : true;
        if (h && merge && !confirm(`¿Unir «${h.name}» con «${C(cid).name}»? Queda una sola ficha, con todo lo de las dos. No se puede deshacer.`)) return;
        await api('PUT', '/api/account/host', { contactId: cid, merge }); closeSheet(); toast(`Listo: ${C(cid).name} es quien te invitó`); return reload(true).then(render); }
      case 'xuser': { const u = S.adm?.users.find((x) => x.id === +d.id); if (u) sheetUser(u); return; }
      case 'xucap': { const v = document.getElementById('xu-cap').value.trim(); if (v !== '' && !/^\d+$/.test(v)) return toast('Poné un número, o dejalo vacío para usar el tope general'); await api('PUT', '/api/admin/users/' + d.id, { aiCap: v === '' ? null : +v }); closeSheet(); toast('Tope guardado'); return loadAdmin(); }
      case 'xpause': await api('PUT', '/api/admin/users/' + d.id, { status: d.v }); closeSheet(); toast(d.v === 'paused' ? 'Acceso en pausa' : 'Acceso devuelto'); await loadAdmin(); return reload().then(render);
      case 'xuserdel': { const u = S.adm?.users.find((x) => x.id === +d.id); if (!u || !confirm(`¿Borrar la cuenta de ${u.name} y toda su red? No se puede deshacer. Si quiere una copia, que baje un backup desde sus Ajustes antes.`)) return;
        await api('DELETE', '/api/admin/users/' + u.id); closeSheet(); toast('Cuenta borrada'); S.extSel = null; S.extMem = null; await loadAdmin(); return reload(true).then(render); }
      case 'xpro': await api('PUT', '/api/admin/settings', { pro: el.checked }); S.me = { ...S.me, pro: el.checked }; try { localStorage.setItem('red.me', JSON.stringify(S.me)); } catch (_) {} S.pro = null; toast(el.checked ? 'Red PRO prendida' : 'Red PRO apagada: queda LITE'); await loadAdmin(); return render();
      case 'xbudget': await api('PUT', '/api/admin/settings', { aiBudget: document.getElementById('xbudget').value.trim() }); toast('Presupuesto guardado'); return loadAdmin();
      case 'xbudgethard': await api('PUT', '/api/admin/settings', { aiBudgetHard: el.checked }); toast(el.checked ? 'Al 100 % se corta todo' : 'Al 100 % lo tuyo sigue'); return loadAdmin();
      case 'xcapusd': await api('PUT', '/api/admin/settings', { aiCapUsd: document.getElementById('xcapusd').value.trim() }); toast('Tope guardado'); return loadAdmin();
      case 'xagentfast': await api('PUT', '/api/admin/settings', { agentFast: el.checked }); toast(el.checked ? 'Consultas simples con el modelo rápido' : 'El copiloto usa siempre el modelo principal'); return loadAdmin();
      case 'xcapall': { const v = document.getElementById('xcap').value.trim(); if (!/^\d+$/.test(v)) return toast('Poné un número (0 = sin IA para los invitados)'); await api('PUT', '/api/admin/settings', { aiCap: +v }); } toast('Tope guardado'); return loadAdmin();
      case 'xshare': { const on = el.checked;
        if (on && !confirm('Cada invitado va a ver las redes de los demás (no la tuya), y a todos les llega un aviso del cambio. ¿Seguir?')) { el.checked = false; return; }
        await api('PUT', '/api/admin/settings', { shareOthers: on }); toast(on ? 'Listo: se les avisó a los invitados' : 'Listo: cada invitado ve solo su red'); return loadAdmin(); }
      case 'xnames': { const on = d.v === 'on';
        if (on && !confirm('Quien te invitó va a ver el nombre de cada contacto tuyo (menos los privados). ¿Seguir?')) return;
        await api('POST', '/api/account/names', { on }); S.acct = null; toast(on ? 'Listo: ve los nombres de tus contactos' : 'Listo: ya no ve los nombres'); return render(); }
      case 'xvig': case 'xvigask': { const on = d.v === 'on';
        await api('POST', '/api/account/vig', { on }); S.acct = null; if (a === 'xvigask') closeSheet();
        toast(on ? 'Listo: ve si estás en contacto, en rangos' : a === 'xvigask' ? 'Listo: no se lo mostramos. Lo podés cambiar en Tu cuenta' : 'Listo: ya no lo ve'); return render(); }
      case 'xpass': { const cur = prompt('Tu contraseña actual'); if (!cur) return; const nx = prompt('La contraseña nueva (8 caracteres o más)'); if (!nx) return; await api('POST', '/api/account/password', { current: cur, next: nx }); return toast('Contraseña cambiada'); }
      case 'xacctdel': { if (!confirm('¿Borrar tu cuenta y toda tu red? No se puede deshacer. Si querés una copia, bajá un backup antes.')) return; const pw = prompt('Para confirmar, escribí tu contraseña'); if (!pw) return;
        await api('POST', '/api/account/delete', { password: pw }); ['red.queue', 'red.tmpmap', 'red.jobs', 'red.who', 'red.me'].forEach((k) => { try { localStorage.removeItem(k); } catch (_) {} }); await IDB.del('cache').catch(() => {}); location.href = '/'; return; }
    }
  } catch (err) { fail(err); if (a === 'xshare') el.checked = !el.checked; }
});
