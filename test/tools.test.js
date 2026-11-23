// Herramientas del copiloto y del conector MCP: se prueban con una red en memoria, sin base ni Claude.
const test = require('node:test');
const assert = require('node:assert');
const { runTool, describe, isWrite, forClaude, forMcp } = require('../tools');

function envOf(extra = {}) {
  let seq = 100;
  const d = {
    contact: [
      { id: 1, name: 'Ana Abre', closeness: 4, canHelp: 'contactos en bancos', rubros: [{ name: 'Finanzas', role: 'banquera' }], city: 'Buenos Aires', tags: ['inversores'], methods: [{ type: 'whatsapp', value: '+54 11 5555 0001' }] },
      { id: 2, name: 'Beto Local', closeness: 3, canHelp: 'local comercial', seeks: 'socio gastronómico', introducedBy: 1, city: 'Madrid' },
      { id: 3, name: 'Caro Chef', closeness: 3, canHelp: 'cocina', seeks: 'local comercial', cadence: 90 },
    ],
    relation: [{ id: 10, a: 1, b: 2 }], interaction: [{ id: 20, date: '2026-01-01', contactIds: [1], summary: 'Café' }, { id: 21, date: '2026-10-20', contactIds: [3], summary: 'Almuerzo' }],
    request: [{ id: 30, fromId: 2, need: 'un contador', status: 'abierto', date: '2026-10-01' }], idea: [], intro: [], favor: [], inbox: [], trip: [], gathering: [], goal: [],
    task: [{ id: 40, title: 'Mandarle el contrato', contactId: 2, due: '2026-11-01', done: false }],
  };
  const env = {
    today: '2026-11-11', cadences: null, refs: new Map(), d,
    data: async () => d,
    insert: async (kind, data) => { const row = { id: ++seq, ...data }; d[kind].push(row); return row; },
    patch: async (kind, id, fn) => { const i = d[kind].findIndex((x) => x.id === id); if (i < 0) return null; d[kind][i] = { id, ...fn(d[kind][i]) }; return d[kind][i]; },
    ...extra,
  };
  return env;
}

