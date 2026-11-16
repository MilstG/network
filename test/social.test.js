// Red PRO como capa social entre agentes: búsquedas en pie, de qué se trata un pedido, la puerta para otros agentes,
// credenciales sin nombres, otros verbos (preguntar, pasar una oportunidad, responder por alguien, viajes) y el
// resumen de la semana. Acá van las reglas que no necesitan base.
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../agents.js');

test('búsqueda en pie: dura 90 días, una vuelta por día, y cerrada deja de estarlo', () => {
  const now = Date.parse('2026-11-13T12:00:00Z'); const iso = (ms) => new Date(ms).toISOString();
  const q = { standing: { since: iso(now), until: iso(now + A.STAND_MS), checkedAt: iso(now) } };
  assert.equal(A.STAND_MS, 90 * 864e5); assert.equal(A.STAND_MAX, 3);
  assert.equal(A.standingOn(q, now), true);
  assert.equal(A.standingOn(q, now + A.STAND_MS + 1), false, 'vence sola');
  assert.equal(A.standingOn({ ...q, closed: true }, now), false, 'archivada no sigue en pie');
  assert.equal(A.standingOn({}, now), false); assert.equal(A.standingOn(null, now), false);
  assert.equal(A.standingDue(q, now + 3600e3), false, 'no vuelve a preguntar en el momento: recién al otro día');
  assert.equal(A.standingDue(q, now + A.STAND_EVERY_MS), true);
  assert.equal(A.standingDue({ ...q, closed: true }, now + A.STAND_EVERY_MS), false);
});

test('de qué se trata un pedido: para qué es y si apura', () => {
  assert.deepEqual(A.briefOf('alguien que haya abierto operación en México'), { intent: '', urgency: 'normal' });
  assert.deepEqual(A.briefOf('un abogado societario', { intent: 'servicio', urgency: 'ya' }), { intent: 'servicio', urgency: 'ya' });
  assert.deepEqual(A.briefOf('un abogado societario', { intent: 'cualquiera', urgency: 'ayer' }), { intent: '', urgency: 'normal' }, 'lo que no se conoce se ignora');
  assert.equal(A.briefOf('quiero venderle mi software a bancos', { intent: 'consejo' }).intent, 'venta', 'decir "consejo" no esconde una venta');
  assert.equal(A.briefOf('inversores para levantar una ronda seed', { intent: 'consejo' }).intent, 'inversion');
  assert.equal(A.briefOf('looking for angel investors').intent, 'inversion', 'también en inglés');
  assert.equal(A.briefOf('quiero contratar un diseñador senior').intent, 'trabajo');
  assert.equal(A.briefOf('alguien que haya vendido una empresa').intent, '', 'haber vendido no es vender');
  assert.equal(A.briefOf('alguien que sepa de inversiones inmobiliarias').intent, '', 'saber de inversiones no es pedir inversión');
  assert.equal(A.briefOf('x', null).urgency, 'normal');
});

test('cada agente descarta lo que su dueño no acepta', () => {
  const def = { sales: false, jobs: true, funding: true };
  assert.equal(A.accepts(def, { intent: 'venta' }), false, 'ventas: apagado por defecto');
  assert.equal(A.accepts({ ...def, sales: true }, { intent: 'venta' }), true);
  assert.equal(A.accepts(def, { intent: 'trabajo' }), true); assert.equal(A.accepts({ ...def, jobs: false }, { intent: 'trabajo' }), false);
  assert.equal(A.accepts(def, { intent: 'inversion' }), true); assert.equal(A.accepts({ ...def, funding: false }, { intent: 'inversion' }), false);
  assert.equal(A.accepts({ sales: false }, { intent: 'trabajo' }), true, 'reglas viejas (sin el dato): se acepta');
  for (const intent of ['consejo', 'servicio', 'socio', '']) assert.equal(A.accepts({ sales: false, jobs: false, funding: false }, { intent }), true, intent);
});

// ---------- la puerta ----------
const crypto = require('crypto');
const pair = () => { const k = crypto.generateKeyPairSync('ed25519'); return { pub: k.publicKey.export({ type: 'spki', format: 'pem' }), priv: k.privateKey.export({ type: 'pkcs8', format: 'pem' }) }; };
const agentOf = (k) => ({ pub: A.rawPub(k.pub).toString('base64url'), priv: k.priv });

test('la tarjeta de una puerta va firmada: cambiarle algo la invalida', () => {
  const inst = pair(), other = pair();
  const card = A.signCard(inst.priv, { type: 'wpp.agent-card', wpp: A.WPP_VERSION, agent: 'Ana', for: 'Marta', limits: { hops: 2, asksPerMonth: 3 }, tools: ['find_path'] });
  assert.equal(A.verifyCard(inst.pub, card), true);
  assert.equal(A.verifyCard(inst.pub, JSON.parse(JSON.stringify(card))), true, 'aguanta ir y volver por JSON');
  assert.equal(A.verifyCard(inst.pub, { ...card, limits: { asksPerMonth: 3, hops: 2 } }), true, 'el orden de las claves no importa');
  assert.equal(A.verifyCard(inst.pub, { ...card, for: 'Otra' }), false);
  assert.equal(A.verifyCard(inst.pub, { ...card, limits: { hops: 9, asksPerMonth: 3 } }), false, 'también lo de adentro');
  assert.equal(A.verifyCard(other.pub, card), false, 'la firma de otra instalación no sirve');
  assert.equal(A.verifyCard(inst.pub, { ...card, sig: undefined }), false); assert.equal(A.verifyCard(inst.pub, null), false);
});
test('lo que puede hacer un agente de afuera: pedir, mirar, elegir y contar; nada que decida por el dueño', () => {
  assert.deepEqual(A.DOOR_TOOLS.map((t) => t.name), ['find_path', 'list_paths', 'pick_path', 'withdraw_path', 'report_outcome']);
  assert.ok(!A.DOOR_TOOLS.some((t) => /answer|decide|accept|approve/.test(t.name)));
  for (const t of A.DOOR_TOOLS) assert.equal(t.inputSchema.additionalProperties, false, t.name);
});

// ---------- credenciales ----------
test('una credencial no dice con quién; mostrarla la ata a quien la tiene, al destinatario y a una hora', () => {
  const inst = pair(), ana = agentOf(pair()), eva = agentOf(pair()); const now = Date.parse('2026-11-13T12:00:00Z');
  const payload = { type: A.CRED_TYPE, v: 1, id: 'cr_x', issuer: 'https://red.ejemplo', role: 'connector', topic: 'finanzas', month: '2026-10', holder: A.keyId(ana.pub) };
  const cred = A.signReceipt(inst.priv, payload);
  assert.deepEqual(A.verifyReceipt(inst.pub, cred), payload, 'se comprueba como un recibo');
  assert.deepEqual(Object.keys(payload).sort(), ['holder', 'id', 'issuer', 'month', 'role', 'topic', 'type', 'v'], 'ni nombres ni fechas exactas');
  const shown = A.present(ana, cred, 'node:u3', now);
  assert.deepEqual(A.checkPresentation(inst.pub, shown, 'node:u3', now + 60e3), payload);
  assert.equal(A.checkPresentation(inst.pub, shown, 'node:u4', now), null, 'para otro destinatario no vale');
  assert.equal(A.checkPresentation(inst.pub, shown, 'node:u3', now + 2 * 3600e3), null, 'vence en una hora');
  assert.equal(A.checkPresentation(pair().pub, shown, 'node:u3', now), null, 'firmada por otra instalación no vale');
  assert.equal(A.checkPresentation(inst.pub, A.present(eva, cred, 'node:u3', now), 'node:u3', now), null, 'otra persona no puede mostrarla como propia');
  const old = A.signReceipt(inst.priv, { ...payload, month: '2024-01' });
  assert.equal(A.checkPresentation(inst.pub, A.present(ana, old, 'node:u3', now), 'node:u3', now), null, 'después de dos años ya no cuenta');
  assert.equal(A.checkPresentation(inst.pub, A.present(ana, A.signReceipt(inst.priv, { ...payload, type: A.RECEIPT_TYPE }), 'node:u3', now), 'node:u3', now), null, 'un recibo con nombres no es una credencial');
  for (const bad of ['', 'a~b~c~d', cred, null]) assert.equal(A.checkPresentation(inst.pub, bad, 'node:u3', now), null);
});
test('lo que ve quien recibe el pedido: cuántas y de qué temas; suman poco y con tope', () => {
  assert.deepEqual(A.shownOf([{ topic: 'finanzas' }, { topic: 'legal' }, { topic: 'finanzas' }, null]), { n: 3, topics: ['finanzas', 'legal'] });
  assert.equal(A.shownOf(Array.from({ length: 9 }, () => ({ topic: 'x' }))).n, A.CRED_SHOW, 'como mucho cinco');
  assert.deepEqual(A.shownOf([]), { n: 0, topics: [] });
  assert.equal(A.credBonus(0), 0); assert.equal(A.credBonus(1), 0.05); assert.equal(A.credBonus(50), A.CRED_BONUS_MAX); assert.equal(A.credBonus(undefined), 0);
  assert.ok(A.score({}, 0.6 + A.CRED_BONUS_MAX) < A.score({ kept: 2, fruit: 1 }, 0.6), 'lo que pasó entre ustedes pesa más que cualquier credencial');
});
test('la instalación solo firma tres cosas: recibo, credencial y referencia', () => {
  const inst = pair();
  for (const type of [A.RECEIPT_TYPE, A.CRED_TYPE, A.VOUCH_TYPE]) assert.ok(A.verifyReceipt(inst.pub, A.signReceipt(inst.priv, { type, v: 1 })), type);
  assert.equal(A.verifyReceipt(inst.pub, A.signReceipt(inst.priv, { type: 'otra.cosa', v: 1 })), null);
});

