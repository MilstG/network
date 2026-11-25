const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../public/core.js');

test('tokens: normaliza acentos, descarta palabras cortas y comunes', () => {
  const t = K.tokens('Busca un pediatra en Núñez para su hija');
  assert.ok(t.has('pediat')); assert.ok(t.has('nunez')); assert.ok(!t.has('busca')); assert.ok(!t.has('para'));
  assert.deepEqual(K.overlap(K.tokens('inversión inmobiliaria'), K.tokens('inversiones')), ['invers']);
  assert.deepEqual(K.overlap(K.tokens('inversor'), K.tokens('inversiones')), ['invers']);
  assert.deepEqual(K.overlap(K.tokens('abogada'), K.tokens('abogados')), ['abogad']);
});

test('methodsOf: compatible con contactos viejos (phone/email)', () => {
  assert.deepEqual(K.methodsOf({ phone: '11 5555', email: 'a@b.c' }), [{ type: 'phone', value: '11 5555' }, { type: 'email', value: 'a@b.c' }]);
  const ms = [{ type: 'instagram', value: '@pau' }, { type: 'whatsapp', value: '+54 9 11 1234-5678' }, { type: 'email', value: 'X@Y.com' }, { type: 'web', value: '  ' }];
  assert.equal(K.methodsOf({ methods: ms }).length, 3);
  assert.deepEqual(K.legacyFields(ms), { phone: '+54 9 11 1234-5678', email: 'X@Y.com' });
  assert.deepEqual(K.emailsOf({ methods: ms }), ['x@y.com']);
});

test('methodHref arma links de cada red', () => {
  assert.equal(K.methodHref({ type: 'whatsapp', value: '+54 9 11 1234-5678' }), 'https://wa.me/5491112345678');
  assert.equal(K.methodHref({ type: 'phone', value: '+54 (11) 1234' }), 'tel:+54111234');
  assert.equal(K.methodHref({ type: 'instagram', value: '@pau.rios' }), 'https://instagram.com/pau.rios');
  assert.equal(K.methodHref({ type: 'linkedin', value: 'linkedin.com/in/pau' }), 'https://linkedin.com/in/pau');
  assert.equal(K.methodHref({ type: 'linkedin', value: 'pau' }), 'https://www.linkedin.com/in/pau');
  assert.equal(K.methodHref({ type: 'web', value: 'sitio.com' }), 'https://sitio.com');
  assert.equal(K.methodHref({ type: 'other', value: 'algo' }), null);
});

test('mergeMethods no repite el mismo teléfono escrito distinto', () => {
  const m = K.mergeMethods([{ type: 'phone', value: '+54 9 11 5555-1111' }], [{ type: 'phone', value: '11 5555 1111' }, { type: 'email', value: 'a@b.c' }]);
  assert.equal(m.length, 2);
});

test('parseBirthday acepta formatos comunes y rechaza inválidos', () => {
  assert.equal(K.parseBirthday('12/4'), '--04-12');
  assert.equal(K.parseBirthday('12/04/85'), '1985-04-12');
  assert.equal(K.parseBirthday('1990-1-2'), '1990-01-02');
  assert.equal(K.parseBirthday('19900102'), '1990-01-02');
  assert.equal(K.parseBirthday('--0412'), '--04-12');
  assert.equal(K.parseBirthday(''), '');
  assert.equal(K.parseBirthday('31/13'), null);
  assert.equal(K.parseBirthday('mañana'), null);
  assert.equal(K.fmtBirthday('1985-04-12'), '12/4/1985');
  assert.equal(K.fmtBirthday('--04-12'), '12/4');
});

test('upcomingBirthdays: cruza fin de año y calcula edad', () => {
  const cs = [{ id: 1, birthday: '--11-20' }, { id: 2, birthday: '1980-11-09' }, { id: 3, birthday: '--01-02' }, { id: 4 }];
  assert.deepEqual(K.upcomingBirthdays(cs, '2026-11-09', 14).map((x) => [x.c.id, x.inDays, x.age]), [[2, 0, 46], [1, 11, null]]);
  assert.deepEqual(K.upcomingBirthdays(cs, '2026-12-25', 14).map((x) => [x.c.id, x.inDays]), [[3, 8]]);
});

test('parseVcf: nombre, teléfonos, emails, redes, empresa, cumpleaños', () => {
  const v = 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Pérez;Juan;;;\r\nFN:Juan Pérez\r\nTEL;TYPE=CELL:+5491155551111\r\nTEL;TYPE=WORK:4444-5555\r\nEMAIL;TYPE=INTERNET:juan@x.com\r\nORG:Bodega Sur;Ventas\r\nTITLE:Enólogo\r\nBDAY:1985-04-12\r\nitem1.URL:https://www.linkedin.com/in/juan\r\nNOTE:Lo conocí\\, en Mendoza\r\nEND:VCARD\r\nBEGIN:VCARD\r\nN:;Ana;;;\r\nEMAIL:ana@y.com\r\nEND:VCARD';
  const [j, a] = K.parseVcf(v);
  assert.equal(j.name, 'Juan Pérez');
  assert.deepEqual(j.methods.map((m) => m.type), ['phone', 'phone', 'email', 'linkedin']);
  assert.equal(j.methods[1].label, 'trabajo');
  assert.deepEqual(j.rubros, [{ name: '', role: 'Enólogo' }]); assert.equal(j.company, 'Bodega Sur'); assert.equal(j.dept, 'Ventas'); // la empresa no es el rubro
  assert.equal(j.birthday, '1985-04-12');
  assert.equal(j.notes, 'Lo conocí, en Mendoza');
  assert.equal(a.name, 'Ana');
});

test('parseCsv: Google Contacts, Outlook y CSV con punto y coma', () => {
  const g = K.parseCsv('First Name,Middle Name,Last Name,Birthday,E-mail 1 - Label,E-mail 1 - Value,Phone 1 - Label,Phone 1 - Value,Organization Name,Organization Title\nAna,,Torres,1985-04-12,* Home,ana@x.com,Mobile,+54 9 11 1234 5678 ::: 4444 5555,Acme,CTO\n');
  assert.equal(g[0].name, 'Ana Torres');
  assert.deepEqual(g[0].methods.map((m) => m.value), ['+54 9 11 1234 5678', '4444 5555', 'ana@x.com']);
  assert.deepEqual(g[0].rubros, [{ name: '', role: 'CTO' }]); assert.equal(g[0].company, 'Acme');
  const o = K.parseCsv('"First Name","Last Name","E-mail Address","Mobile Phone","Company","Job Title"\n"Diego","Paz","d@p.com","11 2222 3333","Paz SA","Dueño"\n');
  assert.equal(o[0].name, 'Diego Paz'); assert.equal(o[0].methods.length, 2);
  const s = K.parseCsv('nombre;telefono\n"Paz; Diego";11 2222 3333\n\n');
  assert.equal(s.length, 1); assert.equal(s[0].name, 'Paz; Diego');
});

test('importar: los favoritos de Google quedan marcados (vCard y CSV)', () => {
  const v = K.parseVcf('BEGIN:VCARD\nFN:Ana\nCATEGORIES:myContacts,starred\nEND:VCARD\nBEGIN:VCARD\nFN:Beto\nCATEGORIES:myContacts\nEND:VCARD\nBEGIN:VCARD\nFN:Caro\nEND:VCARD');
  assert.deepEqual(v.map((c) => !!c.starred), [true, false, false]);
  const now = K.parseCsv('First Name,Last Name,Labels\nAna,Paz,* starred ::: * myContacts\nBeto,Gil,* myContacts\n');
  const old = K.parseCsv('Name,Group Membership\nAna Paz,* My Contacts ::: * Starred\n');
  assert.deepEqual([...now, ...old].map((c) => !!c.starred), [true, false, true]);
  assert.ok(!('starred' in now[1]), 'a quien no es favorito no se le agrega el campo');
  const lib = require('../lib.js'); assert.equal(lib.cleanImported(now[0]).starred, true, 'el servidor lo guarda al importar'); assert.ok(!('starred' in lib.cleanImported(now[1])));
});

test('agenda recién importada: quién parece cercano y quién es un servicio', () => {
  for (const n of ['Plomero Carlos', 'Carlos (plomero)', 'Taxi aeropuerto', 'Pizza Los Hornos', 'Cerrajero 24hs', 'Veterinaria', 'Dentista', '+54 9 11 5555 1234', 'juan@gmail.com'])
    assert.equal(K.serviceName(n), true, n);
  for (const n of ['Martín García', 'Mamá', 'Juan Pizzi', 'Ana Vetere', 'Lucía Banco', 'Ana Guardia', 'María Peluffo'])
    assert.equal(K.serviceName(n), false, n + ' es una persona');
  const ph = (v) => ({ type: 'phone', value: v });
  const fav = { name: 'Ana', starred: true, methods: [ph('1')] }, cumple = { name: 'Beto', birthday: '3/4', methods: [ph('2')] };
  const dos = { name: 'Caro', methods: [ph('3'), { type: 'email', value: 'c@x.com' }] }, solo = { name: 'Dani', methods: [ph('4')] };
  const plomero = { name: 'Plomero Carlos', birthday: '1/1', notes: 'el del baño', methods: [ph('5'), ph('6')] };
  const order = [solo, plomero, dos, cumple, fav].sort((a, b) => K.agendaScore(b) - K.agendaScore(a)).map((c) => c.name);
  assert.deepEqual(order, ['Ana', 'Beto', 'Caro', 'Dani', 'Plomero Carlos'], 'favorito, cumpleaños, varios medios, nada; el servicio al fondo aunque tenga datos');
});

