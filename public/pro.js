/* Red PRO — la red de agentes ("un GPS de personas"). Solo existe si quien administra prendió PRO; con PRO apagado
   este archivo no dibuja nada y Red queda como siempre. Usa lo que define app.js (S, api, esc, openSheet…). */
(function () {
  const { S, K, C, api, toast, openSheet, closeSheet, render, go, header, shell, firstName, initials, esc, reload, route, closeSugs } = window.RedApp;
  const on = () => !!(S.me && S.me.pro);
  const TAG = `<span class="tag pro-tag">${__('PRO')}</span>`;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const hoursLeft = (iso) => Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 3600e3));
  const dot = (name, bg = 'var(--ta-bg)', fg = 'var(--ta)') => `<span class="av" style="width:28px;height:28px;font-size:10px;background:${bg};color:${fg}">${esc(initials(name))}</span>`;
  const ghost = '<span aria-hidden="true" style="width:28px;height:28px;flex:none;border-radius:50%;border:1.5px dashed var(--mut)"></span>';
  const arrow = '<span aria-hidden="true" style="color:var(--teal)">→</span>';
  const pathOf = (o) => `<div class="row" style="gap:6px;flex-wrap:wrap">${dot(S.me.name || __('Vos'), 'var(--tt-bg)', 'var(--tt)')}${arrow}${dot(o.by)}${arrow}${o.hops > 1 ? ghost + arrow : ''}${o.revealed ? dot(o.revealed.target, 'var(--tg-bg)', 'var(--tg)') : ghost}</div>`;

  async function loadPro(force) {
    if (!on() || S.offline) return;
    if (S.proBusy || (!force && S.pro && Date.now() - S.proAt < 20e3)) return;
    S.proBusy = true;
    try { S.pro = await api('GET', '/api/pro'); S.proAt = Date.now(); S.proErr = ''; if (S.data.pro) S.data.pro.inbox = (S.pro.inbox || []).length; }
    catch (e) { S.proErr = e.message; S.proAt = Date.now(); } finally { S.proBusy = false; } // con error, reintenta en 20 s, no en cada dibujo
    if (route()[0] === 'agentes' || route()[0] === 'hoy') render();
  }
  const refresh = async () => { await loadPro(true); };

  // ---------- lo que te toca decidir ----------
  const INBOX_TITLE = { pre: __('Tu agente necesita tu OK'), vouch: __('Te piden que respondas por alguien'), hold: __('Te piden una presentación') };
  const titleOf = (x) => (x.self ? (x.kind === 'pre' ? __('Alguien busca a alguien como vos') : __('{0} te eligió', esc(x.who))) : INBOX_TITLE[x.kind]);
  function inboxCard(x, i) {
    const who = x.kind === 'vouch' ? __('{0} quiere llegar a alguien por vos', esc(x.who)) : __('{0} busca', esc(x.who));
    return `<button class="banner" style="margin:0 0 8px" data-act="pro-open" data-i="${i}"><b>${titleOf(x)}</b><br>${who}: "${esc(x.need)}"${x.deadline ? `<br><span class="tiny">${__('Vence en {0} h', hoursLeft(x.deadline))}</span>` : ''}</button>`;
  }
  const candRow = (c, pickable, first) => `<label class="card row" style="margin:0 0 6px;cursor:${pickable ? 'pointer' : 'default'}">${pickable ? `<input type="radio" name="pro-cand" value="${c.id}" ${first ? 'checked' : ''} style="width:20px;height:20px;flex:none">` : ''}<span class="grow small"><b>${esc(c.name)}</b><div class="tiny muted">${esc(c.what || __('Sin rubro cargado'))}</div>${c.note ? `<div class="tiny" style="color:var(--amber)">${__('Ojo: {0}', esc(c.note))}</div>` : ''}</span></label>`;
  function sheetInbox(i) {
    const x = (S.pro.inbox || [])[i]; if (!x) return;
    const act = (ok, label, cls = '', extra = '') => `<button class="btn grow ${cls}" data-act="pro-answer" data-q="${x.q}" data-o="${x.o}" data-ok="${ok ? 1 : 0}"${extra}>${label}</button>`;
    let b = `<h2>${titleOf(x)}</h2>`;
    b += `<div class="card col"><div class="small" style="line-height:1.45"><b>${esc(x.who)}</b>${x.voucher ? (' ' + __('(responde {0})', esc(x.voucher))) : ''} ${x.kind === 'vouch' ? __('quiere llegar a alguien pasando por vos') : __('busca')}:</div><div class="small">"${esc(x.need)}"</div><div class="tiny muted">${esc(x.reason)}</div></div>`;
    if (x.self) { // te busca a vos: con lo que contaste de vos, no con tus contactos
      b += x.kind === 'pre'
        ? `<p class="sub">${__('Encaja con lo que contaste de vos. Si aceptás, {0} ve que podés ayudar vos (con tu nombre). Si te elige, te pregunto antes de pasarle tu mail.', esc(firstName(x.who)))}</p><div class="row">${act(false, __('Ahora no'))}${act(true, __('Puedo ayudar'), 'primary')}</div>`
        : `<p class="sub">${__('Si aceptás, le pasamos tu nombre y tu mail para que te escriba. Nada más.')}</p><div class="row">${act(false, __('Ahora no'))}${act(true, __('Pasale mi mail'), 'primary')}</div>`;
    } else if (x.kind === 'pre') {
      b += `<div class="section">${__('En tu red encajan · solo lo ves vos')}</div>${x.candidates.map((c) => candRow(c, false)).join('') || `<div class="small muted">${__('Ya no hay nadie que encaje.')}</div>`}
      <p class="sub">${__('Si aceptás, solo se entera de que hay un camino por vos. No ve nombres. Si decís que no, no se entera de nada.')}</p>
      <div class="row">${act(false, __('Ahora no'))}${act(true, __('Decirle que hay camino'), 'primary')}</div>`;
    } else if (x.kind === 'vouch') {
      b += `<p class="sub">${__('Tu agente encontró que alguien de tu gente conoce a quien {0} busca. Si aceptás, le pasás el pedido a esa persona poniendo tu nombre: si el pedido resulta malo, también baja la confianza que te tienen a vos.', esc(firstName(x.who)))}</p>
      <div class="row">${act(false, __('Prefiero no'))}${act(true, __('Responder por {0}', esc(firstName(x.who))), 'primary')}</div>`;
    } else {
      b += `<div class="section">${__('¿A quién le presentás?')}</div>${x.candidates.map((c, k) => candRow(c, true, k === 0)).join('') || `<div class="small muted">${__('Ya no hay nadie que encaje.')}</div>`}
      <p class="sub">${__('Al aceptar, la intro queda armada en Conectar y le preguntás a esa persona como siempre, con el mensaje listo y el link para que responda. Su nombre se comparte solo si dice que sí.')}</p>
      ${x.candidates.length ? `<button class="btn primary full" data-act="pro-answer" data-q="${x.q}" data-o="${x.o}" data-ok="1" data-pick="1">${__('Aceptar y preguntarle')}</button>` : ''}
      <div class="row" style="margin-top:8px">${act(false, __('No encaja'))}${act(false, __('Es un pedido basura'), 'danger', ' data-spam="1"')}</div>
      <div class="tiny muted" style="margin-top:6px">${__('"Basura" le baja la confianza a quien pidió y a quien lo avaló. Tenés {0} h para contestar.', hoursLeft(x.deadline))}</div>`;
    }
    openSheet(b + `<button class="btn full" style="margin-top:10px" data-act="close">${__('Cerrar')}</button>`);
  }

  // ---------- tus búsquedas ----------
  const STATE_TAG = { disponible: [__('Disponible'), 'tt'], elegida: [__('Esperando respuesta'), 'ta'], aceptada: [__('En curso'), 'tt'], hecha: [__('Presentados'), 'tg'], fruto: [__('Dio fruto'), 'tg'], sin_fruto: [__('No sirvió'), 'tr'], rechazada: [__('No salió'), 'tr'], vencida: [__('Venció'), 'tr'] };
  const tag = ([l, k]) => `<span class="tag" style="background:var(--${k}-bg);color:var(--${k})">${l}</span>`;
  function steps(o) {
    const list = [[__('Elegiste este camino'), true], [__('{0} aceptó presentarte', esc(firstName(o.by))), ['aceptada', 'hecha', 'fruto', 'sin_fruto'].includes(o.state)], [__('La otra persona dijo que sí'), ['hecha', 'fruto', 'sin_fruto'].includes(o.state)]];
    const now = list.findIndex((x) => !x[1]);
    return `<div class="col" style="gap:4px">${list.map(([l, done], i) => `<div class="row small" style="gap:8px;color:${done ? 'var(--tx2)' : i === now ? 'var(--tx)' : 'var(--mut)'};font-weight:${i === now ? 600 : 400}"><span style="width:9px;height:9px;border-radius:5px;flex:none;border:1.5px solid ${done ? 'var(--green)' : i === now ? 'var(--amber)' : 'var(--mut)'};background:${done ? 'var(--green)' : i === now ? 'var(--amber)' : 'transparent'}"></span>${l}</div>`).join('')}</div>`;
  }
  function offerCard(q, o) {
    const where = o.self ? __('{0} puede ayudarte directo', esc(o.by)) : o.hops > 1 ? __('Por {0} y un contacto suyo', esc(o.by)) : __('Por {0}', esc(o.by));
    let b = `<div class="card col" style="gap:8px${o.best ? ';border-color:var(--teal)' : ''}">${pathOf(o)}<div class="row"><span class="grow small b">${where}</span>${o.state === 'disponible' ? tag([o.strength === 'cercano' ? __('Relación cercana') : __('Conocido'), o.strength === 'cercano' ? 'tg' : 'tt']) : tag(STATE_TAG[o.state] || ['', 'tt'])}</div>`;
    if (o.best) b += `<div class="tiny" style="color:var(--teal)">${__('La ruta más confiable para vos')}</div>`;
    b += `<div class="tiny muted">${o.hops > 1 ? (__('Dos saltos.') + ' ') : ''}${esc(o.reason)}</div>`;
    if (o.state === 'disponible') b += `<button class="btn ${o.best || q.offers.filter((x) => x.state === 'disponible').length === 1 ? 'primary' : ''} full" data-act="pro-pick" data-q="${q.id}" data-o="${o.id}">${__('Pedir por acá')}</button>`;
    else if (o.state === 'elegida') b += `<div class="small">${__('Esperando a {0}.{1}', esc(firstName(o.waiting || o.by)), o.deadline ? (' ' + __('Tiene {0} h para contestar.', hoursLeft(o.deadline))) : '')}</div>`;
    else if (o.state === 'aceptada') b += steps(o);
    else if (o.revealed && ['hecha', 'fruto', 'sin_fruto'].includes(o.state)) {
      b += `<div class="row">${dot(o.revealed.target, 'var(--tg-bg)', 'var(--tg)')}<span class="grow small"><b>${esc(o.revealed.target)}</b><div class="tiny muted">${o.self ? (o.revealed.contact ? __('Escribile: {0}', `<a href="mailto:${esc(o.revealed.contact)}">${esc(o.revealed.contact)}</a>`) : __('Aceptó que le escribas')) : __('Te lo presentó {0}', esc(o.revealed.holder))}</div></span></div>`;
      if (o.state === 'hecha') b += `<div class="small">${__('¿Sirvió la presentación?')}</div><div class="row"><button class="btn grow" data-act="pro-outcome" data-q="${q.id}" data-o="${o.id}" data-ok="0">${__('No mucho')}</button><button class="btn primary grow" data-act="pro-outcome" data-q="${q.id}" data-o="${o.id}" data-ok="1">${__('Sí, dio fruto')}</button></div>`;
    } else if (o.why) b += `<div class="small muted">${esc(o.why)}</div>`;
    return b + '</div>';
  }
  function questBlock(q) {
    let b = `<div class="row" style="margin-top:14px"><span class="grow small b" style="line-height:1.4">"${esc(q.need)}"</span><button class="btn sm" data-act="pro-close" data-q="${q.id}" aria-label="${__('Archivar la búsqueda: {0}', esc(q.need))}">${__('Archivar')}</button></div>`;
    if (q.offers.length) b += `<div class="tiny muted" style="margin:2px 0 8px">${__('{0}. No ves quién es la persona hasta que todos en el camino digan que sí.', plural(q.offers.length, __('camino'), __('caminos')))}</div>` + q.offers.map((o) => offerCard(q, o)).join('');
    else b += `<div class="card small muted" style="margin-top:6px">${q.waiting ? __('Tu agente preguntó y hay gente que tiene que dar su OK antes de contestarte. Te aviso si aparece un camino.') : __('Por ahora nadie de tu red de confianza llega a alguien así.')}</div>`;
    return b;
  }

  // ---------- tu agente: reglas, confianza y otras redes ----------
  const MODES = [['off', __('No participo')], ['ask', __('Me pregunta antes')], ['auto', __('Responde solo')]];
  function settingsBlock(P) {
    const chk = (k, l, sub) => `<label class="check" style="margin:0;padding:0"><input type="checkbox" data-act="pro-set" data-k="${k}" ${P[k] ? 'checked' : ''}><span class="small">${l}${sub ? `<br><span class="tiny muted">${sub}</span>` : ''}</span></label>`;
    let b = `<div class="section">${__('Cómo responde tu agente')}</div><div class="card col"><div class="seg" style="grid-template-columns:repeat(3,1fr)" role="group" aria-label="${__('Cómo responde tu agente')}">${MODES.map(([k, l]) => `<button style="height:auto;padding:8px 4px;line-height:1.3" class="${P.mode === k ? 'on' : ''}" data-act="pro-mode" data-v="${k}" aria-pressed="${P.mode === k}">${l}</button>`).join('')}</div>
      <div class="tiny muted" style="line-height:1.45">${P.mode === 'off' ? __('Tu agente no contesta pedidos de nadie. Vos podés seguir buscando.') : P.mode === 'auto' ? __('Dice que hay un camino sin consultarte, solo a gente en la que ya confiás. Presentar a alguien siempre lo decidís vos.') : __('Antes de decirle a alguien que hay un camino, te pregunta.')}</div>
      ${chk('hops', __('Pasar pedidos un salto más'), __('Solo de gente por la que respondés.'))}${chk('sales', __('Aceptar pedidos de venta'))}</div>`;
    // lo que contás de vos: así te llega lo que te busca a vos (nunca mira tus contactos)
    b += `<div class="section">${__('Que me encuentren a mí')}</div><div class="card col"><label class="check" style="margin:0;padding:0"><input type="checkbox" id="pro-self-on" ${P.self && P.self.on ? 'checked' : ''}><span class="small">${__('Avisame cuando alguien busque lo que hago yo')}<br><span class="tiny muted">${__('Te pregunto antes de decir que podés ayudar, y otra vez antes de pasar tu mail. Lo escribís vos; no mira tus contactos.')}</span></span></label>
      <label for="pro-self-text">${__('En qué podés ayudar vos')}</label><textarea id="pro-self-text" maxlength="200" style="min-height:60px" placeholder="${__('Ej: diseño de producto para fintech, armar equipos de ventas B2B')}">${esc((P.self && P.self.text) || '')}</textarea><button class="btn sm" data-act="pro-self">${__('Guardar')}</button></div>`;
    b += `<div class="section">${__('A quién nunca ofrece')}</div><div class="card small" style="line-height:1.45">${__('{0} "no ofrecer" y {1}. Tampoco ofrece a alguien con quien no tengas historia (un encuentro registrado, o colega para arriba). Se cambia en la ficha de cada uno.', plural(P.noOffer.no, __('contacto marcado'), __('contactos marcados')), plural(P.noOffer.priv, __('privado'), __('privados')))}</div>`;
    b += `<div class="section">${__('En quién confía tu agente')}</div>` + (P.community ? `<div class="card small" style="line-height:1.45">${__('Sos parte de una comunidad: tu agente habla con los de las {0} personas que se sumaron, y ellos con el tuyo. En la app, nadie ve la red de nadie.', P.peersTotal)}</div>` : '') + (P.peers.length ? P.peers.map((p) => `<div class="card col" style="gap:6px"><div class="row">${dot(p.name)}<span class="grow small"><b>${esc(p.name)}</b>${p.remote ? ` <span class="tag">${__('otra red')}</span>` : ''}<div class="tiny muted">${esc(p.reason)}</div></span></div><div class="bar" role="img" aria-label="${__('Confianza de tu agente en {0}', esc(p.name))}"><div style="width:${Math.max(4, p.trust)}%;background:${p.trust >= 55 ? 'var(--teal)' : 'var(--amber)'}"></div></div></div>`).join('') : `<div class="card small muted">${__('Todavía no tenés a nadie conectado. Invitá a alguien a Red o conectá con otra red.')}</div>`);
    if (P.peersTotal > P.peers.length) b += `<div class="tiny muted" style="margin-top:4px">${__('Y {0} más. Arriba, con quienes ya pasó algo.', P.peersTotal - P.peers.length)}</div>`;
    b += `<div class="tiny muted" style="margin-top:4px">${__('La barra es solo para vos: nadie ve un puntaje de nadie. Sale de lo que pasó entre ustedes.')}</div>`;
    b += `<div class="section">${__('Otras redes')}</div><div class="card col"><div class="small" style="line-height:1.45">${__('Si alguien usa Red en otro servidor, pueden conectar a sus agentes. Uno genera un código y el otro lo pega. Entre redes viajan solo pedidos y respuestas del tipo "hay un camino".')}</div>
      ${P.links.map((l) => `<div class="row small"><span class="grow">${esc(l.name || __('Esperando que peguen el código'))} <span class="tiny muted">${l.status === 'activo' ? esc(String(l.url).replace(/^https?:\/\//, '')) : __('pendiente')}</span></span><button class="btn sm danger" data-act="pro-linkdel" data-id="${l.id}">${__('Desconectar')}</button></div>${l.code ? `<div class="row"><code class="grow tiny" style="word-break:break-all">${esc(l.code)}</code><button class="btn sm" data-act="copy" data-v="${esc(l.code)}">${__('Copiar')}</button></div>` : ''}`).join('')}
      <div class="row"><button class="btn sm grow" data-act="pro-linknew">${__('Generar un código')}</button><button class="btn sm grow" data-act="pro-linkjoin">${__('Tengo un código')}</button></div></div>`;
    return b;
  }

  // ---------- el pulso (solo quien administra): la métrica que importa ----------
  // Intros por la red de agentes que dieron fruto, semana a semana, y lo que la mueve: cuánto tarda un pedido en llegar
  // al "sí" de la otra persona y cuántos contestan a tiempo cuando les toca decidir. Solo cuentas, nunca quién.
  function pulseBlock(P) {
    const x = P.pulse; if (!x) return '';
    const max = Math.max(1, ...x.weeks.map((w) => w.fruit)); const fd = (d) => window.RedApp.fmtDate(d);
    const bars = x.weeks.map((w, i) => { const lbl = __('Semana del {0}: {1} con fruto, {2} hechas', fd(w.start), w.fruit, w.made); const last = i === x.weeks.length - 1;
      return `<div tabindex="0" role="img" aria-label="${esc(lbl)}" title="${esc(lbl)}" style="flex:1;height:100%;display:flex;align-items:flex-end;cursor:default">${w.fruit ? `<div style="width:100%;height:${Math.max(6, Math.round((100 * w.fruit) / max))}%;background:var(--teal);opacity:${last ? 1 : 0.55};border-radius:4px 4px 0 0"></div>` : '<div style="width:100%;height:2px;background:var(--line)"></div>'}</div>`; }).join('');
    const tile = (big, label, sub, warn) => `<div class="card col" style="margin:0;gap:2px;padding:10px"><div style="font-size:20px;font-weight:700;line-height:1.2">${big}</div><div class="tiny" style="line-height:1.3">${label}</div>${sub ? `<div class="tiny" style="line-height:1.3;color:${warn ? 'var(--amber)' : 'var(--mut)'}">${sub}</div>` : ''}</div>`;
    const dash = '—'; const slow = x.hoursToYes != null && x.hoursToYes > 48; const low = x.answerRate != null && x.answerRate < 70;
    let b = `<div class="section">${__('El pulso de la red')}</div><div class="card col" style="gap:10px">
      <div class="small" style="line-height:1.45">${__('<b style="font-size:22px">{0}</b> intros por la red de agentes dieron fruto esta semana', x.thisWeek)} <span class="muted">· ${__('la anterior: {0}', x.lastWeek)}</span></div>
      <div style="display:flex;gap:2px;height:64px;border-bottom:1px solid var(--line)">${bars}</div>
      <div class="row tiny muted" style="justify-content:space-between"><span>${fd(x.weeks[0].start)}</span><span>${__('esta semana')}</span></div></div>`;
    b += `<div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-top:8px">
      ${tile(x.hoursToYes == null ? dash : x.hoursToYes < 1 ? __('< 1 h') : __('{0} h', Math.round(x.hoursToYes)), __('del pedido al sí'), x.hoursToYes == null ? '' : slow ? __('meta: menos de 48 h') : __('dentro de la meta'), slow)}
      ${tile(x.answerRate == null ? dash : x.answerRate + '%', __('contestan a tiempo'), x.asked ? __('{0} decisiones', x.asked) : '', low)}
      ${tile(x.quests ? `${x.withPath}/${x.quests}` : dash, __('búsquedas con camino'), __('últimos 30 días'))}
      ${tile(x.joinRate == null ? dash : x.joinRate + '%', __('presentados que se suman'), x.saidYes ? __('{0} de {1}: así crece la red', x.joined, x.saidYes) : __('cuando digan que sí'))}</div>`;
    return b + `<div class="tiny muted" style="margin-top:6px;line-height:1.45">${__('Solo lo ves vos, y son solo cuentas: nunca quién pidió, a quién ni qué.')}</div>`;
  }

  // ---------- tu agente hoy: a cuántos de los tuyos puede ofrecer ----------
  // Un agente sin a quién ofrecer no contesta nada. Esto muestra cuántos de tu red puede proponer y qué falta para el resto.
  function readyBlock() {
    const R = K.agentReadiness(S.data.contacts, S.data.interactions); if (!R.total) return '';
    const sug = closeSugs().length; const low = R.ready < Math.min(10, R.total);
    let b = `<div class="section">${__('Tu agente hoy')}</div><div class="card col" style="gap:8px"><div class="row"><span class="grow small" style="line-height:1.45">${__('Puede ofrecer a <b>{0}</b> de tus {1} contactos.', R.ready, R.total)}</span></div><div class="bar" role="img" aria-label="${__('{0} de {1}', R.ready, R.total)}"><div style="width:${Math.max(2, Math.round((100 * R.ready) / R.total))}%;background:${low ? 'var(--amber)' : 'var(--teal)'}"></div></div>`;
    if (R.noWhat) b += `<div class="tiny muted" style="line-height:1.45">${__('Podría ofrecer a {0} más, pero no dicen qué hacen, así que ningún pedido les encaja.', R.noWhat)}</div>`;
    b += `<div class="tiny muted" style="line-height:1.45">${__('Ofrece a quien tiene historia con vos: un encuentro, un mail (si conectaste el mail) o cercanía de colega para arriba.')}</div><div class="row" style="flex-wrap:wrap">`;
    if (sug) b += `<button class="btn sm primary" data-act="closereview">${sug === 1 ? __('Revisar 1 que parece cercano') : __('Revisar {0} que parecen cercanos', sug)}</button>`;
    if (R.noWhat || low) b += `<button class="btn sm" data-go="cercanos">${__('Contar qué hacen')}</button>`;
    if (low) b += `<button class="btn sm" data-go="ajustes/conexiones">${__('Conectar mail')}</button>`;
    return b + '</div></div>';
  }

  function vAgentes() {
    let b = header(__('Red de agentes'), TAG);
    if (!on()) return shell(b + `<div class="empty">${__('La red de agentes es parte de Red PRO, que está apagada en esta instalación.')}</div>`, 'agentes');
    const P = S.pro;
    if (!P || !P.enabled) { loadPro(); return shell(b + (S.proErr ? `<div class="card small">${esc(S.proErr)}</div><button class="btn full" data-act="pro-reload">${__('Reintentar')}</button>` : '<div class="empty"><span class="spin"></span></div>'), 'agentes'); }
    b += `<h1 style="font-size:24px">${__('¿A quién necesitás llegar?')}</h1><p class="sub">${__('Tu agente les pregunta a los agentes de tu gente de confianza. Te contestan solo si hay un camino: nadie ve la red de nadie.')}</p>
    <form id="fquest" class="col"><textarea id="q-need" style="min-height:72px" maxlength="300" placeholder="${__('Ej: alguien que haya abierto operación en México, idealmente fintech')}" aria-label="${__('A quién necesitás llegar')}"></textarea><button type="submit" class="btn primary" ${P.quota.used >= P.quota.max ? 'disabled' : ''}>${__('Buscar un camino')}</button></form>
    <div class="tiny muted" style="margin-top:6px">${__('{0} Sumás más ayudando a otros.{1}', P.quota.used >= P.quota.max ? __('Usaste tus {0} búsquedas del mes.', P.quota.max) : __('Te quedan {0} de {1} búsquedas este mes.', P.quota.max - P.quota.used, P.quota.max), P.newcomer ? (' ' + __('Como recién empezás, tus búsquedas llegan a un salto; después de tu primera intro llegan a dos.')) : '')}</div>`;
    b += pulseBlock(P) + readyBlock();
    if (P.inbox.length) b += `<div class="section">${__('Para vos · {0}', P.inbox.length)}</div>` + P.inbox.map(inboxCard).join('');
    if (P.quests.length) b += `<div class="section">${__('Tus búsquedas')}</div>` + P.quests.map(questBlock).join('');
    // recibos: prueba firmada de que una presentación dio fruto; los tienen solo quienes participaron
    if ((P.receipts || []).length) b += `<div class="section">${__('Tus recibos · {0}', P.receipts.length)}</div>` + P.receipts.map((r) => `<div class="card col" style="gap:6px"><div class="small" style="line-height:1.45">${r.connector === r.to ? __('{0} ayudó directo a {1}', esc(r.connector), esc(r.from)) : __('{0} le presentó a {1} a {2}', esc(r.connector), esc(r.from), esc(r.to))}${r.topic ? ` <span class="muted">· ${esc(r.topic)}</span>` : ''}</div><div class="tiny muted">${__('Dio fruto · confirmado el {0}', esc(r.confirmedOn))}</div><div class="row"><button class="btn sm grow" data-act="copy" data-v="${esc(r.text)}">${__('Copiar el recibo')}</button><button class="btn sm grow" data-act="pro-rcpt" data-id="${r.id}">${__('Descargar')}</button></div></div>`).join('') + `<div class="tiny muted" style="margin-top:4px;line-height:1.45">${__('Lo firma esta instalación. Lo tienen solo quienes participaron, y cualquiera lo puede comprobar en {0}/recibo. No dice montos.', esc(location.origin))}</div>`;
    b += settingsBlock(P);
    b += `<div class="tiny muted" style="margin-top:14px;line-height:1.5">${__('Quien no quiera ser propuesto para presentaciones puede pedirlo en')} <span style="color:var(--tx2)">${__('{0}/no-ofrecer', esc(location.origin))}</span>${__(', tenga o no cuenta.')}</div>`;
    return shell(b, 'agentes').replace('class="fab"', 'class="fab hidden"');
  }
  window.vAgentes = vAgentes;
  // accesos desde el resto de la app (solo con PRO)
  window.RedPro = {
    on, load: loadPro,
    hoyBanner: () => { if (!on()) return ''; const n = (S.pro ? S.pro.inbox.length : S.data.pro && S.data.pro.inbox) || 0; return n ? `<button class="banner" data-go="agentes">${__('<b>{0}</b> {1} tu respuesta en la red de agentes →', n, n === 1 ? __('pedido espera') : __('pedidos esperan'))}</button>` : ''; },
    entryCard: () => (on() ? `<button class="card row clickable" style="width:100%;text-align:left;color:inherit" data-go="agentes"><span class="grow">${__('<b>Red de agentes</b> {0}', TAG)}<div class="tiny muted">${__('¿Nadie de tu red lo hace? Buscá un camino por tu gente de confianza.')}</div></span><span aria-hidden="true">→</span></button>` : ''),
    noOfferField: (c) => (on() ? `<label class="check" style="margin-top:12px;padding:0"><input type="checkbox" id="f-nooffer" ${c.noOffer ? 'checked' : ''}><span>${__('No ofrecerlo en la red de agentes {0}', TAG)}<br><span class="tiny muted">${__('Tu agente nunca lo va a proponer para una presentación.')}</span></span></label>` : ''),
  };

  // ---------- acciones ----------
  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'fquest' && e.target.id !== 'fprolink') return;
    e.preventDefault(); const btn = e.target.querySelector('button[type=submit]'); if (btn) btn.disabled = true;
    try {
      if (e.target.id === 'fquest') { const need = document.getElementById('q-need').value.trim(); if (!need) return; const r = await api('POST', '/api/pro/quest', { need }); await refresh(); if (r && r.existing) { toast(__('Ya tenías una búsqueda parecida abierta: es esa, y no gastaste otra.')); return; } const q = S.pro.quests[0]; toast(q && q.offers.length ? __('Tu agente encontró {0}', plural(q.offers.length, __('camino'), __('caminos'))) : __('Tu agente ya preguntó. Te aviso si aparece un camino.')); }
      else { const r = await api('POST', '/api/pro/links/join', { code: document.getElementById('pl-code').value.trim() }); closeSheet(); await refresh(); toast(__('Conectado con {0}', r.name || __('la otra red'))); }
    } catch (err) { toast(err.message); } finally { if (btn) btn.disabled = false; }
  });
  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-act^="pro-"]'); if (!el) return; const a = el.dataset.act, d = el.dataset;
    try {
      switch (a) {
        case 'pro-reload': S.proErr = ''; return refresh();
        case 'pro-open': return sheetInbox(+d.i);
        case 'pro-answer': {
          const body = { q: +d.q, o: +d.o, ok: d.ok === '1', spam: d.spam === '1' };
          if (d.pick) { const c = document.querySelector('input[name="pro-cand"]:checked'); if (!c) return toast(__('Elegí a quién presentar')); body.candidate = +c.value; }
          el.disabled = true; const r = await api('POST', '/api/pro/answer', body); closeSheet(); await refresh();
          if (r.intro) { await reload().catch(() => {}); toast(__('La intro quedó armada en Conectar'), { label: __('Ver'), fn: () => go('conectar') }); } else toast(body.ok ? __('Listo') : __('Respondido'));
          return;
        }
        case 'pro-pick': el.disabled = true; await api('POST', `/api/pro/quest/${d.q}/pick`, { o: +d.o }); await refresh(); return toast(__('Pedido enviado. Tienen 48 horas para contestar.'));
        case 'pro-outcome': el.disabled = true; await api('POST', `/api/pro/quest/${d.q}/outcome`, { o: +d.o, ok: d.ok === '1' }); await refresh(); return toast(__('Gracias: así el mapa aprende'));
        case 'pro-close': await api('POST', `/api/pro/quest/${d.q}/close`, {}); return refresh();
        case 'pro-mode': await api('PUT', '/api/pro/settings', { mode: d.v }); return refresh();
        case 'pro-set': await api('PUT', '/api/pro/settings', { [d.k]: el.checked }); return refresh();
        case 'pro-rcpt': { const r = (S.pro.receipts || []).find((x) => x.id === +d.id); if (!r) return; const { text, ...payload } = r; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ receipt: text, ...payload }, null, 2)], { type: 'application/json' })); a.download = `recibo-${r.confirmedOn}.json`; a.click(); return; }
        case 'pro-self': { const text = document.getElementById('pro-self-text').value.trim(); const on = document.getElementById('pro-self-on').checked; if (on && text.length < 3) { toast(__('Contá en qué podés ayudar')); return; } await api('PUT', '/api/pro/settings', { self: { on, text } }); await refresh(); return toast(on ? __('Listo: te aviso cuando alguien busque eso') : __('Guardado')); }
        case 'pro-linknew': await api('POST', '/api/pro/links', {}); await refresh(); return toast(__('Pasale el código a la otra persona'));
        case 'pro-linkjoin': return openSheet(`<h2>${__('Conectar con otra red')}</h2><p class="sub">${__('Pegá el código que te pasó la otra persona. Sus agentes van a poder preguntarse si hay un camino, con las mismas reglas que acá.')}</p><form id="fprolink"><label for="pl-code">${__('Código')}</label><textarea id="pl-code" required style="min-height:80px"></textarea><div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow">${__('Conectar')}</button></div></form>`);
        case 'pro-linkdel': await api('DELETE', '/api/pro/links/' + d.id); return refresh();
      }
    } catch (err) { toast(err.message || __('No se pudo')); el.disabled = false; if (a === 'pro-set') el.checked = !el.checked; }
  });
})();
