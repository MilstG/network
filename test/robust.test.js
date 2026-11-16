// Lo que hace al protocolo más robusto: "no me propongan" a ciegas entre instalaciones (SPEC §5.11), candados entre
// procesos, y las reglas de confianza que resisten cuentas falsas y colusión (SPEC §8, §9).
const test = require('node:test');
const assert = require('node:assert/strict');
const wpp = require('../wpp');
const lib = require('../lib.js');
const K1 = wpp.newOptoutKey(), K2 = wpp.newOptoutKey(); // dos claves para todas las pruebas: hacer una RSA cuesta

test('no me propongan a ciegas: quien pregunta obtiene el mismo valor que publica la otra instalación, sin decirle a quién busca', () => {
  const k = K1; const x = 'e:ana@example.com';
  const st = wpp.optoutBlind(k.pub, x); const [s] = wpp.optoutEval(k.priv, [st.b]);
  assert.equal(wpp.optoutFinish(k.pub, st, s), wpp.optoutOf(k.priv, x));
  assert.notEqual(wpp.optoutOf(k.priv, x), wpp.optoutOf(k.priv, 'e:otra@example.com'));
  assert.notEqual(wpp.optoutBlind(k.pub, x).b, st.b, 'cada consulta va cegada distinto: la misma persona no se reconoce entre dos consultas');
  assert.ok(!st.b.includes('ana') && Buffer.from(st.b, 'base64url').length === 256);
});
test('no me propongan a ciegas: una respuesta de otra clave, inventada o mal formada no vale', () => {
  const k = K1, k2 = K2; const st = wpp.optoutBlind(k.pub, 'q:1144447788');
  assert.equal(wpp.optoutFinish(k.pub, st, wpp.optoutEval(k2.priv, [st.b])[0]), null, 'otra clave');
  assert.equal(wpp.optoutFinish(k.pub, st, st.b), null, 'devolver lo mismo');
  assert.equal(wpp.optoutFinish(k.pub, st, 'abc'), null);
  assert.deepEqual(wpp.optoutEval(k.priv, ['no-es-base64!', 'AAAA', Buffer.alloc(256, 255).toString('base64url')]), [null, null, null], 'lo que no es un valor cegado válido no se evalúa');
  assert.equal(wpp.optoutEval(k.priv, Array(20).fill(st.b)).length, wpp.OPTOUT_MAX, 'de a diez por consulta');
  assert.equal(wpp.optoutJwk({ kty: 'RSA', n: Buffer.alloc(64, 1).toString('base64url'), e: 'AQAB' }), null, 'una clave chica no sirve');
});
test('las claves de una persona: el teléfono por sus últimos 10 dígitos (8 se repiten entre países), el mail en minúsculas', () => {
  assert.deepEqual(wpp.claimKeysOf({ phones: ['+54 9 11 4444-7788', '4444-7788'], emails: [' Ana@Example.com ', 'no-es-mail'] }), ['q:1144447788', 'e:ana@example.com']);
  assert.deepEqual(wpp.claimKeysOf({ phones: ['+34 91 4444 7788'] }), ['q:9144447788'], 'no se confunde con el de Buenos Aires');
});