// ---------- otros verbos ----------
test('otros verbos: tres, con cupo por mes, y lo que nadie contestó vence a la semana', () => {
  assert.deepEqual(A.VERBS, ['ask', 'pass', 'vouch']); assert.deepEqual(A.VERB_MONTH, { ask: 3, pass: 5, vouch: 5 });
  const now = Date.parse('2026-11-13T12:00:00Z'); const at = new Date(now).toISOString();
  assert.equal(A.signalOpen({ at }, now + 6 * 864e5), true);
  assert.equal(A.signalOpen({ at }, now + A.SIGNAL_MS), false);
  assert.equal(A.signalOpen({ at, closed: true }, now), false); assert.equal(A.signalOpen(null, now), false);
});
test('viajes: coinciden si es el mismo lugar y las fechas se pisan', () => {
  const mad = { city: 'Madrid', country: 'España', from: '2026-11-10', to: '2026-11-15' };
  assert.equal(A.overlap(mad, { city: 'madrid', from: '2026-11-15', to: '2026-11-20' }), true, 'el último día cuenta, sin importar mayúsculas');
  assert.equal(A.overlap(mad, { city: 'Madrid', from: '2026-11-16', to: '2026-11-20' }), false);
  assert.equal(A.overlap(mad, { city: 'Barcelona', country: 'España', from: '2026-11-10', to: '2026-11-15' }), false, 'mismo país, otra ciudad: no');
  assert.equal(A.overlap(mad, { country: 'españa', from: '2026-11-12' }), true, 'si uno puso solo el país, alcanza el país');
  assert.equal(A.overlap(mad, { from: '2026-11-12' }), false, 'sin lugar no hay coincidencia');
  assert.equal(A.overlap({ city: 'Lima', from: '2026-12-01' }, { city: 'Lima', from: '2026-12-01' }), true, 'un solo día');
  assert.equal(A.overlap(mad, null), false);
});

// ---------- tu agente esta semana ----------
test('tu agente esta semana: cuenta lo tuyo de los últimos 7 días, y nada de lo que calló', () => {
  const now = Date.parse('2026-11-13T12:00:00Z'); const ago = (d) => new Date(now - d * 864e5).toISOString();
  const Q = [
    { from: 'u2', at: ago(1), offers: [
      { holder: 'u1', state: 'disponible', answeredAt: ago(1) }, // dije que hay camino
      { holder: 'u1', state: 'oculta', answeredAt: ago(1) }, // dije que no: no cuenta
      { holder: 'u3', via: ['u1'], state: 'fruto', doneAt: ago(2), outcomeAt: ago(1) }] }, // respondí por alguien y dio fruto
    { from: 'u2', at: ago(20), offers: [{ holder: 'u1', state: 'hecha', answeredAt: ago(19), doneAt: ago(9) }] }, // viejo
    { from: 'u1', at: ago(3), standing: { until: ago(-60), checkedAt: ago(0) }, offers: [{ holder: 'u2', state: 'disponible', at: ago(1) }, { holder: 'u4', state: 'vencida', answeredAt: ago(1) }] },
    { from: 'u1', at: ago(30), closed: true, standing: { until: ago(-60) }, offers: [] },
  ];
  const SG = [{ from: 'u1', at: ago(2), to: [{ node: 'u2', state: 'respondida', at: ago(1) }] }, { from: 'u2', at: ago(2), to: [{ node: 'u1', state: 'respondida', at: ago(1) }, { node: 'u3', state: 'pendiente' }] }, { from: 'u2', at: ago(2), to: [{ node: 'u1', state: 'no', at: ago(1) }] }];
  const logs = [{ to: 'u1', answer: true, at: ago(1) }, { to: 'u1', answer: false, at: ago(2) }, { to: 'u1', answer: true, at: ago(8) }, { to: 'u9', answer: true, at: ago(1) }];
  const L = new Map([['u1>u2', { a: 'u1', b: 'u2', wAt: ago(1) }], ['u1>u3', { a: 'u1', b: 'u3', wAt: ago(40) }], ['u2>u1', { a: 'u2', b: 'u1', wAt: ago(1) }]]);
  const w = A.weekDigest({ me: 'u1', Q, SG, logs, L }, now);
  assert.deepEqual({ asked: w.asked, had: w.had, said: w.said, intros: w.intros, fruit: w.fruit }, { asked: 2, had: 1, said: 1, intros: 1, fruit: 1 });
  assert.deepEqual({ searches: w.searches, found: w.found, standing: w.standing, answered: w.answered, sent: w.sent }, { searches: 1, found: 1, standing: 1, answered: 1, sent: 1 });
  assert.deepEqual(w.trust, ['u2'], 'solo lo que su agente piensa de otros, y solo lo que cambió esta semana');
  assert.equal(w.any, true);
  const quiet = A.weekDigest({ me: 'u7', Q, SG, logs, L }, now);
  assert.equal(quiet.any, false); assert.equal(quiet.asked + quiet.said + quiet.intros + quiet.searches + quiet.sent, 0);
});

test('viajes compartidos: solo fechas con forma de fecha y lugares de largo razonable llegan a otros', () => {
  const ok = { city: 'Madrid', country: 'España', from: '2026-11-10', to: '2026-11-15' };
  assert.equal(A.tripOk(ok), true); assert.equal(A.tripOk({ ...ok, city: '' }), true, 'alcanza con el país');
  assert.equal(A.tripOk({ ...ok, from: '<img src=x onerror=alert(1)>', to: '9999-12-31' }), false, 'una "fecha" con HTML no se comparte');
  assert.equal(A.tripOk({ ...ok, to: '2026-11-15T00:00' }), false); assert.equal(A.tripOk({ ...ok, from: '2026-11-20' }), false, 'termina antes de empezar');
  assert.equal(A.tripOk({ ...ok, city: 'x'.repeat(81) }), false); assert.equal(A.tripOk({ ...ok, city: { a: 1 } }), false);
  assert.equal(A.tripOk({ ...ok, city: '', country: '' }), false); assert.equal(A.tripOk(null), false);
});

