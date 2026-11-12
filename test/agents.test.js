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
test('red recién importada: quien encaja sin historia no se descarta, se le pregunta al dueño', () => {
  const imp = { name: 'Raúl Importado', closeness: 2 }; // así entra un contacto importado de la agenda
  assert.equal(A.offerable(imp), true, 'se puede ofrecer si el dueño confirma que lo conoce');
  assert.equal(A.known(imp, 0, 0), false, 'pero el agente solo no sabe si lo conoce');
  assert.equal(A.known(imp, 0, 1), true, 'una presentación que ya le hizo y se concretó cuenta como historia');
  assert.equal(A.eligible(imp, 0, 1), true);
  for (const flag of ['private', 'noOffer', 'host', 'memberId', 'peerNode', 'deletedAt']) assert.equal(A.offerable({ ...imp, [flag]: 1 }), false, 'nunca: ' + flag);
  assert.equal(A.offerable({ ...imp, tags: ['ejemplo'] }), false, 'nunca: contactos de ejemplo');
  // los que tienen historia van primero, aunque el sin confirmar sea más cercano en el papel
  const ranked = A.rankCands([{ id: 1, cl: 2, u: true }, { id: 2, cl: 2, v: { link: 'tibia' } }, { id: 3, cl: 1, u: true }, { id: 4, cl: 3 }]);
  assert.deepEqual(ranked.map((x) => x.id), [4, 2, 1, 3]);
  // con solo gente sin confirmar: "conocido", y "responde solo" no contesta sin preguntar
  const sure = [{ id: 1, cl: 2, u: true }].filter((x) => !x.u);
  assert.equal(A.strengthOf(sure), 'conocido'); assert.equal(A.autoOk(sure), false);
});
test('pedidos de venta: se reconocen para que cada uno decida si los acepta', () => {
  assert.ok(A.SALES.test('quiero venderle mi software a bancos')); assert.ok(A.SALES.test('busco clientes para mi estudio'));
  assert.ok(!A.SALES.test('alguien que haya vendido una empresa')); assert.ok(!A.SALES.test('un contador que entienda de exportar servicios'));
});
test('encuentros: cuántos y el último con cada contacto', () => {
  const m = A.meetings([{ date: '2026-03-01', contactIds: [1, 2] }, { date: '2026-05-10', contactIds: ['1'] }, { date: '2025-01-01', contactIds: [1] }, { contactIds: [3] }]);
  assert.equal(m.n.get(1), 3); assert.equal(m.last.get(1), '2026-05-10'); assert.equal(m.last.get(2), '2026-03-01');
  assert.equal(m.n.get(3), 1); assert.equal(m.last.has(3), false, 'sin fecha cuenta como encuentro pero no como último');
  assert.equal(A.meetings(null).n.size, 0);
});
test('vigencia en el agente: ordena por cercanía y por qué tan al día está el vínculo', () => {
  const today = '2026-11-11'; const vg = (c, last) => require('../public/core.js').vigencia(c, { today, last });
  const old = { id: 1, cl: 5, v: vg({ closeness: 5, metAt: '2020-01-01' }, '2024-06-01') }; // cercanísimo, pero hace más de un año
  const warm = { id: 2, cl: 4, v: vg({ closeness: 4, metAt: '2020-01-01' }, '2026-10-20') };
  const tibio = { id: 3, cl: 4, v: vg({ closeness: 4, metAt: '2020-01-01' }, '2026-04-01') };
  assert.equal(old.v.link, 'vieja'); assert.equal(warm.v.link, 'vigente'); assert.equal(tibio.v.link, 'tibia');
  assert.deepEqual(A.rankCands([old, tibio, warm]).map((x) => x.id), [2, 3, 1]);
  const a = { id: 7, cl: 3, v: 'vigente' }, b = { id: 8, cl: 3, v: 'vigente' };
  assert.deepEqual(A.rankCands([a, b]).map((x) => x.id), [7, 8], 'empate: queda el orden de relevancia');
  assert.deepEqual(A.rankCands([b, a]).map((x) => x.id), [8, 7]);
  assert.ok(A.priority({ cl: 4, v: { link: 'vigente', profile: 'vieja' } }) < A.priority({ cl: 4, v: { link: 'vigente', profile: 'vigente' } }), 'un perfil viejo resta');
  assert.ok(A.priority({ cl: 4, v: { link: 'vigente', seeks: 'vieja' } }) < A.priority({ cl: 4, v: { link: 'vigente', seeks: null } }), 'lo que busca viejo resta');
  assert.ok(A.priority({ cl: 2 }) < A.priority({ cl: 2, v: 'vigente' }), 'sin vigencia cuenta como sin registro');
});
test('"cercano": alguien cercano con quien el dueño no dejó de hablar hace más de un año', () => {
  assert.equal(A.strengthOf([{ cl: 4, v: { link: 'vigente' } }]), 'cercano');
  assert.equal(A.strengthOf([{ cl: 5, v: { link: 'tibia' } }]), 'cercano');
  assert.equal(A.strengthOf([{ cl: 5, v: { link: 'vieja' } }]), 'conocido', 'el único cercano está viejo');
  assert.equal(A.strengthOf([{ cl: 5, v: { link: 'sin_registro' } }]), 'cercano', 'sin encuentros anotados cuenta la cercanía');
  assert.equal(A.strengthOf([{ cl: 5 }]), 'cercano', 'sin dato de vigencia, igual');
  assert.equal(A.strengthOf([{ cl: 5, v: { link: 'vieja' } }, { cl: 3, v: { link: 'vigente' } }]), 'conocido', 'el vigente no es cercano');
  assert.equal(A.strengthOf([{ cl: 5, v: { link: 'vieja' } }, { cl: 4, v: { link: 'vigente' } }]), 'cercano');
  assert.equal(A.strengthOf([]), 'conocido');
  assert.equal(A.strengthOf([{ cl: 5, v: { link: 'vieja' } }], false), 'cercano', 'si el dueño no comparte su vigencia, "cercano" sale solo de la cercanía');
  assert.equal(A.strengthOf([{ cl: 3, v: { link: 'vigente' } }], false), 'conocido');
});
test('"responde solo": si con todos los que encajan hace más de un año que no habla, pregunta antes', () => {
  assert.equal(A.autoOk([{ v: { link: 'vieja' } }, { v: 'vieja' }]), false);
  assert.equal(A.autoOk([{ v: { link: 'vieja' } }, { v: { link: 'sin_registro' } }]), true);
  assert.equal(A.autoOk([{ v: { link: 'tibia' } }]), true);
});
test('aviso para el dueño (solo lo ve él): vínculo frío o datos viejos', () => {
  assert.equal(A.staleNote({ link: 'vigente', profile: 'vigente', seeks: null }), '');
  assert.equal(A.staleNote({ link: 'vieja', profile: 'vieja' }), 'hace más de un año que no hablan · su perfil puede estar desactualizado');
  assert.match(A.staleNote({ link: 'tibia', seeks: 'vieja' }), /hace meses que no hablan · lo que busca puede ya no estar vigente/);
  assert.equal(A.staleNote({ link: 'sin_registro' }), '');
  assert.doesNotMatch(A.staleNote({ link: 'vieja', linkDays: 500, profile: 'vieja', profileDays: 900 }), /\d/, 'nunca días ni fechas');
});