test('buscar: por nombre, por lo que hace y con filtros', async () => {
  const env = envOf();
  assert.match((await runTool('buscar_contactos', { consulta: 'beto' }, env)).text, /#2 Beto Local/);
  assert.match((await runTool('buscar_contactos', { consulta: 'cocina' }, env)).text, /#3 Caro Chef/);
  const mad = (await runTool('buscar_contactos', { lugar: 'madrid' }, env)).text;
  assert.match(mad, /Beto/); assert.doesNotMatch(mad, /Ana/);
  assert.match((await runTool('buscar_contactos', { lista: 'Inversores' }, env)).text, /^1 resultado/);
  const cold = (await runTool('buscar_contactos', { solo_se_enfrian: true }, env)).text;
  assert.match(cold, /Ana Abre/); assert.doesNotMatch(cold, /Caro/); // Caro habló hace 22 días con ritmo de 90
  assert.match((await runTool('buscar_contactos', { consulta: 'astronauta' }, env)).text, /No encontré/);
});

test('ver_contacto: la ficha, sin teléfonos', async () => {
  const t = (await runTool('ver_contacto', { id: 1 }, envOf())).text;
  assert.match(t, /Ana Abre/); assert.match(t, /Te presentó a: Beto Local/); assert.match(t, /Medios de contacto cargados: WhatsApp/); assert.match(t, /Café/);
  assert.doesNotMatch(t, /5555/);
  assert.match((await runTool('ver_contacto', { id: 99 }, envOf())).error, /No hay ningún contacto/);
  { const env = envOf(); env.d.intro.push({ id: 61, a: 2, b: 3, status: 'descartada', why: 'sin-sentido', note: 'compiten por los mismos clientes', date: '2026-10-01' }, { id: 62, a: 1, b: 3, status: 'descartada', why: 'miedo', date: '2026-10-02' });
    const t2 = (await runTool('ver_contacto', { id: 3 }, env)).text;
    assert.match(t2, /descartaste, con tu motivo:\n  - con Beto Local: compiten por los mismos clientes/, 'la ficha muestra el motivo escrito');
    assert.doesNotMatch(t2, /con Ana Abre:/, 'las descartadas sin motivo escrito no aparecen'); }
});

test('agenda y listados', async () => {
  const env = envOf();
  const a = (await runTool('agenda_de_hoy', {}, env)).text;
  assert.match(a, /VENCIDO 2026-11-01: Mandarle el contrato/); assert.match(a, /Se enfrían \(1\)/); assert.match(a, /Pedidos abiertos \(1\)/);
  assert.match((await runTool('listar', { que: 'pedidos' }, env)).text, /\[pedido 30\] Beto Local \(#2\) necesita: un contador/);
  assert.match((await runTool('listar', { que: 'pendientes', contacto_id: 1 }, env)).text, /No hay nada/);
  assert.match((await runTool('listar', {}, env)).error, /Falta: que/);
});

test('camino: por quién llegar', async () => {
  const env = envOf(); env.d.contact.push({ id: 4, name: 'Dani Lejos', closeness: 1 }); env.d.relation.push({ id: 11, a: 1, b: 4 });
  assert.match((await runTool('camino_hasta', { id: 4 }, env)).text, /pedirle la intro a Ana Abre/);
  assert.match((await runTool('camino_hasta', { id: 1 }, env)).text, /llegás directo/);
});

test('camino: el copiloto cuenta lo mismo que la app (favores que debés, intros recientes)', async () => {
  const env = envOf(); env.d.contact.push({ id: 4, name: 'Dani Lejos', closeness: 1 }); env.d.relation.push({ id: 11, a: 1, b: 4 }, { id: 12, a: 3, b: 4 });
  assert.match((await runTool('camino_hasta', { id: 4 }, env)).text, /pedirle la intro a Ana Abre/);
  env.d.favor.push(...[1, 2, 3, 4].map((n) => ({ id: 50 + n, contactId: 1, dir: 'recibi', desc: 'favor ' + n }))); // a Ana le debés 4
  const t = (await runTool('camino_hasta', { id: 4 }, env)).text;
  assert.match(t, /pedirle la intro a Caro Chef/); assert.match(t, /otro camino: vos → Ana Abre/);
});

test('camino: aunque escribirle directo salga mejor, dice quién te lo puede presentar', async () => {
  const env = envOf(); env.d.contact.push({ id: 4, name: 'Dani Lejos', closeness: 3 }); env.d.relation.push({ id: 11, a: 3, b: 4 });
  const t = (await runTool('camino_hasta', { id: 4 }, env)).text;
  assert.match(t, /llegás directo/); assert.match(t, /Si preferís que te lo presenten: vos → Caro Chef/);
});

test('intro: no vuelve a proponer lo que descartaste, pospusiste o no funcionó, salvo que lo pidas', async () => {
  const env = envOf({ dry: true, pending: new Map() });
  env.d.intro.push({ id: 60, a: 2, b: 3, status: 'descartada', why: 'sin-sentido', date: '2026-10-01' });
  assert.match((await runTool('registrar_intro', { a: 3, b: 2, motivo: 'local y cocina' }, env)).error, /descartó.*no tenía sentido/);
  assert.ok(!(await runTool('registrar_intro', { a: 3, b: 2, motivo: 'local y cocina', reintentar: true }, env)).error, 'si el usuario lo pide, se puede');
  env.d.intro[0] = { id: 60, a: 2, b: 3, status: 'descartada', why: 'conocidos', note: 'se pelearon', date: '2026-10-01' };
  assert.match((await runTool('registrar_intro', { a: 3, b: 2, motivo: 'x' }, env)).error, /descartó.*su motivo: "se pelearon"/, 'el motivo escrito llega al copiloto');
  env.d.intro[0] = { id: 60, a: 1, b: 3, status: 'pospuesta', until: '2026-12-01', date: '2026-11-01' };
  assert.match((await runTool('registrar_intro', { a: 1, b: 3, motivo: 'x' }, env)).error, /pospuso.*2026-12-01/);
  env.d.intro[0].until = '2026-11-01'; assert.ok(!(await runTool('registrar_intro', { a: 1, b: 3, motivo: 'x' }, env)).error, 'pasada la fecha, vuelve');
  env.d.intro[0] = { id: 60, a: 1, b: 2, status: 'no_funciono', date: '2026-01-01' };
  assert.match((await runTool('registrar_intro', { a: 1, b: 2, motivo: 'x' }, env)).error, /no funcionó/);
  env.d.intro[0] = { id: 60, a: 1, b: 2, status: 'consultando', date: '2026-11-01' };
  assert.match((await runTool('registrar_intro', { a: 1, b: 2, motivo: 'x', reintentar: true }, env)).error, /Ya hay una intro/, 'una en curso no se duplica ni pidiéndolo');
});

test('camino y fichas con vigencia: por quién viste hace poco, y avisa si lo que busca está viejo', async () => {
  const env = envOf(); env.d.contact.push({ id: 4, name: 'Dani Lejos', closeness: 1, seeks: 'inversor', seeksAt: '2026-01-15', createdAt: '2025-01-01' });
  env.d.relation.push({ id: 11, a: 1, b: 4 }, { id: 12, a: 3, b: 4 }); // Ana (cercana) o Caro (colega, vista hace 22 días)
  env.d.interaction[0].date = '2025-06-01'; // a Ana no la ves hace más de un año: pesa más que un nivel de cercanía
  const t = (await runTool('camino_hasta', { id: 4 }, env)).text;
  assert.match(t, /pedirle la intro a Caro Chef \(hablaron hace poco\)/);
  assert.match(t, /lo que busca puede ya no estar vigente/);
  assert.match((await runTool('camino_hasta', { id: 1 }, env)).text, /llegás directo.*hace más de un año que no hablan/);
  assert.match((await runTool('buscar_contactos', { consulta: 'dani' }, env)).text, /lo que busca puede ya no estar vigente/);
});

test('ritmo: fijarlo, volver al de la cercanía y dejar de seguir', async () => {
  const env = envOf();
  assert.match((await runTool('actualizar_contacto', { id: 1, ritmo_dias: 90 }, env)).text, /Actualizado Ana Abre/);
  assert.strictEqual(env.d.contact[0].cadence, 90);
  assert.match((await runTool('ver_contacto', { id: 1 }, env)).text, /Ritmo: cada 3 meses \(elegido para esta persona\)/);
  await runTool('actualizar_contacto', { id: 1, ritmo_dias: 0 }, env);
  assert.strictEqual(env.d.contact[0].cadence, null);
  await runTool('actualizar_contacto', { id: 1, sin_seguimiento: true }, env);
  assert.doesNotMatch((await runTool('buscar_contactos', { solo_se_enfrian: true }, env)).text, /Ana/);
  assert.match((await runTool('actualizar_contacto', { id: 1, ritmo_dias: -3 }, env)).error, /entre 1 y 3650/);
  assert.strictEqual(await describe('actualizar_contacto', { id: 3, ritmo_dias: 30 }, env), 'Caro Chef: hablarle una vez por mes');
});

test('escribir: contacto, encuentro, pendiente, pedido, intro, vínculo y favor', async () => {
  const env = envOf();
  assert.match((await runTool('crear_contacto', { nombre: 'ana abre' }, env)).error, /Ya existe Ana Abre/);
  const c = await runTool('crear_contacto', { nombre: 'Dora Nueva', rol: 'contadora', busca: 'clientes', presentado_por: 1 }, env);
  assert.strictEqual(c.kind, 'contact'); const dora = env.d.contact.find((x) => x.id === c.id);
  assert.strictEqual(dora.introducedBy, 1); assert.strictEqual(dora.seeksAt, '2026-11-11');
  assert.ok(env.d.relation.some((r) => r.a === c.id && r.b === 1), 'quien lo presentó queda vinculado');
  assert.match((await runTool('registrar_encuentro', { contactos: [1, c.id], resumen: 'Cena' }, env)).text, /Ana Abre, Dora Nueva/);
  assert.match((await runTool('registrar_encuentro', { contactos: [1], resumen: 'x', fecha: '2027-01-01' }, env)).error, /futuro/);
  assert.match((await runTool('crear_pendiente', { titulo: 'Llamar', hora: '10:00' }, env)).error, /hace falta la fecha/);
  await runTool('crear_pendiente', { titulo: 'Llamar', contacto_id: 3, fecha: '2026-11-15', hora: '10:00' }, env);
  assert.deepStrictEqual({ ...env.d.task.at(-1), id: 0 }, { id: 0, title: 'Llamar', contactId: 3, due: '2026-11-15', time: '10:00', done: false, source: 'copiloto' });
  await runTool('completar_pendiente', { id: 40 }, env); assert.strictEqual(env.d.task[0].done, true);
  await runTool('cerrar_pedido', { id: 30, resuelto_por: c.id }, env); assert.strictEqual(env.d.request[0].status, 'resuelto'); assert.strictEqual(env.d.request[0].resolvedBy, c.id);
  await runTool('registrar_intro', { a: 2, b: 3, motivo: 'local y cocina' }, env); assert.strictEqual(env.d.intro[0].status, 'consultando');
  assert.match((await runTool('registrar_intro', { a: 3, b: 2, motivo: 'otra vez' }, env)).error, /Ya hay una intro/);
  assert.match((await runTool('vincular_contactos', { a: 1, b: 2 }, env)).text, /ya figuraban/);
  await runTool('anotar_favor', { contacto_id: 1, direccion: 'recibi', descripcion: 'me presentó al banco' }, env); assert.strictEqual(env.d.favor[0].dir, 'recibi');
});

test('crear_contactos: muchos de una vez, saltea los que ya están y dice por qué', async () => {
  const env = envOf();
  const r = await runTool('crear_contactos', { contactos: [
    { nombre: 'Fede Fintech', rol: 'founder', rubro: 'Fintech', email: 'fede@pagos.com', telefono: '+54 9 11 4444 1234', lista: 'evento fintech', presentado_por: 1 },
    { nombre: 'Gabi Legal', rol: 'abogada', busca: 'clientes pyme' },
    { nombre: 'ana abre' }, // ya existe por nombre
    { nombre: 'Otra Ana', whatsapp: '+54 11 5555-0001' }, // ya existe por teléfono
    { nombre: 'fede fintech' }, // repetido en la lista
    { rol: 'sin nombre' },
    { nombre: 'Hugo', presentado_por: 999 },
  ] }, env);
  assert.ok(!r.error, r.error);
  assert.match(r.text, /^Creados 2: Fede Fintech \(#\d+\), Gabi Legal \(#\d+\)\. Salteados 5:/);
  assert.match(r.text, /ana abre: ya existe Ana Abre \(#1\)/); assert.match(r.text, /Otra Ana: ya existe Ana Abre \(#1\)/);
  assert.match(r.text, /fede fintech: repetido en la lista/); assert.match(r.text, /#6 de la lista: sin nombre/); assert.match(r.text, /Hugo: No hay ningún contacto con id 999/);
  const fede = env.d.contact.find((c) => c.name === 'Fede Fintech');
  assert.deepStrictEqual(fede.methods, [{ type: 'phone', value: '+54 9 11 4444 1234' }, { type: 'email', value: 'fede@pagos.com' }]);
  assert.deepStrictEqual(fede.tags, ['evento fintech']); assert.strictEqual(fede.introducedBy, 1);
  assert.ok(env.d.relation.some((x) => x.a === fede.id && x.b === 1));
  assert.strictEqual(env.d.contact.find((c) => c.name === 'Gabi Legal').seeksAt, '2026-11-11');
  assert.doesNotMatch((await runTool('ver_contacto', { id: fede.id }, env)).text, /pagos\.com|4444/, 'lo cargado no se lee');
  // otra persona con el mismo nombre, si se pide; por mail se saltea igual
  const again = await runTool('crear_contactos', { contactos: [{ nombre: 'Gabi Legal' }, { nombre: 'Fede F.', email: 'FEDE@pagos.com' }], crear_aunque_exista: true }, env);
  assert.match(again.text, /^Creados 1: Gabi Legal/); assert.match(again.text, /Fede F\.: ya existe Fede Fintech/);
  assert.match((await runTool('crear_contactos', { contactos: [{ nombre: 'Ana Abre' }] }, env)).error, /No se creó ninguno\. Ana Abre: ya existe/);
  assert.match((await runTool('crear_contactos', { contactos: Array.from({ length: 101 }, (_, i) => ({ nombre: 'P' + i })) }, env)).error, /máximo es 100/);
  assert.match((await runTool('crear_contactos', { contactos: [] }, env)).error, /al menos una/);
});

test('crear_contactos: en seco no escribe y el renglón resume', async () => {
  const env = envOf({ dry: true, pending: new Map() }); const before = JSON.stringify(env.d);
  const input = { contactos: ['Ia', 'Juli', 'Kevin', 'Lara', 'Mora'].map((nombre) => ({ nombre })) };
  assert.match((await runTool('crear_contactos', input, env)).text, /^Listos para crear 5: Ia, Juli/);
  assert.strictEqual(JSON.stringify(env.d), before);
  assert.strictEqual(await describe('crear_contactos', input, env), 'Crear 5 contactos: Ia, Juli, Kevin, Lara…');
});

test('propuestas: en seco no escribe y las referencias se resuelven al confirmar', async () => {
  const env = envOf({ dry: true, pending: new Map() }); const before = JSON.stringify(env.d);
  const r = await runTool('crear_contacto', { nombre: 'Eva Futura' }, env); assert.strictEqual(r.name, 'Eva Futura'); env.pending.set('a1', r.name);
  assert.ok(!(await runTool('crear_pendiente', { titulo: 'Escribirle', contacto_id: 'a1' }, env)).error);
  assert.strictEqual(await describe('crear_pendiente', { titulo: 'Escribirle', contacto_id: 'a1' }, env), 'Pendiente: Escribirle (con Eva Futura)');
  assert.match((await runTool('crear_pendiente', { titulo: 'x', contacto_id: 'a7' }, env)).error, /todavía no se confirmó/);
  assert.strictEqual(JSON.stringify(env.d), before, 'en seco no cambia nada');
  const real = envOf(); const made = await runTool('crear_contacto', { nombre: 'Eva Futura' }, real); real.refs.set('a1', made.id);
  await runTool('crear_pendiente', { titulo: 'Escribirle', contacto_id: 'a1' }, real); assert.strictEqual(real.d.task.at(-1).contactId, made.id);
});

test('definiciones: válidas para Claude y para MCP', () => {
  const c = forClaude(), m = forMcp(); assert.strictEqual(c.length, m.length);
  c.forEach((t) => { assert.match(t.name, /^[a-z_]{1,64}$/); assert.strictEqual(t.input_schema.type, 'object'); assert.ok(t.description.length > 30); });
  m.forEach((t) => assert.strictEqual(t.annotations.readOnlyHint, !isWrite(t.name)));
  assert.ok(isWrite('crear_pendiente') && !isWrite('buscar_contactos'));
});
