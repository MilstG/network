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
  assert.deepEqual(A.DOOR_TOOLS.map((t) => t.name), ['find_path', 'list_paths', 'pick_path', 'report_outcome']);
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
