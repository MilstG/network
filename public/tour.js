/* Red — recorrido guiado para quien entra por primera vez. Usa lo que define app.js (S, go, LS, sampleLoad…).
   Muestra la app paso a paso sobre una red de ejemplo: oscurece la pantalla, deja a la vista una sola cosa y la explica.
   No toca datos propios: si la red está vacía carga los contactos de ejemplo y al final ofrece borrarlos. */
(() => {
  const { S, go, route, render, toast, esc, LS, sampleLoad, sampleClear, sampleContacts, realContacts, closeSheet } = window.RedApp;
  const fresh = () => !realContacts().some((c) => !c.host); // todavía no cargó a nadie (quien lo invitó no cuenta)
  const q = (sel) => [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length) || null; // el primero que se ve
  const after = (re) => { const h = [...document.querySelectorAll('.wrap .section, .wrap .sec-row')].find((e) => re.test(e.textContent)); return h ? h.nextElementSibling : null; };
  // Cada paso: en qué pantalla está, qué resalta (si no lo encuentra, la tarjeta va al centro) y qué dice.
  const ALL = [
    { title: __('Red, en dos minutos'), text: __('Red te ayuda a cuidar tus relaciones y a presentar a la gente que se tiene que conocer. Te la muestro con una red de ejemplo de 8 personas.'), next: __('Empezar') },
    { at: 'hoy', el: () => after(/^Para hoy/)?.parentElement.querySelector('.wrap > .card.col') || after(/^Para hoy/), title: __('Hoy: qué conviene hacer'), text: __('Cada mañana, lo que importa: a quién escribirle porque el vínculo se enfría, qué quedó pendiente y a quién presentar. Cada cosa se resuelve con un toque.') },
    { at: 'hoy', el: () => q('.capture'), title: __('Contá lo que pasa'), text: __('Después de un café o una llamada, anotá el encuentro en una línea. Con eso la app sabe con quién estás al día y qué quedaste en hacer.') },
    { at: 'red', el: () => q('#mapwrap'), title: __('Tu red, como mapa'), text: __('Vos en el centro. Cuanto más cerca está alguien, mejor lo conocés; cada porción es un rubro. La línea punteada es una intro que conviene hacer.') },
    { at: 'dinamicas', el: () => q('.wrap > svg'), title: __('Dinámicas: cómo se mueve tu red'), text: __('Tus grupos y cuánto se cruzan entre sí. Te marca los huecos (mundos que solo vos conectás), quién se enfría y a quién le debés un favor.') },
    { at: 'conectar', el: () => after(/^Deberían conocerse/), title: __('A quién presentar'), text: __('Cuando lo que uno ofrece es lo que otro busca, la app te lo sugiere y te deja el mensaje listo para presentarlos.') },
    { at: 'conectar', el: () => q('#fwho'), title: __('¿Quién hace…?'), text: __('Preguntale a tu red: "un contador", "alguien de UX en Madrid". Te muestra quién lo hace, quién lo busca y por quién llegar.') },
    { at: 'ideas', el: () => q('.wrap > .empty'), title: __('Ideas: lo que querés armar'), text: __('Cargá un proyecto y lo que te falta (un inversor, un local, un socio). La red te dice quién lo cubre y por quién llegar.') },
    { at: 'copiloto', ai: true, el: () => q('.wrap > .col'), title: __('Copiloto: pedilo hablando'), text: __('Contale qué pasó o preguntale lo que quieras: "¿a quién estoy descuidando?". Busca en tu red y te propone los cambios; nada se guarda sin tu OK.') },
    { at: 'agentes', pro: true, el: () => q('#fquest'), title: __('Red de agentes: llegar a quien no conocés'), text: __('Cuando nadie de tu red lo hace, tu agente les pregunta a los agentes de tu gente de confianza. Te contestan solo si hay un camino: nadie ve la red de nadie. Si hoy no hay, la dejás en pie y vuelve a preguntar todos los días.') },
    { at: 'agentes', pro: true, el: () => q('#pro-verbs'), title: __('Tu agente hace más que buscar'), text: __('Puede hacerle una pregunta a tu gente, pasarle una oportunidad a quien le sirva o pedirle a alguien que responda por vos. Les llega solo a quienes corresponde, y nadie puede preguntar por otra persona.') },
    { at: 'agentes', pro: true, el: () => q('#pro-week'), title: __('Lo que hizo tu agente'), text: __('Cada semana ves cuántas veces le preguntaron, qué caminos ofreció y qué presentaciones salieron. Solo lo ves vos.') },
    { at: 'hoy', el: () => q('.fab') || q('.nav-add'), title: __('Todo se carga desde acá'), text: __('Un contacto, un encuentro, un pendiente o un pedido: siempre desde el botón de agregar.') },
    { title: __('Ahora, con tu gente'), text: __('Eso es lo principal. La guía "Armá tu red" te lleva en unos 10 minutos: traer tu agenda, completar a tus 5 más cercanos y contar un encuentro.'), end: true },
    { title: __('Ahora, con tu gente'), text: __('Eso es lo principal. La guía "Armá tu red" te lleva en unos 10 minutos: traer tu agenda, completar a tus 5 más cercanos y contar un encuentro. Con eso tu agente ya tiene a quién ofrecer, y le podés pedir tu primer camino.'), end: true, agent: true },
    { title: __('Ahora, con tu gente'), text: __('Eso es lo principal. La guía "Tu agente en un minuto" te lleva: traer tu agenda, contar qué hacen tus más cercanos, pedir tu primera presentación y contar en qué podés ayudar vos.'), end: true, focus: true },
  ];
  let STEPS = ALL, starting = false, i = -1, $t = null, target = null, loaded = false, busy = false;

  function place() {
    if (!$t) return;
    const hole = $t.querySelector('.tour-hole'), card = $t.querySelector('.tour-card'); const vw = innerWidth, vh = innerHeight;
    const r = target && target.isConnected ? target.getBoundingClientRect() : null;
    $t.classList.toggle('center', !r);
    if (!r) { hole.style.cssText = `left:${vw / 2}px;top:${vh / 2}px;width:0;height:0`; card.style.cssText = ''; return; }
    const pad = 6, top = Math.max(4, r.top - pad), bottom = Math.min(vh - 4, r.bottom + pad);
    hole.style.cssText = `left:${Math.max(4, r.left - pad)}px;top:${top}px;width:${Math.min(vw - 8, r.width + pad * 2)}px;height:${bottom - top}px`;
    const w = Math.min(360, vw - 24), h = card.offsetHeight; const below = vh - bottom, above = top;
    const y = below >= h + 24 || below >= above ? Math.min(bottom + 12, vh - h - 12) : Math.max(12, top - h - 12); // donde haya más lugar
    card.style.cssText = `width:${w}px;left:${Math.min(Math.max(12, r.left + r.width / 2 - w / 2), vw - w - 12)}px;top:${Math.max(12, y)}px`;
  }
  async function show(n) {
    if (busy) return; busy = true; i = n; const s = STEPS[i];
    if (s.at && route()[0] !== s.at) { go(s.at); await new Promise((r) => setTimeout(r, 60)); }
    closeSheet();
    for (let k = 0; k < 12 && s.el && !s.el(); k++) await new Promise((r) => setTimeout(r, 80)); // el mapa tarda un instante en dibujarse
    target = s.el ? s.el() : null;
    if (target) { target.scrollIntoView({ block: 'center' }); await new Promise((r) => requestAnimationFrame(r)); }
    const steps = STEPS.length - 2; // la bienvenida y el cierre no cuentan como pasos
    $t.querySelector('.tour-card').innerHTML = `${i > 0 && !s.end ? `<div class="tiny muted tour-n">${__('Paso {0} de {1}', i, steps)}</div>` : ''}<h2 id="tour-title">${esc(s.title)}</h2><p class="small">${esc(s.text)}</p>
      ${i > 0 && !s.end ? `<div class="tour-dots" aria-hidden="true">${STEPS.slice(1, -1).map((_, k) => `<span class="${k === i - 1 ? 'on' : ''}"></span>`).join('')}</div>` : ''}
      <div class="row tour-actions">${s.end
        ? `${loaded ? `<button class="btn" data-tour="keep">${__('Seguir mirando')}</button>` : ''}<button class="btn primary grow" data-tour="start">${loaded ? __('Borrar ejemplos y empezar') : __('Listo')}</button>`
        : `${i === 0 ? `<button class="btn" data-tour="skip">${__('Ahora no')}</button>` : `<button class="btn" data-tour="prev">${__('Atrás')}</button><button class="btn tour-skip" data-tour="skip">${__('Saltar')}</button>`}<button class="btn primary grow" data-tour="next">${s.next || __('Siguiente')}</button>`}</div>`;
    place(); busy = false;
    $t.querySelector('[data-tour=next],[data-tour=start]')?.focus({ preventScroll: true });
  }
  async function start() {
    if ($t || starting) return; starting = true;
    const pro = !!(window.RedPro && window.RedPro.on()); // la red de agentes solo está con PRO
    const focused = pro && !!(S.me && (S.me.community || S.me.hosted)); // la app enfocada no tiene Dinámicas ni Ideas, y su guía es otra
    STEPS = ALL.filter((s) => (!s.ai || S.ai) && (!s.pro || pro) && !(focused && ['dinamicas', 'ideas'].includes(s.at)) && (s.end ? (s.focus ? focused : s.agent ? pro && !focused : !pro) : true)); // el copiloto solo está con IA; el cierre nombra la guía que le toca a cada uno
    // Sin gente propia, el recorrido va sobre la red de ejemplo (si quedó de antes, no se carga dos veces). Con gente cargada, sobre tu red.
    loaded = fresh() && !S.offline;
    try { if (loaded && !sampleContacts().length) { await sampleLoad(); render(); } } catch (_) { loaded = sampleContacts().length > 0; }
    starting = false;
    $t = document.createElement('div'); $t.className = 'tour'; $t.setAttribute('role', 'dialog'); $t.setAttribute('aria-modal', 'true'); $t.setAttribute('aria-labelledby', 'tour-title');
    $t.innerHTML = '<div class="tour-hole"></div><div class="tour-card card"></div>';
    document.body.appendChild($t); document.body.classList.add('touring');
    $t.addEventListener('click', onClick);
    addEventListener('resize', place); addEventListener('scroll', place, true); document.addEventListener('keydown', onKey, true);
    show(0);
  }
  function stop() {
    if (!$t) return;
    removeEventListener('resize', place); removeEventListener('scroll', place, true); document.removeEventListener('keydown', onKey, true);
    $t.remove(); $t = null; target = null; i = -1; document.body.classList.remove('touring'); LS.set('red.tour.done', true);
  }
  async function onClick(e) {
    const a = e.target.closest('[data-tour]')?.dataset.tour; if (!a || busy) return;
    if (a === 'next') return show(i + 1);
    if (a === 'prev') return show(i - 1);
    if (a === 'skip' || a === 'keep') { stop(); go('hoy'); if (loaded) toast(__('Quedó la red de ejemplo: la borrás desde Hoy cuando quieras')); return; }
    if (a === 'start') { const had = loaded && sampleContacts().length; stop(); if (had) await sampleClear(); go('hoy'); render(); window.scrollTo(0, 0); }
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); $t.querySelector('[data-tour=skip],[data-tour=keep],[data-tour=start]')?.click(); }
    else if (e.key === 'ArrowRight') $t.querySelector('[data-tour=next]')?.click();
    else if (e.key === 'ArrowLeft') $t.querySelector('[data-tour=prev]')?.click();
    else if (e.key === 'Tab') { const f = [...$t.querySelectorAll('button')]; if (!f.length) return; const k = f.indexOf(document.activeElement); e.preventDefault(); f[(k + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); } // el foco no sale del recorrido
    else if (!/^(Enter| )$/.test(e.key)) e.stopPropagation(); // los atajos de la app (N, /) no se disparan debajo
  }
  document.addEventListener('click', (e) => { if (e.target.closest('[data-act=tour]')) { e.preventDefault(); closeSheet(); start(); } });
  // La primera vez arranca solo: en Hoy, sin gente cargada y sin nada abierto encima. Saltarlo o terminarlo lo da por visto.
  const done = () => !!LS.get('red.tour.done', false);
  let timer = null;
  function auto() {
    if (timer || $t || starting || done() || !S.authed || S.offline || !fresh()) return;
    timer = setTimeout(() => { timer = null; if (!done() && route()[0] === 'hoy' && fresh() && document.getElementById('sheet').classList.contains('hidden')) start(); }, 500);
  }
  window.RedTour = { start, stop, auto, done };
  if (S.authed && S.data && route()[0] === 'hoy') auto();
})();