test('parseVcf: el cargo sin empresa no se pierde (y TITLE antes de ORG queda junto)', () => {
  const v = 'BEGIN:VCARD\r\nFN:Lía Sola\r\nTEL:111\r\nTITLE:CFO\r\nEND:VCARD\r\nBEGIN:VCARD\r\nFN:Tomás Antes\r\nTITLE:Enólogo\r\nORG:Bodega Sur\r\nEND:VCARD\r\nBEGIN:VCARD\r\nFN:Nadie Nada\r\nTITLE:  \r\nEND:VCARD';
  const [l, t, n] = K.parseVcf(v);
  assert.deepEqual(l.rubros, [{ name: '', role: 'CFO' }]);
  assert.equal(l.company, undefined);
  assert.deepEqual(t.rubros, [{ name: '', role: 'Enólogo' }]); assert.equal(t.company, 'Bodega Sur');
  assert.deepEqual(n.rubros, []); // un TITLE vacío no deja un rubro vacío
  // lo que hace el alta en lote: el rol solo sobrevive, y la persona se puede encontrar por su cargo
  const lib = require('../lib.js');
  const saved = lib.cleanImported(l, '2026-11-12');
  assert.deepEqual(saved.rubros, [{ name: '', role: 'CFO' }]);
  assert.equal(saved.metAt, '2026-11-12');
  assert.deepEqual(lib.cleanImported({ name: 'X', rubros: [{ name: '', role: '' }, null, { name: ' Legal ', role: ' abogada ' }] }).rubros, [{ name: 'Legal', role: 'abogada' }]);
  assert.deepEqual(lib.cleanImported({ name: 'X', rubros: 'no' }).rubros, []);
  const r = K.whoDoes('un cfo', [{ id: 1, ...saved }, { id: 2, name: 'Otro', rubros: [] }]);
  assert.deepEqual(r.hace.map((x) => x.id), [1]);
  assert.deepEqual(r.hace[0].hits, [{ f: 'rubro', text: 'CFO' }]);
  // al exportarlo vuelve a salir el cargo
  assert.match(K.buildVcard({ name: 'Lía Sola', rubros: saved.rubros }), /\r?\nTITLE:CFO/);
  assert.doesNotMatch(K.buildVcard({ name: 'Lía Sola', rubros: saved.rubros }), /ORG:/);
});

test('parseCsv: el cargo sin empresa no se pierde', () => {
  const o = K.parseCsv('"First Name","Last Name","E-mail Address","Company","Job Title"\n"Lía","Sola","l@s.com","","CFO"\n"Tomás","Antes","t@a.com","Bodega Sur",""\n"Nadie","Nada","n@n.com","",""\n');
  assert.deepEqual(o[0].rubros, [{ name: '', role: 'CFO' }]); assert.equal(o[0].company, '');
  assert.deepEqual(o[1].rubros, []); assert.equal(o[1].company, 'Bodega Sur'); // la empresa queda como empresa
  assert.deepEqual(o[2].rubros, []);
  const g = K.parseCsv('First Name,Last Name,Organization Name,Organization Title\nAna,Torres,,Directora de compras\n');
  assert.deepEqual(g[0].rubros, [{ name: '', role: 'Directora de compras' }]);
  const saved = require('../lib.js').cleanImported(g[0]);
  assert.deepEqual(saved.rubros, [{ name: '', role: 'Directora de compras' }]);
  assert.deepEqual(K.whoDoes('alguien de compras', [{ id: 7, ...saved }]).hace.map((x) => x.id), [7]);
});

test('jobsOf / jobLabel: rubros con nombre o con rol solo', () => {
  const c = { rubros: [{ name: 'Legal', role: 'abogada' }, { name: '', role: 'CFO' }, { name: ' ', role: '' }, null, { name: 'Vinos' }] };
  assert.deepEqual(K.jobsOf(c).map((r) => K.jobLabel(r)), ['Legal · abogada', 'CFO', 'Vinos']);
  assert.deepEqual(K.jobsOf({}), []); assert.deepEqual(K.jobsOf(null), []);
  // dictar algo nuevo de alguien que tenía solo un rol no se lo borra
  const m = K.mergeVoice({ name: 'Lía', rubros: [{ name: '', role: 'CFO' }] }, { rubros: [{ name: 'Finanzas', role: '' }], methods: [] });
  assert.deepEqual(m.rubros, [{ name: '', role: 'CFO' }, { name: 'Finanzas', role: '' }]);
});

test('findDuplicates: por nombre, teléfono o email', () => {
  const cs = [
    { id: 1, name: 'Paula Ríos', methods: [{ type: 'phone', value: '+54 9 11 5555 1111' }] },
    { id: 2, name: 'paula rios' },
    { id: 3, name: 'P. Ríos', phone: '11 5555-1111' },
    { id: 4, name: 'Otro', email: 'o@x.com' },
    { id: 5, name: 'Otra', methods: [{ type: 'email', value: 'O@X.com' }] },
  ];
  const pairs = K.findDuplicates(cs).map(([a, b, w]) => [[a.id, b.id].sort().join('-'), w]);
  assert.deepEqual(pairs.sort(), [['1-2', 'mismo nombre'], ['1-3', 'mismo teléfono'], ['4-5', 'mismo email']]);
  // contra contactos nuevos (importación)
  assert.equal(K.findDuplicates(cs, [{ name: 'Paula Rios' }])[0][1].id, 1);
});

test('nameSim: mismo nombre con acentos, orden, apodos, segundo nombre o errores de tipeo', () => {
  assert.equal(K.nameSim('Juan Pérez', 'PEREZ, juan'), 1);
  assert.ok(K.nameSim('Pancho López', 'Francisco Lopez') >= 0.95);
  assert.ok(K.nameSim('Juan Pérez', 'Juan Martín Pérez') > 0.9 && K.nameSim('Juan Pérez', 'Juan Martín Pérez') < 1);
  assert.ok(K.nameSim('Juan Pérez', 'Juan M. Pérez') > 0.9);
  assert.ok(K.nameSim('Gonzalo Gonzales', 'Gonzalo Gonzalez') > 0.9);
  // otra persona: otro apellido, o el mismo nombre en femenino
  assert.ok(K.nameSim('Juan Pérez', 'Juan Gómez') < 0.5);
  assert.ok(K.nameSim('Martín López', 'Martina López') < 0.5);
  assert.ok(K.nameSim('Julio Paz', 'Julia Paz') < 0.5);
  // un nombre solo dice poco
  assert.ok(K.nameSim('Juan', 'Juan Pérez') <= 0.5);
  assert.equal(K.nameSim('', 'Juan'), 0);
});

test('samePct: el nombre manda y la empresa, la ciudad o el rubro suman; nunca 100 sin teléfono ni mail', () => {
  const a = { name: 'Juan Pérez', company: 'Acme', city: 'Rosario' };
  assert.equal(K.samePct(a, { name: 'Juan Perez' }), 90);
  assert.ok(K.samePct(a, { name: 'Juan Perez', company: 'ACME', city: 'rosario' }) > 90 && K.samePct(a, { name: 'Juan Perez', company: 'ACME', city: 'rosario' }) < 100);
  const mid = K.samePct({ name: 'Juan Pérez' }, { name: 'Juan Martín Pérez' });
  assert.ok(mid >= K.SAME_MID && mid < K.SAME_HIGH);
  assert.ok(K.samePct(a, { name: 'Juan Martín Pérez', company: 'Acme' }) >= K.SAME_HIGH); // con la misma empresa ya es casi seguro
  assert.equal(K.samePct(a, { name: 'Juan Gómez', company: 'Acme', city: 'Rosario' }), 0);
});

test('bestSame: encuentra al más parecido sin comparar contra todos', () => {
  const mine = [{ id: 1, name: 'Francisco Ruiz' }, { id: 2, name: 'Ana Abre' }, { id: 3, name: 'Francisco Ruiz Díaz', company: 'Acme' }, { id: 4, name: 'Martina Sosa' }];
  const ni = K.nameIndex(mine);
  assert.equal(K.bestSame(ni, { name: 'Pancho Ruiz' }).item.id, 1);
  assert.equal(K.bestSame(ni, { name: 'Pancho Ruiz', company: 'Acme' }).item.id, 3);
  assert.equal(K.bestSame(ni, { name: 'Martín Sosa' }), null);
  assert.equal(K.bestSame(ni, { name: 'Zoe Nadie' }), null);
  assert.equal(K.bestSame(ni, { name: 'Ana Abre Gil' }, K.SAME_HIGH), null); // parecido, pero no casi seguro
});