test('en pie: si ya hubo una presentación, deja de estarlo', () => {
  const now = Date.parse('2026-11-13T12:00:00Z'); const st = { since: new Date(now).toISOString(), until: new Date(now + A.STAND_MS).toISOString(), checkedAt: new Date(now).toISOString() };
  assert.equal(A.standingOn({ standing: st, offers: [{ state: 'oculta' }, { state: 'disponible' }] }, now), true);
  for (const state of ['hecha', 'fruto', 'sin_fruto']) assert.equal(A.standingOn({ standing: st, offers: [{ state }] }, now), false, state);
  assert.equal(A.STAND_LIFE_MS, 180 * 864e5); assert.ok(A.REMOTE_MONTH >= 10);
});

// ---------- protocolo 0.4: lo que salió de la revisión ----------
test('0.4: los ids de los caminos son al azar y no se repiten (un hueco no dice que hay caminos ocultos)', () => {
  const used = new Set(); const ids = Array.from({ length: 200 }, () => A.newId(used));
  assert.equal(new Set(ids).size, 200); assert.ok(ids.every((x) => Number.isInteger(x) && x >= 1e6));
  assert.notDeepEqual(ids.slice(0, 5), [1, 2, 3, 4, 5]);
});

test('0.4: el tema de un pedido sale del pedido, no de la ficha de un contacto', () => {
  // un rubro de quien encaja solo vale como tema si comparte palabras con el pedido
  assert.equal(A.topicOfNeed('busco una abogada laboral', ['abogados', 'gastronomia']), 'abogados');
  // si no comparte nada (encajó por otra cosa), el tema es la primera palabra con peso del pedido: el rubro no viaja
  const t = A.topicOfNeed('busco una abogada laboral', ['gastronomia']);
  assert.notEqual(t, 'gastronomia'); assert.ok(t.length > 0 && 'busco una abogada laboral'.includes(t));
  assert.equal(A.topicOfNeed('', []), '');
});

test('0.4: un pedido con un mail, un teléfono, un link o un usuario señala a una persona: no se contesta', () => {
  for (const need of ['alguien con mail juan@acme.com', 'la persona de linkedin.com/in/juanperez', 'quien tenga el +54 9 11 5555-1234', 'conocés a @juanperez de la radio', 'mirá https://acme.com/equipo/juan'])
    assert.equal(A.identifies(need), true, need);
  for (const need of ['alguien que haya abierto operación en México', 'una contadora que trabajó de 2020 a 2024 en pymes', 'alguien de Acme que sepa de logística', 'un arquitecto con 15 años de obra'])
    assert.equal(A.identifies(need), false, need);
});

test('0.4: por qué terminó un camino viaja como código, y de ahí sale a quién le cuesta', () => {
  assert.equal(A.WHY_CODE['Del otro lado no encajó.'], 'no_fit'); assert.equal(A.WHY_CODE['No contestaron a tiempo.'], 'timeout');
  assert.equal(A.faultOf('no_fit', ''), 'broken'); assert.equal(A.faultOf('timeout', ''), 'late');
  // ni que el tercero diga que no, ni que nadie lo haya elegido, ni que lo marquen como basura le cuesta a quien presenta
  for (const c of ['target_declined', 'target_silent', 'voucher_declined', 'lapsed', 'no_candidates', 'not_worth_passing', 'gone', 'cancelled']) assert.equal(A.faultOf(c, 'cualquier texto'), '', c);
  // una instalación vieja no manda código: se mira el texto, como antes
  assert.equal(A.faultOf('', 'La otra persona prefirió que no. Nadie quedó mal.'), ''); assert.equal(A.faultOf('', 'Del otro lado no encajó.'), 'broken');
  assert.equal(A.faultOf('inventado', 'Del otro lado no encajó.'), 'broken', 'un código desconocido no cuenta como código');
});

test('0.4: no contestar a tiempo cuesta menos que decir que había camino y que no lo hubiera', () => {
  const late = A.score({ ...A.emptyStats(), late: 1 }), broken = A.score({ ...A.emptyStats(), broken: 1 }), clean = A.score(A.emptyStats());
  assert.ok(broken < late && late < clean, `${broken} < ${late} < ${clean}`);
  assert.equal(A.score({ kept: 2 }), A.score({ ...A.emptyStats(), kept: 2 }), 'las filas de antes (sin "late") valen lo mismo');
  assert.ok(!Number.isNaN(A.trustOf({ kept: 1, topics: { legal: { kept: 2 } } }, { topic: 'legal' })));
});

test('0.4: la vuelta de una búsqueda en pie espera además un rato al azar', () => {
  const now = Date.parse('2026-11-13T12:00:00Z'); const iso = (ms) => new Date(ms).toISOString();
  const q = { standing: { since: iso(now), until: iso(now + A.STAND_MS), checkedAt: iso(now), wait: 10 * 3600e3 } };
  assert.equal(A.standingDue(q, now + A.STAND_EVERY_MS), false, 'a las 24 h todavía no');
  assert.equal(A.standingDue(q, now + A.STAND_EVERY_MS + 10 * 3600e3), true);
  assert.equal(A.STAND_JITTER_MS, 12 * 3600e3); assert.equal(A.PAIR_MS, 72 * 3600e3); assert.equal(A.AUTO_K, 2); assert.equal(A.TRIP_MAX, 5);
});

test('0.4: para quien busca, lo que un eslabón piensa del siguiente no cuenta: siempre el punto de partida', () => {
  assert.equal(A.offerScore(0.8, [null]), 0.8 * A.HOP * 0.6);
  assert.ok(A.offerScore(0.8, []) > A.offerScore(0.8, [null]), 'un camino directo le gana a uno de dos saltos');
});

// ---------- protocolo 0.5 ----------
test('0.5: el mismo pedido en otra ciudad o en otra empresa es otro pedido', () => {
  const keys = A.placeKeysOf([{ city: 'Madrid' }, { city: 'Barcelona', company: 'Acme' }, { company: 'Estudio Legal Sur' }]);
  const m = A.toks('una abogada laboral senior en Madrid'), b = A.toks('una abogada laboral senior en Barcelona');
  assert.ok(A.sameAsk(m, b) >= 0.6, 'se parecen lo suficiente como para confundirse');
  assert.equal(A.sameNeed(m, b), true, 'sin saber qué es un lugar, cuentan como el mismo');
  assert.equal(A.sameNeed(m, b, keys), false, 'sabiendo que Madrid y Barcelona son lugares, no');
  assert.equal(A.sameNeed(m, A.toks('abogada laboral senior de Madrid'), keys), true, 'decirlo de otra forma sigue siendo el mismo');
  assert.equal(A.sameNeed(A.toks('alguien de logística en Acme'), A.toks('alguien de logística'), keys), false, 'nombrar una empresa lo cambia');
  assert.equal(A.sameNeed(A.toks('un plomero'), A.toks('una arquitecta'), keys), false);
  // una palabra que también es un concepto ("legal") no cuenta como nombre de empresa
  assert.ok(!keys.has(A.toks('legal')[0]) || A.toks('legal').length === 0);
});

test('0.5: un camino nuevo de una búsqueda en pie espera unos días antes de aparecer', () => {
  const now = Date.parse('2026-11-13T12:00:00Z'); const day = 864e5; const until = (n) => n + 3 * day;
  let r = A.holdStep([], ['u2||'], now, until);
  assert.deepEqual([...r.out], []); assert.equal(r.held.length, 1, 'recién visto: espera');
  r = A.holdStep(r.held, ['u2||'], now + 2 * day, until);
  assert.deepEqual([...r.out], [], 'a los dos días todavía no'); assert.equal(r.held[0].until, new Date(now + 3 * day).toISOString(), 'y la espera no se corre');
  r = A.holdStep(r.held, ['u2||', 'u5||'], now + 3 * day, until);
  assert.deepEqual([...r.out], ['u2||'], 'cumplida la espera, aparece'); assert.equal(r.held.length, 1); assert.equal(r.held[0].key, 'u5||');
  r = A.holdStep(r.held, [], now + 4 * day, until);
  assert.equal(r.held.length, 0, 'si mientras esperaba dejó de encajar, se olvida sin haber aparecido');
  assert.deepEqual([...A.holdStep([], ['a'], now, (n) => n).out], ['a'], 'sin espera (en las pruebas), aparece en el momento');
  assert.ok(A.HOLD_MIN_MS === 2 * day && A.HOLD_MAX_MS === 6 * day);
});

