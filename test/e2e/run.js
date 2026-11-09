// Prueba de punta a punta en un navegador (Playwright + Chromium): levanta el servidor contra DATABASE_URL
// con un Claude simulado y recorre los flujos principales. Uso: E2E_RESET=1 DATABASE_URL=… npm run e2e
// E2E_RESET=1 borra la tabla items antes de empezar: usalo solo con una base de prueba.
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const { Client } = require('pg');
const { chromium } = require('playwright');

const PORT = +process.env.E2E_PORT || 3457, MOCK = PORT + 1, U = `http://localhost:${PORT}/`, PW = 'e2e-pass';
const fails = []; let checks = 0;
const ok = (cond, msg) => { checks++; if (!cond) { fails.push(msg); console.log('  ✗ ' + msg); } else console.log('  ✓ ' + msg); };

// Claude simulado: responde según qué se le pide
const mock = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const j = JSON.parse(b || '{}'); const sys = j.system || ''; const msg = JSON.stringify(j.messages || '');
    let text = 'Brief de prueba.'; const slow = /lento/.test(msg);
    if (slow) text = 'Respuesta lenta de prueba.';
    if (/completar su perfil/.test(sys)) text = JSON.stringify({ rubro: '', role: '', canHelp: 'impuestos', seeks: 'clientes nuevos', interests: 'pádel' });
    else if (/normalizar perfiles/.test(sys)) text = '{}';
    else if (/mejor conector/.test(msg)) text = JSON.stringify({ intros: [], ideas: [], gaps: [] });
    else if (/JSON/.test(sys)) text = JSON.stringify({ why: 'x', message: 'Hola, te escribo por lo que hablamos.', toA: 'a', toB: 'b', group: 'g', candidates: [], targetIds: [] });
    setTimeout(() => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ content: [{ type: 'text', text }], stop_reason: 'end_turn' })); }, slow ? 1500 : 0);
  });
});

const days = (n) => { const d = new Date(Date.now() + n * 864e5); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };

