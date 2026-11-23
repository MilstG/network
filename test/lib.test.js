const test = require('node:test');
const assert = require('node:assert/strict');
process.env.APP_TZ = 'America/Argentina/Buenos_Aires';
const lib = require('../lib.js');

test('localDate usa la zona configurada', () => {
  assert.equal(lib.localDate(new Date('2026-11-10T02:00:00Z')), '2026-11-09'); // 23:00 en Buenos Aires
  assert.equal(lib.localDate(new Date('2026-11-10T02:00:00Z'), 'Europe/Madrid'), '2026-11-10');
  assert.equal(lib.localClock(new Date('2026-11-09T12:30:00Z')).hour, 9);
  assert.equal(lib.localClock(new Date('2026-11-09T12:30:00Z')).weekday, 'Mon');
});

test('parseIcsDate: UTC, flotante, con TZID y día completo', () => {
  assert.equal(lib.parseIcsDate('20261109T150000Z').toISOString(), '2026-11-09T15:00:00.000Z');
  assert.equal(lib.parseIcsDate('20261109T150000').toISOString(), '2026-11-09T18:00:00.000Z'); // flotante en Buenos Aires (UTC-3)
  assert.equal(lib.parseIcsDate('20260715T100000', ['TZID=Europe/Madrid']).toISOString(), '2026-07-15T08:00:00.000Z'); // horario de verano
  assert.equal(lib.parseIcsDate('20260115T100000', ['TZID="Europe/Madrid"']).toISOString(), '2026-01-15T09:00:00.000Z');
  assert.equal(lib.parseIcsDate('20261109').toISOString(), '2026-11-09T15:00:00.000Z');
  assert.equal(lib.parseIcsDate('basura'), null);
});

test('parseIcs: título, invitados y líneas plegadas', () => {
  const ics = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:abc\r\nSUMMARY:Café con Paula\\, y Esteban\r\nDTSTART:20261109T130000Z\r\nDTEND:20261109T140000Z\r\nATTENDEE;CN="Paula Ríos";ROLE=REQ-PARTICIPANT:mailto:PAULA@x.com\r\nATTENDEE;CN=Esteban\r\n  Gómez:mailto:e@x.com\r\nEND:VEVENT\r\nEND:VCALENDAR';
  const [e] = lib.parseIcs(ics);
  assert.equal(e.title, 'Café con Paula, y Esteban');
  assert.deepEqual(e.attendees, [{ name: 'Paula Ríos', email: 'paula@x.com' }, { name: 'Esteban Gómez', email: 'e@x.com' }]);
  assert.equal(e.end.toISOString(), '2026-11-09T14:00:00.000Z');
});

test('mergeContactData suma datos sin duplicar', () => {
  const keep = { id: 1, name: 'Paula Ríos', rubros: [{ name: 'Real estate', role: 'dueña' }], phone: '11 5555 1111', canHelp: 'local comercial', closeness: 3, metAt: '2025-03-10', tags: ['cena'], ai: { x: 1 } };
  const drop = { id: 2, name: 'Pau', rubros: [{ name: 'real estate' }, { name: 'Gastronomía' }], methods: [{ type: 'phone', value: '+54 9 11 5555-1111' }, { type: 'email', value: 'p@x.com' }], canHelp: 'Local comercial', seeks: 'socio', closeness: 4, metAt: '2024-01-01', tags: ['inversores'], birthday: '--04-12', introducedBy: 1 };
  const m = lib.mergeContactData(keep, drop);
  assert.equal(m.name, 'Paula Ríos');
  assert.deepEqual(m.rubros.map((r) => r.name), ['Real estate', 'Gastronomía']);
  assert.equal(m.methods.length, 2); assert.equal(m.email, 'p@x.com');
  assert.equal(m.canHelp, 'local comercial'); assert.equal(m.seeks, 'socio');
  assert.equal(m.closeness, 4); assert.equal(m.metAt, '2024-01-01');
  assert.deepEqual(m.tags, ['cena', 'inversores']); assert.equal(m.birthday, '--04-12');
  assert.equal(m.introducedBy, null); // no puede presentarse a sí mismo
  assert.equal(m.ai, undefined); assert.equal(m.id, undefined);
});