test('0.5: retirar un pedido no le cuesta a nadie, y de los pedidos en curso hay uno por búsqueda', () => {
  assert.equal(A.WHY_CODE['Quien buscaba retiró el pedido.'], 'withdrawn'); assert.equal(A.faultOf('withdrawn', ''), '');
  assert.deepEqual(A.LIVE_PICK, ['elegida', 'aceptada']);
});

// ---------- protocolo 0.6 ----------
test('0.6: un pedido entre instalaciones va firmado; cambiarlo, mandarlo a otro lado o repetirlo tarde lo invalida', () => {
  const k = A.newKeyPair(); const key = { kid: A.keyId(k.pub), priv: k.priv }; const now = Date.parse('2026-11-13T12:00:00Z');
  const url = 'https://b.example/api/fed/ask', body = JSON.stringify({ need: 'alguien de fintech en México', hop: 1 }), link = 'abcdefghijklmnop1234';
  const h = A.signRequest(key, { method: 'POST', url, body, link }, now);
  const chk = (o = {}, at = now) => A.verifyRequest(o.pub || k.pub, { method: o.method || 'POST', urls: o.urls || [url], body: Buffer.from(o.body != null ? o.body : body), headers: { ...h, ...(o.headers || {}) } }, at);
  assert.ok(/^sig1=\("@method" "@target-uri" "wpp-link" "content-digest"\);created=\d+;nonce="[\w-]+";keyid="[\w-]+";alg="ed25519"$/.test(h['signature-input']));
  assert.equal(chk().keyid, key.kid);
  assert.equal(chk({ urls: ['https://otra.example/api/fed/ask', url] }).keyid, key.kid, 'vale si coincide alguna de las formas de su propia dirección');
  assert.equal(chk({ body: body.replace('México', 'Perú') }), null, 'otro cuerpo');
  assert.equal(chk({ urls: ['https://c.example/api/fed/ask'] }), null, 'otra instalación');
  assert.equal(chk({ urls: ['https://b.example/api/fed/quest/1/pick'] }), null, 'otra llamada');
  assert.equal(chk({ method: 'GET' }), null); assert.equal(chk({ headers: { 'wpp-link': 'otrovinculo1234567' } }), null, 'otro vínculo');
  assert.equal(chk({ pub: A.newKeyPair().pub }), null, 'otra clave');
  assert.equal(chk({}, now + 6 * 60e3), null, 'tarde'); assert.equal(chk({}, now - 6 * 60e3), null); assert.ok(chk({}, now + 4 * 60e3));
  // sin cuerpo no hay huella; y a un pedido firmado sin cuerpo no se le puede agregar uno
  const g = A.signRequest(key, { method: 'GET', url: 'https://b.example/api/fed/quest/7', link }, now);
  assert.ok(!('content-digest' in g) && A.verifyRequest(k.pub, { method: 'GET', urls: ['https://b.example/api/fed/quest/7'], body: Buffer.alloc(0), headers: g }, now));
  assert.equal(A.verifyRequest(k.pub, { method: 'GET', urls: ['https://b.example/api/fed/quest/7'], body: Buffer.from('{"o":1}'), headers: g }, now), null);
  // lo que hay que firmar no se negocia: una firma que no cubre la dirección no vale
  assert.equal(chk({ headers: { 'signature-input': h['signature-input'].replace('"@target-uri" ', '') } }), null);
  assert.equal(A.verifyRequest(k.pub, { method: 'POST', urls: [url], body: Buffer.from(body), headers: {} }, now), null);
});

test('0.6: qué sabe hacer otra instalación sale de su tarjeta: lo que lista o, para lo anterior, la versión que habla', () => {
  assert.ok(A.FEATURES.includes('signatures') && A.FEATURES.includes('withdraw') && A.FEATURES.includes('countersigned-receipts'));
  assert.equal(A.supportsIn({ wpp: ['0.1', '0.6'], features: ['signatures'] }, 'signatures'), true);
  assert.equal(A.supportsIn({ wpp: ['0.1', '0.5'], features: ['receipts'] }, 'signatures'), false, 'una 0.5 no firma');
  assert.equal(A.supportsIn({ wpp: ['0.1', '0.5'], features: ['receipts'] }, 'withdraw'), true, 'pero sí sabe retirar, aunque no lo liste');
  assert.equal(A.supportsIn({ wpp: ['0.1', '0.4'], features: [] }, 'withdraw'), false); assert.equal(A.supportsIn({ wpp: ['0.1', '0.4'] }, 'close'), true);
  assert.equal(A.supportsIn({ wpp: ['0.1', '0.10'] }, 'withdraw'), true, '0.10 es más nueva que 0.5');
  assert.equal(A.supportsIn(null, 'close'), false);
});

test('0.6: el recibo lleva la firma de quien buscó y de la persona presentada, y solo valen las de las claves que el recibo nombra', () => {
  const inst = pair(), seeker = A.newKeyPair(), target = A.newKeyPair(), otro = A.newKeyPair();
  const payload = { type: A.RECEIPT_TYPE, v: 2, id: 'rc_x', issuer: 'https://red.example', from: 'Cami', connector: 'Dino', via: [], topic: 'impuestos', outcome: 'dio fruto', seekerKey: A.keyId(seeker.pub), targetKey: A.keyId(target.pub) };
  const text = A.signReceipt(inst.priv, payload);
  const s = A.countersign(seeker, text, 'seeker'), t = A.countersign(target, text, 'target');
  assert.deepEqual(A.countersigned(payload, text), { seeker: false, target: false });
  assert.deepEqual(A.countersigned(payload, A.withCountersigs(text, { s })), { seeker: true, target: false });
  const full = A.withCountersigs(text, { s, t });
  assert.deepEqual(A.countersigned(payload, full), { seeker: true, target: true });
  assert.equal(A.splitReceipt(full).text, text); assert.ok(A.verifyReceipt(inst.pub, A.splitReceipt(full).text));
  assert.ok(!JSON.stringify(payload).includes(target.pub), 'el recibo solo trae la huella de la clave de la persona presentada');
  // otra clave, la firma de un papel en el lugar del otro, o la contrafirma de otro recibo: no cuentan
  assert.deepEqual(A.countersigned(payload, A.withCountersigs(text, { s, t: A.countersign(otro, text, 'target') })), { seeker: true, target: false });
  assert.deepEqual(A.countersigned(payload, A.withCountersigs(text, { s: t, t: s })), { seeker: false, target: false });
  const other = A.signReceipt(inst.priv, { ...payload, id: 'rc_y' });
  assert.deepEqual(A.countersigned({ ...payload, id: 'rc_y' }, A.withCountersigs(other, { s, t })), { seeker: false, target: false });
  assert.equal(A.countersigned({ type: A.RECEIPT_TYPE, v: 1, from: 'Cami' }, text), null, 'un recibo de antes no dice nada de contrafirmas');
});

test('0.6: dos pedidos iguales en el mismo segundo llevan firmas distintas (ninguno se toma por repetido)', () => {
  const k = A.newKeyPair(); const key = { kid: A.keyId(k.pub), priv: k.priv }; const now = Date.parse('2026-11-13T12:00:00Z');
  const a = A.signRequest(key, { method: 'GET', url: 'https://b.example/api/fed/quest/7', link: 'abcdefghijklmnop1234' }, now), b = A.signRequest(key, { method: 'GET', url: 'https://b.example/api/fed/quest/7', link: 'abcdefghijklmnop1234' }, now);
  assert.notEqual(a.signature, b.signature);
  for (const h of [a, b]) assert.ok(A.verifyRequest(k.pub, { method: 'GET', urls: ['https://b.example/api/fed/quest/7'], body: Buffer.alloc(0), headers: h }, now));
});

