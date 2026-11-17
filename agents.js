// Red PRO — la red de agentes: "un GPS de personas".
// Cada persona tiene un agente que conoce su red. Cuando alguien busca ("alguien que haya abierto operación en México"), su
// agente les pregunta a los agentes de su gente de confianza, que contestan solo "hay un camino" (nunca quién). Quien busca
// elige un camino, cada eslabón da su OK, el tercero decide por sí mismo, y recién ahí se revelan los nombres.
//
// Nodos: 'u<uid>' es alguien de esta instalación (u0 = quien la administra); 'r<id>' es alguien de OTRA instalación,
// conectada por un vínculo entre redes (fedlink). Lo que se guarda acá (búsquedas, confianza, vínculos) va en el esquema
// común; las redes de cada uno siguen aparte y solo las lee su propio agente.
//
// Reglas que cuidan a la gente (ver README → Red PRO):
//  - respuestas gruesas (hay / no hay, cercano / conocido), cupo por persona y por par, memoria de pedidos parecidos,
//    silencio si el pedido parece el nombre de alguien, y un poco de ruido: a veces calla aunque tenga a alguien;
//  - solo se ofrece a quien tiene historia con el dueño, no es privado y no pidió quedar afuera;
//  - la confianza es de cada uno sobre cada uno (y por tema), sale de hechos y se muestra como motivos, nunca como puntaje.
const crypto = require('crypto');
const { AsyncLocalStorage } = require('async_hooks');
const { tx } = require('./public/i18n.js');
const core = require('./public/core.js');
// Las firmas y los formatos del protocolo viven aparte (wpp/), para que cualquiera los pueda usar sin esta app
const wpp = require('./wpp');
const { RECEIPT_TYPE, CRED_TYPE, VOUCH_TYPE, SIGNED_TYPES, canonical, signReceipt, verifyReceipt, b64u, rawPub, pemOfRaw, keyId, deep, signCard, verifyCard, SIG_WINDOW_S, SIG_COMPS, digestOf, sigBase, signRequest, verifyRequest, RAW_KEY, HANDLE, SINCE, verNum, supportsIn, FEATURES, csMsg, countersign, withCountersigs, splitReceipt, countersigned, ASK_SIG_S, normNeed, nameHashOf, SALT, revealedName, askMsg, signAsk, derivedKey, verifyAsk, newKeyPair, monthsAgo, credFresh, present, checkPresentation, normAud, oneLine, WPP_VERSION, CRED_MONTHS, PRESENT_MS } = wpp;

const HOLD_MS = 48 * 3600e3; // plazo para contestar un pedido elegido
// A cuántos agentes de esta instalación les llega, como mucho, un mismo pedido: en una comunidad grande no se le
// pregunta a todo el mundo (serían cientos de avisos por búsqueda), solo a quienes tienen más chance de ayudar.
const MAX_ASK = 8; const ASK_PARALLEL = 6;
// Cuántas personas, como mucho, se enteran de que un pedido encaja con ellas mismas (con lo que contaron de sí)
const SELF_MAX = 3;
// Nada queda abierto para siempre: si el dueño no da su OK, se cierra callado (igual que un "no", así no dice nada);
// un camino que nadie eligió deja de estar disponible; una intro que el tercero nunca contestó se da por vencida.
const ASK_MS = 72 * 3600e3, AVAIL_MS = 14 * 864e5, ACCEPT_MS = 21 * 864e5;
// Búsquedas en pie: si hoy no hay camino, el agente vuelve a preguntar solo, una vez por día, hasta 90 días (lo mismo
// que dura "lo que busca" alguien). Nunca en el momento en que cambia una red: así un camino nuevo no dice cuándo
// apareció la persona. Como mucho 3 a la vez por persona.
const STAND_MS = 90 * 864e5, STAND_EVERY_MS = 24 * 3600e3, STAND_MAX = 3;
// Cada vuelta espera, además, un rato al azar (hasta 12 horas): el reloj de quien busca no es regular, así que un camino
// que aparece no cae siempre a la misma hora ni dice con precisión cuándo cambió la red de nadie
const STAND_JITTER_MS = 12 * 3600e3;
const PAIR_MS = 72 * 3600e3; // cuánto vale un código para conectar dos redes
const AUTO_K = 2; // "Responde solo" contesta sin preguntar solo si encajan al menos tantas personas: un pedido que apunta a una sola lo decide el dueño
const TRIP_MAX = 5; // viajes compartidos a la vez
// Un camino nuevo que encuentra una búsqueda en pie no aparece enseguida: espera entre 2 y 6 días (al azar, por camino).
// Así "apareció un camino" no dice qué día alguien sumó o editó un contacto.
const HOLD_MIN_MS = 2 * 864e5, HOLD_MAX_MS = 6 * 864e5;
// held: [{ key, until }] (los caminos que esperan); keys: los caminos nuevos que encontró esta vuelta; until(now) → hasta
// cuándo espera uno recién visto. → { held (los que siguen esperando), out (los que ya se muestran) }. Un camino en
// espera que esta vuelta ya no está (la persona dejó de encajar) se olvida sin haber aparecido nunca.
function holdStep(held, keys, now, until) {
  const by = new Map((held || []).map((h) => [h.key, h])); const next = []; const out = new Set();
  for (const k of new Set(keys)) { const h = by.get(k) || { key: k, until: new Date(until(now)).toISOString() }; if (Date.parse(h.until) <= now) out.add(k); else next.push(h); }
  return { held: next, out };
}
const LIVE_PICK = ['elegida', 'aceptada']; // un camino pedido que todavía no terminó: de esos, uno por búsqueda
const STAND_PER_TICK = 25; // búsquedas en pie que se vuelven a preguntar en cada vuelta de tareas (cada 10 minutos)
const STAND_LIFE_MS = 180 * 864e5; // renovando, una misma búsqueda sigue en pie como mucho 180 días: no es una consulta permanente
const REMOTE_MONTH = 30, REMOTE_OFFERS = 10; // por un vínculo con otra instalación: pedidos por mes, y caminos que se guardan por pedido
const QUEST_BASE = 3, QUEST_MAX = 10; // búsquedas por mes: base, y tope con lo ganado ayudando
const PAIR_CAP = 20; // consultas por mes de una persona al agente de otra
const DUP = 0.6; // parecido (Jaccard) a partir del cual dos pedidos cuentan como el mismo
const FORWARD_MIN = 0.4, AUTO_MIN = 0.35; // confianza mínima para pasar un pedido / para contestar sin preguntar
// "¿Conocés a alguien?": si en una red casi todo es nombre y teléfono, el agente no puede buscar; le pregunta al dueño.
const BLIND_BLANKS = 5, BLIND_WEEK = 2; // a partir de cuántos contactos sin datos, y como mucho cuántas veces por semana
const BLIND_PER_QUEST = 3; // y como mucho a cuántas personas por pedido (en una comunidad, si no, le llegaría a todos)
const SALES = /\b(vender(le|les)?|ofrecer(le|les)? (mi|mis|nuestro|nuestra|un|una)|clientes? para (mi|nuestro|nuestra)|compradores? para|promocionar)\b/i;

// De qué se trata un pedido: lo que los agentes se dicen antes de avisarle a nadie. Son datos del pedido (para qué es y
// si apura), nunca de un candidato. Así cada agente descarta solo lo que su dueño no quiere recibir (ventas, búsquedas
// laborales, pedidos de inversión) y a nadie le llega un aviso por algo que iba a rechazar.
const INTENTS = ['consejo', 'servicio', 'trabajo', 'inversion', 'socio', 'venta'];
const URGENCY = ['ya', 'normal', 'sin_apuro'];
// Lo que cada uno puede no aceptar se reconoce por el texto aunque quien pide diga otra cosa (si no, alcanzaría con elegir "consejo")
const FUNDING = /\b(inversor(es|a|as)?|inversionistas?|investors?|levantar (capital|una ronda|fondos|plata)|rais(e|ing) (a round|capital|money|funds)|ronda (seed|semilla|pre-?seed|serie [a-c])|(seed|series [a-c]) round|fundrais\w*|angel investors?|inversores ángeles?|venture capital)\b/i;
const JOBS = /\b(contratar|reclut\w+|recruit\w*|hir(e|ing)|candidat[oa]s?|candidates?|vacante|búsqueda laboral|busco (trabajo|empleo)|job (opening|search)|looking for a job|sumar (a|al|a mi|a nuestro) equipo|head ?hunt\w*)\b/i;
function briefOf(need, given = {}) {
  const g = wpp.briefFromWire(given && typeof given === 'object' ? given : {}); const text = String(need || ''); // de otra instalación puede llegar con los valores en inglés
  const intent = SALES.test(text) ? 'venta' : FUNDING.test(text) ? 'inversion' : JOBS.test(text) ? 'trabajo' : INTENTS.includes(g.intent) ? g.intent : '';
  return { intent, urgency: URGENCY.includes(g.urgency) ? g.urgency : 'normal' };
}
// ¿El dueño acepta pedidos de ese tipo? (pf: sus reglas)
const accepts = (pf, brief) => !brief || (brief.intent === 'venta' ? !!pf.sales : brief.intent === 'trabajo' ? pf.jobs !== false : brief.intent === 'inversion' ? pf.funding !== false : true);