test('remapRefs cambia todas las referencias al contacto unido', () => {
  assert.deepEqual(lib.remapRefs('relation', { a: 2, b: 5 }, 2, 1), { a: 1, b: 5 });
  assert.deepEqual(lib.remapRefs('interaction', { contactIds: [2, 1, 3] }, 2, 1), { contactIds: [1, 3] });
  assert.deepEqual(lib.remapRefs('idea', { fromId: 2, needs: [{ label: 'x', contactId: 2 }] }, 2, 1), { fromId: 1, needs: [{ label: 'x', contactId: 1 }] });
  assert.deepEqual(lib.remapRefs('request', { fromId: 3, resolvedBy: 2 }, 2, 1), { fromId: 3, resolvedBy: 1 });
  assert.equal(lib.remapRefs('favor', { contactId: 9 }, 2, 1), null);
});

test('remapAll pasa todas las referencias a los ids nuevos y descarta las que no existen', () => {
  const m = new Map([[1, 10], [2, 20]]);
  assert.deepEqual(lib.remapAll('interaction', { contactIds: [1, 2, 99] }, m), { contactIds: [10, 20] });
  assert.deepEqual(lib.remapAll('task', { contactId: 2, title: 'x' }, m), { contactId: 20, title: 'x' });
  assert.deepEqual(lib.remapAll('request', { fromId: null, fromName: 'Ana' }, m), { fromId: null, fromName: 'Ana' });
  assert.deepEqual(lib.remapAll('idea', { fromId: 1, needs: [{ label: 'x', contactId: 2 }, { label: 'y' }] }, m), { fromId: 10, needs: [{ label: 'x', contactId: 20 }, { label: 'y' }] });
  assert.deepEqual(lib.remapAll('contact', { introducedBy: 5 }, m), { introducedBy: null });
});

test('emailToText arma el texto de mails de distintos proveedores', () => {
  assert.equal(lib.emailToText({ From: 'Ana <a@b.c>', Subject: 'Reunión', TextBody: 'Nos vemos el jueves' }), 'Mail de Ana <a@b.c>\nAsunto: Reunión\nNos vemos el jueves');
  assert.equal(lib.emailToText({ from: 'x@y.z', subject: 'Hola', text: 'cuerpo' }), 'Mail de x@y.z\nAsunto: Hola\ncuerpo');
  assert.equal(lib.emailToText({ sender: 'm@g.com', 'body-plain': 'mailgun' }), 'Mail de m@g.com\nmailgun');
  assert.match(lib.emailToText({ HtmlBody: '<p>Uno</p><p>Dos &amp; tres</p>' }), /Uno\nDos & tres/);
  assert.equal(lib.emailToText({}), '');
});

test('hideContacts saca al contacto y limpia todo lo que lo menciona', () => {
  const by = {
    contact: [{ id: 1, name: 'Ana' }, { id: 2, name: 'Beto', introducedBy: 1 }, { id: 3, name: 'Caro' }],
    relation: [{ a: 1, b: 2 }, { a: 2, b: 3 }], intro: [{ a: 1, b: 3 }], favor: [{ contactId: 1 }, { contactId: 3 }],
    interaction: [{ contactIds: [1, 3] }], inbox: [], task: [{ contactId: 1, title: 'x' }],
    request: [{ fromId: 1, need: 'algo' }, { fromId: 3, resolvedBy: 1 }], idea: [{ fromId: 1, needs: [{ label: 'x', contactId: 1 }] }],
  };
  const v = lib.hideContacts(by, new Set([1]));
  assert.deepEqual(v.contact.map((c) => c.id), [2, 3]); assert.equal(v.contact[0].introducedBy, null);
  assert.deepEqual(v.relation, [{ a: 2, b: 3 }]); assert.deepEqual(v.intro, []); assert.deepEqual(v.favor, [{ contactId: 3 }]);
  assert.deepEqual(v.interaction[0].contactIds, [3]); assert.equal(v.task[0].contactId, null);
  assert.equal(v.request[0].fromId, null); assert.equal(v.request[0].fromName, 'Ana'); assert.equal(v.request[1].resolvedBy, null);
  assert.equal(v.idea[0].fromId, null); assert.equal(v.idea[0].needs[0].contactId, null);
  assert.equal(by.contact.length, 3); // no toca el original
  assert.equal(lib.hideContacts(by, new Set()), by);
});