test('findDuplicates con fuzzy: suma los de nombre parecido, con su % de certeza', () => {
  const cs = [{ id: 1, name: 'Juan Pérez' }, { id: 2, name: 'Juan M. Perez' }, { id: 3, name: 'Pancho Ruiz' }, { id: 4, name: 'Francisco Ruiz' }, { id: 5, name: 'Juan Gómez' }, { id: 6, name: 'juan perez' }];
  assert.deepEqual(K.findDuplicates(cs).map(([a, b]) => [a.id, b.id].sort().join('-')), ['1-6']);
  const pairs = K.findDuplicates(cs, null, { fuzzy: true }).map(([a, b, w]) => [[a.id, b.id].sort().join('-'), w]);
  assert.deepEqual(pairs.map((x) => x[0]).sort(), ['1-2', '1-6', '2-6', '3-4']);
  assert.equal(pairs.find((x) => x[0] === '1-6')[1], 'mismo nombre');
  assert.match(pairs.find((x) => x[0] === '3-4')[1], /^nombre parecido · \d+%$/);
  assert.match(K.findDuplicates(cs, [{ name: 'Fran Ruiz' }], { fuzzy: true })[0][2], /nombre parecido/);
});

test('betweenness: el puente entre dos grupos tiene el valor más alto', () => {
  const adj = new Map([[1, new Set([2, 3])], [2, new Set([1, 3])], [3, new Set([1, 2, 4])], [4, new Set([3, 5])], [5, new Set([4])]]);
  const bc = K.betweenness(adj);
  const top = [...bc.entries()].sort((a, b) => b[1] - a[1])[0][0];
  assert.ok(top === 3 || top === 4);
  assert.equal(bc.get(5), 0);
});

test('warmPath: prefiere ir por alguien cercano antes que contactar en frío', () => {
  const cs = [{ id: 1, closeness: 5 }, { id: 2, closeness: 1 }];
  const adj = new Map([[1, new Set([2])], [2, new Set([1])]]);
  assert.deepEqual(K.warmPath(cs, adj, 2).path, [0, 1, 2]); // 1+2=3 < 6-1=5
  assert.equal(K.warmPath(cs, new Map([[1, new Set()], [2, new Set()]]), 2).path.length, 2);
  assert.equal(K.warmPath([{ id: 1 }], new Map([[1, new Set()]]), 9), null);
});

test('parseVcf decodifica quoted-printable (vCard 2.1 de Android), con líneas partidas', () => {
  const v = 'BEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:P=C3=A9rez;Jos=C3=A9;;;\r\nFN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Jos=C3=A9 P=C3=A9rez Mart=C3=\r\n=ADnez\r\nTEL;CELL:+5491100001111\r\nEND:VCARD';
  const [c] = K.parseVcf(v);
  assert.equal(c.name, 'José Pérez Martínez');
  assert.equal(c.methods[0].value, '+5491100001111');
});

test('parseCsv ignora columnas que no son datos de contacto y lee fechas de Outlook', () => {
  const o = K.parseCsv('First Name,Last Name,E-mail Address,E-mail Type,E-mail Display Name,Mobile Phone,Business Fax,Birthday\nDiego,Paz,d@p.com,SMTP,Diego Paz (d@p.com),11 2222 3333,4444,4/12/1985\nAna,Q,,,,,,0/0/00\n');
  assert.deepEqual(o[0].methods.map((m) => m.value), ['11 2222 3333', 'd@p.com']);
  assert.equal(o[0].birthday, '1985-04-12'); // M/D/AAAA
  assert.equal(o[1].birthday, '');
  assert.deepEqual(K.parseCsv('First Name,Phonetic First Name,Phone 1 - Value\nAna,ana,11 1\n')[0].methods, [{ type: 'phone', value: '11 1' }]);
});

test('quad: curva hacia el centro, más curva cuanto más lejos', () => {
  const near = K.quad(0, 0, 10, 0, 5, 100), far = K.quad(0, 0, 300, 0, 150, 100);
  assert.match(near.d, /^M0 0 Q5 [\d.]+ 10 0$/);
  assert.ok(far.my > near.my); // se dobla más
  assert.ok(far.my <= 0.55 * 100 / 2 + 0.01); // tope del factor
});

test('relaxPolar: separa nodos que se pisan sin sacarlos de su sector ni alejarlos de su anillo', () => {
  // cinco nodos grandes en el mismo anillo de un sector angosto, más uno de otro anillo encima
  const a1 = 0, a2 = 0.8; const nodes = [];
  for (let i = 0; i < 5; i++) nodes.push({ id: i, a: 0.4, r: 78, size: 9, a1, a2 });
  nodes.push({ id: 9, a: 0.4, r: 90, size: 6, a1, a2 });
  const pos = K.relaxPolar(nodes, 200, 200, { gap: 2, slack: 20, minR: 18 });
  const P = nodes.map((n) => ({ ...n, p: pos.get(n.id) }));
  P.forEach((x, i) => P.slice(i + 1).forEach((y) => assert.ok(Math.hypot(x.p[0] - y.p[0], x.p[1] - y.p[1]) >= x.size + y.size + 2 - 0.5, `${x.id} y ${y.id} se pisan`)));
  P.forEach((x) => {
    const r = Math.hypot(x.p[0] - 200, x.p[1] - 200), a = Math.atan2(x.p[1] - 200, x.p[0] - 200);
    assert.ok(Math.abs(r - x.r) <= 20.01 && a >= a1 - 1e-6 && a <= a2 + 1e-6);
  });
  // si no se pisan, no se mueven
  const calm = K.relaxPolar([{ id: 1, a: 0, r: 100, size: 5 }, { id: 2, a: Math.PI, r: 100, size: 5 }], 0, 0);
  assert.deepEqual(calm.get(1), [100, 0]);
});

test('quad.at: punto sobre la curva', () => {
  const q = K.quad(0, 0, 100, 0, 50, 100);
  assert.deepEqual(q.at(0), [0, 0]); assert.deepEqual(q.at(1), [100, 0]); assert.deepEqual(q.at(0.5), [q.mx, q.my]);
});

test('placeLabels: ninguna etiqueta se pisa con otra ni con un nodo', () => {
  const items = [];
  for (let i = 0; i < 40; i++) items.push({ id: i, x: 40 + (i % 8) * 22, y: 40 + Math.floor(i / 8) * 22, r: 6, text: 'Nombre' + i, size: 8.5, force: i === 0 });
  const out = K.placeLabels(items, [0, 0, 300, 300]);
  const boxes = [...out.values()].map((v) => v.box);
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => assert.ok(!(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h))));
  assert.ok(out.has(0)); // las obligatorias siempre aparecen
  assert.ok(out.size < items.length); // las que no entran se ocultan
});

test('bubbleRing reparte burbujas alrededor y las achica si no entran', () => {
  const P = K.bubbleRing([30, 30, 30, 30], 200, 200, 150);
  assert.equal(P.length, 4); assert.equal(P[0].r, 30);
  P.forEach((p) => assert.ok(Math.abs(Math.hypot(p.x - 200, p.y - 200) - 150) < 0.5));
  const tight = K.bubbleRing(Array(30).fill(40), 200, 200, 100);
  assert.ok(tight[0].r < 40);
});

test('cumulative cuenta contactos acumulados por mes', () => {
  assert.deepEqual(K.cumulative(['2025-01-10', '2025-03-01', '2025-03-20'], ['2025-01', '2025-02', '2025-03']), [1, 1, 3]);
});

test('candidatePairs: solo pares que comparten algo, sin repetir', () => {
  const S = (...x) => new Set(x);
  const items = [
    { id: 1, o: S('inver'), s: S(), i: S('padel') },
    { id: 2, o: S(), s: S('inver'), i: S() },
    { id: 3, o: S(), s: S(), i: S('padel') },
    { id: 4, o: S('cocin'), s: S(), i: S() },
  ];
  assert.deepEqual(K.candidatePairs(items).map((p) => p.join('-')).sort(), ['1-2', '1-3']);
});

test('candidatePairs escala: 2.000 contactos sin comparar todos contra todos', () => {
  const S = (...x) => new Set(x); const items = [];
  for (let i = 0; i < 2000; i++) items.push({ id: i + 1, o: S('t' + (i % 50)), s: S('t' + ((i + 7) % 50)), i: S() });
  const t0 = Date.now(); const pairs = K.candidatePairs(items);
  assert.ok(pairs.length < 2000 * 1999 / 2 / 10);
  assert.ok(Date.now() - t0 < 2000);
});

test('tokens no mezcla palabras distintas que empiezan igual', () => {
  const none = (a, b) => assert.deepEqual(K.overlap(K.tokens(a), K.tokens(b)), [], `${a} vs ${b}`);
  none('local comercial', 'le gusta comer bien');
  none('construcción', 'constante');
  none('marketing digital', 'mercado');
  none('busca socio para un proyecto de negocios', 'proyectos y negocios'); // palabras generales no cuentan
});

test('matchPair: lo que uno ofrece y el otro busca alcanza; una coincidencia floja sola no', () => {
  const tk = (o = '', s = '', i = '') => ({ o: K.tokens(o), s: K.tokens(s), i: K.tokens(i) });
  const people = [tk('local comercial en Núñez', 'socio gastronómico', 'vinos'), tk('cocina japonesa', 'local para restaurante', 'pádel'), tk('pediatría', '', 'pádel'), tk('', '', 'pádel vinos naturales'), tk('software', 'clientes', 'pádel'), tk('marketing', '', 'viajes')];
  const w = K.tokenWeights(people);
  assert.equal(K.matchPair(people[0], people[1], w).ok, true); // ofrece local ↔ busca local
  assert.equal(K.matchPair(people[2], people[4], w).ok, false); // solo comparten pádel (lo tiene media red)
  assert.equal(K.matchPair(people[0], people[3], w, 'normal').ok, false); // un solo interés en común
  assert.equal(K.matchPair(people[0], people[3], w, 'amplia').ok, true); // en "amplia" sí
  assert.equal(K.matchPair(people[5], people[1], w).ok, false); // nada que ver
});