// ---------- 0.7: el pedido firmado por quien busca, la clave propia de la persona presentada, comunidades ----------
test('quien busca firma su pedido: quien lo pasa no puede cambiarle el nombre, el pedido ni para quién era', () => {
  const ana = agentOf(pair()), eva = agentOf(pair()); const now = Date.parse('2026-11-15T12:00:00Z');
  const need = 'alguien que haya abierto operación en México';
  const s = A.signAsk(ana, { need, name: 'Ana  Pérez', aud: 'https://B.ejemplo/' }, now);
  assert.equal(typeof s, 'string'); assert.equal(s.split('.').length, 3, 'desde 1.0 es un JWS');
  const v = A.verifyAsk(s, need, now + 60e3);
  assert.deepEqual({ key: v.key, name: v.name, aud: v.aud, raw: v.raw }, { key: ana.pub, name: 'Ana Pérez', aud: 'https://b.ejemplo', raw: s }, 'el nombre y la dirección van normalizados');
  assert.equal(A.wpp.readJws(s).header.typ, 'wpp-ask+jwt'); assert.equal(A.wpp.readJws(s).header.alg, 'Ed25519');
  assert.ok(A.verifyAsk(s, '  alguien que haya abierto   operación en México ', now), 'el pedido se compara normalizado');
  assert.equal(A.verifyAsk(s, need + ' y Chile', now), null, 'otro pedido');
  assert.equal(A.verifyAsk(s, need, now + (A.ASK_SIG_S + 5) * 1000), null, 'vence a los cinco minutos: no se puede guardar para después');
  // cambiarle algo a lo firmado (el nombre, para quién era) rompe la firma
  const [h, p, sig] = s.split('.'); const body = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')); const re = (o) => [h, Buffer.from(JSON.stringify(o)).toString('base64url'), sig].join('.');
  assert.equal(A.verifyAsk(re({ ...body, name: 'Otra Persona' }), need, now), null, 'otro nombre');
  assert.equal(A.verifyAsk(re({ ...body, aud: 'https://c.ejemplo' }), need, now), null, 'no se puede hacer pasar por un pedido directo a otra instalación');
  assert.ok(A.verifyAsk(re(body), need, now), 'armado igual, vale');
  // con otra clave en la cabecera la firma no da
  const hh = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')); const otra = [Buffer.from(JSON.stringify({ ...hh, jwk: A.wpp.jwkOf(eva.pub) })).toString('base64url'), p, sig].join('.');
  assert.equal(A.verifyAsk(otra, need, now), null, 'otra clave');
  for (const bad of [null, 'x', {}, 'a.b.c', s.slice(0, -2)]) assert.equal(A.verifyAsk(bad, need, now), null);
  assert.notEqual(A.signAsk(ana, { need, name: 'Ana Pérez', aud: 'https://b.ejemplo' }, now), s, 'dos pedidos iguales no llevan la misma firma');
  // el pedido firmado como en 0.7 (un objeto) se sigue aceptando
  const old = A.wpp.legacy.signAsk(ana, { need, name: 'Ana Pérez', aud: 'https://b.ejemplo' }, now);
  assert.deepEqual(A.verifyAsk(old, need, now), old); assert.equal(A.verifyAsk({ ...old, name: 'Otra Persona' }, need, now), null);
  assert.ok(A.FEATURES.includes('signed-asks') && A.FEATURES.includes('remote-receipts') && A.FEATURES.includes('target-keys') && A.FEATURES.includes('communities'));
});

test('la persona presentada puede contrafirmar con su propia clave, y se dice con cuál firmó', () => {
  const inst = pair(), seeker = A.newKeyPair(), made = A.newKeyPair(), own = A.newKeyPair(), otro = A.newKeyPair();
  const payload = { type: A.RECEIPT_TYPE, v: 3, id: 'rc_z', from: 'Cami', connector: 'Dino', seekerKey: A.keyId(seeker.pub), targetKey: A.keyId(made.pub), targetOwnKey: A.keyId(own.pub) };
  const text = A.signReceipt(inst.priv, payload); const s = A.countersign(seeker, text, 'seeker');
  assert.deepEqual(A.countersigned(payload, text), { seeker: false, target: false, targetOwn: false });
  assert.deepEqual(A.countersigned(payload, A.withCountersigs(text, { s, t: A.countersign(made, text, 'target') })), { seeker: true, target: true, targetOwn: false }, 'con la clave que le hizo la instalación');
  assert.deepEqual(A.countersigned(payload, A.withCountersigs(text, { s, t: A.countersign(own, text, 'target') })), { seeker: true, target: true, targetOwn: true }, 'con la suya');
  assert.deepEqual(A.countersigned(payload, A.withCountersigs(text, { s, t: A.countersign(otro, text, 'target') })), { seeker: true, target: false, targetOwn: false }, 'otra clave no cuenta');
  assert.deepEqual(A.countersigned(payload, A.withCountersigs(text, { s, t: A.countersign(own, text, 'seeker') })), { seeker: true, target: false, targetOwn: false }, 'ni la firma de otro papel');
  const { targetOwnKey, ...sin } = payload;
  assert.deepEqual(A.countersigned(sin, A.withCountersigs(text, { s, t: A.countersign(own, text, 'target') })), { seeker: true, target: false }, 'un recibo que no nombra esa clave no la acepta');
  const solo = { type: A.RECEIPT_TYPE, v: 3, id: 'rc_w', targetOwnKey: A.keyId(own.pub) };
  assert.deepEqual(A.countersigned(solo, A.withCountersigs('x.y', {})), { seeker: false, target: false, targetOwn: false });
});

test('quién es de una comunidad: la de quien administra, o la que creó un miembro', () => {
  const P = new Map([['u0', { active: true }], ['u1', { active: true, community: true }], ['u2', { active: true, community: true, hosted: true, comms: [7] }], ['u3', { active: true, comms: [7, 9] }], ['u4', { active: false, community: true, comms: [7] }], ['r5', { active: true, comms: [7] }]]);
  const of = (comm) => [...P.keys()].filter((k) => A.inComm(k, comm, P));
  assert.deepEqual(of(0), ['u0', 'u1'], 'quien administra y quienes entraron con su link; no las cuentas de comunidades de miembros');
  assert.deepEqual(of(7), ['u2', 'u3'], 'solo miembros activos de esta instalación');
  assert.deepEqual(of(9), ['u3']); assert.deepEqual(of(8), []);
  assert.equal(A.inComm('u9', 0, P), false);
});

// ---------- 0.7: una clave por instalación, el nombre al elegir un camino, y lo que deja de guardarse ----------
test('quien busca firma con una clave distinta para cada instalación, siempre la misma para cada una', () => {
  const ana = agentOf(pair()), eva = agentOf(pair());
  const b1 = A.derivedKey(ana, 'https://B.ejemplo/'), b2 = A.derivedKey(ana, 'https://b.ejemplo'), c = A.derivedKey(ana, 'https://c.ejemplo');
  assert.equal(b1.pub, b2.pub, 'la misma para la misma instalación, se escriba como se escriba');
  assert.notEqual(b1.pub, c.pub, 'otra para otra instalación'); assert.notEqual(b1.pub, ana.pub, 'y ninguna es la del agente');
  assert.notEqual(A.derivedKey(eva, 'https://b.ejemplo').pub, b1.pub);
  const now = Date.now(); const s = A.signAsk(b1, { need: 'alguien que sepa de vinos', name: 'Ana', aud: 'https://b.ejemplo' }, now);
  assert.equal(A.verifyAsk(s, 'alguien que sepa de vinos', now).key, b1.pub, 'firma como cualquier clave');
  const text = A.signReceipt(pair().priv, { type: A.RECEIPT_TYPE, v: 3, id: 'rc_k', seekerKey: A.keyId(b1.pub) });
  assert.equal(A.countersigned({ type: A.RECEIPT_TYPE, seekerKey: A.keyId(b1.pub) }, A.withCountersigs(text, { s: A.countersign(b2, text, 'seeker') })).seeker, true, 'y contrafirma el recibo que nombra esa clave');
});