test('matchEventContacts cruza invitados por mail, nombre o título', () => {
  const cs = [{ id: 1, name: 'Paula Gómez', email: 'paula@x.com' }, { id: 2, name: 'Juan' }, { id: 3, name: 'Martín Ríos' }];
  assert.deepEqual(lib.matchEventContacts({ title: 'Café', attendees: [{ email: 'paula@x.com' }] }, cs), [1]);
  assert.deepEqual(lib.matchEventContacts({ title: 'Almuerzo con Martin Rios', attendees: [] }, cs), [3]);
  assert.deepEqual(lib.matchEventContacts({ title: 'Juan', attendees: [] }, cs), []); // nombres cortos solo por invitado
});

test('parseIcs marca los eventos de día completo', () => {
  const ev = lib.parseIcs('BEGIN:VEVENT\nUID:1\nDTSTART;VALUE=DATE:20261110\nSUMMARY:Feriado\nEND:VEVENT\nBEGIN:VEVENT\nUID:2\nDTSTART:20261110T150000Z\nSUMMARY:Café\nEND:VEVENT');
  assert.equal(ev[0].allDay, true); assert.equal(ev[1].allDay, false);
});

test('unir contactos conserva ciudad y país del que los tenga', () => {
  const m = lib.mergeContactData({ id: 1, name: 'Ana', city: '', country: '' }, { id: 2, name: 'Ana', city: 'Lima', country: 'Perú' });
  assert.equal(m.city, 'Lima'); assert.equal(m.country, 'Perú');
  const k = lib.mergeContactData({ id: 1, name: 'Ana', city: 'Quito' }, { id: 2, name: 'Ana', city: 'Lima' });
  assert.equal(k.city, 'Quito');
  const q = lib.mergeContactData({ id: 1, name: 'Ana', city: 'Quito' }, { id: 2, name: 'Ana', city: 'Lima', country: 'Perú' });
  assert.equal(q.city, 'Quito'); assert.equal(q.country, ''); // no mezcla Quito con Perú
});

test('viajes y eventos: referencias a contactos al unir, restaurar y esconder', () => {
  assert.deepEqual(lib.remapRefs('trip', { city: 'Lima', seen: [2, 3] }, 2, 1), { city: 'Lima', seen: [1, 3] });
  assert.deepEqual(lib.remapRefs('gathering', { attendees: [2, 5], met: [2], followed: [] }, 2, 1), { attendees: [1, 5], met: [1], followed: [] });
  const m = new Map([[2, 20], [5, 50]]);
  assert.deepEqual(lib.remapAll('gathering', { attendees: [2, 5, 9], met: [5], followed: [9] }, m), { attendees: [20, 50], met: [50], followed: [] });
  const v = lib.hideContacts({ contact: [{ id: 1 }, { id: 2 }], trip: [{ seen: [1, 2] }], gathering: [{ attendees: [1, 2], met: [1] }] }, new Set([1]));
  assert.deepEqual(v.trip[0].seen, [2]); assert.deepEqual(v.gathering[0].attendees, [2]); assert.deepEqual(v.gathering[0].met, []);
});

test('emailPeople: De, Para y CC de distintos proveedores, sin repetir', () => {
  const out = lib.emailPeople({ FromFull: { Email: 'A@x.com', Name: 'Ana' }, To: '"Paz, Beto" <beto@y.com>, c@z.com', Cc: 'Ana <a@x.com>', CcFull: [{ Email: 'd@w.com', Name: 'Dani' }] });
  assert.deepEqual(out.map((p) => p.email), ['a@x.com', 'beto@y.com', 'c@z.com', 'd@w.com']);
  assert.equal(out[1].name, 'Paz, Beto');
  assert.deepEqual(lib.emailPeople({ To: 'no es un mail' }), []);
});

