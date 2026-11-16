// La biblioteca del protocolo (wpp/): esquemas, vectores de prueba, el nodo mínimo y el corredor de conformidad.
// Nada de esto necesita base de datos: dos nodos se hablan por HTTP en esta misma máquina.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const path = require('path');
const W = require('../wpp');
const { validate } = require('../wpp/validate.js');
const { createPeer } = require('../wpp/peer.js');
const { runConformance } = require('../wpp/conformance.js');
const vectors = require('../wpp/tools/vectors.js');
const A = require('../agents.js');

test('wpp: la biblioteca no depende de la app, y la app usa esa misma', () => {
  const src = require('fs').readFileSync(path.join(__dirname, '..', 'wpp', 'index.js'), 'utf8');
  assert.deepEqual([...src.matchAll(/require\('([^']+)'\)/g)].map((m) => m[1]), ['crypto'], 'solo crypto');
  assert.equal(A.wpp, W); assert.equal(A.verifyReceipt, W.verifyReceipt); assert.equal(A.signAsk, W.signAsk);
});

test('wpp: los vectores de prueba pasan, y son los que da el generador', () => {
  assert.deepEqual(vectors.check(), []);
  const fresh = vectors.make(); const saved = require('../wpp/vectors.json');
  assert.deepEqual(fresh.keys, saved.keys, 'las mismas claves, desde las mismas semillas');
  assert.deepEqual(vectors.check(fresh), [], 'lo que se genera ahora también pasa');
  // quien implemente mal una comprobación no pasa: acá, alguien que no mira para quién es la credencial
  const sloppy = { ...W, checkPresentation: (pem, text, aud, now) => W.checkPresentation(pem, text, W.readJws(text.split('~')[1]).payload.aud, now) };
  assert.ok(vectors.check(saved, sloppy).some((x) => /another audience/.test(x)));
});

test('wpp: los esquemas describen lo que la biblioteca firma y lo que viaja', () => {
  const k = W.newKeyPair(), inst = W.newKeyPair();
  const receipt = W.signDoc(inst, { type: W.RECEIPT_TYPE, id: 'rc_1', issuer: 'https://a.example', seekerAt: 'https://b.example', from: 'Ana', connector: 'Beto', via: ['Eva'], topic: 'vinos', introducedOn: '2026-11-01', confirmedOn: '2026-11-15', outcome: 'fruit', seekerKey: W.thumbprint(k.pub), targetKey: W.thumbprint(k.pub) });
  const cred = W.signDoc(inst, { type: W.CRED_TYPE, id: 'cr_1', issuer: 'https://a.example', role: 'seeker', topic: 'vinos', month: '2026-11', holder: W.thumbprint(k.pub) });
  const none = (name, v) => assert.deepEqual(validate(name, v), [], name);
  none('jws', receipt); none('jwsHeader', W.readJws(receipt).header); none('receipt', W.readJws(receipt).payload); none('credential', W.readJws(cred).payload);
  none('countersignature', W.readJws(W.countersign(k, receipt, 'seeker')).payload); none('keyBinding', W.readJws(W.present(k, cred, 'https://b.example').split('~')[1]).payload);
  none('signedAsk', W.readJws(W.signAsk(k, { need: 'alguien de vinos naturales', name: 'Ana', aud: 'https://b.example' })).payload);
  none('signedAsk', W.readJws(W.signAsk(k, { need: 'alguien de vinos naturales', name: 'Ana', aud: 'https://b.example', salt: 'c2FsdC1mb3ItdGVzdC12ZWN0b3Jz' })).payload);
  none('jwks', W.jwks([{ raw: k.pub }])); none('jwk', W.jwkOf(k.pub));
  // un recibo no nombra a la persona presentada: el esquema lo prohíbe
  const vc = W.readJws(receipt).payload; assert.ok(validate('receipt', { ...vc, credentialSubject: { ...vc.credentialSubject, to: 'Fer Fiscal' } }).length > 0);
  assert.ok(validate('credential', { ...W.readJws(cred).payload, credentialSubject: { role: 'seeker', month: '2026-11', from: 'Ana' } }).length > 0, 'una credencial no lleva nombres');
  // lo que viaja: en inglés; lo de antes, en su propio esquema
  none('offer', W.responseToWire({ id: 5, state: 'disponible', strength: 'cercano', hops: 1, deadline: null, revealed: null, why: '', whyCode: '' }));
  assert.ok(validate('offer', { id: 5, state: 'disponible', strength: 'cercano', hops: 1 }).length > 0); none('offerLegacy', { id: 5, state: 'disponible', strength: 'cercano', hops: 1 });
  none('askRequest', { idem: 'abcdefgh1234', need: 'alguien de vinos naturales', hop: 1, behalf: '', brief: W.briefToWire({ intent: 'consejo', urgency: 'ya' }), somethingNew: 1 });
  assert.ok(validate('askRequest', { need: 'corto' }).length > 0); assert.ok(validate('offer', { id: 0, state: 'available', strength: 'close', hops: 3 }).length >= 2);
  none('error', { error: 'x', code: 'wrong_state' }); assert.ok(validate('error', { error: 'x', code: 'otra' }).length > 0);
  assert.deepEqual(validate('nope', {}), ['unknown schema nope']);
  // todo valor del protocolo que la app conoce está en los esquemas
  const S = require('../wpp/schemas.json').$defs;
  for (const en of Object.values(W.WIRE.state).filter((s) => !['asking', 'hidden'].includes(s))) assert.ok(S.state.enum.includes(en), en);
  for (const code of Object.values(A.WHY_CODE)) assert.ok(S.whyCode.enum.includes(code), code);
});

test('wpp: la tarjeta de la app cumple el esquema', async () => {
  // la arma agents.wellKnown con una base de mentira: alcanza con las opciones
  const store = new Map(); const d = { adminSetting: async (k) => store.get(k) ?? null, setSetting: async (k, v) => { store.set(k, v); }, runAs: (_u, fn) => fn(), getSetting: async (k) => store.get(k) ?? null, gq: async () => ({ rows: [] }) };
  const ag = A(d); const card = await ag.wellKnown('https://red.ejemplo');
  assert.deepEqual(validate('card', card), []); assert.equal(card.keys.receipts.thumbprint, W.thumbprint(card.keys.receipts.key)); assert.deepEqual(card.wpp, ['0.1', '1.0']);
  const set = await ag.jwkSet(); assert.deepEqual(validate('jwks', set), []); assert.ok(set.keys.some((k) => k.x === card.keys.receipts.key) && set.keys.some((k) => k.x === card.keys.requests.key));
});

const contacts = [{ name: 'Nora Naval', what: 'derecho marítimo y seguros navales', close: true }, { name: 'Nico Naviero', what: 'derecho marítimo para navieras' }, { name: 'Pía Privada', what: 'derecho marítimo', private: true }];
test('wpp: un nodo mínimo pasa el corredor de conformidad de punta a punta', async () => {
  const target = createPeer({ name: 'Nodo de prueba', sandbox: true, allowLocal: true, noise: 0, contacts }); await target.listen(0);
  try {
    const open = await runConformance({ target: target.origin }); // sin código: solo lo público
    assert.equal(open.failed, 0, JSON.stringify(open.results.filter((r) => r.status === 'fail'))); assert.ok(open.results.some((r) => r.id === 'pairing' && r.status === 'skip'));
    const r = await runConformance({ target: target.origin, code: target.newCode().code, allowLocal: true, waitMs: 8000, full: { need: 'alguien que sepa de derecho marítimo' } });
    assert.deepEqual(r.results.filter((x) => x.status !== 'pass'), [], 'todo pasa'); assert.ok(r.passed >= 25);
  } finally { await target.close(); }
});

test('wpp: el corredor encuentra lo que una implementación hace mal', async () => {
  // un nodo que nombra a la persona antes de tiempo y cuyas búsquedas llevan números corridos
  const target = createPeer({ name: 'Nodo roto', sandbox: true, allowLocal: true, noise: 0, contacts: [{ name: 'Nora Naval', what: 'conformance testing of protocols' }, { name: 'Nico Naviero', what: 'conformance testing and protocols' }] }); await target.listen(0);
  const real = global.fetch; let n = 1000;
  global.fetch = async (url, o) => { const r = await real(url, o); if (!String(url).startsWith(target.origin + '/api/fed/ask')) return r; const j = await r.clone().json().catch(() => null); if (!j || !Array.isArray(j.offers)) return r; return new Response(JSON.stringify({ ...j, qid: ++n, offers: j.offers.map((x) => ({ ...x, revealed: { holder: 'Nodo roto', target: 'Nora Naval' }, candidates: 2 })) }), { status: r.status, headers: r.headers }); };
  try {
    const r = await runConformance({ target: target.origin, code: target.newCode().code, allowLocal: true, waitMs: 8000 });
    const failed = r.results.filter((x) => x.status === 'fail').map((x) => x.id);
    assert.ok(failed.includes('ask') && failed.includes('ids-random'), failed.join(','));
    assert.match(r.results.find((x) => x.id === 'ask').detail, /names someone|more than the protocol allows/);
  } finally { global.fetch = real; await target.close(); }
});

test('wpp: dos nodos, con personas decidiendo: nadie se nombra hasta que dijo que sí, y el recibo queda firmado por todos', async () => {
  const holder = createPeer({ name: 'Hilda Holder', allowLocal: true, noise: 0, contacts }); const seeker = createPeer({ name: 'Sara Seeker', allowLocal: true, noise: 0, contacts: [] });
  await holder.listen(0); await seeker.listen(0);
  try {
    const j = await seeker.join(holder.newCode().code); assert.equal(j.pending, true);
    const early = await seeker.ask('alguien que sepa de derecho marítimo'); assert.equal(early.offers.length, 0); assert.equal(holder.quests().length, 0, 'hasta que confirman, el vínculo no pregunta');
    const last = async () => (await seeker.sync()).at(-1);
    await holder.confirm(holder.links()[0].id, true); assert.equal(seeker.links()[0].status, 'active'); assert.equal(seeker.links()[0].name, 'Hilda Holder');
    let a = await seeker.ask('alguien que sepa de derecho marítimo'); assert.equal(a.offers.length, 0, 'en "pregunta primero", quien busca no ve nada');
    assert.ok(seeker.links()[0].sig && holder.links()[0].sig, 'el vínculo pasó a pedidos firmados');
    const pre = holder.inbox().find((x) => x.kind === 'pre'); assert.deepEqual(pre.candidates.map((c) => c.name), ['Nora Naval', 'Nico Naviero'], 'los privados no se ofrecen'); assert.equal(pre.who, 'Sara Seeker');
    holder.decide(pre.q, pre.o, true); a = await last(); assert.equal(a.offers[0].state, 'available'); assert.equal(a.offers[0].strength, 'close'); assert.ok(!JSON.stringify(a).includes('Nora'));
    a = await seeker.pick(a.id, a.offers[0].id); const hold = holder.inbox().find((x) => x.kind === 'hold'); const it = holder.introduce(hold.q, hold.o, 0);
    a = await last(); assert.equal(a.offers[0].state, 'accepted'); assert.equal(a.offers[0].revealed, null);
    assert.throws(() => holder.complete(hold.q, hold.o), /has not said yes/, 'sin el sí de la persona no hay presentación');
    const page = await (await fetch(holder.origin + it.link)).text(); assert.match(page, /Sara Seeker/); assert.match(page, /Your name has not been shared/);
    await fetch(holder.origin + it.link, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=yes' });
    holder.complete(hold.q, hold.o); a = await last(); assert.deepEqual(a.offers[0].revealed, { holder: 'Hilda Holder', target: 'Nora Naval' });
    await fetch(holder.origin + it.link, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=useful' }); // la persona presentada cuenta que le sirvió
    const aid = a.id; await seeker.outcome(a.id, a.offers[0].id, true); a = (await seeker.sync()).find((x) => x.id === aid);
    assert.deepEqual(a.offers[0].signed, { seeker: true, target: true }); assert.ok(!a.offers[0].receipt.includes('Nora'));
    const v = await (await fetch(holder.origin + '/api/public/receipts/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ receipt: a.offers[0].receipt }) })).json();
    assert.equal(v.valid, true); assert.deepEqual(v.countersigned, { seeker: true, target: true }); assert.equal(v.receipt.from, 'Sara Seeker'); assert.equal(v.receipt.seekerAt, seeker.origin);
    // pedidos que nombran a alguien, o que traen un dato de contacto, no se contestan; repetirlos tampoco
    for (const need of ['quiero llegar a Nora Naval por favor', 'la persona del mail nora@naval.com', 'alguien que sepa de derecho marítimo y navieras']) { await seeker.ask(need); }
    assert.equal(holder.inbox().filter((x) => x.kind === 'pre').length, 1, 'solo el último, que es una búsqueda de verdad, llega a su dueña');
  } finally { await holder.close(); await seeker.close(); }
});

test('wpp: la línea de comandos comprueba un recibo con la clave de quien lo firmó', () => {
  const V = require('../wpp/vectors.json'); const bin = path.join(__dirname, '..', 'wpp', 'bin', 'wpp.js');
  const out = execFileSync(process.execPath, [bin, 'verify', V.receipt.bundles[2].text, '--key', V.keys.installation.public], { encoding: 'utf8' });
  assert.match(out, /^VALID introduction receipt/); assert.match(out, /person introduced: yes, with their own key/);
  assert.throws(() => execFileSync(process.execPath, [bin, 'verify', V.receipt.jws, '--key', V.keys.other.public], { encoding: 'utf8', stdio: 'pipe' }), (e) => e.status === 1 && /NOT VALID/.test(e.stdout));
  assert.match(execFileSync(process.execPath, [bin, 'verify', V.legacy.bundle, '--key', V.keys.installation.public], { encoding: 'utf8' }), /0\.x format/);
  assert.match(execFileSync(process.execPath, [bin, 'vectors'], { encoding: 'utf8' }), /all vectors pass/);
});