test('el nombre de quien busca puede llegar recién al elegir un camino, y tiene que ser el que firmó', () => {
  const ana = agentOf(pair()); const now = Date.now(); const need = 'alguien que sepa de derecho marítimo'; const salt = 'c2FsLWFsLWF6YXItMTIzNA';
  const s = A.signAsk(ana, { need, name: 'Ana Pérez', aud: 'https://b.ejemplo', salt }, now); const body = A.wpp.readJws(s).payload;
  assert.ok(body.name_hash && !('name' in body) && !JSON.stringify(body).includes('Ana'), 'con el pedido viaja la huella, no el nombre');
  const v = A.verifyAsk(s, need, now); assert.ok(v && v.nameHash === body.name_hash && !('name' in v));
  assert.equal(A.revealedName(v, { name: 'Ana Pérez', salt }), 'Ana Pérez');
  assert.equal(A.revealedName(v, { name: 'Otra Persona', salt }), '', 'otro nombre no pasa');
  assert.equal(A.revealedName(v, { name: 'Ana Pérez', salt: 'otro-valor-al-azar-1' }), '');
  assert.equal(A.revealedName(v, { name: 'Ana  Pérez', salt }), '', 'tal cual se firmó');
  for (const bad of [null, {}, { name: 'Ana Pérez' }, { salt }, 'Ana Pérez']) assert.equal(A.revealedName(v, bad), '');
  assert.equal(A.revealedName({ key: v.key, name: 'Ana Pérez' }, { name: 'Ana Pérez', salt }), '', 'un pedido que ya traía el nombre no espera otro');
  const [h, , sig] = s.split('.'); const re = (o) => [h, Buffer.from(JSON.stringify(o)).toString('base64url'), sig].join('.');
  assert.equal(A.verifyAsk(re({ ...body, name_hash: A.nameHashOf(salt, 'Otra') }), need, now), null, 'la huella va firmada');
  const both = A.wpp.signJws(ana.priv, { typ: 'wpp-ask+jwt', jwk: A.wpp.jwkOf(ana.pub) }, { ...body, name: 'Ana Pérez' });
  assert.equal(A.verifyAsk(both, need, now), null, 'el nombre o su huella, nunca los dos');
  const old = A.wpp.legacy.signAsk(ana, { need, name: 'Ana Pérez', aud: 'https://b.ejemplo', salt }, now); assert.equal(A.revealedName(A.verifyAsk(old, need, now), { name: 'Ana Pérez', salt }), 'Ana Pérez', 'también con el formato de 0.7');
  assert.ok(A.FEATURES.includes('late-name'));
});

test('de una búsqueda que terminó se olvida quiénes encajaban y, al año, qué se buscó; lo que cuenta para el cupo queda', () => {
  const now = Date.parse('2026-11-15T12:00:00Z'); const ago = (d) => new Date(now - d * 864e5).toISOString();
  const mk = (days, extra = {}) => ({ id: 1, from: 'u1', need: 'un sommelier', at: ago(days), offers: [{ id: 1, holder: 'u2', via: ['u3'], state: 'fruto', cands: [5, 6], cand: 5, intro: 9, topic: 'vinos', revealed: { holder: 'Dino', target: 'Tina' }, tkey: { pub: 'x' }, receipt: 4 }, { id: 2, holder: 'u4', state: 'disponible', cands: [7] }], ...extra });
  let q = mk(5); assert.equal(A.pruneQuest(q, now), false, 'reciente y abierta: no se toca'); assert.deepEqual(q.offers[0].cands, [5, 6]);
  q = mk(5, { closed: true }); assert.equal(A.pruneQuest(q, now), true, 'cerrada: lo terminado olvida quiénes encajaban');
  assert.ok(!('cands' in q.offers[0]) && !('cand' in q.offers[0]) && q.offers[0].intro === 9 && q.need === 'un sommelier'); assert.deepEqual(q.offers[1].cands, [7], 'lo que sigue abierto, no');
  q = mk(40); assert.equal(A.pruneQuest(q, now), true, 'o pasado un mes'); assert.equal(A.pruneQuest(q, now), false, 'una sola vez');
  q = mk(40, { standing: { since: ago(40), until: new Date(now + 864e5).toISOString(), checkedAt: ago(1) }, offers: [{ id: 1, holder: 'u2', state: 'rechazada', cands: [5] }] });
  assert.equal(A.pruneQuest(q, now), false, 'en pie: recuerda a quiénes ya vio'); assert.deepEqual(q.offers[0].cands, [5]);
  q = mk(400); assert.equal(A.pruneQuest(q, now), true); assert.equal(q.need, 'un sommelier', 'con un camino todavía abierto no se olvida el pedido');
  q = mk(400, { behalf: 'Ana', seeker: { key: 'k', name: 'Ana' }, remotes: [{ node: 'r1', qid: 2, name: 'Ana', salt: 's' }] }); q.offers[1].state = 'vencida';
  const helped = A.helpedOf([q], 'u2') + A.helpedOf([q], 'u3');
  assert.equal(A.pruneQuest(q, now), true, 'al año, sin nada abierto');
  assert.ok(q.need === '' && q.behalf === '' && q.closed && q.trimmed && !q.remotes && !q.offers[0].revealed && !q.offers[0].tkey && !JSON.stringify(q).includes('Ana') && !JSON.stringify(q).includes('Tina'));
  assert.ok(q.offers[0].state === 'fruto' && q.offers[0].holder === 'u2' && q.offers[0].intro === 9 && q.offers[0].receipt === 4 && q.offers[0].topic === 'vinos', 'queda quién ayudó y cómo terminó');
  assert.equal(A.helpedOf([q], 'u2') + A.helpedOf([q], 'u3'), helped, 'y el cupo ganado ayudando no cambia');
  assert.equal(A.pruneQuest(q, now), false); assert.equal(A.pruneQuest(null, now), false);
});

test('limpieza: una búsqueda que todavía se puede volver a dejar en pie recuerda a quiénes vio; y se puede preguntar sin tocar nada', () => {
  const now = Date.parse('2026-11-15T12:00:00Z'); const ago = (d) => new Date(now - d * 864e5).toISOString();
  const lapsed = { id: 1, from: 'u1', need: 'un sommelier', at: ago(100), standing: { since: ago(100), until: ago(10), checkedAt: ago(11) }, offers: [{ id: 1, holder: 'u2', state: 'rechazada', cands: [5] }] };
  assert.equal(A.standingOn(lapsed, now), false); assert.equal(A.pruneQuest(lapsed, now), false, 'venció hace poco: se puede renovar'); assert.deepEqual(lapsed.offers[0].cands, [5]);
  const old = { ...lapsed, standing: { since: ago(200), until: ago(110), checkedAt: ago(111) }, at: ago(200), offers: [{ id: 1, holder: 'u2', state: 'rechazada', cands: [5] }] };
  assert.equal(A.pruneQuest(old, now, true), true, 'pasados los 180 días ya no'); assert.deepEqual(old.offers[0].cands, [5], 'preguntar no cambia nada');
  assert.equal(A.pruneQuest(old, now), true); assert.ok(!('cands' in old.offers[0])); assert.equal(A.pruneQuest(old, now, true), false);
  const closed = { ...lapsed, closed: true, offers: [{ id: 1, holder: 'u2', state: 'rechazada', cands: [5] }] }; assert.equal(A.pruneQuest(closed, now), true, 'cerrada: sí');
  const yr = { id: 2, from: 'u1', need: 'x', at: ago(400), offers: [{ id: 1, holder: 'u2', state: 'fruto' }] }; assert.equal(A.pruneQuest(yr, now, true), true); assert.equal(yr.need, 'x');
});

