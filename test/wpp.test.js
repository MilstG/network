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

test('wpp: un nodo abierto para pruebas da códigos a cualquiera, con tope, y sirve la página y los archivos de referencia', async () => {
  const sandboxContacts = require('../wpp/sandbox/contacts.json'); assert.ok(sandboxContacts.every((c) => /made up/.test(c.name)), 'los contactos del nodo de pruebas son inventados, y lo dicen');
  const open = createPeer({ name: 'WPP Sandbox', sandbox: true, openPairing: true, site: true, allowLocal: true, noise: 0, contacts: sandboxContacts }); await open.listen(0);
  const closed = createPeer({ name: 'Ana', allowLocal: true, contacts }); await closed.listen(0);
  try {
    const r = await (await fetch(open.origin + '/sandbox/code')).json(); assert.ok(r.code && /made-up contacts/.test(r.note) && r.origin === open.origin);
    assert.equal((await fetch(closed.origin + '/sandbox/code')).status, 404, 'un nodo de una persona no reparte códigos'); assert.equal((await fetch(closed.origin + '/')).status, 404);
    // con ese código, otro nodo se conecta solo y recorre el camino entero contra contactos inventados
    const me = createPeer({ name: 'Sara Seeker', allowLocal: true }); await me.listen(0);
    try {
      await me.join(r.code); for (let i = 0; i < 40 && me.links()[0].status !== 'active'; i++) await new Promise((x) => setTimeout(x, 50));
      let a = await me.ask('someone who knows maritime law and shipping'); assert.equal(a.offers[0].state, 'available');
      a = await me.pick(a.id, a.offers[0].id); a = (await me.sync()).at(-1); assert.match(a.offers[0].revealed.target, /made up/);
    } finally { await me.close(); }
    for (let i = 0; i < 9; i++) await fetch(open.origin + '/sandbox/code'); const over = await fetch(open.origin + '/sandbox/code');
    assert.equal(over.status, 429); assert.equal(over.headers.get('retry-after'), '3600'); assert.equal((await over.json()).code, 'rate_limited');
    const page = await fetch(open.origin + '/'); assert.match(page.headers.get('content-type'), /text\/html/); assert.match(await page.text(), /Warm Path Protocol/);
    assert.match(await (await fetch(open.origin + '/SPEC.md')).text(), /^# Warm Path Protocol/); assert.ok((await (await fetch(open.origin + '/schemas.json')).json()).$defs.card); assert.match(await (await fetch(open.origin + '/LICENSE')).text(), /Apache License/);
    assert.equal((await fetch(open.origin + '/package.json')).status, 404, 'nada más que lo que está en la lista');
  } finally { await open.close(); await closed.close(); }
});

test('wpp: quien prueba muchos códigos de conexión desde una misma dirección tiene que esperar', async () => {
  const p = createPeer({ name: 'Ana', allowLocal: true, contacts }); await p.listen(0);
  try {
    const tryJoin = () => fetch(p.origin + '/api/fed/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'x'.repeat(24), url: 'https://example.com', secret: 'a'.repeat(48) }) });
    for (let i = 0; i < 20; i++) assert.equal((await tryJoin()).status, 404); assert.equal((await tryJoin()).status, 429);
  } finally { await p.close(); }
});

test('wpp: un asistente maneja un nodo por MCP: busca, elige y cuenta cómo le fue; lo que decide el dueño, solo lo ve', async () => {
  const { createServer, httpAdmin, TOOLS } = require('../wpp/mcp.js'); const { spawn } = require('child_process');
  const holder = createPeer({ name: 'Hilda Holder', sandbox: true, allowLocal: true, noise: 0, contacts }); const mine = createPeer({ name: 'Sara Seeker', allowLocal: true, noise: 0, adminToken: 'tok-de-prueba', contacts: [{ name: 'Pablo Pan', what: 'panadería artesanal de masa madre' }, { name: 'Paula Pan', what: 'panadería y pastelería artesanal' }] });
  await holder.listen(0); await mine.listen(0); let child = null; // si una comprobación falla, el proceso hijo no puede quedar vivo: deja colgado al runner
  // noise: 0 en los dos nodos: con el ruido por defecto (8 %), Sara calla a propósito ante algunos pedidos y la prueba falla al azar
  try {
    await mine.join(holder.newCode().code); for (let i = 0; i < 40 && mine.links()[0].status !== 'active'; i++) await new Promise((x) => setTimeout(x, 50));
    assert.deepEqual(TOOLS.map((t) => t.name), ['find_path', 'list_paths', 'pick_path', 'withdraw_path', 'report_outcome', 'pending_decisions']);
    assert.ok(!TOOLS.some((t) => /decide|introduce|complete|confirm|join|answer|accept|approve/.test(t.name)), 'ninguna herramienta decide por el dueño');
    for (const t of TOOLS) assert.equal(t.inputSchema.additionalProperties, false, t.name);
    // por stdio, como lo lanza un asistente: una línea por mensaje y nada más en la salida
    child = spawn(process.execPath, [path.join(__dirname, '..', 'wpp', 'bin', 'mcp.js')], { env: { ...process.env, WPP_ADMIN_URL: mine.origin, WPP_ADMIN_TOKEN: 'tok-de-prueba' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = ''; child.stdout.on('data', (d) => (out += d)); let n = 0;
    const rpc = async (method, params) => { const id = ++n; child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); for (let i = 0; i < 200; i++) { const hit = out.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((m) => m.id === id); if (hit) return hit; await new Promise((x) => setTimeout(x, 25)); } throw new Error('sin respuesta a ' + method); };
    const tool = async (name, args) => (await rpc('tools/call', { name, arguments: args || {} })).result;
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'prueba', version: '1' } });
    assert.equal(init.result.protocolVersion, '2025-06-18'); assert.equal(init.result.serverInfo.name, 'warm-path-protocol');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    assert.equal((await rpc('tools/list')).result.tools.length, 6);
    const found = await tool('find_path', { need: 'alguien que sepa de derecho marítimo', intent: 'advice' }); assert.equal(found.isError, false);
    const m = /Ask (\d+) sent\.\n {2}- path (\d+) via Hilda Holder: 1 hop, close relationship, available/.exec(found.content[0].text); assert.ok(m, found.content[0].text); assert.ok(!found.content[0].text.includes('Nora'));
    assert.match((await tool('pick_path', { ask: +m[1], path: +m[2] })).content[0].text, /Picked/);
    assert.match((await tool('list_paths')).content[0].text, /done — introduced to Nora Naval by Hilda Holder/);
    assert.match((await tool('report_outcome', { ask: +m[1], path: +m[2], useful: true })).content[0].text, /signed a receipt and your node countersigned it/);
    assert.match((await tool('list_paths')).content[0].text, /fruit.*receipt: seeker signed/);
    const bad = await tool('pick_path', { ask: +m[1], path: 999 }); assert.equal(bad.isError, true); assert.match(bad.content[0].text, /does not exist/);
    // lo que otros le pidieron a este nodo: el asistente lo ve y no lo puede contestar
    const other = createPeer({ name: 'Otto Otro', allowLocal: true }); await other.listen(0);
    try { await other.join(mine.newCode().code); await mine.confirm(mine.links().find((l) => l.status === 'confirm').id); await other.ask('alguien de panadería artesanal'); } finally { await other.close(); }
    assert.match((await tool('pending_decisions')).content[0].text, /Otto Otro is looking for: "alguien de panadería artesanal" \(say whether there is a path\)[\s\S]*owner's to decide/);
    assert.equal((await rpc('tools/call', { name: 'decide', arguments: {} })).error.code, -32602); assert.equal((await rpc('resources/list')).error.code, -32601);
    assert.ok(out.split('\n').filter(Boolean).every((l) => JSON.parse(l).jsonrpc === '2.0'), 'en la salida solo hay mensajes');
    child.stdin.end(); await new Promise((x) => child.on('exit', x));
    // con un token que el nodo no acepta, se dice claro
    const wrong = createServer({ admin: httpAdmin(mine.origin, 'otro') }); assert.match((await wrong.call('list_paths')).error, /refused the admin token/);
  } finally { if (child && child.exitCode === null) child.kill(); await holder.close(); await mine.close(); }
});

test('wpp: lo que se publica en el registro de MCP coincide con el paquete', () => {
  const pkg = require('../wpp/package.json'), srv = require('../wpp/server.json');
  assert.equal(srv.name, pkg.mcpName); assert.match(srv.name, /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/); assert.ok(srv.description.length <= 100);
  assert.equal(srv.version, pkg.version); assert.deepEqual([srv.packages[0].registryType, srv.packages[0].identifier, srv.packages[0].version, srv.packages[0].transport.type], ['npm', pkg.name, pkg.version, 'stdio']);
  assert.equal(pkg.license, 'Apache-2.0'); assert.equal(pkg.bin[pkg.name], 'bin/mcp.js', 'npx <paquete> arranca el servidor MCP');
  const fs = require('fs'); for (const f of pkg.files) assert.ok(fs.existsSync(path.join(__dirname, '..', 'wpp', f)), f);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'wpp', 'LICENSE'), 'utf8'), /Apache License\s+Version 2\.0/);
});
