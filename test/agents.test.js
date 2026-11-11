// Red PRO: las reglas de la red de agentes que no necesitan base (confianza, cupos, ruido, a quién se ofrece).
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../agents.js');

test('confianza: sin historia vale el punto de partida; lo bueno suma y lo malo pesa más', () => {
  assert.equal(A.score(null), 0.6);
  assert.ok(A.score({ kept: 3, fruit: 2 }) > 0.8);
  assert.ok(A.score({ broken: 2 }) < 0.45);
  assert.ok(A.score({ spam: 1 }) < A.score({ broken: 1 }), 'un pedido basura pesa más que uno sin respuesta');
  assert.ok(A.score({ kept: 1 }, 0.8) > A.score({ kept: 1 }, 0.6), 'la historia previa sube el punto de partida');
});
test('confianza por tema: con dos hechos en el tema, pesa la mitad', () => {
  const row = { kept: 4, fruit: 2, topics: { finanzas: { ...A.emptyStats(), broken: 3 }, legal: { ...A.emptyStats(), kept: 1 } } };
  assert.ok(A.trustOf(row, { topic: 'finanzas' }) < A.trustOf(row), 'bueno en general, flojo en finanzas');
  assert.equal(A.trustOf(row, { topic: 'legal' }), A.trustOf(row), 'con un solo hecho el tema todavía no cuenta');
  assert.equal(A.topicFor('alguien de finanzas para una ronda', ['legal', 'finanzas']), 'finanzas');
  assert.equal(A.topicFor('un diseñador', ['legal', 'finanzas']), '');
});
test('motivos: hechos, no puntajes', () => {
  assert.equal(A.reasonOf({ kept: 2, fruit: 2 }, 'Ana Abre'), 'Con Ana: 4 intros que llegaron; 2 dieron fruto.');
  assert.equal(A.reasonOf({ broken: 1 }, 'Luis Gómez'), 'Con Luis: 1 pedido sin respuesta.');
  assert.match(A.reasonOf(null, 'Eva', { vouchedBy: 'Ana' }), /responde Ana/);
  assert.match(A.reasonOf(null, 'Eva', { history: 5 }), /5 encuentros con Eva/);
  assert.doesNotMatch(A.reasonOf({ kept: 9 }, 'Ana'), /\d+ ?%|puntaje|score/i);
});
test('cupo: base de 3 búsquedas por mes, sube ayudando, con techo', () => {
  assert.equal(A.quotaMax(0), 3); assert.equal(A.quotaMax(2), 5); assert.equal(A.quotaMax(50), 10);
});
test('pedidos parecidos cuentan como el mismo', () => {
  const a = A.toks('abogado societario en Madrid'), b = A.toks('un abogado societario de Madrid'), c = A.toks('diseñadora de marca');
  assert.ok(A.jaccard(a, b) >= 0.6); assert.ok(A.jaccard(a, c) < 0.2); assert.equal(A.jaccard([], []), 0);
});
test('ruido: a veces calla, y repetir el mismo pedido no cambia la respuesta', () => {
  assert.equal(A.noisy('s', ['u1', 'u2', 'x'], 0), false);
  assert.equal(A.noisy('s', ['u1', 'u2', 'x'], 1), true);
  assert.equal(A.noisy('s', ['u1', 'u2', 'x'], 0.3), A.noisy('s', ['u1', 'u2', 'x'], 0.3));
  const n = Array.from({ length: 2000 }, (_, i) => A.noisy('secreto', ['u1', 'u2', 'pedido ' + i], 0.08)).filter(Boolean).length;
  assert.ok(n > 100 && n < 230, 'cerca del 8 %: ' + n);
});
test('no se contesta si el pedido nombra a alguien de la red', () => {
  const cs = [{ name: 'Pedro Gómez' }, { name: 'Ana' }];
  assert.equal(A.namesSomeone('¿está Pedro Gómez en tu red?', cs), true);
  assert.equal(A.namesSomeone('Gomez, Pedro', cs), true);
  assert.equal(A.namesSomeone('un contador llamado Pedro', cs), false);
  assert.equal(A.namesSomeone('alguien como Ana', cs), false, 'un nombre de pila solo no alcanza para identificar');
});
test('a quién se ofrece: con historia, no privado, y que no pidió quedar afuera', () => {
  const ok = { name: 'Raúl', closeness: 2 };
  assert.equal(A.eligible(ok, 1), true, 'un encuentro registrado alcanza');
  assert.equal(A.eligible(ok, 0), false, 'conocido sin ningún encuentro: no');
  assert.equal(A.eligible({ ...ok, closeness: 3 }, 0), true, 'colega o más cuenta como historia');
  for (const flag of ['private', 'noOffer', 'host', 'memberId', 'peerNode', 'deletedAt']) assert.equal(A.eligible({ ...ok, closeness: 5, [flag]: 1 }, 9), false, flag);
});
test('pedidos de venta: se reconocen para que cada uno decida si los acepta', () => {
  assert.ok(A.SALES.test('quiero venderle mi software a bancos')); assert.ok(A.SALES.test('busco clientes para mi estudio'));
  assert.ok(!A.SALES.test('alguien que haya vendido una empresa')); assert.ok(!A.SALES.test('un contador que entienda de exportar servicios'));
});

test('vigencia: primero los cercanos y en contacto; "cercano" solo si no pasó más de un año', () => {
  const list = [{ id: 1, cl: 5, vg: 'vieja' }, { id: 2, cl: 4, vg: 'vigente' }, { id: 3, cl: 2, vg: 'vigente' }, { id: 4, cl: 4, vg: 'sin_registro' }];
  assert.deepEqual(A.rankCands(list).map((x) => x.id), [2, 4, 1, 3], 'íntimo de hace dos años queda detrás de un cercano que ve seguido');
  assert.deepEqual(A.rankCands([{ id: 7, cl: 3 }, { id: 8, cl: 3 }]).map((x) => x.id), [7, 8], 'a igual cercanía y vigencia, se respeta el orden de la búsqueda');
  assert.equal(A.strengthOf([{ cl: 5, vg: 'vieja' }], true), 'conocido');
  assert.equal(A.strengthOf([{ cl: 5, vg: 'vieja' }], false), 'cercano', 'si el dueño no comparte su vigencia, no cambia lo que ven otros');
  assert.equal(A.strengthOf([{ cl: 4, vg: 'sin_registro' }], true), 'cercano', 'sin encuentros anotados no se castiga');
  assert.equal(A.strengthOf([{ cl: 4, vg: 'tibia' }, { cl: 2, vg: 'vigente' }], true), 'cercano');
  assert.equal(A.strengthOf([{ cl: 3, vg: 'vigente' }], true), 'conocido');
  assert.equal(A.autoOk([{ vg: 'vieja' }, { vg: 'vieja' }]), false, 'con todos de hace más de un año, pregunta antes');
  assert.equal(A.autoOk([{ vg: 'vieja' }, { vg: 'sin_registro' }]), true);
});