test('bccLog: un mail tuyo con Red en copia oculta se anota con los contactos destinatarios', () => {
  const contacts = [{ id: 7, methods: [{ type: 'email', value: 'ana@x.com' }] }, { id: 8, methods: [{ type: 'email', value: 'beto@y.com' }] }];
  assert.deepEqual(lib.bccLog({ From: 'Yo <yo@me.com>', To: 'Ana <ana@x.com>', Cc: 'beto@y.com, otro@z.com', Subject: 'Propuesta' }, ['yo@me.com'], contacts), { contactIds: [7, 8], subject: 'Propuesta' });
  assert.equal(lib.bccLog({ From: 'ana@x.com', To: 'yo@me.com' }, ['yo@me.com'], contacts), null); // no lo mandaste vos
  assert.equal(lib.bccLog({ From: 'yo@me.com', To: 'red@hook.com' }, ['yo@me.com'], contacts), null); // reenviado: va a la bandeja
  assert.equal(lib.bccLog({ From: 'yo@me.com', To: 'ana@x.com' }, [], contacts), null);
});

test('cifrado: los campos sensibles van cifrados a la base y vuelven en claro', () => {
  const s = lib.makeSealer('una clave larga de prueba');
  const c = { name: 'Ana', city: 'Lima', methods: [{ type: 'phone', value: '+54 11 5555 0100' }], email: 'ana@x.com', notes: 'nota ñ', phone: '', summary: null };
  const d = s.sealData(c);
  assert.equal(d.name, 'Ana'); assert.equal(d.city, 'Lima'); assert.equal(d.phone, ''); assert.equal(d.summary, null);
  assert.ok(['methods', 'email', 'notes'].every((k) => s.isSealed(d[k])) && !JSON.stringify(d).includes('5555') && !JSON.stringify(d).includes('ana@x.com'));
  assert.notEqual(s.seal('x'), s.seal('x')); // cada vez con otro vector: dos valores iguales no se reconocen
  assert.equal(s.sealData(d), d); assert.equal(s.sealData({ name: 'Beto' }).name, 'Beto'); // ya cifrado, o sin nada sensible: igual
  assert.deepEqual(s.openDeep(JSON.parse(JSON.stringify(d))), c);
  assert.deepEqual(s.openDeep({ data: { contact: [JSON.parse(JSON.stringify(d))] } }).data.contact[0], c); // esté donde esté
  // un parche de SQL (data || parche) pisa solo su campo
  assert.deepEqual(s.openDeep({ ...d, ...s.sealData({ notes: 'otra' }) }), { ...c, notes: 'otra' });
  // con otra clave, o un texto que solo se parece, no rompe: devuelve lo que había
  const otro = lib.makeSealer('otra clave'); assert.equal(otro.open(d.notes), d.notes); assert.equal(s.open('red:enc:v1:no-es'), 'red:enc:v1:no-es');
  // sin clave no hace nada
  const off = lib.makeSealer(''); assert.equal(off.on, false); assert.equal(off.sealData(c), c); assert.equal(off.openDeep(d), d);
});

test('reclamá tu ficha: lo que carga la persona pisa lo anotado y se puede deshacer', () => {
  const c = { name: 'Paula', canHelp: 'contactos en bancos', seeks: 'socio', interests: 'pádel', city: 'Rosario', events: [] };
  const p = lib.cleanSelf({ canHelp: '  diseño   de producto ', seeks: '', interests: '', city: '', country: 'Argentina', extra: 'x' });
  assert.deepEqual(p, { canHelp: 'diseño de producto', seeks: '', interests: '', city: '', country: 'Argentina', company: '', role: '', contactPref: '', noOffer: false });
  const out = lib.applySelf(c, p, '2026-11-12T10:00:00Z', (ch) => ch.join(','));
  assert.equal(out.canHelp, 'diseño de producto');
  assert.equal(out.seeks, '', '"ahora busca" vacío es "no busco nada"');
  assert.equal(out.interests, 'pádel', 'lo demás vacío no pisa');
  assert.equal(out.city, 'Rosario'); assert.equal(out.country, 'Argentina');
  assert.equal(out.seeksAt, '2026-11-12'); assert.equal(out.reviewedAt, '2026-11-12');
  assert.equal(out.events.at(-1).text, 'canHelp,seeks,country');
  assert.equal(out.self.prev.canHelp, 'contactos en bancos');
  // la segunda vez conserva lo que tenía anotado al principio, no lo que cargó la persona
  const again = lib.applySelf(out, { ...p, seeks: 'inversión' }, '2026-11-13T10:00:00Z', () => '');
  assert.equal(again.self.prev.seeks, 'socio'); assert.equal(again.seeks, 'inversión'); assert.equal(again.events.length, 1);
  assert.equal(lib.applySelf(again, p, '2026-11-13T09:00:00Z'), null, 'lo viejo no pisa lo nuevo');
  assert.equal(lib.applySelf({ ...again, selfOff: true }, p, '2026-12-01T00:00:00Z'), null, 'si quien lo agendó lo apagó, no cambia');
  const back = lib.forgetSelf(again);
  assert.equal(back.canHelp, 'contactos en bancos'); assert.equal(back.seeks, 'socio'); assert.equal(back.self, undefined);
  assert.equal(lib.forgetSelf(c), null);
});

