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
  assert.equal(String(A.reasonOf({ kept: 2, fruit: 2 }, 'Ana Abre')), 'Con Ana: 4 intros que llegaron; 2 dieron fruto.');
  assert.equal(String(A.reasonOf({ broken: 1 }, 'Luis Gómez')), 'Con Luis: 1 pedido sin respuesta.');
  assert.match(String(A.reasonOf(null, 'Eva', { vouchedBy: 'Ana' })), /responde Ana/);
  assert.match(String(A.reasonOf(null, 'Eva', { history: 5 })), /5 encuentros con Eva/);
  assert.doesNotMatch(String(A.reasonOf({ kept: 9 }, 'Ana')), /\d+ ?%|puntaje|score/i);
});
test('cupo: base de 3 búsquedas por mes, sube ayudando, con techo', () => {
  assert.equal(A.quotaMax(0), 3); assert.equal(A.quotaMax(2), 5); assert.equal(A.quotaMax(50), 10);
});
test('cupo: ayudar a la misma persona vale cada vez la mitad; a gente distinta, entero', () => {
  const q = (from, n, holder = 'u1') => ({ from, offers: Array.from({ length: n }, () => ({ state: 'fruto', holder, targetSaid: 'si' })) }); // confirmadas por la persona presentada
  assert.equal(A.helpedOf([], 'u1'), 0);
  assert.equal(A.helpedOf([q('u2', 1)], 'u1'), 1);
  assert.equal(A.quotaMax(A.helpedOf([q('u2', 1), q('u2', 1), q('u2', 1), q('u2', 5)], 'u1')), 4, 'una pareja suma una sola');
  assert.equal(A.quotaMax(A.helpedOf([q('u2', 1), q('u3', 1), q('u4', 1)], 'u1')), 6);
  assert.equal(A.quotaMax(A.helpedOf([q('u2', 2), q('u3', 2)], 'u1')), 6, '1,5 + 1,5');
  assert.equal(A.helpedOf([{ from: 'u2', offers: [{ state: 'hecha', holder: 'u9', via: ['u1'], targetSaid: 'si' }, { state: 'elegida', holder: 'u1' }] }], 'u1'), 1, 'cuenta a quien lo pasó, y solo lo hecho');
  assert.equal(A.helpedOf([q('u2', 3, 'u7')], 'u1'), 0);
});
test('ruido: el sorteo sale de quién contesta y a quiénes encontró, no de quién pregunta', () => {
  assert.deepEqual(A.noiseKey('u1', [{ id: 7 }, { id: 3 }]), A.noiseKey('u1', [{ id: 3 }, { id: 7 }]));
  assert.notDeepEqual(A.noiseKey('u1', [{ id: 3 }]), A.noiseKey('u1', [{ id: 3 }, { id: 7 }]));
  assert.notDeepEqual(A.noiseKey('u1', [{ id: 3 }]), A.noiseKey('u2', [{ id: 3 }]));
  assert.equal(A.noiseKey.length, 2, 'no recibe a quien pregunta');
});
test('cupo: lo que vale cada ayuda depende de lo que dijo la persona presentada', () => {
  const one = (o) => A.helpedOf([{ from: 'u2', offers: [{ state: 'fruto', holder: 'u1', ...o }] }], 'u1');
  assert.equal(one({ targetSaid: 'si' }), 1); assert.equal(one({}), 1, 'sin confirmar también cuenta'); assert.equal(one({ targetSaid: 'no' }), 0, 'si dijo que no le sirvió, nada');
  const many = (n, o = {}) => Array.from({ length: n }, (_, i) => ({ from: 'u' + (10 + i), offers: [{ state: 'hecha', holder: 'u1', ...o }] }));
  assert.equal(A.helpedOf(many(2), 'u1'), 2, 'como siempre, para quien ayuda de vez en cuando');
  assert.equal(A.helpedOf(many(6), 'u1'), A.UNCONF_MAX, 'lo que nadie confirmó tiene techo');
  assert.equal(A.quotaMax(A.helpedOf([...many(6), ...many(4, { targetSaid: 'si' }).map((q, i) => ({ ...q, from: 'c' + i }))], 'u1')), 10, 'más allá, con presentaciones confirmadas');
  assert.equal(A.helpedOf([{ from: 'u2', offers: [{ state: 'fruto', holder: 'u1' }, { state: 'fruto', holder: 'u1', targetSaid: 'si' }] }], 'u1'), 1.5, 'la confirmada cuenta primero, entera');
});
test('a dos saltos: lo pasa solo quien puede dar fe, con lo que vio', () => {
  const L = (...rows) => new Map(rows.map(([a, b, st]) => [a + '>' + b, { a, b, kept: 0, fruit: 0, ...st }]));
  assert.equal(A.knownTo(L(), 'u1', 'u2'), false, 'sin historia');
  assert.equal(A.knownTo(L(['u1', 'u2', { kept: 1 }]), 'u1', 'u2'), true, 'hicieron una entre ellos');
  assert.equal(A.knownTo(L(['u2', 'u1', { fruit: 1 }]), 'u1', 'u2'), true, 'en cualquiera de los dos sentidos');
  assert.equal(A.knownTo(L(['u1', 'u9', { kept: 1 }]), 'u1', 'u2'), false, 'una intro con otra cuenta no le dice nada a quien no trató con ninguna');
  assert.equal(A.knownTo(L(['u1', 'u9', { kept: 1 }], ['u9', 'u2', { kept: 1 }]), 'u1', 'u2'), false, 'de a tres, una presentación que nadie confirmó no alcanza');
  assert.equal(A.knownTo(L(['u1', 'u9', { kept: 1, conf: 1 }], ['u9', 'u2', { kept: 1, conf: 1 }]), 'u1', 'u2'), true, 'hizo una con alguien con quien u2 también, y las personas presentadas lo confirmaron');
  assert.equal(A.knownTo(L(['u1', 'u9', { kept: 1, conf: 1 }], ['u9', 'u2', { kept: 1 }]), 'u1', 'u2'), false, 'hacen falta las dos confirmadas');
  assert.equal(A.knownTo(L(['u1', 'u2', { spam: 1, asked: 3 }]), 'u1', 'u2'), false, 'pedir o molestar no cuenta');
  assert.equal(A.knownTo(L(['u1', 'u9', { kept: 1, conf: 1 }], ['u9', 'u2', { broken: 1 }]), 'u1', 'u2'), false);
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

test('decisiones de un toque: el link firmado dice quién, qué y hasta cuándo, y no se puede tocar', () => {
  const now = Date.parse('2026-11-12T12:00:00Z');
  const tok = A.signDecision('s3cret', { u: 3, q: 41, o: 2, k: 'hold' }, now);
  assert.match(tok, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/);
  assert.deepEqual(A.readDecision('s3cret', tok, now), { u: 3, q: 41, o: 2, k: 'hold' });
  assert.equal(A.readDecision('otro', tok, now), null); // otra instalación
  assert.equal(A.readDecision('s3cret', tok, now + A.DECIDE_MS + 1000), null); // venció
  const [body, mac] = tok.split('.'); const forged = Buffer.from(Buffer.from(body, 'base64url').toString().replace(/^3\./, '0.')).toString('base64url') + '.' + mac;
  assert.equal(A.readDecision('s3cret', forged, now), null); // cambiar de quién es rompe la firma
  assert.equal(A.readDecision('s3cret', 'basura', now), null);
  assert.equal(A.readDecision('s3cret', A.signDecision('s3cret', { u: 1, q: 1, o: 1, k: 'borrar' }, now), now), null); // solo decisiones conocidas
});

test('pulso: intros con fruto por semana, del pedido al sí, y quién contesta a tiempo', () => {
  const now = Date.parse('2026-11-12T12:00:00Z'); const at = (h) => new Date(now - h * 3600e3).toISOString();
  const Q = [
    { from: 'u1', at: at(30), offers: [{ id: 1, holder: 'u2', state: 'fruto', pickedAt: at(29), acceptedAt: at(27), doneAt: at(10), outcomeAt: at(5) }] }, // esta semana: fruto, 20 h al sí
    { from: 'u2', at: at(24 * 9), offers: [{ id: 1, holder: 'u1', state: 'hecha', targetSaid: 'si', asked: 'pre', answeredAt: at(24 * 9 - 2), pickedAt: at(24 * 9 - 3), acceptedAt: at(24 * 9 - 4), doneAt: at(24 * 9 - 40) }] }, // la semana anterior: la persona dijo que le sirvió
    { from: 'u3', at: at(24 * 5), offers: [{ id: 1, holder: 'u1', state: 'vencida', pickedAt: at(24 * 5 - 1) }, { id: 2, holder: 'u2', state: 'preguntando', asked: 'pre' }] }, // nadie contestó: ni presentó a tiempo ni dijo si hay camino
    { from: 'u1', at: at(2), offers: [{ id: 1, holder: 'u3', state: 'preguntando', asked: 'pre' }] }, // recién: todavía no cuenta como sin respuesta
    { from: 'u4', at: at(24 * 3), offers: [] },
    { from: 'r1', at: at(24 * 3), offers: [] }, // pedido de otra red: no cuenta como búsqueda de acá
  ];
  const p = A.pulse(Q, now);
  assert.equal(p.weeks.length, 8); assert.equal(p.thisWeek, 1); assert.equal(p.lastWeek, 1);
  assert.equal(p.weeks.reduce((a, w) => a + w.made, 0), 2);
  assert.equal(p.hoursToYes, 30); // mediana de 20 h y 40 h
  assert.equal(p.asked, 5); assert.equal(p.answerRate, 60); // contestaron 3 de 5
  assert.equal(p.quests, 5); assert.equal(p.withPath, 2);
  assert.equal(A.weekStart(Date.parse('2026-11-15T23:00:00Z')), Date.parse('2026-11-09T00:00:00Z')); // las semanas arrancan el lunes
});

test('pulso: de los presentados que dijeron que sí, cuántos se sumaron (el circuito que hace crecer la red)', () => {
  const now = Date.parse('2026-11-12T12:00:00Z'); const at = (h) => new Date(now - h * 3600e3).toISOString();
  const Q = [
    { from: 'u1', at: at(50), offers: [{ id: 1, holder: 'u2', state: 'hecha', targetYesAt: at(40), joinedAt: at(39) }, { id: 2, holder: 'u3', state: 'aceptada', targetYesAt: at(30) }] },
    { from: 'u2', at: at(24 * 40), offers: [{ id: 1, holder: 'u1', state: 'fruto', targetYesAt: at(24 * 39), joinedAt: at(24 * 39) }] }, // hace más de 30 días: no cuenta
    { from: 'u3', at: at(10), offers: [{ id: 1, holder: 'u1', state: 'aceptada' }] }, // todavía no dijo que sí
  ];
  const p = A.pulse(Q, now);
  assert.equal(p.saidYes, 2); assert.equal(p.joined, 1); assert.equal(p.joinRate, 50);
  assert.equal(A.pulse([], now).joinRate, null);
  assert.equal(A.MAX_ASK, 8);
});

test('recibos: firmados por la instalación; cambiar una letra o usar otra clave los invalida', () => {
  const crypto = require('crypto'); const pem = (k) => ({ pub: k.publicKey.export({ type: 'spki', format: 'pem' }), priv: k.privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  const a = pem(crypto.generateKeyPairSync('ed25519')), b = pem(crypto.generateKeyPairSync('ed25519'));
  const payload = { type: A.RECEIPT_TYPE, v: 1, id: 'rc_x', from: 'Cami', connector: 'Dino', via: [], to: 'Fer', topic: 'legal', introducedOn: '2026-11-10', confirmedOn: '2026-11-12', outcome: 'dio fruto' };
  const r = A.signReceipt(a.priv, payload);
  assert.deepEqual(A.verifyReceipt(a.pub, r), payload);
  assert.equal(A.verifyReceipt(b.pub, r), null); // otra instalación
  const [body, sig] = r.split('.'); const forged = Buffer.from(Buffer.from(body, 'base64url').toString().replace('Dino', 'Dina')).toString('base64url') + '.' + sig;
  assert.equal(A.verifyReceipt(a.pub, forged), null); // cambiar quién conectó rompe la firma
  assert.equal(A.verifyReceipt(a.pub, A.signReceipt(a.priv, { ...payload, type: 'otra-cosa' })), null); // solo recibos de presentación
  assert.equal(A.verifyReceipt(a.pub, 'basura'), null);
  assert.ok(!('amount' in payload) && !('value' in payload)); // no dice montos
});

test('"¿conocés a alguien?": qué cuenta como un contacto sin datos', () => {
  assert.equal(A.blankProfile({ name: 'Raúl', methods: [{ type: 'phone', value: '1155550000' }] }), true, 'solo nombre y teléfono');
  assert.equal(A.blankProfile({ name: 'Raúl Plomero' }), false, 'una pista en el nombre ya alcanza para buscar');
  assert.equal(A.blankProfile({ name: 'Raúl', methods: [{ type: 'email', value: 'r@acme.com' }] }), false, 'el mail de trabajo dice la empresa');
  assert.equal(A.blankProfile({ name: 'Raúl', canHelp: 'impuestos' }), false);
  assert.equal(A.blankProfile({ name: 'Raúl', rubros: [{ name: 'Seguros', role: '' }] }), false);
  assert.equal(A.blankProfile({ name: 'Raúl', private: true }), false, 'los privados no se pueden elegir');
  assert.equal(A.pickable({ name: 'Raúl', closeness: 1 }), true, 'elegirlo es decir que lo conoce: no hace falta historia');
  for (const flag of ['private', 'noOffer', 'host', 'memberId', 'peerNode', 'deletedAt']) assert.equal(A.pickable({ name: 'Raúl', [flag]: 1 }), false, 'nunca: ' + flag);
  assert.ok(A.BLIND_BLANKS >= 3 && A.BLIND_WEEK <= 3 && A.BLIND_PER_QUEST <= 3, 'pocas veces por semana y por pedido, y solo en redes con varios contactos sin datos');
  assert.equal(A.pinpoints('el CFO de Globant', [{ name: 'Luis - CFO', methods: [{ type: 'email', value: 'luis@globant.com' }] }]), true, 'una pista también puede señalar a alguien: no se contesta');
});