test('los contactos de ejemplo nunca se ofrecen en la red de agentes', () => {
  const real = { name: 'Ana Real', closeness: 4 };
  assert.equal(A.eligible(real, 0), true);
  assert.equal(A.eligible({ ...real, tags: ['ejemplo'] }, 3), false);
  assert.equal(A.eligible({ ...real, tags: ['cena'] }, 0), true, 'otras listas no cambian nada');
});

test('caminos: cada salto de más descuenta, así uno directo le gana a uno de dos saltos parecido', () => {
  assert.equal(A.offerScore(0.6), 0.6);
  assert.ok(A.offerScore(0.6) > A.offerScore(0.61, [0.9]), 'directo a 60 le gana a dos saltos a 61');
  assert.ok(A.offerScore(0.9, [0.9]) > A.offerScore(0.4), 'pero un camino largo muy confiable le gana a uno corto flojo');
  assert.ok(A.offerScore(0.7, [0.9]) > A.offerScore(0.7, [0.3]), 'cuenta cuánto confía el del medio en quien presenta');
  assert.equal(A.offerScore(0.5, [null]), 0.5 * A.HOP * 0.6, 'si no se sabe (otra red), cuenta el punto de partida');
});
test('"¿conocés a alguien?": qué cuenta como un contacto sin datos', () => {
  assert.equal(A.blankProfile({ name: 'Raúl', methods: [{ type: 'phone', value: '1155550000' }] }), true, 'solo nombre y teléfono');
  assert.equal(A.blankProfile({ name: 'Raúl Plomero' }), false, 'una pista en el nombre ya alcanza para buscar');
  assert.equal(A.blankProfile({ name: 'Raúl', methods: [{ type: 'email', value: 'r@acme.com' }] }), false, 'el mail de trabajo dice la empresa');
  assert.equal(A.blankProfile({ name: 'Raúl', canHelp: 'impuestos' }), false);
  assert.equal(A.blankProfile({ name: 'Raúl', rubros: [{ name: 'Seguros', role: '' }] }), false);
  assert.equal(A.blankProfile({ name: 'Raúl', ai: { offers: ['seguros'] } }), false);
  assert.ok(A.BLIND_BLANKS >= 3 && A.BLIND_WEEK <= 3, 'pocas veces por semana, y solo en redes con varios contactos sin datos');
  assert.equal(A.pinpoints('el CFO de Globant', [{ name: 'Luis - CFO', methods: [{ type: 'email', value: 'luis@globant.com' }] }]), true, 'una pista también puede señalar a alguien: no se contesta');
});
test('avisos con botones: sí y no de un toque cuando no hay nada que advertir', () => {
  const i18n = require('../public/i18n.js'); i18n.load('en', require('../public/en.js'));
  const es = (v) => JSON.parse(JSON.stringify(v, (k, x) => (x && x.constructor && x.constructor.name === 'Tx' ? i18n.resolve(x, 'es') : x)));
  const en = (v) => JSON.parse(JSON.stringify(v, (k, x) => (x && x.constructor && x.constructor.name === 'Tx' ? i18n.resolve(x, 'en') : x)));
  const q = { id: 7, need: 'un contador para una pyme' }; const o = { id: 2 };
  const ana = { id: 31, name: 'Ana Pérez', note: '' }, iris = { id: 32, name: 'Iris Importada', unknown: true }, olga = { id: 33, name: 'Olga Ruiz', note: 'hace más de un año que no hablan' };
  // ¿hay camino?
  const pre = es(A.decisionPayload({ kind: 'pre', q, o, who: 'Gus', cands: [ana, iris] }));
  assert.equal(pre.url, '/#/agentes/7/2', 'tocar el aviso abre ese pedido');
  assert.equal(pre.tag, 'pro-7-2');
  assert.match(pre.body, /Gus busca: un contador para una pyme · Encaja: Ana y 1 más/);
  assert.deepEqual(pre.actions.map((a) => a.title), ['Hay camino', 'Ahora no']);
  assert.deepEqual(pre.act.yes.body, { q: 7, o: 2, ok: true }); assert.deepEqual(pre.act.no.body, { q: 7, o: 2, ok: false });
  assert.equal(es(A.decisionPayload({ kind: 'pre', q, o, who: 'Gus', cands: [iris] })).actions, undefined, 'si nadie tiene historia, que lo vea antes');
  assert.equal(es(A.decisionPayload({ kind: 'pre', q, o: { id: 2, blind: true }, who: 'Gus' })).actions, undefined, '"¿conocés a alguien?" necesita elegir a alguien');
  assert.equal(es(A.decisionPayload({ kind: 'pre', q, o: { id: 2, blind: true }, who: 'Gus' })).title, '¿Conocés a alguien?');
  // responder por alguien (a dos saltos)
  const vouch = es(A.decisionPayload({ kind: 'vouch', q, o, who: 'Gus Milstein' }));
  assert.deepEqual(vouch.actions.map((a) => a.title), ['Responder por Gus', 'Prefiero no']);
  // presentar: al primero que eligió el agente, salvo que haya algo que advertir
  const hold = es(A.decisionPayload({ kind: 'hold', q, o, who: 'Gus', cands: [ana, olga] }));
  assert.deepEqual(hold.actions.map((a) => a.title), ['Presentar a Ana', 'No encaja']);
  assert.deepEqual(hold.act.yes.body, { q: 7, o: 2, ok: true, candidate: 31 });
  assert.equal(hold.act.yes.url, '/#/conectar', 'después hay que mandarle el mensaje: el aviso de "listo" lleva a Conectar');
  assert.equal(es(A.decisionPayload({ kind: 'hold', q, o, who: 'Gus', cands: [olga, ana] })).actions, undefined, 'vínculo frío: que lo vea antes');
  assert.equal(es(A.decisionPayload({ kind: 'hold', q, o, who: 'Gus', cands: [iris] })).actions, undefined, 'sin nada anotado: que lo vea antes');
  assert.equal(es(A.decisionPayload({ kind: 'hold', q, o, who: 'Gus', cands: [] })).actions, undefined);
  assert.match(es(A.decisionPayload({ kind: 'hold', q, o, who: 'Gus', voucher: 'Laura', cands: [ana] })).body, /Laura responde por Gus/);
  // en el idioma de quien lo recibe, también los botones y lo que queda después
  const hen = en(A.decisionPayload({ kind: 'hold', q, o, who: 'Gus', cands: [ana] }));
  assert.deepEqual(hen.actions.map((a) => a.title), ['Introduce Ana', 'Not a fit']);
  assert.match(hen.act.yes.text, /The intro with Ana is set up/);
});
