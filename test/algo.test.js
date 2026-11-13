// El motor de sugerencias: sinónimos, negaciones, vigencia de lo que busca, aprendizaje, variedad, predictor de fruto,
// capa colectiva, caminos alternativos y vínculos probables. Al final, una prueba de calidad sobre una red de ejemplo.
const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../public/core.js');
const A = require('../agents.js');

const tk = (o = '', s = '', i = '', sf) => { const O = K.phraseTokens(o), S = K.phraseTokens(s), I = K.phraseTokens(i); return { o: O.all, oh: O.head, s: S.all, sh: S.head, i: I.all, ih: I.head, ...(sf != null ? { sf } : {}) }; };
const flat = () => 1;

test('raíces: "marketplace" ya no se confunde con "marketing"', () => {
  assert.deepEqual(K.overlap(K.tokens('marketing digital'), K.tokens('vende en un marketplace')), []);
  assert.deepEqual(K.overlap(K.tokens('marketplace'), K.tokens('marketplaces')), ['mktplc']);
});

test('negaciones: lo que viene después de "ya no" o "no" no cuenta', () => {
  assert.deepEqual([...K.phraseTokens('ya no busca socio').all], []);
  assert.deepEqual([...K.phraseTokens('inversores, no socios').all], ['invers']);
  assert.deepEqual([...K.phraseTokens('local en Palermo, nunca franquicias').all].sort(), ['local', 'palerm']);
  assert.ok(K.phraseTokens('productos sin gluten').all.has('gluten'), '"sin" no es una negación de lo que ofrece');
  const m = K.matchPair(tk('socio inversor'), tk('', 'ya no busca socio'), flat);
  assert.equal(m.ok, false);
});

test('sinónimos: "abogado" ofrece lo que busca quien pide "asesoría legal"', () => {
  const a = tk('abogado societario'), b = tk('', 'legal, para armar la sociedad');
  assert.deepEqual(K.candidatePairs([{ id: 1, ...a }, { id: 2, ...b }]), [[1, 2]]);
  const m = K.matchPair(a, b, flat);
  assert.equal(m.ok, true); assert.deepEqual(m.ab, ['abogad'], 'la palabra que se muestra es la de quien ofrece');
  const exact = K.matchPair(tk('abogado'), tk('', 'abogado'), flat);
  assert.ok(exact.biz > K.matchPair(tk('abogado'), tk('', 'legal'), flat).biz, 'la palabra exacta vale más que el sinónimo');
  assert.equal(K.matchPair(tk('abogado'), tk('', 'pediatra'), flat).ok, false);
  assert.ok(K.matchTokens(m).includes('legal') && K.matchTokens(m).includes('abogad'), 'aprende de las palabras de los dos lados');
});

test('sinónimos: una palabra acompañante igual no tapa al sinónimo entre las principales', () => {
  // "gráfico" coincide igual pero es acompañante; "diseño" ↔ "diseñadora" son las principales y van por sinónimo
  const m = K.matchPair(tk('diseñadora gráfica'), tk('', 'diseño gráfico'), flat);
  assert.equal(m.ok, true, 'lo más preciso no puede quedar afuera');
  assert.deepEqual(m.ab.slice().sort(), ['disena', 'grafic']);
  assert.ok(m.biz >= K.matchPair(tk('diseñadora gráfica'), tk('', 'un diseñador'), flat).biz, 'vale al menos lo que la frase más vaga');
  // si las principales ya coincidieron iguales, el resto del concepto no se cuenta dos veces
  const twice = K.matchPair(tk('abogado, asesoría legal'), tk('', 'abogado jurídico'), flat);
  assert.deepEqual(twice.ab, ['abogad']);
  assert.equal(twice.biz, K.matchPair(tk('abogado'), tk('', 'abogado'), flat).biz);
});

test('una búsqueda vieja pesa menos que una recién confirmada', () => {
  const fresh = K.matchPair(tk('contador'), tk('', 'contador', '', 1), flat);
  const old = K.matchPair(tk('contador'), tk('', 'contador', '', K.seeksFactor({ seeks: 'vieja' })), flat);
  assert.ok(old.biz < fresh.biz * 0.5); assert.equal(old.stale, true); assert.equal(fresh.stale, false);
  assert.equal(K.seeksFactor({ seeks: 'vigente' }), 1); assert.equal(K.seeksFactor({ seeks: null }), 1);
  assert.equal(K.matchPair(tk('contador'), tk('', 'contador', '', 0.4), flat, 'estricta').ok, false, 'en estricta, una búsqueda vieja sola no alcanza');
});