test('buscar clientes no cruza con ofrecer atención al cliente', () => {
  const tk = (o = '', s = '', i = '') => { const O = K.phraseTokens(o), S = K.phraseTokens(s), I = K.phraseTokens(i); return { o: O.all, oh: O.head, s: S.all, sh: S.head, i: I.all, ih: I.head }; };
  const seeker = tk('software de gestión', 'clientes para su empresa');
  const w = (people) => K.tokenWeights(people);
  for (const offer of ['atención al cliente en un restaurante', 'Atención al público', 'servicio al cliente', 'soporte a clientes', 'customer service', 'experiencia del cliente']) {
    const other = tk(offer); const people = [seeker, other, tk('marketing', '', 'viajes')];
    assert.equal(K.overlap(other.o, seeker.s).length, 0, offer);
    assert.equal(K.matchPair(seeker, other, w(people), 'amplia').ok, false, offer);
    assert.equal(K.candidatePairs(people.map((x, id) => ({ id, ...x }))).some(([a, b]) => a === 0 && b === 1), false, offer);
  }
  // quien sí consigue clientes sigue cruzando, y dos que hacen atención al cliente se siguen encontrando
  assert.deepEqual(K.overlap(tk('consigo clientes para pymes').o, seeker.s), ['client']);
  assert.deepEqual([...K.tokens('atención al cliente')], [...K.tokens('customer service')]);
});

test('tokenWeights: lo que tiene casi todos pesa poco, lo raro pesa más', () => {
  const tk = (i) => ({ o: new Set(), s: new Set(), i: K.tokens(i) });
  const w = K.tokenWeights([tk('pádel'), tk('pádel'), tk('pádel'), tk('pádel ajedrez'), tk('pádel')]);
  assert.ok(w('ajedr') > w('padel'));
});

test('matchPair: coincidir en un adjetivo ("comercial") no alcanza; en la palabra principal sí', () => {
  const tk = (o = '', s = '', i = '') => { const O = K.phraseTokens(o), S2 = K.phraseTokens(s), I = K.phraseTokens(i); return { o: O.all, oh: O.head, s: S2.all, sh: S2.head, i: I.all, ih: I.head }; };
  const red = [tk('arquitectura comercial'), tk('desarrollo de software', 'socio comercial'), tk('locales comerciales'), tk('cocina', 'local comercial'), tk('seguros'), tk('marketing')];
  const w = K.tokenWeights(red);
  assert.equal(K.matchPair(red[0], red[1], w).ok, false); // socio comercial ↔ arquitectura comercial
  assert.equal(K.matchPair(red[2], red[3], w).ok, true); // locales comerciales ↔ busca local comercial
  assert.deepEqual([...K.phraseTokens('pastelería y eventos, local comercial').head], ['pastel', 'event', 'local']);
});

test('learnedWeights: descartar baja el peso de esas palabras, lo que dio fruto lo sube', () => {
  const f = K.learnedWeights([
    { status: 'descartada', why: 'sin-sentido', tokens: ['vino'] }, { status: 'descartada', why: 'sin-sentido', tokens: ['vino', 'padel'] },
    { status: 'descartada', why: 'miedo', tokens: ['inmobil'] }, { status: 'dio_fruto', tokens: ['padel'] }, { status: 'hecha', tokens: ['x'] },
  ]);
  assert.ok(f('vino') < 0.75 && f('vino') > 0.4, 'dos descartes bajan, sin hundir: ' + f('vino'));
  assert.ok(f('padel') > f('vino'), 'un fruto compensa un descarte compartido');
  assert.equal(f('inmobil'), 1); assert.equal(f('x'), 1); assert.equal(f('otra'), 1);
  const low = K.learnedWeights(Array.from({ length: 30 }, () => ({ status: 'descartada', why: 'sin-sentido', tokens: ['a'] })));
  assert.ok(low('a') >= 0.2 && low('a') < 0.3);
  const high = K.learnedWeights(Array.from({ length: 30 }, () => ({ status: 'dio_fruto', tokens: ['a'] })));
  assert.ok(high('a') <= 1.5 && high('a') > 1.4);
});

test('buildVcard arma una tarjeta sin notas y escapa caracteres especiales', () => {
  const v = K.buildVcard({ name: 'Ana María López', notes: 'secreto', rubros: [{ name: 'Vinos, gastro', role: 'dueña' }], methods: [{ type: 'whatsapp', value: '+54 9 11 5555 5555' }, { type: 'email', value: 'ana@x.com' }, { type: 'instagram', value: '@ana' }] });
  assert.match(v, /^BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ana María López\r\nN:López;Ana María;;;\r\n/);
  assert.match(v, /ORG:Vinos\\, gastro\r\n/); assert.match(v, /TEL;TYPE=CELL:\+54 9 11 5555 5555/); assert.match(v, /EMAIL;TYPE=INTERNET:ana@x.com/);
  assert.match(v, /URL:https:\/\/instagram.com\/ana/); assert.ok(!v.includes('secreto')); assert.ok(v.endsWith('END:VCARD\r\n'));
});

test('matchTokens junta las palabras que hicieron coincidir a dos personas', () => {
  assert.deepEqual(K.matchTokens({ ab: ['a'], ba: [], ai: ['b', 'a'], bi: [], shared: ['c'] }), ['a', 'b', 'c']);
});

test('placeOf y samePlace: ciudad y país sin acentos ni mayúsculas', () => {
  assert.equal(K.placeOf({ city: ' Madrid ', country: 'España' }), 'Madrid, España');
  assert.equal(K.placeOf({ country: 'Uruguay' }), 'Uruguay'); assert.equal(K.placeOf({}), '');
  assert.equal(K.samePlace({ city: 'Bogotá', country: 'Colombia' }, { city: 'bogota', country: 'colombia' }), 'city');
  assert.equal(K.samePlace({ city: 'Córdoba', country: 'Argentina' }, { city: 'Córdoba', country: 'España' }), ''); // misma ciudad, distinto país: no cuenta
  assert.equal(K.samePlace({ city: 'Rosario', country: 'Argentina' }, { city: 'Mendoza', country: 'argentina' }), 'country');
  assert.equal(K.samePlace({ city: 'Lima' }, { city: 'lima', country: 'Perú' }), 'city');
  assert.equal(K.samePlace({}, {}), '');
});

test('importar: ciudad y país desde vCard (ADR) y CSV de Google u Outlook', () => {
  const v = K.parseVcf('BEGIN:VCARD\nFN:Ana\nADR;TYPE=HOME:;;Calle 1;Montevideo;;11000;Uruguay\nEND:VCARD');
  assert.equal(v[0].city, 'Montevideo'); assert.equal(v[0].country, 'Uruguay');
  const g = K.parseCsv('Name,Address 1 - City,Address 1 - Country\nBeto,Lima,Perú');
  assert.equal(g[0].city, 'Lima'); assert.equal(g[0].country, 'Perú');
  const o = K.parseCsv('First Name,Home City,Home Country/Region\nCaro,Madrid,España');
  assert.equal(o[0].city, 'Madrid'); assert.equal(o[0].country, 'España');
  assert.match(K.buildVcard({ name: 'Ana', city: 'Montevideo', country: 'Uruguay' }), /ADR:;;;Montevideo;;;Uruguay/);
});

test('whoDoes: quién hace algo, afines, quién lo busca y quién te lo presenta', () => {
  const cs = [
    { id: 1, name: 'Ana', closeness: 4, rubros: [{ name: 'Legal', role: 'abogada' }], canHelp: 'contratos, sociedades', city: 'Madrid', country: 'España' },
    { id: 2, name: 'Beto', closeness: 2, rubros: [{ name: 'Legal', role: 'escribano' }] },
    { id: 3, name: 'Caro', closeness: 3, canHelp: 'diseño UX', interests: 'derecho del consumidor' },
    { id: 4, name: 'Dani', closeness: 4, seeks: 'un abogado para la sociedad' },
    { id: 5, name: 'Eli', closeness: 5, rubros: [{ name: 'Tecnología' }] },
    { id: 6, name: 'Fer', closeness: 3, canHelp: 'estudio jurídico propio, derecho laboral', city: 'Buenos Aires' },
  ];
  const relations = [{ a: 5, b: 2 }, { a: 5, b: 6 }, { a: 1, b: 6 }];
  const places = ['Madrid', 'España', 'Buenos Aires'];
  const r = K.whoDoes('¿Qué contactos tengo que sean abogados o algo afín?', cs, { relations, places });
  assert.deepEqual(r.terms, ['abogad']); // el relleno de la pregunta no cuenta
  assert.equal(r.hace[0].id, 1);
  assert.deepEqual(r.hace[0].hits, [{ f: 'rubro', text: 'Legal · abogada' }]);
  assert.ok(r.hace.some((x) => x.id === 6), 'sinónimo: "jurídico" cuenta como abogado');
  assert.deepEqual(r.afines.map((x) => x.id), [3], 'le interesa el derecho: afín, no lo hace');
  assert.deepEqual(r.seekers.map((x) => x.id), [4]);
  assert.equal(r.hace.find((x) => x.id === 2).via, 5, 'a Beto lo conocés poco: te lo presenta Eli');
  assert.deepEqual(r.connectors[0], { id: 5, ids: [6, 2], score: 2.5 });
  assert.ok(!r.hace.concat(r.afines).some((x) => x.id === 5 || x.id === 4));

  const m = K.whoDoes('abogados en Madrid', cs, { relations, places });
  assert.equal(m.place, 'Madrid'); assert.deepEqual(m.hace.map((x) => x.id), [1]);
  assert.deepEqual(m.connectors.map((x) => x.id), [6], 'Fer no está en Madrid pero conoce a Ana');
  const miss = K.whoDoes('abogados en Buenos Aires', cs.filter((c) => c.id !== 6), { places });
  assert.ok(miss.placeMiss && miss.hace.length, 'nadie en el lugar: muestra de otros lados y avisa');

  assert.deepEqual(K.whoDoes('quién hace UX', cs).hace.map((x) => x.id), [3], 'siglas cortas como palabra entera');
  assert.equal(K.whoDoes('¿quién?', cs).hace.length, 0);
});