const DB = process.env.DATABASE_URL;
test('candados: dos procesos con la misma clave van de a uno; con otra clave, a la vez; si el otro lo tiene, el intento se saltea', { skip: !DB && 'sin DATABASE_URL' }, async () => {
  const { Pool } = require('pg'); const a = new Pool({ connectionString: DB, max: 3 }), b = new Pool({ connectionString: DB, max: 3 }); // dos "procesos": conexiones distintas
  try {
    const la = lib.makeLock(a), lb = lib.makeLock(b); const log = [];
    const job = (lock, name, ms) => lock('t|same', async () => { log.push(name + '+'); await new Promise((r) => setTimeout(r, ms)); log.push(name + '-'); return name; });
    assert.deepEqual(await Promise.all([job(la, 'a', 150), job(lb, 'b', 10)]), ['a', 'b']);
    assert.ok(log.join(' ') === 'a+ a- b+ b-' || log.join(' ') === 'b+ b- a+ a-', 'nunca a la vez: ' + log.join(' '));
    const t0 = Date.now(); await Promise.all([la('t|one', () => new Promise((r) => setTimeout(r, 150))), lb('t|two', () => new Promise((r) => setTimeout(r, 150)))]);
    assert.ok(Date.now() - t0 < 280, 'claves distintas no se esperan');
    let inner = null; const held = la('t|tick', async () => { inner = await lb.try('t|tick', async () => 'ran'); });
    await held; assert.deepEqual(inner, { skipped: true }, 'el que intenta mientras otro lo tiene no espera');
    assert.deepEqual(await lb.try('t|tick', async () => 'ran'), { value: 'ran' });
    await assert.rejects(la('t|err', async () => { throw new Error('boom'); }), /boom/); assert.deepEqual(await lb.try('t|err', async () => 1), { value: 1 }, 'un error suelta el candado');
  } finally { await a.end(); await b.end(); }
});

const A = require('../agents.js');
test('confianza: cada presentación pesa según quiénes dijeron que sirvió', () => {
  assert.deepEqual(A.evidenceOf({ state: 'hecha' }), { fruit: 0, nofruit: 0 }, 'sin resultado todavía, nada');
  assert.deepEqual(A.evidenceOf({ state: 'fruto' }), { fruit: 1, nofruit: 0 }, 'lo dice solo quien buscó');
  assert.deepEqual(A.evidenceOf({ state: 'fruto', targetSaid: 'si' }), { fruit: 1.5, nofruit: 0 }, 'lo confirma la persona presentada');
  assert.deepEqual(A.evidenceOf({ state: 'fruto', targetSaid: 'si', targetOwn: true }), { fruit: 2, nofruit: 0 }, 'y firmó con la clave de su dispositivo');
  assert.deepEqual(A.evidenceOf({ state: 'fruto', targetSaid: 'no' }), { fruit: 0, nofruit: 0.5 }, 'si se contradicen, no suma');
  assert.deepEqual(A.evidenceOf({ state: 'sin_fruto', targetSaid: 'si' }), { fruit: 0, nofruit: 1 });
  const row = { a: 'u1', b: 'u2', ...A.emptyStats() }; A.noteW(row, 'fruit', 1.5);
  assert.ok(A.score(row) > A.score(A.noteW({ ...A.emptyStats() }, 'fruit', 1)) && row.fruit === 0, 'el peso va a la cuenta que envejece; la entera sigue contando presentaciones');
  assert.ok(A.score(A.noteW(A.noteW({ ...A.emptyStats() }, 'fruit', 1), 'fruit', -1)) === A.score(null), 'lo que se resta vuelve al punto de partida');
});
test('confianza: lo que se vio de una instalación marca el punto de partida de sus nodos nuevos, y nunca lo sube', () => {
  const bad = { a: 'u1', b: 'r7', ...A.emptyStats(), spam: 3 }, good = { a: 'u1', b: 'r8', ...A.emptyStats(), kept: 5, fruit: 3 };
  assert.equal(A.originPrior([]), 0.6);
  assert.ok(A.originPrior([bad]) < 0.5, 'otra cuenta de una instalación que mandó basura arranca más abajo');
  assert.equal(A.originPrior([good]), 0.6, 'que una se haya portado bien no responde por otra');
  assert.ok(A.originPrior([bad, good]) <= 0.6);
});
test('credenciales: las de otra instalación suman poco, y solo si se confía en ella', () => {
  assert.equal(A.credBonusOf({ own: 3 }), 0.15, 'las firmadas acá, como siempre');
  assert.equal(A.credBonusOf({ peer: 5 }, 0.4), 0, 'de una instalación en la que no se confía, nada');
  assert.ok(Math.abs(A.credBonusOf({ peer: 5 }, 0.8) - 0.04) < 1e-9, 'como mucho 0,05, en proporción a la confianza');
  assert.equal(A.credBonusOf({ own: 3, peer: 5 }, 1), 0.15, 'con el mismo techo de siempre');
  assert.ok(A.CRED_PEER_MAX < 0.15);
});
