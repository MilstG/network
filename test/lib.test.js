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