test('whoDoes: mismo rubro que quien lo hace cuenta como afín', () => {
  const cs = [
    { id: 1, name: 'Pau', rubros: [{ name: 'Estudio Ríos', role: 'contadora' }] },
    { id: 2, name: 'Leo', rubros: [{ name: 'Estudio Ríos', role: 'administrativo' }] },
    { id: 3, name: 'Mia', rubros: [{ name: 'Gastronomía' }] },
  ];
  const r = K.whoDoes('contadores', cs);
  assert.deepEqual(r.hace.map((x) => x.id), [1]);
  assert.deepEqual(r.afines.map((x) => [x.id, x.like]), [[2, 1]]);
  assert.ok(K.whoDoes('alguien de impuestos', cs).hace.some((x) => x.id === 1), 'impuestos ↔ contador');
});

test('voiceContact: lo dictado se convierte en un contacto listo para guardar', () => {
  const c = K.voiceContact({ name: ' Juan Pérez ', rubros: [{ name: 'Legal', role: 'abogado' }, { name: '' }], methods: [{ type: 'whatsapp', value: '+54 9 11 5555 1234' }, { type: 'email', value: 'j@e.com' }, { type: 'fax', value: '1' }, { type: 'phone', value: '' }], birthday: '3/4', closeness: 9, introducedById: '7', metAt: 'ayer', canHelp: 'sociedades' }, '2026-11-09');
  assert.equal(c.name, 'Juan Pérez'); assert.deepEqual(c.rubros, [{ name: 'Legal', role: 'abogado' }]);
  assert.equal(c.methods.length, 2); assert.equal(c.phone, '+54 9 11 5555 1234'); assert.equal(c.email, 'j@e.com');
  assert.equal(c.birthday, '--04-03'); assert.equal(c.closeness, 5); assert.equal(c.introducedBy, 7); assert.equal(c.metAt, '2026-11-09');
  assert.equal(K.voiceContact({ name: 'X', birthday: 'cualquiera' }, '2026-11-09').birthday, '');
});

test('mergeVoice: suma lo dictado a un contacto existente sin pisar nada', () => {
  const old = { id: 3, name: 'Beto', canHelp: 'local comercial', city: 'Córdoba', rubros: [{ name: 'Inmobiliaria' }], methods: [{ type: 'whatsapp', value: '+54 9 11 5555 0002' }], notes: 'viejo' };
  const m = K.mergeVoice(old, { canHelp: 'alquileres', city: 'Rosario', rubros: [{ name: 'inmobiliaria', role: 'dueño' }, { name: 'Gastronomía', role: '' }], methods: [{ type: 'whatsapp', value: '011 5555 0002' }, { type: 'email', value: 'b@l.com' }], notes: 'nuevo', introducedBy: 9 });
  assert.equal(m.id, 3); assert.equal(m.canHelp, 'local comercial, alquileres'); assert.equal(m.city, 'Córdoba');
  assert.deepEqual(m.rubros.map((r) => r.name), ['Inmobiliaria', 'Gastronomía']);
  assert.equal(m.methods.length, 2, 'el mismo WhatsApp no se repite'); assert.equal(m.email, 'b@l.com');
  assert.equal(m.notes, 'viejo\nnuevo'); assert.equal(m.introducedBy, 9);
  assert.equal(K.mergeVoice({ ...old, canHelp: 'Alquileres' }, { canHelp: 'alquileres' }).canHelp, 'Alquileres');
});

test('communities: encuentra los círculos reales y deja aparte a los sin vínculos', () => {
  // dos triángulos unidos por un solo puente, y uno suelto
  const ids = [1, 2, 3, 4, 5, 6, 7];
  const edges = [[1, 2], [2, 3], [1, 3], [4, 5], [5, 6], [4, 6], [3, 4]];
  const m = K.communities(ids, edges);
  assert.equal(m.get(1), m.get(2)); assert.equal(m.get(2), m.get(3));
  assert.equal(m.get(4), m.get(5)); assert.equal(m.get(5), m.get(6));
  assert.notEqual(m.get(1), m.get(4));
  assert.equal(m.get(7), -1);
  assert.deepEqual([...K.communities(ids, edges)], [...m]); // determinista
  assert.ok([...K.communities([1, 2], [])].every(([, g]) => g === -1));
});

test('forceStep: nadie se pisa y el resultado es siempre el mismo', () => {
  const mk = () => Array.from({ length: 20 }, (_, i) => ({ x: 180 + (i % 3), y: 200 + (i % 2), r: 8, cx: 180, cy: 200 }));
  const E = Array.from({ length: 19 }, (_, i) => ({ s: i, t: i + 1 }));
  const a = K.forceStep(mk(), E, 200), b = K.forceStep(mk(), E, 200);
  assert.deepEqual(a.map((n) => [n.x, n.y]), b.map((n) => [n.x, n.y]));
  a.forEach((p, i) => a.slice(i + 1).forEach((q) => assert.ok(Math.hypot(p.x - q.x, p.y - q.y) >= 16 + 4 - 0.6)));
  // un nodo fijo no se mueve
  const f = mk(); f[0].fixed = true; f[0].x = 10; f[0].y = 10; K.forceStep(f, E, 50); assert.deepEqual([f[0].x, f[0].y], [10, 10]);
});

test('hull: envolvente convexa', () => {
  const h = K.hull([[0, 0], [10, 0], [10, 10], [0, 10], [5, 5], [5, 0]]);
  assert.equal(h.length, 4); assert.ok(!h.some(([x, y]) => x === 5 && y === 5));
  assert.equal(K.hull([[1, 1], [2, 2]]).length, 2);
});

test('likelyPairs: sugiere a quién preguntar si se conocen, sin repetir lo cargado ni lo descartado', () => {
  const contacts = [1, 2, 3, 4, 5, 6].map((id) => ({ id, rubros: [{ name: id < 4 ? 'Finanzas' : 'Salud' }] }));
  contacts[4].introducedBy = 1; contacts[5].introducedBy = 1; // 5 y 6 los presentó 1
  const relations = [[1, 3], [2, 3], [1, 4], [2, 4]].map(([a, b]) => ({ a, b })); // 1 y 2 tienen 2 amigos en común
  const out = K.likelyPairs({ contacts, relations, interactions: [{ contactIds: [3, 4] }] });
  const k = (p) => p.a + '-' + p.b;
  assert.ok(out.some((p) => k(p) === '1-2' && p.why[0] === '2 amigos en común'));
  assert.ok(out.some((p) => k(p) === '5-6' && p.why.includes('los presentó la misma persona')));
  assert.ok(out.some((p) => k(p) === '3-4' && p.why.includes('los viste juntos')));
  assert.ok(!out.some((p) => k(p) === '1-3')); // ya cargado
  assert.ok(!K.likelyPairs({ contacts, relations, no: ['1-2'] }).some((p) => k(p) === '1-2'));
});

test('chatParticipants: saca quién habla en un grupo de WhatsApp (iOS y Android), sin el sistema', () => {
  const ios = '[12/3/24, 10:15:22] Ana Gómez: hola\n[12/3/24, 10:16:01] Beto: qué tal\nsigue el mensaje\n[12/3/24, 10:17:00] Ana Gómez: dale\n‎[12/3/24, 10:18:00] Beto: ‎imagen omitida';
  assert.deepEqual(K.chatParticipants(ios), ['Ana Gómez', 'Beto']);
  const and = '12/3/24 10:15 - Los mensajes están cifrados de extremo a extremo.\n12/3/24 10:16 - Caro: buenas\n12/03/2024 10:17 - +54 9 11 5555-0001: hola';
  assert.deepEqual(K.chatParticipants(and), ['Caro', '+54 9 11 5555-0001']);
});

test('matchNames: nombre completo, nombre + inicial, nombre único o teléfono', () => {
  const cs = [{ id: 1, name: 'Ana Gómez' }, { id: 2, name: 'Beto Ruiz' }, { id: 3, name: 'Beto Paz', methods: [{ type: 'whatsapp', value: '+54 9 11 5555 0001' }] }, { id: 4, name: 'Caro' }];
  const m = K.matchNames(['ana gomez', 'Beto R', 'Beto', 'Caro', '+54 9 11 5555-0001', 'Nadie'], cs);
  assert.deepEqual(m.map((x) => x.id), [1, 2, null, 4, 3, null]);
});

