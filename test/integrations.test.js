// Integraciones: con quién te escribiste (Gmail / Outlook, solo metadatos) y el bot de Discord. Lo que no necesita red ni base.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const I = require('../integrations.js');

const contacts = [{ id: 1, name: 'Ana', methods: [{ type: 'email', value: 'Ana@X.com' }] }, { id: 2, name: 'Beto', email: 'beto@y.com' }, { id: 3, name: 'Yo mismo', email: 'yo@red.com' }];
const day = (d) => Date.parse(d + 'T15:00:00Z');

test('parseAddrs: saca las direcciones de un encabezado', () => {
  assert.deepEqual(I.parseAddrs('Ana Abre <Ana@X.com>, "Pérez, Beto" <beto@y.com>; otro@z.org'), ['ana@x.com', 'beto@y.com', 'otro@z.org']);
  assert.deepEqual(I.parseAddrs(''), []); assert.deepEqual(I.parseAddrs('sin direccion'), []);
});

test('mailTouches: cuenta lo que mandaste a un contacto y lo que te mandó, por mes', () => {
  const msgs = [
    { ms: day('2026-10-03'), from: 'yo@red.com', to: ['ana@x.com'], cc: [] },
    { ms: day('2026-10-20'), from: 'ana@x.com', to: ['yo@red.com'], cc: [] },
    { ms: day('2026-11-02'), from: 'yo@red.com', to: ['otro@z.org'], cc: ['beto@y.com', 'ana@x.com'] },
    { ms: day('2026-11-05'), from: 'desconocido@z.org', to: ['yo@red.com'], cc: [] },
  ];
  const t = I.mailTouches(msgs, ['Yo@Red.com'], contacts);
  assert.deepEqual([...t.keys()].sort(), [1, 2]);
  assert.deepEqual(t.get(1).get('2026-10'), { last: '2026-10-20', n: 2 });
  assert.deepEqual(t.get(1).get('2026-11'), { last: '2026-11-02', n: 1 });
  assert.deepEqual(t.get(2).get('2026-11'), { last: '2026-11-02', n: 1 });
  assert.ok(!t.has(3), 'tu propia dirección no es un contacto con quien hablaste');
});

test('mailTouches: los envíos masivos y los mails que no son para vos no cuentan', () => {
  const many = Array.from({ length: I.MAX_RECIPIENTS + 1 }, (_, i) => `p${i}@z.org`);
  const msgs = [
    { ms: day('2026-11-01'), from: 'yo@red.com', to: ['ana@x.com', ...many], cc: [] }, // newsletter tuya
    { ms: day('2026-11-02'), from: 'ana@x.com', to: many, cc: [] }, // de Ana a una lista donde no estás
    { ms: day('2026-11-03'), from: 'ana@x.com', to: ['beto@y.com'], cc: [] }, // entre ellos
    { ms: 0, from: 'yo@red.com', to: ['ana@x.com'] }, { from: 'yo@red.com' },
  ];
  assert.equal(I.mailTouches(msgs, ['yo@red.com'], contacts).size, 0);
  assert.equal(I.mailTouches([{ ms: day('2026-11-01'), from: 'yo@red.com', to: ['ana@x.com'] }], [], contacts).size, 0, 'sin saber cuál es tu dirección no anota nada');
});

test('mail: piden solo metadatos, nunca el contenido', () => {
  assert.equal(I.PROVIDERS.gmail.scope, 'https://www.googleapis.com/auth/gmail.metadata');
  assert.ok(/Mail\.ReadBasic/.test(I.PROVIDERS.outlook.scope) && !/Mail\.Read(\s|$)/.test(I.PROVIDERS.outlook.scope));
  assert.equal(I.providerOn('gmail'), false, 'sin credenciales en el servidor, no se ofrece');
});

test('Discord: solo acepta pedidos firmados por Discord', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const hex = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
  const body = Buffer.from(JSON.stringify({ type: 1 })); const ts = '1700000000';
  const sig = crypto.sign(null, Buffer.concat([Buffer.from(ts), body]), privateKey).toString('hex');
  assert.equal(I.verifyDiscord(hex, sig, ts, body), true);
  assert.equal(I.verifyDiscord(hex, sig, ts, Buffer.from('{"type":2}')), false, 'otro cuerpo');
  assert.equal(I.verifyDiscord(hex, sig, '1700000001', body), false, 'otro momento');
  assert.equal(I.verifyDiscord(hex, 'zz', ts, body), false); assert.equal(I.verifyDiscord('', sig, ts, body), false); assert.equal(I.verifyDiscord(hex, undefined, undefined, body), false);
});

test('Discord: el mejor cruce entre miembros, sin proponer a quien ya se propuso', () => {
  const me = { id: 1, canHelp: 'diseño de marca', seeks: 'abogado para la sociedad', interests: 'cerámica' };
  const ms = [me, { id: 2, canHelp: 'asesoría legal, contratos', seeks: '' }, { id: 3, canHelp: 'cocina', seeks: 'diseño de marca para mi local' }, { id: 4, canHelp: 'plomería', seeks: 'electricista' }];
  const m = I.bestMatch(me, ms);
  assert.ok([2, 3].includes(m.other.id)); assert.ok(['ofrece', 'busca'].includes(m.reason[0])); assert.ok(m.reason[1].length > 0);
  const second = I.bestMatch(me, ms, new Set([m.other.id]));
  assert.ok(second && second.other.id !== m.other.id && [2, 3].includes(second.other.id));
  assert.equal(I.bestMatch(me, ms, new Set([2, 3])), null, 'con el plomero no hay nada que cruzar');
  assert.equal(I.bestMatch(me, [me]), null);
  const byLaw = I.bestMatch(me, [me, ms[1]]); assert.deepEqual(byLaw.reason[0], 'ofrece'); assert.match(byLaw.reason[1], /legal/);
});

test('Discord: el comando /red tiene perfil, match, baja y ayuda', () => {
  const c = I.DISCORD_COMMANDS[0]; assert.equal(c.name, 'red');
  assert.deepEqual(c.options.map((o) => o.name), ['perfil', 'match', 'baja', 'ayuda']);
  assert.ok(c.options.every((o) => o.type === 1 && o.description.length <= 100));
  assert.deepEqual(c.options[0].options.map((o) => o.name), ['ofrezco', 'busco', 'intereses']);
});