// ---------- piezas puras (se prueban sin base) ----------
const toks = (s) => [...core.tokens(s)];
function jaccard(a, b) { const A = new Set(a), B = new Set(b); let i = 0; A.forEach((t) => { if (B.has(t)) i++; }); const u = A.size + B.size - i; return u ? i / u : 0; }
const emptyStats = () => ({ kept: 0, broken: 0, fruit: 0, nofruit: 0, spam: 0, vouchBad: 0, asked: 0, late: 0 });
const events = (s) => (s ? s.kept + s.fruit + s.broken + s.nofruit + s.spam + s.vouchBad + (s.late || 0) : 0);
// La confianza olvida: lo que pasó hace un año pesa la mitad. Las cuentas enteras (kept, broken…) quedan para mostrar
// los motivos; al lado va `w`, las mismas cuentas pero gastadas por el tiempo, y `wAt`, cuándo se actualizaron.
// Las filas viejas (sin `w`) valen enteras hasta el primer hecho nuevo, y desde ahí empiezan a envejecer.
const TRUST_HALF_MS = 365 * 864e5;
const FIELDS = Object.keys(emptyStats());
function aged(st, now = Date.now()) {
  if (!st || !st.w) return st;
  const k = Math.pow(0.5, Math.max(0, now - (Date.parse(st.wAt) || now)) / TRUST_HALF_MS);
  return Object.fromEntries(FIELDS.map((f) => [f, (st.w[f] || 0) * k]));
}
// Suma un hecho a una fila (o a un tema): la cuenta entera y la que envejece
function note(st, field, now = Date.now()) {
  const cur = st.w ? aged(st, now) : Object.fromEntries(FIELDS.map((f) => [f, st[f] || 0]));
  st[field] = (st[field] || 0) + 1; cur[field] = (cur[field] || 0) + 1;
  st.w = Object.fromEntries(FIELDS.map((f) => [f, Math.round(cur[f] * 1000) / 1000])); st.wAt = new Date(now).toISOString();
  return st;
}
// Cambia solo la cuenta que envejece, en `delta` (puede ser una fracción o negativo): lo que pesa una presentación según
// quiénes dijeron qué (evidenceOf). Las cuentas enteras siguen contando presentaciones, para los motivos.
function noteW(st, field, delta, now = Date.now()) {
  if (!delta) return st; const cur = st.w ? aged(st, now) : Object.fromEntries(FIELDS.map((f) => [f, st[f] || 0]));
  cur[field] = Math.max(0, (cur[field] || 0) + delta);
  st.w = Object.fromEntries(FIELDS.map((f) => [f, Math.round(cur[f] * 1000) / 1000])); st.wAt = new Date(now).toISOString();
  return st;
}
// Cuánto vale una presentación para la opinión de quien buscó sobre quien la abrió, según quiénes dijeron qué (SPEC §8).
// Que le sirvió lo dice quien buscó; lo confirma, o no, la persona presentada. Lo que dicen los dos vale más que lo que
// dice uno, y más si la persona firmó con la clave de su propio dispositivo (targetOwn, solo si esta instalación lo vio).
// Si se contradicen no suma nada: así una cuenta que se pone de acuerdo con quien presenta no gana con una presentación
// que a la persona real no le sirvió.
function evidenceOf(o) {
  const s = o && o.state === 'fruto' ? 'si' : o && o.state === 'sin_fruto' ? 'no' : null; const t = o && (o.targetSaid === 'si' || o.targetSaid === 'no') ? o.targetSaid : null;
  if (s === 'no') return { fruit: 0, nofruit: 1 };
  if (s !== 'si') return { fruit: 0, nofruit: 0 };
  if (t === 'no') return { fruit: 0, nofruit: 0.5 };
  if (t === 'si') return { fruit: o.targetOwn ? 2 : 1.5, nofruit: 0 };
  return { fruit: 1, nofruit: 0 };
}
// Lo que esta instalación ya sabe de otra (I5: es la opinión propia de cada nodo, nunca viaja). Un nodo nuevo de una
// instalación con la que ya le fue mal arranca más abajo: cortar el vínculo y volver a conectar, o crear otra cuenta
// allá, no devuelve el punto de partida. Nunca sube por encima de `base`: que una cuenta de allá se haya portado bien no
// responde por otra. rows: las filas de este nodo sobre nodos de esa instalación.
function originPrior(rows, base = LINK_PRIOR, now = Date.now()) {
  let n = 0, sum = 0; for (const r of rows || []) { const e = events(aged(r, now)); if (!(e > 0)) continue; n += e; sum += score(r, base, now) * e; }
  return n ? Math.min(base, (base * 4 + sum) / (4 + n)) : base;
}
// Lo que suman las credenciales que mostró quien pide: las que firmó esta instalación, hasta CRED_BONUS_MAX; las que
// firmó la instalación del vínculo, a lo sumo CRED_PEER_MAX y solo si el nodo confía en ella (t ≥ 0,5), en proporción.
// Así una instalación que se firma credenciales a sí misma compra, como mucho, un poco, y solo después de portarse bien.
const CRED_PEER_MAX = 0.05;
const credBonusOf = ({ own = 0, peer = 0 } = {}, t = 0) => Math.min(CRED_BONUS_MAX, credBonus(own) + (peer > 0 && t >= 0.5 ? Math.min(CRED_PEER_MAX, CRED_BONUS * peer) * t : 0));
// De 0 a 1. Sin historia vale el punto de partida (prior); lo bueno suma y lo malo pesa más.
function score(st, prior = 0.6, now = Date.now()) { const s = { ...emptyStats(), ...(aged(st, now) || {}) }; const good = s.kept + 2 * s.fruit; const bad = s.broken + 3 * s.spam + 2 * s.vouchBad + 0.5 * s.nofruit + 0.5 * s.late; /* no contestar a tiempo (late) cuesta la mitad que decir que había camino y no lo hubo (broken) */ return (prior * 4 + good) / (4 + good + bad); }
// Con dos o más hechos en ese tema, la confianza es mitad general y mitad del tema
function trustOf(row, { prior = 0.6, topic = '', now = Date.now() } = {}) { const base = score(row, prior, now); const t = topic && row && row.topics && row.topics[topic]; return t && events(t) >= 2 ? (base + score(t, prior, now)) / 2 : base; }
// Cuánto vale un camino para quien busca: la confianza en quien lo abre, y por cada salto de más un descuento (HOP, el
// mismo que usa ask() para pasar un pedido) por la confianza de ese eslabón en el siguiente (links: de 0 a 1; si no se
// sabe, como en otras redes, cuenta el punto de partida). Así un camino directo le gana a uno de dos saltos parecido.
const HOP = 0.8, LINK_PRIOR = 0.6;
const offerScore = (trust, links = []) => links.reduce((t, l) => t * HOP * (l == null ? LINK_PRIOR : l), trust);
// Los motivos se arman con tx(): valen como texto en español y el servidor los pasa al idioma de quien los lee
// (i18n.resolve) al contestar. Nunca se guardan: se calculan en cada pedido.
const pl = (n) => (n === 1 ? '' : 's'); // para {n?varios:uno}
const joinTx = (sep, xs) => (xs.length === 1 ? xs[0] : tx(xs.map((_, i) => `{${i}}`).join(sep), ...xs));
// Por qué confiar (o no), con hechos
function reasonOf(row, name, { topic = '', history = 0, vouchedBy = '' } = {}) {
  const s = { ...emptyStats(), ...(row || {}) }; const fn = name ? String(name).split(/\s+/)[0] : tx('esa persona'); const parts = [];
  if (s.kept + s.fruit) { const n = s.kept + s.fruit; parts.push(joinTx('; ', [tx('{0} {1?intros que llegaron:intro que llegó}', n, pl(n)), ...(s.fruit ? [tx('{0} {1?dieron fruto:dio fruto}', s.fruit, pl(s.fruit))] : [])])); }
  const nb = s.broken + s.late; if (nb) parts.push(tx('{0} {1?pedidos sin respuesta:pedido sin respuesta}', nb, pl(nb)));
  if (s.spam) parts.push(tx('{0} {1?pedidos que no valían la pena:pedido que no valía la pena}', s.spam, pl(s.spam)));
  const t = topic && row && row.topics && row.topics[topic]; if (t && events(t) >= 2) parts.push(tx('en {0}: {1} de {2} salieron bien', topic, t.kept + t.fruit, events(t)));
  if (!parts.length) return vouchedBy ? tx('Sin historial con vos: responde {0}.', vouchedBy) : history ? tx('Sin intros todavía; registraste {0} {1?encuentros:encuentro} con {2}.', history, pl(history), fn) : tx('Todavía no hicieron nada juntos por acá.');
  return tx('Con {0}: {1}.', fn, joinTx(' · ', parts));
}
const quotaMax = (helped) => Math.min(QUEST_MAX, QUEST_BASE + Math.max(0, Math.trunc(+helped) || 0));
// Cuánto ayudó `node` a llegar a alguien, para el cupo. Ayudar a la misma persona vale cada vez la mitad (1, ½, ¼…):
// dos cuentas que se presentan entre ellas una y otra vez suman una búsqueda, no diez. Ayudar a gente distinta suma entero.
// Cada presentación ayudada cuenta entera, salvo que la persona presentada haya dicho que no le sirvió (entonces nada).
// Lo que nadie confirmó suma como mucho UNCONF_MAX búsquedas: alcanza para quien ayuda como cualquiera (la mayoría de
// las personas presentadas nunca cuenta cómo le fue), y para pasar de ahí hacen falta presentaciones que la persona
// confirmó, que es lo que más cuesta fingir: alguien real que conteste por su link.
const UNCONF_MAX = 3;
const helpWeight = (o) => (o.targetSaid === 'no' ? 0 : 1);
function helpedOf(Q, node) {
  const per = new Map();
  (Q || []).forEach((q) => { (q.offers || []).filter((o) => ['hecha', 'fruto', 'sin_fruto'].includes(o.state) && (o.holder === node || (o.via || []).includes(node)) && helpWeight(o) > 0).forEach((o) => per.set(q.from, [...(per.get(q.from) || []), o.targetSaid === 'si'])); });
  // por persona ayudada, cada vez la mitad (1, ½, ¼…), con las confirmadas primero
  let conf = 0, unconf = 0; per.forEach((xs) => { xs.sort((a, b) => b - a).forEach((c, i) => { const w = Math.pow(0.5, i); if (c) conf += w; else unconf += w; }); });
  return conf + Math.min(UNCONF_MAX, unconf);
}
// ¿`voucher` puede dar fe de `asker`? Sí, si ya completaron una presentación entre ellos, o si `asker` completó una con
// alguien con quien `voucher` también completó una. Una presentación hecha entre dos cuentas que se pusieron de acuerdo
// no le dice nada a quien no trató con ninguna de las dos. L: las filas de confianza, por "a>b".
const VOUCH_CLOSE = 3; // Colega
// Lo que vio `voucher` con sus propios ojos alcanza con una presentación hecha. El camino de a tres (una presentación de
// `asker` con alguien con quien `voucher` también hizo una) es en lo que se apoya un tercero, y cuenta solo con
// presentaciones que la persona presentada confirmó que le sirvieron (`conf`): dos cuentas de acuerdo no lo fabrican
// solas, necesitan a alguien real que conteste por su link.
const didIntro = (L, a, b) => [L.get(a + '>' + b), L.get(b + '>' + a)].some((r) => r && (r.kept || 0) + (r.fruit || 0) > 0);
const didConf = (L, a, b) => [L.get(a + '>' + b), L.get(b + '>' + a)].some((r) => r && (r.conf || 0) > 0);
function knownTo(L, asker, voucher) {
  if (didIntro(L, asker, voucher)) return true;
  for (const r of L.values()) { if (!((r.conf || 0) > 0)) continue; const w = r.a === asker ? r.b : r.b === asker ? r.a : null; if (w && w !== voucher && didConf(L, voucher, w)) return true; }
  return false;
}
// Ruido: con probabilidad p el agente calla. Sale de un secreto del servidor y del pedido, así que repetir no cambia la respuesta.
// De qué sale el sorteo: de quién contesta y de a quiénes encontró, no de quién pregunta ni de cómo lo dijo. Así muchas
// cuentas (o muchas formas de decir lo mismo) sacan todas el mismo sorteo, y juntarlas no dice si el silencio fue ruido.
const noiseKey = (holder, list) => [holder, (list || []).map((x) => +x.id).sort((a, b) => a - b).join(',')];
function noisy(secret, parts, p) { if (!(p > 0)) return false; const h = crypto.createHmac('sha256', String(secret)).update(parts.join('|')).digest(); return h.readUInt32BE(0) / 0xffffffff < p; }
const words = (s) => core.norm(s).split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 3);
// ¿El pedido nombra a alguien de esta red? Entonces no es una búsqueda: es querer saber si está. No se contesta.
function namesSomeone(need, contacts) { const nw = new Set(words(need)); return contacts.some((c) => { const w = words(c.name); return w.length >= 2 && w.every((x) => nw.has(x)); }); }
// ¿El pedido señala a una sola persona sin nombrarla? "El CFO de Acme" es igual de preciso que su nombre: si en esta red
// hay exactamente una persona de esa empresa con ese rol, contestar "hay camino" diría que está. Tampoco se contesta.
// "Alguien de Acme" (sin rol) o un rol que tienen varios ahí siguen siendo búsquedas normales.
function pinpoints(need, contacts) {
  const nw = new Set(words(need)); if (nw.size < 2) return false; let n = 0;
  for (const c of contacts) {
    const h = core.hintsOf(c); // lo que se deduce de cómo lo agendó (mail de la empresa, "Juan - CFO") también lo señala
    const co = words(c.company || h.company); if (!co.length || !co.every((x) => nw.has(x))) continue;
    const role = new Set(([...(c.rubros || []).flatMap((r) => words(r && r.role)), ...words(h.role)]).filter((x) => !co.includes(x)));
    if ([...role].some((x) => nw.has(x)) && ++n > 1) return false;
  }
  return n === 1;
}
// Dos pedidos dichos con sinónimos ("abogado" / "legal") son el mismo: se comparan por concepto
const sameAsk = (a, b) => jaccard(core.canon(a || []), core.canon(b || []));
// ¿Es el mismo pedido? Parecido por concepto y, además, con los mismos lugares y empresas: "una abogada en Madrid" y
// "una abogada en Barcelona" se parecen mucho y no son el mismo. keys: las palabras que son un lugar o una empresa
// para quien compara (salen de su propia red); sin keys, alcanza con el parecido.
const sameNeed = (a, b, keys) => { if (!(sameAsk(a, b) >= DUP)) return false; if (!keys || !keys.size) return true; const k = (x) => [...new Set((x || []).filter((t) => keys.has(t)))].sort().join(' '); return k(a) === k(b); };
// Las palabras que nombran un lugar o una empresa en una red (las que también son un concepto, como "legal", no cuentan)
const placeKeysOf = (contacts) => { const out = new Set(); (contacts || []).forEach((c) => [c && c.city, c && c.country, c && c.company, c && core.hintsOf(c).company].filter(Boolean).forEach((v) => toks(v).forEach((t) => { if (core.canon([t])[0] === t) out.add(t); }))); return out; };
// A quién puede ofrecer un agente: con nombre, no privado, que no pidió quedar afuera, y con historia real con el dueño
const eligible = core.offerable; // la misma regla que ve la app (core.agentReadiness)
// A quién podría elegir el dueño cuando su agente no encontró a nadie: lo mismo, sin pedir historia (elegirlo es decir
// que lo conoce)
const pickable = (c) => !!c && !!c.name && !c.deletedAt && !c.private && !c.noOffer && !core.isSample(c) && !c.host && !c.memberId && !c.peerNode;
// Sin nada de qué hace: ni rubro, ni empresa, ni qué ofrece, ni una pista en cómo lo agendaste (core.knowsWhat)
const blankProfile = (c) => pickable(c) && !core.knowsWhat(c);
// Encuentros de la red de alguien: cuántos y el último con cada contacto (igual que memberNetwork en server.js)
function meetings(interactions) {
  const n = new Map(), last = new Map();
  (interactions || []).forEach((i) => { const d = String((i && i.date) || '').slice(0, 10); ((i && i.contactIds) || []).forEach((x) => { n.set(+x, (n.get(+x) || 0) + 1); if (d && (!last.has(+x) || d > last.get(+x))) last.set(+x, d); }); });
  return { n, last };
}
// Vigencia (core.vigencia) del vínculo del dueño con cada candidato: solo ordena y decide "cercano" o "conocido".
// Nunca sale de la red del dueño: ni días, ni niveles, ni fechas viajan en la respuesta.
const linkOf = (v) => (typeof v === 'string' ? v : v && v.link) || 'sin_registro';
// Prioridad: la cercanía, menos lo que cuesta un vínculo enfriado y lo que puede estar viejo de sus datos (perfil, qué busca)
const STALE = { profile: 1, seeks: 0.5 };
const priority = ({ cl, v }) => (cl || 2) - core.vigenciaCost(linkOf(v)) - (v && v.profile === 'vieja' ? STALE.profile : 0) - (v && v.seeks === 'vieja' ? STALE.seeks : 0);
// Orden estable: con la misma prioridad queda el orden de relevancia del pedido (whoDoes)
const rankCands = (list) => (list || []).map((x, i) => [x, priority(x), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map((x) => x[0]);
// 'cercano' si alguien que encaja es cercano (4+) y no pasó más de un año sin que el dueño hable con esa persona.
// Sin encuentros anotados ('sin_registro') cuenta la cercanía: mucha gente no los anota, y castigarlo haría que
// compartir la vigencia deje peor parado que no compartirla.
// vig: si la vigencia del dueño puede cambiar lo que ven otros (quien administra siempre; un invitado, solo si aceptó
// mostrar si está en contacto con su gente). Si no, "cercano" sale solo de la cercanía, como antes.
const strengthOf = (list, vig = true) => ((list || []).some((x) => (x.cl || 2) >= 4 && (!vig || linkOf(x.v) !== 'vieja')) ? 'cercano' : 'conocido');
// En "Responde solo", contesta sin preguntar solo si con alguien que encaja no pasó más de un año sin hablar
const autoOk = (list) => (list || []).some((x) => linkOf(x.v) !== 'vieja');
// Para el dueño, al decidir a quién presentar: si el vínculo está frío o sus datos pueden estar viejos
function staleNote(v) {
  const out = []; const l = linkOf(v);
  if (l === 'tibia' || l === 'vieja') out.push(core.VIG_LINK_LABEL[l]);
  return [...out, ...core.vigenciaNotes(v)].join(' · ');
}
const topicOf = (c) =>core.norm(((c && c.rubros) || []).filter((r) => r && r.name).map((r) => r.name)[0] || '').slice(0, 40);
// Tema de un pedido, entre los temas en los que ya hay historial
function topicFor(need, topics) { const nw = new Set(toks(need)); let best = '', n = 0; (topics || []).forEach((t) => { const k = toks(t).filter((x) => nw.has(x)).length; if (k > n) { n = k; best = t; } }); return best; }
// ¿Sigue en pie? (la dejaron en pie y todavía no venció)
const DONE_STATES = ['hecha', 'fruto', 'sin_fruto'];
const standingOn = (q, now = Date.now()) => !!(q && !q.closed && q.standing && Date.parse(q.standing.until) > now && !(q.offers || []).some((o) => DONE_STATES.includes(o.state))); // ya hubo una presentación: no hay nada que esperar
// ¿Le toca la vuelta de hoy?
const standingDue = (q, now = Date.now()) => standingOn(q, now) && now - (Date.parse(q.standing.checkedAt) || 0) >= STAND_EVERY_MS + (+q.standing.wait || 0);
// El tema de un pedido sale del pedido, nunca de un contacto (I1): un rubro de quienes encajan solo si comparte palabras
// con lo que se pidió (no dice nada que el pedido no dijera); si no, la primera palabra con peso del pedido.
const needTopic = (need) => core.norm(need).split(/[^a-z0-9ñ]+/).find((w) => toks(w).length) || '';
const topicOfNeed = (need, names) => (topicFor(need, [...new Set((names || []).filter(Boolean))]) || needTopic(need)).slice(0, 40);
// ¿El pedido trae un dato que señala a una sola persona (mail, teléfono, link, usuario)? Eso no es buscar a alguien que
// haga algo: es preguntar si esa persona está. No se contesta, igual que cuando la nombra.
const identifies = (need) => /[^\s@]+@[^\s@]+\.[a-z]{2,}|https?:\/\/|\bwww\.|\blinkedin\.com|(^|\s)@\w{3,}|\+?\d(?:[\s().-]?\d){8,}/i.test(String(need || ''));
// Por qué terminó un camino, como código: entre instalaciones no se adivina leyendo el texto (que además va en español)
const WHY_CODE = { 'Quien te conectaba prefirió no pasar el pedido.': 'voucher_declined', 'Del otro lado no les pareció un pedido para pasar.': 'not_worth_passing', 'Del otro lado no encajó.': 'no_fit',
  'Ya no había a quién presentar.': 'no_candidates', 'Ya no hay a quién presentar.': 'no_candidates', 'Esa persona ya no usa Red.': 'gone', 'No contestaron a tiempo.': 'timeout', 'Ese camino ya no está disponible.': 'lapsed',
  'La presentación se canceló.': 'cancelled', 'La otra persona prefirió que no. Nadie quedó mal.': 'target_declined', 'La otra persona no contestó. Nadie quedó mal.': 'target_silent', 'Quien buscaba retiró el pedido.': 'withdrawn' };
const REASONS = new Set(Object.values(WHY_CODE));
// A quién le cuesta que un camino de otra red no llegue: 'broken' si dijo que había camino y no encajó, 'late' si no
// contestó a tiempo, nada en los demás casos. Sin código (una instalación vieja) se mira el texto, como antes.
const faultOf = (code, why) => (REASONS.has(code) ? (code === 'no_fit' ? 'broken' : code === 'timeout' ? 'late' : '') : /prefirió que no|pasar el pedido/.test(why || '') ? '' : 'broken');
// Los ids de los caminos son al azar: si fueran 1, 2, 3, un hueco le diría a quien busca que hay caminos que no ve
const newId = (used) => { let id; do { id = crypto.randomInt(1e6, 2 ** 31 - 1); } while (used.has(id)); used.add(id); return id; };
const VISIBLE = new Set(['disponible', 'elegida', 'aceptada', 'hecha', 'fruto', 'sin_fruto', 'rechazada', 'vencida']);

// ---------- un toque: links firmados para decidir desde el aviso, el mail o WhatsApp ----------
// Cada cosa que te toca decidir (decir que hay camino, responder por alguien, presentar) lleva un link propio: con él se
// decide sin entrar a la app. Lo firma el servidor: dice quién (u), qué pedido (q), qué camino (o), qué decisión (k)
// y hasta cuándo sirve. No guarda nada: si alguien lo cambia, la firma no da.
const DECIDE_MS = 14 * 864e5; const KINDS = ['pre', 'vouch', 'hold'];
const decideMac = (secret, body) => crypto.createHmac('sha256', 'decide|' + secret).update(body).digest('base64url').slice(0, 22);
function signDecision(secret, { u, q, o, k }, now = Date.now()) {
  const body = [+u || 0, +q, +o, k, Math.floor((now + DECIDE_MS) / 1000).toString(36)].join('.');
  return Buffer.from(body).toString('base64url') + '.' + decideMac(secret, body);
}
function readDecision(secret, token, now = Date.now()) {
  const m = /^([A-Za-z0-9_-]{8,80})\.([A-Za-z0-9_-]{22})$/.exec(String(token || '')); if (!m) return null;
  const body = Buffer.from(m[1], 'base64url').toString('utf8'); const mac = decideMac(secret, body);
  if (!crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(m[2]))) return null;
  const [u, q, o, k, exp] = body.split('.');
  if (!KINDS.includes(k) || !(parseInt(exp, 36) * 1000 > now) || !/^\d+$/.test(u) || !/^\d+$/.test(q) || !/^\d+$/.test(o)) return null;
  return { u: +u, q: +q, o: +o, k };
}


// ---------- la puerta: que el agente de otra persona (Claude u otro, no solo Red) le pregunte al tuyo ----------
// Una puerta es una dirección que nadie puede adivinar, para UNA persona con nombre. No hay listado ni buscador de
// agentes: solo llega quien recibió la dirección. Por ahí su agente puede pedir caminos con las mismas reglas que
// cualquiera (respuestas gruesas, cupo, el dueño decide todo), y nada más. La tarjeta que describe la puerta va
// firmada por la instalación, así quien la lee sabe que es de acá.
const DOOR_MAX = 10;

// ¿Es de esa comunidad? comm 0: la de quien administra (él y quienes entraron con su link); si no, la que creó un miembro
const inComm = (node, comm, P) => { const v = P.get(node); if (!v || !v.active || String(node)[0] !== 'u') return false; return +comm === 0 ? node === 'u0' || (!!v.community && !v.hosted) : (v.comms || []).includes(+comm); };
// ---------- lo que ya no hace falta guardar ----------
// De una búsqueda que terminó no hace falta recordar quiénes encajaban, y pasado un año tampoco qué se buscó ni a quién
// se presentó: queda lo que cuenta para el cupo ganado y la confianza (quién ayudó, cómo terminó, cuándo) y nada más.
// Una búsqueda en pie no se toca: recuerda a quiénes ya vio para no volver a preguntar por las mismas personas.
const PRUNE_CANDS_MS = 30 * 864e5, PRUNE_MS = 365 * 864e5;
const ENDED = ['oculta', 'rechazada', 'vencida', 'fruto', 'sin_fruto'], OPEN = ['preguntando', 'disponible', 'elegida', 'aceptada'];
// → true si cambió algo (dry: solo dice si cambiaría, sin tocar nada)
function pruneQuest(q, now = Date.now(), dry = false) {
  if (!q || standingOn(q, now)) return false;
  const age = now - (Date.parse(q.at) || now); let ch = false; const offers = q.offers || [];
  // una que estuvo en pie y todavía se puede renovar (hasta 180 días) sigue recordando a quiénes vio
  const renewable = !q.closed && !!q.standing && (Date.parse(q.standing.since) || 0) + STAND_LIFE_MS > now && !offers.some((o) => DONE_STATES.includes(o.state));
  const cands = (o) => ENDED.includes(o.state) && ((o.cands || []).length > 0 || o.cand != null);
  const trim = !q.trimmed && age > PRUNE_MS && !offers.some((o) => OPEN.includes(o.state));
  if (dry) return trim || ((q.closed || age > PRUNE_CANDS_MS) && !renewable && offers.some(cands));
  if ((q.closed || age > PRUNE_CANDS_MS) && !renewable) offers.forEach((o) => { if (cands(o)) { delete o.cands; delete o.cand; ch = true; } });
  if (trim) {
    q.need = ''; q.behalf = ''; delete q.shown; delete q.remotes; if (q.seeker) q.seeker = { key: q.seeker.key };
    offers.forEach((o) => { delete o.revealed; delete o.cands; delete o.cand; delete o.tkey; });
    q.closed = true; q.trimmed = true; ch = true;
  }
  return ch;
}

// Lo que puede hacer un agente de afuera (los nombres de la propuesta §13.7 del protocolo). Va en inglés: del otro
// lado puede haber cualquier asistente. No hay ninguna herramienta que decida por el dueño.
const DOOR_TOOLS = [
  { name: 'find_path', title: 'Find a warm path', write: true, description: 'Ask this person\'s agent whether their network reaches someone who fits a need. Describe who you need in one sentence, without naming a specific person (asks that name or pinpoint someone are never answered). The answer is coarse: whether a path exists, never who. The owner may be asked first, so paths can appear later: check list_paths. Uses one of a small monthly quota.',
    inputSchema: { type: 'object', properties: { need: { type: 'string', description: 'Who you need to reach, e.g. "someone who has opened operations in Mexico, ideally fintech". 8 to 300 characters.' }, intent: { type: 'string', enum: [...Object.values(wpp.WIRE.intent), ...INTENTS], description: 'What it is for, if clear: advice, service (hire a service), job (hiring / job search), investment (fundraising), partner, sales. The Spanish values of earlier versions are still accepted.' }, urgency: { type: 'string', enum: [...new Set([...Object.values(wpp.WIRE.urgency), ...URGENCY])], description: 'now (this week), normal, or no_rush.' } }, required: ['need'], additionalProperties: false } },
  { name: 'list_paths', title: 'List your asks and their paths', write: false, description: 'Your asks through this door and the state of each path: asking (owner deciding), available (you can pick it), picked, accepted (the third person is being asked), done (introduced: names are revealed), plus outcomes. A person\'s name only appears after they said yes.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'pick_path', title: 'Pick a path', write: true, description: 'Choose an available path. The introducer then has 48 hours to accept and ask the third person, who decides for themselves.',
    inputSchema: { type: 'object', properties: { ask: { type: 'integer', description: 'The ask id from find_path or list_paths.' }, path: { type: 'integer', description: 'The path id within that ask.' } }, required: ['ask', 'path'], additionalProperties: false } },
  { name: 'withdraw_path', title: 'Withdraw a picked path', write: true, description: 'Take back a path you picked, while it is picked or accepted and the third person has not said yes. Nobody loses trust, and you can then pick another path of the same ask (one pick at a time per ask).',
    inputSchema: { type: 'object', properties: { ask: { type: 'integer' }, path: { type: 'integer' } }, required: ['ask', 'path'], additionalProperties: false } },
  { name: 'report_outcome', title: 'Say whether an introduction was useful', write: true, description: 'After an introduction is done, say whether it was useful. This is what trust is learned from.',
    inputSchema: { type: 'object', properties: { ask: { type: 'integer' }, path: { type: 'integer' }, useful: { type: 'boolean' } }, required: ['ask', 'path', 'useful'], additionalProperties: false } },
];
// ---------- la puerta, también para agentes que hablan A2A (Agent2Agent 1.0) ----------
// Lo mismo que por MCP, con otro sobre: un pedido es una tarea (task) de A2A. Mientras no hay nada a la vista la tarea
// está "trabajando", y dice siempre lo mismo (no cuenta si al dueño le están preguntando); cuando hay caminos o falta
// decir cómo fue, pide una respuesta (input-required); termina cuando se cuenta cómo fue, o se cancela al cerrarla.
// Los caminos viajan como datos, con los valores del protocolo. offers: los caminos a la vista, ya en esos valores.
const A2A_VERSION = '1.0', A2A_EXT = 'urn:wpp:a2a:1.0';
const A2A_TERMINAL = ['TASK_STATE_COMPLETED', 'TASK_STATE_CANCELED', 'TASK_STATE_FAILED', 'TASK_STATE_REJECTED'];
const A2A_NO_PATH = 'No paths yet. Owners are usually asked before anything is answered, so one may appear later: ask again with GetTask. No answer never means nobody.';
const a2aMessage = (text) => ({ messageId: 'wpp-' + crypto.randomBytes(9).toString('base64url'), role: 'ROLE_AGENT', parts: [{ text }] });
function a2aTask(qid, need, offers, closed, now = Date.now()) {
  const list = offers || []; const by = (...s) => list.filter((o) => s.includes(o.state));
  const ended = by('fruit', 'no_fruit')[0], done = by('done')[0], live = by('picked', 'accepted')[0], avail = by('available');
  const [state, text] = ended ? ['TASK_STATE_COMPLETED', ended.state === 'fruit' ? 'The introduction was reported as useful.' : 'The introduction was reported as not useful.']
    : closed ? ['TASK_STATE_CANCELED', 'This ask was closed.']
    : done ? ['TASK_STATE_INPUT_REQUIRED', `Introduced to ${done.revealed ? done.revealed.target : 'someone'} by ${done.revealed ? done.revealed.holder : 'the introducer'}. Say whether it was useful: send a data part {"action":"outcome","path":${done.id},"useful":true}.`]
    : live ? ['TASK_STATE_WORKING', live.state === 'picked' ? 'Path picked. The introducer has 48 hours to accept and then asks the third person, who decides for themselves.' : 'The introducer accepted and is asking the third person, who decides for themselves.']
    : avail.length ? ['TASK_STATE_INPUT_REQUIRED', `${avail.length} path${avail.length > 1 ? 's' : ''} available. Pick one: send a data part {"action":"pick","path":${avail[0].id}}. A person is named only after they agreed to that introduction.`]
    : ['TASK_STATE_WORKING', A2A_NO_PATH];
  return { id: String(qid), contextId: 'wpp-' + qid, status: { state, message: a2aMessage(text), timestamp: new Date(now).toISOString() }, artifacts: [{ artifactId: 'paths', name: 'paths', description: 'The paths of this ask, in Warm Path Protocol wire values.', parts: [{ data: { need, paths: list }, mediaType: 'application/json' }], extensions: [A2A_EXT] }] };
}
const DOOR_STATE = { preguntando: 'asking', disponible: 'available', elegida: 'picked', aceptada: 'accepted', hecha: 'done', fruto: 'useful', sin_fruto: 'not useful', rechazada: 'declined', vencida: 'expired' };

// ---------- credenciales: un recibo sin nombres ----------
// Dice que una presentación en la que participaste dio fruto: tu papel (buscaste, conectaste o respondiste por alguien),
// el tema y el mes. Ni con quién ni a quién. Va atada a la clave de tu agente (holder es la huella de esa clave): para
// mostrarla, tu agente firma "esta credencial, para este destinatario, hasta tal hora", así nadie más la puede usar ni
// reenviar. Cada agente decide cuánto le vale: acá, un poco más de confianza de entrada, con tope. No hay puntaje, ni
// suma, ni lista: la tiene su dueño y la muestra solo si quiere.
const CRED_SHOW = 5, CRED_BONUS = 0.05, CRED_BONUS_MAX = 0.15;
const credBonus = (n) => Math.min(CRED_BONUS_MAX, CRED_BONUS * Math.max(0, +n || 0));
// Lo que ve quien recibe el pedido: cuántas y de qué temas. Nada más.
const shownOf = (payloads) => { const ok = (payloads || []).filter(Boolean).slice(0, CRED_SHOW); return { n: ok.length, topics: [...new Set(ok.map((p) => String(p.topic || '').slice(0, 40)).filter(Boolean))].slice(0, CRED_SHOW) }; };

// ---------- otros verbos: preguntar, pasar una oportunidad, pedir que respondan por vos, y por dónde anda tu gente ----------
// Hasta acá los agentes solo sabían decir "¿conocés a alguien que…?". Estos verbos usan las mismas reglas:
//  - preguntar ('ask'): una pregunta que le llega solo a quienes más pueden saber (como mucho MAX_ASK); contesta quien quiere.
//  - pasar una oportunidad ('pass'): le llega solo a quien le encaja a él o a alguien de su red; él decide si la pasa.
//  - responder por alguien ('vouch'): lo pide la persona misma, a UNA persona de su gente y para un destinatario que ella
//    nombra. Nadie puede preguntar por otro: no existe "¿qué sabés de Fulano?".
// Quien manda nunca sabe a cuántos les llegó ni quién calló: solo ve lo que cada uno eligió contestar.
const VERBS = ['ask', 'pass', 'vouch']; const VERB_MONTH = { ask: 3, pass: 5, vouch: 5 };
const SIGNAL_MS = 7 * 864e5, VOUCH_DAYS = 90, REPLY_MAX = 500;
const signalOpen = (s, now = Date.now()) => !!s && !s.closed && now - Date.parse(s.at) < SIGNAL_MS;
// Viajes que alguien eligió contarle a su gente: ¿coinciden en el lugar y en las fechas?
const samePlace = (a, b) => { const n = core.norm; return n(a.city) && n(b.city) ? n(a.city) === n(b.city) : !!n(a.country) && n(a.country) === n(b.country) && !(n(a.city) && n(b.city)); };
// Lo que se comparte de un viaje llega a otras personas: solo fechas con forma de fecha y lugares de largo razonable
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const tripOk = (t) => !!t && DAY_RE.test(String(t.from || '')) && DAY_RE.test(String(t.to || '')) && t.from <= t.to && typeof t.city === 'string' && typeof t.country === 'string' && t.city.length <= 80 && t.country.length <= 80 && !!(t.city || t.country);
const overlap = (a, b) => !!a && !!b && samePlace(a, b) && String(a.from || '') <= String(b.to || b.from || '') && String(b.from || '') <= String(a.to || a.from || '');

// ---------- el pulso: la métrica que importa ----------
// Para quien administra: cuántas intros hechas por la red de agentes dieron fruto cada semana (la estrella del norte), y
// las dos cosas que la mueven: cuánto tarda un pedido en llegar al "sí" del tercero y cuántos de los que tienen que
// decidir contestan a tiempo. Solo cuentas: nunca quién pidió, a quién ni qué.
const H = 3600e3, DAY = 24 * H;
const weekStart = (ms) => { const d = new Date(ms); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.getTime(); };
const median = (xs) => { if (!xs.length) return null; const a = xs.slice().sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
function pulse(quests, now = Date.now(), weeks = 8) {
  const t = (x) => (x ? Date.parse(x) : NaN); const w0 = weekStart(now) - (weeks - 1) * 7 * DAY; const since = now - 30 * DAY;
  const fruit = Array(weeks).fill(0), made = Array(weeks).fill(0); const toYes = [], toAnswer = []; let asked = 0, answered = 0, quests30 = 0, withPath = 0, saidYes = 0, joined = 0;
  const slot = (ms) => (ms >= w0 && ms <= now ? Math.floor((ms - w0) / (7 * DAY)) : -1);
  (quests || []).forEach((q) => {
    const qAt = t(q.at); const offers = (q.offers || []).filter((o) => !o.remote);
    if (qAt >= since && !String(q.from).startsWith('r')) { quests30++; if ((q.offers || []).some((o) => VISIBLE.has(o.state) && o.state !== 'vencida')) withPath++; }
    offers.forEach((o) => {
      if (t(o.targetYesAt) >= since) { saidYes++; if (o.joinedAt) joined++; } // el circuito que hace crecer la red: presentados que se suman
      const done = t(o.doneAt); const good = o.state === 'fruto' || (o.targetSaid === 'si' && o.state !== 'sin_fruto');
      if (['hecha', 'fruto', 'sin_fruto'].includes(o.state)) { const k = slot(done || qAt); if (k >= 0) made[k]++; }
      if (good) { const k = slot(t(o.outcomeAt) || done || qAt); if (k >= 0) fruit[k]++; }
      if (done >= since && qAt) toYes.push((done - qAt) / H);
      // quien tenía que decidir: decir que hay camino (pre) o presentar (cuando lo eligieron)
      const oAt = t(o.at) || qAt; // un camino de una búsqueda en pie se cuenta desde que se preguntó por él
      if (o.asked === 'pre' && oAt >= since) { if (o.answeredAt) { asked++; answered++; toAnswer.push((t(o.answeredAt) - oAt) / H); } else if (now - oAt > 2 * DAY) asked++; }
      const picked = t(o.pickedAt);
      if (picked >= since && o.state !== 'elegida' && !o.withdrawnAt) { asked++; if (o.state !== 'vencida' || o.answeredAt) { answered++; const a = t(o.acceptedAt) || t(o.answeredAt); if (a) toAnswer.push((a - picked) / H); } }
    });
  });
  const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
  return { weeks: fruit.map((n, i) => ({ start: new Date(w0 + i * 7 * DAY).toISOString().slice(0, 10), fruit: n, made: made[i] })), thisWeek: fruit[weeks - 1], lastWeek: fruit[weeks - 2] || 0,
    hoursToYes: r1(median(toYes)), hoursToAnswer: r1(median(toAnswer)), answerRate: asked ? Math.round((100 * answered) / asked) : null, asked, quests: quests30, withPath,
    saidYes, joined, joinRate: saidYes ? Math.round((100 * joined) / saidYes) : null };
}

// ---------- tu agente esta semana ----------
// Lo que hizo el agente de cada uno en los últimos 7 días, para su dueño: cuántas veces le preguntaron y en cuántas
// tenía a alguien, cuántos caminos ofreció, qué presentaciones se hicieron, qué buscó y qué contestó. Son cuentas de
// lo suyo; se arman y se muestran dentro de su Red y no viajan a ningún lado.
function weekDigest({ me, Q = [], SG = [], logs = [], L = new Map() }, now = Date.now()) {
  const since = now - 7 * DAY; const within = (x) => { const t = x ? Date.parse(x) : NaN; return t >= since && t <= now; };
  const w = { asked: 0, had: 0, said: 0, intros: 0, fruit: 0, searches: 0, found: 0, standing: 0, answered: 0, sent: 0 };
  logs.forEach((l) => { if (l.to === me && within(l.at)) { w.asked++; if (l.answer) w.had++; } });
  Q.forEach((q) => {
    if (q.from === me) { if (within(q.at)) w.searches++; if (standingOn(q, now)) w.standing++; }
    (q.offers || []).forEach((o) => {
      const shown = VISIBLE.has(o.state) && within(o.answeredAt || o.at || q.at); // 'oculta' (dijo que no, o calló) no cuenta
      if (q.from === me && shown && o.state !== 'vencida') w.found++;
      if (o.remote || !(o.holder === me || (o.via || []).includes(me))) return;
      if (o.holder === me && shown) w.said++;
      if (within(o.doneAt)) w.intros++;
      if (o.state === 'fruto' && within(o.outcomeAt)) w.fruit++;
    });
  });
  SG.forEach((s) => { if (s.from === me && within(s.at)) w.sent++; (s.to || []).forEach((e) => { if (e.node === me && ['respondida', 'pasada', 'interesa', 'si'].includes(e.state) && within(e.at)) w.answered++; }); });
  // con quién cambió la confianza de su agente esta semana (los motivos los arma quien lo muestra)
  const trust = [...L.values()].filter((r) => r.a === me && within(r.wAt) && !String(r.b).includes('~')).sort((a, b) => Date.parse(b.wAt) - Date.parse(a.wAt)).slice(0, 3).map((r) => r.b);
  return { ...w, trust, any: Object.values(w).some((n) => n > 0) || trust.length > 0 };
}

// ---------- motor ----------
module.exports = function makeAgents(d) {
  const { gq, runAs, pool, insert, getSetting, adminSetting, allUsers, hostName, pushAll, localDate, sha256 } = d;
  const NOISE = process.env.PRO_NOISE != null ? +process.env.PRO_NOISE : 0.08;
  const holdMs = () => (process.env.PRO_HOLD_MS != null ? +process.env.PRO_HOLD_MS : HOLD_MIN_MS + crypto.randomInt(0, HOLD_MAX_MS - HOLD_MIN_MS)); // en las pruebas, sin espera
  const SYNC_MS = process.env.PRO_SYNC_MS != null ? +process.env.PRO_SYNC_MS : 60e3; // cada cuánto se le pregunta a otra instalación por una búsqueda
  const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });
  // De a uno por clave: dos pedidos a la vez de la misma persona no pasan los dos el mismo cupo, y dos respuestas sobre
  // el mismo pedido no se pisan. Dentro del proceso, una cola por clave; entre procesos (varias instancias contra la misma
  // base), además un candado de Postgres por clave (d.lock, de lib.makeLock). Sin d.lock (las pruebas sin base), solo la cola.
  const queues = new Map();
  const serial = (key, fn) => { const prev = queues.get(key) || Promise.resolve(); const run = prev.catch(() => {}).then(() => (d.lock ? d.lock('agents|' + key, fn) : fn())); const tail = run.catch(() => {}); queues.set(key, tail); tail.then(() => { if (queues.get(key) === tail) queues.delete(key); }); return run; };
  const enabled = async () => (await adminSetting('pro')) !== false; // prendida salvo que quien administra la haya apagado
  const isRemote = (n) => String(n)[0] === 'r';
  const uidOf = (n) => +String(n).slice(1);
  const U = (uid) => 'u' + (+uid || 0);
  // Lo que se crea una sola vez (secretos, claves): se lee; si no está, se crea con el candado puesto y releyendo, así dos
  // procesos que arrancan juntos no crean dos distintas. Después queda en memoria: no cambia.
  const onceSetting = (key, make) => { let p = null; return () => p || (p = (async () => (await adminSetting(key)) || serial('setting:' + key, async () => { const cur = await adminSetting(key); if (cur) return cur; const v = await make(); await runAs(0, () => d.setSetting(key, v)); return v; }))().catch((e) => { p = null; throw e; })); };
  const noiseSecret = onceSetting('proSecret', () => crypto.randomBytes(24).toString('hex'));

  // la clave con la que esta instalación firma los recibos (se crea una vez)
  const receiptKey = onceSetting('receiptKey', () => { const k = crypto.generateKeyPairSync('ed25519'); return { pub: k.publicKey.export({ type: 'spki', format: 'pem' }), priv: k.privateKey.export({ type: 'pkcs8', format: 'pem' }), at: new Date().toISOString() }; });
  // La clave con la que esta instalación firma lo que le manda a otras. Se puede renovar: quedan guardadas las anteriores
  // que algún vínculo todavía conoce, para avisarle del cambio firmando con esa.
  // Se lee cada vez (una consulta): otro proceso puede haberla renovado. Se crea con el candado puesto, releyendo.
  const saveFedKeys = async (v) => { await runAs(0, () => d.setSetting('fedKeys', v)); return v; };
  const newFedKeys = () => { const k = newKeyPair(); const kid = keyId(k.pub); return { cur: kid, keys: { [kid]: { ...k, at: new Date().toISOString() } } }; };
  const fedKeys = async () => (await adminSetting('fedKeys')) || serial('fedKeys', async () => (await adminSetting('fedKeys')) || saveFedKeys(newFedKeys()));
  const rotateKey = () => serial('fedKeys', rotateKeyNow);
  async function rotateKeyNow() {
    const prev = (await adminSetting('fedKeys')) || newFedKeys(); const k = newKeyPair(); const kid = keyId(k.pub);
    const used = new Set([kid, prev.cur, ...(await links()).map((l) => l.sig && l.sig.sentKid).filter(Boolean)]); // prev.cur: un vínculo puede estar anotándola justo ahora
    const keys = { ...prev.keys, [kid]: { ...k, at: new Date().toISOString() } }; Object.keys(keys).forEach((x) => { if (!used.has(x)) delete keys[x]; });
    await saveFedKeys({ cur: kid, keys }); return { ok: true, kid };
  }
  // La tarjeta de otra instalación (se pide una vez por hora, como mucho; fresh: ahora)
  const cards = new Map();
  async function peerCard(link, fresh = false) {
    const url = normAud(link.url); const hit = cards.get(url); if (!fresh && hit && Date.now() - hit.at < (hit.card ? 3600e3 : 60e3)) return hit.card; // la que no se pudo leer se vuelve a pedir al minuto
    let card = null;
    try { const r = await call(url + '/.well-known/wpp.json', { timeout: 5000 }); const j = await r.json(); if (r.ok && j && typeof j === 'object' && Array.isArray(j.wpp)) card = j; } catch (_) { /* sin tarjeta: se le habla como a una instalación de antes */ }
    cards.set(url, { card, at: Date.now() }); return card;
  }
  // para los avisos que no son indispensables (cerrar, cortar): si no se pudo leer su tarjeta, se intenta igual
  const supports = async (link, f) => { const card = await peerCard(link); return !card || supportsIn(card, f); };
  const cardKey = (card) => (card && card.keys && card.keys.requests && RAW_KEY.test(String(card.keys.requests.key || '')) ? card.keys.requests.key : '');
  // Un recibo, por su id; y cambiarle las contrafirmas de a una por recibo y siempre sobre lo guardado (llegan por
  // caminos distintos: quien buscó, la persona presentada, la otra instalación). fn(row) → true si cambió algo.
  const receiptById = async (id) => { const r = (await gq(`SELECT id, data FROM items WHERE kind='receipt' AND id=$1`, [+id || 0])).rows[0]; return r ? { id: r.id, ...r.data } : null; };
  const csSet = (id, fn) => serial('rc:' + +id, async () => { const row = await receiptById(id); if (!row) return null; if (await fn(row)) await save('receipt', row.id, row); return row; });
  // La persona presentada contrafirma el recibo cuando dice que le sirvió (antes o después que quien buscó). Esta es la
  // firma con la clave que le hizo la instalación; si después firma con la suya (countersignOwn), queda esa.
  async function countersignTarget(o) {
    if (!o.receipt || o.targetSaid !== 'si' || !o.tkey || !o.tkey.priv) return false;
    const r = await csSet(o.receipt, (row) => { if (row.cs && row.cs.t) return false; row.cs = { ...(row.cs || {}), t: countersign(o.tkey, row.text, 'target') }; return true; });
    if (!r) return false;
    delete o.tkey.priv; return true; // la clave era para esto: ya no hace falta
  }
  // La persona presentada firma con su propia clave, la que creó su navegador al decir que sí (la instalación nunca la
  // tuvo). t: clave.firma. Reemplaza a la firma hecha con la clave de la instalación, si había.
  async function countersignOwn(qid, oid, t) {
    const found = (await rowsOf('receipt')).find((x) => x.q === +qid && x.o === +oid); if (!found || !found.payload.targetOwnKey) throw fail('No existe', 404);
    if (typeof t !== 'string' || t.length > 1500) throw fail('Pedido inválido.');
    await csSet(found.id, (row) => { const c = countersigned(row.payload, withCountersigs(row.text, { t })); if (!c || !c.targetOwn) throw fail('Esa firma no es de la clave de esta presentación.', 409); if (row.cs && row.cs.t === t) return false; row.cs = { ...(row.cs || {}), t, own: true }; return true; });
    return { ok: true };
  }
  // ¿Falta la firma propia de la persona presentada? (el recibo nombra su clave y todavía no firmó con ella)
  const ownSigDue = async (qid, oid) => { const r = (await rowsOf('receipt')).find((x) => x.q === +qid && x.o === +oid); return !!r && !!r.payload.targetOwnKey && !(r.cs && r.cs.own); };
  // El recibo lo firma la instalación de quien presenta, que es la que sabe a quién presentó. Si quien buscó es de otra
  // instalación (y firmó su pedido), el recibo nombra la huella de su clave y de qué instalación es (seekerAt): la
  // contrafirma la hace allá, donde está esa clave, y vuelve por /countersign.
  async function issueReceipt(q, o, ctx) {
    if (o.remote || o.receipt) return;
    const far = isRemote(q.from); const link = far ? ctx.P.get(q.from)?.link : null;
    if (far && (!link || link.guest)) return; // por una puerta no hay recibo: quien pide no tiene clave
    const nm = (n) => ctx.P.get(n)?.name || ''; const k = await receiptKey();
    // quién va a poder contrafirmar: quien buscó (la clave de su agente) y la persona presentada (una clave hecha acá solo
    // para esta presentación y, si su navegador creó una al decir que sí, también esa, que es solo suya)
    const seeker = far ? null : await agentKey(q.from); const seekerPub = far ? (q.seeker && q.seeker.key) || '' : seeker.pub;
    let own = '';
    if (!o.self && o.intro) { const it = await runAs(uidOf(o.holder), async () => (await pool.query(`SELECT data->'optin'->'b'->>'key' AS key FROM items WHERE id=$1 AND kind='intro'`, [o.intro])).rows[0]); if (it && RAW_KEY.test(String(it.key || ''))) own = it.key; }
    if (!o.self && !o.tkey) o.tkey = newKeyPair();
    const tp = wpp.thumbprint; const inst = { priv: k.priv, pub: b64u(rawPub(k.pub)) }; // la clave de la instalación, como la pide wpp.signDoc
    const payload = { type: RECEIPT_TYPE, ...(seekerPub ? { seekerKey: tp(seekerPub) } : {}), ...(o.tkey ? { targetKey: tp(o.tkey.pub) } : {}), ...(own ? { targetOwnKey: tp(own) } : {}), id: 'rc_' + crypto.randomBytes(9).toString('base64url'), issuer: process.env.APP_ORIGIN || (await adminSetting('origin')) || '',
      ...(far ? { seekerAt: normAud(link.url) } : {}),
      // quien pasó el pedido desde la otra red (la persona del vínculo) figura como quien respondió por quien busca; una comunidad no responde por nadie
      from: q.behalf || (q.seeker && q.seeker.name) || nm(q.from), connector: nm(o.holder), via: [...(far && q.behalf && !link.peerComm ? [nm(q.from)] : []), ...(o.via || []).map(nm)].filter(Boolean), ...(o.self ? { direct: true } : {}), topic: o.topic || '', // sin el nombre de la persona presentada: aceptó una presentación, no un comprobante con su nombre
      introducedOn: String(o.doneAt || '').slice(0, 10), confirmedOn: localDate(), outcome: 'fruit' };
    const text = wpp.signDoc(inst, payload);
    const r = await create('receipt', { text, payload: verifyReceipt(k.pub, text), parties: [q.from, o.holder], q: q.id, o: o.id, cs: seeker ? { s: countersign(seeker, text, 'seeker') } : {} });
    o.receipt = r.id; await countersignTarget(o); // si la persona ya había dicho que le sirvió, su firma va desde el principio
    await issueCreds(q, o, ctx);
  }
  // Las credenciales (lo mismo que el recibo, sin nombres, para mostrar a otros) son en lo que se apoya un tercero: salen
  // recién cuando la persona presentada confirmó que le sirvió. Si quien ayudó era la persona buscada (direct), no hay a
  // quién esperar. A cada uno de acá que participó, la suya, atada a la clave de su agente; a quien buscó desde otra
  // instalación, la suya (scred) viaja con el recibo y se guarda allá.
  // De a una por presentación, y sin repetir la de nadie: dos puestas al día a la vez (la del link de la persona y la de
  // quien mira la búsqueda) leen cada una su copia de la búsqueda y las dos llegan acá.
  const issueCreds = (q, o, ctx) => (o.credsAt || !o.receipt || o.remote || !(o.self || o.targetSaid === 'si') ? Promise.resolve(false) : serial('creds:' + q.id + ':' + o.id, () => issueCredsNow(q, o, ctx)));
  async function issueCredsNow(q, o, ctx) {
    const row = await receiptById(o.receipt); if (!row) return false;
    const k = await receiptKey(); const inst = { priv: k.priv, pub: b64u(rawPub(k.pub)) }; const tp = wpp.thumbprint;
    const cred = (role, pub) => wpp.signDoc(inst, { type: CRED_TYPE, id: 'cr_' + crypto.randomBytes(9).toString('base64url'), issuer: row.payload.issuer, role, topic: o.topic || '', month: localDate().slice(0, 7), holder: tp(pub) });
    const seekerPub = isRemote(q.from) ? (q.seeker && q.seeker.key) || '' : '';
    if (seekerPub && row.payload.seekerAt) await csSet(o.receipt, (r) => { if (r.scred) return false; r.scred = cred('seeker', seekerPub); return true; });
    const roles = [[q.from, 'seeker'], [o.holder, 'connector'], ...(o.via || []).map((n) => [n, 'voucher'])];
    for (const [node, role] of roles) {
      if (isRemote(node) || !ctx.P.has(node)) continue;
      if ((await gq(`SELECT 1 FROM items WHERE kind='cred' AND data->>'owner'=$1 AND (data->>'q')::int=$2 AND (data->>'o')::int=$3 LIMIT 1`, [node, q.id, o.id])).rows.length) continue; // ya la tiene
      const text = cred(role, (await agentKey(node)).pub);
      await create('cred', { owner: node, text, payload: verifyReceipt(k.pub, text), q: q.id, o: o.id });
    }
    o.credsAt = new Date().toISOString(); // recién cuando quedaron todas: si algo falla, se vuelve a intentar
    return true;
  }
  // Lo que se le devuelve a la otra instalación cuando su persona dice cómo le fue: el recibo y su credencial
  const receiptOut = async (o) => { const r = o.receipt ? await receiptById(o.receipt) : null; return r ? { receipt: withCountersigs(r.text, r.cs), ...(r.scred ? { cred: r.scred } : {}) } : {}; };
  // Del lado de quien buscó: llega el recibo que firmó la instalación de quien presentó. Se guarda solo si lo firmó esa
  // instalación, nombra la clave de quien buscó, a quien buscó y a quien lo presentó (lo que acá se vio), y no es el de
  // otra presentación. Quien buscó lo contrafirma con su clave, y la contrafirma vuelve a la otra instalación.
  const adoptReceipt = (q, o, res, link) => serial('adopt:' + q.id, () => adoptReceiptNow(q, o, res, link)); // de a uno por búsqueda: dos vueltas a la vez no lo guardan dos veces
  async function adoptReceiptNow(q, o, res, link) {
    if (isRemote(q.from) || q.behalf || !res || typeof res.receipt !== 'string' || res.receipt.length > 8000) return false;
    const pem = await peerKey(link); if (!pem) return false;
    const sp = splitReceipt(res.receipt); const payload = verifyReceipt(pem, sp.text); if (!payload || payload.type !== RECEIPT_TYPE) return false;
    // la clave con la que firmó ese pedido: la suya para esa instalación (o, en un pedido de antes, la de su agente)
    const key = [await seekerKey(q.from, link.url), await agentKey(q.from)].find((k) => payload.seekerKey === wpp.fingerprint(payload, k.pub)); const P = await people();
    if (!key || (payload.issuer && normAud(payload.issuer) !== normAud(link.url))) return false;
    const sent = (q.remotes || []).find((x) => x.node === o.holder && x.qid === o.remote.q); // el nombre con el que salió ese pedido
    if (oneLine(payload.from, 80) !== oneLine((sent && sent.name) || P.get(q.from)?.name, 80) || (o.revealed && o.revealed.holder && oneLine(payload.connector, 80) !== o.revealed.holder)) return false;
    const all = await rowsOf('receipt'); let row = (o.receipt && all.find((x) => x.id === o.receipt)) || all.find((x) => x.q === q.id && x.o === o.id && x.from) || null; // el que ya se guardó para este camino (quizás en otra vuelta)
    if (row) o.receipt = row.id;
    if (!row) {
      if (all.some((x) => x.payload && x.payload.id === payload.id)) return false; // un recibo, una presentación
      row = await create('receipt', { text: sp.text, payload, parties: [q.from], q: q.id, o: o.id, cs: { s: countersign(key, sp.text, 'seeker') }, from: normAud(link.url) }); o.receipt = row.id;
      // su credencial, firmada por la otra instalación: se guarda acá y se le muestra solo a esa instalación (si la persona
      // presentada todavía no confirmó, llega después, con el estado del camino)
      if (typeof res.cred === 'string' && (await adoptCred(q, o, res.cred, link))) o.credIn = true;
    }
    await mergeTargetCs(o, res.receipt);
    await sendCountersig(o, link, row);
    return true;
  }
  async function adoptCred(q, o, text, link) {
    if (typeof text !== 'string' || text.length >= 4000 || isRemote(q.from) || q.behalf) return false;
    const pem = await peerKey(link); const cp = pem && verifyReceipt(pem, text); if (!cp || cp.type !== CRED_TYPE || cp.role !== 'seeker' || !credFresh(cp)) return false;
    const key = [await seekerKey(q.from, link.url), await agentKey(q.from)].find((k) => cp.holder === wpp.fingerprint(cp, k.pub)); if (!key) return false;
    if ((await gq(`SELECT 1 FROM items WHERE kind='cred' AND data->>'owner'=$1 AND (data->>'q')::int=$2 AND (data->>'o')::int=$3 LIMIT 1`, [q.from, q.id, o.id])).rows.length) return true; // ya estaba
    await create('cred', { owner: q.from, text, payload: cp, q: q.id, o: o.id, foreign: normAud(link.url) }); return true;
  }
  const sendCountersig = async (o, link, row) => { try { await fed(link, 'POST', `/quest/${o.remote.q}/countersign`, { o: o.remote.o, s: row.cs.s }); noticeDone(o, 'cs'); } catch (e) { noticeFailed(o, 'cs'); console.error('red de agentes: contrafirma', e.message); } };
  // La contrafirma de la persona presentada llega con el estado del camino: se suma si vale para este recibo (y la de
  // su propia clave reemplaza a la que hizo la instalación)
  async function mergeTargetCs(o, full) {
    if (!o.receipt || typeof full !== 'string' || full.length > 8000) return false; const sp = splitReceipt(full); if (!sp.t) return false;
    const t = sp.t.raw; let changed = false;
    await csSet(o.receipt, (row) => { if (sp.text !== row.text || (row.cs && row.cs.t === t)) return false; const c = countersigned(row.payload, withCountersigs(row.text, { t })); if (!c || !c.target || (row.cs && row.cs.t && !c.targetOwn)) return false; row.cs = { ...(row.cs || {}), t, ...(c.targetOwn ? { own: true } : {}) }; changed = true; return true; });
    return changed;
  }
  // foreign: la firmó otra instalación (de qué dirección): vale solo para mostrársela a esa
  const credsOf = async (node) => (await gq(`SELECT id, data FROM items WHERE kind='cred' AND data->>'owner'=$1 ORDER BY id DESC LIMIT 50`, [node])).rows.map((r) => ({ id: r.id, text: r.data.text, ...r.data.payload, ...(r.data.foreign ? { foreign: r.data.foreign } : {}) })).filter((c) => credFresh(c));
  // Lo que muestra quien pide, si eligió mostrarlo: a los de acá se les dice cuántas y de qué temas (la base ya sabe que
  // son suyas); a otra instalación viajan firmadas para ella.
  const shownBy = async (node) => { if (isRemote(node) || !(await prefs(node)).creds) return null; const s = shownOf((await credsOf(node)).filter((c) => !c.foreign)); return { ...s, own: s.n }; };
  // a otra instalación: primero las que firmó ella (son las que le abren los dos saltos), después las de acá
  // (cada una se muestra con la clave a la que está atada: la de su agente, o la suya para esa instalación)
  const presentTo = async (node, aud) => { const k = await agentKey(node); const mine = await seekerKey(node, aud); const to = normAud(aud); const all = (await credsOf(node)).filter((c) => !c.foreign || c.foreign === to); return [...all.filter((c) => c.foreign), ...all.filter((c) => !c.foreign)].slice(0, CRED_SHOW).map((c) => present(c.holder === wpp.fingerprint(c, mine.pub) ? mine : k, c.text, to)); };
  const seekerKey = async (node, aud) => derivedKey(await agentKey(node), aud);
  // La clave con la que firma otra instalación (se pide una vez por hora, como mucho)
  const peerKeys = new Map();
  async function peerKey(link) {
    const url = normAud(link.url); const hit = peerKeys.get(url); if (hit && Date.now() - hit.at < 3600e3) return hit.pem;
    let pem = null;
    try { const r = await call(url + '/api/public/receipts/key', { timeout: 5000 }); const j = await r.json(); if (r.ok && typeof j.key === 'string' && j.key.length < 600) { crypto.createPublicKey(j.key); pem = j.key; } } catch (_) { /* sin clave, sus credenciales no cuentan */ }
    peerKeys.set(url, { pem, at: Date.now() }); return pem;
  }
  // Las credenciales que llegan con un pedido de otra instalación: valen las que firmó esta o la del vínculo, mostradas
  // para esta dirección por su dueño.
  async function shownFrom(link, list) {
    if (!Array.isArray(list) || !list.length || !link.url) return null;
    const me = normAud(process.env.APP_ORIGIN || (await adminSetting('origin')) || ''); if (!me) return null;
    // own: las que firmó esta instalación. Las de la otra suman confianza de entrada, pero no alcanzan para saltear la
    // regla de quien recién empieza: si no, cualquier instalación se firmaría las suyas.
    const ours = (await receiptKey()).pub; const theirs = await peerKey(link); const seen = new Set(); const ok = []; const checkedOurs = new Set();
    for (const t of list.slice(0, CRED_SHOW)) { if (typeof t !== 'string' || t.length > 4000) continue; const mine = checkPresentation(ours, t, me); const p = mine || (theirs && checkPresentation(theirs, t, me)); if (p && !seen.has(p.id)) { seen.add(p.id); ok.push(p); if (mine) checkedOurs.add(p.id); } }
    return ok.length ? { ...shownOf(ok), own: ok.filter((p) => checkedOurs.has(p.id)).length } : null;
  }
  const receiptsOf = async (node) => (await rowsOf('receipt')).filter((r) => (r.parties || []).includes(node)).sort((a, b) => b.id - a.id).map((r) => { const text = withCountersigs(r.text, r.cs); const signed = countersigned(r.payload, text); return { id: r.id, ...r.payload, text, ...(signed ? { signed } : {}), ...(r.from ? { foreign: r.from } : {}) }; }); // foreign: lo firmó otra instalación (la de quien presentó)

  // --- lo que comparten los procesos: firmas ya vistas y cuentas por ventana de tiempo (tablas propias, fuera de items) ---
  let tablesP = null;
  const tables = () => tablesP || (tablesP = (async () => {
    for (let i = 0; i < 3; i++) {
      try { await gq(`CREATE TABLE IF NOT EXISTS fed_seen (id TEXT PRIMARY KEY, exp TIMESTAMPTZ NOT NULL); CREATE TABLE IF NOT EXISTS fed_rate (k TEXT NOT NULL, win BIGINT NOT NULL, n INT NOT NULL DEFAULT 0, exp TIMESTAMPTZ NOT NULL, PRIMARY KEY (k, win)); CREATE INDEX IF NOT EXISTS items_optout_v ON items((data->>'v')) WHERE kind='optout'`); return; }
      catch (e) { if (i === 2 || !['23505', '42P07'].includes(e.code)) throw e; } // otro proceso las estaba creando al mismo tiempo
    }
  })().catch((e) => { tablesP = null; throw e; }));
  // ¿es la primera vez que llega esta firma? Una fila por firma: entre dos procesos, gana uno solo
  // se compara como bytes: la misma firma escrita de otra forma (sin relleno, otro alfabeto) es la misma
  const firstSeen = async (sig) => { await tables(); const id = crypto.createHash('sha256').update(Buffer.from(String(sig), 'base64')).digest('hex'); return (await gq(`INSERT INTO fed_seen(id, exp) VALUES ($1, now() + make_interval(secs => $2)) ON CONFLICT (id) DO NOTHING RETURNING id`, [id, 2 * SIG_WINDOW_S])).rows.length === 1; };
  // suma n a la cuenta de k en la ventana actual (de winMs); → true si pasó el tope. La ventana va en la clave.
  async function rateHit(k, winMs, max, n = 1) { await tables(); const win = Math.floor(Date.now() / winMs); return (await gq(`INSERT INTO fed_rate(k, win, n, exp) VALUES ($1, $2, $3, now() + make_interval(secs => $4)) ON CONFLICT (k, win) DO UPDATE SET n = fed_rate.n + EXCLUDED.n RETURNING n`, [k + '|' + winMs, win, n, (2 * winMs) / 1000])).rows[0].n > max; }
  const pruneShared = async () => { await tables(); await gq(`DELETE FROM fed_seen WHERE exp < now()`); await gq(`DELETE FROM fed_rate WHERE exp < now()`); };

  // ---------- "no me propongan": el registro de esta instalación y la consulta a ciegas a otras (SPEC §5.11) ----------
  // Quien pidió que no lo propongan queda acá como el valor de una función con clave de sus teléfonos y mails: sin la
  // clave no se puede saber de quién es. Otra instalación vinculada que está por presentar a alguien pregunta a ciegas
  // (no dice a quién) y compara con lo que esta publica. Las entradas se suman desde un link de la persona o con su mail
  // confirmado, y se sacan solo con el mail confirmado: quien armó un link también lo tiene, y sacar no es restringir.
  const optoutKey = onceSetting('optoutKey', () => wpp.newOptoutKey());
  const keysOfContact = (c) => (c ? wpp.claimKeysOf({ phones: core.phonesOf(c), emails: core.emailsOf(c) }) : []);
  let optF = null; const optFn = async () => optF || (optF = wpp.optoutFn((await optoutKey()).priv));
  const optVals = async (keys) => { const f = await optFn(); return [...new Set(keys)].map(f); };
  async function optoutAdd(keys, by) {
    if (!keys || !keys.length) return 0; await tables(); const vs = await optVals(keys);
    return serial('optout', async () => { const have = new Set((await gq(`SELECT data->>'v' AS v FROM items WHERE kind='optout' AND data->>'v' = ANY($1)`, [vs])).rows.map((r) => r.v)); let n = 0; for (const v of vs) if (!have.has(v)) { await create('optout', { v, by: String(by || ''), at: new Date().toISOString() }); n++; } return n; });
  }
  async function optoutRemove(keys) { if (!keys || !keys.length) return 0; await tables(); return (await gq(`DELETE FROM items WHERE kind='optout' AND data->>'v' = ANY($1)`, [await optVals(keys)])).rowCount || 0; }
  const optedOutHere = async (keys) => { if (!keys || !keys.length) return false; await tables(); return (await gq(`SELECT 1 FROM items WHERE kind='optout' AND data->>'v' = ANY($1) LIMIT 1`, [await optVals(keys)])).rows.length > 0; };
  const OPTOUT_SET_MAX = 20000, OPTOUT_EVAL_DAY = 200, OPTOUT_SET_MS = 6 * 3600e3;
  // lo que se publica a las instalaciones vinculadas: la clave pública y el conjunto (nada que se pueda leer sin la clave)
  async function fedOptout(link) {
    if (link.guest) throw fail('No existe', 404); const k = await optoutKey(); await tables();
    const set = (await gq(`SELECT data->>'v' AS v FROM items WHERE kind='optout' ORDER BY id DESC LIMIT ${OPTOUT_SET_MAX}`)).rows.map((r) => r.v);
    return { key: k.pub, set, at: new Date().toISOString() };
  }
  // evaluar valores cegados: de a 10, con un tope por vínculo y por día (cada valor podría ser un teléfono adivinado)
  async function fedOptoutEval(link, b) {
    if (link.guest) throw fail('No existe', 404); const list = b && Array.isArray(b.b) ? b.b : null;
    if (!list || !list.length || list.length > wpp.OPTOUT_MAX) throw fail('Pedido inválido.');
    if (await rateHit('optout-eval:' + link.id, 864e5, OPTOUT_EVAL_DAY, list.length)) throw fail('Demasiadas consultas por hoy.', 429);
    return { s: wpp.optoutEval((await optoutKey()).priv, list) };
  }
  // lo que publicó cada instalación vinculada, por unas horas (si no se pudo leer, se vuelve a probar a la media hora)
  const optSets = new Map();
  async function remoteOptSet(l) {
    const url = normAud(l.url); const hit = optSets.get(url); if (hit && Date.now() < hit.until) return hit;
    let v = null;
    try { const r = await fed(l, 'GET', '/optout'); const key = wpp.optoutJwk(r && r.key); if (key && Array.isArray(r.set)) v = { key, set: new Set(r.set.filter((x) => typeof x === 'string' && x.length < 64).slice(0, OPTOUT_SET_MAX)) }; }
    catch (e) { console.error('red de agentes: no pude leer quiénes pidieron no ser propuestos en otra red:', e.message); }
    const out = { ...(v || { key: null, set: new Set() }), until: Date.now() + (v ? OPTOUT_SET_MS : 30 * 60e3) }; optSets.set(url, out); return out;
  }
  // ¿pidió en alguna instalación vinculada que no la propongan? Se pregunta solo cuando alguien está por presentarla, a
  // las que publican algo, y sin decir quién es. Si una no contesta, no frena la presentación (queda en el log).
  async function optedOutElsewhere(keys) {
    if (!keys || !keys.length) return false; const seen = new Set();
    const ls = (await links()).filter((l) => { if (l.status !== 'activo' || l.guest || !l.url) return false; const u = normAud(l.url); if (seen.has(u)) return false; seen.add(u); return true; });
    const hits = await Promise.all(ls.map(async (l) => {
      const card = await peerCard(l); if (!card || !supportsIn(card, 'optout-lookup')) return false;
      const s = await remoteOptSet(l); if (!s.key || !s.set.size) return false;
      const st = keys.slice(0, wpp.OPTOUT_MAX).map((x) => wpp.optoutBlind(s.key, x));
      try { const r = await fed(l, 'POST', '/optout/eval', { b: st.map((x) => x.b) }); const out = r && Array.isArray(r.s) ? r.s : []; return st.some((x, i) => { const v = wpp.optoutFinish(s.key, x, out[i]); return !!v && s.set.has(v); }); }
      catch (e) { console.error('red de agentes: consulta a ciegas', e.message); return false; }
    }));
    return hits.some(Boolean);
  }
  // ¿se la puede presentar? Lo de acá y lo de las instalaciones vinculadas. Si no, queda marcada para no volver a ofrecerla.
  async function optoutGate(uid, contactId) {
    const c = await runAs(uid, async () => (await pool.query(`SELECT data FROM items WHERE id=$1 AND kind='contact'`, [+contactId])).rows[0]?.data); const keys = keysOfContact(c);
    if (!(await optedOutHere(keys)) && !(await optedOutElsewhere(keys))) return true;
    await runAs(uid, () => pool.query(`UPDATE items SET data = data || '{"noOffer": true, "noOfferBy": "pedido propio"}'::jsonb, updated_at = now() WHERE id=$1 AND kind='contact'`, [+contactId]));
    return false;
  }
  // Una vez por día: los contactos cargados después de que la persona lo pidió también quedan sin ofrecer
  async function applyOptouts() {
    await tables(); const reg = new Set((await gq(`SELECT data->>'v' AS v FROM items WHERE kind='optout'`)).rows.map((r) => r.v)); if (!reg.size) return 0;
    const f = await optFn(); let n = 0; // el registro se lee una vez y los valores se calculan acá: una consulta, no una por contacto
    for (const uid of [0, ...(await allUsers()).filter((u) => u.status === 'active').map((u) => u.id)]) await runAs(uid, async () => {
      const { rows } = await pool.query(`SELECT id, data FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt') AND NOT (data ? 'noOffer')`);
      for (const r of rows) if (keysOfContact(r.data).some((x) => reg.has(f(x)))) { await pool.query(`UPDATE items SET data = data || '{"noOffer": true, "noOfferBy": "pedido propio"}'::jsonb, updated_at = now() WHERE id=$1 AND kind='contact'`, [r.id]); n++; }
    }).catch((e) => console.error('red de agentes: no me propongan', uid, e.message));
    return n;
  }

  // --- lo común a todas las redes ---
  const rowsOf = async (kind) => (await gq(`SELECT id, data, created_at FROM items WHERE kind=$1 ORDER BY id`, [kind])).rows.map((r) => ({ id: r.id, ...r.data }));
  const save = async (kind, id, { id: _i, ...data }) => { await gq(`UPDATE items SET data=$2, updated_at=now() WHERE id=$1 AND kind=$3`, [id, data, kind]); if (kind === 'quest' && isRemote(data.from) && data.pid != null) schedulePoke(id); };
  const create = async (kind, data) => ({ id: (await gq(`INSERT INTO items(kind,data) VALUES ($1,$2) RETURNING id`, [kind, data])).rows[0].id, ...data });
  const quests = () => rowsOf('quest');
  const links = () => rowsOf('fedlink');
  async function ledger() { const m = new Map(); (await rowsOf('trust')).forEach((r) => m.set(r.a + '>' + r.b, r)); return m; }
  // a anota algo sobre b (y, si hay tema, también en ese tema)
  async function bump(L, a, b, field, topic = '') {
    const row = await rowFor(L, a, b);
    note(row, field);
    if (topic) { row.topics = row.topics || {}; row.topics[topic] = note({ ...emptyStats(), ...(row.topics[topic] || {}) }, field); }
    await save('trust', row.id, row);
  }
  // La fila de a sobre b (se crea si no está). Si b es de otra instalación, la fila guarda de cuál (bAt): sigue diciendo
  // de dónde era aunque el vínculo se corte, y con eso arranca un nodo nuevo de allá (originPrior).
  async function rowFor(L, a, b) {
    const k = a + '>' + b; let row = L.get(k); const at = isRemote(b) ? await originOfNode(b) : null;
    if (!row) { row = await create('trust', { a, b, ...emptyStats(), topics: {}, ...(at ? { bAt: at } : {}) }); L.set(k, row); }
    else if (at && !row.bAt) row.bAt = at;
    return row;
  }
  const originOfNode = async (n) => { const id = +String(n).slice(1).split('~')[0]; const l = (await links()).find((x) => x.id === id); return l && l.url ? normAud(l.url) : null; };
  const originIn = (n, P) => { const l = P && P.get(String(n).split('~')[0])?.link; return l && l.url ? normAud(l.url) : null; };
  // La opinión de quien buscó (a) sobre quien abrió el camino (b) por esta presentación: se lleva a lo que vale ahora
  // (evidenceOf) restando lo que ya se había sumado (o.ev). Cada presentación cuenta una vez, con su peso, aunque lo que
  // dicen quien buscó y la persona presentada llegue en cualquier orden. Las presentaciones de antes (sin o.ev) ya habían
  // sumado entero lo que dijo quien buscó.
  async function credit(L, a, b, o, topic = '') {
    const want = evidenceOf(o); const k = a + '>' + b; const zero = { fruit: 0, nofruit: 0 };
    const had = (o.ev && o.ev[k]) || (!o.ev && o.outcomeAt ? { fruit: o.state === 'fruto' ? 1 : 0, nofruit: o.state === 'sin_fruto' ? 1 : 0 } : zero);
    o.ev = { ...(o.ev || {}), [k]: want }; const df = want.fruit - had.fruit, dn = want.nofruit - had.nofruit; if (!df && !dn) return;
    const row = await rowFor(L, a, b);
    const apply = (st) => { noteW(st, 'fruit', df); noteW(st, 'nofruit', dn); for (const f of ['fruit', 'nofruit']) { if (!had[f] && want[f]) st[f] = (st[f] || 0) + 1; else if (had[f] && !want[f]) st[f] = Math.max(0, (st[f] || 0) - 1); } return st; };
    apply(row); if (topic) { row.topics = row.topics || {}; row.topics[topic] = apply({ ...emptyStats(), ...(row.topics[topic] || {}) }); }
    await save('trust', row.id, row);
  }
  // La persona presentada confirmó que le sirvió: es lo que después abre el camino de a tres (knownTo)
  async function bumpConf(L, a, b) { const row = await rowFor(L, a, b); row.conf = (row.conf || 0) + 1; await save('trust', row.id, row); }
  // En una comunidad del otro lado, cada persona que pide (por la clave con la que firma) tiene además su propia fila: un
  // pedido basura de una baja la confianza en ella sin arrastrar a todas. Solo baja: nunca vale más que la comunidad.
  const seekerNodeOf = (asker, key, P) => (isRemote(asker) && key && P.get(asker)?.link?.peerComm ? asker + '~' + crypto.createHash('sha256').update(String(key)).digest('base64url').slice(0, 16) : '');
  // vig: si su vigencia puede cambiar lo que ven otros (quien administra siempre; un invitado, si lo aceptó)
  const people = async () => { const m = new Map([['u0', { name: await hostName(), active: true, vig: true }]]); (await allUsers()).forEach((u) => m.set(U(u.id), { name: u.name, active: u.status === 'active', vig: u.vig === true, community: u.community === true, hosted: u.hosted === true, comms: (u.comms || []).map(Number), friends: (u.friends || []).map(Number) })); (await links()).forEach((l) => m.set('r' + l.id, { name: l.name || 'Otra red', active: l.status === 'activo', link: l })); return m; };
  // self: lo que cada uno cuenta de sí (en qué puede ayudar). Lo escribe la persona, está apagado hasta que lo prende y
  // nunca mira sus contactos: sirve para que le llegue lo que la busca a ella.
  const PREF_KEYS = ['agentSelf', 'agentMode', 'agentHops', 'agentSales', 'agentJobs', 'agentFunding', 'agentCreds'];
  const prefs = (node) => runAs(uidOf(node), async () => { const s = await d.getSettings(PREF_KEYS); const sf = s.agentSelf || {}; return { mode: s.agentMode || 'ask', hops: s.agentHops !== false, sales: !!s.agentSales, jobs: s.agentJobs !== false, funding: s.agentFunding !== false, creds: !!s.agentCreds, self: { on: !!sf.on, text: String(sf.text || '') } }; }); // una sola consulta por persona
  // Con quién habla el agente de cada uno: quien administra con todos sus invitados (y al revés), más sus vínculos con otras redes.
  // En una comunidad (los que se sumaron con su link) los agentes de todos se hablan entre sí, desde el primer minuto.
  function peersOf(node, P) {
    if (isRemote(node)) return [];
    // hosted: su cuenta nació en una comunidad creada por un miembro; no es invitado de quien administra, así que sus
    // agentes no se hablan. Las comunidades que crean los miembros (comms): se hablan los agentes de quienes comparten una.
    const uid = uidOf(node); const me = P.get(node) || {};
    const out = uid === 0 ? [...P.keys()].filter((k) => k[0] === 'u' && k !== 'u0' && P.get(k).active && !P.get(k).hosted) : me.hosted ? [] : ['u0'];
    if (uid !== 0 && me.community && !me.hosted) P.forEach((v, k) => { if (k[0] === 'u' && k !== 'u0' && k !== node && v.active && v.community && !v.hosted) out.push(k); });
    const mine = new Set(me.comms || []);
    if (uid !== 0 && mine.size) P.forEach((v, k) => { if (k[0] === 'u' && k !== 'u0' && k !== node && v.active && !out.includes(k) && (v.comms || []).some((c) => mine.has(c))) out.push(k); });
    // gente de confianza: a quien invitaste, o quien te invitó, uno por uno
    (me.friends || []).forEach((f) => { const k = U(f); if (f && k !== node && P.get(k)?.active && !out.includes(k)) out.push(k); });
    // sus vínculos con otras redes, y los de las comunidades de las que es parte (los conectó quien las organiza). Por una puerta entran pedidos, no salen
    P.forEach((v, k) => { if (k[0] === 'r' && v.active && !v.link.guest && (v.link.comm != null ? !!P.get(U(v.link.owner))?.active && inComm(node, v.link.comm, P) : +v.link.owner === uid)) out.push(k); }); // el de una comunidad vale mientras quien la conectó siga con su cuenta activa (es quien puede cortarlo)
    return out;
  }
  const notify = (node, payload) => { if (!isRemote(node)) runAs(uidOf(node), () => pushAll({ url: '/#/agentes', ...payload })).catch(() => {}); };
  // Avisarle a alguien que tiene algo para decidir, con los botones para hacerlo ahí mismo. Si no tiene avisos
  // activados, le llega el link por mail (si el servidor manda mails).
  async function askDecision(node, q, o, k) {
    if (isRemote(node)) return; const uid = uidOf(node);
    try {
      const P = await people(); const askerName = q.behalf || P.get(q.from)?.name || 'Alguien'; const first = (n) => String(n || '').split(/\s+/)[0];
      const voucher = (o.via || []).length ? P.get(o.via[0])?.name || '' : '';
      const tok = signDecision(await noiseSecret(), { u: uid, q: q.id, o: o.id, k }); const need = q.need.slice(0, 90); let p;
      if (k === 'pre' && o.blind) {
        const sent = await runAs(uid, () => pushAll({ title: tx('¿Conocés a alguien?'), body: tx('{0} busca: {1}. Nadie de tu red encaja con lo que tenés anotado: si conocés a alguien, elegilo.', voucher ? tx('Un contacto de {0}', voucher) : askerName, need), url: '/#/agentes', tag: `pro-${q.id}-${o.id}` }));
        if (!sent && d.mailDecision) await d.mailDecision(uid, { title: tx('¿Conocés a alguien?'), body: tx('{0} busca: {1}. Nadie de tu red encaja con lo que tenés anotado: si conocés a alguien, elegilo.', askerName, need) }, '/#/agentes').catch((e) => console.error('red de agentes: mail', e.message));
        return;
      }
      if (k === 'pre' && o.self) {
        p = { title: tx('Alguien busca a alguien como vos'), body: tx('{0} busca: {1}. Encaja con lo que contaste de vos. ¿Querés que sepa que podés ayudar?', askerName, need), actions: [{ action: 'yes', title: tx('Puedo ayudar') }, { action: 'no', title: tx('Ahora no') }] };
      } else if (k === 'hold' && o.self) {
        p = { title: tx('{0} te eligió', askerName), body: tx('Para: {0}. ¿Le pasamos tu nombre y tu mail para que te escriba?', need), actions: [{ action: 'yes', title: tx('Pasale mi mail') }, { action: 'no', title: tx('Ahora no') }] };
      } else if (k === 'pre') {
        const n = (o.cands || []).length;
        p = { title: tx('Tu agente necesita tu OK'), body: n === 1 ? tx('{0} busca: {1}. Encaja 1 persona de tu red. ¿Le decís que hay un camino?', voucher ? tx('Un contacto de {0}', voucher) : askerName, need) : tx('{0} busca: {1}. Encajan {2} personas de tu red. ¿Le decís que hay un camino?', voucher ? tx('Un contacto de {0}', voucher) : askerName, need, n),
          actions: [{ action: 'yes', title: tx('Hay camino') }, { action: 'no', title: tx('Ahora no') }] };
      } else if (k === 'vouch') {
        p = { title: tx('{0} quiere llegar a alguien por vos', askerName), body: tx('Para llegar a: {0}', need), actions: [{ action: 'yes', title: tx('Responder por {0}', first(askerName)) }, { action: 'no', title: tx('Prefiero no') }] };
      } else {
        const cards = await candidateCards(uid, o.cands || []);
        p = { title: voucher ? tx('{0} responde por {1}', voucher, askerName) : tx('{0} te pide una presentación', askerName), body: cards.length ? tx('{0} · Encaja: {1} · tenés 48 horas', need, cards.slice(0, 3).map((c) => c.name).join(', ')) : tx('{0} · tenés 48 horas', need),
          actions: cards.length ? [{ action: 'yes', title: tx('Presentar a {0}', first(cards[0].name)) }, { action: 'no', title: tx('No encaja') }] : [] };
      }
      const path = '/ok/' + tok;
      const sent = await runAs(uid, () => pushAll({ ...p, url: path, tag: `pro-${q.id}-${o.id}`, decide: tok }));
      if (!sent && d.mailDecision) await d.mailDecision(uid, p, path).catch((e) => console.error('red de agentes: mail', e.message));
    } catch (e) { console.error('red de agentes: aviso', e.message); }
  }

  // --- la red de cada uno, vista por su propio agente ---
  // El contacto que representa a otro nodo dentro de la red de `uid` (o null)
  // La red de cada uno, tal como la usa su agente, guardada en memoria mientras no cambie: sus contactos, sus encuentros
  // y con eso la vigencia de cada vínculo. En una comunidad, una búsqueda le pregunta al agente de cada miembro; sin esto
  // había que leer la red entera de cada uno, cada vez. Para saber si cambió alcanza una consulta liviana (cuántas filas
  // y cuándo fue el último cambio), una vez por operación (una búsqueda, abrir la pantalla): dentro de la misma, no se
  // vuelve a preguntar.
  const nets = new Map(); const NET_MAX = 300;
  const scope = new AsyncLocalStorage(); // las redes que ya se comprobaron en esta operación
  const scoped = (fn) => (scope.getStore() ? fn() : scope.run(new Set(), fn));
  const netOf = (uid) => runAs(uid, async () => {
    const hit = nets.get(uid); const seen = scope.getStore(); if (hit && seen && seen.has(uid)) return hit;
    const v = (await pool.query(`SELECT count(*)::int AS n, max(updated_at) AS t FROM items WHERE kind IN ('contact','interaction')`)).rows[0];
    const cads = await getSetting('cadences'); const today = localDate(); const key = [v.n, v.t ? +new Date(v.t) : 0, JSON.stringify(cads || null), today].join('|');
    if (seen) seen.add(uid);
    if (hit && hit.key === key) { nets.delete(uid); nets.set(uid, hit); return hit; }
    const cs = (await pool.query(`SELECT id, data FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt') ORDER BY id`)).rows.map((r) => ({ id: r.id, ...r.data }));
    const m = meetings((await pool.query(`SELECT data->>'date' AS date, data->'contactIds' AS "contactIds" FROM items WHERE kind='interaction'`)).rows);
    const net = { key, cs, m, vig: (c) => core.vigencia(c, { today, last: m.last.get(c.id), cadence: core.cadenceOf(c, cads) }) };
    nets.set(uid, net); if (nets.size > NET_MAX) nets.delete(nets.keys().next().value); // el que hace más que no se usa
    return net;
  });
  // El contacto que representa a otro nodo dentro de la red de `uid` (o null)
  const peerContact = (net, uid, node, P) => {
    const first = (f) => (net.cs.find(f) || {}).id || null;
    if (isRemote(node)) { const l = P.get(node)?.link; return (l && +l.owner === uid && l.contactId && first((c) => c.id === +l.contactId)) || first((c) => c.peerNode === node); }
    const other = uidOf(node);
    return uid === 0 ? first((c) => +c.memberId === other) : other === 0 ? first((c) => c.host === true) : first((c) => c.peerNode === node);
  };
  const contactFor = async (uid, node, P) => peerContact(await netOf(uid), uid, node, P);
  // Cuántos encuentros registró `uid` con ese nodo: la historia que ya traen cuenta desde el primer día
  async function historyWith(uid, node, P) { const net = await netOf(uid); const cid = peerContact(net, uid, node, P); return cid ? net.m.n.get(cid) || 0 : 0; }
  // Qué tan cerca tiene `uid` a ese nodo en su agenda (1 a 5; 0 si no lo tiene). La agenda importada arranca en Conocido (2):
  // Colega (3) o más es algo que el dueño eligió, y nadie puede cambiar cómo lo anotó otro.
  async function closenessOf(uid, node, P) { const net = await netOf(uid); const cid = peerContact(net, uid, node, P); const c = cid && net.cs.find((x) => x.id === cid); return c ? +c.closeness || 2 : 0; }
  // Lo que suman las credenciales de quien pide (ctx.shown): las de esta instalación enteras; las de la del vínculo, según
  // cuánto confía este nodo en ese vínculo (credBonusOf). Solo sobre quien pide.
  const priorIn = async (a, b, ctx) => {
    const base = await priorOf(a, b, ctx.P, ctx.L); if (b !== ctx.asker || !ctx.shown) return base;
    const own = +ctx.shown.own || 0, peer = Math.max(0, (+ctx.shown.n || 0) - own); const t = peer ? trustOf(ctx.L.get(a + '>' + b), { prior: base }) : 0;
    return Math.min(0.9, base + credBonusOf({ own, peer }, t));
  };
  // El punto de partida de a sobre b: los encuentros que a registró con b y, si b es de otra instalación, lo que a ya vio
  // de esa instalación (originPrior: solo puede bajar).
  const priorOf = async (aNode, bNode, P, L) => {
    const base = isRemote(aNode) ? 0.6 : 0.6 + Math.min(0.2, 0.05 * (await historyWith(uidOf(aNode), bNode, P)));
    if (isRemote(aNode) || !isRemote(bNode) || !L) return base;
    const at = originIn(bNode, P); if (!at) return base; const own = String(bNode).split('~')[0];
    const rows = [...L.values()].filter((r) => r.a === aNode && r.b !== bNode && String(r.b).split('~')[0] !== own && (r.bAt || originIn(r.b, P)) === at);
    return rows.length ? Math.min(base, originPrior(rows, base)) : base;
  };
  // Dentro de runAs(uid): los encuentros de esa red y, con ellos, la vigencia de cada contacto
  const metIn = async () => meetings((await pool.query(`SELECT data->>'date' AS date, data->'contactIds' AS "contactIds" FROM items WHERE kind='interaction'`)).rows);
  const vigIn = async (m) => { const today = localDate(); const cads = await getSetting('cadences'); return (c) => core.vigencia(c, { today, last: m.last.get(c.id), cadence: core.cadenceOf(c, cads) }); };
  // Quiénes de la red de `uid` encajan con el pedido. probe: el pedido nombra a alguien (no se contesta).
  // No se mira a quién tiene ya quien busca: dejar afuera a esa gente permitía averiguar si alguien está en una red
  // (se agregaba a la persona a los contactos propios y se miraba si el camino desaparecía).
  async function candidates(uid, need, skip = []) {
    const net = await netOf(uid);
    return runAs(uid, async () => {
      const { cs, m, vig } = net;
      const keys = placeKeysOf(cs);
      if (identifies(need) || namesSomeone(need, cs) || pinpoints(need, cs)) return { probe: true, list: [], blank: 0, keys };
      const ok = cs.filter((c) => eligible(c, m.n.get(c.id) || 0) && !skip.includes(c.id));
      let hace = []; try { hace = core.whoDoes(need, ok, { places: [...new Set(ok.flatMap((c) => [c.city, c.country]).filter(Boolean))] }).hace; } catch (_) { /* pedido raro: no hay nadie */ }
      const by = new Map(ok.map((c) => [c.id, c]));
      // primero a quien el dueño tiene más cerca y con el vínculo más al día
      const list = hace.map((x) => by.get(+x.id)).filter(Boolean).map((c) => ({ id: c.id, cl: c.closeness || 2, topic: topicOf(c), v: vig(c) }));
      // para "¿conocés a alguien?": cuántos no dicen qué hacen, y si lo que encaja ya lo tiene quien busca (entonces el
      // dato sí estaba: no hay que preguntarle a nadie)
      const blank = cs.filter((c) => blankProfile(c) && !skip.includes(c.id)).length;
      return { probe: false, list: rankCands(list).slice(0, 6), blank, keys };
    });
  }
  // Los candidatos de una oferta, con nombre: solo para el dueño de esa red. En el orden del agente, y con un aviso si el
  // vínculo se enfrió o sus datos pueden estar viejos (para que no presente a alguien sin saberlo).
  const candidateCards = (uid, ids) => runAs(uid, async () => {
    const rows = (await pool.query(`SELECT id, data FROM items WHERE kind='contact' AND id = ANY($1) AND NOT (data ? 'deletedAt')`, [ids.map(Number)])).rows.filter((r) => !r.data.private && !r.data.noOffer);
    const vig = await vigIn(await metIn()); const at = (id) => ids.map(Number).indexOf(id);
    return rows.sort((a, b) => at(a.id) - at(b.id)).map((r) => ({ id: r.id, name: r.data.name, what: [core.jobsOf(r.data).map((x) => [x.role, x.name].filter(Boolean).join(' · '))[0], core.placeOf(r.data)].filter(Boolean).join(' · '), cl: r.data.closeness || 2, note: staleNote(vig({ id: r.id, ...r.data })) }));
  });

  // --- preguntarle al agente de alguien de esta instalación ---
  async function ask(holder, asker, need, tks, via, ctx) {
    const pf = await prefs(holder); if (pf.mode === 'off') return null;
    if (!accepts(pf, ctx.brief || briefOf(need))) return null; // lo que este dueño no quiere recibir no le llega (ni a él ni a quien pide)
    const since = Date.now() - 30 * 864e5; const logs = ctx.logs.filter((l) => l.from === asker && l.to === holder && Date.parse(l.at) > since);
    // ctx.standing: es la vuelta diaria de una búsqueda en pie. Es el mismo pedido de antes: no gasta otra consulta ni se
    // anota de nuevo, y un "no" de ayer no vale para hoy (la red pudo cambiar). El ruido sí es el mismo mientras encuentre a la misma gente: si calló, calla.
    const st = !!ctx.standing;
    if (!st && logs.length >= PAIR_CAP) return null;
    const skip = []; for (const n of [asker, ...via]) { const c = await contactFor(uidOf(holder), n, ctx.P); if (c) skip.push(c); }
    const net = await candidates(uidOf(holder), need, skip);
    // el mismo pedido de antes: parecido y con los mismos lugares y empresas (los de esta red)
    const dup = st ? null : logs.find((l) => sameNeed(l.tokens, tks, net.keys));
    if (dup && !dup.answer) return null; // ya se le dijo que no a algo casi igual: insistir con variaciones no cambia la respuesta
    let answer = !net.probe && net.list.length > 0;
    if (answer && !dup && noisy(await noiseSecret(), noiseKey(holder, net.list), NOISE)) answer = false;
    if (!st) ctx.logs.push(await create('questlog', { from: asker, to: holder, tokens: tks, answer, at: new Date().toISOString() }));
    // Nadie encaja con lo anotado, pero casi toda la red es nombre y teléfono: el dato no está, la memoria del dueño sí.
    // Solo para quien le pide directo (no a dos saltos ni en nombre de otro), de gente por la que responde, pocas veces por
    // semana y por pedido, y nunca dos veces por el mismo pedido (queda anotado como "no"). Quien busca no se entera de
    // nada salvo que el dueño elija a alguien.
    if (!answer && !net.probe && !net.list.length && !dup && !st && !via.length && !ctx.behalf && net.blank >= BLIND_BLANKS) {
      const week = Date.now() - 7 * 864e5;
      const recent = (ctx.Q || []).filter((q) => Date.parse(q.at) > week).reduce((n, q) => n + (q.offers || []).filter((o) => o.blind && o.holder === holder).length, 0);
      // la confianza se mira antes: el cupo por pedido se revisa y se toma en el mismo paso (se pregunta a varios a la vez)
      const trusted = recent < BLIND_WEEK && trustOf(ctx.L.get(holder + '>' + asker), { prior: await priorIn(holder, asker, ctx) }) >= FORWARD_MIN;
      if (trusted && (ctx.blinds || 0) < BLIND_PER_QUEST) {
        ctx.blinds = (ctx.blinds || 0) + 1;
        return { holder, via, strength: 'conocido', cands: [], topic: '', state: 'preguntando', blind: true, deadline: new Date(Date.now() + ASK_MS).toISOString() };
      }
    }
    if (!answer) return null;
    // en quién confía el dueño: en quien pregunta o, a dos saltos, en quien se lo pasa (y ese en quien pregunta)
    const near = via.length ? via[via.length - 1] : asker;
    const topic = topicOfNeed(need, net.list.map((x) => x.topic)); const row = ctx.L.get(holder + '>' + near);
    let t = trustOf(row, { prior: await priorIn(holder, near, ctx), topic });
    if (ctx.seekerNode && near === asker) { const sr = ctx.L.get(holder + '>' + ctx.seekerNode); if (sr) t = Math.min(t, trustOf(sr, { prior: t, topic })); }
    // a dos saltos: lo que quien lo pasa piensa de quien busca es suyo y no se lee (I5); que lo haya pasado ya es su palabra
    if (via.length) t *= HOP * LINK_PRIOR;
    // sin preguntar solo contesta si: confía, encajan varios (un pedido que apunta a una sola persona lo decide el dueño) y,
    // si quien pide es de otra red o llega por una puerta, ya hubo al menos una presentación hecha con esa persona
    const earned = !isRemote(near) || (!!row && row.kept + row.fruit > 0);
    const auto = pf.mode === 'auto' && t >= AUTO_MIN && earned && net.list.length >= AUTO_K && autoOk(net.list); const now = Date.now(); const strength = strengthOf(net.list, !!ctx.P.get(holder)?.vig);
    return { _rank: t * (strength === 'cercano' ? 1.25 : 1) * (1 + 0.05 * Math.min(4, net.list.length - 1)), holder, via, strength, cands: net.list.map((x) => x.id), topic, state: auto ? 'disponible' : 'preguntando', ...(auto ? { availUntil: new Date(now + AVAIL_MS).toISOString() } : { deadline: new Date(now + ASK_MS).toISOString(), asked: 'pre' }) };
  }
  // ¿Al dueño de la oferta le queda alguien para presentar? (pudo volverse privado, "no ofrecer" o borrarse)
  const hasCands = async (o) => !!o.self || isRemote(o.holder) || (await candidateCards(uidOf(o.holder), o.cands || [])).length > 0;
  // ¿Todavía no hizo nada con nadie? Solo para avisarle en pantalla: a dos saltos lo decide cada quien lo pasa (knownTo).
  async function newcomer(node, ctx) {
    for (const r of ctx.L.values()) if ((r.a === node && r.kept + r.fruit > 0) || (r.b === node && r.kept + r.fruit > 0)) return false;
    if (isRemote(node)) return true;
    for (const p of peersOf(node, ctx.P)) if (!isRemote(p) && ((await closenessOf(uidOf(p), node, ctx.P)) >= VOUCH_CLOSE || (await historyWith(uidOf(p), node, ctx.P)) >= 3)) return false;
    return true;
  }
  async function quotaOf(node, Q) {
    const month = localDate().slice(0, 7); // el mes de acá (en UTC empezaba a las 21 h del último día en Buenos Aires)
    const helped = helpedOf(Q, node);
    const monthOf = (q) => { const t = new Date(q.at); return (isNaN(t) ? String(q.date || '') : localDate(t)).slice(0, 7); };
    return { used: Q.filter((q) => q.from === node && monthOf(q) === month).length, max: quotaMax(helped) };
  }

  // A quiénes se les pregunta por un pedido, y qué caminos vuelven: la gente de quien busca, un salto más por quienes
  // responden por él, y quienes contaron de sí algo que encaja. Lo usan la búsqueda nueva y la vuelta diaria de una
  // búsqueda en pie (ctx.standing: solo los de esta instalación; a las otras redes no se les vuelve a preguntar).
  async function fanOut(asker, need, tks, opts, ctx, cleared = false) { // cleared: mostró una credencial firmada acá
    const maxHop = Math.min(2, opts.maxHop || 2);
    const askerName = opts.behalf || ctx.P.get(asker)?.name || '';
    // Las otras redes se consultan todas a la vez (cada una puede tardar hasta 8 s): mientras, se sigue con las de acá.
    // slots guarda el orden de las respuestas, así los caminos quedan en el mismo orden que si se preguntara de a una.
    const slots = [];
    const remoteAsk = async (node, via, hop) => {
      const l = ctx.P.get(node).link;
      try {
        // quien busca firma su pedido para esa red; el de alguien de otra red sigue viaje con la firma con la que llegó.
        // Por un vínculo de comunidad no pide "la persona del otro lado": siempre va el nombre de quien busca.
        // El nombre viaja cuando quien pide no es "la persona del vínculo" (pasa por alguien, o es de una comunidad). Si la
        // otra red sabe recibirlo después (late-name), ahora va solo su huella, y el nombre llega cuando se elige el camino.
        const own = !isRemote(asker) && !opts.behalf && !!askerName; const named = !!(via.length || opts.behalf || l.comm != null);
        const hidden = isRemote(asker) && !!opts.anon; // lo pasamos nosotros, y a nosotros tampoco nos dijeron el nombre
        const late = (own && named) || hidden ? supportsIn(await peerCard(l), 'late-name') : false;
        if (hidden && !late) return null; // sin nombre no se le puede pedir a una red que lo espera con el pedido
        const salt = own && late ? b64u(crypto.randomBytes(16)) : '';
        // a una instalación de 0.7 (no lista `jose`) el pedido firmado le va como objeto, que es lo que sabe leer
        const signer = supportsIn(await peerCard(l), 'jose') ? signAsk : wpp.legacy.signAsk;
        const seeker = own ? signer(await seekerKey(asker, l.url), { need, name: askerName, aud: l.url, ...(salt ? { salt } : {}) }) : (opts.seeker && (opts.seeker.raw || opts.seeker)) || null;
        const r = await fed(l, 'POST', '/ask', { idem: crypto.randomBytes(12).toString('base64url'), need, hop, behalf: named && !late ? askerName : '', brief: supportsIn(await peerCard(l), 'neutral-wire') ? wpp.briefToWire(ctx.brief) : ctx.brief, ...(seeker ? { seeker } : {}), ...(ctx.shown && !via.length && !opts.behalf && !isRemote(asker) ? { creds: await presentTo(asker, l.url) } : {}) }); if (r && Number.isInteger(r.qid)) return { remote: { node, via, qid: r.qid, ...(salt ? { salt, name: askerName } : {}) }, offers: (Array.isArray(r.offers) ? r.offers : []).filter(remoteOk).slice(0, REMOTE_OFFERS).map((ro) => fromRemote(node, via, r.qid, ro)) };
      } catch (e) { console.error('red de agentes: otra red no contestó:', e.message); }
      return null;
    };
    const local = (o) => { if (o) slots.push({ offers: [o] }); };
    const direct = new Set(opts.peers || peersOf(asker, ctx.P)); // a quien ya se le pregunta directo no se le vuelve a preguntar por otro
    // a los de esta instalación se les pregunta de a varios a la vez (en una comunidad son muchos); el orden de los caminos no cambia
    await noiseSecret(); const first = new Map(); const locals = [...direct].filter((p) => !isRemote(p)); let k = 0;
    await Promise.all(Array.from({ length: Math.min(ASK_PARALLEL, locals.length) }, async () => { while (k < locals.length) { const p = locals[k++]; first.set(p, await ask(p, asker, need, tks, [], ctx)); } }));
    for (const p of direct) {
      if (isRemote(p)) { if (!ctx.standing) slots.push(remoteAsk(p, [], 1)); continue; }
      local(first.get(p));
      if (maxHop < 2) continue;
      const pf = await prefs(p); if (pf.mode === 'off' || !pf.hops) continue;
      // a dos saltos solo por quien puede dar fe: lo decide cada quien lo pasa, con lo que vio, no la instalación entera
      if (!cleared && !knownTo(ctx.L, asker, p) && !(!isRemote(asker) && ((await closenessOf(uidOf(p), asker, ctx.P)) >= VOUCH_CLOSE || (await historyWith(uidOf(p), asker, ctx.P)) >= 3))) continue;
      if (trustOf(ctx.L.get(p + '>' + asker), { prior: await priorIn(p, asker, ctx) }) < FORWARD_MIN) continue; // solo pasa pedidos de gente por la que responde
      for (const q of peersOf(p, ctx.P)) {
        if (q === asker || direct.has(q)) continue;
        // por el vínculo de una comunidad piden solo sus miembros: nadie de afuera llega a la otra comunidad pasando por uno
        if (isRemote(q)) { if (!ctx.standing && ctx.P.get(q).link.comm == null) slots.push(remoteAsk(q, [p], 2)); } else local(await ask(q, asker, need, tks, [p], ctx));
      }
    }
    // lo que busca encaja con alguien mismo (con lo que contó de sí, si lo prendió): se le pregunta antes de decir nada
    const selfs = [];
    if (!isRemote(asker)) for (const p of locals) {
      const pf = await prefs(p); if (pf.mode === 'off' || !pf.self.on || pf.self.text.trim().length < 3 || !accepts(pf, ctx.brief || briefOf(need))) continue;
      let hit = false; try { hit = core.whoDoes(need, [{ id: 1, name: '·', canHelp: pf.self.text, closeness: 3 }], {}).hace.length > 0; } catch (_) { /* pedido raro */ }
      if (!hit) continue;
      const t = trustOf(ctx.L.get(asker + '>' + p), { prior: await priorOf(asker, p, ctx.P, ctx.L) });
      selfs.push({ _rank: t, holder: p, via: [], self: true, cands: [], strength: 'cercano', topic: core.norm(pf.self.text).slice(0, 40), state: 'preguntando', asked: 'pre', deadline: new Date(Date.now() + ASK_MS).toISOString() });
    }
    const answers = (await Promise.all(slots)).filter(Boolean);
    let offers = [...answers.flatMap((a) => a.offers), ...selfs.sort((a, b) => b._rank - a._rank).slice(0, SELF_MAX)];
    // solo los MAX_ASK de acá con más chance (confianza, cercanía, cuántos encajan): al resto no le llega nada
    const keep = new Set(offers.filter((o) => !o.remote && !o.self).map((o, i) => [o, i]).sort((a, b) => (b[0]._rank || 0) - (a[0]._rank || 0) || a[1] - b[1]).slice(0, MAX_ASK).map((x) => x[0]));
    offers = offers.filter((o) => o.remote || o.self || keep.has(o)).map(({ _rank, ...o }) => o); const remotes = answers.filter((a) => a.remote).map((a) => a.remote);
    return { offers, remotes };
  }
  // --- una búsqueda nueva ---
  // opts.behalf: nombre de la persona real cuando el pedido llega de otra instalación en nombre de alguien;
  // opts.maxHop: hasta cuántos saltos; opts.peers: a quién preguntarle (por defecto, la gente de quien busca)
  async function createQuest(asker, need0, opts = {}) {
    const need = normNeed(need0); const tks = toks(need);
    if (need.length < 8 || !tks.length) throw fail('Contá un poco más qué estás buscando.');
    // la memoria de pedidos: solo los de quien busca, del último mes (es lo único que mira ask)
    const brief = briefOf(need, opts.brief);
    const Q = await quests(); const ctx = { brief, P: await people(), L: await ledger(), logs: (await gq(`SELECT id, data FROM items WHERE kind='questlog' AND data->>'from'=$1 AND created_at > now() - interval '30 days' ORDER BY id`, [asker])).rows.map((r) => ({ id: r.id, ...r.data })), Q, behalf: !!opts.behalf || !!opts.anon };
    ctx.seekerNode = seekerNodeOf(asker, opts.seeker && opts.seeker.key, ctx.P);
    // la misma búsqueda (o casi, con sinónimos) que sigue abierta con algún camino vivo: se devuelve esa, sin volver a
    // preguntarle a nadie ni gastar otra del cupo. Si todos sus caminos ya terminaron, se puede buscar de nuevo.
    // el mismo pedido reintentado por otra instalación (misma clave): se devuelve el que ya está, no se crea otro
    if (opts.idem) { const prev = Q.find((x) => x.from === asker && x.idem === opts.idem); if (prev) return { ...prev, existing: true }; }
    const LIVE = ['preguntando', 'disponible', 'elegida', 'aceptada'];
    // las palabras de lugar y empresa de quien busca: "en Madrid" y "en Barcelona" son dos búsquedas
    const placeKeys = isRemote(asker) ? null : await runAs(uidOf(asker), async () => placeKeysOf((await pool.query(`SELECT data FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt')`)).rows.map((r) => r.data)));
    // de la misma persona: por un vínculo pueden pedir varias (una comunidad, o alguien que pasa pedidos de otros)
    const sk = (opts.seeker && opts.seeker.key) || '';
    const same = Q.filter((x) => x.from === asker && !x.closed && (x.anon ? !!opts.anon : !opts.anon && (x.behalf || '') === (opts.behalf || '')) && (!isRemote(asker) || ((x.seeker && x.seeker.key) || '') === sk) && (standingOn(x) || Date.now() - Date.parse(x.at) < 30 * 864e5) && sameNeed(toks(x.need), tks, placeKeys))
      .find((x) => standingOn(x) || (x.offers || []).some((o) => LIVE.includes(o.state))); // sin caminos vivos (ni en pie), decide cada agente (y su memoria de pedidos)
    if (same) return { ...same, existing: true };
    // credenciales: las que eligió mostrar quien pide (o las que llegaron, ya comprobadas, de otra instalación)
    const shown = opts.shown || (opts.behalf ? null : await shownBy(asker)); Object.assign(ctx, { asker, shown });
    if (isRemote(asker) && !ctx.P.get(asker)?.link?.guest) { if ((await quotaOf(asker, Q)).used >= REMOTE_MONTH) throw fail('Esa red ya hizo sus pedidos de este mes.', 429); }
    else { const q = await quotaOf(asker, Q); if (q.used >= q.max) throw fail(`Ya usaste tus ${q.max} búsquedas de este mes. Sumás más ayudando a otros a llegar a alguien.`, 429); }
    const { offers, remotes } = await fanOut(asker, need, tks, opts, ctx, !!(shown && shown.own)); // quien muestra una credencial firmada acá llega a dos saltos por cualquiera
    const quest = await create('quest', { from: asker, behalf: opts.behalf || '', need, brief, ...(shown && shown.n ? { shown: { n: shown.n, topics: shown.topics } } : {}), at: new Date().toISOString(), date: localDate(), offers: (() => { const used = new Set(); return offers.map((o) => ({ id: newId(used), ...o })); })(), remotes,
      // pid: el número con el que otra instalación nombra este pedido. Al azar: el id de la fila diría cuánto se usa esta Red
      ...(isRemote(asker) ? { pid: crypto.randomInt(2 ** 32, 2 ** 47), ...(opts.idem ? { idem: opts.idem } : {}), ...(opts.seeker ? { seeker: { key: opts.seeker.key, ...(opts.seeker.nameHash ? { nameHash: opts.seeker.nameHash } : { name: opts.seeker.name }) } } : {}), ...(opts.anon ? { anon: true } : {}) } : {}) }); // seeker: la clave y el nombre (o su huella) con los que quien busca firmó el pedido; anon: el nombre llega al elegir un camino
    quest.offers.filter((o) => o.state === 'preguntando' && !isRemote(o.holder)).forEach((o) => askDecision(o.holder, quest, o, 'pre'));
    return quest;
  }
  // --- búsquedas en pie ---
  // Dejar una búsqueda en pie (o dejar de buscar): el agente vuelve a preguntar una vez por día. Volver a prenderla la renueva.
  async function setStanding(asker, qid, on) {
    const Q = await quests(); const q = Q.find((x) => x.id === +qid && x.from === asker && !x.closed); if (!q || isRemote(asker)) throw fail('Esa búsqueda ya no existe.', 404);
    if (!on) { delete q.standing; await save('quest', q.id, q); return { ok: true, standing: null }; }
    if (!standingOn(q) && Q.filter((x) => x.from === asker && !x.closed && standingOn(x)).length >= STAND_MAX) throw fail(`Podés tener hasta ${STAND_MAX} búsquedas en pie. Dejá de buscar alguna para sumar otra.`, 409);
    const now = Date.now(); const since = (q.standing && q.standing.since) || new Date(now).toISOString(); const until = Math.min(now + STAND_MS, Date.parse(since) + STAND_LIFE_MS);
    if (until <= now) throw fail('Esa búsqueda ya estuvo en pie todo lo que se puede. Si sigue haciendo falta, buscá de nuevo.', 409);
    q.standing = { since, until: new Date(until).toISOString(), checkedAt: (q.standing && q.standing.checkedAt) || new Date(now).toISOString() };
    await save('quest', q.id, q); return { ok: true, standing: { until: q.standing.until.slice(0, 10) } };
  }
  // La vuelta diaria: se les pregunta de nuevo a los agentes de esta instalación. Solo se suma un camino si es nuevo de
  // verdad: de alguien que no tenía ninguno, o que ahora tiene a alguien que antes no encajaba (a quien ya dijo que no
  // por las mismas personas no se le insiste). Quien busca no sabe cuándo cambió nada: solo que hoy hay un camino.
  async function recheck(q, ctx) {
    const asker = q.from; const shown = await shownBy(asker); const c = { asker, shown, seekerNode: seekerNodeOf(asker, q.seeker && q.seeker.key, ctx.P), brief: briefOf(q.need, q.brief), P: ctx.P, L: ctx.L, logs: [], Q: ctx.Q || [], behalf: false, standing: true };
    const { offers } = await fanOut(asker, q.need, toks(q.need), {}, c, !!(shown && shown.own));
    const key = (o) => [o.holder, (o.via || []).join('>'), o.self ? 'self' : ''].join('|'); const prior = new Map();
    (q.offers || []).forEach((o) => { const p = prior.get(key(o)) || { cands: new Set(), open: false }; (o.cands || []).forEach((x) => p.cands.add(x)); if (!['oculta', 'rechazada', 'vencida'].includes(o.state)) p.open = true; prior.set(key(o), p); });
    const found = offers.filter((o) => { const p = prior.get(key(o)); return !p || (!p.open && !o.self && (o.cands || []).some((x) => !p.cands.has(x))); });
    const rel = holdStep(q.standing.held, found.map(key), Date.now(), (n) => n + holdMs()); q.standing.held = rel.held;
    const add = found.filter((o) => rel.out.has(key(o))); // los demás esperan su turno: nadie ve que están
    const used = new Set((q.offers || []).map((o) => o.id));
    add.forEach((o) => { o.id = newId(used); o.at = new Date().toISOString(); q.offers.push(o); }); // at: apareció después (para medir cuánto tardan en contestar)
    q.standing.checkedAt = new Date().toISOString(); q.standing.wait = crypto.randomInt(0, STAND_JITTER_MS); await save('quest', q.id, q);
    add.filter((o) => o.state === 'preguntando').forEach((o) => askDecision(o.holder, q, o, 'pre'));
    if (add.some((o) => o.state === 'disponible')) notify(asker, { title: tx('Apareció un camino'), body: tx('Para: {0}', q.need.slice(0, 90)) });
    return add.length;
  }
  // Lo que contesta otra instalación se guarda solo con la forma esperada: estados conocidos, textos cortos de una línea
  const remoteOk = (ro) => !!ro && Number.isInteger(ro.id) && ro.id > 0 && VISIBLE.has(ro.state);
  const fromRemote = (node, via, qid, ro) => ({ holder: node, via, remote: { q: qid, o: ro.id }, far: ro.hops > 1, strength: ro.strength === 'cercano' ? 'cercano' : 'conocido', state: ro.state, deadline: typeof ro.deadline === 'string' && !isNaN(Date.parse(ro.deadline)) ? new Date(Date.parse(ro.deadline)).toISOString() : null,
    revealed: ro.revealed && typeof ro.revealed === 'object' ? { holder: oneLine(ro.revealed.holder, 80), target: oneLine(ro.revealed.target, 80) } : null, why: oneLine(ro.why, 200), whyCode: REASONS.has(ro.whyCode) ? ro.whyCode : '' });

  // --- lo que ve cada uno ---
  const firstOf = (o) => (o.via && o.via[0]) || o.holder; // por quién sale el camino desde quien busca
  function publicOffer(o, q, ctx, forRemote = false) {
    const first = firstOf(o); const name = ctx.P.get(first)?.name || 'alguien';
    const hops = (o.via ? o.via.length : 0) + 1 + (o.far ? 1 : 0);
    const out = { id: o.id, state: o.state, strength: o.strength, hops, deadline: o.deadline || null, revealed: o.revealed || null, why: o.why || '', whyCode: WHY_CODE[o.why] || o.whyCode || '' };
    if (forRemote) return out; // a otra red: los valores se pasan a los del protocolo al contestar (server.js), según qué versión habla
    if (o.why) out.why = tx(o.why); // se guarda en español; quien mira lo lee en su idioma
    if (o.self) out.self = true; // puede ayudar la persona misma, no alguien de su red
    const row = ctx.L.get(q.from + '>' + first); const topic = topicFor(q.need, Object.keys((row && row.topics) || {}));
    const trust = trustOf(row, { topic });
    // los eslabones después del primero: quien responde por vos → … → quien presenta, y el salto de más de otra red
    // lo que cada eslabón piensa del siguiente es de ese eslabón (I5): para quien busca vale siempre el punto de partida
    const chain = [...(o.via || []), o.holder]; const links = chain.slice(1).map(() => null);
    if (o.far) links.push(null);
    return { ...out, by: name, reason: reasonOf(row, name, { topic }), trust: Math.round(100 * trust), rank: offerScore(trust, links), waiting: o.state === 'elegida' ? name : '' }; // a quién se espera: siempre el primero del camino (a dos saltos, quien presenta no se nombra hasta que la presentación está hecha)
  }
  // Lo que le toca decidir a `uid`
  async function inboxOf(uid, Q, ctx) {
    const me = U(uid); const out = []; const sec = await noiseSecret();
    for (const q of Q) for (const o of q.offers || []) {
      const hop2 = (o.via || []).length > 0; const askerName = q.behalf || ctx.P.get(q.from)?.name || 'Alguien';
      // llega por una comunidad conectada: no responde nadie por quien busca, se dice de qué comunidad es
      const hid = !!q.anon && !q.behalf; // todavía no se sabe quién es: lo dice al elegir un camino
      const pc = !hop2 && (!!q.behalf || hid) && isRemote(q.from) && !!ctx.P.get(q.from)?.link?.peerComm;
      const voucher = hop2 ? ctx.P.get(o.via[0])?.name : q.behalf && !pc ? ctx.P.get(q.from)?.name : '';
      const anonWho = hid && !hop2 ? (pc ? tx('Alguien de {0}', ctx.P.get(q.from).name) : tx('Un contacto de {0}', ctx.P.get(q.from)?.name || '')) : null;
      const base = { ...(pc && !hid ? { comm: ctx.P.get(q.from).name } : {}), q: q.id, o: o.id, need: q.need, brief: briefOf(q.need, q.brief), ...(q.shown && q.shown.n ? { shown: q.shown } : {}), hops: hop2 ? 2 : 1, deadline: o.deadline || null };
      const link = (k) => '/ok/' + signDecision(sec, { u: uid, q: q.id, o: o.id, k }); // el mismo link de un toque que va en el aviso
      const near = hop2 ? o.via[o.via.length - 1] : q.from;
      const why = async (n) => reasonOf(ctx.L.get(me + '>' + n), ctx.P.get(n)?.name, { history: await historyWith(uid, n, ctx.P), topic: o.topic });
      if (o.holder === me && o.state === 'preguntando') out.push({ ...base, link: o.blind ? '' : link('pre'), kind: 'pre', ...(o.blind ? { blind: true } : {}), ...(o.self ? { self: true } : {}), who: hop2 ? tx('Un contacto de {0}', voucher) : anonWho || askerName, voucher: voucher || '', reason: await why(near), candidates: await candidateCards(uid, o.cands || []) });
      else if (o.state === 'elegida' && hop2 && o.via[0] === me && !(o.vouch || {})[me]) out.push({ ...base, link: link('vouch'), kind: 'vouch', who: askerName, reason: await why(q.from) });
      else if (o.state === 'elegida' && o.holder === me && (!hop2 || (o.vouch || {})[o.via[0]])) out.push({ ...base, link: link('hold'), kind: 'hold', ...(o.self ? { self: true } : {}), who: askerName, voucher: voucher || '', reason: await why(near), candidates: await candidateCards(uid, o.cands || []) });
    }
    return out;
  }
  async function stateFor(uid) {
    if (!(await enabled())) return { enabled: false };
    const me = U(uid); let Q = await quests(); const ctx = { P: await people(), L: await ledger() };
    for (const q of Q.filter((x) => x.from === me || (x.offers || []).some((o) => o.holder === me || (o.via || []).includes(me)))) await sync(q, ctx);
    // sus búsquedas en pie a las que les toca la vuelta de hoy (si no abre la app, la hace la tarea de fondo)
    for (const q of Q.filter((x) => x.from === me && standingDue(x))) await recheck(q, { ...ctx, Q }).catch((e) => console.error('red de agentes: búsqueda en pie', e.message));
    const SG = await signals(); await tripSync(uid, false).catch((e) => console.error('red de agentes: viajes', e.message)); // sus viajes compartidos, al día
    const pf = await prefs(me); let peers = []; const all = peersOf(me, ctx.P);
    // en una comunidad grande se muestran primero con quienes ya pasó algo
    const seen = (p) => events(ctx.L.get(me + '>' + p)) + events(ctx.L.get(p + '>' + me));
    for (const p of all.slice().sort((a, b) => seen(b) - seen(a)).slice(0, 25)) { const row = ctx.L.get(me + '>' + p); peers.push({ node: p, name: ctx.P.get(p).name, remote: isRemote(p), ...(isRemote(p) && ctx.P.get(p).link.peerComm ? { comm: true } : {}), trust: Math.round(100 * trustOf(row, { prior: await priorOf(me, p, ctx.P) })), reason: reasonOf(row, ctx.P.get(p).name, { history: isRemote(p) ? 0 : await historyWith(uid, p, ctx.P) }) }); }
    const noOffer = await runAs(uid, async () => (await pool.query(`SELECT count(*) FILTER (WHERE (data->>'noOffer')::boolean IS TRUE)::int AS no, count(*) FILTER (WHERE (data->>'private')::boolean IS TRUE)::int AS priv FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt')`)).rows[0]);
    return {
      ...(uid === 0 ? { pulse: pulse(Q) } : {}),
      ...(uid !== 0 && d.commsOwned ? await (async () => {
        const own = new Set(await d.commsOwned(uid)); if (!own.size) return {};
        const inIt = (n) => (ctx.P.get(n)?.comms || []).some((c) => own.has(c));
        return { pulse: pulse(Q.filter((q) => inIt(q.from)).map((q) => ({ ...q, offers: (q.offers || []).filter((o) => inIt(o.holder)) }))), pulseMine: true };
      })() : {}),
      enabled: true, ...pf, standMax: STAND_MAX, quota: await quotaOf(me, Q), newcomer: await newcomer(me, { ...ctx }), peers, peersTotal: all.length, community: !!ctx.P.get(me)?.community, noOffer,
      inbox: await inboxOf(uid, Q, ctx),
      quests: Q.filter((q) => q.from === me && !q.closed).sort((a, b) => b.id - a.id).slice(0, 30).map((q) => ({ id: q.id, need: q.need, brief: briefOf(q.need, q.brief), date: q.date, standing: standingOn(q) ? { until: q.standing.until.slice(0, 10) } : null, offers: (q.offers || []).filter((o) => VISIBLE.has(o.state)).map((o) => publicOffer(o, q, ctx)).sort((a, b) => b.rank - a.rank || (b.strength === 'cercano') - (a.strength === 'cercano') || a.hops - b.hops).map(({ rank, ...o }, i, all) => ({ ...o, best: i === 0 && all.filter((x) => x.state === 'disponible').length > 1 && o.state === 'disponible' })) })),
      sigs: await sigInbox(uid, SG, ctx.P), signals: signalsOf(me, SG, ctx.P), verbMonth: Object.fromEntries(VERBS.map((v) => [v, { used: SG.filter((s) => s.from === me && s.verb === v && String(s.date || '').slice(0, 7) === localDate().slice(0, 7)).length, max: VERB_MONTH[v] }])), around: await around(uid, ctx.P),
      week: await weekFor(uid, { ...ctx, Q, SG }),
      receipts: await receiptsOf(me), creds: (await credsOf(me)).map(({ id, text, role, topic, month, foreign }) => ({ id, text, role, topic, month, ...(foreign ? { foreign } : {}) })), creds_on: pf.creds,
      doors: (await links()).filter((l) => +l.owner === uid && l.guest).map((l) => ({ id: l.id, name: l.name || '', lastUsed: String(l.lastUsed || '').slice(0, 10) })), doorMax: DOOR_MAX,
      // comm: el vínculo es de una comunidad suya (su nombre); peerComm: del otro lado hay una comunidad
      links: (await links()).filter((l) => +l.owner === uid && !l.guest).map((l) => ({ id: l.id, name: l.name || '', status: l.status, url: l.url || '', code: l.status === 'pendiente' ? l.code : '', ...(l.comm != null ? { comm: l.commName || 'Comunidad' } : {}), ...(l.peerComm ? { peerComm: true } : {}) })),
    };
  }
  // Tu agente esta semana (ver weekDigest). ctx: lo que stateFor ya leyó, para no leerlo dos veces.
  async function weekFor(uid, ctx = {}) {
    const me = U(uid); const P = ctx.P || (await people()); const L = ctx.L || (await ledger());
    const logs = (await gq(`SELECT data FROM items WHERE kind='questlog' AND data->>'to'=$1 AND created_at > now() - interval '8 days'`, [me])).rows.map((r) => r.data);
    const w = weekDigest({ me, Q: ctx.Q || (await quests()), SG: ctx.SG || (await signals()), logs, L });
    return { ...w, trust: w.trust.filter((n) => P.has(n)).map((n) => ({ name: P.get(n).name, reason: reasonOf(L.get(me + '>' + n), P.get(n).name) })) };
  }
  const badge = async (uid) => { if (!(await enabled())) return 0; const P = await people(); const me = U(uid); return (await inboxOf(uid, await quests(), { P, L: await ledger() })).length + (await signals()).filter((s) => signalOpen(s) && P.has(s.from) && (s.to || []).some((x) => x.node === me && x.state === 'pendiente')).length; };

  // --- elegir un camino ---
  // reveal: { name, salt }, cuando el pedido de otra red llegó sin nombre: ahora dice quién es (y se comprueba contra lo que firmó)
  async function pick(asker, qid, oid, reveal) {
    const q = (await quests()).find((x) => x.id === +qid && x.from === asker); const o = q && q.offers.find((x) => x.id === +oid);
    if (!o || o.state !== 'disponible') throw fail('Ese camino ya no está disponible.', 409);
    if (q.anon && !q.behalf) { const name = revealedName(q.seeker, reveal); if (!name) throw fail('Falta el nombre de quien busca.'); q.behalf = name; q.salt = String(reveal.salt); } // salt: para decírselo a la red siguiente, si este pedido siguió viaje
    // un pedido a la vez por búsqueda: si no, varias personas se moverían por lo mismo. Para pedir por otro, se retira el anterior.
    if (q.offers.some((x) => x !== o && LIVE_PICK.includes(x.state))) throw fail('Ya pediste por otro camino de esta búsqueda. Esperá la respuesta o retirá ese pedido.', 409);
    const P = await people();
    if (o.remote) {
      // a la otra red se le dice ahora quién busca, si con el pedido fue solo la huella de su nombre
      const sent = (q.remotes || []).find((x) => x.node === o.holder && x.qid === o.remote.q); const rv = isRemote(asker) ? (q.anon && q.salt ? { name: q.behalf, salt: q.salt } : null) : sent && sent.salt ? { name: sent.name, salt: sent.salt } : null;
      const r = await fed(P.get(o.holder).link, 'POST', `/quest/${o.remote.q}/pick`, { o: o.remote.o, ...(rv ? { seeker: rv } : {}) }); Object.assign(o, { state: r.state || 'elegida', deadline: r.deadline || null });
    } else { o.state = 'elegida'; o.deadline = new Date(Date.now() + HOLD_MS).toISOString(); o.vouch = {}; }
    o.pickedAt = new Date().toISOString(); await save('quest', q.id, q);
    const askerName = q.behalf || P.get(asker)?.name || 'Alguien';
    if (!o.remote) askDecision(o.via.length ? o.via[0] : o.holder, q, o, o.via.length ? 'vouch' : 'hold');
    const { rank, ...out } = publicOffer(o, q, { P, L: await ledger() }, isRemote(asker)); return out;
  }

  // --- retirar un pedido ---
  // Quien busca puede retirar un camino que eligió mientras nadie terminó de contestar. Si quien presenta ya le preguntó a
  // la persona, su link deja de servir y la intro queda archivada; si la persona ya dijo que sí, ya no se retira. A nadie
  // le cuesta confianza.
  async function withdraw(asker, qid, oid) {
    const q = (await quests()).find((x) => x.id === +qid && x.from === asker); const o = q && q.offers.find((x) => x.id === +oid);
    if (!o || !LIVE_PICK.includes(o.state)) throw fail('Ese pedido ya no se puede retirar.', 409);
    const P = await people();
    if (o.remote) {
      const l = P.get(o.holder).link; const card = await peerCard(l);
      if (card && !supportsIn(card, 'withdraw')) throw fail('La otra red todavía no permite retirar un pedido.', 409); // lo dice su tarjeta: no hace falta probar
      try { await fed(l, 'POST', `/quest/${o.remote.q}/withdraw`, { o: o.remote.o }); } catch (_) { throw fail('La otra red no pudo retirar el pedido.', 409); }
    }
    else {
      if (o.state === 'aceptada' && o.intro) {
        const said = await runAs(uidOf(o.holder), async () => {
          const r = (await pool.query(`SELECT data FROM items WHERE id=$1 AND kind='intro'`, [o.intro])).rows[0]; if (!r) return '';
          if ((r.data.optin && r.data.optin.b && r.data.optin.b.answer === 'si') || ['hecha', 'dio_fruto'].includes(r.data.status)) return 'si';
          await pool.query(`UPDATE items SET data = (data #- '{optin,b}') || '{"status":"archivada"}'::jsonb, updated_at=now() WHERE id=$1 AND kind='intro'`, [o.intro]); return '';
        });
        if (said === 'si') throw fail('La otra persona ya dijo que sí: ya no se puede retirar.', 409);
      }
      const waitingOn = o.state === 'elegida' && (o.via || []).length && !(o.vouch || {})[o.via[0]] ? o.via[0] : o.holder;
      notify(waitingOn, { title: tx('{0} retiró su pedido', q.behalf || P.get(asker)?.name || tx('Alguien')), body: tx('Para: {0}', q.need.slice(0, 90)) });
    }
    Object.assign(o, { state: 'rechazada', why: 'Quien buscaba retiró el pedido.', withdrawnAt: new Date().toISOString() }); delete o.deadline; await save('quest', q.id, q);
    const { rank, ...out } = publicOffer(o, q, { P, L: await ledger() }, isRemote(asker)); return out;
  }

  // --- contestar lo que te toca ---
  async function answer(uid, qid, oid, body = {}) {
    const me = U(uid); const q = (await quests()).find((x) => x.id === +qid); const o = q && q.offers.find((x) => x.id === +oid);
    if (!o) throw fail('Ese pedido ya no existe.', 404);
    const ctx = { P: await people(), L: await ledger() }; const ok = !!body.ok; const hop2 = (o.via || []).length > 0; const askerName = q.behalf || ctx.P.get(q.from)?.name || 'Alguien';
    const first = firstOf(o);
    if (o.holder === me && o.state === 'preguntando') { // ¿le decimos que hay un camino?
      if (ok && o.blind) await blindPick(uid, q, o, body, ctx); // "¿conocés a alguien?": el dueño elige de toda su red
      const yes = ok && (await hasCands(o)); // si ya no le queda nadie para presentar, es como un "no"
      Object.assign(o, yes ? { state: 'disponible', availUntil: new Date(Date.now() + AVAIL_MS).toISOString() } : { state: 'oculta' }); delete o.deadline; o.answeredAt = new Date().toISOString(); // si no, quien busca no se entera de nada
      if (yes) notify(q.from, { title: tx('Apareció un camino'), body: tx('Para: {0}', q.need.slice(0, 90)) });
    } else if (o.state === 'elegida' && hop2 && o.via[0] === me && !(o.vouch || {})[me]) { // responder por quien busca
      // quien presenta tiene sus 48 horas desde que le llega, no desde que se eligió el camino
      if (ok) { o.vouch = { ...(o.vouch || {}), [me]: true }; o.deadline = new Date(Date.now() + HOLD_MS).toISOString(); askDecision(o.holder, q, o, 'hold'); }
      else { o.state = 'rechazada'; o.why = 'Quien te conectaba prefirió no pasar el pedido.'; }
    } else if (o.state === 'elegida' && o.holder === me && o.self && ok) { // la busca a ella misma: con su OK, le pasamos su nombre y su mail
      const name = ctx.P.get(me)?.name || ''; const now = new Date().toISOString();
      Object.assign(o, { state: 'hecha', acceptedAt: now, doneAt: now, revealed: { holder: name, target: name, contact: d.ownEmail ? await d.ownEmail(uid) : '' } });
      await bump(ctx.L, q.from, me, 'kept', o.topic);
      notify(q.from, { title: tx('{0} puede ayudarte', name), body: tx('Te pasó su mail para que le escribas: {0}', q.need.slice(0, 80)) });
    } else if (o.state === 'elegida' && o.holder === me) { // presentar (o no)
      if (ok) {
        const cand = +body.candidate; if (!(o.cands || []).includes(cand) || !(await candidateCards(uid, [cand])).length) throw fail('Elegí a quién presentar.');
        o.intro = await makeIntro(uid, q, o, cand, ctx); o.cand = cand; o.state = 'aceptada'; o.acceptedAt = new Date().toISOString();
        notify(q.from, { title: tx('{0} aceptó', ctx.P.get(first)?.name || 'Tu contacto'), body: tx('Le está preguntando a la persona. Te aviso cuando conteste.') });
      } else if (!body.spam && !(await hasCands(o))) { o.state = 'vencida'; o.why = 'Ya no había a quién presentar.'; o.answeredAt = new Date().toISOString(); } // nadie quedó mal
      else {
        o.state = 'rechazada'; o.answeredAt = new Date().toISOString(); const near = hop2 ? o.via[o.via.length - 1] : q.from;
        if (body.spam) { o.why = 'Del otro lado no les pareció un pedido para pasar.'; await bump(ctx.L, me, q.from, 'spam', o.topic); { const sn = !hop2 && seekerNodeOf(q.from, q.seeker && q.seeker.key, ctx.P); if (sn) await bump(ctx.L, me, sn, 'spam', o.topic); } if (hop2 || q.behalf) await bump(ctx.L, me, near, 'vouchBad', o.topic); }
        else { o.why = 'Del otro lado no encajó.'; await bump(ctx.L, q.from, o.holder, 'broken', o.topic); } // su agente dijo que había camino y no lo hubo: le cuesta a quien presenta, no a quien respondió por vos
      }
    } else throw fail('Eso ya fue contestado.', 409);
    await save('quest', q.id, q); return { ok: true, state: o.state, intro: o.intro || null };
  }
  // A quién eligió el dueño cuando su agente no encontró a nadie: alguien de su red que se pueda ofrecer, que no sea quien
  // busca ni quien responde por él, ni alguien que quien busca ya tiene. Lo que cuenta de qué hace queda en la ficha, si no
  // había nada: la red se completa sola a medida que se usa. Es "cercano" solo si hay historia y lo tiene cerca y al día.
  async function blindPick(uid, q, o, body, ctx) {
    const cand = +body.candidate; const what = String(body.what || '').trim().replace(/\s+/g, ' ').slice(0, 200);
    const skip = []; for (const n of [q.from, ...(o.via || [])]) { const c = await contactFor(uid, n, ctx.P); if (c) skip.push(c); }
    const c = cand && !skip.includes(cand) ? await runAs(uid, async () => (await pool.query(`SELECT id, data FROM items WHERE kind='contact' AND id=$1`, [cand])).rows.map((r) => ({ id: r.id, ...r.data }))[0]) : null;
    if (!c || !pickable(c)) throw fail('Con esa persona no se puede armar este camino: elegí a otra.');
    await runAs(uid, async () => {
      if (what && !c.canHelp) { await pool.query(`UPDATE items SET data = data || $2::jsonb, updated_at=now() WHERE id=$1 AND kind='contact'`, [c.id, { canHelp: what }]); c.canHelp = what; }
      const m = await metIn(); const vig = await vigIn(m);
      o.strength = eligible(c, m.n.get(c.id) || 0) ? strengthOf([{ cl: c.closeness || 2, v: vig(c) }], !!ctx.P.get(U(uid))?.vig) : 'conocido';
    });
    o.cands = [c.id]; o.topic = topicOfNeed(q.need, [topicOf(c)]);
  }
  // Al aceptar, la presentación se arma en la Red de quien presenta y sigue como cualquier intro (mensaje, link para responder, seguimiento)
  async function makeIntro(uid, q, o, cand, ctx) {
    // antes de que le llegue nada: si pidió (acá o en una instalación vinculada) que no la propongan, no se la presenta
    if (!(await optoutGate(uid, cand))) throw fail('Esta persona pidió que no la propongan para presentaciones. Elegí a otra.', 409);
    const hop2 = (o.via || []).length > 0; const viaNode = hop2 ? o.via[o.via.length - 1] : q.from;
    const viaContact = await contactFor(uid, viaNode, ctx.P);
    let asker = q.behalf || hop2 ? null : viaContact; // quien busca ya es contacto: se usa ese
    const name = q.behalf || ctx.P.get(q.from)?.name || 'Alguien'; const key = q.from + (q.behalf ? ':' + core.norm(q.behalf) : '');
    return runAs(uid, async () => {
      if (!asker) asker = (await pool.query(`SELECT id FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt') AND data->>'peerNode'=$1 LIMIT 1`, [key])).rows[0]?.id
        || (await insert('contact', { name, closeness: 1, peerNode: key, introducedBy: viaContact || null, metAt: localDate(), notes: 'Llegó por la red de agentes.', source: 'agentes', methods: [], rubros: [] })).id;
      const why = `Busca: ${q.need}`; // quien abre el link lo lee en su idioma (introWhy)
      return (await insert('intro', { a: asker, b: cand, type: 'puntual', reason: q.need, date: localDate(), status: 'consultando', aAsked: true, aOk: true, aAskedAt: localDate(), source: 'agentes', quest: { q: q.id, o: o.id },
        optin: { b: { token: crypto.randomBytes(16).toString('base64url'), createdAt: new Date().toISOString(), why } } })).id;
    });
  }

  // --- poner al día una búsqueda: qué pasó con cada presentación ---
  async function sync(q, ctx) {
    let dirty = false; const set = (o, patch) => { Object.assign(o, patch); dirty = true; };
    for (const o of q.offers || []) {
      if (o.remote) continue;
      // quien tenía que contestar o presentar ya no usa Red (borró su cuenta): lo abierto se cierra y no se lee su red, que ya no existe
      if (!ctx.P.has(o.holder)) { if (['preguntando', 'disponible', 'elegida', 'aceptada'].includes(o.state)) set(o, o.state === 'preguntando' ? { state: 'oculta' } : { state: 'vencida', why: 'Esa persona ya no usa Red.' }); continue; }
      const now = Date.now(); const at = (t, base) => Date.parse(t || base || q.at);
      // no contestar en el plazo le cuesta a quien no contestó: quien respondía por vos, o quien presenta
      if (o.state === 'elegida' && o.deadline && Date.parse(o.deadline) < now) { const late = (o.via || []).length && !(o.vouch || {})[o.via[0]] ? o.via[0] : o.holder; set(o, { state: 'vencida', why: 'No contestaron a tiempo.' }); await bump(ctx.L, q.from, late, 'late', o.topic); continue; }
      if (o.state === 'preguntando' && now > (o.deadline ? Date.parse(o.deadline) : at(null, q.at) + ASK_MS)) { set(o, { state: 'oculta' }); delete o.deadline; continue; } // callado, como un "no"
      if (o.state === 'disponible' && now > (o.availUntil ? Date.parse(o.availUntil) : at(null, q.at) + AVAIL_MS)) { set(o, { state: 'vencida', why: 'Ese camino ya no está disponible.' }); continue; }
      // "¿conocés a alguien?" no tiene candidatos hasta que el dueño elige: mientras espera, no es que se quedó sin nadie
      if (['preguntando', 'disponible', 'elegida'].includes(o.state) && !(o.blind && o.state === 'preguntando') && !(await hasCands(o))) { set(o, { state: o.state === 'preguntando' ? 'oculta' : 'vencida', why: o.state === 'preguntando' ? '' : 'Ya no hay a quién presentar.' }); continue; }
      // una vencida que ya tenía intro se sigue mirando: si el tercero contesta tarde y la intro se hace, cuenta igual
      const lateYes = o.state === 'vencida' && !!o.intro;
      if ((!['aceptada', 'hecha', 'fruto', 'sin_fruto'].includes(o.state) && !lateYes) || !o.intro) continue;
      const holder = uidOf(o.holder); const near = (o.via || []).length ? o.via[o.via.length - 1] : q.from;
      const it = await runAs(holder, async () => (await pool.query(`SELECT i.data, c.data->>'name' AS target FROM items i LEFT JOIN items c ON c.id = (i.data->>'b')::int AND c.kind='contact' WHERE i.id=$1 AND i.kind='intro'`, [o.intro])).rows[0]);
      if (!it) { if (o.state === 'aceptada') set(o, { state: 'rechazada', why: 'La presentación se canceló.' }); continue; }
      const i = it.data;
      if (!o.targetYesAt && i.optin && i.optin.b && i.optin.b.answer === 'si') set(o, { targetYesAt: i.optin.b.answeredAt || new Date().toISOString() }); // la persona dijo que sí: el pulso cuenta cuántos de esos se suman
      if (lateYes) { if (i.status === 'hecha' || i.status === 'dio_fruto') set(o, { state: 'aceptada' }); else continue; }
      if (o.state === 'aceptada') {
        if (i.status === 'hecha' || i.status === 'dio_fruto') {
          set(o, { state: 'hecha', doneAt: new Date().toISOString(), revealed: { holder: ctx.P.get(o.holder)?.name || '', target: it.target || '' } });
          await bump(ctx.L, q.from, firstOf(o), 'kept', o.topic); await bump(ctx.L, o.holder, near, 'asked', o.topic);
          notify(q.from, { title: tx('Ya están presentados'), body: tx('{0} te presentó a {1}.', o.revealed.holder, o.revealed.target) });
        } else if (i.bOk === false || ['descartada', 'archivada'].includes(i.status)) set(o, { state: 'rechazada', why: 'La otra persona prefirió que no. Nadie quedó mal.' });
        else if (Date.now() > at(o.acceptedAt, o.pickedAt) + ACCEPT_MS) {
          // la persona dijo que sí y quien presenta nunca cerró la presentación: no es silencio del tercero, y le cuesta a quien presenta
          if (o.targetYesAt) { set(o, { state: 'vencida', why: 'No contestaron a tiempo.' }); await bump(ctx.L, q.from, o.holder, 'late', o.topic); }
          else set(o, { state: 'vencida', why: 'La otra persona no contestó. Nadie quedó mal.' }); // su silencio es un "no"
        }
      }
      // la persona presentada también cuenta cómo le fue (desde su link)
      const said = i.optin && i.optin.b && i.optin.b.outcome;
      if (said && !o.targetSaid && ['hecha', 'fruto', 'sin_fruto'].includes(o.state)) {
        set(o, { targetSaid: said }); await bump(ctx.L, o.holder, near, said === 'si' ? 'fruit' : 'nofruit', o.topic);
        if (said === 'si') { await bumpConf(ctx.L, o.holder, near); await bumpConf(ctx.L, q.from, firstOf(o)); }
        if (o.outcomeAt) { await credit(ctx.L, q.from, firstOf(o), o, o.topic); if (firstOf(o) !== o.holder) await credit(ctx.L, q.from, o.holder, o, o.topic); } // lo que dijo quien buscó, ahora con la palabra de la persona
      }
      if (o.targetSaid === 'si' && o.receipt && o.tkey && o.tkey.priv && (await countersignTarget(o))) dirty = true; // contrafirma el recibo
      // firmó con la clave de su propio dispositivo: la presentación pesa un poco más para quien buscó
      if (o.targetSaid === 'si' && o.receipt && !o.targetOwn && o.state === 'fruto') { const rr = await receiptById(o.receipt); if (rr && rr.cs && rr.cs.own) { set(o, { targetOwn: true }); await credit(ctx.L, q.from, firstOf(o), o, o.topic); if (firstOf(o) !== o.holder) await credit(ctx.L, q.from, o.holder, o, o.topic); } }
      if (o.targetSaid === 'si' && o.receipt && !o.credsAt && (await issueCreds(q, o, ctx))) dirty = true; // las credenciales salen recién ahora
    }
    // lo que pasa en otra instalación se trae de allá (como mucho una vez por minuto): se piden todas a la vez y se
    // aplican en orden
    const due = [];
    for (const r of q.remotes || []) {
      const l = ctx.P.get(r.node)?.link; const every = l && !l.guest && supportsIn(await peerCard(l), 'poke') ? SYNC_MS * POKE_SLOW : SYNC_MS; // si avisa sola, se le pregunta mucho menos
      if (r.at && Date.now() - r.at < every) continue; r.at = Date.now(); dirty = true;
      if (!l || l.status !== 'activo') continue;
      due.push([r, fed(l, 'GET', `/quest/${r.qid}`).catch((e) => { console.error('red de agentes: no pude traer el estado de otra red:', e.message); return null; }), l]);
    }
    for (const [r, pending, l] of due) {
      const res = await pending; if (!res) continue;
      try {
        for (const ro of (Array.isArray(res.offers) ? res.offers : []).filter(remoteOk).slice(0, REMOTE_OFFERS)) {
          const cur = q.offers.find((o) => o.remote && o.holder === r.node && o.remote.q === r.qid && o.remote.o === ro.id); const n = fromRemote(r.node, r.via, r.qid, ro);
          if (!cur) { if (q.offers.filter((o) => o.remote && o.holder === r.node).length >= REMOTE_OFFERS) continue; q.offers.push({ id: newId(new Set(q.offers.map((o) => o.id))), ...n }); if (ro.state === 'disponible') notify(q.from, { title: tx('Apareció un camino'), body: tx('Para: {0}', q.need.slice(0, 90)) }); continue; }
          if (['fruto', 'sin_fruto'].includes(cur.state)) {
            // lo que quedó pendiente con esa red: el aviso de cómo fue (si no llegó), la contrafirma de quien buscó, y la de la persona presentada
            if (!cur.outcomeAck && cur.outcomeAt && noticeDue(cur, 'outcome')) { await tellOutcome(q, cur, l); dirty = true; }
            else if (cur.receipt) {
              if (typeof ro.receipt === 'string') await mergeTargetCs(cur, ro.receipt);
              // la persona presentada contrafirmó allá: lo confirma (la palabra de esa instalación, sin el extra de la clave propia)
              if (cur.receipt && cur.targetSaid !== 'si') { const rr = await receiptById(cur.receipt); if (rr && rr.cs && rr.cs.t) { cur.targetSaid = 'si'; await credit(ctx.L, q.from, firstOf(cur), cur, cur.topic); await bumpConf(ctx.L, q.from, firstOf(cur)); dirty = true; } }
              if (typeof ro.cred === 'string' && cur.receipt && !cur.credIn) { if (await adoptCred(q, cur, ro.cred, l)) { cur.credIn = true; dirty = true; } }
              // si lo que tiene la otra instalación no trae nuestra contrafirma, se le vuelve a mandar (aunque haya dicho que llegó)
              { const theirs = typeof ro.receipt === 'string' ? splitReceipt(ro.receipt) : null; if (cur.csAck && theirs && theirs.text && !theirs.s && !cur.csRepaired) { cur.csAck = false; cur.csRepaired = true; dirty = true; } }
              if (!cur.csAck && noticeDue(cur, 'cs')) { const row = await receiptById(cur.receipt); if (row && row.cs && row.cs.s) await sendCountersig(cur, l, row); else noticeDone(cur, 'cs'); dirty = true; } // sin contrafirma propia no hay nada que mandar
            }
            continue;
          }
          const was = cur.state; Object.assign(cur, { state: n.state, deadline: n.deadline, revealed: n.revealed || cur.revealed || null, why: n.why, whyCode: n.whyCode });
          // "hecha" cuenta (y suma confianza) solo para un camino que quien busca eligió: la otra red no se la da sola
          if (was !== 'hecha' && ro.state === 'hecha') { cur.doneAt = new Date().toISOString(); if (cur.pickedAt) { await bump(ctx.L, q.from, firstOf(cur), 'kept'); notify(q.from, { title: tx('Ya están presentados'), body: tx('{0} te presentó a {1}.', n.revealed?.holder || '', n.revealed?.target || '') }); } }
          // solo cuesta un camino que quien busca había elegido, y según el código del motivo (no el texto)
          const fault = cur.pickedAt && !['rechazada', 'vencida'].includes(was) && ['rechazada', 'vencida'].includes(ro.state) ? faultOf(n.whyCode, n.why) : '';
          if (fault) await bump(ctx.L, q.from, firstOf(cur), fault);
        }
      } catch (e) { console.error('red de agentes: no pude traer el estado de otra red:', e.message); }
    }
    if (dirty) await save('quest', q.id, q);
  }
  // --- ¿sirvió? ---
  async function outcome(asker, qid, oid, ok) {
    const q = (await quests()).find((x) => x.id === +qid && x.from === asker); const o = q && q.offers.find((x) => x.id === +oid);
    // otra instalación repite el aviso si no le llegó la respuesta: se le contesta lo mismo, con el recibo
    if (o && isRemote(asker) && o.state === (ok ? 'fruto' : 'sin_fruto')) return { ok: true, state: o.state, ...(await receiptOut(o)) };
    if (!o || o.state !== 'hecha') throw fail('Esa presentación todavía no está hecha.', 409);
    const ctx = { P: await people(), L: await ledger() };
    o.ev = o.ev || {}; o.state = ok ? 'fruto' : 'sin_fruto'; o.outcomeAt = new Date().toISOString();
    await credit(ctx.L, asker, firstOf(o), o, o.topic); if (firstOf(o) !== o.holder && !o.remote) await credit(ctx.L, asker, o.holder, o, o.topic);
    if (o.remote) await tellOutcome(q, o, ctx.P.get(o.holder).link); // si no llega, se repite al poner al día la búsqueda
    else if (ok) await bump(ctx.L, o.holder, (o.via || []).length ? o.via[o.via.length - 1] : asker, 'kept', o.topic); // sus pedidos valen la pena
    if (ok) await issueReceipt(q, o, ctx).catch((e) => console.error('red de agentes: recibo', e.message));
    await save('quest', q.id, q); return { ok: true, state: o.state, ...(isRemote(asker) ? await receiptOut(o) : {}) };
  }
  // Avisarle a la otra instalación cómo le fue a quien buscó. Si dio fruto, contesta con el recibo.
  // Lo que se le debe a otra instalación (cómo salió, la contrafirma) se repite hasta que conteste, cada vez más espaciado
  // (NOTICE_BACKOFF_MS) y durante NOTICE_LIFE_MS. Todo es idempotente: repetirlo no cambia nada del otro lado.
  async function tellOutcome(q, o, link) {
    try { const r = await fed(link, 'POST', `/quest/${o.remote.q}/outcome`, { o: o.remote.o, ok: o.state === 'fruto' }); noticeDone(o, 'outcome'); if (o.state === 'fruto') await adoptReceipt(q, o, r, link); }
    catch (e) { noticeFailed(o, 'outcome'); console.error('red de agentes:', e.message); }
  }
  async function closeQuest(asker, qid) {
    const q = (await quests()).find((x) => x.id === +qid && x.from === asker); if (!q) throw fail('No existe', 404);
    q.closed = true; delete q.standing;
    // a quien todavía no decidió si decir que hay camino ya no se le pregunta nada
    (q.offers || []).forEach((o) => { if (o.state === 'preguntando' && !o.remote) { o.state = 'oculta'; delete o.deadline; } });
    await save('quest', q.id, q);
    if ((q.remotes || []).length) { const P = await people(); q.remotes.forEach((r) => { const l = P.get(r.node)?.link; if (l && l.status === 'activo' && !l.guest) supports(l, 'close').then((ok) => ok && fed(l, 'POST', `/quest/${r.qid}/close`)).catch(() => {}); }); } // solo a las que saben cerrar un pedido (lo dice su tarjeta)
    return { ok: true };
  }
  async function setPrefs(uid, b) {
    await runAs(uid, async () => {
      if (['off', 'ask', 'auto'].includes(b.mode)) await d.setSetting('agentMode', b.mode);
      if ('hops' in b) await d.setSetting('agentHops', !!b.hops);
      if ('sales' in b) await d.setSetting('agentSales', !!b.sales);
      if ('jobs' in b) await d.setSetting('agentJobs', !!b.jobs);
      if ('funding' in b) await d.setSetting('agentFunding', !!b.funding);
      if ('creds' in b) await d.setSetting('agentCreds', !!b.creds);
      if (b.self && typeof b.self === 'object') await d.setSetting('agentSelf', { on: !!b.self.on, text: String(b.self.text || '').trim().slice(0, 200) });
    });
    return { ok: true };
  }
  // Tareas de fondo: vencer plazos, traer novedades de otras redes, olvidar consultas viejas
  async function tick() {
    if (!(await enabled())) return;
    const ctx = { P: await people(), L: await ledger() };
    for (const q of (await quests()).filter((x) => (!x.closed && (x.offers || []).some((o) => ['elegida', 'aceptada', 'hecha', 'disponible', 'preguntando'].includes(o.state))) || (x.offers || []).some(noticePending))) await sync(q, ctx).catch((e) => console.error('red de agentes', e.message));
    // las búsquedas en pie: una vuelta por día cada una
    const Q = await quests();
    // como mucho unas pocas por vuelta (las que hace más que no se miran): con muchas en pie, no frenan lo demás
    for (const q of Q.filter((x) => standingDue(x) && ctx.P.get(x.from)?.active).sort((a, b) => Date.parse(a.standing.checkedAt) - Date.parse(b.standing.checkedAt)).slice(0, STAND_PER_TICK)) await recheck(q, { ...ctx, Q }).catch((e) => console.error('red de agentes: búsqueda en pie', e.message));
    // de lo que terminó: quiénes encajaban y, pasado un año, qué se buscó y a quién se presentó (ver pruneQuest). De a
    // una por búsqueda y sobre lo guardado, como cualquier otro cambio.
    for (const q of Q.filter((x) => pruneQuest(x, Date.now(), true)).slice(0, 50)) await serial('q:' + q.id, async () => { const cur = (await quests()).find((x) => x.id === q.id); if (cur && pruneQuest(cur)) await save('quest', cur.id, cur); }).catch((e) => console.error('red de agentes: limpieza', e.message));
    await gq(`DELETE FROM items WHERE kind='questlog' AND created_at < now() - interval '60 days'`);
    await gq(`DELETE FROM items WHERE kind='fedlink' AND data->>'status' IN ('pendiente','confirmar','esperando') AND created_at < now() - interval '72 hours'`); // códigos que nadie usó y conexiones que nadie confirmó
    // lo que ya no sirve: preguntas, oportunidades y referencias viejas (una referencia vale 90 días) y viajes que pasaron
    await gq(`DELETE FROM items WHERE kind='signal' AND created_at < now() - interval '100 days'`);
    await gq(`DELETE FROM items WHERE kind='quest' AND data->>'from' LIKE 'r%' AND created_at < now() - interval '180 days'`); // los pedidos de otras redes no se guardan para siempre
    await gq(`DELETE FROM items WHERE kind='tripshare' AND data->>'to' < $1`, [localDate()]);
    await pruneShared().catch((e) => console.error('red de agentes: limpieza de firmas y cuentas', e.message));
    if (Date.now() - optoutSweptAt > 864e5) { optoutSweptAt = Date.now(); await applyOptouts().catch((e) => console.error('red de agentes: no me propongan', e.message)); }
  }
  let optoutSweptAt = 0;

  // ---------- vínculos entre instalaciones ----------
  // Dos personas que usan Red en servidores distintos conectan a sus agentes: una genera un código, la otra lo pega.
  // Cada lado guarda un secreto para llamar al otro y la huella del que acepta. De la otra red solo viajan pedidos y
  // respuestas gruesas, con las mismas reglas que adentro.
  // Toda llamada a otra instalación pasa por acá. d.publicFetch resuelve el nombre una sola vez, comprueba que la
  // dirección sea pública y se conecta a esa misma (si no, el nombre podría cambiar de dirección entre el chequeo y el
  // pedido). Nunca sigue redirecciones. En las pruebas (FED_ALLOW_LOCAL) se habla con localhost.
  const call = (url, o = {}) => (process.env.FED_ALLOW_LOCAL === '1' || !d.publicFetch
    ? fetch(url, { method: o.method || 'GET', headers: o.headers, body: o.body, signal: AbortSignal.timeout(o.timeout || 8000), redirect: 'error' })
    : d.publicFetch(url, o));
  const NOTICE_BACKOFF_MS = [60e3, 5 * 60e3, 30 * 60e3, 2 * 3600e3, 6 * 3600e3, 864e5], NOTICE_LIFE_MS = 90 * 864e5;
  const noticeStart = (o, k) => Date.parse(o[k + 'First'] || o.outcomeAt || '') || Date.now();
  const noticeDue = (o, k) => Date.now() - noticeStart(o, k) < NOTICE_LIFE_MS && !(Date.parse(o[k + 'Next'] || '') > Date.now());
  const noticeDone = (o, k) => { o[k + 'Ack'] = true; delete o[k + 'Next']; };
  const noticeFailed = (o, k) => { o[k + 'First'] = o[k + 'First'] || new Date().toISOString(); o[k + 'Tries'] = (o[k + 'Tries'] || 0) + 1; o[k + 'Next'] = new Date(Date.now() + NOTICE_BACKOFF_MS[Math.min(o[k + 'Tries'], NOTICE_BACKOFF_MS.length) - 1]).toISOString(); };
  const noticePending = (o) => !!o.remote && ((!!o.outcomeAt && !o.outcomeAck) || (!!o.receipt && !o.csAck)) && Date.now() - noticeStart(o, o.outcomeAck ? 'cs' : 'outcome') < NOTICE_LIFE_MS;

  // --- avisar sin esperar a que pregunte (SPEC §13.2) ---
  // Cuando cambia lo que quien buscó vería al preguntar (solo lo visible: un camino que está "preguntando" o que se ocultó
  // no se avisa, porque eso es justo lo que no puede saber), esta instalación le manda un aviso vacío, firmado, por el
  // mismo vínculo, y la otra pregunta enseguida. El aviso no trae nada: lo que cambió se lee como siempre.
  const POKE_SLOW = 15, POKE_DEBOUNCE_MS = process.env.WPP_POKE_MS != null ? +process.env.WPP_POKE_MS : 1500;
  const pokeWait = new Map(), pokeSent = new Map();
  const schedulePoke = (qid) => { if (pokeWait.has(qid)) return; const t = setTimeout(() => { pokeWait.delete(qid); pokeNow(qid).catch((e) => console.error('red de agentes: aviso', e.message)); }, POKE_DEBOUNCE_MS); if (t.unref) t.unref(); pokeWait.set(qid, t); };
  async function pokeNow(qid) {
    const q = (await quests()).find((x) => x.id === qid); if (!q || !isRemote(q.from) || q.pid == null) return;
    const P = await people(); const l = P.get(q.from)?.link; if (!l || l.status !== 'activo' || l.guest) return;
    if (!supportsIn(await peerCard(l), 'poke')) return;
    const h = crypto.createHash('sha256').update(JSON.stringify(await wireOffers(q, { P, L: await ledger() }))).digest('base64url');
    if (pokeSent.get(qid) === h) return; pokeSent.delete(qid); pokeSent.set(qid, h); if (pokeSent.size > 5000) pokeSent.delete(pokeSent.keys().next().value); // lo que se avisó hace más tiempo se olvida primero
    await fed(l, 'POST', '/poke', { qid: q.pid });
  }
  // Una presentación de la red de agentes cambió (la persona contestó o contó cómo le fue, quien presenta la cerró): la
  // búsqueda se pone al día ya, y si cambió algo visible para alguien de otra instalación, le llega el aviso.
  const touchQuest = (qid) => { setImmediate(() => runAs(0, () => serial('q:' + +qid, async () => { const q = (await quests()).find((x) => x.id === +qid); if (q) await sync(q, { P: await people(), L: await ledger() }); })).catch((e) => console.error('red de agentes: poner al día', e.message))); };
  // del otro lado: algo cambió en una búsqueda nuestra que está allá; se pregunta ya (sin decir si existe)
  async function fedPoke(link, b) {
    const qid = Number(b && b.qid); if (!Number.isSafeInteger(qid) || qid <= 0) throw fail('Pedido inválido.');
    if (link.guest) return { ok: true }; const node = 'r' + link.id;
    const q = (await quests()).find((x) => (x.remotes || []).some((r) => r.node === node && +r.qid === qid));
    if (q) setImmediate(() => serial('q:' + q.id, async () => { const cur = (await quests()).find((x) => x.id === q.id); if (!cur) return; (cur.remotes || []).forEach((r) => { if (r.node === node && +r.qid === qid) r.at = 0; }); await sync(cur, { P: await people(), L: await ledger() }); }).catch((e) => console.error('red de agentes: aviso recibido', e.message)));
    return { ok: true };
  }
  // Una llamada tal cual: firmada si el vínculo ya pasó a firmas, con el secreto si todavía no. Un vínculo que recibió la
  // clave del otro lado pero todavía no vio un pedido firmado suyo (sig.pending) sigue llamando con el secreto: si la
  // respuesta en la que mandó su clave se perdió, el otro lado todavía no sabría comprobar una firma.
  async function rawFed(link, method, path, body) {
    const url = link.url.replace(/\/+$/, '') + '/api/fed' + path; const text = body ? JSON.stringify(body) : undefined;
    const headers = { 'content-type': 'application/json', 'wpp-version': WPP_VERSION };
    if (link.sig && !(link.sig.pending && link.out)) { const fk = await fedKeys(); const k = fk.keys[link.sig.sentKid]; if (!k) throw new Error('falta la clave con la que ese vínculo nos conoce'); Object.assign(headers, signRequest({ kid: link.sig.sentKid, priv: k.priv }, { method, url, body: text, link: link.sig.out })); }
    else headers.authorization = 'Bearer ' + link.out;
    const r = await call(url, { method, headers, body: text, timeout: 8000 });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'La otra red respondió ' + r.status);
    return wpp.responseFromWire(j); // los estados llegan en inglés (1.0) o en español (antes): acá se guardan como siempre
  }
  // Cambiar la fila de un vínculo: de a una por vínculo y siempre sobre lo que está guardado (nunca sobre una copia vieja)
  const withLink = (id, fn) => serial('link:' + id, async () => { const link = (await links()).find((x) => x.id === id); if (!link) return null; const out = await fn(link); await save('fedlink', link.id, link); return out === undefined ? link : out; });
  const copyInto = (given, link) => { if (!link || given === link) return; Object.keys(given).forEach((k) => { if (!(k in link)) delete given[k]; }); Object.assign(given, link); };
  // Antes de llamar: si el otro lado sabe de firmas y este vínculo todavía va con secreto, se pasa a firmas; y si esta
  // instalación renovó su clave, se le avisa (firmando con la que conoce). Las dos cosas son la misma llamada (/rotate).
  // La clave que devuelve el otro lado tiene que ser la que publica en su dirección: así se sabe que es de ahí.
  // Mientras se espera la respuesta no se retiene nada: el otro lado puede estar haciendo lo mismo en sentido contrario.
  const upgrading = new Map();
  const ensureSigned = (given) => { const run = upgrading.get(given.id) || ensureSignedNow(given.id).finally(() => upgrading.delete(given.id)); upgrading.set(given.id, run); return run.then((link) => copyInto(given, link)); };
  async function ensureSignedNow(id) {
    const fk = await fedKeys(); let link = (await links()).find((x) => x.id === id); if (!link) throw new Error('vínculo inactivo');
    if (link.sig && !link.sig.pending) {
      if (link.sig.sentKid === fk.cur) return link;
      await rawFed(link, 'POST', '/rotate', { key: fk.keys[fk.cur].pub }); // firmado con la que el otro lado conoce; si la respuesta se pierde, se repite igual
      return withLink(id, (l) => { if (l.sig) l.sig.sentKid = fk.cur; });
    }
    const card = await peerCard(link); if (!supportsIn(card, 'signatures') || !cardKey(card)) return link;
    if (!link.sigIn) link = await withLink(id, (l) => { if (!l.sigIn) l.sigIn = (l.sig && l.sig.in) || b64u(crypto.randomBytes(16)); }); // el nombre con el que el otro lado nos va a hablar: se guarda antes de darlo
    const r = await rawFed({ ...link, sig: null }, 'POST', '/rotate', { key: fk.keys[fk.cur].pub, link: link.sigIn }); // con el secreto
    if (!r || r.key !== cardKey(card) || !HANDLE.test(String(r.link || ''))) throw new Error('la clave de la otra red no coincide con la que publica');
    // el otro lado ya tiene nuestra clave: desde acá se le firma. Su secreto se sigue aceptando hasta que llegue firmado.
    return withLink(id, (l) => { l.sig = { peerKey: r.key, out: r.link, in: l.sigIn || link.sigIn, sentKid: fk.cur }; delete l.sigIn; delete l.out; });
  }
  async function fed(link, method, path, body, any = false) { // any: también por un vínculo que todavía no está activo (para rechazarlo)
    if (!link || (!any && link.status !== 'activo') || !link.url || !(link.out || link.sig)) throw new Error('vínculo inactivo');
    // si no se pudo pasar a firmas o avisar de la clave nueva, la llamada sale igual, con lo que el otro lado ya conoce
    if (!link.guest && !any) await ensureSigned(link).catch((e) => console.error('red de agentes: firmas:', e.message));
    const out = await rawFed(link, method, path, body);
    // un pedido firmado llegó bien: el otro lado ya firma lo suyo, así que su secreto deja de valer acá (si no, quedaría
    // vigente para siempre cuando el otro lado nunca llama)
    if (link.sig && !link.sig.pending && link.inHash) await withLink(link.id, (l) => { if (l.sig && !l.sig.pending) delete l.inHash; }).then((l) => copyInto(link, l)).catch(() => {});
    return out;
  }
  // del otro lado: llega la clave (la primera vez, con el secreto; después, firmada con la anterior)
  async function fedRotate(given, b, signed) {
    if (given.guest || (signed && !given.sig)) throw fail('No existe', 404);
    const key = String((b || {}).key || ''); if (!RAW_KEY.test(key)) throw fail('Pedido inválido.');
    const published = cardKey(await peerCard(given, true)); const fk = await fedKeys();
    if (signed) {
      // renovación: ya viene firmada con la clave anterior. Si su dirección publica otra clave, no se acepta; si no se la
      // pudo leer, vale la firma. La anterior se guarda hasta ver un pedido firmado con la nueva (por si esta respuesta se pierde).
      // Un pedido que solo pasó con la clave anterior (la respuesta de una renovación se perdió) vale para renovar solo si
      // su dirección publica la clave nueva: si no, quien tuviera una clave vieja podría poner la suya.
      if (viaPrev.has(given) ? published !== key : published && published !== key) throw fail('Esa clave no es la que publica esa dirección.', 409);
      // la anterior que se guarda es la última con la que se vio firmar: no se pisa hasta ver un pedido con la nueva
      await withLink(given.id, (l) => { if (l.sig && l.sig.peerKey !== key) { if (!l.sig.prevKey) l.sig.prevKey = l.sig.peerKey; l.sig.peerKey = key; } });
      return { ok: true };
    }
    if (published !== key) throw fail('Esa clave no es la que publica esa dirección.', 409); // la clave es de quien dice ser
    const out = String((b || {}).link || ''); if (!HANDLE.test(out)) throw fail('Pedido inválido.');
    // pasa a firmas. El nombre propio es el que ya se le haya dado al otro lado (si los dos empezaron a la vez). Hasta ver
    // un pedido firmado suyo se sigue llamando y aceptando con el secreto: si esta respuesta se pierde, puede repetirla.
    const link = await withLink(given.id, (l) => { const mine = (l.sig && l.sig.in) || l.sigIn || b64u(crypto.randomBytes(16)); l.sig = { ...(l.sig || {}), peerKey: key, out, in: mine, sentKid: fk.cur, ...(l.sig && !l.sig.pending ? {} : { pending: true }) }; l.sigIn = mine; });
    if (!link) throw fail('No existe', 404);
    return { key: fk.keys[fk.cur].pub, link: link.sig.in };
  }
  // Un pedido firmado: se busca el vínculo por el nombre que trae y se comprueba la firma con la clave de ese vínculo
  // (o con la anterior, mientras no se haya visto la nueva). Una misma firma no sirve dos veces.
  const viaPrev = new WeakSet(); // viaPrev: los vínculos cuyo pedido pasó solo con la clave anterior
  async function linkBySignature({ method, urls, raw, headers }) {
    const h = String((headers || {})['wpp-link'] || ''); if (!HANDLE.test(h)) return null;
    const l = (await links()).find((x) => (x.status === 'activo' || x.status === 'esperando') && x.sig && x.sig.in === h); if (!l) return null;
    let v = verifyRequest(l.sig.peerKey, { method, urls, body: raw, headers }); const viaNew = !!v;
    if (!v && l.sig.prevKey) v = verifyRequest(l.sig.prevKey, { method, urls, body: raw, headers });
    if (!v) return null;
    if (!(await firstSeen(v.sig))) return null; // ya llegó una vez (a este proceso o a otro, antes o después de reiniciar)
    // llegó firmado: desde acá el secreto ya no vale ni se usa, y la clave anterior tampoco si firmó con la nueva
    let link = l;
    if (l.inHash || l.out || l.sigIn || l.sig.pending || l.status === 'esperando' || (viaNew && l.sig.prevKey)) link = await withLink(l.id, (x) => { delete x.inHash; delete x.out; delete x.sigIn; x.status = 'activo'; if (x.sig) { delete x.sig.pending; if (viaNew) delete x.sig.prevKey; } });
    if (link && !viaNew) viaPrev.add(link);
    return link;
  }
  // Un vínculo puede ser de una persona o de una comunidad: la de quien administra (comm 0) o una que creó un miembro
  // (su id). Lo conecta quien la organiza, y por ahí preguntan y contestan sus miembros, cada uno con sus reglas.
  async function commOf(uid, comm) {
    if (comm == null || comm === false || comm === '') return null;
    const id = uid === 0 ? 0 : +comm; if (uid !== 0 && !(id > 0 && d.commsOwned && (await d.commsOwned(uid)).includes(id))) throw fail('Esa comunidad no es tuya', 404);
    return { id, name: oneLine(d.commName ? await d.commName(id) : '', 80) || 'Comunidad' };
  }
  async function newLink(uid, origin, contactId, comm) {
    const cm = await commOf(uid, comm);
    if ((await links()).filter((l) => +l.owner === uid && l.status === 'pendiente').length >= 10) throw fail('Tenés 10 códigos sin usar. Desconectá alguno para generar otro.', 409);
    const token = crypto.randomBytes(18).toString('base64url'); const code = Buffer.from(JSON.stringify({ u: origin, t: token })).toString('base64url');
    const l = await create('fedlink', { owner: uid, status: 'pendiente', tokenHash: sha256(token), code, contactId: +contactId || null, createdAt: new Date().toISOString(), ...(cm ? { comm: cm.id, commName: cm.name } : {}) });
    return { id: l.id, code };
  }
  async function joinLink(uid, origin, code, contactId, comm) {
    const cm = await commOf(uid, comm);
    let c; try { c = JSON.parse(Buffer.from(String(code || '').trim(), 'base64url').toString('utf8')); } catch (_) { throw fail('Ese código no es válido.'); }
    if (!c || typeof c.u !== 'string' || typeof c.t !== 'string') throw fail('Ese código no es válido.');
    if (c.u.replace(/\/+$/, '') === origin.replace(/\/+$/, '')) throw fail('Ese código es de esta misma instalación: acá ya están conectados.');
    if (process.env.FED_ALLOW_LOCAL !== '1') await d.assertPublicUrl(c.u).catch(() => { throw fail('No puedo llegar a esa dirección.'); });
    const mine = crypto.randomBytes(24).toString('hex'); const myName = cm ? cm.name : await runAs(uid, () => getSetting('myName')) || (uid === 0 ? await hostName() : (await allUsers()).find((u) => u.id === uid)?.name) || 'Alguien';
    let r; try { r = await call(c.u.replace(/\/+$/, '') + '/api/fed/join', { method: 'POST', headers: { 'content-type': 'application/json', 'wpp-version': WPP_VERSION }, body: JSON.stringify({ token: c.t, url: origin, secret: mine, name: myName, kind: cm ? 'community' : 'person' }), timeout: 8000 }); } catch (_) { throw fail('No pude conectar con la otra red.'); }
    const j = await r.json().catch(() => ({})); if (!r.ok || !j.secret) throw fail(j.error || 'La otra red no aceptó el código.');
    // del otro lado falta que quien generó el código confirme: hasta entonces este vínculo espera (y no se le pregunta nada)
    const l = await create('fedlink', { owner: uid, status: j.pending === true ? 'esperando' : 'activo', url: c.u, out: String(j.secret), inHash: sha256(mine), name: String(j.name || '').slice(0, 80), contactId: +contactId || null, createdAt: new Date().toISOString(), ...(cm ? { comm: cm.id, commName: cm.name } : {}), ...(j.kind === 'community' ? { peerComm: true } : {}) });
    return { id: l.id, name: l.name, pending: l.status === 'esperando' };
  }
  // del otro lado: llega quien pegó el código
  async function fedJoin(b) {
    if (!(await enabled())) throw fail('Esa Red no tiene PRO activo.', 403);
    const l = (await links()).find((x) => x.status === 'pendiente' && x.tokenHash === sha256(String(b.token || '')) && Date.now() - (Date.parse(x.createdAt) || 0) < PAIR_MS); // el código vale 72 horas
    if (!l) throw fail('Ese código ya se usó o no existe.', 404);
    let url; try { url = new URL(String(b.url)); } catch (_) { throw fail('Dirección inválida.'); }
    if (!/^[0-9a-f]{32,200}$/.test(String(b.secret || ''))) throw fail('Pedido inválido.');
    if (process.env.FED_ALLOW_LOCAL !== '1') await d.assertPublicUrl(url.href).catch(() => { throw fail('No puedo llegar a esa dirección.'); });
    const mine = crypto.randomBytes(24).toString('hex');
    // Queda por confirmar: el nombre lo dice quien pegó el código y el código pudo llegarle a otra persona. Hasta que su
    // dueño confirme (viendo el nombre y la dirección), este vínculo no contesta ni pregunta nada.
    Object.assign(l, { status: 'confirmar', url: url.origin, out: String(b.secret || '').slice(0, 200), inHash: sha256(mine), name: oneLine(b.name, 80), tokenHash: null, code: null, ...(b.kind === 'community' ? { peerComm: true } : {}) });
    await save('fedlink', l.id, l);
    notify(U(l.owner), { title: tx('Quieren conectar otra red'), body: tx('{0} quiere conectar su Red con la tuya. Confirmalo en la red de agentes.', l.name) });
    const owner = +l.owner; const name = l.comm != null ? l.commName || '' : (await runAs(owner, () => getSetting('myName'))) || (owner === 0 ? await hostName() : (await allUsers()).find((u) => u.id === owner)?.name) || '';
    return { secret: mine, name, pending: true, kind: l.comm != null ? 'community' : 'person' };
  }
  // quien generó el código confirma (o rechaza) a quien lo pegó
  async function confirmLink(uid, id, ok) {
    const l = (await links()).find((x) => x.id === +id && +x.owner === uid && x.status === 'confirmar'); if (!l) throw fail('Ese pedido de conexión ya no existe.', 404);
    if (!ok) { await fed(l, 'POST', '/unlink', undefined, true).catch(() => {}); await gq(`DELETE FROM items WHERE kind='fedlink' AND id=$1`, [l.id]); return { ok: true }; }
    l.status = 'activo'; await save('fedlink', l.id, l);
    await fed(l, 'POST', '/confirm').catch(() => {}); // del otro lado se activa con esta llamada (o con la primera que le llegue)
    return { ok: true, name: l.name };
  }
  // Un vínculo que esperaba la confirmación del otro lado se activa con la primera llamada que llega con su secreto: el
  // otro lado solo llama después de confirmar.
  const linkByBearer = async (tok) => {
    if (typeof tok !== 'string' || !/^[0-9a-f]{48}$/.test(tok)) return null;
    const l = (await links()).find((x) => (x.status === 'activo' || x.status === 'esperando') && x.inHash === sha256(tok)) || null;
    if (l && l.status === 'esperando') { l.status = 'activo'; await save('fedlink', l.id, l); }
    return l;
  };
  async function dropLink(uid, id) {
    // se le avisa a la otra instalación, así no sigue llamando con un vínculo que ya no existe (si no contesta, se corta igual)
    const l = (await links()).find((x) => x.id === +id && +x.owner === uid); if (l && !l.guest && l.status === 'activo' && (await supports(l, 'unlink').catch(() => false))) await fed(l, 'POST', '/unlink').catch(() => {});
    await gq(`DELETE FROM items WHERE kind='fedlink' AND id=$1 AND (data->>'owner')::int=$2`, [+id, uid]); return { ok: true };
  }
  // del otro lado: la otra instalación cortó el vínculo
  async function fedUnlink(link) { if (link.guest) throw fail('No existe', 404); await gq(`DELETE FROM items WHERE kind='fedlink' AND id=$1`, [link.id]); return { ok: true }; }
  // el pedido de otra instalación, por el número con el que ella lo conoce (pid; los de antes, el id de la fila)
  async function questOf(link, qid) { const q = (await quests()).find((x) => x.from === 'r' + link.id && (x.pid ? x.pid === +qid : x.id === +qid)); if (!q) throw fail('No existe', 404); return q; }
  // pedidos que llegan de otra instalación
  // origins: las direcciones por las que esta instalación se conoce (para saber si un pedido firmado era para ella)
  async function fedAsk(link, b, origins = []) {
    if (!(await enabled())) throw fail('PRO apagado', 403);
    const comm = !link.guest && link.comm != null; // el vínculo es de una comunidad de acá: se les pregunta a sus miembros
    // El pedido puede venir firmado por quien busca. Una firma que no vale se rechaza; sin firma (una instalación de
    // antes) se sigue como siempre. Si lo firmó para otra instalación, llegó pasado por alguien: de acá no sigue viaje,
    // diga lo que diga `hop`. Y el nombre que vale es el firmado, no el que diga quien lo pasa.
    let seeker = null; if (!link.guest && b.seeker != null) { seeker = verifyAsk(b.seeker, b.need); if (!seeker) throw fail('La firma de quien busca no es válida.'); }
    // la dirección propia es la configurada; la del pedido que llega vale solo si no hay ninguna (la elige quien llama)
    const known = [process.env.APP_ORIGIN, await adminSetting('origin')].filter(Boolean); const mine = new Set((known.length ? known : origins).filter(Boolean).map(normAud));
    const direct = +b.hop === 1 && (!seeker || mine.has(seeker.aud));
    // por una puerta pide una sola persona: no hay "en nombre de"
    const anon = !!(seeker && seeker.nameHash); // el nombre llega después, cuando elija un camino
    const behalf = link.guest || anon ? '' : oneLine(seeker && (!direct || b.behalf) ? seeker.name : b.behalf, 80);
    const P = await people();
    const q = await askS('r' + link.id, b.need, { idem: /^[\w-]{8,64}$/.test(String(b.idem || '')) ? String(b.idem) : '', brief: b.brief, shown: (!behalf && !anon) || (seeker && direct) ? await shownFrom(link, b.creds) : null, behalf, seeker, anon,
      // a una comunidad se le pregunta a un salto: cada miembro decide lo suyo y nadie lo pasa más lejos
      maxHop: comm ? 1 : direct ? 2 : 1, peers: comm ? (P.get(U(link.owner))?.active ? [...P.keys()].filter((k) => inComm(k, link.comm, P)) : []) : [U(link.owner)] });
    return { qid: q.pid || q.id, offers: await wireOffers(q, { P, L: await ledger() }) };
  }
  // Lo que viaja de cada camino a otra instalación. Uno que dio fruto lleva además su recibo, con las contrafirmas que
  // tenga: así quien buscó se entera cuando la persona presentada contrafirma.
  async function wireOffers(q, ctx) {
    const out = [];
    for (const o of q.offers.filter((x) => VISIBLE.has(x.state))) { const w = publicOffer(o, q, ctx, true); if (o.state === 'fruto' && o.receipt) { const r = await receiptById(o.receipt); if (r) { w.receipt = withCountersigs(r.text, r.cs); if (r.scred) w.cred = r.scred; } } out.push(w); }
    return out;
  }
  async function fedQuest(link, qid) {
    const q = await questOf(link, qid);
    const ctx = { P: await people(), L: await ledger() }; await sync(q, ctx);
    return { offers: await wireOffers(q, ctx) };
  }
  // del otro lado: quien buscó contrafirma el recibo que le mandó esta instalación
  async function fedCountersign(link, qid, b) {
    const q = await questOf(link, qid); const o = q.offers.find((x) => x.id === +(b || {}).o); if (!o || !o.receipt) throw fail('No existe', 404);
    const s = String((b || {}).s || ''); if (s.length > 1500) throw fail('Pedido inválido.');
    const r = await csSet(o.receipt, (row) => { const c = countersigned(row.payload, withCountersigs(row.text, { s })); if (!c || !c.seeker) throw fail('Esa firma no es de quien buscó.', 409); if (row.cs && row.cs.s) return false; row.cs = { ...(row.cs || {}), s }; return true; });
    if (!r) throw fail('No existe', 404);
    return { ok: true, receipt: withCountersigs(r.text, r.cs) };
  }

  // --- otros verbos ---
  const signals = () => rowsOf('signal');
  async function sendSignal(uid, b = {}) {
    const me = U(uid); const verb = VERBS.includes(b.verb) ? b.verb : ''; if (!verb) throw fail('Pedido inválido.');
    const text = oneLine(b.text, 300); if (text.length < 8) throw fail(verb === 'ask' ? 'Contá un poco más qué querés saber.' : verb === 'pass' ? 'Contá un poco más de qué se trata.' : 'Contá sobre qué querés que responda por vos.');
    const S = await signals(); const month = localDate().slice(0, 7);
    if (S.filter((s) => s.from === me && s.verb === verb && String(s.date || '').slice(0, 7) === month).length >= VERB_MONTH[verb]) throw fail(verb === 'ask' ? `Ya hiciste tus ${VERB_MONTH.ask} preguntas de este mes.` : verb === 'pass' ? `Ya pasaste ${VERB_MONTH.pass} oportunidades este mes.` : `Ya pediste ${VERB_MONTH.vouch} referencias este mes.`, 429);
    const P = await people(); const L = await ledger(); const peers = peersOf(me, P).filter((p) => !isRemote(p)); let to = []; const extra = {};
    if (verb === 'vouch') {
      const target = U(b.to); if (!/^\d+$/.test(String(b.to ?? '')) || !peers.includes(target)) throw fail('Elegí a alguien de tu gente.');
      extra.audience = oneLine(b.audience, 120); if (extra.audience.length < 2) throw fail('Contá ante quién querés que responda por vos.');
      extra.toName = P.get(target)?.name || ''; // a quién se lo pidió (lo ve solo quien pide)
      if ((await prefs(target)).mode !== 'off') to = [{ node: target, state: 'pendiente' }]; // si no participa, no le llega (y quien pide no se entera)
    } else {
      const brief = briefOf(text); const scored = [];
      const look = async (p) => {
        const pf = await prefs(p); if (pf.mode === 'off' || !accepts(pf, brief)) return;
        const c = await contactFor(uidOf(p), me, P); const net = await candidates(uidOf(p), text, c ? [c] : []);
        if (net.probe) return; // nombra a alguien de su red: sería preguntar por una persona
        let self = false; if (pf.self.on && pf.self.text.trim().length >= 3) { try { self = core.whoDoes(text, [{ id: 1, name: '·', canHelp: pf.self.text, closeness: 3 }], {}).hace.length > 0; } catch (_) { /* texto raro */ } }
        const t = trustOf(L.get(me + '>' + p), { prior: await priorOf(me, p, P, L) });
        if (verb === 'pass') { if (self || net.list.length) scored.push({ node: p, rank: t * (self ? 1.5 : 1), self, cands: net.list.map((x) => x.id) }); }
        else scored.push({ node: p, rank: t * (1 + (self ? 1 : 0) + Math.min(1, net.list.length / 3)) }); // a quien más puede saber: lo que hace, y el mundo en el que se mueve
      };
      let k = 0; await Promise.all(Array.from({ length: Math.min(ASK_PARALLEL, peers.length) }, async () => { while (k < peers.length) await look(peers[k++]); })); // de a varios a la vez (en una comunidad son muchos)
      to = scored.sort((a, b2) => b2.rank - a.rank || a.node.localeCompare(b2.node)).slice(0, MAX_ASK).map(({ rank, ...x }) => ({ ...x, state: 'pendiente' }));
    }
    const s = await create('signal', { verb, from: me, text, ...extra, at: new Date().toISOString(), date: localDate(), to });
    const name = P.get(me)?.name || 'Alguien'; const body = text.slice(0, 110);
    to.forEach((x) => notify(x.node, verb === 'ask' ? { title: tx('{0} le pregunta a su gente', name), body, tag: 'sig-' + s.id } : verb === 'pass' ? { title: tx('{0} pasa una oportunidad', name), body, tag: 'sig-' + s.id } : { title: tx('{0} te pide una referencia', name), body: tx('Ante {0}: {1}', extra.audience, body), tag: 'sig-' + s.id }));
    return { id: s.id };
  }
  async function answerSignal(uid, id, b = {}) {
    const me = U(uid); const s = (await signals()).find((x) => x.id === +id); const e = signalOpen(s) && (s.to || []).find((x) => x.node === me && x.state === 'pendiente');
    if (!e) throw fail('Eso ya fue contestado.', 409);
    const P = await people(); const myName = P.get(me)?.name || ''; const out = { ok: true }; e.at = new Date().toISOString();
    if (!b.ok) e.state = 'no'; // quien mandó no se entera
    else if (s.verb === 'ask') {
      const reply = String(b.reply || '').trim().slice(0, REPLY_MAX); if (reply.length < 2) throw fail('Escribí tu respuesta.');
      Object.assign(e, { state: 'respondida', reply }); notify(s.from, { title: tx('{0} te contestó', myName), body: reply.slice(0, 120) });
    } else if (s.verb === 'pass') {
      if (b.self) { if (!e.self) throw fail('Elegí a quién pasársela.'); e.state = 'interesa'; notify(s.from, { title: tx('A {0} le interesa', myName), body: s.text.slice(0, 110) }); }
      else {
        const cand = +b.candidate; if (!(e.cands || []).includes(cand) || !(await candidateCards(uid, [cand])).length) throw fail('Elegí a quién pasársela.');
        Object.assign(e, { state: 'pasada', cand }); notify(s.from, { title: tx('{0} se la pasó a alguien de su red', myName), body: s.text.slice(0, 110) });
        Object.assign(out, { text: s.text, from: P.get(s.from)?.name || '' }); // para armarle el mensaje a esa persona
      }
    } else {
      // responder por alguien: la instalación firma lo que dijo, para el destinatario que nombró quien lo pidió
      const k = await receiptKey(); const payload = { type: VOUCH_TYPE, v: 1, id: 'vc_' + crypto.randomBytes(9).toString('base64url'), issuer: process.env.APP_ORIGIN || (await adminSetting('origin')) || '', voucher: myName, subject: P.get(s.from)?.name || '', audience: s.audience || '', about: s.text, note: oneLine(b.note, 300), date: localDate(), validUntil: localDate(new Date(Date.now() + VOUCH_DAYS * 864e5)) };
      Object.assign(e, { state: 'si', vouch: wpp.signDoc({ priv: k.priv, pub: b64u(rawPub(k.pub)) }, payload), validUntil: payload.validUntil, note: payload.note }); notify(s.from, { title: tx('{0} respondió por vos', myName), body: tx('Ante {0}. Copiá la referencia y mandásela.', s.audience || '') });
    }
    await save('signal', s.id, s); return { ...out, state: e.state };
  }
  async function closeSignal(uid, id) { const s = (await signals()).find((x) => x.id === +id && x.from === U(uid)); if (!s) throw fail('No existe', 404); s.closed = true; await save('signal', s.id, s); return { ok: true }; }
  // Lo que le toca contestar a `uid` (preguntas, oportunidades, pedidos de referencia)
  async function sigInbox(uid, S, P) {
    const me = U(uid); const out = [];
    for (const s of S.filter((x) => signalOpen(x))) {
      const e = (s.to || []).find((x) => x.node === me && x.state === 'pendiente'); if (!e || !P.has(s.from)) continue;
      out.push({ id: s.id, verb: s.verb, who: P.get(s.from).name, text: s.text, audience: s.audience || '', until: new Date(Date.parse(s.at) + SIGNAL_MS).toISOString(), ...(s.verb === 'pass' ? { self: !!e.self, candidates: await candidateCards(uid, e.cands || []) } : {}) });
    }
    return out;
  }
  // Lo que mandó `me` y qué volvió: solo lo que cada uno eligió contestar
  const signalsOf = (me, S, P) => S.filter((s) => s.from === me && !s.closed).sort((a, b) => b.id - a.id).slice(0, 20).map((s) => {
    const nm = (x) => P.get(x.node)?.name || ''; const got = (st) => (s.to || []).filter((x) => x.state === st);
    const base = { id: s.id, verb: s.verb, text: s.text, date: s.date, open: signalOpen(s) };
    if (s.verb === 'ask') return { ...base, replies: got('respondida').map((x) => ({ by: nm(x), text: x.reply })) };
    if (s.verb === 'pass') return { ...base, interested: got('interesa').map(nm), passed: got('pasada').map(nm) };
    const e = (s.to || [])[0] || {}; const yes = e.state === 'si';
    return { ...base, audience: s.audience || '', by: s.toName || nm(e), ...(yes ? { vouch: e.vouch, note: e.note || '', validUntil: e.validUntil } : {}) };
  });
  // --- por dónde anda tu gente ---
  // Cada uno elige, viaje por viaje, si se lo cuenta a su gente. Lo compartido queda en un índice común (solo ciudad,
  // país y fechas de SU viaje; nada de contactos). A quién se le muestra: a tu gente de confianza siempre; a quien solo
  // comparte una comunidad con vos, únicamente si coinciden en el lugar y las fechas.
  const closeTo = (a, b, P) => { const A = P.get(a) || {}, B = P.get(b) || {}; return (A.friends || []).includes(uidOf(b)) || (a === 'u0' ? !B.community && !B.hosted : b === 'u0' ? !A.community && !A.hosted : false); };
  async function tripSync(uid, announce = true) {
    if (!(await enabled())) return; const me = U(uid); const today = localDate();
    const mine = (await runAs(uid, async () => (await pool.query(`SELECT id, data FROM items WHERE kind='trip' AND (data->>'share')::boolean IS TRUE`)).rows.map((r) => ({ trip: r.id, city: r.data.city || '', country: r.data.country || '', from: r.data.from || '', to: r.data.to || r.data.from || '' })))).filter((t) => tripOk(t) && t.to >= today).sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.trip - b.trip)).slice(0, TRIP_MAX); // los próximos: compartir muchos viajes a la vez sería tantear dónde está cada uno
    const key = (t) => [t.trip, t.city, t.country, t.from, t.to].join('|'); const want = new Map(mine.map((t) => [key(t), t]));
    const told = new Set(); // viajes que ya se avisaron: cambiarles la fecha o la ciudad no vuelve a avisar
    for (const r of (await gq(`SELECT id, data FROM items WHERE kind='tripshare' AND data->>'owner'=$1`, [me])).rows) { told.add(r.data.trip); if (want.has(key(r.data))) want.delete(key(r.data)); else await gq(`DELETE FROM items WHERE id=$1 AND kind='tripshare'`, [r.id]); }
    const added = [...want.values()]; for (const t of added) await create('tripshare', { owner: me, ...t });
    const fresh = added.filter((t) => !told.has(t.trip));
    if (!announce || !fresh.length) return;
    const P = await people(); const name = P.get(me)?.name || ''; const t = fresh[0];
    peersOf(me, P).filter((p) => !isRemote(p) && closeTo(me, p, P)).slice(0, 25).forEach((p) => notify(p, { title: tx('{0} va a estar en {1}', name, t.city || t.country), body: t.from === t.to ? tx('El {0}. Lo ves en la red de agentes.', t.from) : tx('Del {0} al {1}. Lo ves en la red de agentes.', t.from, t.to), tag: 'trip-' + me + '-' + t.trip }));
  }
  async function around(uid, P) {
    const me = U(uid); const today = localDate(); const peers = new Set(peersOf(me, P).filter((p) => !isRemote(p))); if (!peers.size) return [];
    const rows = (await gq(`SELECT data FROM items WHERE kind='tripshare'`)).rows.map((r) => r.data).filter((t) => peers.has(t.owner) && tripOk(t) && t.to >= today); if (!rows.length) return [];
    const mine = await runAs(uid, async () => ({ trips: (await pool.query(`SELECT data FROM items WHERE kind='trip'`)).rows.map((r) => r.data).filter((t) => String(t.to || t.from || '') >= today), cities: (await pool.query(`SELECT data->>'city' AS city FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt') AND COALESCE(data->>'city','') <> ''`)).rows.map((r) => core.norm(r.city)) }));
    // a quien solo comparte una comunidad se le muestra si coinciden en la misma ciudad (el país solo no alcanza)
    const sameCity = (m, t) => !!core.norm(t.city) && core.norm(m.city) === core.norm(t.city);
    return rows.map((t) => ({ t, both: mine.trips.some((m) => overlap(m, t)), city: mine.trips.some((m) => overlap(m, t) && sameCity(m, t)) })).filter((x) => closeTo(me, x.t.owner, P) || x.city)
      .map(({ t, both }) => ({ name: P.get(t.owner)?.name || '', city: t.city, country: t.country, from: t.from, to: t.to, both, there: t.city ? mine.cities.filter((c) => c === core.norm(t.city)).length : 0 }))
      .sort((a, b) => String(a.from).localeCompare(String(b.from))).slice(0, 20);
  }

  // --- la puerta: agentes de afuera ---
  // La clave del agente de cada uno (se crea la primera vez que hace falta). Va en su tarjeta, y ata a esa persona las
  // credenciales que muestra.
  const agentKey = (node) => runAs(uidOf(node), async () => (await getSetting('agentKey')) || serial('agentKey:' + U(uidOf(node)), () => runAs(uidOf(node), async () => {
    const cur = await getSetting('agentKey'); if (cur) return cur; // otro proceso la creó mientras se esperaba el candado
    const k = crypto.generateKeyPairSync('ed25519'); const v = { pub: b64u(rawPub(k.publicKey.export({ type: 'spki', format: 'pem' }))), priv: k.privateKey.export({ type: 'pkcs8', format: 'pem' }), at: new Date().toISOString() };
    await d.setSetting('agentKey', v); return v;
  })));
  async function newDoor(uid, name0) {
    const name = String(name0 || '').trim().replace(/\s+/g, ' ').slice(0, 80); if (name.length < 2) throw fail('Contá de quién es el agente.');
    if ((await links()).filter((l) => +l.owner === uid && l.guest).length >= DOOR_MAX) throw fail(`Podés tener hasta ${DOOR_MAX} puertas abiertas. Cerrá alguna para abrir otra.`, 409);
    const token = crypto.randomBytes(24).toString('hex');
    const l = await create('fedlink', { owner: uid, status: 'activo', guest: true, name, inHash: sha256(token), createdAt: new Date().toISOString() });
    return { id: l.id, name, path: '/puerta/' + token };
  }
  const doorByToken = async (tok) => { const l = await linkByBearer(tok); return l && l.guest && (await enabled()) ? l : null; };
  const touchDoor = async (l) => { const day = localDate(); if (String(l.lastUsed || '') !== day) { l.lastUsed = day; await save('fedlink', l.id, l); } };
  // La tarjeta de la puerta: de quién es, para quién, qué se puede pedir y con qué reglas. Firmada por la instalación.
  async function doorCard(link, origin) {
    const P = await people(); const owner = U(link.owner); const k = await receiptKey();
    return signCard(k.priv, { type: 'wpp.agent-card', wpp: WPP_VERSION, agent: P.get(owner)?.name || '', for: link.name || '', installation: origin, key: (await agentKey(owner)).pub, installationKey: b64u(rawPub(k.pub)),
      tools: DOOR_TOOLS.map((t) => t.name), mcp: 'POST to this same URL (JSON-RPC, Model Context Protocol)',
      a2a: { version: A2A_VERSION, card: 'GET <this URL>/.well-known/agent-card.json', endpoint: 'POST <this URL>/a2a (JSON-RPC, Agent2Agent)' },
      http: { auth: 'Authorization: Bearer <the token at the end of this URL>', ask: origin + '/api/fed/ask', state: origin + '/api/fed/quest/{id}', pick: origin + '/api/fed/quest/{id}/pick', withdraw: origin + '/api/fed/quest/{id}/withdraw', outcome: origin + '/api/fed/quest/{id}/outcome' },
      limits: { asksPerMonth: QUEST_BASE, hops: 2, needChars: [8, 300], decisionHours: HOLD_MS / 3600e3 },
      rules: ['Answers are coarse: whether a path exists and how close it is. Never who.', 'A person is named only after they said yes to that introduction.', 'Asks that name or pinpoint a person are not answered.', 'A human decides every introduction; no tool can decide for the owner.', 'No answer never means nobody: the agent sometimes stays silent.'] });
  }
  // La tarjeta de la puerta para un agente que habla A2A. base: la dirección de la puerta (que es la llave: quien lee
  // esta tarjeta ya la tiene, por eso acá sí figura).
  async function doorA2ACard(link, base) {
    const P = await people(); const owner = P.get(U(link.owner))?.name || 'someone';
    return { name: `${owner}: warm introductions`, description: `Ask whether the network of ${owner} reaches someone who fits a need. This door was opened for ${link.name || 'one person'}. Answers are coarse (a path exists and how close it is, never who); a person is named only after they agreed to that introduction; a human decides every introduction, so a task can stay working for hours.`,
      supportedInterfaces: [{ url: base + '/a2a', protocolBinding: 'JSONRPC', protocolVersion: A2A_VERSION }], version: WPP_VERSION,
      capabilities: { streaming: false, pushNotifications: false, extensions: [{ uri: A2A_EXT, description: 'Warm Path Protocol over A2A: an ask is a task; picks and outcomes are data parts; paths come back as a data artifact.', required: false }] },
      defaultInputModes: ['text/plain', 'application/json'], defaultOutputModes: ['application/json', 'text/plain'],
      skills: [{ id: 'find_path', name: 'Find a warm path', description: 'Send who you need to reach, as text or as a data part {"need": "...", "intent": "advice|service|job|investment|partner|sales", "urgency": "now|normal|no_rush"}. Do not name a specific person: asks that name or pinpoint someone are never answered. Then, on the same task: {"action":"pick","path":id}, {"action":"withdraw","path":id}, {"action":"outcome","path":id,"useful":true|false}.', tags: ['introductions', 'network', 'warm-path-protocol'], examples: ['someone who has opened operations in Mexico'], inputModes: ['text/plain', 'application/json'], outputModes: ['application/json'] }] };
  }
  // Un mensaje de A2A (JSON-RPC) por la puerta → la respuesta. version: lo que dice la cabecera A2A-Version.
  async function doorA2A(link, m, version) {
    const id = m && m.id != null ? m.id : null; const err = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } }); const ok = (result) => ({ jsonrpc: '2.0', id, result });
    if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return err(-32600, 'Invalid request');
    if (String(version || '') !== A2A_VERSION) return err(-32009, `This agent speaks A2A ${A2A_VERSION}: send the header A2A-Version: ${A2A_VERSION}.`);
    await touchDoor(link); const me = 'r' + link.id; const p = m.params && typeof m.params === 'object' ? m.params : {};
    const taskOf = async (qid) => { const q = await questOf(link, qid); const ctx = { P: await people(), L: await ledger() }; await sync(q, ctx); return { q, task: a2aTask(q.pid || q.id, q.need, wpp.responseToWire({ offers: q.offers.filter((o) => VISIBLE.has(o.state)).map((o) => publicOffer(o, q, ctx, true)) }).offers, !!q.closed) }; };
    const find = async (qid) => { try { return await taskOf(qid); } catch (e) { if (e.status === 404) return null; throw e; } };
    try {
      if (m.method === 'GetTask') { const t = /^\d{1,16}$/.test(String(p.id || '')) ? await find(p.id) : null; return t ? ok(t.task) : err(-32001, 'Task not found'); }
      if (m.method === 'CancelTask') {
        const t = /^\d{1,16}$/.test(String(p.id || '')) ? await find(p.id) : null; if (!t) return err(-32001, 'Task not found');
        if (A2A_TERMINAL.includes(t.task.status.state)) return err(-32002, 'That task already ended.');
        await serial('q:' + t.q.id, () => closeQuest(me, t.q.id)); return ok((await taskOf(p.id)).task);
      }
      if (m.method === 'SendMessage') {
        const msg = p.message; if (!msg || typeof msg !== 'object' || msg.role !== 'ROLE_USER' || !Array.isArray(msg.parts) || !msg.parts.length || typeof msg.messageId !== 'string') return err(-32602, 'A message needs messageId, role "ROLE_USER" and at least one part.');
        const data = (msg.parts.find((x) => x && x.data && typeof x.data === 'object' && !Array.isArray(x.data)) || {}).data || {}; const text = msg.parts.filter((x) => x && typeof x.text === 'string').map((x) => x.text).join(' ');
        if (msg.taskId == null) { // un pedido nuevo: una tarea nueva
          try { const r = await fedAsk(link, { need: typeof data.need === 'string' ? data.need : text, hop: 1, brief: { intent: data.intent, urgency: data.urgency } }); return ok({ task: (await taskOf(r.qid)).task }); }
          catch (e) { if (!e.status) throw e; return ok({ message: a2aMessage(e.status === 429 ? 'Monthly quota used. Asks are limited so nobody can sweep a network.' : 'The ask needs more detail: 8 to 300 characters describing who you need, as text or as a data part {"need": "..."}.') }); }
        }
        const t = /^\d{1,16}$/.test(String(msg.taskId)) ? await find(msg.taskId) : null; if (!t) return err(-32001, 'Task not found');
        if (msg.contextId != null && msg.contextId !== t.task.contextId) return err(-32602, 'contextId does not belong to that task.');
        if (A2A_TERMINAL.includes(t.task.status.state)) return err(-32004, 'That task ended and cannot accept further messages.');
        const path = +data.path;
        try {
          if (data.action === 'pick') await pickS(me, t.q.id, path);
          else if (data.action === 'withdraw') await serial('q:' + t.q.id, () => withdraw(me, t.q.id, path));
          else if (data.action === 'outcome') await outcomeS(me, t.q.id, path, data.useful === true);
          else return err(-32602, 'Send a data part with "action": "pick", "withdraw" or "outcome", and "path": the id of a path of this task.');
        } catch (e) { if (!e.status) throw e; return err(-32602, e.status === 409 ? 'That path is not in a state that allows this.' : 'That path does not exist.'); }
        return ok({ task: (await taskOf(msg.taskId)).task });
      }
      if (['SendStreamingMessage', 'SubscribeToTask', 'ListTasks', 'GetExtendedAgentCard', 'CreateTaskPushNotificationConfig', 'GetTaskPushNotificationConfig', 'ListTaskPushNotificationConfigs', 'DeleteTaskPushNotificationConfig'].includes(m.method)) return err(-32004, 'This agent does not support ' + m.method + '.');
      return err(-32601, 'Method not found: ' + m.method.slice(0, 60));
    } catch (e) { if (e.status === 403) return err(-32004, 'The agent network is off on this installation.'); throw e; }
  }
  // Lo que cualquier instalación dice de sí (§13.6): versiones, qué soporta, límites y la clave con la que firma. De personas, nada.
  async function wellKnown(origin) {
    if (!(await enabled())) return null;
    return { wpp: ['0.1', WPP_VERSION], installation: origin, features: FEATURES, limits: { hops: 2, asksPerMonth: QUEST_BASE, pairAsksPer30Days: PAIR_CAP, needChars: [8, 300] }, keys: { receipts: await (async () => { const raw = b64u(rawPub((await receiptKey()).pub)); return { alg: 'Ed25519', key: raw, pem: (await receiptKey()).pub, jwk: wpp.jwkOf(raw), thumbprint: wpp.thumbprint(raw) }; })(), requests: await (async () => { const fk = await fedKeys(); return { alg: 'Ed25519', key: fk.keys[fk.cur].pub, kid: fk.cur, jwk: wpp.jwkOf(fk.keys[fk.cur].pub) }; })(), jwks: origin + '/.well-known/jwks.json' }, verify: origin + '/api/public/receipts/verify' };
  }
  const doorQuests = async (link) => { const ctx = { P: await people(), L: await ledger() }; const mine = (await quests()).filter((q) => q.from === 'r' + link.id && !q.closed).sort((a, b) => b.id - a.id).slice(0, 20); for (const q of mine) await sync(q, ctx); return mine.map((q) => ({ id: q.pid || q.id, need: q.need, offers: q.offers.filter((o) => VISIBLE.has(o.state)).map((o) => publicOffer(o, q, ctx, true)) })); };
  // Sin camino a la vista se dice siempre lo mismo: si no, la respuesta contaría si la red del dueño encajó antes de que él decida
  const NO_PATH = 'No paths yet. Owners are usually asked before anything is answered, so one may appear later: check list_paths. No answer never means nobody.';
  const doorLine = (o) => `  - path ${o.id}: ${o.hops} hop${o.hops > 1 ? 's' : ''}, ${o.strength === 'cercano' ? 'close relationship' : 'acquaintance'}, ${DOOR_STATE[o.state] || o.state}${o.revealed ? ` — introduced to ${o.revealed.target} by ${o.revealed.holder}` : ''}`;
  // Una herramienta llamada por la puerta → { text } o { error }
  async function doorCall(link, name, a = {}) {
    try {
      await touchDoor(link);
      if (name === 'find_path') {
        const r = await fedAsk(link, { need: a.need, hop: 1, brief: { intent: a.intent, urgency: a.urgency } }); const q = (await doorQuests(link)).find((x) => x.id === r.qid);
        return { text: `Ask ${r.qid} sent.\n` + (q && q.offers.length ? q.offers.map(doorLine).join('\n') + '\nUse pick_path on an available path.' : NO_PATH) };
      }
      if (name === 'list_paths') { const qs = await doorQuests(link); return { text: qs.length ? qs.map((q) => `[ask ${q.id}] "${q.need}"\n` + (q.offers.length ? q.offers.map(doorLine).join('\n') : '  - no paths yet')).join('\n') : 'No asks yet. Use find_path.' }; }
      if (name === 'pick_path') { await pickS('r' + link.id, (await questOf(link, a.ask)).id, a.path); return { text: 'Picked. The introducer has 48 hours to accept and then asks the third person, who decides for themselves. Check list_paths.' }; }
      if (name === 'withdraw_path') { const id = (await questOf(link, a.ask)).id; await serial('q:' + id, () => withdraw('r' + link.id, id, a.path)); return { text: 'Withdrawn. Nobody loses trust. You can pick another available path of this ask.' }; }
      if (name === 'report_outcome') { await outcomeS('r' + link.id, (await questOf(link, a.ask)).id, a.path, a.useful === true); return { text: 'Thanks: noted.' }; }
      return { error: 'Unknown tool' };
    } catch (e) { if (!e.status) throw e; return { error: e.status === 429 ? 'Monthly quota used. Asks are limited so nobody can sweep a network.' : e.status === 404 ? 'That ask or path does not exist.' : e.status === 409 ? 'That path is not in a state that allows this.' : 'The ask needs more detail (8 to 300 characters, describing who you need).' }; }
  }

  // las mismas operaciones, de a una por persona (cupos) o por pedido (respuestas)
  const askS = (asker, need, opts) => serial('ask:' + asker, () => scoped(() => createQuest(asker, need, opts)));
  const pickS = (asker, q, o, reveal) => serial('q:' + +q, () => pick(asker, q, o, reveal));
  const outcomeS = (asker, q, o, ok) => serial('q:' + +q, () => outcome(asker, q, o, ok));
  const answerS = (uid, q, o, body) => serial('q:' + +q, () => answer(uid, q, o, body));

  // --- decidir con un toque, desde el link ---
  async function decisionFor(token) {
    if (!(await enabled())) throw fail('La red de agentes está apagada.', 403);
    const t = readDecision(await noiseSecret(), token); if (!t) throw fail('Este link ya no sirve.', 404);
    const q = (await quests()).find((x) => x.id === t.q); const o = q && (q.offers || []).find((x) => x.id === t.o);
    if (!o) throw fail('Ese pedido ya no existe.', 404);
    const ctx = { P: await people(), L: await ledger() }; await sync(q, ctx);
    return { t, q, o, ctx, item: (await inboxOf(t.u, [q], ctx)).find((x) => x.o === t.o && x.kind === t.k) || null };
  }
  async function decisionView(token) {
    const { t, q, o, ctx, item } = await decisionFor(token);
    const out = { kind: t.k, need: q.need, brief: briefOf(q.need, q.brief), ...(q.shown && q.shown.n ? { shown: q.shown } : {}), me: ctx.P.get(U(t.u))?.name || '' };
    if (item) return { ...out, open: true, ...(item.blind ? { blind: true } : {}), self: !!item.self, who: item.who, voucher: item.voucher || '', reason: item.reason, deadline: item.deadline, candidates: (item.candidates || []).map(({ id, name, what, note }) => ({ id, name, what, note })) };
    Object.assign(out, { open: false, state: o.state });
    // ya aceptó presentar: el mensaje listo para mandarle a la persona, con su link para que responda
    if (t.k === 'hold' && o.intro && o.state === 'aceptada') {
      const kit = await runAs(t.u, async () => {
        const i = (await pool.query(`SELECT data FROM items WHERE id=$1 AND kind='intro'`, [o.intro])).rows[0]?.data; if (!i || !i.optin || !i.optin.b) return null;
        const c = (await pool.query(`SELECT data FROM items WHERE id=$1 AND kind='contact'`, [+i.b])).rows[0]?.data || {};
        const ms = core.methodsOf(c); const wa = ms.find((m) => m.type === 'whatsapp') || ms.find((m) => m.type === 'phone');
        return { target: c.name || '', phone: wa ? core.digits(wa.value) : '', si: '/si/' + i.optin.b.token, answer: i.optin.b.answer || '' };
      });
      if (kit) out.send = kit;
    }
    return out;
  }
  async function decide(token, b = {}) {
    const { t, o, item } = await decisionFor(token);
    if (!item) throw fail('Eso ya fue contestado.', 409);
    if (item.blind) throw fail('Para elegir a quién presentar, abrilo en la app.', 409);
    const choice = String(b.choice || ''); if (!['yes', 'no', 'spam'].includes(choice) || (choice === 'spam' && t.k !== 'hold')) throw fail('Elegí una opción.');
    let candidate = +b.candidate || 0;
    if (t.k === 'hold' && choice === 'yes' && !candidate) candidate = (item.candidates || [])[0]?.id || 0; // un toque: la primera que propone tu agente
    const r = await answerS(t.u, t.q, t.o, { ok: choice === 'yes', spam: choice === 'spam', candidate });
    const done = choice === 'yes' ? (t.k === 'pre' ? 'Listo: le avisé que hay un camino.' : t.k === 'vouch' ? 'Listo: le pasaste el pedido.' : '') : choice === 'spam' ? 'Listo: lo marcaste como pedido basura.' : t.k === 'pre' ? 'Listo: no se entera de nada.' : t.k === 'vouch' ? 'Listo: no pasaste el pedido.' : 'Listo: le avisé que no encaja.';
    const selfYes = o.self && choice === 'yes';
    return { ok: true, done: selfYes ? (t.k === 'pre' ? 'Listo: sabe que podés ayudar. Si te elige, te pregunto antes de pasarle tu mail.' : 'Listo: le pasé tu nombre y tu mail.') : done, state: r.state, kind: t.k, open: t.k === 'hold' && choice === 'yes' && !o.self ? '/ok/' + token : '', target: t.k === 'hold' && choice === 'yes' ? (item.candidates.find((c) => c.id === candidate) || {}).name || '' : '' };
  }

  const receiptPublicKey = async () => (await receiptKey()).pub;
  // Las claves públicas de la instalación como JWK Set: con la primera firma lo que emite; con la otra, sus pedidos
  const jwkSet = async () => { if (!(await enabled())) return null; const fk = await fedKeys(); return wpp.jwks([{ raw: b64u(rawPub((await receiptKey()).pub)) }, { raw: fk.keys[fk.cur].pub }]); };
  // → el contenido si lo firmó esta instalación (y, si es un recibo, quién lo contrafirmó); o null
  const checkReceipt = async (text) => verifyReceipt((await receiptKey()).pub, splitReceipt(text).text);
  // Un recibo que firmó otra instalación se comprueba con la clave que publica esa dirección, si es una con la que hay un vínculo
  const checkReceiptFull = async (text) => {
    const sp = splitReceipt(text); let receipt = verifyReceipt((await receiptKey()).pub, sp.text); let issuedBy = '';
    if (!receipt) {
      const issuer = normAud(wpp.peekIssuer(sp.text)); // quién dice que lo firmó (todavía sin comprobar)
      const l = issuer && (await links()).find((x) => x.status === 'activo' && !x.guest && normAud(x.url) === issuer); const pem = l ? await peerKey(l) : null;
      receipt = pem ? verifyReceipt(pem, sp.text) : null; if (receipt) issuedBy = issuer;
    }
    if (!receipt) return null; const cs = countersigned(receipt, text); return { receipt, ...(cs ? { countersigned: cs } : {}), ...(issuedBy ? { issuedBy } : {}) };
  };
  // el recibo de una presentación, para la persona presentada (desde su link): solo si existe
  const receiptFor = async (qid, oid) => { const r = (await rowsOf('receipt')).find((x) => x.q === +qid && x.o === +oid); return r ? withCountersigs(r.text, r.cs) : ''; };
  return { touchQuest, fedPoke, optoutAdd, optoutRemove, optedOutHere, keysOfContact, fedOptout, fedOptoutEval, rateHit, touchDoor, doorA2A, doorA2ACard, weekFor, sendSignal: (uid, b) => serial('sig:' + U(uid), () => scoped(() => sendSignal(uid, b))), answerSignal: (uid, id, b) => serial('s:' + +id, () => answerSignal(uid, id, b)), closeSignal, tripSync, newDoor: (uid, name) => serial('door:' + U(uid), () => newDoor(uid, name)), doorByToken, doorCard, doorCall, wellKnown, doorTools: () => DOOR_TOOLS, receiptPublicKey, checkReceipt, receiptFor, decisionView, decide, signDecision: async (x) => signDecision(await noiseSecret(), x), enabled, stateFor: (uid) => scoped(() => stateFor(uid)), badge: (uid) => scoped(() => badge(uid)), createQuest: (uid, need, brief) => askS(U(uid), need, { brief }), pick: (uid, q, o) => pickS(U(uid), q, o), answer: answerS, outcome: (uid, q, o, ok) => outcomeS(U(uid), q, o, ok), closeQuest: (uid, q) => serial('q:' + +q, () => closeQuest(U(uid), q)), setStanding: (uid, q, on) => serial('ask:' + U(uid), () => setStanding(U(uid), q, on)), setPrefs, tick: () => scoped(tick),
    jwkSet, newLink, joinLink, dropLink, fedJoin, linkByBearer, linkBySignature, fedRotate, rotateKey, checkReceiptFull, fedAsk, fedQuest, fedCountersign, ownSigDue, countersignOwn: (q, o, t) => countersignOwn(q, o, t), fedPick: async (link, q, o, reveal) => pickS('r' + link.id, (await questOf(link, q)).id, o, link.guest ? null : reveal), fedOutcome: async (link, q, o, ok) => outcomeS('r' + link.id, (await questOf(link, q)).id, o, ok),
    fedWithdraw: async (link, q, o) => { const id = (await questOf(link, q)).id; return serial('q:' + id, () => withdraw('r' + link.id, id, o)); }, confirmLink,
    withdraw: (uid, q, o) => serial('q:' + +q, () => withdraw(U(uid), q, o)),
    fedClose: async (link, q) => { const id = (await questOf(link, q)).id; return serial('q:' + id, () => closeQuest('r' + link.id, id)); }, fedUnlink };
};
// El motivo que se guarda en una intro de la red de agentes ("Busca: …"), en el idioma de quien abre el link
const introWhy = (why, __) => { const m = /^Busca: ([\s\S]*)$/.exec(String(why || '')); return m ? __('Busca: {0}', m[1]) : String(why || ''); };
Object.assign(module.exports, { evidenceOf, originPrior, credBonusOf, CRED_PEER_MAX, helpWeight, UNCONF_MAX, noteW, wpp, a2aTask, A2A_VERSION, A2A_EXT, signRequest, verifyRequest, digestOf, signAsk, verifyAsk, ASK_SIG_S, normNeed, inComm, derivedKey, nameHashOf, revealedName, pruneQuest, PRUNE_CANDS_MS, PRUNE_MS, supportsIn, FEATURES, countersign, countersigned, splitReceipt, withCountersigs, newKeyPair, keyId, sameNeed, placeKeysOf, holdStep, HOLD_MIN_MS, HOLD_MAX_MS, LIVE_PICK, needTopic, topicOfNeed, identifies, WHY_CODE, faultOf, newId, STAND_JITTER_MS, PAIR_MS, AUTO_K, TRIP_MAX, WPP_VERSION, STAND_LIFE_MS, REMOTE_MONTH, introWhy, tripOk, weekDigest, VERBS, VERB_MONTH, SIGNAL_MS, signalOpen, overlap, samePlace, CRED_TYPE, VOUCH_TYPE, present, checkPresentation, shownOf, credBonus, credFresh, monthsAgo, CRED_SHOW, CRED_BONUS_MAX, signCard, verifyCard, keyId, rawPub, pemOfRaw, DOOR_TOOLS, DOOR_MAX, WPP_VERSION, briefOf, accepts, INTENTS, URGENCY, standingOn, standingDue, STAND_MS, STAND_EVERY_MS, STAND_MAX, signReceipt, verifyReceipt, RECEIPT_TYPE, SELF_MAX, MAX_ASK, blankProfile, pickable, BLIND_BLANKS, BLIND_WEEK, BLIND_PER_QUEST, pulse, weekStart, signDecision, readDecision, DECIDE_MS, ASK_MS, AVAIL_MS, ACCEPT_MS, offerScore, HOP, aged, knownTo, VOUCH_CLOSE, helpedOf, noiseKey, note, pinpoints, sameAsk, toks, jaccard, score, trustOf, reasonOf, quotaMax, noisy, namesSomeone, eligible, meetings, priority, rankCands, strengthOf, autoOk, staleNote, topicOf, topicFor, emptyStats, SALES, HOLD_MS, QUEST_BASE, PAIR_CAP });