test('linkCost: vínculo fuerte cuesta menos, débil y viejo cuesta más', () => {
  assert.equal(K.linkCost({}), 2); assert.ok(K.linkCost({ strength: 3 }) < 2); assert.ok(K.linkCost({ strength: 1 }) > 2);
  assert.ok(K.linkCost({ date: '2018-01-01' }, '2026-01-01') > K.linkCost({ date: '2025-06-01' }, '2026-01-01'));
  // el camino más cálido prefiere el vínculo fuerte
  const contacts = [{ id: 1, closeness: 4 }, { id: 2, closeness: 4 }, { id: 3, closeness: 1 }];
  const adj = new Map([[1, new Set([3])], [2, new Set([3])], [3, new Set([1, 2])]]);
  const w = (a, b) => (a + b === 5 ? 1.2 : 3.2); // 2-3 fuerte, 1-3 débil
  assert.deepEqual(K.warmPath(contacts, adj, 3, w).path, [0, 2, 3]);
});

test('vigencia del vínculo: por días desde el último encuentro, con el ritmo de la persona', () => {
  const T = '2026-11-11';
  assert.equal(K.vigencia({ closeness: 4 }, { today: T, last: '2026-09-01' }).link, 'vigente'); // 71 días
  assert.equal(K.vigencia({ closeness: 4 }, { today: T, last: '2026-06-01' }).link, 'tibia'); // 163 días, ritmo de 30
  assert.equal(K.vigencia({ closeness: 1 }, { today: T, last: '2026-06-01' }).link, 'vigente'); // ritmo anual: 163 días está bien
  assert.equal(K.vigencia({ closeness: 1 }, { today: T, last: '2026-03-01' }).link, 'tibia'); // más de 6 meses, aunque su ritmo sea anual
  assert.equal(K.vigencia({ closeness: 5 }, { today: T, last: '2025-01-01' }).link, 'vieja');
  assert.equal(K.vigencia({ closeness: 4, cadence: 365 }, { today: T, last: '2026-06-01', cadence: 365 }).link, 'vigente');
  // sin encuentros: conocerse hace poco cuenta; si no, no se sabe
  assert.equal(K.vigencia({ metAt: '2026-10-20' }, { today: T }).link, 'vigente');
  assert.equal(K.vigencia({ createdAt: '2026-10-20T10:00:00Z' }, { today: T }).link, 'vigente');
  assert.equal(K.vigencia({ createdAt: '2023-01-01' }, { today: T }).link, 'sin_registro');
  assert.equal(K.vigencia({}, { today: T, last: 'cualquier cosa' }).link, 'sin_registro');
});

test('vigencia de los datos: lo que busca envejece rápido, el perfil lento', () => {
  const T = '2026-11-11';
  const v = K.vigencia({ seeks: 'socio', seeksAt: '2026-03-01', createdAt: '2024-01-01' }, { today: T, last: '2026-10-01' });
  assert.equal(v.seeks, 'vieja'); assert.equal(v.profile, 'vigente'); assert.equal(v.data, 'vieja'); // el encuentro refresca el perfil, no lo que busca
  assert.equal(K.vigencia({ seeks: 'socio', seeksAt: '2026-03-01', reviewedAt: '2026-10-15' }, { today: T }).seeks, 'vigente'); // el repaso lo confirma
  assert.equal(K.vigencia({ seeks: 'socio', seeksAt: '2026-06-01' }, { today: T }).seeks, 'tibia');
  assert.equal(K.vigencia({ seeks: '  ' }, { today: T }).seeks, null);
  assert.equal(K.vigencia({ createdAt: '2025-06-01' }, { today: T }).profile, 'tibia');
  assert.equal(K.vigencia({ createdAt: '2022-01-01' }, { today: T }).profile, 'vieja');
  assert.deepEqual(K.vigenciaNotes(K.vigencia({ seeks: 'x', createdAt: '2022-01-01' }, { today: T })), ['lo que busca puede ya no estar vigente', 'su perfil puede estar desactualizado']);
  assert.deepEqual(K.vigenciaNotes(K.vigencia({ seeks: 'x', seeksAt: '2026-11-01' }, { today: T })), []);
});

test('warmPath con vigencia: entre dos igual de cercanos, prefiere al que viste hace poco', () => {
  const contacts = [{ id: 1, closeness: 4 }, { id: 2, closeness: 4 }, { id: 3, closeness: 1 }];
  const adj = new Map([[1, new Set([3])], [2, new Set([3])], [3, new Set([1, 2])]]);
  const last = { 1: '2024-01-01', 2: '2026-10-01' };
  const me = (c) => K.vigenciaCost(K.vigencia(c, { today: '2026-11-11', last: last[c.id] }));
  assert.deepEqual(K.warmPath(contacts, adj, 3, null, me).path, [0, 2, 3]);
  last[1] = '2026-11-01'; last[2] = '2024-01-01';
  assert.deepEqual(K.warmPath(contacts, adj, 3, null, me).path, [0, 1, 3]);
  assert.equal(K.vigenciaCost('vigente'), 0); assert.ok(K.vigenciaCost('vieja') > K.vigenciaCost('tibia')); assert.equal(K.vigenciaCost(undefined), K.vigenciaCost('sin_registro'));
});

test('staleSeeks: cercanos con una búsqueda sin revisar hace 90 días', () => {
  const cs = [{ id: 1, closeness: 4, seeks: 'local', seeksAt: '2025-01-01' }, { id: 2, closeness: 4, seeks: 'socio', seeksAt: '2025-12-20' }, { id: 3, closeness: 2, seeks: 'x', seeksAt: '2024-01-01' }, { id: 4, closeness: 5, seeks: '' }];
  assert.deepEqual(K.staleSeeks(cs, '2026-01-10').map((c) => c.id), [1]);
});

test('outcomeBoost: los cruces de rubros que funcionaron suben, los que no, bajan', () => {
  const g = (id) => ({ 1: 'A', 2: 'B', 3: 'A', 4: 'B', 5: 'C', 6: 'D' })[id];
  const ok = [1, 2, 3, 4].map(() => ({ a: 1, b: 2, status: 'dio_fruto' })); const bad = [1, 2, 3, 4].map(() => ({ a: 5, b: 6, status: 'descartada', why: 'sin-sentido' }));
  const f = K.outcomeBoost([...ok, ...bad, { a: 3, b: 4, status: 'consultando' }], g);
  assert.ok(f('B', 'A') > 1.2); assert.ok(f('C', 'D') < 0.8); assert.equal(f('A', 'C'), 1);
});

test('likelyPairs: usa el motivo de cada encuentro (mail, reunión)', () => {
  const contacts = [{ id: 1 }, { id: 2 }];
  const out = K.likelyPairs({ contacts, interactions: [{ contactIds: [1, 2], why: 'estaban en el mismo mail', pts: 2 }] });
  assert.deepEqual(out[0].why, ['estaban en el mismo mail']);
});

test('chatSummary: fechas del chat (d/m o m/d), quién habla y cuándo fue el último mensaje', () => {
  const ar = '[3/11/25, 10:00:00] Diego Paz: hola\n[5/11/25, 09:00:00] Yo: qué tal\n[12/11/25, 18:30:00] Diego Paz: dale, nos vemos\nsigue';
  const s = K.chatSummary(ar);
  assert.equal(s.last, '2025-11-12'); assert.equal(s.first, '2025-11-03'); assert.equal(s.count, 3);
  assert.deepEqual(s.people.map((p) => [p.name, p.count, p.last]), [['Diego Paz', 2, '2025-11-12'], ['Yo', 1, '2025-11-05']]);
  const us = '3/25/24, 10:00 - Ana: hi\n4/2/24, 10:00 - Ana: bye';
  assert.equal(K.chatSummary(us).last, '2024-04-02');
  assert.equal(K.chatSummary('2024-01-05, 10:00 - Bo: x').last, '2024-01-05');
});

test('empresas: ¿Quién hace…? encuentra a quien está o estuvo en una empresa; la vCard la importa', () => {
  const cs = [{ id: 1, name: 'Ana', company: 'Mercado Libre' }, { id: 2, name: 'Beto', pastCompanies: 'Globant, Mercado Libre' }, { id: 3, name: 'Caro', rubros: [{ name: 'Legal' }] }];
  const r = K.whoDoes('mercado libre', cs);
  assert.deepEqual(r.hace.map((x) => x.id).sort(), [1, 2]); assert.equal(r.hace[0].hits[0].f, 'empresa');
  assert.equal(K.parseVcf('BEGIN:VCARD\nFN:Ana\nORG:Bodega Sur;Ventas\nEND:VCARD')[0].company, 'Bodega Sur');
  const m = K.mergeVoice({ name: 'Ana', company: 'Globant' }, { company: 'Mercado Libre' });
  assert.equal(m.company, 'Mercado Libre'); assert.equal(m.pastCompanies, 'Globant');
});