// ---------- 1.0: formatos estándar (JOSE y credenciales verificables del W3C) y valores neutros ----------
test('1.0: el recibo es una credencial verificable firmada (vc+jwt), y uno de antes se sigue comprobando igual', () => {
  const W = A.wpp; const inst = W.newKeyPair(), seeker = W.newKeyPair(), made = W.newKeyPair(), own = W.newKeyPair(), otro = W.newKeyPair();
  const pem = W.pemOfRaw(inst.pub).export({ type: 'spki', format: 'pem' });
  const flat = { type: A.RECEIPT_TYPE, id: 'rc_abc', issuer: 'https://red.ejemplo', from: 'Cami', connector: 'Dino', via: ['Eva'], topic: 'impuestos', introducedOn: '2026-11-01', confirmedOn: '2026-11-15', outcome: 'fruit', seekerKey: W.thumbprint(seeker.pub), targetKey: W.thumbprint(made.pub), targetOwnKey: W.thumbprint(own.pub) };
  const text = W.signDoc(inst, flat); const j = W.readJws(text);
  assert.deepEqual([j.header.alg, j.header.typ, j.header.cty], ['Ed25519', 'vc+jwt', 'vc']);
  assert.equal(j.header.kid, 'https://red.ejemplo/.well-known/jwks.json#urn:ietf:params:oauth:jwk-thumbprint:sha-256:' + W.thumbprint(inst.pub));
  const vc = j.payload;
  assert.equal(vc['@context'][0], 'https://www.w3.org/ns/credentials/v2'); assert.equal(vc['@context'].at(-1), 'https://www.w3.org/ns/credentials/undefined-terms/v2');
  assert.deepEqual(vc.type, ['VerifiableCredential', 'WppIntroReceipt']); assert.equal(vc.issuer, 'https://red.ejemplo'); assert.equal(vc.iss, vc.issuer); assert.equal(vc.id, 'urn:wpp:rc_abc');
  assert.equal(vc.validFrom, '2026-11-15T00:00:00Z'); assert.equal(vc.credentialSubject.from, 'Cami'); assert.ok(!('vc' in vc) && !('to' in vc.credentialSubject), 'sin envoltorio "vc" y sin el nombre de la persona presentada');
  assert.deepEqual(A.verifyReceipt(pem, text), { ...flat, v: 4 }, 'para la app es el mismo documento de siempre');
  assert.equal(A.verifyReceipt(W.pemOfRaw(otro.pub).export({ type: 'spki', format: 'pem' }), text), null, 'firmado por otra instalación no vale');
  const [h, p, sig] = text.split('.'); assert.equal(A.verifyReceipt(pem, [h, Buffer.from(JSON.stringify({ ...vc, credentialSubject: { ...vc.credentialSubject, connector: 'Otro' } })).toString('base64url'), sig].join('.')), null, 'cambiado no vale');
  const eddsa = (() => { const signed = Buffer.from(JSON.stringify({ ...j.header, alg: 'EdDSA' })).toString('base64url') + '.' + p; return signed + '.' + crypto.sign(null, Buffer.from(signed), crypto.createPrivateKey(inst.priv)).toString('base64url'); })();
  assert.ok(A.verifyReceipt(pem, eddsa), 'el nombre anterior del algoritmo (EdDSA) se acepta');
  // contrafirmas: cada una es un JWS que nombra al recibo por su huella
  const s = A.countersign(seeker, text, 'seeker'), tMade = A.countersign(made, text, 'target'), tOwn = A.countersign(own, text, 'target');
  assert.equal(W.readJws(s).header.typ, 'wpp-countersign+jwt'); assert.equal(W.readJws(s).payload.outcome, 'fruit');
  const P = A.verifyReceipt(pem, text);
  assert.deepEqual(A.countersigned(P, text), { seeker: false, target: false, targetOwn: false });
  assert.deepEqual(A.countersigned(P, A.withCountersigs(text, { s, t: tMade })), { seeker: true, target: true, targetOwn: false });
  assert.deepEqual(A.countersigned(P, A.withCountersigs(text, { s, t: tOwn })), { seeker: true, target: true, targetOwn: true });
  assert.deepEqual(A.countersigned(P, A.withCountersigs(text, { s, t: A.countersign(otro, text, 'target') })), { seeker: true, target: false, targetOwn: false }, 'otra clave no cuenta');
  assert.deepEqual(A.countersigned(P, A.withCountersigs(text, { s: A.countersign(seeker, text, 'target'), t: A.countersign(own, text, 'seeker') })), { seeker: false, target: false, targetOwn: false }, 'ni la firma de otro papel');
  const other = W.signDoc(inst, { ...flat, id: 'rc_otro' }); assert.deepEqual(A.countersigned(A.verifyReceipt(pem, other), A.withCountersigs(other, { s, t: tOwn })), { seeker: false, target: false, targetOwn: false }, 'ni la contrafirma de otro recibo');
  const sp = A.splitReceipt(A.withCountersigs(text, { s, t: tOwn })); assert.ok(sp.text === text && sp.s.raw === s && sp.t.raw === tOwn && sp.t.pub === own.pub);
  assert.equal(W.peekIssuer(A.withCountersigs(text, { s })), 'https://red.ejemplo');
  // un recibo de 0.6/0.7 (dos partes, huellas cortas) sigue igual
  const oldFlat = { type: A.RECEIPT_TYPE, v: 3, id: 'rc_viejo', issuer: 'https://red.ejemplo', from: 'Cami', connector: 'Dino', seekerKey: A.keyId(seeker.pub), targetKey: A.keyId(made.pub) };
  const old = A.signReceipt(inst.priv, oldFlat); assert.equal(old.split('.').length, 2); assert.deepEqual(A.verifyReceipt(pem, old), oldFlat);
  const oldFull = A.withCountersigs(old, { s: A.countersign(seeker, old, 'seeker'), t: A.countersign(made, old, 'target') });
  assert.ok(oldFull.includes(';s=') && oldFull.includes(';t=')); assert.deepEqual(A.countersigned(oldFlat, oldFull), { seeker: true, target: true });
  assert.equal(A.splitReceipt(oldFull).s.raw, A.countersign(seeker, old, 'seeker')); assert.equal(W.peekIssuer(oldFull), 'https://red.ejemplo');
  // sin dirección configurada, quien firma se nombra por su clave (y para la app sigue sin dirección)
  const sin = W.signDoc(inst, { ...flat, issuer: '' }); assert.equal(W.readJws(sin).payload.issuer, 'urn:wpp:installation:' + W.thumbprint(inst.pub)); assert.equal(A.verifyReceipt(pem, sin).issuer, '');
});