test('reclamá tu ficha: empresa y a qué se dedica, y volver atrás deja lo anotado', () => {
  const c = { name: 'Paula', company: 'Banco Viejo', rubros: [{ name: 'Finanzas', role: 'analista' }, { name: 'Docencia' }] };
  const out = lib.applySelf(c, lib.cleanSelf({ canHelp: 'x', company: 'Fintech Nueva', role: 'product manager' }), '2026-11-12T10:00:00Z');
  assert.equal(out.company, 'Fintech Nueva'); assert.deepEqual(out.rubros, [{ name: 'Finanzas', role: 'product manager' }, { name: 'Docencia' }]);
  assert.equal(lib.selfValue(out, 'role'), 'product manager');
  const back = lib.forgetSelf(out); assert.equal(back.company, 'Banco Viejo'); assert.deepEqual(back.rubros, c.rubros);
  const none = lib.applySelf({ name: 'Leo' }, lib.cleanSelf({ canHelp: 'x', role: 'escribano' }), '2026-11-12T10:00:00Z');
  assert.deepEqual(none.rubros, [{ name: 'escribano', role: '' }], 'sin rubro, lo que cuenta pasa a ser el rubro');
  assert.deepEqual(lib.forgetSelf(none).rubros, []);
  // una ficha cargada antes de estos campos: volver atrás no le borra la empresa a quien la agendó
  const legacy = { name: 'Ana', company: 'Acme', canHelp: 'propio', self: { canHelp: 'propio', at: '2026-01-01T00:00:00Z', prev: { canHelp: 'anotado' } } };
  assert.equal(lib.forgetSelf(legacy).company, 'Acme');
  assert.ok(lib.selfDiffers({ seeks: 'socio' }, lib.cleanSelf({ seeks: 'inversor' }))); assert.ok(!lib.selfDiffers({ seeks: 'Socio' }, lib.cleanSelf({ seeks: 'socio' })));
  assert.ok(lib.selfDiffers({ seeks: 'socio' }, lib.cleanSelf({ canHelp: '' })), '"ahora busca" vacío también es un cambio');
});

test('reclamá tu ficha: "no me propongan" se prende y se apaga solo si lo pidió la persona', () => {
  const on = lib.applySelf({ name: 'A' }, lib.cleanSelf({ noOffer: true }), '2026-11-12T00:00:00Z');
  assert.equal(on.noOffer, true); assert.equal(on.noOfferBy, 'pedido propio');
  const off = lib.applySelf(on, lib.cleanSelf({}), '2026-11-13T00:00:00Z');
  assert.equal(off.noOffer, undefined);
  const owner = lib.applySelf({ name: 'B', noOffer: true, noOfferBy: 'a mano' }, lib.cleanSelf({}), '2026-11-12T00:00:00Z');
  assert.equal(owner.noOffer, true, 'lo que marcó quien lo agendó no se toca');
  assert.equal(lib.forgetSelf(on).noOffer, true, 'borrar el perfil no es pedir que lo ofrezcan');
});

