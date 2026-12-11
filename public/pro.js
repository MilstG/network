/* Red PRO — la red de agentes ("un GPS de personas"). Solo existe si quien administra prendió PRO; con PRO apagado
   este archivo no dibuja nada y Red queda como siempre. Usa lo que define app.js (S, api, esc, openSheet…). */
(function () {
  const { I, S, K, C, api, toast, openSheet, closeSheet, render, go, header, shell, firstName, initials, esc, reload, route, closeSugs } = window.RedApp;
  const on = () => !!(S.me && S.me.pro);
  const TAG = `<span class="tag pro-tag">${__('PRO')}</span>`;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const hoursLeft = (iso) => Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 3600e3));
  const dot = (name, bg = 'var(--ta-bg)', fg = 'var(--ta)') => `<span class="av" style="width:28px;height:28px;font-size:10px;background:${bg};color:${fg}">${esc(initials(name))}</span>`;
  const ghost = '<span aria-hidden="true" style="width:28px;height:28px;flex:none;border-radius:50%;border:1.5px dashed var(--mut)"></span>';
  const arrow = '<span aria-hidden="true" style="color:var(--teal)">→</span>';
  const pathOf = (o) => `<div class="row" style="gap:6px;flex-wrap:wrap">${dot(S.me.name || __('Vos'), 'var(--tt-bg)', 'var(--tt)')}${arrow}${dot(o.by)}${arrow}${o.hops > 1 ? ghost + arrow : ''}${o.revealed ? dot(o.revealed.target, 'var(--tg-bg)', 'var(--tg)') : ghost}</div>`;

  // De qué se trata un pedido (para qué es y si apura): lo que los agentes se dicen antes de avisarle a nadie
  const INTENT = { consejo: __('Un consejo'), servicio: __('Contratar un servicio'), trabajo: __('Búsqueda laboral'), inversion: __('Inversión'), socio: __('Un socio'), venta: __('Vender algo') };
  const URG = { ya: __('Para esta semana'), sin_apuro: __('Sin apuro') };
  const briefText = (b) => [b && INTENT[b.intent], b && URG[b.urgency]].filter(Boolean).join(' · ');
  const briefLine = (b) => (briefText(b) ? `<div class="tiny muted">${briefText(b)}</div>` : '');

  // Credenciales que mostró quien pide: cuántas y de qué temas, nunca con quién
  const shownLine = (s) => (s && s.n ? `<div class="tiny" style="color:var(--teal)">${s.n === 1 ? __('Muestra 1 credencial: una presentación en la que participó dio fruto') : __('Muestra {0} credenciales: presentaciones en las que participó dieron fruto', s.n)}${s.topics && s.topics.length ? ' (' + esc(s.topics.join(', ')) + ')' : ''}.</div>` : '');
  const ROLE = { seeker: __('Buscaste'), connector: __('Conectaste'), voucher: __('Respondiste por alguien') };
  const monthName = (m) => { const [y, mo] = String(m || '').split('-'); return y && mo ? new Date(+y, +mo - 1, 1).toLocaleDateString(window.RedI18n.locale, { month: 'short', year: 'numeric' }) : ''; };

  async function loadPro(force) {
    if (!on() || S.offline) return;
    // quien se acaba de sumar arranca por "¿A quién necesitás llegar?" (una vez)
    if (S.me.welcome && !S.welcomeGone && route()[0] === 'hoy') { S.welcomeGone = true; location.hash = '#/bienvenida'; return; }
    if (S.proBusy || (!force && S.pro && Date.now() - S.proAt < 20e3)) return;
    S.proBusy = true;
    try { S.pro = await api('GET', '/api/pro'); S.proAt = Date.now(); S.proErr = ''; if (S.data.pro) S.data.pro.inbox = (S.pro.inbox || []).length; }
    catch (e) { S.proErr = e.message; S.proAt = Date.now(); } finally { S.proBusy = false; } // con error, reintenta en 20 s, no en cada dibujo
    if (['agentes', 'hoy', 'bienvenida', 'conectar'].includes(route()[0])) render();
  }
  const refresh = async () => { await loadPro(true); };

  // ---------- lo que te toca decidir ----------
  // A quién puede elegir el dueño cuando su agente no encontró a nadie (el servidor lo vuelve a comprobar)
  const pickable = () => S.data.contacts.filter((c) => c.name && !c.private && !c.noOffer && !c.deletedAt && !c.host && !c.memberId && !c.peerNode && !window.RedCore.isSample(c)).sort((a, b) => (b.closeness || 2) - (a.closeness || 2) || a.name.localeCompare(b.name));
  const normName = (v) => String(v || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const INBOX_TITLE = { pre: __('Tu agente necesita tu OK'), blind: __('¿Conocés a alguien?'), vouch: __('Te piden que respondas por alguien'), hold: __('Te piden una presentación') };
  const titleOf = (x) => (x.self ? (x.kind === 'pre' ? __('Alguien busca a alguien como vos') : __('{0} te eligió', esc(x.who))) : INBOX_TITLE[x.blind ? 'blind' : x.kind]);
  function inboxCard(x, i) {
    const who = x.kind === 'vouch' ? __('{0} quiere llegar a alguien por vos', esc(x.who)) : __('{0} busca', esc(x.who));
    return `<button class="banner" style="margin:0 0 8px" data-act="pro-open" data-i="${i}"><b>${titleOf(x)}</b><br>${who}: "${esc(x.need)}"${x.deadline ? `<br><span class="tiny">${__('Vence en {0} h', hoursLeft(x.deadline))}</span>` : ''}</button>`;
  }
  const candRow = (c, pickable, first) => `<label class="card row" style="margin:0 0 6px;cursor:${pickable ? 'pointer' : 'default'}">${pickable ? `<input type="radio" name="pro-cand" value="${c.id}" ${first ? 'checked' : ''} style="width:20px;height:20px;flex:none">` : ''}<span class="grow small"><b>${esc(c.name)}</b><div class="tiny muted">${esc(c.what || __('Sin rubro cargado'))}</div>${c.note ? `<div class="tiny" style="color:var(--amber)">${__('Ojo: {0}', esc(c.note))}</div>` : ''}</span></label>`;
  function sheetInbox(i) {
    const x = (S.pro.inbox || [])[i]; if (!x) return;
    const act = (ok, label, cls = '', extra = '') => `<button class="btn grow ${cls}" data-act="pro-answer" data-q="${x.q}" data-o="${x.o}" data-ok="${ok ? 1 : 0}"${extra}>${label}</button>`;
    let b = `<h2>${titleOf(x)}</h2>`;
    b += `<div class="card col"><div class="small" style="line-height:1.45"><b>${esc(x.who)}</b>${x.comm ? (' ' + __('(de {0})', esc(x.comm))) : x.voucher ? (' ' + __('(responde {0})', esc(x.voucher))) : ''} ${x.kind === 'vouch' ? __('quiere llegar a alguien pasando por vos') : __('busca')}:</div><div class="small">"${esc(x.need)}"</div>${briefLine(x.brief)}<div class="tiny muted">${esc(x.reason)}</div>${shownLine(x.shown)}</div>`;
    if (x.self) { // te busca a vos: con lo que contaste de vos, no con tus contactos
      b += x.kind === 'pre'
        ? `<p class="sub">${__('Encaja con lo que contaste de vos. Si aceptás, {0} ve que podés ayudar vos (con tu nombre). Si te elige, te pregunto antes de pasarle tu mail.', esc(firstName(x.who)))}</p><div class="row">${act(false, __('Ahora no'))}${act(true, __('Puedo ayudar'), 'primary')}</div>`
        : `<p class="sub">${__('Si aceptás, le pasamos tu nombre y tu mail para que te escriba. Nada más.')}</p><div class="row">${act(false, __('Ahora no'))}${act(true, __('Pasale mi mail'), 'primary')}</div>`;
    } else if (x.kind === 'pre' && x.blind) {
      b += `<p class="sub">${__('Tu agente no encontró a nadie con lo que tenés anotado: a mucha gente de tu agenda la tenés solo con nombre y teléfono. Si conocés a alguien que encaje, elegilo.')}</p>
      <div class="card col"><label for="pro-who">${__('¿A quién presentarías?')}</label><input id="pro-who" list="pro-names" autocomplete="off" placeholder="${__('Un nombre de tu red')}"><datalist id="pro-names">${pickable().map((c) => `<option value="${esc(c.name)}">`).join('')}</datalist>
      <label for="pro-what">${__('¿Qué hace? (opcional, queda en su ficha)')}</label><input id="pro-what" maxlength="200" placeholder="${__('Ej: abogada laboral, tiene un estudio')}"></div>
      <p class="sub">${__('Si elegís a alguien, solo se entera de que hay un camino por vos. No ve nombres. Si decís que no, no se entera de nada.')}</p>
      <div class="row">${act(false, __('No conozco a nadie'))}${act(true, __('Decirle que hay camino'), 'primary', ' data-blind="1"')}</div>`;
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

  // ---------- otros verbos: preguntar, pasar una oportunidad, pedir una referencia ----------
  // Lo que te toca contestar (sigs) y lo que mandaste vos (signals). Quien manda nunca ve a cuántos les llegó.
  const VERB = { ask: { name: __('Preguntarle a tu gente'), tag: __('Pregunta') }, pass: { name: __('Pasar una oportunidad'), tag: __('Oportunidad') }, vouch: { name: __('Pedir una referencia'), tag: __('Referencia') } };
  const sigTitle = (x) => (x.verb === 'ask' ? __('{0} le pregunta a su gente', esc(x.who)) : x.verb === 'pass' ? __('{0} pasa una oportunidad', esc(x.who)) : __('{0} te pide una referencia', esc(x.who)));
  const sigCard = (x, i) => `<button class="banner" style="margin:0 0 8px" data-act="pro-sig" data-i="${i}"><b>${sigTitle(x)}</b><br>${x.verb === 'vouch' ? __('Ante {0}: {1}', esc(x.audience), esc(x.text)) : `"${esc(x.text)}"`}</button>`;
  function sheetSig(i) {
    const x = (S.pro.sigs || [])[i]; if (!x) return; const no = (label) => `<button class="btn grow" data-act="pro-siganswer" data-id="${x.id}" data-ok="0">${label}</button>`;
    let b = `<h2>${sigTitle(x)}</h2><div class="card small" style="line-height:1.45">${x.verb === 'vouch' ? `<div class="tiny muted">${__('Ante {0}, sobre:', esc(x.audience))}</div>` : ''}"${esc(x.text)}"</div>`;
    if (x.verb === 'ask') b += `<label for="sg-reply">${__('Tu respuesta')}</label><textarea id="sg-reply" maxlength="500" style="min-height:90px" placeholder="${__('Lo que sepas: una recomendación, un dato, una experiencia')}"></textarea><p class="sub">${__('Solo la ve {0}. Si no contestás, no se entera de que te llegó.', esc(firstName(x.who)))}</p><div class="row">${no(__('No sé'))}<button class="btn primary grow" data-act="pro-siganswer" data-id="${x.id}" data-ok="1" data-kind="reply">${__('Contestar')}</button></div>`;
    else if (x.verb === 'pass') {
      if (x.self) b += `<p class="sub">${__('Encaja con lo que contaste de vos.')}</p><button class="btn primary full" data-act="pro-siganswer" data-id="${x.id}" data-ok="1" data-kind="self">${__('Me interesa: avisale')}</button>`;
      if ((x.candidates || []).length) b += `<div class="section">${__('En tu red le puede servir a · solo lo ves vos')}</div>${x.candidates.map((c, k) => candRow(c, true, k === 0)).join('')}<p class="sub">${__('Si se la pasás, te dejo el mensaje listo para esa persona. {0} solo ve que se la pasaste a alguien, no a quién.', esc(firstName(x.who)))}</p><button class="btn ${x.self ? '' : 'primary'} full" data-act="pro-siganswer" data-id="${x.id}" data-ok="1" data-kind="pass">${__('Pasársela')}</button>`;
      b += `<div class="row" style="margin-top:8px">${no(__('No es para nadie que conozca'))}</div>`;
    } else b += `<label for="sg-note">${__('Qué querés decir (opcional)')}</label><input id="sg-note" maxlength="300" placeholder="${__('Ej: trabajamos juntos tres años, cumple lo que promete')}"><p class="sub">${__('Si aceptás, queda una referencia firmada con tu nombre, que {0} le manda a esa persona. Vale 90 días. Si preferís no, {0} no se entera.', esc(firstName(x.who)))}</p><div class="row">${no(__('Prefiero no'))}<button class="btn primary grow" data-act="pro-siganswer" data-id="${x.id}" data-ok="1" data-kind="vouch">${__('Responder por {0}', esc(firstName(x.who)))}</button></div>`;
    openSheet(b + `<button class="btn full" style="margin-top:10px" data-act="close">${__('Cerrar')}</button>`);
  }
  function signalCard(s) {
    let body = '';
    if (s.verb === 'ask') body = s.replies.length ? s.replies.map((r) => `<div class="small" style="line-height:1.45"><b>${esc(firstName(r.by))}:</b> ${esc(r.text)}</div>`).join('') : `<div class="tiny muted">${s.open ? __('Tu agente se la pasó a quienes más pueden saber. Si alguien contesta, te aviso.') : __('Nadie contestó.')}</div>`;
    else if (s.verb === 'pass') body = [...s.interested.map((n) => `<div class="small"><b>${__('A {0} le interesa', esc(n))}</b></div>`), ...s.passed.map((n) => `<div class="small">${__('{0} se la pasó a alguien de su red', esc(n))}</div>`)].join('') || `<div class="tiny muted">${s.open ? __('Le llega solo a quien le encaja a él o a alguien de su red. Si a alguien le interesa, te aviso.') : __('No hubo novedades.')}</div>`;
    else body = s.vouch ? `<div class="small" style="line-height:1.45"><b>${__('{0} respondió por vos', esc(s.by))}</b>${s.note ? `: "${esc(s.note)}"` : ''}</div><button class="btn sm primary" data-act="copy" data-v="${esc(s.vouch)}">${__('Copiar la referencia')}</button><div class="tiny muted" style="line-height:1.45">${__('Mandásela a {0}: la comprueba en {1}/recibo. Vale hasta el {2}.', esc(s.audience), esc(location.origin), window.RedApp.fmtDate(s.validUntil))}</div>` : `<div class="tiny muted">${s.open ? __('Esperando a {0}.', esc(firstName(s.by))) : __('No hubo respuesta.')}</div>`;
    return `<div class="card col" style="gap:6px"><div class="row"><span class="tag">${VERB[s.verb].tag}</span><span class="grow"></span><button class="btn sm" data-act="pro-sigclose" data-id="${s.id}">${__('Archivar')}</button></div><div class="small b" style="line-height:1.4">${s.verb === 'vouch' ? __('Ante {0}: {1}', esc(s.audience), esc(s.text)) : `"${esc(s.text)}"`}</div>${body}</div>`;
  }
  const VERB_FORM = {
    ask: [__('Tu agente se la pasa solo a quienes más pueden saber, como mucho a 8. Contesta quien quiere y vos ves solo las respuestas. No preguntes por una persona con nombre: eso no se pasa.'), __('Ej: ¿qué estudio contable usan para exportar servicios?'), __('Preguntar')],
    pass: [__('Algo que le puede servir a alguien: un puesto, un cliente que busca proveedor, una convocatoria. Le llega solo a quien le encaja a él o a alguien de su red, y cada uno decide si la pasa. No ves a quién le llegó.'), __('Ej: una fintech de Madrid busca CTO con experiencia en pagos'), __('Pasarla')],
    vouch: [__('Le pedís a una persona de tu gente que responda por vos ante alguien. Si acepta, te queda una referencia firmada para mandarle a esa persona. Nadie puede pedir referencias sobre otro: solo las pide uno mismo.'), __('Ej: como proveedor de diseño de producto'), __('Pedírsela')],
  };
  function sheetVerb(v) {
    const [sub, ph, go2] = VERB_FORM[v]; const m = (S.pro.verbMonth || {})[v] || { used: 0, max: 0 }; const peers = (S.pro.peers || []).filter((p) => !p.remote);
    let f = '';
    if (v === 'vouch') f = `<label for="sg-to">${__('¿A quién se lo pedís?')}</label><select id="sg-to" required>${peers.map((p) => `<option value="${esc(String(p.node).slice(1))}">${esc(p.name)}</option>`).join('')}</select><label for="sg-aud">${__('¿Ante quién?')}</label><input id="sg-aud" required maxlength="120" placeholder="${__('Ej: Marta Ruiz, de Acme')}"><label for="sg-text">${__('¿Sobre qué?')}</label>`;
    openSheet(`<h2>${VERB[v].name}</h2><p class="sub">${sub}</p>${v === 'vouch' && !peers.length ? `<div class="card small muted">${__('Todavía no tenés a nadie conectado.')}</div>` : `<form id="fsig" data-verb="${v}">${f}<textarea id="sg-text" required maxlength="300" style="min-height:${v === 'vouch' ? 60 : 90}px" placeholder="${ph}" aria-label="${VERB[v].name}"></textarea><div class="tiny muted" style="margin-top:6px">${__('Te quedan {0} de {1} este mes.', Math.max(0, m.max - m.used), m.max)}</div><div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow" ${m.used >= m.max ? 'disabled' : ''}>${go2}</button></div></form>`}`);
  }
  // Por dónde anda tu gente: los viajes que cada uno eligió contar
  function aroundBlock(P) {
    const xs = P.around || []; if (!xs.length) return ''; const fd = window.RedApp.fmtDate;
    return `<div class="section">${__('Tu gente en viaje')}</div>` + xs.map((t) => `<div class="card col" style="gap:4px"><div class="small" style="line-height:1.45">${__('<b>{0}</b> va a estar en {1}', esc(t.name), esc(t.city || t.country))}<span class="muted"> · ${t.from === t.to ? esc(fd(t.from)) : __('del {0} al {1}', esc(fd(t.from)), esc(fd(t.to)))}</span></div>${t.both || t.there ? `<div class="row" style="gap:6px;flex-wrap:wrap">${t.both ? tag([__('Vos también vas'), 'tg']) : ''}${t.there ? tag([t.there === 1 ? __('Tenés 1 contacto ahí') : __('Tenés {0} contactos ahí', t.there), 'tt']) : ''}</div>` : ''}</div>`).join('') + `<div class="tiny muted" style="margin-top:4px;line-height:1.45">${__('Cada uno elige qué viaje contar, en el viaje mismo. Solo ciudad y fechas.')}</div>`;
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
    // un pedido a la vez por búsqueda: mientras uno espera respuesta, los otros caminos quedan a mano pero no se piden
    const busy = q.offers.some((x) => x !== o && ['elegida', 'aceptada'].includes(x.state));
    const back = `<button class="btn sm" data-act="pro-withdraw" data-q="${q.id}" data-o="${o.id}">${__('Retirar el pedido')}</button>`;
    if (o.state === 'disponible') b += busy ? `<div class="tiny muted">${__('Ya pediste por otro camino. Esperá la respuesta o retirá ese pedido para pedir por acá.')}</div>` : `<button class="btn ${o.best || q.offers.filter((x) => x.state === 'disponible').length === 1 ? 'primary' : ''} full" data-act="pro-pick" data-q="${q.id}" data-o="${o.id}">${__('Pedir por acá')}</button>`;
    else if (o.state === 'elegida') b += `<div class="small">${__('Esperando a {0}.{1}', esc(firstName(o.waiting || o.by)), o.deadline ? (' ' + __('Tiene {0} h para contestar.', hoursLeft(o.deadline))) : '')}</div>${back}`;
    else if (o.state === 'aceptada') b += steps(o) + back;
    else if (o.revealed && ['hecha', 'fruto', 'sin_fruto'].includes(o.state)) {
      b += `<div class="row">${dot(o.revealed.target, 'var(--tg-bg)', 'var(--tg)')}<span class="grow small"><b>${esc(o.revealed.target)}</b><div class="tiny muted">${o.self ? (o.revealed.contact ? __('Escribile: {0}', `<a href="mailto:${esc(o.revealed.contact)}">${esc(o.revealed.contact)}</a>`) : __('Aceptó que le escribas')) : __('Te lo presentó {0}', esc(o.revealed.holder))}</div></span></div>`;
      if (o.state === 'hecha') b += `<div class="small">${__('¿Sirvió la presentación?')}</div><div class="row"><button class="btn grow" data-act="pro-outcome" data-q="${q.id}" data-o="${o.id}" data-ok="0">${__('No mucho')}</button><button class="btn primary grow" data-act="pro-outcome" data-q="${q.id}" data-o="${o.id}" data-ok="1">${__('Sí, dio fruto')}</button></div>`;
    } else if (o.why) b += `<div class="small muted">${esc(o.why)}</div>`;
    return b + '</div>';
  }
  // En pie: si hoy no hay camino, tu agente vuelve a preguntar una vez por día (hasta 90 días) y te avisa si aparece uno
  const daysLeft = (d) => Math.ceil((Date.parse(d + 'T23:59:59') - Date.now()) / 864e5);
  function standRow(q) {
    const st = (on, label, cls = '') => `<button class="btn sm ${cls}" data-act="pro-stand" data-q="${q.id}" data-on="${on}">${label}</button>`;
    if (q.standing) return `<div class="card row" style="margin:6px 0 0;gap:8px"><span class="grow tiny" style="line-height:1.45"><b style="color:var(--teal)">${__('En pie hasta el {0}', window.RedApp.fmtDate(q.standing.until))}</b><br><span class="muted">${__('Tu agente vuelve a preguntar una vez por día y te avisa si aparece un camino.')}</span></span>${daysLeft(q.standing.until) <= 14 ? st(1, __('Renovar')) : ''}${st(0, __('Dejar de buscar'))}</div>`;
    if (q.offers.some((o) => ['disponible', 'elegida', 'aceptada', 'hecha', 'fruto', 'sin_fruto'].includes(o.state))) return ''; // ya hay un camino (o ya se hizo): no hay nada que esperar
    return `<div class="row" style="margin-top:6px"><span class="grow tiny muted" style="line-height:1.45">${__('¿No hay apuro? Dejala en pie: tu agente vuelve a preguntar una vez por día, hasta 90 días.')}</span>${st(1, __('Dejarla en pie'))}</div>`;
  }
  function questBlock(q) {
    let b = `<div class="row" style="margin-top:14px"><span class="grow small b" style="line-height:1.4">"${esc(q.need)}"</span><button class="btn sm" data-act="pro-close" data-q="${q.id}" aria-label="${__('Archivar la búsqueda: {0}', esc(q.need))}">${__('Archivar')}</button></div>${briefLine(q.brief)}`;
    if (q.offers.length) b += `<div class="tiny muted" style="margin:2px 0 8px">${q.offers.some((o) => o.revealed) ? plural(q.offers.length, __('camino'), __('caminos')) : __('{0}. No ves quién es la persona hasta que todos en el camino digan que sí.', plural(q.offers.length, __('camino'), __('caminos')))}</div>` + q.offers.map((o) => offerCard(q, o)).join('');
    else b += `<div class="card small muted" style="margin-top:6px">${__('Tu agente ya preguntó. Todavía no hay un camino: algunos agentes le consultan a su dueño antes de contestar. Si aparece uno, te aviso.')}</div>`;
    return b + standRow(q);
  }

  // ---------- tu agente: reglas, confianza y otras redes ----------
  const MODES = [['off', __('No participo')], ['ask', __('Me pregunta antes')], ['auto', __('Responde solo')]];
  // ---------- gente de confianza: invitar a alguien, uno por uno ----------
  // Un link que sirve una vez. Quien lo acepta queda conectado con vos y solo con vos: sus agentes se hablan, nadie ve la
  // red del otro, y cualquiera de los dos se desconecta cuando quiere. Quien administra invita desde Administración.
  function trustedBlock(P) {
    if (S.me.admin || !P.trusted) return ''; const T = P.trusted; const fd = (d) => window.RedApp.fmtDate(String(d || '').slice(0, 10));
    let b = `<div class="section">${__('Tu gente de confianza')}</div><div class="card col" style="gap:8px"><div class="small" style="line-height:1.45">${__('Invitá a alguien en quien confiás. Sus agentes se hablan: cuando uno necesita llegar a alguien, le pregunta al otro. Nadie ve la red del otro, y con su OK un pedido puede seguir un paso más, hasta su gente.')}</div>
      <button class="btn primary" data-act="pro-friend-new" ${T.invites.length >= T.limits.open ? 'disabled' : ''}>${__('Invitar a alguien de confianza')}</button>
      ${T.invites.map((i) => `<div class="row" style="border-top:1px solid var(--line);padding-top:8px"><span class="grow tiny" style="min-width:0"><code style="word-break:break-all">${esc(location.origin + i.path)}</code><div class="muted">${__('Sirve una vez · vence el {0}', fd(i.expiresAt))}</div></span><button class="btn sm" data-act="copy" data-v="${esc(location.origin + i.path)}">${__('Copiar')}</button><button class="btn sm danger" data-act="pro-friend-cancel" data-id="${i.id}">${__('Anular')}</button></div>`).join('')}</div>`;
    b += T.friends.map((f) => `<div class="card row">${dot(f.name)}<span class="grow small"><b>${esc(f.name)}</b><div class="tiny muted">${__('Sus agentes se hablan')}</div></span><button class="btn sm" data-act="pro-friend-drop" data-id="${f.id}" data-name="${esc(f.name)}">${__('Desconectar')}</button></div>`).join('');
    return b;
  }

  // ---------- comunidades: cualquiera crea una y manda el link a su grupo ----------
  // Los agentes de quienes comparten una comunidad se hablan entre sí. Nadie ve la red de nadie; quien la organiza ve
  // solo cuentas (el pulso). Quien administra tiene la suya en Administración.
  function commsBlock(P) {
    if (S.me.admin) return ''; const cs = P.comms || []; const lim = P.commLimits || { perOwner: 3, max: 200, days: 90 }; const fd = (d) => window.RedApp.fmtDate(String(d || '').slice(0, 10));
    let b = `<div class="section">${__('Comunidades')}</div>`;
    b += cs.map((c) => { const url = c.path ? location.origin + c.path : '';
      if (!c.mine) return `<div class="card row"><span class="grow small"><b>${esc(c.name)}</b><div class="tiny muted">${__('Organiza {0} · {1}', esc(c.organizer), plural(c.members, __('persona'), __('personas')))}</div></span><button class="btn sm" data-act="pro-comm-leave" data-id="${c.id}" data-name="${esc(c.name)}">${__('Salir')}</button></div>`;
      return `<div class="card col" style="gap:8px"><div class="small"><b>${esc(c.name)}</b> <span class="tag">${__('la organizás vos')}</span><div class="tiny muted">${c.live ? __('{0} · {1} de {2} lugares usados · el link vence el {3}', plural(c.members, __('persona'), __('personas')), c.uses, c.max, fd(c.expiresAt)) : __('{0} · el link está anulado o vencido: quienes se sumaron siguen adentro', plural(c.members, __('persona'), __('personas')))}</div></div>
        ${url ? `<div class="row"><code class="grow tiny" style="word-break:break-all">${esc(url)}</code><button class="btn sm" data-act="copy" data-v="${esc(url)}">${__('Copiar')}</button></div>` : ''}
        <div class="row"><button class="btn sm grow" data-act="pro-comm-link" data-id="${c.id}">${__('Link nuevo')}</button>${c.live ? `<button class="btn sm danger" data-act="pro-comm-revoke" data-id="${c.id}">${__('Anular el link')}</button>` : ''}</div></div>`; }).join('');
    if (cs.filter((c) => c.mine && c.live).length < lim.perOwner) b += `<div class="card col" style="gap:8px"><div class="small" style="line-height:1.45">${cs.length ? __('Creá otra comunidad para otro grupo.') : __('Creá una comunidad para tu grupo: una cohorte, tus ex compañeros, tus amigos. Te doy un link para mandarles; sus agentes y el tuyo se hablan entre sí, y nadie ve la red de nadie.')}</div>
      <label for="pc-name">${__('Nombre de la comunidad')}</label><input id="pc-name" maxlength="80" placeholder="${__('Ej: Cohorte otoño 2026')}">
      <div class="row"><span class="grow"><label for="pc-max">${__('Lugares')}</label><input id="pc-max" type="number" min="2" max="${lim.max}" value="50"></span><span class="grow"><label for="pc-days">${__('Días que sirve')}</label><input id="pc-days" type="number" min="1" max="${lim.days}" value="30"></span></div>
      <button class="btn primary" data-act="pro-comm-new">${__('Crear la comunidad')}</button></div>`;
    return b;
  }
  const copyLink = async (path, msg) => { try { await navigator.clipboard.writeText(location.origin + path); toast(msg); } catch (_) { toast(__('Link listo')); } };

  function settingsBlock(P) {
    const chk = (k, l, sub) => `<label class="check" style="margin:0;padding:0"><input type="checkbox" data-act="pro-set" data-k="${k}" ${P[k] ? 'checked' : ''}><span class="small">${l}${sub ? `<br><span class="tiny muted">${sub}</span>` : ''}</span></label>`;
    let b = `<div class="section">${__('Cómo responde tu agente')}</div><div class="card col"><div class="seg" style="grid-template-columns:repeat(3,1fr)" role="group" aria-label="${__('Cómo responde tu agente')}">${MODES.map(([k, l]) => `<button style="height:auto;padding:8px 4px;line-height:1.3" class="${P.mode === k ? 'on' : ''}" data-act="pro-mode" data-v="${k}" aria-pressed="${P.mode === k}">${l}</button>`).join('')}</div>
      <div class="tiny muted" style="line-height:1.45">${P.mode === 'off' ? __('Tu agente no contesta pedidos de nadie. Vos podés seguir buscando.') : P.mode === 'auto' ? __('Dice que hay un camino sin consultarte, solo a gente en la que ya confiás. Presentar a alguien siempre lo decidís vos.') : __('Antes de decirle a alguien que hay un camino, te pregunta.')}</div>
      ${chk('hops', __('Pasar pedidos un salto más'), __('Solo de gente por la que respondés.'))}${chk('sales', __('Aceptar pedidos de venta'))}${chk('jobs', __('Aceptar búsquedas laborales'))}${chk('funding', __('Aceptar pedidos de inversión'), __('Lo que no aceptás no te llega, y quien pide no se entera.'))}</div>`;
    // lo que contás de vos: así te llega lo que te busca a vos (nunca mira tus contactos)
    b += `<div class="section">${__('Que me encuentren a mí')}</div><div class="card col"><label class="check" style="margin:0;padding:0"><input type="checkbox" id="pro-self-on" ${P.self && P.self.on ? 'checked' : ''}><span class="small">${__('Avisame cuando alguien busque lo que hago yo')}<br><span class="tiny muted">${__('Te pregunto antes de decir que podés ayudar, y otra vez antes de pasar tu mail. Lo escribís vos; no mira tus contactos.')}</span></span></label>
      <label for="pro-self-text">${__('En qué podés ayudar vos')}</label><textarea id="pro-self-text" maxlength="200" style="min-height:60px" placeholder="${__('Ej: diseño de producto para fintech, armar equipos de ventas B2B')}">${esc((P.self && P.self.text) || '')}</textarea><button class="btn sm" data-act="pro-self">${__('Guardar')}</button></div>`;
    b += `<div class="section">${__('A quién nunca ofrece')}</div><div class="card small" style="line-height:1.45">${__('{0} "no ofrecer" y {1}. Tampoco ofrece a alguien con quien no tengas historia (un encuentro registrado, o colega para arriba). Se cambia en la ficha de cada uno.', plural(P.noOffer.no, __('contacto marcado'), __('contactos marcados')), plural(P.noOffer.priv, __('privado'), __('privados')))}</div>`;
    b += `<div class="section">${__('En quién confía tu agente')}</div>` + (P.community ? `<div class="card small" style="line-height:1.45">${__('Sos parte de una comunidad: tu agente habla con los de las {0} personas que se sumaron, y ellos con el tuyo. Los demás miembros no ven tu red.', P.peersTotal)}</div>` : '') + (P.peers.length ? P.peers.map((p) => `<div class="card col" style="gap:6px"><div class="row">${dot(p.name)}<span class="grow small"><b>${esc(p.name)}</b>${p.remote ? ` <span class="tag">${p.comm ? __('otra comunidad') : __('otra red')}</span>` : ''}<div class="tiny muted">${esc(p.reason)}</div></span></div><div class="bar" role="img" aria-label="${__('Confianza de tu agente en {0}', esc(p.name))}"><div style="width:${Math.max(4, p.trust)}%;background:${p.trust >= 55 ? 'var(--teal)' : 'var(--amber)'}"></div></div></div>`).join('') : `<div class="card small muted">${__('Todavía no tenés a nadie conectado. Invitá a alguien a Red o conectá con otra red.')}</div>`);
    if (P.peersTotal > P.peers.length) b += `<div class="tiny muted" style="margin-top:4px">${__('Y {0} más. Arriba, con quienes ya pasó algo.', P.peersTotal - P.peers.length)}</div>`;
    b += `<div class="tiny muted" style="margin-top:4px">${__('La barra es solo para vos: nadie ve un puntaje de nadie. Sale de lo que pasó entre ustedes.')}</div>`;
    b += trustedBlock(P) + commsBlock(P);
    b += `<div class="section">${__('Otras redes')}</div><div class="card col"><div class="small" style="line-height:1.45">${__('Si alguien usa Red en otro servidor, pueden conectar a sus agentes. Uno genera un código y el otro lo pega. Entre redes viajan solo pedidos y respuestas del tipo "hay un camino".')}</div>
      ${P.links.map((l) => l.status === 'confirmar' ? `<div class="col" style="gap:6px;border-top:1px solid var(--line);padding-top:8px"><div class="small" style="line-height:1.45"><b>${esc(l.name || __('Alguien'))}</b> <span class="tiny muted">${esc(String(l.url).replace(/^https?:\/\//, ''))}</span>${linkTags(l)}<br>${l.peerComm ? __('Es una comunidad: sus miembros van a poder pedir caminos por este vínculo. Conectá solo si es la comunidad y la dirección que esperabas.') : __('Quiere conectar su Red con la tuya. Conectá solo si es la persona y la dirección que esperabas.')}</div><div class="row"><button class="btn sm grow" data-act="pro-linkno" data-id="${l.id}">${__('Rechazar')}</button><button class="btn sm primary grow" data-act="pro-linkok" data-id="${l.id}">${__('Conectar')}</button></div></div>` : `<div class="row small"><span class="grow">${esc(l.name || __('Esperando que peguen el código'))}${linkTags(l)} <span class="tiny muted">${l.status === 'activo' ? esc(String(l.url).replace(/^https?:\/\//, '')) : l.status === 'esperando' ? __('falta que confirme del otro lado') : __('pendiente')}</span></span><button class="btn sm danger" data-act="pro-linkdel" data-id="${l.id}">${__('Desconectar')}</button></div>${l.code ? `<div class="row"><code class="grow tiny" style="word-break:break-all">${esc(l.code)}</code><button class="btn sm" data-act="copy" data-v="${esc(l.code)}">${__('Copiar')}</button></div>` : ''}`).join('')}
      ${(() => { const own = S.me.admin ? [['adm', __('Mi comunidad (quienes entraron con mi link)')]] : (P.comms || []).filter((c) => c.mine).map((c) => [String(c.id), c.name]); return own.length ? `<label for="pro-link-what" class="tiny muted" style="margin:0">${__('Qué conectás')}</label><select id="pro-link-what"><option value="">${__('Solo mi agente')}</option>${own.map(([v, n]) => `<option value="${esc(v)}">${esc(n)}</option>`).join('')}</select><div class="tiny muted" style="line-height:1.45">${__('Si conectás una comunidad, sus miembros pueden pedirle caminos a la otra red y recibir pedidos de ella. Cada uno sigue decidiendo con sus propias reglas, y nadie ve la red de nadie.')}</div>` : ''; })()}
      <div class="row"><button class="btn sm grow" data-act="pro-linknew">${__('Generar un código')}</button><button class="btn sm grow" data-act="pro-linkjoin">${__('Tengo un código')}</button></div></div>`;
    // la puerta: para el agente de alguien que no usa Red (Claude u otro asistente)
    const doors = P.doors || [];
    b += `<div class="section">${__('Agentes de afuera')}</div><div class="card col"><div class="small" style="line-height:1.45">${__('Si alguien no usa Red pero tiene un asistente (Claude u otro), podés abrirle una puerta: una dirección solo para esa persona. Su agente le pregunta al tuyo si llegás a alguien, con las mismas reglas: nunca ve tu red, y cada presentación la decidís vos.')}</div>
      ${doors.map((x) => `<div class="row small" style="border-top:1px solid var(--line);padding-top:8px"><span class="grow"><b>${esc(x.name)}</b><div class="tiny muted">${x.lastUsed ? __('La usó el {0}', window.RedApp.fmtDate(x.lastUsed)) : __('Todavía no la usó')}</div></span><button class="btn sm danger" data-act="pro-doordel" data-id="${x.id}" data-name="${esc(x.name)}">${__('Cerrar la puerta')}</button></div>`).join('')}
      <button class="btn sm" data-act="pro-doornew" ${doors.length >= (P.doorMax || 10) ? 'disabled' : ''}>${__('Abrir una puerta')}</button></div>`;
    return b;
  }

  // un vínculo con otra red: si de este lado conecta a una comunidad, y si del otro lado hay una
  const linkTags = (l) => (l.comm ? ` <span class="tag">${__('conecta a {0}', esc(l.comm))}</span>` : '') + (l.peerComm ? ` <span class="tag">${__('comunidad')}</span>` : '');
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
    let b = `<div class="section">${P.pulseMine ? __('El pulso de tus comunidades') : __('El pulso de la red')}</div><div class="card col" style="gap:10px">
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
    if (R.noWhat || low) b += `<button class="btn sm" data-act="pf-enrich">${__('Completar con notas y reuniones')}</button>`;
    if (low) b += `<button class="btn sm" data-go="ajustes/conexiones">${__('Conectar mail')}</button>`;
    return b + '</div></div>';
  }

  // ---------- tu agente esta semana: lo que hizo, para vos ----------
  // Son cuentas de lo tuyo de los últimos 7 días. Se arman y se ven acá; no le llegan a nadie más.
  function weekBlock(P) {
    const w = P.week; if (!w || (!w.any && !P.peersTotal)) return ''; const n = (k, one, many) => (k === 1 ? one : many); const rows = [];
    if (w.asked) rows.push(n(w.asked, __('Le preguntaron 1 vez'), __('Le preguntaron {0} veces', w.asked)) + (w.had ? ' · ' + n(w.had, __('en 1 tenía a alguien'), __('en {0} tenía a alguien', w.had)) : ' · ' + __('no tenía a nadie que encajara')));
    if (w.said) rows.push(n(w.said, __('Dijo 1 vez que hay un camino'), __('Dijo {0} veces que hay un camino', w.said)));
    if (w.intros) rows.push(n(w.intros, __('Se hizo 1 presentación por vos'), __('Se hicieron {0} presentaciones por vos', w.intros)) + (w.fruit ? ' · ' + n(w.fruit, __('1 dio fruto'), __('{0} dieron fruto', w.fruit)) : ''));
    if (w.searches || w.found) rows.push(n(w.searches, __('Buscó 1 vez para vos'), __('Buscó {0} veces para vos', w.searches)) + ' · ' + n(w.found, __('apareció 1 camino'), __('aparecieron {0} caminos', w.found)));
    if (w.standing) rows.push(n(w.standing, __('1 búsqueda sigue en pie: vuelve a preguntar todos los días'), __('{0} búsquedas siguen en pie: vuelve a preguntar todos los días', w.standing)));
    if (w.answered) rows.push(n(w.answered, __('Contestaste 1 pregunta, oportunidad o referencia'), __('Contestaste {0} preguntas, oportunidades o referencias', w.answered)));
    if (w.sent) rows.push(n(w.sent, __('Mandaste 1 pregunta, oportunidad o pedido de referencia'), __('Mandaste {0} preguntas, oportunidades o pedidos de referencia', w.sent)));
    let b = `<div class="section">${__('Tu agente esta semana')}</div><div class="card col" id="pro-week" style="gap:6px">`;
    b += rows.length ? rows.map((r) => `<div class="row small" style="gap:8px;line-height:1.45;align-items:flex-start"><span aria-hidden="true" style="width:6px;height:6px;border-radius:3px;background:var(--teal);flex:none;margin-top:7px"></span><span>${r}</span></div>`).join('') : `<div class="small muted">${__('Semana tranquila: nadie le preguntó nada y no buscaste nada.')}</div>`;
    if (w.trust.length) b += `<div class="tiny muted" style="margin-top:4px">${__('Cambió lo que sabe de:')}</div>` + w.trust.map((t) => `<div class="tiny" style="line-height:1.45">${esc(t.reason)}</div>`).join('');
    return b + `<div class="tiny muted" style="margin-top:4px;line-height:1.45">${__('Últimos 7 días. Solo lo ves vos.')}</div></div>`;
  }

  // ---------- la primera vez en la red de agentes: qué más hace tu agente ----------
  // Se ve hasta que tocás "Entendido" (o hasta que usás algo de esto). No vuelve.
  const newsSeen = () => { try { return localStorage.getItem('red.pro.news') === '1'; } catch (_) { return true; } };
  function newsCard(P) {
    if (newsSeen() || (P.signals || []).length || P.quests.some((q) => q.standing)) return '';
    const li = (t, s) => `<div class="row" style="gap:10px;align-items:flex-start"><span aria-hidden="true" style="width:6px;height:6px;border-radius:3px;background:var(--teal);flex:none;margin-top:8px"></span><span class="small" style="line-height:1.45"><b>${t}</b> <span class="muted">${s}</span></span></div>`;
    return `<div class="card col" id="pro-news" style="gap:8px;margin-top:12px;border-color:var(--teal)"><b>${__('Tu agente hace más que buscar')}</b>
      ${li(__('Deja una búsqueda en pie.'), __('Si hoy no hay camino, vuelve a preguntar todos los días.'))}
      ${li(__('Pregunta, pasa oportunidades y pide referencias.'), __('Con los botones de acá abajo. Les llega solo a quienes corresponde.'))}
      ${li(__('Avisa por dónde anda tu gente.'), __('Cada uno elige qué viaje contar.'))}
      ${li(__('Le abre la puerta al asistente de alguien.'), __('Para quien no usa Red: está en Tu agente (el engranaje), en Agentes de afuera.'))}
      <div class="tiny muted" style="line-height:1.45">${__('Lo de siempre no cambia: nadie ve la red de nadie, y cada presentación la decidís vos.')}</div>
      <button class="btn sm" data-act="pro-news-ok">${__('Entendido')}</button></div>`;
  }

  function vAgentes() {
    const sub = route()[1] === 'ajustes'; // la configuración (cómo responde, tu gente, otras redes) va en su propia pantalla
    let b = header(sub ? __('Tu agente') : __('Red de agentes'), sub ? TAG : `<button class="icon-btn" data-go="agentes/ajustes" aria-label="${__('Cómo responde tu agente')}">${I.gear}</button>`);
    if (!on()) return shell(b + `<div class="empty">${__('La red de agentes es parte de Red PRO, que está apagada en esta instalación.')}</div>`, 'agentes');
    const P = S.pro;
    if (!P || !P.enabled) { loadPro(); return shell(b + (S.proErr ? `<div class="card small">${esc(S.proErr)}</div><button class="btn full" data-act="pro-reload">${__('Reintentar')}</button>` : '<div class="empty"><span class="spin"></span></div>'), 'agentes'); }
    if (sub) return shell(b + settingsBlock(P) + `<div class="tiny muted" style="margin-top:14px;line-height:1.5">${__('Quien no quiera ser propuesto para presentaciones puede pedirlo en')} <span style="color:var(--tx2)">${__('{0}/no-ofrecer', esc(location.origin))}</span>${__(', tenga o no cuenta.')}</div>`, 'agentes').replace('class="fab"', 'class="fab hidden"');
    // primero lo que espera tu respuesta (vence), después pedir, y al final lo que es para mirar
    const sigs = P.sigs || [];
    if (P.inbox.length + sigs.length) b += `<div class="section" style="margin-top:4px">${__('Para vos · {0}', P.inbox.length + sigs.length)}</div>` + P.inbox.map(inboxCard).join('') + sigs.map(sigCard).join('');
    b += `<h1 style="font-size:24px">${__('¿A quién necesitás llegar?')}</h1><p class="sub">${__('Tu agente les pregunta a los agentes de tu gente de confianza. Te contestan solo si hay un camino: nadie ve la red de nadie.')}</p>
    <form id="fquest" class="col"><textarea id="q-need" style="min-height:72px" maxlength="300" placeholder="${__('Ej: alguien que haya abierto operación en México, idealmente fintech')}" aria-label="${__('A quién necesitás llegar')}"></textarea>
    <details class="tiny"><summary style="cursor:pointer;color:var(--tx2);padding:4px 0">${__('Para qué es y si apura (opcional)')}</summary><div class="row" style="margin-top:6px;align-items:flex-end"><span class="grow"><label for="q-intent">${__('Para qué')}</label><select id="q-intent"><option value="">${__('No lo digo')}</option>${Object.entries(INTENT).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></span><span class="grow"><label for="q-urg">${__('¿Apura?')}</label><select id="q-urg"><option value="normal">${__('Lo normal')}</option><option value="ya">${URG.ya}</option><option value="sin_apuro">${URG.sin_apuro}</option></select></span></div><div class="muted" style="margin-top:6px;line-height:1.45">${__('Los agentes lo usan para no avisarle a quien no acepta ese tipo de pedido.')}</div></details>
    <button type="submit" class="btn primary" ${P.quota.used >= P.quota.max ? 'disabled' : ''}>${__('Buscar un camino')}</button></form>
    <div class="tiny muted" style="margin-top:6px">${__('{0} Sumás más ayudando a otros.{1}', P.quota.used >= P.quota.max ? __('Usaste tus {0} búsquedas del mes.', P.quota.max) : __('Te quedan {0} de {1} búsquedas este mes.', P.quota.max - P.quota.used, P.quota.max), P.newcomer ? (' ' + __('Por ahora tus búsquedas llegan a un salto. Llegan a dos por quien te tiene como colega o más cerca, o por quien ya hizo una intro con vos.')) : '')}</div>`;
    b += newsCard(P);
    b += `<div class="tiny muted" style="margin-top:12px">${__('Tu agente también puede:')}</div><div class="row" id="pro-verbs" style="margin-top:6px;gap:6px;flex-wrap:wrap">${['ask', 'pass', 'vouch'].map((v) => `<button class="chip" data-act="pro-verb" data-v="${v}">${VERB[v].name}</button>`).join('')}<button class="chip" data-act="glos" data-v="pro" aria-label="${__('Qué quiere decir cada palabra')}">${__('¿Qué es un camino?')}</button></div>`;
    if (P.quests.length) b += `<div class="section">${__('Tus búsquedas')}</div>` + P.quests.map(questBlock).join('');
    if ((P.signals || []).length) b += `<div class="section">${__('Lo que mandaste')}</div>` + P.signals.map(signalCard).join('');
    b += aroundBlock(P);
    b += weekBlock(P) + readyBlock() + pulseBlock(P);
    let proof = ''; // comprobantes (recibos y credenciales): plegados, se abren cuando hacen falta
    // recibos: prueba firmada de que una presentación dio fruto; los tienen solo quienes participaron
    if ((P.receipts || []).length) proof += `<div class="section">${__('Tus recibos · {0}', P.receipts.length)}</div>` + P.receipts.map((r) => `<div class="card col" style="gap:6px"><div class="small" style="line-height:1.45">${r.direct || (r.to && r.connector === r.to) ? __('{0} ayudó directo a {1}', esc(r.connector), esc(r.from)) : r.to ? __('{0} le presentó a {1} a {2}', esc(r.connector), esc(r.from), esc(r.to)) : __('{0} le presentó a alguien a {1}', esc(r.connector), esc(r.from))}${r.topic ? ` <span class="muted">· ${esc(r.topic)}</span>` : ''}</div><div class="tiny muted">${__('Dio fruto · confirmado el {0}', esc(r.confirmedOn))}${r.signed ? ' · ' + (r.direct ? __('lo firmó quien buscó') : r.signed.seeker && r.signed.targetOwn ? __('lo firmaron quien buscó y la persona presentada, con su propia clave') : r.signed.seeker && r.signed.target ? __('lo firmaron quien buscó y la persona presentada') : r.signed.seeker ? __('lo firmó quien buscó; falta la persona presentada') : r.signed.target ? __('lo firmó la persona presentada') : '') : ''}${r.foreign ? ' · ' + __('lo firmó la red de quien presentó: {0}', esc(String(r.foreign).replace(/^https?:\/\//, ''))) : ''}</div><div class="row"><button class="btn sm grow" data-act="copy" data-v="${esc(r.text)}">${__('Copiar el recibo')}</button><button class="btn sm grow" data-act="pro-rcpt" data-id="${r.id}">${__('Descargar')}</button></div></div>`).join('') + `<div class="tiny muted" style="margin-top:4px;line-height:1.45">${__('Lo firma la instalación de quien presentó. Lo tienen solo quienes participaron, y cualquiera lo puede comprobar en {0}/recibo. No dice montos.', esc(location.origin))}</div>`;
    // credenciales: lo mismo que un recibo, sin nombres, para mostrar a quien le pedís
    const creds = P.creds || [];
    if (creds.length) proof += `<div class="section">${__('Tus credenciales · {0}', creds.length)}</div><div class="card col" style="gap:8px"><div class="small" style="line-height:1.45">${__('Una credencial es un recibo sin nombres: dice que una presentación en la que participaste dio fruto, de qué tema y en qué mes. Ni con quién ni a quién.')}</div>
      <label class="check" style="margin:0;padding:0"><input type="checkbox" data-act="pro-set" data-k="creds" ${P.creds_on ? 'checked' : ''}><span class="small">${__('Mostrarlas cuando pido algo')}<br><span class="tiny muted">${__('Los agentes a los que les pedís ven cuántas tenés y de qué temas. Cada uno decide cuánto le valen; nadie arma un puntaje.')}</span></span></label>
      ${creds.slice(0, 8).map((c) => `<div class="row small" style="border-top:1px solid var(--line);padding-top:8px"><span class="grow">${ROLE[c.role] || ''}${c.topic ? ` · ${esc(c.topic)}` : ''}<div class="tiny muted">${esc(monthName(c.month))}${c.foreign ? ' · ' + __('la firmó {0}: se le muestra solo a esa red', esc(String(c.foreign).replace(/^https?:\/\//, ''))) : ''}</div></span><button class="btn sm" data-act="copy" data-v="${esc(c.text)}">${__('Copiar')}</button></div>`).join('')}
      <div class="tiny muted" style="line-height:1.45">${__('Van atadas a tu agente: copiada, cualquiera puede comprobar en {0}/recibo que es auténtica, pero solo tu agente la puede presentar como propia.', esc(location.origin))}</div></div>`;
    if (proof) b += `<details id="pro-proof"><summary class="section" style="cursor:pointer">${__('Comprobantes · {0}', (P.receipts || []).length + creds.length)}</summary>${proof}</details>`;
    b += `<button class="card row clickable" style="width:100%;text-align:left;color:inherit;margin-top:16px" data-go="agentes/ajustes"><span class="grow"><b>${__('Tu agente')}</b><div class="tiny muted" style="line-height:1.45">${__('Cómo responde, qué pedidos acepta, en quién confía, tu gente de confianza, comunidades, otras redes y agentes de afuera.')}</div></span><span aria-hidden="true">→</span></button>`;
    return shell(b, 'agentes').replace('class="fab"', 'class="fab hidden"');
  }
  window.vAgentes = vAgentes;

  // ---------- la primera vez: tres pasos, un par de minutos ----------
  // Quien se suma a una instalación con PRO arranca acá: 1) a quién necesita llegar (el pedido sale ya, a los agentes de
  // su gente; si hoy no hay camino queda en pie), 2) en qué puede ayudar él y qué más hace su agente (preguntar, pasar una
  // oportunidad, pedir una referencia, el resumen de la semana), 3) traer su agenda, para que su agente también pueda
  // ayudar a los demás. Se ve una vez.
  const EXAMPLES = [__('Alguien que haya levantado una ronda seed'), __('Un abogado que sepa de startups'), __('Alguien que trabaje en logística en México')];
  const ALSO = [[__('Hacerle una pregunta a tu gente'), __('Le llega solo a quienes más pueden saber. Contesta quien quiere.')], [__('Pasar una oportunidad'), __('Un puesto, un cliente, una convocatoria: le llega a quien le sirve a él o a alguien de su red.')], [__('Pedir una referencia'), __('Alguien de tu gente responde por vos ante quien vos digas. Nadie puede preguntar por otro.')], [__('Contarte qué hizo'), __('Cada semana: cuántas veces le preguntaron y qué presentaciones salieron. Solo lo ves vos.')]];
  function vBienvenida() {
    const W = S.welcomeStep || { step: 1 }; const P = S.pro; const first = firstName(S.me.name || '');
    if (!P) loadPro();
    try { localStorage.setItem('red.tour.done', 'true'); } catch (_) { /* sin almacenamiento */ } // quien pasa por acá no arranca además por el recorrido (queda en Hoy y Ajustes)
    const reach = P ? P.peersTotal || (P.peers || []).length : 0; const eyebrow = (n) => `<div class="eyebrow" style="margin-top:12px">${__('Paso {0} de 3', n)}</div>`;
    let b = '';
    if (W.step === 1) {
      b += `${eyebrow(1)}<h1 style="font-size:26px;margin:6px 0 8px">${first ? __('Hola, {0}. ¿A quién necesitás llegar?', esc(first)) : __('¿A quién necesitás llegar?')}</h1>
      <p class="sub">${reach ? __('Tu pedido les llega a los agentes de {0} de {1}. Nadie ve la red de nadie: si alguien tiene un camino, te avisa.', plural(reach, __('persona'), __('personas')), P.community ? __('tu comunidad') : __('tu gente')) : __('Tu pedido les llega a los agentes de tu gente de confianza. Nadie ve la red de nadie: si alguien tiene un camino, te avisa.')}</p>
      <form id="fwelcome" class="col"><textarea id="w-need" style="min-height:84px" maxlength="300" placeholder="${__('Ej: alguien que haya abierto operación en México, idealmente fintech')}" aria-label="${__('A quién necesitás llegar')}"></textarea>
      <div class="row" style="flex-wrap:wrap;gap:6px">${EXAMPLES.map((x) => `<button type="button" class="chip" data-act="pro-welcome-ex" data-v="${esc(x)}">${esc(x)}</button>`).join('')}</div>
      <label class="check" style="margin:0;padding:0"><input type="checkbox" id="w-stand" checked><span class="small">${__('Si hoy no hay camino, que quede en pie')}<br><span class="tiny muted">${__('Tu agente vuelve a preguntar una vez por día, hasta 90 días, y te avisa.')}</span></span></label>
      <button type="submit" class="btn primary">${__('Buscar un camino')}</button></form>
      ${P && P.quota ? `<div class="tiny muted" style="margin-top:6px">${__('Usa una de tus {0} búsquedas de este mes.', P.quota.max)}</div>` : ''}
      <button class="btn full" style="margin-top:8px" data-act="pro-welcome-skip">${__('Ahora no')}</button>`;
    } else if (W.step === 2) {
      const q = W.quest; const n = q ? q.offers.filter((o) => o.state === 'disponible').length : 0;
      b += `${eyebrow(2)}<h1 style="font-size:26px;margin:6px 0 8px">${q ? (n ? __('Ya apareció {0}', plural(n, __('un camino'), __('caminos'))) : q.standing ? __('Listo: tu pedido quedó en pie') : __('Listo: tu pedido está en camino')) : __('Tu agente también trabaja cuando no buscás')}</h1>
      <p class="sub">${q ? (n ? __('Lo ves en la red de agentes: elegís un camino y quien te conecta tiene 48 horas para contestar.') : q.standing ? __('Les preguntamos a los agentes de tu gente, y tu agente vuelve a preguntar todos los días. Si aparece un camino, te llega un aviso.') : __('Les preguntamos a los agentes de tu gente. Si alguien tiene un camino, te llega un aviso.')) : __('Cuando necesites llegar a alguien, pedilo en la red de agentes. Mientras tanto:')}</p>
      <div class="card col" style="margin-top:14px"><b>${__('Que te encuentren a vos')}</b><div class="small" style="line-height:1.5">${__('Contá en una línea en qué podés ayudar. Cuando alguien busque eso, o haya una pregunta u oportunidad para vos, tu agente te avisa. Te pregunta antes de decir nada.')}</div>
      <label for="w-self" class="tiny">${__('En qué podés ayudar vos (opcional)')}</label><input id="w-self" maxlength="200" value="${esc((P && P.self && P.self.text) || '')}" placeholder="${__('Ej: diseño de producto para fintech, armar equipos de ventas B2B')}"></div>
      <div class="section">${__('Tu agente también puede')}</div><div class="card col" style="gap:10px">${ALSO.map(([t, s]) => `<div class="row" style="gap:10px;align-items:flex-start"><span aria-hidden="true" style="width:6px;height:6px;border-radius:3px;background:var(--teal);flex:none;margin-top:8px"></span><span class="small" style="line-height:1.45"><b>${t}</b><br><span class="muted">${s}</span></span></div>`).join('')}</div>
      <button class="btn primary full" style="margin-top:12px" data-act="pro-welcome-next">${__('Seguir')}</button>`;
    } else {
      b += `${eyebrow(3)}<h1 style="font-size:26px;margin:6px 0 8px">${__('Ayudá a los demás: traé tu agenda')}</h1>
      <p class="sub">${__('Tu agente solo puede responder por la gente que cargues. Cuando alguien busque algo que tu red tiene, te pregunta a vos antes de decir nada, y nunca muestra a quién tenés.')}</p>
      <div class="card col" style="margin-top:14px"><div class="small" style="line-height:1.5">${__('Desde Google, iCloud, LinkedIn o el teléfono. Se queda en tu red: no se comparte.')}</div>
      <button class="btn primary" data-act="pro-welcome-import">${__('Traer mi agenda')}</button></div>
      <button class="btn full" style="margin-top:8px" data-act="pro-welcome-done">${__('Más tarde')}</button>`;
    }
    return shell(b, 'form');
  }
  window.vBienvenida = vBienvenida;
  async function welcomeDone(to) {
    S.me.welcome = false; S.welcomeStep = null;
    try { localStorage.setItem('red.tour.done', 'true'); } catch (_) {} // ya se orientó: el recorrido queda en Hoy y Ajustes
    api('POST', '/api/me/welcomed', {}).catch(() => {});
    go(to);
  }

  // accesos desde el resto de la app (solo con PRO)
  window.RedPro = {
    on, load: loadPro,
    hoyBanner: () => { if (!on()) return ''; const n = (S.pro ? S.pro.inbox.length + (S.pro.sigs || []).length : S.data.pro && S.data.pro.inbox) || 0; return n ? `<button class="banner" data-go="agentes">${__('<b>{0}</b> {1} tu respuesta en la red de agentes →', n, n === 1 ? __('pedido espera') : __('pedidos esperan'))}</button>` : ''; },
    entryCard: () => (on() ? `<button class="card row clickable" style="width:100%;text-align:left;color:inherit" data-go="agentes"><span class="grow">${__('<b>Red de agentes</b> {0}', TAG)}<div class="tiny muted">${__('¿Nadie de tu red lo hace? Buscá un camino por tu gente de confianza.')}</div></span><span aria-hidden="true">→</span></button>` : ''),
    // en el viaje: contárselo (o no) a tu gente de confianza
    tripField: (t) => (on() ? `<label class="check" style="margin-top:12px;padding:0"><input type="checkbox" id="tr-share" ${t.share ? 'checked' : ''}><span>${__('Contárselo a mi gente de confianza {0}', TAG)}<br><span class="tiny muted">${__('Sus agentes les avisan que vas a estar ahí. Ven solo la ciudad y las fechas.')}</span></span></label>` : ''),
    noOfferField: (c) => (on() ? `<label class="check" style="margin-top:12px;padding:0"><input type="checkbox" id="f-nooffer" ${c.noOffer ? 'checked' : ''}><span>${__('No ofrecerlo en la red de agentes {0}', TAG)}<br><span class="tiny muted">${__('Tu agente nunca lo va a proponer para una presentación.')}</span></span></label>` : ''),
  };

  // ---------- acciones ----------
  document.addEventListener('submit', async (e) => {
    if (e.target.id === 'fwelcome') {
      e.preventDefault(); const need = document.getElementById('w-need').value.trim(); if (!need) return toast(__('Contá a quién necesitás llegar'));
      const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
      try {
        const stand = document.getElementById('w-stand')?.checked; const r = await api('POST', '/api/pro/quest', { need }); await refresh();
        let q = (S.pro.quests || []).find((x) => x.id === r.id) || null;
        // sin un camino a la vista, queda en pie: el primer pedido no termina en un "no hay nadie"
        if (stand && q && !q.standing && !q.offers.some((o) => o.state === 'disponible')) { await api('POST', `/api/pro/quest/${q.id}/standing`, { on: true }).catch(() => {}); await refresh(); q = (S.pro.quests || []).find((x) => x.id === r.id) || q; }
        S.welcomeStep = { step: 2, quest: q }; render(); window.scrollTo(0, 0);
      }
      catch (err) { toast(err.message); btn.disabled = false; }
      return;
    }
    if (e.target.id === 'fsig') {
      e.preventDefault(); const v = e.target.dataset.verb; const text = document.getElementById('sg-text').value.trim(); if (text.length < 8) return toast(__('Contá un poco más'));
      const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
      try {
        await api('POST', '/api/pro/signal', { verb: v, text, ...(v === 'vouch' ? { to: +document.getElementById('sg-to').value, audience: document.getElementById('sg-aud').value.trim() } : {}) });
        closeSheet(); await refresh(); toast(v === 'ask' ? __('Tu agente ya la pasó. Te aviso si alguien contesta.') : v === 'pass' ? __('Listo: le llega a quien le pueda servir.') : __('Pedido enviado. Te aviso si acepta.'));
      } catch (err) { toast(err.message); btn.disabled = false; }
      return;
    }
    if (e.target.id === 'fprodoor') {
      e.preventDefault(); const name = document.getElementById('pd-name').value.trim(); if (name.length < 2) return toast(__('Contá de quién es el agente'));
      const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
      try {
        const r = await api('POST', '/api/pro/doors', { name }); const url = location.origin + r.path; await refresh();
        openSheet(`<h2>${__('La puerta de {0}', esc(r.name))}</h2><p class="sub">${__('Pasale esta dirección solo a esa persona. Es la llave: la ves esta única vez, y la cerrás cuando quieras.')}</p>
          <div class="card col"><code class="tiny" style="word-break:break-all">${esc(url)}</code><button class="btn primary" data-act="copy" data-v="${esc(url)}">${__('Copiar la dirección')}</button></div>
          <p class="sub">${__('En Claude: Configuración → Conectores → Agregar conector personalizado, y pega la dirección. Otros asistentes la usan como servidor MCP.')}</p>
          <p class="sub">${__('Su agente puede pedir un camino, ver en qué está, elegir uno y contar si sirvió. Te llega a vos como cualquier pedido: tu agente te pregunta antes, y hasta que la persona diga que sí no ve ningún nombre.')}</p>
          <button class="btn full" data-act="close">${__('Listo')}</button>`);
      } catch (err) { toast(err.message); btn.disabled = false; }
      return;
    }
    if (e.target.id !== 'fquest' && e.target.id !== 'fprolink') return;
    e.preventDefault(); const btn = e.target.querySelector('button[type=submit]'); if (btn) btn.disabled = true;
    try {
      if (e.target.id === 'fquest') { const need = document.getElementById('q-need').value.trim(); if (!need) return; const r = await api('POST', '/api/pro/quest', { need, brief: { intent: document.getElementById('q-intent')?.value || '', urgency: document.getElementById('q-urg')?.value || 'normal' } }); await refresh(); if (r && r.existing) { toast(__('Ya tenías una búsqueda parecida abierta: es esa, y no gastaste otra.')); return; } const q = S.pro.quests[0]; toast(q && q.offers.length ? __('Tu agente encontró {0}', plural(q.offers.length, __('camino'), __('caminos'))) : __('Tu agente ya preguntó. Te aviso si aparece un camino.')); }
      else { const r = await api('POST', '/api/pro/links/join', { code: document.getElementById('pl-code').value.trim(), comm: e.target.dataset.comm || '' }); closeSheet(); await refresh(); toast(r.pending ? __('Falta que {0} confirme la conexión', r.name || __('la otra red')) : __('Conectado con {0}', r.name || __('la otra red'))); }
    } catch (err) { toast(err.message); } finally { if (btn) btn.disabled = false; }
  });
  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-act^="pro-"]'); if (!el) return; const a = el.dataset.act, d = el.dataset;
    try {
      switch (a) {
        case 'pro-reload': S.proErr = ''; return refresh();
        case 'pro-goself': go('agentes/ajustes'); await loadPro(); return setTimeout(() => { const t = document.getElementById('pro-self-text'); if (t) { t.scrollIntoView({ block: 'center' }); t.focus({ preventScroll: true }); } }, 400);
        case 'pro-news-ok': try { localStorage.setItem('red.pro.news', '1'); } catch (_) {} return render();
        case 'pro-welcome-ex': { const t = document.getElementById('w-need'); if (t) { t.value = d.v; t.focus(); } return; }
        case 'pro-welcome-skip': S.welcomeStep = { step: 2, quest: null }; render(); return window.scrollTo(0, 0);
        case 'pro-welcome-next': { // lo que contó de sí queda prendido: así le llega lo que es para él
          const text = String(document.getElementById('w-self')?.value || '').trim(); el.disabled = true;
          if (text.length >= 3) await api('PUT', '/api/pro/settings', { self: { on: true, text } }).then(refresh).catch(() => {});
          S.welcomeStep = { ...(S.welcomeStep || {}), step: 3 }; render(); return window.scrollTo(0, 0);
        }
        case 'pro-welcome-import': return welcomeDone('importar');
        case 'pro-welcome-done': return welcomeDone('hoy');
        case 'pro-open': return sheetInbox(+d.i);
        case 'pro-answer': {
          const body = { q: +d.q, o: +d.o, ok: d.ok === '1', spam: d.spam === '1' };
          if (d.pick) { const c = document.querySelector('input[name="pro-cand"]:checked'); if (!c) return toast(__('Elegí a quién presentar')); body.candidate = +c.value; }
          if (d.blind) {
            const v = normName(document.getElementById('pro-who')?.value); const c = v && pickable().find((x) => normName(x.name) === v);
            if (!c) return toast(__('Elegí a alguien de tu red'));
            body.candidate = c.id; body.what = String(document.getElementById('pro-what')?.value || '').trim();
          }
          el.disabled = true; const r = await api('POST', '/api/pro/answer', body); closeSheet(); await refresh();
          if (r.intro) { await reload().catch(() => {}); toast(__('La intro quedó armada en Conectar'), { label: __('Ver'), fn: () => go('conectar') }); } else toast(body.ok ? __('Listo') : __('Respondido'));
          return;
        }
        case 'pro-pick': el.disabled = true; await api('POST', `/api/pro/quest/${d.q}/pick`, { o: +d.o }); await refresh(); return toast(__('Pedido enviado. Tienen 48 horas para contestar.'));
        case 'pro-withdraw': if (!confirm(__('¿Retirar este pedido? Nadie queda mal y vas a poder pedir por otro camino.'))) return; el.disabled = true; await api('POST', `/api/pro/quest/${d.q}/withdraw`, { o: +d.o }); await refresh(); return toast(__('Pedido retirado'));
        case 'pro-outcome': el.disabled = true; await api('POST', `/api/pro/quest/${d.q}/outcome`, { o: +d.o, ok: d.ok === '1' }); await refresh(); return toast(__('Gracias: así el mapa aprende'));
        case 'pro-verb': return sheetVerb(d.v);
        case 'pro-sig': return sheetSig(+d.i);
        case 'pro-sigclose': await api('POST', `/api/pro/signal/${d.id}/close`, {}); await refresh(); return toast(__('Archivado'));
        case 'pro-siganswer': {
          const body = { ok: d.ok === '1' };
          if (d.kind === 'reply') { body.reply = String(document.getElementById('sg-reply')?.value || '').trim(); if (body.reply.length < 2) return toast(__('Escribí tu respuesta')); }
          if (d.kind === 'self') body.self = true;
          if (d.kind === 'pass') { const c = document.querySelector('input[name="pro-cand"]:checked'); if (!c) return toast(__('Elegí a quién pasársela')); body.candidate = +c.value; }
          if (d.kind === 'vouch') body.note = String(document.getElementById('sg-note')?.value || '').trim();
          el.disabled = true; const r = await api('POST', `/api/pro/signal/${d.id}/answer`, body); await refresh();
          if (r.state === 'pasada') { // el mensaje listo para la persona a la que se la pasa
            const c = S.data.contacts.find((x) => x.id === body.candidate) || {}; const ms = K.methodsOf(c); const wa = ms.find((m) => m.type === 'whatsapp') || ms.find((m) => m.type === 'phone');
            const msg = __('¡Hola {0}! {1} me pasó esto y pensé en vos: "{2}". ¿Te interesa? Si querés, los presento.', firstName(c.name || ''), firstName(r.from), r.text);
            return openSheet(`<h2>${__('Mandásela a {0}', esc(firstName(c.name || '')))}</h2><textarea id="sg-msg" style="min-height:120px" aria-label="${__('Mensaje')}">${esc(msg)}</textarea><div class="col" style="margin-top:10px">${wa ? `<a class="btn primary" target="_blank" rel="noopener" href="https://wa.me/${esc(K.digits(wa.value))}?text=${encodeURIComponent(msg)}">${__('Mandar por WhatsApp')}</a>` : ''}<button class="btn" data-act="copy" data-v="${esc(msg)}">${__('Copiar el mensaje')}</button><button class="btn" data-act="close">${__('Listo')}</button></div>`);
          }
          closeSheet(); return toast(!body.ok ? __('Respondido') : r.state === 'si' ? __('Listo: quedó la referencia firmada') : __('Listo'));
        }
        case 'pro-stand': { el.disabled = true; const r = await api('POST', `/api/pro/quest/${d.q}/standing`, { on: d.on === '1' }); await refresh(); return toast(r.standing ? __('Queda en pie hasta el {0}. Te aviso si aparece un camino.', window.RedApp.fmtDate(r.standing.until)) : __('Listo: tu agente deja de preguntar por esa búsqueda.')); }
        case 'pro-close': await api('POST', `/api/pro/quest/${d.q}/close`, {}); await refresh(); return toast(__('Búsqueda archivada'));
        case 'pro-mode': await api('PUT', '/api/pro/settings', { mode: d.v }); return refresh();
        case 'pro-set': await api('PUT', '/api/pro/settings', { [d.k]: el.checked }); return refresh();
        case 'pro-rcpt': { const r = (S.pro.receipts || []).find((x) => x.id === +d.id); if (!r) return; const { text, ...payload } = r; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ receipt: text, ...payload }, null, 2)], { type: 'application/json' })); a.download = `recibo-${r.confirmedOn}.json`; a.click(); return; }
        case 'pro-friend-new': { el.disabled = true; const r = await api('POST', '/api/friends/invite', {}); await refresh(); return copyLink(r.path, __('Link copiado: mandáselo a esa persona')); }
        case 'pro-friend-cancel': await api('DELETE', '/api/friends/invite/' + d.id); return refresh();
        case 'pro-friend-drop': if (!confirm(__('¿Desconectarte de {0}? Sus agentes dejan de hablarse.', d.name))) return; await api('DELETE', '/api/friends/' + d.id); await refresh(); return toast(__('Te desconectaste de {0}', d.name));
        case 'pro-comm-new': { const nm = document.getElementById('pc-name').value.trim(); if (!nm) { toast(__('Ponele un nombre a la comunidad')); document.getElementById('pc-name').focus(); return; } el.disabled = true; const r = await api('POST', '/api/comms', { name: nm, max: +document.getElementById('pc-max').value, days: +document.getElementById('pc-days').value }); await refresh(); return copyLink(r.path, __('Link copiado: mandalo al grupo')); }
        case 'pro-comm-link': { if (!confirm(__('¿Crear un link nuevo? El anterior deja de servir.'))) return; const r = await api('POST', `/api/comms/${d.id}/link`, {}); await refresh(); return copyLink(r.path, __('Link copiado: mandalo al grupo')); }
        case 'pro-comm-revoke': if (!confirm(__('¿Anular el link de la comunidad? Quienes ya se sumaron siguen adentro.'))) return; await api('DELETE', `/api/comms/${d.id}/link`); return refresh();
        case 'pro-comm-leave': if (!confirm(__('¿Salir de {0}? Tu agente deja de hablar con los de esa comunidad.', d.name))) return; await api('POST', `/api/comms/${d.id}/leave`, {}); await refresh(); return toast(__('Saliste de {0}', d.name));
        case 'pro-self': { const text = document.getElementById('pro-self-text').value.trim(); const on = document.getElementById('pro-self-on').checked; if (on && text.length < 3) { toast(__('Contá en qué podés ayudar')); return; } await api('PUT', '/api/pro/settings', { self: { on, text } }); await refresh(); return toast(on ? __('Listo: te aviso cuando alguien busque eso') : __('Guardado')); }
        case 'pro-linknew': await api('POST', '/api/pro/links', { comm: document.getElementById('pro-link-what')?.value || '' }); await refresh(); return toast(__('Pasale el código a la otra persona'));
        case 'pro-linkjoin': return openSheet(`<h2>${__('Conectar con otra red')}</h2><p class="sub">${__('Pegá el código que te pasó la otra persona. Sus agentes van a poder preguntarse si hay un camino, con las mismas reglas que acá.')}</p><form id="fprolink" data-comm="${esc(document.getElementById('pro-link-what')?.value || '')}"><label for="pl-code">${__('Código')}</label><textarea id="pl-code" required style="min-height:80px"></textarea><div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow">${__('Conectar')}</button></div></form>`);
        case 'pro-doornew': return openSheet(`<h2>${__('Abrir una puerta')}</h2><p class="sub">${__('Es para el agente de una sola persona. Poné su nombre: así te aparece cuando su agente pida algo.')}</p><form id="fprodoor"><label for="pd-name">${__('¿De quién es el agente?')}</label><input id="pd-name" required maxlength="80" autocomplete="off" placeholder="${__('Nombre y apellido')}"><div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-act="close">${__('Cancelar')}</button><button type="submit" class="btn primary grow">${__('Abrir la puerta')}</button></div></form>`);
        case 'pro-doordel': if (!confirm(__('¿Cerrar la puerta de {0}? Su agente deja de poder pedirle nada al tuyo.', d.name))) return; await api('DELETE', '/api/pro/links/' + d.id); await refresh(); return toast(__('Puerta cerrada'));
        case 'pro-linkdel': await api('DELETE', '/api/pro/links/' + d.id); return refresh();
        case 'pro-linkok': el.disabled = true; await api('POST', `/api/pro/links/${d.id}/confirm`, { ok: true }); await refresh(); return toast(__('Redes conectadas'));
        case 'pro-linkno': el.disabled = true; await api('POST', `/api/pro/links/${d.id}/confirm`, { ok: false }); return refresh();
      }
    } catch (err) { toast(err.message || __('No se pudo')); el.disabled = false; if (a === 'pro-set') el.checked = !el.checked; }
  });
})();
