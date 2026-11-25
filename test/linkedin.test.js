// Importar la red de LinkedIn: el Connections.csv tal como lo baja LinkedIn (con su "Notes:" arriba), el .zip en el que
// llega, nombres con títulos y emojis, rubros en tus palabras, y una red grande (30.000 conexiones).
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const K = require('../public/core.js');
const lib = require('../lib.js');

const NOTES = 'Notes:\n"When exporting your connection data, you may notice that some of the email addresses are missing. You will only see email addresses for connections who have allowed their connections to see or download their email address using this setting https://www.linkedin.com/psettings/privacy/email. You can learn more here https://www.linkedin.com/help/linkedin/answer/261"\n\n';
const HEAD = 'First Name,Last Name,URL,Email Address,Company,Position,Connected On\n';
const CSV = NOTES + HEAD + [
  'Juan,"Pérez, MBA",https://www.linkedin.com/in/juan-perez-1a2b,juan@acme.com,"Acme, Inc.",Head of Sales,15 Mar 2023',
  'Ana,Gómez 🚀,https://www.linkedin.com/in/anagomez,,Estudio Gómez,Abogada societaria,02 Jan 2019',
  ',,https://www.linkedin.com/in/sin-nombre,,,,01 Feb 2020', // LinkedIn trae filas sin nombre: no son nadie
  'Pau,Ruiz (she/her),https://www.linkedin.com/in/pauruiz,,Acme,"Founder & CEO",20 Dec 2024',
].join('\n') + '\n';