test('mergeContactData suma el rol solo (cargo importado sin empresa) del que se va', () => {
  const m = lib.mergeContactData({ id: 1, name: 'Lía', rubros: [{ name: 'Finanzas', role: '' }] }, { id: 2, name: 'Lía', rubros: [{ name: '', role: 'CFO' }] });
  assert.deepEqual(m.rubros, [{ name: 'Finanzas', role: '' }, { name: '', role: 'CFO' }]);
  const same = lib.mergeContactData({ id: 1, name: 'Lía', rubros: [{ name: '', role: 'CFO' }] }, { id: 2, name: 'Lía', rubros: [{ name: '', role: 'cfo' }, { name: '', role: '' }] });
  assert.deepEqual(same.rubros, [{ name: '', role: 'CFO' }]);
});

test('cifrado: lo de la red de agentes, las claves y los links de una intro también van cifrados', () => {
  const s = lib.makeSealer('una clave larga de prueba'); const enc = (v) => typeof v === 'string' && v.startsWith('red:enc:v1:');
  const q = { from: 'u1', need: 'un sommelier', behalf: '', at: '2026-11-15', offers: [{ id: 1, holder: 'u2', cands: [5], tkey: { pub: 'p', priv: 'PRIV' } }], standing: { until: 'x' } };
  const sq = s.sealData(q, 'quest');
  assert.ok(enc(sq.need) && enc(sq.offers) && sq.from === 'u1' && sq.behalf === '' && sq.at === '2026-11-15' && sq.standing.until === 'x', 'qué se buscó y quién encajó; no lo que se busca por SQL');
  assert.ok(!JSON.stringify(sq).includes('sommelier') && !JSON.stringify(sq).includes('PRIV'));
  assert.deepEqual(s.openDeep(JSON.parse(JSON.stringify(sq))), q, 'y vuelve igual');
  assert.equal(s.sealData(sq, 'quest'), sq, 'lo ya cifrado no se vuelve a cifrar');
  assert.equal(s.sealData(q, 'contact').need, 'un sommelier', 'en otro tipo de registro, ese campo no se toca');
  assert.equal(s.sealData({ need: 'x' }).need, 'x');
  assert.ok(enc(s.sealData({ from: 'u1', to: 'u2', tokens: ['vino'], answer: true }, 'questlog').tokens));
  assert.ok(enc(s.sealData({ payload: { from: 'Ana' }, parties: ['u1'] }, 'receipt').payload) && enc(s.sealData({ owner: 'u1', payload: { topic: 'vinos' } }, 'cred').payload));
  const key = s.sealData({ key: 'agentKey', value: { pub: 'p', priv: 'PRIV' } }, 'setting');
  assert.ok(enc(key.value) && key.key === 'agentKey'); assert.deepEqual(s.openDeep({ ...key }).value, { pub: 'p', priv: 'PRIV' });
  assert.equal(s.sealData({ key: 'myName', value: 'Ana' }, 'setting').value, 'Ana', 'una opción cualquiera queda como estaba');
  assert.ok(enc(s.sealData({ key: 'proSecret', value: 'abc' }, 'setting').value));
  for (const k of lib.SECRET_SETTINGS) assert.ok(enc(s.sealData({ key: k, value: { a: 1 } }, 'setting').value), k);
  // el link de una intro: queda su huella para encontrarlo y el link cifrado
  const intro = { a: 1, b: 2, optin: { b: { token: 'tok-de-prueba-1234567', createdAt: 'x', why: 'Busca: algo' } } };
  const si = s.sealData(intro);
  assert.ok(enc(si.optin.b.token) && si.optin.b.th === lib.tokenHash('tok-de-prueba-1234567') && enc(si.optin.b.why) && si.optin.b.createdAt === 'x' && intro.optin.b.why === 'Busca: algo' && intro.optin.b.token === 'tok-de-prueba-1234567', 'sin tocar el objeto original');
  assert.deepEqual(s.openDeep(JSON.parse(JSON.stringify(si))).optin.b, { ...intro.optin.b, th: lib.tokenHash('tok-de-prueba-1234567') });
  assert.equal(s.sealData(si), si); assert.equal(s.sealOptin(si.optin.b), si.optin.b);
  const e = s.sealOptin({ token: 'otro-token-de-prueba', answer: 'si', note: 'mejor la semana que viene' }); assert.ok(enc(e.token) && e.th === lib.tokenHash('otro-token-de-prueba') && e.answer === 'si' && enc(e.note), 'y lo que escribió al contestar');
  assert.notEqual(lib.tokenHash('a'), lib.tokenHash('b')); assert.match(lib.tokenHash('a'), /^[0-9a-f]{64}$/);
  const off = lib.makeSealer(''); assert.equal(off.sealData(q, 'quest'), q); assert.equal(off.sealOptin(intro.optin.b), intro.optin.b, 'sin DATA_KEY no cambia nada');
});