test('learnedWeights: no depende del orden, reparte la culpa y olvida con el tiempo', () => {
  const xs = [{ status: 'descartada', why: 'sin-sentido', tokens: ['a'], date: '2026-01-01' }, { status: 'dio_fruto', tokens: ['a'], date: '2026-02-01' }, { status: 'descartada', why: 'sin-sentido', tokens: ['a'], date: '2026-03-01' }];
  assert.equal(K.learnedWeights(xs)('a'), K.learnedWeights(xs.slice().reverse())('a'));
  const one = K.learnedWeights([{ status: 'descartada', why: 'sin-sentido', tokens: ['x'] }]);
  const many = K.learnedWeights([{ status: 'descartada', why: 'sin-sentido', tokens: ['x', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'] }]);
  assert.ok(one('x') < many('x') && many('x') < 1, 'un descarte con 9 palabras culpa menos a cada una');
  const now = K.learnedWeights([{ status: 'descartada', why: 'sin-sentido', tokens: ['x'], date: '2026-10-01' }], '2026-11-01');
  const longAgo = K.learnedWeights([{ status: 'descartada', why: 'sin-sentido', tokens: ['x'], date: '2022-10-01' }], '2026-11-01');
  assert.ok(now('x') < longAgo('x'), 'lo de hace 4 años casi no pesa');
});

test('outcomeBoost: "no me animo" y "ya se conocen" no bajan el cruce de rubros', () => {
  const g = (id) => (id < 10 ? 'A' : 'B');
  const mk = (why) => [1, 2, 3, 4].map(() => ({ a: 1, b: 11, status: 'descartada', ...(why ? { why } : {}) }));
  assert.equal(K.outcomeBoost(mk('miedo'), g)('A', 'B'), 1);
  assert.equal(K.outcomeBoost(mk('conocidos'), g)('A', 'B'), 1);
  const nonsense = K.outcomeBoost(mk('sin-sentido'), g)('A', 'B'), declined = K.outcomeBoost(mk(''), g)('A', 'B');
  assert.ok(nonsense < 0.8); assert.ok(declined < 1 && declined > nonsense, 'que alguno diga que no pesa la mitad');
  const old = K.outcomeBoost(mk('sin-sentido').map((x) => ({ ...x, date: '2018-01-01' })), g, '2026-11-01')('A', 'B');
  assert.ok(old > nonsense, 'lo viejo pesa menos');
});

test('diversify: una persona no ocupa toda la lista', () => {
  const xs = [{ a: 1, b: 2, p: 0.9 }, { a: 1, b: 3, p: 0.88 }, { a: 1, b: 4, p: 0.86 }, { a: 5, b: 6, p: 0.8 }, { a: 7, b: 8, p: 0.7 }];
  const out = K.diversify(xs, { key: 'p' });
  assert.deepEqual(out.map((x) => x.a + '-' + x.b), ['1-2', '5-6', '7-8', '1-3', '1-4']);
  assert.equal(K.diversify(xs, { key: 'p', max: 2 }).length, 2);
  assert.equal(K.diversify([], { key: 'p' }).length, 0);
});

test('predictor de fruto: de fábrica ordena con sentido', () => {
  const F = K.fruitModel([]);
  const strong = { biz: 8, cl: 4, fr: 1, cm: 2 }, weak = { soft: 1, cl: 2, fr: 0 };
  assert.ok(F.predict(strong) > 0.6 && F.predict(weak) < 0.25, `${F.predict(strong)} / ${F.predict(weak)}`);
  assert.ok(F.predict({ ai: 9, cl: 3 }) > F.predict({ ai: 5, cl: 3 }));
  assert.ok(F.predict({ biz: 4, ob: 1.4 }) > F.predict({ biz: 4, ob: 0.7 }));
  assert.ok(F.predict({ biz: 4, co: 0.6 }) > F.predict({ biz: 4, co: null }) && F.predict({ biz: 4, co: null }) > F.predict({ biz: 4, co: 0.05 }));
  assert.equal(F.n, 0); assert.deepEqual(F.learned, []);
  assert.equal(K.fruitBand(0.7), 'alta'); assert.equal(K.fruitBand(0.5), 'media'); assert.equal(K.fruitBand(0.1), 'baja');
});

test('predictor de fruto: aprende de tus resultados, y con pocos casi no se mueve', () => {
  // en esta red, lo que da fruto son los amigos en común; el cruce de texto no predice nada
  const ex = [];
  for (let i = 0; i < 40; i++) { const cm = i % 2 ? 3 : 0; ex.push({ sig: { biz: (i % 5) * 2, cm, cl: 3 }, status: cm ? 'dio_fruto' : 'no_funciono' }); }
  const base = K.fruitModel([]), F = K.fruitModel(ex);
  const d = (M) => M.predict({ biz: 4, cm: 3, cl: 3 }) - M.predict({ biz: 4, cm: 0, cl: 3 });
  assert.ok(d(F) > d(base) + 0.2, `los amigos en común pesan más: ${d(F)} vs ${d(base)}`);
  assert.equal(F.learned[0].key, 'cm'); assert.ok(F.learned[0].delta > 0);
  const few = K.fruitModel(ex.slice(0, 2));
  assert.ok(Math.abs(few.predict({ biz: 4, cl: 3 }) - base.predict({ biz: 4, cl: 3 })) < 0.08, 'dos ejemplos no dan vuelta el modelo');
  assert.deepEqual(K.fruitModel(ex).weights, K.fruitModel(ex).weights, 'determinista');
});

test('fruitLabel: qué enseña cada intro', () => {
  assert.equal(K.fruitLabel({ status: 'dio_fruto' }).y, 1);
  assert.equal(K.fruitLabel({ status: 'descartada', why: 'sin-sentido' }).y, 0);
  assert.equal(K.fruitLabel({ status: 'descartada', why: 'miedo' }), null);
  assert.equal(K.fruitLabel({ status: 'descartada' }), null, 'que alguno diga que no lo aprende el modelo de aceptación, no este');
  assert.equal(K.fruitLabel({ status: 'consultando' }), null);
  assert.equal(K.fruitLabel({ status: 'hecha', date: '2026-10-01' }, '2026-11-01'), null, 'recién hecha: todavía no se sabe');
  assert.ok(K.fruitLabel({ status: 'hecha', date: '2026-01-01' }, '2026-11-01').y < 0.5);
  assert.ok(K.fruitLabel({ status: 'ignorada' }).w <= 0.3);
});

test('capa colectiva: solo cuentas, y un cruce aparece con dos personas o más', () => {
  const contacts = [{ id: 1, rubros: [{ name: 'Inversión' }] }, { id: 2, rubros: [{ name: 'Software' }] }, { id: 3, rubros: [{ name: 'Salud' }] }, { id: 4 }];
  const mine = K.collectiveCounts([{ a: 1, b: 2, type: 'negocio', status: 'dio_fruto' }, { a: 2, b: 1, type: 'negocio', status: 'no_funciono' }, { a: 1, b: 3, type: 'negocio', status: 'dio_fruto' }, { a: 1, b: 4, status: 'dio_fruto' }, { a: 1, b: 2, status: 'consultando' }, { a: 1, b: 2, type: 'negocio', status: 'descartada', why: 'miedo' }], contacts);
  assert.deepEqual(mine, { 'inversion|software#negocio': { n: 2, ok: 1 }, 'inversion|salud#negocio': { n: 1, ok: 1 } });
  assert.ok(!JSON.stringify(mine).match(/"(a|b|id|name|date)"/), 'no viajan personas ni fechas');
  const other = { 'inversion|software#negocio': { n: 4, ok: 3 } };
  const all = K.collectiveMerge([mine, other]);
  assert.deepEqual(all, { 'inversion|software#negocio': { n: 6, ok: 4 } }, 'el cruce que aportó una sola persona no sale');
  assert.deepEqual(K.collectiveMerge([mine]), {});
  const rate = K.collectiveRate(all);
  assert.equal(rate('software', 'inversion', 'negocio'), 0.56); assert.equal(rate('salud', 'inversion', 'negocio'), null);
  assert.equal(K.collectiveRate(null)('a', 'b', 'negocio'), null);
});

test('warmPaths: da caminos por gente distinta y el directo una sola vez', () => {
  const contacts = [{ id: 1, closeness: 5 }, { id: 2, closeness: 4 }, { id: 3, closeness: 1 }, { id: 4, closeness: 3 }];
  const adj = new Map([[1, new Set([3])], [2, new Set([3])], [3, new Set([1, 2])], [4, new Set()]]);
  const ps = K.warmPaths(contacts, adj, 3);
  assert.deepEqual(ps.map((p) => p.path.join('>')), ['0>1>3', '0>2>3', '0>3']);
  assert.ok(ps[0].cost <= ps[1].cost && ps[1].cost <= ps[2].cost);
  assert.deepEqual(K.warmPaths(contacts, adj, 4).map((p) => p.path.join('>')), ['0>4']);
  assert.deepEqual(K.warmPaths(contacts, adj, 99), []);
  assert.deepEqual(K.warmPath(contacts, adj, 3, null, null, new Set([1])).path, [0, 2, 3]);
});

test('warmPaths: otro camino que arranca por otra persona aunque comparta a alguien del medio', () => {
  const contacts = [{ id: 1, closeness: 5 }, { id: 2, closeness: 5 }, { id: 4, closeness: 1 }, { id: 3, closeness: 1 }];
  const adj = new Map([[1, new Set([4])], [2, new Set([4])], [4, new Set([1, 2, 3])], [3, new Set([4])]]);
  const ps = K.warmPaths(contacts, adj, 3, () => 1.2);
  assert.deepEqual(ps.map((p) => p.path.join('>')), ['0>1>4>3', '0>2>4>3', '0>3']);
  assert.ok(ps.every((p, i) => !i || p.cost >= ps[i - 1].cost));
});

test('warmPaths: si escribirle directo sale mejor, igual aparece quién te lo presenta', () => {
  const contacts = [{ id: 1, closeness: 4 }, { id: 3, closeness: 2 }];
  const adj = new Map([[1, new Set([3])], [3, new Set([1])]]);
  assert.deepEqual(K.warmPaths(contacts, adj, 3).map((p) => p.path.join('>')), ['0>3', '0>1>3']);
  assert.deepEqual(K.warmPath(contacts, adj, 3).path, [0, 3], 'el mejor sigue siendo el directo (empate: gana el directo)');
  assert.deepEqual(K.warmPath(contacts, adj, 3, null, null, null, { direct: false }).path, [0, 1, 3]);
  assert.equal(K.warmPaths(contacts, adj, 3, null, null, 1).length, 1, 'con k=1, solo el mejor');
});

test('warmTree: un solo cálculo da el mismo camino más cálido que buscarlo destino por destino', () => {
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // la versión de antes (barrido lineal), como referencia
  const ref = (contacts, adj, t, lc, mc) => {
    const dist = new Map([[0, 0]]), done = new Set();
    for (;;) {
      let u = null, best = Infinity; dist.forEach((d, v) => { if (!done.has(v) && d < best) { best = d; u = v; } });
      if (u === null) break; done.add(u);
      (u === 0 ? contacts.map((c) => [c.id, 6 - (c.closeness || 2) + mc(c)]) : [...(adj.get(u) || [])].map((w) => [w, lc(u, w)])).forEach(([w, c]) => { if (best + c < (dist.get(w) ?? Infinity)) dist.set(w, best + c); });
    }
    return dist.get(t);
  };
  for (let g = 0; g < 5; g++) {
    const n = 60; const contacts = Array.from({ length: n }, (_, i) => ({ id: i + 1, closeness: 1 + Math.floor(rnd() * 5) }));
    const adj = new Map(contacts.map((c) => [c.id, new Set()])); const w = new Map();
    for (let e = 0; e < 150; e++) { const a = 1 + Math.floor(rnd() * n), b = 1 + Math.floor(rnd() * n); if (a === b) continue; adj.get(a).add(b); adj.get(b).add(a); w.set(Math.min(a, b) + '-' + Math.max(a, b), 1 + rnd() * 2.5); }
    const lc = (a, b) => w.get(Math.min(a, b) + '-' + Math.max(a, b)); const mc = (c) => (c.id % 7) * 0.2 - 0.4;
    const tree = K.warmTree(contacts, adj, lc, mc);
    contacts.forEach((c) => {
      const p = tree.path(c.id); const one = K.warmPath(contacts, adj, c.id, lc, mc);
      assert.ok(Math.abs(p.cost - ref(contacts, adj, c.id, lc, mc)) < 1e-9);
      assert.deepEqual(p.path, one.path);
      const sum = p.path.slice(1).reduce((s, v, i) => s + (i ? lc(p.path[i], v) : 6 - contacts[v - 1].closeness + mc(contacts[v - 1])), 0);
      assert.ok(Math.abs(sum - p.cost) < 1e-9, 'el costo es la suma de los pasos');
    });
  }
  assert.equal(K.warmTree([], new Map()).path(5), null);
});

test('askCosts: favores, intros que dieron fruto o no, e intros de los últimos 30 días', () => {
  const favors = [1, 2, 3].map(() => ({ contactId: 1, dir: 'recibi' })).concat([{ contactId: 2, dir: 'di' }]);
  const intros = [
    { a: 2, b: 3, status: 'dio_fruto', date: '2026-01-01' },
    { a: 3, b: 4, status: 'no_funciono', date: '2026-01-01' },
    ...[1, 2, 3, 4].map((n) => ({ a: 5, b: 10 + n, status: 'hecha', date: '2026-11-0' + n })),
    { a: 6, b: 7, status: 'hecha', date: '2026-09-01' }, { a: 6, b: 8, status: 'descartada', why: 'no_sentido', date: '2026-11-05' },
  ];
  const m = K.askCosts(favors, intros, '2026-11-10');
  assert.equal(m.get(1), K.askCost({ owe: 3 })); assert.ok(m.get(1) > 0);
  assert.ok(m.get(2) < 0, 'una intro que dio fruto ayuda'); assert.ok(m.get(4) > 0, 'una que no funcionó cuesta');
  assert.equal(m.get(5), K.askCost({ recent: 4 }));
  assert.equal(m.has(6), false, 'lo de hace más de 30 días y lo descartado no cuentan como recientes');
  assert.equal(K.startCost('vieja', 1), 3); assert.equal(K.startCost('vigente', -5), -1); assert.equal(K.startCost(null), K.vigenciaCost('sin_registro'));
});

test('askCost: deberle favores cuesta; intros que dieron fruto con esa persona, ayudan', () => {
  assert.equal(K.askCost({}), 0); assert.equal(K.askCost({ owe: 1 }), 0);
  assert.ok(K.askCost({ owe: 3 }) > 0); assert.ok(K.askCost({ fruits: 2 }) < 0); assert.ok(K.askCost({ failed: 2 }) > 0);
  assert.ok(K.askCost({ owe: 50 }) <= 1 && K.askCost({ fruits: 50 }) >= -0.8);
});

test('likelyPairs: un amigo en común que conoce a todos dice menos que dos que conocen a pocos', () => {
  const contacts = Array.from({ length: 30 }, (_, i) => ({ id: i + 1 }));
  // 1 y 2 comparten a 3 y 4 (que conocen poco); 5 y 6 comparten a 7 y 8, que conocen a todo el mundo
  const relations = [[1, 3], [2, 3], [1, 4], [2, 4], [5, 7], [6, 7], [5, 8], [6, 8]].map(([a, b]) => ({ a, b }));
  for (let i = 9; i <= 30; i++) { relations.push({ a: 7, b: i }, { a: 8, b: i }); }
  const out = K.likelyPairs({ contacts, relations }); const sc = (k) => out.find((p) => p.a + '-' + p.b === k)?.score || 0;
  assert.ok(sc('1-2') > sc('5-6') * 1.5, `${sc('1-2')} vs ${sc('5-6')}`);
  assert.ok(sc('1-2') >= 2);
});

test('agentes: la confianza olvida (un año = la mitad) y las filas viejas siguen valiendo', () => {
  const now = Date.parse('2026-11-01T00:00:00Z'); const yr = 365 * 864e5;
  const row = A.note({ ...A.emptyStats() }, 'spam', now - 3 * yr);
  assert.equal(row.spam, 1, 'la cuenta entera queda para mostrar el motivo');
  assert.ok(A.score(row, 0.6, now) > A.score(row, 0.6, now - 3 * yr), 'un pedido basura de hace 3 años pesa menos que uno de hoy');
  assert.ok(A.score(row, 0.6, now) < 0.6);
  assert.equal(A.score({ kept: 3, fruit: 2 }, 0.6, now), A.score({ kept: 3, fruit: 2 }), 'sin fechas no envejece');
  const legacy = A.note({ ...A.emptyStats(), kept: 4 }, 'kept', now);
  assert.equal(legacy.kept, 5); assert.equal(legacy.w.kept, 5, 'lo anterior entra entero y envejece desde ahora');
  const t = A.note(A.note({ ...A.emptyStats() }, 'kept', now - yr), 'kept', now);
  assert.ok(Math.abs(t.w.kept - 1.5) < 0.01);
});

test('agentes: "el CFO de Acme" señala a una persona y no se contesta; "alguien de Acme" sí', () => {
  const cs = [{ name: 'Ana Ruiz', company: 'Acme', rubros: [{ name: 'Finanzas', role: 'CFO' }] }, { name: 'Luis Paz', company: 'Acme', rubros: [{ name: 'Tecnología', role: 'Desarrollador' }] }, { name: 'Eva Sol', company: 'Otra', rubros: [{ name: 'Finanzas', role: 'CFO' }] }];
  assert.equal(A.pinpoints('necesito llegar al CFO de Acme', cs), true);
  assert.equal(A.pinpoints('alguien de Acme', cs), false);
  assert.equal(A.pinpoints('un CFO con experiencia en fintech', cs), false);
  const two = [...cs, { name: 'Pia Mar', company: 'Acme', rubros: [{ name: 'Tecnología', role: 'Desarrollador senior' }] }];
  assert.equal(A.pinpoints('un desarrollador de Acme', two), false, 'si hay varios con ese rol ahí, no señala a nadie');
});

test('agentes: reformular con sinónimos sigue siendo el mismo pedido', () => {
  const a = A.toks('un abogado societario en Madrid'), b = A.toks('asesor legal societario de Madrid');
  assert.ok(A.sameAsk(a, b) >= 0.6, String(A.sameAsk(a, b))); assert.ok(A.jaccard(a, b) < 0.6, 'por palabras sueltas se escapaba');
  assert.ok(A.sameAsk(a, A.toks('diseñadora de marca')) < 0.2);
});

test('valor: una intro que trajo un cliente enseña más que una sin valor anotado', () => {
  assert.equal(K.valueWeight({ status: 'dio_fruto' }), 1);
  assert.ok(K.valueWeight({ value: { kind: 'cliente' } }) > K.valueWeight({ value: { kind: 'otro' } }));
  assert.ok(K.valueWeight({ value: { kind: 'cliente', amount: 50000 } }) > K.valueWeight({ value: { kind: 'cliente', amount: 100 } }));
  assert.ok(K.valueWeight({ value: { kind: 'inversion', amount: 1e12 } }) <= 2);
  assert.ok(K.fruitLabel({ status: 'dio_fruto', value: { kind: 'cliente', amount: 20000 } }).w > K.fruitLabel({ status: 'dio_fruto' }).w);
  const plain = K.learnedWeights([{ status: 'dio_fruto', tokens: ['x'] }]), big = K.learnedWeights([{ status: 'dio_fruto', tokens: ['x'], value: { kind: 'cliente', amount: 50000 } }]);
  assert.ok(big('x') > plain('x'));
});

test('aceptación: quién dijo que sí y quién que no, y un modelo aparte del de fruto', () => {
  const intros = [{ a: 1, b: 2, status: 'hecha' }, { a: 1, b: 3, status: 'descartada', aOk: true, bOk: false }, { a: 4, b: 3, status: 'consultando', optin: { b: { answer: 'no' } } }, { a: 1, b: 5, status: 'consultando', aAsked: true }];
  const st = K.acceptStats(intros);
  assert.deepEqual(st.get(1), { yes: 2, no: 0 }); assert.deepEqual(st.get(3), { yes: 0, no: 2 }); assert.equal(st.get(5), undefined);
  assert.ok(K.acceptRate(st.get(1)) > 0.67 && K.acceptRate(st.get(3)) < 0.5); assert.equal(K.acceptRate(undefined), null);
  assert.equal(K.acceptLabel({ status: 'hecha' }).y, 1); assert.equal(K.acceptLabel({ status: 'dio_fruto' }).y, 1);
  assert.equal(K.acceptLabel({ status: 'consultando', bOk: false }).y, 0); assert.equal(K.acceptLabel({ status: 'descartada' }).y, 0);
  assert.equal(K.acceptLabel({ status: 'descartada', why: 'sin-sentido' }), null, 'la descartaste vos: no dice nada de si iban a aceptar');
  assert.equal(K.acceptLabel({ status: 'consultando' }), null);
  const A = K.acceptModel([]);
  assert.ok(A.predict({ cl: 3, fr: 0.5, ac: 0.9 }) > A.predict({ cl: 3, fr: 0.5, ac: 0.3 }) + 0.2, 'quien suele decir que no, baja');
  assert.ok(A.predict({ cl: 3, fr: 0.5 }) > 0.6, 'sin historia, lo normal es que acepten');
  assert.ok(A.predict({ cl: 3, fr: 0.5, fa: 3 }) < A.predict({ cl: 3, fr: 0.5, fa: 0 }), 'presentarlos mucho en el mes baja la chance');
  assert.equal(K.acceptBand(0.8), 'probable'); assert.equal(K.acceptBand(0.6), 'puede'); assert.equal(K.acceptBand(0.3), 'dificil');
});

test('momento y cansancio entran al predictor de fruto', () => {
  const F = K.fruitModel([]);
  assert.ok(F.predict({ biz: 4, mo: 1 }) > F.predict({ biz: 4, mo: 0 }));
  assert.ok(F.predict({ biz: 4, fa: 3 }) < F.predict({ biz: 4, fa: 0 }));
  assert.equal(F.predict({ biz: 4 }), F.predict({ biz: 4, mo: 0, fa: 0 }), 'las intros guardadas antes (sin esas señales) valen igual que antes');
  assert.ok(K.askCost({ recent: 4 }) > K.askCost({ recent: 1 })); assert.equal(K.askCost({ recent: 1 }), 0); assert.ok(K.askCost({ recent: 50 }) <= 0.9);
});

test('calibración: mide si las de chance alta dieron más fruto', () => {
  const mk = (pf, status, extra = {}) => ({ sig: { pf }, status, date: '2026-10-01', ...extra });
  const good = [mk(0.8, 'dio_fruto'), mk(0.7, 'dio_fruto'), mk(0.9, 'no_funciono'), mk(0.2, 'no_funciono'), mk(0.3, 'descartada', { why: 'sin-sentido' }), mk(0.5, 'no_funciono'), mk(0.1, 'consultando'), mk(0.9, 'descartada', { why: 'miedo' }), { status: 'dio_fruto' }];
  const c = K.calibration(good, '2026-11-01');
  assert.equal(c.n, 6); assert.deepEqual(c.bands.alta, { n: 3, ok: 2 }); assert.deepEqual(c.bands.media, { n: 1, ok: 0 }); assert.deepEqual(c.bands.baja, { n: 2, ok: 0 });
  assert.equal(c.verdict, 'bien');
  assert.equal(K.calibration(good.slice(0, 3), '2026-11-01').verdict, null, 'con pocos resultados no opina');
  const bad = [mk(0.8, 'no_funciono'), mk(0.7, 'no_funciono'), mk(0.9, 'no_funciono'), mk(0.2, 'dio_fruto'), mk(0.3, 'dio_fruto'), mk(0.5, 'no_funciono')];
  assert.equal(K.calibration(bad, '2026-11-01').verdict, 'mal');
  assert.equal(K.calibration([mk(0.8, 'hecha', { date: '2026-01-01' })], '2026-11-01').bands.alta.n, 1, 'hecha hace meses sin fruto cuenta como que no dio');
  assert.equal(K.calibration([mk(0.8, 'hecha')], '2026-11-01').n, 0);
});

test('explorar: elige pocos, de los mejores, sin repetir persona, y el mismo día da lo mismo', () => {
  const items = [{ a: 1, b: 2, p: 0.3 }, { a: 1, b: 3, p: 0.29 }, { a: 4, b: 5, p: 0.28 }, { a: 6, b: 7, p: 0.1 }];
  const x = K.pickExplore(items, 2, '2026-11-12');
  assert.equal(x.length, 2); assert.deepEqual(x, K.pickExplore(items, 2, '2026-11-12'));
  const ids = x.flatMap((y) => [y.a, y.b]); assert.equal(new Set(ids).size, 4, 'no repite persona');
  assert.deepEqual(K.pickExplore([], 2, 'x'), []); assert.equal(K.pickExplore(items, 1, 'x').length, 1);
  const days = new Set(Array.from({ length: 12 }, (_, d) => JSON.stringify(K.pickExplore(items, 1, '2026-11-' + (10 + d))))); assert.ok(days.size > 1, 'rota con los días');
});

test('matchPair: cada palabra cuenta una vez por par', () => {
  const pad = Array.from({ length: 20 }, () => tk('', '', 'viajes'));
  const A = tk('contador'), both = tk('', 'contador', 'contador'), only = tk('', 'contador'), w = K.tokenWeights([A, both, only, ...pad]);
  const m2 = K.matchPair(A, both, w), m1 = K.matchPair(A, only, w);
  assert.equal(m2.score, m1.score, 'buscarlo y además interesarle no suma dos veces'); assert.deepEqual(m2.ai, []);
  const F = tk('fotografía', '', 'fotografía'), G = tk('', '', 'fotografía'); const mf = K.matchPair(F, G, w);
  assert.deepEqual(mf.ai, ['fotogr']); assert.deepEqual(mf.shared, [], 'lo que ya cruzó con lo que ofrece no vuelve a contar como interés en común');
  const H = tk('', '', 'pádel, vinos'), I = tk('', '', 'pádel, vinos'); assert.deepEqual(K.matchPair(H, I, w).shared.sort(), ['padel', 'vino'].sort(), 'los intereses en común solos siguen contando');
});

test('matchOk: dice lo mismo que matchPair en cada nivel, sin recalcular', () => {
  const items = RED.map((p) => ({ id: p.id, ...tk(p.o, p.s, p.i, p.sf) })); const w = K.tokenWeights(items);
  for (const [a, b] of K.candidatePairs(items)) for (const lv of ['estricta', 'normal', 'amplia']) {
    const m = K.matchPair(items[a - 1], items[b - 1], w, lv); assert.equal(K.matchOk(m, lv), m.ok, `${a}-${b} ${lv}`);
  }
  assert.equal(K.matchOk(null), false);
});

test('learnedWeights: "no funcionó" baja las palabras, a la mitad que "no tiene sentido"', () => {
  const nope = K.learnedWeights([{ status: 'no_funciono', tokens: ['vino'], date: '2026-11-01' }], '2026-11-01');
  const bad = K.learnedWeights([{ status: 'descartada', why: 'sin-sentido', tokens: ['vino'], date: '2026-11-01' }], '2026-11-01');
  assert.ok(nope('vino') < 1 && nope('vino') > bad('vino'), `${nope('vino')} entre ${bad('vino')} y 1`);
  assert.equal(K.learnedWeights([{ status: 'descartada', why: 'no-me-animo', tokens: ['vino'] }])('vino'), 1);
});

test('pickExplore: con boost, prefiere lo que menos se probó', () => {
  const items = Array.from({ length: 10 }, (_, k) => ({ a: 2 * k + 1, b: 2 * k + 2, p: 0.3 - k * 0.01, fresh: k >= 8 }));
  const top = (boost) => new Set(K.pickExplore(items, 8, 's', boost).map((x) => x.a));
  assert.ok(!top(null).has(17) && !top(null).has(19), 'sin boost, los dos últimos no entran');
  const b = top((x) => (x.fresh ? 1.5 : 1)); assert.ok(b.has(17) && b.has(19), 'con boost, entran');
});

test('profileKey: cambia con lo que ofrece o busca, no con mayúsculas, tildes ni espacios', () => {
  const a = { seeks: 'Proveedor de vinos', canHelp: 'Diseño' };
  assert.equal(K.profileKey(a), K.profileKey({ seeks: '  proveedor   de VINOS ', canHelp: 'diseno', notes: 'otra cosa' }));
  assert.notEqual(K.profileKey(a), K.profileKey({ ...a, seeks: '' })); assert.notEqual(K.profileKey(a), K.profileKey({ ...a, canHelp: 'Diseño web' }));
  assert.equal(typeof K.profileKey(null), 'string');
});

test('peerMatches: sinónimos, lo negado no cuenta y el lugar solo no alcanza', () => {
  const ppl = [{ r: 'Legal', o: 'asesoría jurídica' }, { r: 'Abogacía' }, { r: 'Diseño', ci: 'Madrid' }, { o: 'ya no hace contabilidad, ahora diseño' }, { r: 'Contador', ci: 'Madrid' }];
  assert.deepEqual(K.peerMatches(ppl, 'abogado').map((p) => p.r), ['Legal', 'Abogacía']);
  assert.equal(K.peerMatches(ppl, 'contabilidad').length, 1, 'quien ya no hace contabilidad no aparece');
  assert.deepEqual(K.peerMatches(ppl, 'busco un contador en Madrid').map((p) => p.r), ['Contador'], 'el diseñador de Madrid no encaja solo por la ciudad');
  assert.equal(K.peerMatches(ppl, 'Madrid').length, 2, 'buscar solo un lugar sigue andando');
  assert.deepEqual(K.peerMatches(ppl, ''), []);
});

test('sameRubro: iguales o del mismo grupo de sinónimos', () => {
  assert.ok(K.sameRubro('Abogacía', 'Legal')); assert.ok(K.sameRubro('Finanzas', 'finanzas'));
  assert.ok(!K.sameRubro('Finanzas', 'Legal')); assert.ok(!K.sameRubro('', 'Legal'));
});

test('fruitLabel: lo que contaron los presentados desde su link enseña, menos que si lo marcás vos', () => {
  const h = (a, b) => ({ status: 'hecha', date: '2026-11-01', optin: { ...(a ? { a: { outcome: a } } : {}), ...(b ? { b: { outcome: b } } : {}) } });
  assert.deepEqual(K.fruitLabel(h('si', 'si'), '2026-11-10'), { y: 1, w: 0.7 });
  assert.deepEqual(K.fruitLabel(h('si', null), '2026-11-10'), { y: 1, w: 0.5 });
  assert.deepEqual(K.fruitLabel(h('no', 'no'), '2026-11-10'), { y: 0.1, w: 0.5 });
  assert.deepEqual(K.fruitLabel(h('si', 'no'), '2026-11-10'), { y: 0.6, w: 0.4 });
  assert.equal(K.fruitLabel(h(null, null), '2026-11-10'), null, 'sin respuestas y reciente, todavía no se sabe');
  assert.deepEqual(K.fruitLabel({ ...h('no', 'no'), status: 'dio_fruto' }, '2026-11-10').y, 1, 'si la marcaste vos, manda lo tuyo');
});

// ---------- calidad: una red de ejemplo con intros buenas y trampas ----------
// Cada cambio al motor tiene que mantener (o subir) cuántas de las primeras sugerencias son buenas.
function suggest(people, level = 'normal') {
  const items = people.map((p) => ({ id: p.id, ...tk(p.o, p.s, p.i, p.sf) })); const by = new Map(items.map((x) => [x.id, x]));
  const w = K.tokenWeights(items); const F = K.fruitModel([]); const out = [];
  for (const [a, b] of K.candidatePairs(items)) { const m = K.matchPair(by.get(a), by.get(b), w, level); if (m.ok) out.push({ a, b, p: F.predict({ biz: m.biz, soft: m.soft, cl: 3, fr: 0.5 }) }); }
  return K.diversify(out.sort((x, y) => y.p - x.p || x.a - y.a || x.b - y.b), { key: 'p' });
}
const RED = [
  { id: 1, o: 'abogado societario', i: 'vinos, running' },
  { id: 2, s: 'asesoría legal para armar la sociedad', i: 'startups' }, // bueno con 1 (sinónimo)
  { id: 3, o: 'inversión ángel', i: 'pádel' },
  { id: 4, s: 'capital para una ronda semilla', i: 'pádel, tecnología' }, // bueno con 3 (sinónimo)
  { id: 5, o: 'local comercial en Palermo' },
  { id: 6, s: 'local para abrir un restaurante', o: 'cocina japonesa' }, // bueno con 5
  { id: 7, o: 'desarrollo de software', s: 'ya no busca socio' }, // trampa: no busca socio
  { id: 8, o: 'socio comercial con experiencia' },
  { id: 9, o: 'contador, impuestos' },
  { id: 10, s: 'contador', sf: 0.4 }, // búsqueda vieja: vale, pero abajo
  { id: 11, s: 'contador para la pyme', sf: 1 }, // bueno con 9
  { id: 12, o: 'marketing digital' },
  { id: 13, s: 'vender en un marketplace' }, // trampa: marketing ≠ marketplace
  { id: 14, o: 'arquitectura comercial' }, // trampa: "comercial" como adjetivo
  { id: 15, s: 'reclutamiento de desarrolladores' },
  { id: 16, o: 'headhunter de perfiles tech' }, // bueno con 15 (sinónimo)
  ...[17, 18, 19, 20, 21, 22, 23, 24].map((id) => ({ id, i: 'pádel, viajes' })), // relleno: un interés que tiene media red
];
const GOOD = new Set(['1-2', '3-4', '5-6', '9-11', '15-16']);
const TRAPS = new Set(['7-8', '12-13', '8-14']);

test('calidad: las intros buenas aparecen arriba y las trampas no aparecen', () => {
  const out = suggest(RED); const keys = out.map((x) => x.a + '-' + x.b);
  const top = keys.slice(0, 5); const hits = top.filter((k) => GOOD.has(k)).length;
  assert.equal(hits, 5, `5 de las primeras 5 tienen que ser buenas: ${top.join(', ')}`);
  [...GOOD].forEach((k) => assert.ok(keys.includes(k), 'falta la intro ' + k));
  [...TRAPS].forEach((k) => assert.ok(!keys.includes(k), 'sugirió la trampa ' + k));
  assert.ok(!keys.includes('9-10'), 'una búsqueda que no se confirma hace más de 6 meses, sola, no alcanza en normal');
  const wide = suggest(RED, 'amplia').map((x) => x.a + '-' + x.b);
  assert.ok(wide.includes('9-10') && wide.indexOf('9-11') < wide.indexOf('9-10'), 'en amplia aparece, después de la confirmada');
  assert.ok(!keys.some((k) => { const [a, b] = k.split('-').map(Number); return a >= 17 && b >= 17; }), 'un interés que tiene media red no alcanza para sugerir');
});

test('calidad: en una red grande sigue siendo rápido', () => {
  const big = []; for (let i = 0; i < 1500; i++) big.push({ id: i + 1, o: `rubro${i % 60} servicio${i % 7}`, s: `rubro${(i + 13) % 60}`, i: `tema${i % 9}` });
  const t0 = Date.now(); const out = suggest(big); const ms = Date.now() - t0;
  assert.ok(out.length > 0 && out.length <= 40); assert.ok(ms < 4000, ms + ' ms');
});