// un .zip de verdad (deflate), armado a mano como lo arma LinkedIn
function zip(files) {
  const parts = [], central = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, 'utf8'), data = zlib.deflateRawSync(raw), nm = Buffer.from(name);
    const crc = zlib.crc32 ? zlib.crc32(raw) : 0;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(crc >>> 0, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(crc >>> 0, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(lh, nm, data); central.push(ch, nm); off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

test('LinkedIn: Connections.csv con su nota arriba, nombres limpios, fecha de conexión y la empresa como empresa', () => {
  const cs = K.parseCsv(CSV);
  assert.deepEqual(cs.map((c) => c.name), ['Juan Pérez', 'Ana Gómez', 'Pau Ruiz']);
  const [juan, ana, pau] = cs;
  assert.deepEqual(juan.methods, [{ type: 'email', value: 'juan@acme.com' }, { type: 'linkedin', value: 'https://www.linkedin.com/in/juan-perez-1a2b' }]);
  assert.equal(juan.company, 'Acme, Inc.');
  assert.deepEqual(juan.rubros, [{ name: '', role: 'Head of Sales' }]); // la empresa no es un rubro
  assert.equal(juan.metAt, '2023-03-15'); assert.equal(ana.metAt, '2019-01-02'); assert.equal(pau.metAt, '2024-12-20');
  assert.equal(juan.from, 'linkedin');
});

test('LinkedIn: formato viejo (sin URL), fin de línea de Windows, separador ; y BOM', () => {
  const old = '﻿First Name,Last Name,Email Address,Company,Position,Connected On\r\nLu,Paz,lu@paz.com,Globant,Developer,03/15/2016\r\n';
  const [lu] = K.parseCsv(old);
  assert.equal(lu.name, 'Lu Paz'); assert.equal(lu.metAt, '2016-03-15'); assert.equal(lu.company, 'Globant');
  const semi = 'Nombre;Apellido;Email;Empresa\nRo;Sosa;ro@s.com;Bodega Sur\n';
  assert.equal(K.parseCsv(semi)[0].name, 'Ro Sosa');
});

test('el .zip de LinkedIn: toma Connections.csv y no los mensajes ni las invitaciones', async () => {
  const z = zip({ 'messages.csv': 'CONVERSATION ID,FROM,TO\n1,a,b\n', 'Invitations.csv': 'From,To\nA,B\n', 'Connections.csv': CSV, 'Profile.csv': 'First Name,Last Name\nYo,Mismo\n' });
  const r = await K.parseContactsFile('Basic_LinkedInDataExport_11-25-2026.zip', new Uint8Array(z));
  assert.equal(r.file, 'Connections.csv'); assert.equal(r.linkedin, true); assert.equal(r.contacts.length, 3);
  const none = await K.parseContactsFile('x.zip', new Uint8Array(zip({ 'messages.csv': 'a,b\n1,2\n' })));
  assert.deepEqual(none.contacts, []); assert.equal(none.zip, true);
});

test('archivos en Windows-1252 (Outlook, Excel) se leen con sus tildes', async () => {
  const bytes = Buffer.from('First Name,Last Name,E-mail Address\nJosé,Núñez,j@n.com\n', 'latin1');
  const r = await K.parseContactsFile('outlook.csv', new Uint8Array(bytes));
  assert.equal(r.contacts[0].name, 'José Núñez');
});

test('nombres de LinkedIn: sin títulos, emojis ni pronombres; "Apellido, Nombre" queda', () => {
  const cases = { 'Juan Pérez, MBA': 'Juan Pérez', 'María José García, CPA, CFA': 'María José García', 'Ana Gómez 🚀': 'Ana Gómez', 'Pau Ruiz (ella)': 'Pau Ruiz', 'Carlos ⚡️ Díaz': 'Carlos Díaz',
    'Juan Pérez | Fintech': 'Juan Pérez', 'Lic. Ana López, MSc': 'Lic. Ana López', 'Pérez, Juan': 'Pérez, Juan', 'PEREZ, JUAN': 'PEREZ, JUAN', "Jean-Luc O'Brien": "Jean-Luc O'Brien" };
  for (const [a, b] of Object.entries(cases)) assert.equal(K.cleanPersonName(a), b, a);
});

test('fechas de conexión en los formatos que usó LinkedIn', () => {
  for (const [a, b] of [['15 Mar 2023', '2023-03-15'], ['Mar 15, 2023', '2023-03-15'], ['03/15/2023', '2023-03-15'], ['2023-03-15', '2023-03-15'], ['15-mar-23', '2023-03-15'], ['3 ene 2021', '2021-01-03'], ['', ''], ['cualquier cosa', '']]) assert.equal(K.parseLooseDate(a), b, a);
});

test('el mismo perfil de LinkedIn escrito distinto es la misma persona (y no se repite al unir)', () => {
  assert.equal(K.linkedinKey('https://www.linkedin.com/in/Juan-P%C3%A9rez-1a/?originalSubdomain=ar'), K.linkedinKey('linkedin.com/in/juan-pérez-1a'));
  assert.equal(K.linkedinKey('https://example.com'), '');
  const have = [{ id: 7, name: 'Juancito', methods: [{ type: 'linkedin', value: 'linkedin.com/in/juan-perez-1a2b/' }] }];
  const [juan] = K.parseCsv(CSV);
  const d = K.findDuplicates(have, [juan]); assert.equal(d.length, 1); assert.equal(d[0][1].id, 7); assert.equal(d[0][2], 'mismo LinkedIn');
  assert.equal(K.mergeMethods(have[0].methods, juan.methods).filter((m) => m.type === 'linkedin').length, 1);
});

test('rubros: del cargo (o la empresa), y en tus palabras si ya tenés uno parecido', () => {
  const R = K.rubroIndex([['Abogacía', 5], ['Fintech', 3], ['Desarrollo de software', 4]]);
  assert.equal(R.infer('Lawyer', 'Baker McKenzie'), 'Abogacía'); // Legal = Abogacía: no arma un rubro nuevo
  assert.equal(R.infer('Abogada societaria', 'Estudio Gómez'), 'Abogacía');
  assert.equal(R.infer('Head of Fintech Partnerships', 'Ualá'), 'Fintech'); // un rubro tuyo que aparece en el cargo
  assert.equal(R.infer('Senior Software Engineer', 'Globant'), 'Desarrollo de software');
  assert.equal(R.infer('Account Executive', 'Salesforce'), 'Ventas');
  assert.equal(R.infer('Talent Acquisition Partner', 'Mercado Libre'), 'Recursos humanos');
  assert.equal(R.infer('Partner', 'Kaszek Ventures'), 'Inversiones'); // el cargo no dice nada: la empresa sí
  assert.equal(R.infer('Founder & CEO', 'Acme'), ''); // no se sabe: sin rubro antes que uno inventado
  assert.equal(R.infer('', 'Google'), '');
  assert.equal(K.inferRubro('Lawyer', '', []), 'Legal'); // sin rubros tuyos, el genérico
  // las palabras cortas no confunden: "Director" no es cine, "Product" no es industria
  assert.equal(K.inferRubro('Director de Operaciones', 'Acme', []), '');
  assert.equal(K.inferRubro('Product Manager', 'Rappi', []), 'Tecnología');
});

test('completar al que ya está: suma lo que falta, no pisa lo tuyo', () => {
  const have = { name: 'Juan', methods: [{ type: 'phone', value: '+54 11 5555 1234' }], rubros: [{ name: 'Ventas', role: '' }], company: '', notes: 'amigo del club', metAt: '2024-05-01' };
  const imp = { methods: [{ type: 'linkedin', value: 'https://www.linkedin.com/in/juan' }, { type: 'phone', value: '1155551234' }], rubros: [{ name: 'Tecnología', role: 'CTO' }], company: 'Acme', notes: 'otra nota', metAt: '2019-03-01' };
  const out = lib.fillMissing(have, imp);
  assert.deepEqual(out.methods.map((m) => m.type), ['phone', 'linkedin']); // el teléfono repetido no se suma
  assert.deepEqual(out.rubros, have.rubros); assert.equal(out.notes, 'amigo del club'); // lo que cargaste queda
  assert.equal(out.company, 'Acme'); assert.equal(out.metAt, '2019-03-01'); // se conocen desde LinkedIn
  assert.equal(lib.fillMissing(out, imp), null); // la segunda vez no suma nada
  assert.equal(lib.cleanImported({ name: 'X', importKey: 'abc:1' }).importKey, 'abc:1');
});

test('una red grande: 30.000 conexiones se leen y se cruzan rápido', () => {
  const rows = Array.from({ length: 30000 }, (_, i) => `Nombre${i},Apellido${i % 997},https://www.linkedin.com/in/p-${i},${i % 13 ? '' : `p${i}@x.com`},Empresa ${i % 400},${['CEO', 'Software Engineer', 'Abogada', 'Sales Manager'][i % 4]},${(i % 28) + 1} Mar ${2008 + (i % 18)}`);
  const t0 = Date.now(); const cs = K.parseCsv(NOTES + HEAD + rows.join('\n'));
  assert.equal(cs.length, 30000);
  const have = cs.slice(0, 2000).map((c, i) => ({ ...c, id: i + 1 }));
  const d = K.findDuplicates(have, cs); const R = K.rubroIndex([]); cs.forEach((c) => R.infer(c.rubros[0].role, c.company));
  assert.equal(d.length, 2000);
  assert.ok(Date.now() - t0 < 5000, `tardó ${Date.now() - t0} ms`);
});

test('reimportar: dos del archivo que se llaman igual se miran los dos, y vale el motivo más seguro', () => {
  const have = [{ id: 1, name: 'Juan Pérez', methods: [{ type: 'linkedin', value: 'linkedin.com/in/juan-a' }] }, { id: 2, name: 'Juan Pérez', methods: [{ type: 'linkedin', value: 'linkedin.com/in/juan-b' }] }, { id: 3, name: 'Juan Pérez', methods: [] }];
  const file = [{ name: 'Juan Pérez', methods: [{ type: 'linkedin', value: 'https://www.linkedin.com/in/juan-a' }] }, { name: 'Juan Pérez', methods: [{ type: 'linkedin', value: 'https://www.linkedin.com/in/juan-b' }] }];
  const d = K.findDuplicates(have, file);
  const first = new Map(); d.forEach(([c, x, why]) => { if (!first.has(c)) first.set(c, [x.id, why]); });
  assert.deepEqual(first.get(file[0]), [1, 'mismo LinkedIn']); assert.deepEqual(first.get(file[1]), [2, 'mismo LinkedIn']);
  // con otro perfil de LinkedIn no es "mismo nombre"; sin LinkedIn cargado, sí puede ser
  assert.ok(!d.some(([c, x]) => c === file[0] && x.id === 2)); assert.ok(d.some(([c, x, why]) => c === file[0] && x.id === 3 && why === 'mismo nombre'));
});

test('rubros "lo mismo" vs "parecido": una especialidad tuya no se traga al rubro entero', () => {
  for (const [a, b] of [['Legal', 'Abogacía'], ['Legal', 'Estudio jurídico'], ['Software', 'Desarrollo de software'], ['Software', 'Programación'], ['Recursos humanos', 'RRHH'], ['Inversiones', 'Venture capital'], ['Salud', 'Medicina'], ['Inmobiliario', 'Real estate']]) assert.ok(K.rubroEquiv(a, b), `${a} = ${b}`);
  for (const [a, b] of [['Legal', 'Derecho marítimo'], ['Software', 'Tecnología'], ['Salud', 'Psicología'], ['Finanzas', 'Fintech']]) assert.ok(!K.rubroEquiv(a, b), `${a} ≠ ${b}`);
  assert.equal(K.inferRubro('Abogada', 'Estudio X', [['Derecho marítimo', 9]]), 'Legal'); // no van todos a "Derecho marítimo"
  assert.equal(K.inferRubro('Abogada especialista en derecho marítimo', '', [['Derecho marítimo', 9]]), 'Derecho marítimo'); // la que sí lo es, sí
});

test('lo importado queda marcado como importado (así se puede borrar todo junto) y sin fechas del futuro', () => {
  const c = lib.cleanImported({ name: 'X', metAt: '2999-01-01', canHelp: 'no viaja' }, '2026-11-25');
  assert.equal(c.source, 'import'); assert.equal(c.canHelp, ''); assert.equal(c.metAt, '2026-11-25');
  assert.equal(lib.cleanImported({ name: 'X', metAt: '2020-02-03' }, '2026-11-25').metAt, '2020-02-03');
  assert.equal(lib.cleanImported({ name: 'X', metAt: 'basura' }, '2026-11-25').metAt, '2026-11-25');
});

test('Google e iPhone: la empresa no es el rubro; el rubro sale del cargo, del área o de la empresa', () => {
  const [g] = K.parseCsv('Name,Given Name,Family Name,E-mail 1 - Value,Organization Name,Organization Title,Organization Department\nVera Vino,Vera,Vino,v@b.com,Bodega Sur,Enóloga,\nLu Paz,Lu,Paz,l@p.com,Acme,Analista,Recursos Humanos\n');
  assert.equal(g.company, 'Bodega Sur'); assert.deepEqual(g.rubros, [{ name: '', role: 'Enóloga' }]);
  const [, lu] = K.parseCsv('Name,Given Name,Family Name,E-mail 1 - Value,Organization Name,Organization Title,Organization Department\nVera Vino,Vera,Vino,v@b.com,Bodega Sur,Enóloga,\nLu Paz,Lu,Paz,l@p.com,Acme,Analista,Recursos Humanos\n');
  assert.equal(lu.dept, 'Recursos Humanos');
  const R = K.rubroIndex([['Gastronomía', 3]]);
  assert.equal(R.infer(g.rubros[0].role, g.company), 'Gastronomía');
  assert.equal(R.infer([lu.rubros[0].role, lu.dept].join(' | '), lu.company), 'Recursos humanos'); // el área dice el rubro
  const [v] = K.parseVcf('BEGIN:VCARD\r\nFN:Tomás Antes\r\nORG:Estudio Pérez;Legales\r\nTITLE:Socio\r\nEND:VCARD');
  assert.equal(v.company, 'Estudio Pérez'); assert.deepEqual(v.rubros, [{ name: '', role: 'Socio' }]);
  assert.equal(K.inferRubro([v.rubros[0].role, v.dept].join(' | '), v.company, [['Abogacía', 2]]), 'Abogacía');
});

test('una empresa guardada como rubro por una importación vieja no se repite como rubro', () => {
  const R = K.rubroIndex([['Globant', 40], ['Banco', 3]]);
  assert.equal(R.infer('', 'Globant'), ''); assert.equal(R.infer('Software Engineer', 'Globant'), 'Software');
  assert.equal(R.infer('', 'Banco Galicia'), 'Banco'); // un rubro tuyo que está en el nombre de la empresa, sí
  const out = lib.fillMissing({ name: 'A', tags: ['amigos'] }, { tags: ['linkedin'] }); assert.deepEqual(out.tags, ['amigos', 'linkedin']);
  assert.equal(lib.fillMissing(out, { tags: ['linkedin'] }), null);
});

test('revisión: "Apellido Apellido, Nombre" no pierde el nombre; solo se sacan títulos conocidos', () => {
  for (const [a, b] of [['García López, Ana', 'García López, Ana'], ['Ana María, Lu', 'Ana María, Lu'], ['Juan Pérez, Abogado', 'Juan Pérez, Abogado'], ['Juan Pérez, Jr.', 'Juan Pérez, Jr.'],
    ['Lu Paz, Ph.D.', 'Lu Paz'], ['Juan Pérez, CEO', 'Juan Pérez'], ['María José García, CPA, CFA', 'María José García']]) assert.equal(K.cleanPersonName(a), b, a);
});

test('revisión: CSV de Excel en castellano con ";" y comas sueltas en las notas', () => {
  const cs = K.parseCsv('Nombre;Email;Notas\nAna Paz;ana@x.com;Calle 1, piso 2, depto B, CABA, Argentina\nBeto Ruiz;beto@x.com;uno, dos, tres, cuatro\n');
  assert.deepEqual(cs.map((c) => c.name), ['Ana Paz', 'Beto Ruiz']); assert.equal(cs[0].notes, 'Calle 1, piso 2, depto B, CABA, Argentina');
});

test('revisión: reglas de rubro que se pisaban', () => {
  for (const [r, c, want] of [['Gerente de Desarrollo de Negocios', 'Acme', 'Ventas'], ['Desarrollador inmobiliario', '', 'Inmobiliario'], ['Desarrollo Organizacional', '', 'Recursos humanos'],
    ['Desarrollo Comercial', '', 'Ventas'], ['Aseguramiento de Calidad', 'Acme', ''], ['Analista', 'OSDE Obra Social', 'Salud'], ['', 'Get It Done SA', ''], ['Gerente de IT', 'Acme', 'Tecnología'],
    ['Desarrollador', '', 'Software'], ['Productor de seguros', '', 'Seguros'], ['Jefe de obra', 'Constructora', 'Construcción']]) assert.equal(K.inferRubro(r, c, []), want, `${r} @ ${c}`);
});

test('revisión: muchos rubros tuyos no traban la importación', () => {
  const R = K.rubroIndex(Array.from({ length: 3000 }, (_, i) => [`Empresa${i} Holding`, 3000 - i]));
  const t0 = Date.now(); for (let i = 0; i < 30000; i++) R.infer('Role ' + i, 'Company ' + i);
  assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
  assert.equal(K.rubroIndex([['Fintech', 1], ['Fintech Pagos', 9]]).infer('Head of Fintech Pagos', ''), 'Fintech Pagos'); // entre los tuyos que aparecen, el más usado
});

test('revisión: perfiles /pub/ viejos y profile/view?id= no chocan entre sí', () => {
  assert.notEqual(K.linkedinKey('https://www.linkedin.com/pub/juan-perez/1/23/456'), K.linkedinKey('https://www.linkedin.com/pub/juan-perez/7/89/abc'));
  assert.equal(K.linkedinKey('https://www.linkedin.com/pub/juan-perez/1/23/456/'), K.linkedinKey('linkedin.com/pub/juan-perez/1/23/456'));
  assert.equal(K.linkedinKey('https://www.linkedin.com/profile/view?trk=x&id=AB12'), 'li:id:ab12');
  assert.equal(K.linkedinKey('https://ar.linkedin.com/in/Juan-Perez/es'), K.linkedinKey('linkedin.com/in/juan-perez'));
  assert.equal(K.mergeMethods([{ type: 'linkedin', value: 'linkedin.com/pub/juan-perez/1/23/456' }], [{ type: 'linkedin', value: 'linkedin.com/pub/juan-perez/7/89/abc' }]).length, 2);
});

test('revisión: fechas imposibles, años de dos cifras y día primero', () => {
  for (const [a, b] of [['31 Feb 2023', ''], ['29 Feb 2024', '2024-02-29'], ['15-mar-99', '1999-03-15'], ['15/03/2023', '2023-03-15'], ['03/15/2023', '2023-03-15']]) assert.equal(K.parseLooseDate(a), b, a);
});

test('revisión 2: nombres cortos no son títulos; reglas sin atajos; LinkedIn sin perfil', () => {
  for (const [a, b] of [['Ruiz Díaz, Ma.', 'Ruiz Díaz, Ma.'], ['Pérez Gómez, Pe', 'Pérez Gómez, Pe'], ['Ana Paz, CFO', 'Ana Paz']]) assert.equal(K.cleanPersonName(a), b, a);
  for (const [r, c, want] of [['Desarrolladora inmobiliaria', '', 'Inmobiliario'], ['Desarrolladores inmobiliarios', '', 'Inmobiliario'], ['Desarrolladora de negocios', '', 'Ventas'],
    ['Desarrollador de negocios', '', 'Ventas'], ['Desarrolladora web', '', 'Software'], ['', 'Obra Social Bancaria', 'Salud']]) assert.equal(K.inferRubro(r, c, []), want, `${r} @ ${c}`);
  assert.equal(K.linkedinKey('linkedin.com/in/'), ''); assert.equal(K.linkedinKey('linkedin.com/in/%20'), ''); assert.equal(K.linkedinKey('https://www.linkedin.com/in/?x=1'), '');
});

test('ordenar rubros viejos: la empresa guardada como rubro pasa a rubro de verdad, sin tocar lo tuyo', () => {
  const cs = [
    { id: 1, source: 'import', company: 'Globant', rubros: [{ name: 'Globant', role: 'Senior Developer' }] },
    { id: 2, source: 'import', company: 'Estudio Pérez', rubros: [{ name: 'Estudio Pérez', role: 'Socia' }] },
    { id: 3, source: 'import', company: 'Acme', rubros: [{ name: 'Acme', role: '' }] },
    { id: 4, company: 'Kaszek', rubros: [{ name: 'Kaszek', role: 'Partner' }] }, // cargado a mano: lo usás como rubro
    { id: 5, source: 'import', company: 'Kaszek', rubros: [{ name: 'Kaszek', role: 'Analyst' }] },
    { id: 6, source: 'import', company: 'Legal', rubros: [{ name: 'Legal', role: '' }] }, // un rubro genérico
    { id: 7, rubros: [{ name: 'Abogacía', role: 'abogada' }, { name: 'Software', role: 'dev' }] },
    { id: 8, source: 'import', company: 'Mercado Libre', pastCompanies: 'Globant', rubros: [{ name: 'Globant', role: 'Dev' }, { name: 'Software', role: 'Dev' }] },
    { id: 9, source: 'import', company: 'Bodega Sur', rubros: [{ name: 'Bodega Sur', role: 'Enóloga' }, { name: 'Gastronomía', role: '' }] },
    { id: 10, source: 'import', company: 'Baker McKenzie', rubros: [{ name: 'Baker McKenzie', role: 'Lawyer' }] },
    { id: 11, source: 'import', company: 'Acme', rubros: [{ name: 'Ventas', role: 'Account Executive' }] }, // ya estaba bien
  ];
  const fx = new Map(K.companyRubroFixes(cs).map((x) => [x.id, x.rubros]));
  assert.deepEqual(fx.get(1), [{ name: 'Software', role: 'Senior Developer' }]); // en tus palabras
  assert.deepEqual(fx.get(2), [{ name: '', role: 'Socia' }]); // no se sabe: queda el cargo
  assert.deepEqual(fx.get(3), []); // la empresa sigue en company
  assert.ok(!fx.has(4) && !fx.has(5) && !fx.has(6) && !fx.has(7) && !fx.has(11)); // lo tuyo, lo genérico y lo que ya estaba bien no se toca
  assert.deepEqual(fx.get(8), [{ name: 'Software', role: 'Dev' }]); // el cargo ya estaba con su rubro
  assert.deepEqual(fx.get(9), [{ name: 'Gastronomía', role: 'Enóloga' }]);
  assert.deepEqual(fx.get(10), [{ name: 'Abogacía', role: 'Lawyer' }]);
  // una segunda pasada no cambia nada
  const after = cs.map((c) => (fx.has(c.id) ? { ...c, rubros: fx.get(c.id) } : c));
  assert.deepEqual(K.companyRubroFixes(after), []);
});