test('ledger: lo que mueve tu red por trimestre y quién te abrió puertas', () => {
  const contacts = [{ id: 1, metAt: '2025-01-10' }, { id: 2, metAt: '2025-11-02', introducedBy: 1 }, { id: 3, metAt: '2025-11-05', introducedBy: 1 }, { id: 4, metAt: '2025-08-01' }];
  const intros = [{ a: 2, b: 4, status: 'dio_fruto', date: '2025-11-06', fruitAt: '2025-11-20' }, { a: 3, b: 4, status: 'hecha', date: '2025-08-03' }, { a: 3, b: 4, status: 'descartada', date: '2025-11-07' }];
  const favors = [{ contactId: 4, dir: 'recibi', date: '2025-09-01' }, { contactId: 4, dir: 'di', date: '2025-11-01' }];
  const requests = [{ status: 'resuelto', resolvedBy: 4, date: '2025-10-15' }];
  const L = K.ledger({ intros, favors, requests, contacts }, '2025-11-30');
  assert.deepEqual(L.quarters.map((q) => q.key), ['2025-T1', '2025-T2', '2025-T3', '2025-T4']);
  const t4 = L.quarters[3], t3 = L.quarters[2];
  assert.deepEqual([t4.intros, t4.fruits, t4.given, t4.solved, t4.met, t4.referred], [1, 1, 1, 1, 2, 2]);
  assert.deepEqual([t3.intros, t3.received, t3.met], [1, 1, 1]);
  assert.deepEqual(L.openers.map((o) => [o.id, o.brought, o.fruits]), [[1, 2, 1], [4, 0, 0]]);
});

test('peerMatches: busca en la red de un socio por empresa, rubro, rol u oferta', () => {
  const people = [{ n: 'Ana', co: 'Mercado Libre', r: 'Tecnología', cl: 3 }, { n: 'Beto', r: 'Legal', ro: 'abogado laboral', cl: 5 }, { n: 'Caro', o: 'contactos en Mercado Libre', cl: 2 }];
  assert.deepEqual(K.peerMatches(people, 'mercado libre').map((p) => p.n), ['Ana', 'Caro']);
  assert.deepEqual(K.peerMatches(people, 'abogado').map((p) => p.n), ['Beto']);
  assert.deepEqual(K.peerMatches(people, ''), []);
});

test('ritmo: el de la persona, el de su cercanía o el que elegiste para esa cercanía', () => {
  assert.equal(K.cadenceOf({ closeness: 4 }), 30);
  assert.equal(K.cadenceOf({ closeness: 4, cadence: 90 }), 90);
  assert.equal(K.cadenceOf({ closeness: 4 }, { 4: 21 }), 21);
  assert.equal(K.cadenceOf({ closeness: 4, cadence: 90 }, { 4: 21 }), 90);
  assert.equal(K.cadenceOf({}), 120); // sin cercanía: conocido
  assert.equal(K.cadenceOf({ closeness: 3, cadence: 'x' }, { 3: -5 }), 60); // valores inválidos no cuentan
  assert.deepEqual(K.cadenceDefaults({ 1: 400, 9: 3, 2: 0 }), { 1: 400, 2: 120, 3: 60, 4: 30, 5: 14 });
});
test('ritmo: se lee en palabras', () => {
  assert.equal(K.cadenceLabel(30), 'una vez por mes');
  assert.equal(K.cadenceLabel(120), 'cada 4 meses');
  assert.equal(K.cadenceLabel(21), 'cada 3 semanas');
  assert.equal(K.cadenceLabel(45), 'cada 45 días');
  assert.equal(K.cadenceLabel(0), '');
});
test('ritmo sugerido: sale de cada cuánto se hablaron de verdad', () => {
  assert.equal(K.suggestCadence(['2026-01-01', '2026-02-01']), null); // con dos encuentros no alcanza
  assert.deepEqual(K.suggestCadence(['2026-01-01', '2026-02-10', '2026-03-25', '2026-05-01', '2026-05-01']), { median: 40, days: 30, count: 4 });
  assert.equal(K.suggestCadence(['2026-01-01', '2026-01-08', '2026-01-16', 'mal']).days, 7);
});

test('isSample: reconoce los contactos de ejemplo por su lista', () => {
  assert.equal(K.isSample({ tags: ['ejemplo'] }), true); assert.equal(K.isSample({ tags: ['cena', 'ejemplo'] }), true);
  assert.equal(K.isSample({ tags: ['cena'] }), false); assert.equal(K.isSample({}), false); assert.equal(K.isSample(null), false);
  const contacts = [{ id: 1, rubros: [{ name: 'A' }] }, { id: 2, rubros: [{ name: 'B' }], tags: ['ejemplo'] }];
  const real = contacts.filter((c) => !K.isSample(c));
  assert.deepEqual(K.collectiveCounts([{ a: 1, b: 2, type: 'negocio', status: 'dio_fruto' }], real), {}, 'una intro con un contacto de ejemplo no suma a las cuentas colectivas');
});

