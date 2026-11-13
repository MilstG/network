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