(async () => {
  if (!process.env.DATABASE_URL) { console.error('Falta DATABASE_URL'); process.exit(2); }
  if (process.env.E2E_RESET === '1') { const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); await c.query('DROP TABLE IF EXISTS items'); await c.end(); }
  await new Promise((r) => mock.listen(MOCK, r));
  const srv = spawn(process.execPath, [path.join(__dirname, '..', '..', 'server.js')], { env: { ...process.env, PORT: String(PORT), APP_PASSWORD: PW, ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: `http://localhost:${MOCK}`, CALENDAR_ICS_URL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', (d) => (log += d)); srv.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 100 && !/escuchando/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
  if (!/escuchando/.test(log)) { console.error(log); process.exit(1); }

  // datos de partida, por la API
  let cookie = '';
  const api = async (method, url, body) => { const r = await fetch(U + url.replace(/^\//, ''), { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json(); };
  await api('POST', '/api/login', { password: PW });
  const ana = await api('POST', '/api/contact', { name: 'Ana Abre', closeness: 4, canHelp: 'contactos en bancos', rubros: [{ name: 'Finanzas' }], methods: [{ type: 'whatsapp', value: '+54 9 11 5555 0001' }] });
  const beto = await api('POST', '/api/contact', { name: 'Beto Local', closeness: 3, canHelp: 'local comercial en Núñez', seeks: 'socio gastronómico', introducedBy: ana.id, methods: [{ type: 'whatsapp', value: '+54 9 11 5555 0002' }] });
  const caro = await api('POST', '/api/contact', { name: 'Caro Chef', closeness: 3, canHelp: 'cocina, socio gastronómico', seeks: 'local comercial' });
  const sofi = await api('POST', '/api/contact', { name: 'Sofía Vacía', closeness: 4, rubros: [] });
  await api('POST', '/api/contact', { name: 'Edu Busca', closeness: 3, canHelp: 'diseño de interiores', seeks: 'local comercial en Núñez' });
  await api('POST', '/api/intro', { a: beto.id, b: caro.id, type: 'negocio', date: days(-10), status: 'dio_fruto' });
  await api('POST', '/api/request', { fromId: beto.id, need: 'un contador', status: 'abierto', date: days(-30) });

  const browser = await chromium.launch(); const errs = [];
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true }); const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => d.accept());
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
  const allReqs = []; p.on('request', (r) => { if (r.url().includes('/api/all')) allReqs.push(r.url()); });
  const data = () => p.evaluate(() => fetch('/api/all').then((r) => r.json()));
  const wait = (ms = 500) => p.waitForTimeout(ms);
  try {
    console.log('Entrar y Hoy');
    await p.goto(U); await p.fill('#pw', PW); await p.click('#flogin button'); await wait(1200);
    ok(await p.locator('h1:has-text("Hoy")').count() === 1, 'entra a Hoy');
    ok(await p.locator('.card:has-text("Contale a Ana Abre")').count() === 1, 'cerrar el círculo: Ana presentó a Beto y su intro dio fruto');
    ok(await p.locator('.card:has-text("sigue necesitando un contador")').count() === 1, 'pedido de hace 30 días aparece como sin novedad');
    ok(await p.locator('.card:has-text("¿A qué se dedica Sofía Vacía")').count() === 1, 'pide completar el perfil vacío más cercano');

    console.log('Completar perfil con Claude');
    await p.click(`[data-act=profile][data-id="${sofi.id}"]`); await p.fill('#voice', 'Es contadora, busca clientes y juega al pádel');
    await p.click('[data-act=profai]'); await p.waitForFunction(() => document.getElementById('pf-help')?.value, null, { timeout: 5000 }).catch(() => {});
    ok(await p.inputValue('#pf-help') === 'impuestos', 'Claude ordena lo dictado en "ofrece"');
    await p.fill('#pf-rub', 'Contabilidad'); await p.click('#fprof button[type=submit]'); await wait(700);
    let d = await data(); const s2 = d.contacts.find((c) => c.id === sofi.id);
    ok(s2.seeks === 'clientes nuevos' && s2.rubros[0]?.name === 'Contabilidad', 'perfil guardado con rubro y búsqueda');

    console.log('Cerrar el círculo y pedido sin novedad');
    await p.click('[data-act=thank]'); await wait(300); ok((await p.inputValue('#th-msg')).includes('gracias a que me presentaste a Beto Local'), 'mensaje de agradecimiento listo');
    await p.click('#sheet [data-act=thankdone]'); await wait(600);
    d = await data(); ok((d.intros[0].thanked || []).includes(ana.id), 'queda anotado que le contaste');
    await p.click('[data-act=stalekeep]'); await wait(600); d = await data(); ok(!!d.requests[0].checkedAt, '"Sigue" pospone la pregunta');

    console.log('Recordatorio en la ficha');
    await p.goto(U + '#/contacto/' + caro.id); await wait(400);
    await p.click('[data-act=newremind]'); await p.fill('#rm-why', 'preguntarle por el local'); await p.fill('#rm-due', days(0)); await p.fill('#rm-time', '09:30'); await p.click('#fremind button[type=submit]'); await wait(600);
    d = await data(); const rem = d.tasks.find((t) => t.type === 'escribir');
    ok(rem && rem.title === 'Escribirle a Caro: preguntarle por el local' && rem.time === '09:30' && rem.contactId === caro.id, 'recordatorio guardado con motivo, fecha y hora');
    await p.goto(U + '#/hoy'); await wait(400); await p.click('[data-act=remwrite]'); await wait(300);
    ok((await p.textContent('#rc-why')).includes('preguntarle por el local'), 'Escribirle abre el mensaje con el motivo');
    await p.click('#sheet [data-act=rcdone]'); await wait(700); d = await data(); ok(d.tasks.find((t) => t.id === rem.id).done === true, 'registrar el mensaje cierra el recordatorio');

    console.log('Contacto nuevo presentado por alguien');
    await p.goto(U + '#/editar/nuevo'); await wait(300); await p.fill('#f-name', 'Dani Nuevo'); await p.selectOption('#f-by', String(ana.id)); await p.click('#fc button[type=submit]'); await wait(800);
    d = await data(); const dani = d.contacts.find((c) => c.name === 'Dani Nuevo');
    ok(d.relations.some((r) => [r.a, r.b].sort().join() === [dani.id, ana.id].sort().join()), 'se crea el vínculo con quien lo presentó');

    console.log('Árbol de presentaciones');
    await p.goto(U + '#/arbol'); await wait(400); ok((await p.locator('.card:has-text("Ana Abre")').first().innerText()).includes('2 en total'), 'Ana aparece con 2 presentados');
    await p.goto(U + '#/arbol/' + ana.id); await wait(300); ok((await p.locator('ul.tree').first().innerText()).includes('Beto Local'), 'subárbol de Ana');

    console.log('Descartar y lo aprendido');
    await p.goto(U + '#/conectar'); await wait(400);
    if (await p.locator('[data-act=dismiss]').count()) {
      await p.click('[data-act=dismiss] >> nth=0'); await p.click('[data-act=dismisswhy][data-v=sin-sentido]'); await wait(700);
      await p.goto(U + '#/resumen'); await wait(800); ok(await p.locator('.section:has-text("Lo que aprendí") + .card .tag').count() > 0, 'Resumen muestra las palabras que pesan menos');
      await p.click('[data-act=unlearnall]'); await wait(800); ok((await p.locator('.section:has-text("Lo que aprendí") + .card').innerText()).includes('Todavía nada'), 'olvidar todo lo aprendido');
    } else ok(false, 'había sugerencias para descartar');

    console.log('Ciudad y país');
    await p.goto(U + '#/editar/' + beto.id); await wait(300); await p.fill('#f-city', 'Montevideo'); await p.fill('#f-country', 'Uruguay'); await p.click('#fc button[type=submit]'); await wait(700);
    ok((await p.locator('[data-act=placesearch]').first().innerText()).includes('Montevideo, Uruguay'), 'la ficha muestra ciudad y país');
    await p.goto(U + '#/buscar'); await wait(300); await p.click('[data-act=selmode]'); await p.click(`[data-act=selt][data-id="${caro.id}"]`); await p.click(`[data-act=selt][data-id="${ana.id}"]`);
    await p.click('[data-act=bulk][data-v=place]'); await p.fill('#bp-city', 'Montevideo'); await p.dispatchEvent('#bp-city', 'change'); await wait(100);
    ok(await p.inputValue('#bp-country') === 'Uruguay', 'al elegir una ciudad conocida completa el país');
    await p.click('#fbulkplace button[type=submit]'); await wait(800);
    d = await data(); ok(d.contacts.filter((c) => c.city === 'Montevideo' && c.country === 'Uruguay').length === 3, 'cambio de lugar en lote');
    await p.click('[data-act=selmode]'); await wait(300); await p.click('[data-act=searchf][data-v="place:Montevideo"]'); await wait(200);
    ok((await p.textContent('#rcount')).startsWith('3 '), 'filtro por ciudad en Buscar');
    await p.goto(U + '#/dinamicas'); await wait(400); ok(await p.locator('.section:has-text("Dónde está tu red") + .card:has-text("Uruguay")').count() === 1, 'Dinámicas muestra dónde está tu red');
    await p.goto(U + '#/red'); await wait(500); ok(await p.locator('#colorby option[value=pais]').count() === 1, 'el mapa se puede colorear por país');

    console.log('Zoom en mapas');
    await p.goto(U + '#/red'); await wait(600);
    const svgSel = '#mapbox svg'; const vb = () => p.getAttribute(svgSel, 'viewBox'); const vb0 = await vb();
    const box = await p.locator(svgSel).boundingBox(); const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await p.mouse.move(cx, cy); await p.mouse.wheel(0, -400); await wait(200);
    const vb1 = await vb(); ok(+vb1.split(' ')[2] < +vb0.split(' ')[2], 'la rueda acerca el mapa');
    await p.mouse.wheel(0, 2000); await wait(200); ok(await vb() === vb0, 'la rueda aleja hasta ver todo');
    const cdp = await ctx.newCDPSession(p); const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i })) });
    await touch('touchStart', [[cx - 20, cy], [cx + 20, cy]]); for (let k = 1; k <= 5; k++) await touch('touchMove', [[cx - 20 - k * 12, cy], [cx + 20 + k * 12, cy]]); await touch('touchEnd', []); await wait(200);
    const vb2 = await vb(); ok(+vb2.split(' ')[2] < +vb0.split(' ')[2] * 0.7, 'pellizcar con dos dedos acerca');
    await touch('touchStart', [[cx, cy]]); await touch('touchEnd', []); await wait(80); await touch('touchStart', [[cx, cy]]); await touch('touchEnd', []); await wait(300);
    ok(await vb() === vb0, 'doble toque vuelve a ver todo');

    console.log('Claude en segundo plano');
    await p.goto(U + '#/conectar'); await wait(400);
    await p.fill('#ask', '¿A quién le presento a Ana? (lento)'); await p.click('[data-act=ask]'); await wait(300);
    ok(await p.locator('#jobs:not(.hidden)').count() === 1, 'se ve que Claude está pensando');
    await p.click('.nav [data-go=red]'); await wait(3500);
    ok(/#\/red/.test(p.url()) && await p.locator('#toast:has-text("Claude respondió")').count() === 1, 'cambiar de pestaña no corta el pedido: avisa al terminar');
    ok(await p.locator('#jobs.hidden').count() === 1, 'al terminar deja de decir que está pensando');
    await p.click('#toast button'); await wait(600);
    ok(/#\/conectar/.test(p.url()) && await p.locator('.answer:has-text("Respuesta lenta")').count() === 1 && await p.inputValue('#ask') === '¿A quién le presento a Ana? (lento)', '"Ver" vuelve a la respuesta con la pregunta');

    await p.fill('#ask', '¿Y a Beto? (lento)'); await p.click('[data-act=ask]'); await wait(300); await p.reload(); await wait(3500);
    ok(await p.locator('.answer:has-text("Respuesta lenta")').count() === 1 && await p.inputValue('#ask') === '¿Y a Beto? (lento)', 'si la app se recarga, retoma el pedido y muestra la respuesta');

    console.log('Papelera');
    await p.goto(U + '#/contacto/' + dani.id); await wait(300); await p.click('[data-act=delcontact]'); await wait(900);
    d = await data(); ok(d.trash.some((c) => c.id === dani.id) && !d.relations.some((r) => r.a === dani.id || r.b === dani.id), 'borrar manda a la papelera y oculta sus vínculos');
    await p.click('#toast button'); await wait(900); d = await data(); ok(d.contacts.some((c) => c.id === dani.id) && d.relations.some((r) => r.a === dani.id || r.b === dani.id), 'deshacer lo recupera con sus vínculos');

    console.log('Sincronización liviana');
    await api('PUT', `/api/contact/${caro.id}`, { ...d.contacts.find((c) => c.id === caro.id), name: 'Caro Renombrada' });
    await api('DELETE', `/api/request/${d.requests[0].id}`);
    allReqs.length = 0; await p.goto(U + '#/buscar'); await p.reload(); await wait(1200);
    ok(allReqs.some((u) => /since=/.test(u)), 'al volver a abrir pide solo los cambios');
    ok(await p.locator('#results:has-text("Caro Renombrada")').count() === 1, 'trae el cambio hecho en otro lado');
    await p.goto(U + '#/conectar'); await wait(400); ok(await p.locator('.section:has-text("Pedidos abiertos · 0")').count() === 1, 'lo borrado en otro lado desaparece');
  } catch (e) { fails.push('excepción: ' + e.message); console.log(e); }
  ok(errs.length === 0, 'sin errores en la consola' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await browser.close(); srv.kill(); mock.close();
  console.log(`\n${checks - fails.length}/${checks} ok`);
  if (fails.length) { console.log('Fallaron:\n- ' + fails.join('\n- ')); console.log(log.split('\n').slice(-20).join('\n')); process.exit(1); }
})();