test('closenessSuggestions: sube a quien claramente conocés más, nunca baja ni propone íntimo', () => {
  const T = '2026-11-12';
  const cs = [
    { id: 1, name: 'Ana Mails', closeness: 2 }, // mails en 5 meses + 2 reuniones recientes → cercana
    { id: 2, name: 'Beto Dos', closeness: 2 }, // 2 encuentros → colega
    { id: 3, name: 'Caro Una', closeness: 2 }, // 1 mail suelto → nada
    { id: 4, name: 'Dani Ya', closeness: 4 }, // ya cercano → nada
    { id: 5, name: 'Eli Revisada', closeness: 2, closenessAt: '2026-10-01' }, // revisada hace poco → nada
    { id: 6, name: 'Fede Viejo', closeness: 2 }, // todo hace más de un año → nada
    { id: 7, name: 'Gabi Ejemplo', closeness: 2, tags: ['ejemplo'] },
    { id: 8, name: 'Hugo Evento', closeness: 2 }, // solo en reuniones enormes → nada
    { id: 9, name: 'Ivo Calendario', closeness: 1 }, // 2 reuniones del calendario sin registrar → colega
  ];
  const mail = (id, month, count) => ({ date: month + '-05', month, contactIds: [id], source: 'gmail', auto: true, count });
  const big = (d) => ({ date: d, contactIds: [8, 20, 21, 22, 23, 24, 25, 26, 27] });
  const ints = [
    ...['2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].map((m) => mail(1, m, 4)), { date: '2026-10-20', contactIds: [1, 2] }, { date: '2026-11-01', contactIds: [1] },
    { date: '2026-03-02', contactIds: [2] }, mail(3, '2026-09', 1), { date: '2026-09-09', contactIds: [4, 5] }, { date: '2026-09-10', contactIds: [5] },
    { date: '2025-06-01', contactIds: [6] }, { date: '2025-07-01', contactIds: [6] }, { date: '2026-10-10', contactIds: [7] }, { date: '2026-10-11', contactIds: [7] }, big('2026-10-01'), big('2026-10-08'),
  ];
  const inbox = [{ type: 'calendar', date: '2026-11-05', contactIds: [9] }, { type: 'calendar', date: '2026-11-10', contactIds: [9, 2] }];
  const out = K.closenessSuggestions(cs, ints, inbox, { today: T });
  const by = Object.fromEntries(out.map((x) => [x.id, x]));
  assert.deepEqual(out.map((x) => x.id), [1, 2, 9]);
  assert.equal(by[1].to, 4); assert.equal(by[1].months, 5); assert.equal(by[1].mails, 20); assert.equal(by[1].meet, 2); assert.equal(by[1].last, '2026-11-05');
  assert.equal(by[2].to, 3); assert.equal(by[2].meet, 2); assert.equal(by[2].cal, 1);
  assert.equal(by[9].from, 1); assert.equal(by[9].to, 3);
  assert.ok(out.every((x) => x.to > x.from && x.to <= 4));
  // revisada hace más de 6 meses: vuelve a sugerirse
  assert.ok(K.closenessSuggestions([{ ...cs[4], closenessAt: '2026-01-01' }], ints, [], { today: T }).some((x) => x.id === 5));
});

test('agentReadiness: cuántos puede ofrecer tu agente y cuántos no dicen qué hacen', () => {
  const cs = [
    { id: 1, name: 'Ana', closeness: 3, rubros: [{ name: 'Legal', role: 'abogada' }] }, // ofrecible y se sabe qué hace
    { id: 2, name: 'Beto', closeness: 2, company: 'Acme' }, // con un encuentro: ofrecible
    { id: 3, name: 'Caro', closeness: 4 }, // ofrecible, pero sin qué hace
    { id: 4, name: 'Dani', closeness: 2, canHelp: 'diseño' }, // sin historia: no
    { id: 5, name: 'Eli', closeness: 5, private: true, canHelp: 'x' }, // privada: no
    { id: 6, name: 'Fede', closeness: 5, host: true }, // quien te invitó: no cuenta
    { id: 7, name: 'Gabi', closeness: 5, tags: ['ejemplo'], canHelp: 'x' }, // ejemplo: no cuenta
  ];
  assert.deepEqual(K.agentReadiness(cs, [{ date: '2026-01-01', contactIds: [2] }]), { total: 5, offerable: 3, noWhat: 1, ready: 2 });
  assert.equal(K.offerable(cs[3], 0), false); assert.equal(K.offerable(cs[3], 1), true); assert.equal(K.offerable({ ...cs[0], noOffer: true }, 3), false);
});

test('pistas: a qué se dedica alguien que solo tiene nombre y teléfono, por cómo lo agendaste', () => {
  const h = (name, email) => K.hintsOf({ name, ...(email ? { methods: [{ type: 'email', value: email }] } : {}) });
  assert.equal(h('Juan Plomero').role, 'plomero');
  assert.equal(h('Marta (abogada)').role, 'abogada');
  assert.equal(h('Laura - Mercado Libre').role, 'Mercado Libre');
  assert.equal(h('Arq. Pérez').role, 'arquitecto');
  assert.equal(h('Cdora Gómez').role, 'contadora');
  assert.equal(h('Ana, contadora').role, 'contadora');
  assert.equal(h('Pedro Herrero').role, '', 'un apellido que también es oficio, con mayúscula, es apellido');
  assert.equal(h('Pedro herrero').role, 'herrero');
  assert.equal(h('Gómez, Pedro').role, '', '"Apellido, Nombre" no es una pista');
  assert.equal(h('María José').role, '');
  assert.equal(h('Ana López', 'ana@globant.com').company, 'globant', 'el mail de trabajo dice la empresa');
  assert.equal(h('Caro', 'caro@estudio-lopez.com.ar').company, 'estudio lopez');
  assert.equal(h('Beto', 'beto@gmail.com').company, '', 'un mail gratuito no dice nada');
  assert.equal(h('Beto', 'beto@hotmail.com.ar').company, '');
  // y con eso se encuentra a la gente, sin tocar lo que cargaste
  const cs = [{ id: 1, name: 'Juan Plomero' }, { id: 2, name: 'Marta (abogada)' }, { id: 3, name: 'Ana López', methods: [{ type: 'email', value: 'ana@globant.com' }] }, { id: 4, name: 'Pedro Herrero' }];
  const ids = (q) => K.whoDoes(q, cs).hace.map((x) => x.id);
  assert.deepEqual(ids('necesito un plomero'), [1]);
  assert.deepEqual(ids('asesoría legal'), [2], 'con sinónimos, como lo demás');
  assert.deepEqual(ids('alguien de Globant'), [3]);
  assert.deepEqual(ids('un herrero'), []);
  assert.equal(K.whoDoes('necesito un plomero', cs).hace[0].hits[0].f, 'pista');
  assert.equal(cs[0].rubros, undefined, 'el contacto no cambia');
});

test('medio preferido: entiende el texto libre y lo cruza con los medios cargados', () => {
  assert.equal(K.prefType('WhatsApp, después de las 18'), 'whatsapp'); assert.equal(K.prefType('por mail'), 'email');
  assert.equal(K.prefType('Llamada'), 'phone'); assert.equal(K.prefType('LinkedIn'), 'linkedin'); assert.equal(K.prefType('Signal'), ''); assert.equal(K.prefType(''), '');
  const c = { contactPref: 'WhatsApp', methods: [{ type: 'email', value: 'a@b.com' }, { type: 'phone', value: '+54 11 5555 5555' }] };
  assert.equal(K.prefMethod(c).type, 'phone', 'sin WhatsApp cargado, vale el teléfono');
  assert.equal(K.prefMethod({ contactPref: 'Telegram', methods: c.methods }), null);
  assert.match(K.buildVcard({ name: 'Ana Paz', contactPref: 'Mail; de tarde' }), /\r\nNOTE:.*Mail\\\; de tarde/);
  assert.doesNotMatch(K.buildVcard({ name: 'Ana Paz' }), /NOTE:/);
});

test('rubKey: el mismo rubro sin importar tildes, mayúsculas, signos ni espacios', () => {
  assert.equal(K.rubKey('Música'), 'musica'); assert.equal(K.rubKey('  MÚSICA. '), 'musica'); assert.equal(K.rubKey('musica'), 'musica');
  assert.equal(K.rubKey('Cine  y   audiovisual'), 'cine y audiovisual'); assert.equal(K.rubKey('I+D'), 'i d'); assert.equal(K.rubKey(''), '');
});

test('rubroSuggest: primero los rubros que ya usás, después los genéricos, sin tildes', () => {
  const mine = [['Música', 3], ['Marketing digital', 1]];
  const s = K.rubroSuggest('musi', mine);
  assert.deepEqual(s[0], { name: 'Música', mine: true, n: 3 });
  assert.ok(!s.slice(1).some((x) => K.rubKey(x.name) === 'musica'), 'el genérico "Música" no se repite');
  assert.deepEqual(K.rubroSuggest('gastro', mine)[0], { name: 'Gastronomía', mine: false, n: 0 });
  assert.equal(K.rubroSuggest('mark', mine)[0].name, 'Marketing digital'); // el tuyo antes que el genérico
  assert.ok(K.rubroSuggest('digi', mine).some((x) => x.name === 'Marketing digital'), 'también por el principio de otra palabra');
  assert.deepEqual(K.rubroSuggest('', mine), []);
  assert.deepEqual(K.rubroSuggest('Música', [['Música', 3]], { generic: [] }), [], 'ya está escrito tal cual: nada que sugerir');
  assert.ok(K.rubroSuggest('a', mine, { limit: 3 }).length <= 3);
});

test('rubroAliasClean: solo junta nombres que existen, en grupos de dos o más', () => {
  const known = ['Música', 'musica', 'Músico', 'Abogacía', 'Legal', 'Diseño'];
  const out = { groups: [
    { name: 'Música', variants: ['musica', 'Músico', 'Music'] }, // "Music" no está cargado: no entra
    { name: 'Legal', variants: ['Abogacía'] },
    { name: 'Diseño', variants: ['Diseño gráfico'] }, // una sola clave conocida: no hay nada que juntar
    { name: 'Otro', variants: ['Músico', 'Legal'] }, // ya están en otro grupo: gana el primero
    null, { name: '', variants: ['a'] },
  ] };
  assert.deepEqual(K.rubroAliasClean(out, known), { musica: 'Música', musico: 'Música', legal: 'Legal', abogacia: 'Legal' });
  assert.deepEqual(K.rubroAliasClean(null, known), {}); assert.deepEqual(K.rubroAliasClean({ groups: 'x' }, known), {});
});

test('rubroCanon: el nombre que eligió Claude, si no la forma más usada', () => {
  const alias = { musico: 'Música' }; const spell = new Map([['musica', 'Música'], ['legal', 'Legal']]);
  assert.equal(K.rubroCanon('Músico', alias, spell), 'Música');
  assert.equal(K.rubroCanon('musica', alias, spell), 'Música');
  assert.equal(K.rubroCanon(' LEGAL ', alias, spell), 'Legal');
  assert.equal(K.rubroCanon('Diseño ', alias, spell), 'Diseño');
  assert.equal(K.rubroCanon('', alias, spell), '');
});

test('rubroSpell: la forma mejor escrita, y entre esas la más usada', () => {
  assert.equal(K.rubroSpell(new Map([['musica', 5], ['Música', 1]])), 'Música');
  assert.equal(K.rubroSpell(new Map([['musica', 2]])), 'Música', 'un genérico conocido aporta su forma');
  assert.equal(K.rubroSpell(new Map([['MARKETING', 3], ['marketing', 1], ['Marketing', 1]])), 'Marketing');
  assert.equal(K.rubroSpell(new Map([['Fintech', 1], ['fintech', 4]])), 'Fintech');
  assert.equal(K.rubroSpell(new Map([['Biotech', 2], ['BioTech', 3]])), 'BioTech');
  assert.equal(K.rubroSpell(new Map()), '');
});

test('rubroFamiliesClean: familias de rubros que usás, sin repetir y con nombre canónico', () => {
  const known = ['Pintura', 'Música', 'musico', 'Arte', 'Abogacía', 'Contabilidad', 'Marketing'];
  const alias = { musico: 'Música', musica: 'Música' };
  const out = { families: [
    { name: 'arte', members: ['Pintura', 'Músico', 'Arte', 'Escultura'], why: 'expresiones artísticas' }, // "Arte" ya existe: se usa tal cual y no entra como miembro
    { name: 'Servicios profesionales', members: ['Abogacía', 'Contabilidad'], why: '' },
    { name: 'Comercial', members: ['Marketing'] }, // uno solo y la familia no existe: no hay nada que juntar
    { name: 'Otra', members: ['Pintura', 'Marketing'] }, // Pintura ya está en otra familia
    null, { name: '', members: ['Pintura', 'Música'] },
  ] };
  assert.deepEqual(K.rubroFamiliesClean(out, known, alias), [
    { name: 'Arte', members: ['Pintura', 'Música'], why: 'expresiones artísticas' },
    { name: 'Servicios profesionales', members: ['Abogacía', 'Contabilidad'], why: '' },
  ]);
  assert.deepEqual(K.rubroFamiliesClean({ families: [{ name: 'Arte', members: ['Pintura'] }] }, known), [{ name: 'Arte', members: ['Pintura'], why: '' }], 'si la familia ya es un rubro tuyo, alcanza con uno');
  assert.deepEqual(K.rubroFamiliesClean(null, known), []);
});

test('peerMatches: su rubro dicho con tus palabras (rx) también se encuentra', () => {
  const a = { r: 'sommelier', ro: 'cata de vinos', rx: 'Enología' }, b = { r: 'Zoología', ro: 'fauna' };
  assert.deepEqual(K.peerMatches([a, b], 'enología'), [a]);
  assert.deepEqual(K.peerMatches([{ r: 'sommelier', ro: 'cata de vinos' }], 'enología'), [], 'sin rx no calza');
});