test('ficha propia: por dónde prefiere que le escriban', () => {
  const p = lib.cleanSelf({ canHelp: 'x', contactPref: '  WhatsApp,   después de las 18 ' + 'z'.repeat(200) });
  assert.equal(p.contactPref.length, 80); assert.ok(p.contactPref.startsWith('WhatsApp, después de las 18'));
  const out = lib.applySelf({ name: 'Ana', contactPref: 'Mail' }, lib.cleanSelf({ canHelp: 'x', contactPref: 'WhatsApp' }), '2026-11-12T10:00:00Z');
  assert.equal(out.contactPref, 'WhatsApp'); assert.equal(out.self.prev.contactPref, 'Mail');
  assert.equal(lib.forgetSelf(out).contactPref, 'Mail', 'al borrar vuelve lo que tenía quien la agendó');
  const kept = lib.applySelf({ name: 'Ana', contactPref: 'Mail' }, lib.cleanSelf({ canHelp: 'x' }), '2026-11-12T10:00:00Z');
  assert.equal(kept.contactPref, 'Mail', 'vacío no pisa');
  assert.ok(lib.selfDiffers({ contactPref: 'Mail' }, lib.cleanSelf({ contactPref: 'LinkedIn' })));
});

test('¿vuelven?: en qué semana de la cuenta cae una visita', () => {
  const c = '2026-01-01T12:00:00Z'; const at = (d, h = 0) => Date.parse(c) + d * 864e5 + h * 3600e3;
  assert.strictEqual(lib.weekOf(c, at(0, 5)), 0); // el día en que creó la cuenta
  assert.strictEqual(lib.weekOf(c, at(1)), 1);
  assert.strictEqual(lib.weekOf(c, at(7, 23)), 1);
  assert.strictEqual(lib.weekOf(c, at(8)), 2);
  assert.strictEqual(lib.weekOf(c, at(22)), 4);
  assert.strictEqual(lib.weekOf(c, at(28, 23)), 4);
  assert.strictEqual(lib.weekOf(c, at(29)), 5);
  assert.strictEqual(lib.weekOf('no es una fecha', at(3)), 0);
});

test('¿vuelven?: volvió, no volvió o no se sabe', () => {
  const c = '2026-01-01T12:00:00Z'; const iso = (d) => new Date(Date.parse(c) + d * 864e5).toISOString(); const now = Date.parse(iso(40));
  const u = (x) => ({ createdAt: c, ...x });
  assert.strictEqual(lib.cameBack(u({ seenWeeks: [0, 1], lastSeen: iso(5), seenSince: c }), 1, now), true);
  assert.strictEqual(lib.cameBack(u({ seenWeeks: [0, 1], lastSeen: iso(5), seenSince: c }), 4, now), false); // su última vez fue antes
  assert.strictEqual(lib.cameBack(u({ seenWeeks: [0], lastSeen: iso(0.5), seenSince: c }), 1, now), false);
  assert.strictEqual(lib.cameBack(u({}), 1, now), false); // nunca entró
  assert.strictEqual(lib.cameBack(u({ lastSeen: iso(24) }), 4, now), true); // sin historial, pero la última vez cae en esa semana
  assert.strictEqual(lib.cameBack(u({ lastSeen: iso(35) }), 1, now), null); // cuenta anterior a la medición: no se sabe
  assert.strictEqual(lib.cameBack(u({ lastSeen: iso(35), seenSince: iso(30), seenWeeks: [5] }), 4, now), null); // se empezó a medir después de esa semana
  assert.strictEqual(lib.cameBack(u({ lastSeen: iso(35), seenSince: c, seenWeeks: [0, 5] }), 4, now), false);
  assert.strictEqual(lib.cameBack(u({ seenWeeks: [0, 1], lastSeen: iso(3), seenSince: c }), 1, Date.parse(iso(6))), null); // la semana todavía no terminó
  const R = lib.retention([u({ seenWeeks: [0, 1, 4], lastSeen: iso(39), seenSince: c }), u({ seenWeeks: [0], lastSeen: iso(0.2), seenSince: c }), u({}), { createdAt: iso(38), lastSeen: iso(39), seenSince: iso(38), seenWeeks: [0, 1] }], now);
  assert.deepStrictEqual(R, { users: 4, active7: 2, active30: 2, never: 1, w1: { yes: 1, of: 3 }, w4: { yes: 1, of: 3 } });
});