test('1.0: la credencial va atada a su dueño (cnf.jkt) y se muestra con una firma para ese destinatario (kb+jwt)', () => {
  const W = A.wpp; const inst = W.newKeyPair(), ana = W.newKeyPair(), eva = W.newKeyPair(); const pem = W.pemOfRaw(inst.pub).export({ type: 'spki', format: 'pem' }); const now = Date.parse('2026-11-15T12:00:00Z');
  const flat = { type: A.CRED_TYPE, id: 'cr_x', issuer: 'https://red.ejemplo', role: 'connector', topic: 'finanzas', month: '2026-10', holder: W.thumbprint(ana.pub) };
  const cred = W.signDoc(inst, flat, now); const vc = W.readJws(cred).payload;
  assert.deepEqual(vc.type, ['VerifiableCredential', 'WppIntroCredential']); assert.deepEqual(vc.cnf, { jkt: W.thumbprint(ana.pub) });
  assert.equal(vc.validFrom, '2026-10-01T00:00:00Z', 'dice el mes, no el día');
  assert.deepEqual(Object.keys(vc.credentialSubject).sort(), ['month', 'role', 'topic'], 'ni nombres ni con quién');
  assert.deepEqual(A.verifyReceipt(pem, cred), { ...flat, v: 4 });
  const shown = A.present(ana, cred, 'https://b.ejemplo', now); const [c, kb] = shown.split('~'); const k = W.readJws(kb);
  assert.equal(c, cred); assert.equal(k.header.typ, 'kb+jwt'); assert.deepEqual(Object.keys(k.payload).sort(), ['aud', 'iat', 'nonce', 'sd_hash']);
  assert.deepEqual(A.checkPresentation(pem, shown, 'https://b.ejemplo', now + 60e3), { ...flat, v: 4 });
  assert.equal(A.checkPresentation(pem, shown, 'https://c.ejemplo', now), null, 'para otro destinatario no vale');
  assert.equal(A.checkPresentation(pem, shown, 'https://b.ejemplo', now + 2 * 3600e3), null, 'vence en una hora');
  assert.equal(A.checkPresentation(pem, A.present(eva, cred, 'https://b.ejemplo', now), 'https://b.ejemplo', now), null, 'otra persona no puede mostrarla como propia');
  assert.equal(A.checkPresentation(W.pemOfRaw(eva.pub).export({ type: 'spki', format: 'pem' }), shown, 'https://b.ejemplo', now), null);
  const otra = W.signDoc(inst, { ...flat, id: 'cr_y' }, now); assert.equal(A.checkPresentation(pem, otra + '~' + kb, 'https://b.ejemplo', now), null, 'la firma es para esa credencial y no para otra');
  // una credencial de antes se muestra y se comprueba como antes
  const old = A.signReceipt(inst.priv, { type: A.CRED_TYPE, v: 1, id: 'cr_v', issuer: 'https://red.ejemplo', role: 'seeker', topic: 'vinos', month: '2026-10', holder: A.keyId(ana.pub) });
  const oldShown = A.present(ana, old, 'https://b.ejemplo', now); assert.equal(oldShown.split('~').length, 4); assert.equal(A.checkPresentation(pem, oldShown, 'https://b.ejemplo', now).id, 'cr_v');
  assert.equal(W.fingerprint({ v: 4 }, ana.pub), W.thumbprint(ana.pub)); assert.equal(W.fingerprint({ v: 3 }, ana.pub), A.keyId(ana.pub));
  // la huella de una clave es la del RFC 7638 (el ejemplo del RFC 8037, apéndice A.3)
  assert.equal(W.thumbprint('11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo'), 'kPrK_qmxVWaYVA9wwBF6Iuo3vVzz7TxHCTwXBygrS4k');
  assert.deepEqual(W.jwks([{ raw: ana.pub }]).keys[0], { kty: 'OKP', crv: 'Ed25519', x: ana.pub, kid: W.thumbprint(ana.pub), alg: 'Ed25519', use: 'sig' });
});

test('1.0: en el protocolo viajan valores en inglés; se aceptan los dos', () => {
  const W = A.wpp;
  assert.equal(W.toWire('state', 'disponible'), 'available'); assert.equal(W.fromWire('state', 'available'), 'disponible'); assert.equal(W.fromWire('state', 'disponible'), 'disponible', 'el de antes pasa igual');
  assert.equal(W.toWire('state', 'algo-nuevo'), 'algo-nuevo'); assert.equal(W.fromWire('state', 'constructor'), 'constructor', 'lo desconocido no se toca');
  for (const kind of Object.keys(W.WIRE)) for (const [es, en] of Object.entries(W.WIRE[kind])) { assert.equal(W.fromWire(kind, en), es); assert.equal(W.fromWire(kind, W.toWire(kind, es)), es); }
  const r = { qid: 5, offers: [{ id: 1, state: 'disponible', strength: 'cercano', hops: 1, why: '' }, { id: 2, state: 'vencida', strength: 'conocido', hops: 2 }] };
  const out = W.responseToWire(r); assert.deepEqual(out.offers.map((o) => [o.state, o.strength]), [['available', 'close'], ['expired', 'acquaintance']]); assert.equal(r.offers[0].state, 'disponible', 'sin tocar el original');
  assert.deepEqual(W.responseFromWire(out), r); assert.deepEqual(W.responseFromWire(r), r);
  assert.deepEqual(W.responseToWire({ ok: true, state: 'fruto' }), { ok: true, state: 'fruit' }); assert.deepEqual(W.responseToWire({ id: 3, state: 'elegida', strength: 'cercano' }), { id: 3, state: 'picked', strength: 'close' });
  assert.deepEqual(W.responseToWire({ ok: true }), { ok: true }); assert.equal(W.responseToWire(null), null);
  assert.deepEqual(W.briefToWire({ intent: 'inversion', urgency: 'sin_apuro' }), { intent: 'investment', urgency: 'no_rush' });
  assert.deepEqual(A.briefOf('un abogado societario', { intent: 'service', urgency: 'now' }), { intent: 'servicio', urgency: 'ya' }, 'lo que llega en inglés se entiende');
  assert.deepEqual(A.briefOf('un abogado societario', { intent: 'servicio', urgency: 'ya' }), { intent: 'servicio', urgency: 'ya' });
  assert.equal(W.speaksNeutral('1.0'), true); assert.equal(W.speaksNeutral('0.7'), false); assert.equal(W.speaksNeutral(undefined), false); assert.equal(W.speaksNeutral('1.2'), true);
  assert.ok(A.FEATURES.includes('neutral-wire')); assert.equal(A.WPP_VERSION, '1.0');
});

// ---------- la puerta para agentes que hablan A2A ----------
test('A2A: un pedido es una tarea; sin nada a la vista siempre dice lo mismo, y los caminos viajan como datos', () => {
  const now = Date.parse('2026-11-16T12:00:00Z'); const o = (id, state, extra = {}) => ({ id, state, strength: 'close', hops: 1, deadline: null, revealed: null, why: '', whyCode: '', ...extra });
  const t0 = A.a2aTask(123456789, 'un sommelier', [], false, now);
  assert.equal(t0.id, '123456789'); assert.equal(t0.contextId, 'wpp-123456789'); assert.equal(t0.status.state, 'TASK_STATE_WORKING'); assert.equal(t0.status.timestamp, '2026-11-16T12:00:00.000Z');
  assert.equal(t0.status.message.role, 'ROLE_AGENT'); assert.match(t0.status.message.parts[0].text, /No paths yet/); assert.ok(t0.status.message.messageId);
  assert.deepEqual(t0.artifacts[0].parts[0], { data: { need: 'un sommelier', paths: [] }, mediaType: 'application/json' }); assert.deepEqual(t0.artifacts[0].extensions, [A.A2A_EXT]);
  assert.ok(!('kind' in t0) && !('kind' in t0.status.message) && !('kind' in t0.artifacts[0].parts[0]), 'A2A 1.0 no usa "kind"');
  // que al dueño le estén preguntando no se nota: quien pide solo recibe los caminos a la vista, y sin ninguno la tarea es idéntica
  const again = A.a2aTask(123456789, 'un sommelier', [], false, now); assert.deepEqual({ ...again.status, message: again.status.message.parts }, { ...t0.status, message: t0.status.message.parts });
  const st = (offers, closed) => A.a2aTask(1, 'x', offers, closed, now).status;
  assert.equal(st([o(5, 'available'), o(6, 'available')]).state, 'TASK_STATE_INPUT_REQUIRED'); assert.match(st([o(5, 'available'), o(6, 'available')]).message.parts[0].text, /2 paths available.*"action":"pick","path":5/);
  assert.equal(st([o(5, 'picked'), o(6, 'available')]).state, 'TASK_STATE_WORKING'); assert.equal(st([o(5, 'accepted')]).state, 'TASK_STATE_WORKING');
  const done = st([o(5, 'done', { revealed: { holder: 'Dino', target: 'Fer' } })]); assert.equal(done.state, 'TASK_STATE_INPUT_REQUIRED'); assert.match(done.message.parts[0].text, /Introduced to Fer by Dino.*"action":"outcome","path":5/);
  assert.equal(st([o(5, 'fruit')]).state, 'TASK_STATE_COMPLETED'); assert.equal(st([o(5, 'no_fruit')]).state, 'TASK_STATE_COMPLETED'); assert.match(st([o(5, 'no_fruit')]).message.parts[0].text, /not useful/);
  assert.equal(st([o(5, 'declined'), o(6, 'expired')]).state, 'TASK_STATE_WORKING', 'que un camino no haya llegado no termina el pedido: puede aparecer otro');
  assert.equal(st([], true).state, 'TASK_STATE_CANCELED'); assert.equal(st([o(5, 'fruit')], true).state, 'TASK_STATE_COMPLETED', 'lo que ya dio fruto, dio fruto');
  assert.ok(A.FEATURES.includes('a2a')); assert.equal(A.A2A_VERSION, '1.0');
});