test('un toque desde el aviso: el link firmado dice de quién es y qué hace, y no se puede cambiar', () => {
  const now = Date.parse('2026-03-01T00:00:00Z'); const tok = lib.signAct('secreto', { u: 7, k: 'fruit', i: 123 }, now);
  assert.deepStrictEqual(lib.readAct('secreto', tok, now + 864e5), { u: 7, k: 'fruit', i: 123 });
  assert.deepStrictEqual(lib.readAct('secreto', lib.signAct('secreto', { u: 0, k: 'mailoff', i: 0 }, now), now), { u: 0, k: 'mailoff', i: 0 });
  assert.strictEqual(lib.readAct('otro', tok, now), null); // otra clave
  assert.strictEqual(lib.readAct('secreto', tok, now + 15 * 864e5), null); // vencido (14 días)
  assert.ok(lib.readAct('secreto', lib.signAct('secreto', { u: 7, k: 'mailoff', i: 0 }, now, 365 * 864e5), now + 300 * 864e5)); // el de los mails dura un año
  const [body, mac] = tok.split('.'); const forged = Buffer.from(Buffer.from(body, 'base64url').toString().replace(/^7\./, '8.')).toString('base64url') + '.' + mac;
  assert.strictEqual(lib.readAct('secreto', forged, now), null); // cambiar de quién es rompe la firma
  for (const bad of ['', 'x', tok + 'a', tok.slice(0, -1), null, undefined, 'a.b.c']) assert.strictEqual(lib.readAct('secreto', bad, now), null);
});

test('conexiones MCP: cuántos y quiénes, desde qué app y cuándo', () => {
  const now = Date.parse('2026-11-23T12:00:00Z'); const ago = (d) => new Date(now - d * 864e5).toISOString();
  assert.equal(lib.mcpClientLabel({ name: 'claude-code', version: '2.1' }), 'Claude Code');
  assert.equal(lib.mcpClientLabel({ name: 'mi-agente', title: 'Mi agente\n' }), 'Mi agente');
  assert.equal(lib.mcpClientLabel({}), ''); assert.equal(lib.mcpClientLabel(null), '');
  const s = lib.mcpSummary([
    { id: 0, name: 'Gus', owner: true, connections: [{ lastUsed: ago(1), calls: 5, client: 'Claude', createdAt: '2026-10-01T00:00:00Z' }, { lastUsed: ago(40), calls: 2, client: 'Claude Code', createdAt: '2026-09-01T00:00:00Z' }] },
    { id: 3, name: 'Ana', connections: [{ lastUsed: ago(10), calls: 1, client: '', createdAt: '2026-11-01T00:00:00Z' }] },
    { id: 4, name: 'Beto', connections: [{ lastUsed: null, calls: 0, client: 'Claude', createdAt: '2026-11-20T00:00:00Z' }] },
    { id: 5, name: 'Caro', connections: [] },
  ], now);
  assert.deepEqual([s.people, s.connected, s.active7, s.active30, s.calls], [4, 3, 1, 2, 8]);
  assert.deepEqual(s.rows.map((r) => r.name), ['Gus', 'Ana', 'Beto'], 'lo más reciente primero; quien nunca la usó, al final');
  assert.deepEqual(s.rows[0], { id: 0, name: 'Gus', email: '', owner: true, tokens: 2, lastUsed: ago(1), calls: 7, clients: ['Claude', 'Claude Code'], since: '2026-09-01T00:00:00.000Z' });
  assert.deepEqual(s.rows[1].clients, []);
});
