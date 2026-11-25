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
// Con DATA_KEY, lo que se buscó y los caminos de cada búsqueda van cifrados en la base: para tocar una búsqueda desde la
// prueba (vencerle un plazo, sacarla del cupo) se la lee abierta y se la busca por lo que pidió.
const sealer = require('../../lib.js').makeSealer(process.env.DATA_KEY);
const dbq = async (q, args, url = process.env.DATABASE_URL) => { const c = new Client({ connectionString: url }); await c.connect(); try { return await c.query(q, args); } finally { await c.end(); } };
const questRows = async (url) => (await dbq(`SELECT id, kind, data FROM items WHERE kind='quest' ORDER BY id`, [], url)).rows.map((r) => ({ id: r.id, data: sealer.openDeep(r.data) }));
const questsBy = async (need) => (await questRows()).filter((r) => r.data.need === need);
const dropQuests = async (need) => { for (const r of await questsBy(need)) await dbq(`DELETE FROM items WHERE id=$1 AND kind='quest'`, [r.id]); };
const editQuests = async (need, fn) => { for (const r of await questsBy(need)) { fn(r.data); await dbq(`UPDATE items SET data=$2 WHERE id=$1 AND kind='quest'`, [r.id, r.data]); } };
const ok = (cond, msg) => { checks++; if (!cond) { fails.push(msg); console.log('  ✗ ' + msg); } else console.log('  ✓ ' + msg); };

// Claude simulado: responde según qué se le pide
function reply(j) {
    const sys = typeof j.system === 'string' ? j.system : JSON.stringify(j.system || ''); const msg = JSON.stringify(j.messages || '') + (typeof j.system === 'string' ? '' : sys); // el contexto de la red llega como bloque de sistema
    if (j.tools) { // copiloto: pide herramientas una vez y después responde con lo que le devolvieron
      const last = j.messages[j.messages.length - 1]; const results = Array.isArray(last.content) && last.content.some((c) => c.type === 'tool_result');
      const q = typeof last.content === 'string' ? last.content : last.content.filter((c) => c.type === 'text').map((c) => c.text).join(' '); let out = { content: [{ type: 'text', text: 'Respuesta lenta de prueba.' }], stop_reason: 'end_turn' };
      if (results) out = { content: [{ type: 'text', text: 'Encontré a ' + (JSON.stringify(last.content).match(/Caro Chef/) || ['nadie'])[0] + '. Te dejé listo el contacto y el pendiente.' }], stop_reason: 'end_turn' };
      else if (/anotá/.test(q)) out = { content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: 'Mensaje listo para Nico: ¡Hola Nico! Un gusto haberte conocido.' }, { type: 'tool_use', id: 't1', name: 'buscar_contactos', input: { consulta: 'cocina' } }, { type: 'tool_use', id: 't2', name: 'crear_contacto', input: { nombre: 'Nico Nuevo', rol: 'sommelier' } }, { type: 'tool_use', id: 't3', name: 'crear_pendiente', input: { titulo: 'Escribirle a Nico', contacto_id: 'a1' } }], stop_reason: 'tool_use' };
      return { out, ms: /lento/.test(q) ? 1500 : 0 };
    }
    let text = 'Brief de prueba.'; const slow = /lento/.test(msg);
    if (slow) text = 'Respuesta lenta de prueba.';
    if (/completar su perfil/.test(sys)) text = JSON.stringify({ rubro: '', role: '', canHelp: 'impuestos', seeks: 'clientes nuevos', interests: 'pádel' });
    else if (/normalizar perfiles/.test(sys)) text = '{}';
    else if (/redes de otras personas/.test(msg)) text = JSON.stringify({ same: /sommelier/.test(msg) && /Enología/.test(msg) ? [{ other: 'sommelier', mine: 'Enología' }, { other: 'Zoología', mine: 'Rubro que no tengo' }] : [] });
    else if (/Escribió un rubro nuevo/.test(msg)) text = JSON.stringify({ same: /Musicista/.test(msg) ? 'Música' : '' });
    else if (/ordenar los rubros/.test(sys)) text = JSON.stringify({ groups: /Músico/.test(msg) ? [{ name: 'Música', variants: ['Música', 'musica', 'Músico', 'Rubro que no existe'] }] : [],
      families: /Pintura/.test(msg) ? [{ name: 'Arte', members: ['Pintura', 'Música'], why: 'Expresiones artísticas' }] : [] });
    else if (/mejor conector/.test(msg)) { const zo = +(msg.match(/#(\d+) Zoe Sommelier/) || [])[1], iv = +(msg.match(/#(\d+) Iván Bodega/) || [])[1];
      text = JSON.stringify({ intros: zo && iv ? [{ a: zo, b: iv, type: 'negocio', reason: 'Zoe trae vinos naturales que la bodega de Iván necesita.', score: 9 }] : [], ideas: [], gaps: [] }); }
    else if (/Armá su ficha de contacto/.test(sys)) { const ana = +(msg.match(/(\d+): Ana Abre/) || [])[1]; text = JSON.stringify(/crucé a Beto/.test(msg) ? { name: 'Beto Local', methods: [{ type: 'email', value: 'beto@local.com' }], canHelp: 'alquileres', closeness: 2 } : { name: 'Juan Pérez', rubros: [{ name: 'Legal', role: 'abogado societario' }], canHelp: 'armar sociedades para startups', city: 'Buenos Aires', country: 'Argentina', methods: [{ type: 'whatsapp', value: '+5491155551234' }, { type: 'email', value: 'juan@estudio.com' }, { type: 'fax', value: '123' }], birthday: '3/4', closeness: 2, introducedById: ana, notes: 'Lo conocí en el cumple de Ana' }); }
    else if (/qué contactos de su red hacen algo/.test(msg)) { const id = +(msg.match(/#(\d+) Caro/) || [])[1]; text = JSON.stringify({ understood: 'gente de cocina', related: ['gastronomía'], matches: [{ id, fit: 'hace', why: 'Es chef y busca socio gastronómico', via: null }, { id: 99999, fit: 'hace', why: 'no existe' }], seekers: [], missing: '' }); }
    else if (/JSON/.test(sys)) text = JSON.stringify({ why: 'x', message: 'Hola, te escribo por lo que hablamos.', toA: 'a', toB: 'b', group: 'g', candidates: [], targetIds: [] });
    return { out: { content: [{ type: 'text', text }], stop_reason: 'end_turn' }, ms: slow ? 1500 : 0 };
}
// Lo que le llegó al Claude simulado (para ver qué modelo se usó, si hubo cache, si fue por lotes)
const calls = []; const batches = new Map(); const USAGE = { input_tokens: 2000, output_tokens: 500 };
// Google y Discord simulados: qué se les pidió y qué mensajes "mandó" el bot
const crypto = require('crypto');
const dcKeys = crypto.generateKeyPairSync('ed25519'); const DC_PUB = dcKeys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
const ext = { gmail: [], dms: [], commands: null, token: [] }; const T0 = Date.now() - 60e3;
const GMAIL = { m1: { from: 'Yo <yo@red.com>', to: 'Mara <mara@correo-e2e.com>', ago: 0 }, m2: { from: 'mara@correo-e2e.com', to: 'yo@red.com', ago: 1 }, m3: { from: 'news@tienda.com', to: 'yo@red.com', ago: 2 } };
function extMock(req, b, json) {
  const u = req.url;
  if (u.startsWith('/oauth/token')) { ext.token.push(b); return json({ access_token: 'at', refresh_token: 'rt-' + ext.token.length, expires_in: 3600 }), true; }
  if (u.startsWith('/gmail/')) {
    ext.gmail.push(u);
    if (/\/profile/.test(u)) return json({ emailAddress: 'Yo@Red.com' }), true;
    const one = u.match(/\/messages\/(m\d)\?/);
    if (one) { const m = GMAIL[one[1]]; return json({ id: one[1], internalDate: String(T0 - m.ago * 864e5), labelIds: ['INBOX'], payload: { headers: [{ name: 'From', value: m.from }, { name: 'To', value: m.to }] } }), true; }
    return json({ messages: Object.keys(GMAIL).map((id) => ({ id })) }), true;
  }
  if (u.startsWith('/dc/')) {
    if (/\/users\/@me\/channels/.test(u)) return json({ id: 'ch-' + JSON.parse(b).recipient_id }), true;
    const ch = u.match(/\/channels\/ch-(\d+)\/messages/); if (ch) { ext.dms.push({ to: ch[1], ...JSON.parse(b) }); return json({ id: 'msg' }), true; }
    if (/\/applications\/app1\/commands/.test(u) && req.method === 'PUT') { ext.commands = JSON.parse(b); return json(ext.commands), true; }
    return json({ message: 'no existe' }, 404), true;
  }
  return false;
}
const mock = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const json = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (extMock(req, b, json)) return;
    const bm = req.url.match(/\/v1\/messages\/batches(?:\/([^/]+))?(\/results)?$/);
    if (bm && req.method === 'POST') { const id = 'batch_' + (batches.size + 1); batches.set(id, JSON.parse(b).requests); calls.push({ kind: 'batch', n: batches.get(id).length }); return json({ id, processing_status: 'in_progress' }); }
    if (bm && bm[2]) { // resultados: una línea por pedido. Las etiquetas por lote sí traen algo, para ver que se aplican
      calls.push({ kind: 'results', id: bm[1] }); res.writeHead(200, { 'content-type': 'application/x-jsonl' });
      return res.end((batches.get(bm[1]) || []).map((q) => { const sys = JSON.stringify(q.params.system); let { out } = reply(q.params);
        if (/normalizar perfiles/.test(sys)) out = { content: [{ type: 'text', text: JSON.stringify(Object.fromEntries([...JSON.stringify(q.params.messages).matchAll(/#(\d+) /g)].map((m) => [m[1], { offers: ['por lote'], seeks: [], interests: [], sectors: [] }]))) }], stop_reason: 'end_turn' };
        return JSON.stringify({ custom_id: q.custom_id, result: { type: 'succeeded', message: { ...out, model: q.params.model, usage: USAGE } } }); }).join('\n'));
    }
    if (bm) return json(batches.has(bm[1]) ? { id: bm[1], processing_status: 'ended' } : { error: { message: 'no existe' } }, batches.has(bm[1]) ? 200 : 404);
    const j = JSON.parse(b || '{}'); const lastMsg = (j.messages || []).at(-1);
    calls.push({ kind: 'message', sys: j.tools ? JSON.stringify(j.system) : '', allSys: typeof j.system === 'string' ? j.system : JSON.stringify(j.system || ''), model: j.model, tools: !!j.tools, effort: j.output_config?.effort, cached: Array.isArray(lastMsg?.content) && !!lastMsg.content.at(-1).cache_control, marks: JSON.stringify(j.messages || []).split('cache_control').length - 1, body: b });
    // API sobrecargada una vez: el servidor tiene que reintentar solo
    // se cae después de proponer: el copiloto tiene que devolver lo que alcanzó a armar
    if (j.tools && /\(cortar\)/.test(JSON.stringify(j.messages || '')) && /tool_result/.test(JSON.stringify(j.messages.at(-1) || ''))) return json({ type: 'error', error: { type: 'api_error', message: 'Internal' } }, 500);
    if (j.tools && /\(sobrecarga\)/.test(JSON.stringify(j.messages || '')) && !ext.overloaded) { ext.overloaded = 1; return json({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 529); }
    const { out, ms } = reply(j); setTimeout(() => json({ ...out, model: j.model, usage: USAGE }), ms);
  });
});

// Esperas: la prueba no duerme tiempos fijos, espera a que pase lo que tiene que pasar.
// IDLE_PROBE se inyecta en cada página antes que la app y lleva la cuenta de lo que la tiene ocupada: pedidos en vuelo
// (hasta que llega el cuerpo), timers cortos (≤ 1 s: los largos son avisos que se van solos o sondeos), trabajos de Claude
// que la app está siguiendo y transiciones cortas (< 1 s: las largas son adornos, como el pulso del mapa). También anota
// cuándo cambió el DOM por última vez.
const IDLE_PROBE = () => {
  const st = window.setTimeout.bind(window), ct = window.clearTimeout.bind(window), f = window.fetch.bind(window), timers = new Set();
  let inflight = 0, changed = performance.now();
  const sentq = () => { try { return JSON.parse(localStorage.getItem('red.sentq')); } catch { return null; } };
  window.setTimeout = (fn, ms, ...a) => {
    if (typeof fn !== 'function' || +ms > 1000 || (fn.name === 'sentShow' && !sentq())) return st(fn, ms, ...a); // "¿lo mandaste?" sin nada pendiente no hace nada
    const id = st(() => { timers.delete(id); fn(...a); }, ms); timers.add(id); return id;
  };
  window.clearTimeout = (id) => { timers.delete(id); ct(id); };
  window.fetch = (...a) => {
    inflight++; let open = true; const end = () => { if (open) { open = false; inflight--; } };
    const pr = f(...a); pr.then((r) => r.clone().arrayBuffer().then(end, end), end); return pr;
  };
  new MutationObserver(() => { changed = performance.now(); }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const anim = () => document.getAnimations().some((x) => x.playState === 'running' && x.effect && x.effect.getTiming().iterations !== Infinity && +x.effect.getTiming().duration < 1000);
  // Se mira después de un cuadro y una vuelta del bucle de eventos, para que lo que se disparó recién (un hashchange, un render) ya haya empezado
  window.__redIdle = () => new Promise((r) => {
    const go = () => st(() => r({ busy: inflight > 0 || timers.size > 0 || (typeof jobRun !== 'undefined' && jobRun.size > 0) || anim(), quiet: performance.now() - changed, inflight, timers: timers.size }), 0);
    requestAnimationFrame(go); st(go, 50);
  });
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Espera a que la página quede quieta (nada de lo que cuenta IDLE_PROBE, y el DOM sin cambios por `quiet` ms). Si en
// `max` ms no se aquieta sigue igual: la comprobación que viene dirá si hacía falta; con E2E_DEBUG=1 avisa dónde pasó.
const settle = async (pg, { quiet = 60, max = 10000 } = {}) => {
  const t0 = Date.now();
  for (;;) {
    if (pg.isClosed()) return;
    const s = await pg.evaluate(() => (window.__redIdle ? window.__redIdle() : { busy: false, quiet: 1e9 })).catch(() => ({ busy: true, quiet: 0 })); // navegando: se vuelve a mirar
    if (!s.busy && s.quiet >= quiet) return;
    if (Date.now() - t0 > max) { if (process.env.E2E_DEBUG) console.log(`    (no se aquietó en ${max} ms: ${JSON.stringify(s)})\n${new Error().stack.split('\n')[2]}`); return; }
    await sleep(25);
  }
};
// Para mirar un estado de paso (Claude pensando, un aviso que se va solo): espera a que aparezca, sin esperar a que todo termine.
const shows = (pg, sel, timeout = 10000) => pg.waitForSelector(sel, { state: 'attached', timeout }).then(() => true, () => false);
// Lo que pasa del lado del servidor (lotes, federación, integraciones) la página no lo ve: se reintenta hasta que se cumple.
// Devuelve el último valor, así la comprobación de siempre es la que falla si no llega.
const until = async (fn, { max = 10000, every = 50 } = {}) => {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v || Date.now() - t0 > max) return v; await sleep(every); }
};
const hoursOk = (iso, n = 48) => { const h = (Date.parse(iso) - Date.now()) / 3600e3; return h > n - 1 && h <= n; };
const days = (n) => { const d = new Date(Date.now() + n * 864e5); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };

(async () => {
  if (!process.env.DATABASE_URL) { console.error('Falta DATABASE_URL'); process.exit(2); }
  if (process.env.E2E_RESET === '1') { const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); await c.query('DROP TABLE IF EXISTS items'); for (const r of (await c.query(`SELECT nspname FROM pg_namespace WHERE nspname ~ '^u[0-9]+$'`)).rows) await c.query(`DROP SCHEMA ${r.nspname} CASCADE`); await c.end(); }
  await new Promise((r) => mock.listen(MOCK, r));
  const srv = spawn(process.execPath, [path.join(__dirname, '..', '..', 'server.js')], { env: { ...process.env, PORT: String(PORT), APP_PASSWORD: PW, PRO_HOLD_MS: '0', ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: `http://localhost:${MOCK}`, BATCH_POLL_MS: '400', CLAUDE_RETRY_MS: '200', PRO_NOISE: '0', PRO_SYNC_MS: '0', FED_ALLOW_LOCAL: '1', CALENDAR_ICS_URL: '', GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gsecret', GOOGLE_AUTH_URL: `http://localhost:${MOCK}/oauth/auth`, GOOGLE_TOKEN_URL: `http://localhost:${MOCK}/oauth/token`, GMAIL_API_BASE: `http://localhost:${MOCK}`, DISCORD_APP_ID: 'app1', DISCORD_PUBLIC_KEY: DC_PUB, DISCORD_BOT_TOKEN: 'bot', DISCORD_API_BASE: `http://localhost:${MOCK}/dc` }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', (d) => (log += d)); srv.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 100 && !/escuchando/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
  if (!/escuchando/.test(log)) { console.error(log); process.exit(1); }

  // datos de partida, por la API
  let cookie = '';
  const api = async (method, url, body) => { const r = await fetch(U + url.replace(/^\//, ''), { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json(); };
  await api('POST', '/api/login', { password: PW });
  // Red PRO viene prendida; lo que sigue prueba Red LITE, así que se apaga hasta la parte de la red de agentes
  const proDefault = (await api('GET', '/api/me')).pro === true && (await api('GET', '/api/pro')).enabled === true; await api('PUT', '/api/admin/settings', { pro: false });
  const ana = await api('POST', '/api/contact', { name: 'Ana Abre', closeness: 4, canHelp: 'contactos en bancos', rubros: [{ name: 'Finanzas' }], methods: [{ type: 'whatsapp', value: '+54 9 11 5555 0001' }] });
  const beto = await api('POST', '/api/contact', { name: 'Beto Local', closeness: 3, canHelp: 'local comercial en Núñez', seeks: 'socio gastronómico', introducedBy: ana.id, methods: [{ type: 'whatsapp', value: '+54 9 11 5555 0002' }] });
  const caro = await api('POST', '/api/contact', { name: 'Caro Chef', closeness: 3, canHelp: 'cocina, socio gastronómico', seeks: 'local comercial' });
  const sofi = await api('POST', '/api/contact', { name: 'Sofía Vacía', closeness: 4, rubros: [] });
  const edu = await api('POST', '/api/contact', { name: 'Edu Busca', closeness: 3, canHelp: 'diseño de interiores', seeks: 'local comercial en Núñez' });
  await api('POST', '/api/intro', { a: beto.id, b: caro.id, type: 'negocio', date: days(-10), status: 'dio_fruto' });
  await api('POST', '/api/request', { fromId: beto.id, need: 'un contador', status: 'abierto', date: days(-30) });

  const browser = await chromium.launch(); const errs = [];
  // Cada página lleva IDLE_PROBE, para que las esperas terminen apenas se aquieta
  const newContext = browser.newContext.bind(browser); browser.newContext = async (o) => { const c = await newContext(o); await c.addInitScript(IDLE_PROBE); return c; };
  const ctx = await browser.newContext({ locale: 'es-AR', viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true }); const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => d.accept());
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
  const allReqs = []; p.on('request', (r) => { if (r.url().includes('/api/all')) allReqs.push(r.url()); });
  const data = () => p.evaluate(() => fetch('/api/all').then((r) => r.json()));
  // Espera a que todas las páginas abiertas queden quietas: muchas partes manejan otra página además de p
  const idle = () => Promise.all(browser.contexts().flatMap((c) => c.pages()).map((pg) => settle(pg)));
  try {
    console.log('Entrar y Hoy');
    await p.goto(U); await p.fill('#pw', PW); await p.click('#flogin button'); await idle();
    ok(await p.locator('h1:has-text("Hoy")').count() === 1, 'entra a Hoy');
    ok(await p.locator('.card:has-text("Contale a Ana Abre")').count() === 1, 'cerrar el círculo: Ana presentó a Beto y su intro dio fruto');
    ok(await p.locator('.card:has-text("sigue necesitando un contador")').count() === 1, 'pedido de hace 30 días aparece como sin novedad');
    ok(await p.locator('.card:has-text("¿A qué se dedica Sofía Vacía")').count() === 1, 'pide completar el perfil vacío más cercano');

    console.log('Primeros pasos');
    ok(await p.locator('.ob:has-text("Armá tu red")').count() === 1 && await p.locator('.ob .ob-step.done').count() >= 1, 'Hoy muestra la guía con la agenda ya cargada');
    ok(await p.locator('.ob .ob-step.cur:has-text("más cercanos")').count() === 1 && /4 de 5/.test(await p.textContent('.ob')), 'el paso en curso es completar a los cercanos, con el avance');
    const talk = await api('POST', '/api/interaction', { date: days(-3), contactIds: [edu.id], summary: 'Café' }); await p.reload(); await idle(); // Edu (colega) es con quien más hablás
    await p.click('.ob [data-go=cercanos]'); await idle();
    { const names = await p.$$eval('#cerc-list .cerc', (xs) => xs.map((x) => x.dataset.name));
      ok(await p.locator('.section:has-text("Con los que más hablás")').count() === 1 && names[0].startsWith('ana') && names.findIndex((x) => x.startsWith('edu')) < names.findIndex((x) => x.startsWith('beto')), 'Tus más cercanos: primero los cercanos, después con los que más hablás'); }
    ok(await p.locator('[data-act=obenough]:has-text("Con 4 alcanza")').count() === 1, 'con 3 o más completos se puede dar el paso por hecho');
    { const before = await p.$$eval('#cerc-list .cerc', (xs) => xs.map((x) => x.dataset.name));
      await p.click('.cerc:has-text("Sofía Vacía")'); await idle(); await p.click('#fcerc [data-act=cercpick]'); await idle();
      ok(JSON.stringify(await p.$$eval('#cerc-list .cerc', (xs) => xs.map((x) => x.dataset.name))) === JSON.stringify(before), 'la lista no salta al abrir y cerrar a alguien'); }
    await api('DELETE', '/api/interaction/' + talk.id); // queda como antes para el resto de la prueba
    await p.click('.cerc:has-text("Sofía Vacía")'); await idle(); await p.fill('#cq-help', 'eventos'); await p.fill('#cq-seeks', 'sponsors'); await p.click('#fcerc button[type=submit]'); await idle();
    { const dd = await data(); const so = dd.contacts.find((c) => c.name === 'Sofía Vacía'); ok(so.canHelp === 'eventos' && so.seeks === 'sponsors' && so.closeness === 4, 'completar a un cercano desde la lista guarda qué ofrece y qué busca'); }
    await api('PUT', '/api/contact/' + sofi.id, { ...sofi, canHelp: '', seeks: '' }); await p.goto(U + '#/hoy'); await p.reload(); await idle(); // queda como antes para el resto de la prueba
    // o que lo cuente ella: desde la lista le manda el link de su ficha, queda "esperando" y cuando contesta, cuenta
    await p.goto(U + '#/cercanos'); await idle(); await p.click('.cerc:has-text("Sofía Vacía")'); await idle(); await p.click('#fcerc [data-act=cercclaim]'); await idle();
    { const msg = await p.inputValue('#cl-msg'); const tok = (msg.match(/\/ficha\/([\w-]+)/) || [])[1];
      ok(!!tok && await p.locator('[data-act=wa][data-src=cl-msg]').count() === 1, 'Tus más cercanos: "Que complete su ficha" arma el mensaje con su link');
      await p.keyboard.press('Escape'); await idle();
      ok(await p.locator('.cerc:has-text("Sofía Vacía"):has-text("Esperando que la complete")').count() === 1 && /1 esperando/.test(await p.textContent('.cerc-bar')), 'quien tiene el link figura esperando, y la barra cuenta cuántos');
      await fetch(U + 'api/public/ficha/' + tok, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ canHelp: 'eventos', seeks: 'sponsors' }) });
      await p.reload(); await idle(); await p.goto(U + '#/cercanos'); await idle();
      ok(/5 de 5/.test(await p.textContent('.cerc-bar')) && !/esperando/.test(await p.textContent('.cerc-bar')), 'cuando contesta, cuenta como completo'); }
    await api('PUT', '/api/contact/' + sofi.id, { ...sofi, canHelp: '', seeks: '' }); await p.goto(U + '#/hoy'); await p.reload(); await idle(); // queda como antes para el resto de la prueba
    await p.goto(U + '#/cercanos'); await idle(); await p.click('[data-act=obenough]'); await idle();
    ok((await p.evaluate(() => location.hash)) === '#/hoy' && await p.locator('.ob .ob-step.cur:has-text("más cercanos")').count() === 0 && await p.evaluate(() => localStorage.getItem('red.ob.enough')) === 'true', '"Con 4 alcanza" da el paso por hecho');
    await p.evaluate(() => localStorage.removeItem('red.ob.enough')); await p.reload(); await idle();
    await p.goto(U + '#/encuentro'); await idle(); await p.click('[data-act=epdue]:has-text("El viernes")');
    { const v = await p.inputValue('#e-pdue'); const wd = new Date(v + 'T12:00:00Z').getUTCDay(); await p.click('[data-act=epdue]:has-text("El viernes")');
      ok(wd === 5 && v > new Date().toISOString().slice(0, 10) && await p.inputValue('#e-pdue') === '', 'el pendiente de un encuentro tiene fechas rápidas (y tocar la elegida la saca)'); }
    await p.goto(U + '#/hoy'); await idle();
    await p.goto(U + '#/editar/nuevo'); await idle(); await p.click('#fc button[type=submit]'); await idle();
    ok(await p.isVisible('#f-name-err') && (await p.evaluate(() => location.hash)) === '#/editar/nuevo', 'sin nombre no guarda y lo dice');
    ok(!(await p.isVisible('#f-by-q')) && await p.isVisible('#f-help'), 'el alta arranca corta: lo demás está en Más detalles');
    await p.goto(U + '#/ajustes'); await idle();
    ok(await p.locator('.srow').count() >= 6 && await p.locator('[data-go="ajustes/datos"]').count() === 1, 'Ajustes es un índice por grupos');
    await p.click('[data-act=glos]'); await idle(); ok(await p.locator('#sheet:has-text("Temperatura")').count() === 1, 'el glosario explica las palabras de la app'); await p.click('#sheet [data-act=close]');
    await p.goto(U + '#/hoy'); await idle();

    console.log('Completar perfil con Claude');
    await p.click(`[data-act=profile][data-id="${sofi.id}"]`); await p.fill('#voice', 'Es contadora, busca clientes y juega al pádel');
    await p.click('[data-act=profai]'); await p.waitForFunction(() => document.getElementById('pf-help')?.value, null, { timeout: 5000 }).catch(() => {});
    ok(await p.inputValue('#pf-help') === 'impuestos', 'Claude ordena lo dictado en "ofrece"');
    await p.fill('#pf-rub', 'Contabilidad'); await p.click('#fprof button[type=submit]'); await idle();
    let d = await data(); const s2 = d.contacts.find((c) => c.id === sofi.id);
    ok(s2.seeks === 'clientes nuevos' && s2.rubros[0]?.name === 'Contabilidad', 'perfil guardado con rubro y búsqueda');

    console.log('Rubros escritos distinto');
    { const mus = [await api('POST', '/api/contact', { name: 'Mía Música', closeness: 2, rubros: [{ name: 'Música' }] }), await api('POST', '/api/contact', { name: 'Leo Músico', closeness: 2, rubros: [{ name: 'musica' }] }), await api('POST', '/api/contact', { name: 'Gus Guitarra', closeness: 2, rubros: [{ name: 'Músico', role: 'guitarrista' }] })];
      const r = await api('POST', '/api/ai/rubros', {});
      ok(r.map && r.map.musico === 'Música' && r.map.musica === 'Música' && !('rubro que no existe' in r.map), 'Claude junta el mismo rubro escrito distinto, sin inventar nombres');
      { const asked = () => calls.filter((c) => /ordenar los rubros/.test(c.allSys || '')).length; const n0 = asked();
        ok(n0 >= 1 && (await api('POST', '/api/ai/rubros', {})).map.musico === 'Música' && asked() === n0, 'sin rubros nuevos no se le vuelve a preguntar'); }
      await p.reload(); await idle(); await p.goto(U + '#/editar/nuevo'); await idle();
      await p.fill('#f-name', 'Ema Nueva'); await p.locator('.rb-n').first().pressSequentially('musi'); await idle();
      const sug = await p.$$eval('.rs-list .cp-item', (xs) => xs.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
      ok(sug[0] === 'Música 3 contactos' && !sug.some((x) => /Músico|musica/.test(x)), 'al escribir sugiere el rubro que ya usás, sin tildes y con un solo nombre: ' + sug.join(' | '));
      await p.locator('.rb-n').first().fill(''); await p.locator('.rb-n').first().pressSequentially('gastro'); await idle();
      ok(/^Gastronomía\s+sugerido/.test(await p.locator('.rs-list .cp-item').first().innerText().catch(() => '')), 'sugiere rubros genéricos que todavía no usás');
      await p.locator('.rb-n').first().fill(''); await p.locator('.rb-n').first().pressSequentially('MUSIC'); await idle(); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await idle();
      ok(await p.inputValue('.rb-n') === 'Música' && await p.locator('.rs-list').count() === 0, 'con el teclado se elige una sugerencia (y Enter no manda el formulario)');
      await p.click('#fc button[type=submit]'); await idle();
      const dd = await data(); const ema = dd.contacts.find((c) => c.name === 'Ema Nueva');
      ok(ema && ema.rubros[0]?.name === 'Música', 'se guarda con el nombre del rubro que ya tenías');
      await p.goto(U + '#/editar/' + ema.id); await idle(); await p.locator('.rb-n').first().fill('musico'); await p.click('#fc button[type=submit]'); await idle();
      ok((await data()).contacts.find((c) => c.id === ema.id).rubros[0]?.name === 'Música', 'escrito de otra forma, queda como el que ya tenías');
      ok(await p.locator('.tag:has-text("Música")').count() >= 1 && await p.locator('.tag:has-text("musico")').count() === 0, 'la ficha muestra el rubro con su nombre de siempre');
      // mientras cargás a alguien: un rubro nuevo que parece uno tuyo escrito de otra forma
      await p.goto(U + '#/editar/nuevo'); await idle(); await p.locator('.rb-n').first().fill('Musicista'); await p.locator('.rb-r').first().click(); await idle();
      ok(await p.locator('.rb-hint:has-text("¿Es lo mismo que Música?")').count() === 1, 'al cargar a alguien, avisa si el rubro nuevo parece uno que ya tenés');
      await p.click('[data-act=rbsame]'); await idle();
      ok(await p.inputValue('.rb-n') === 'Música' && await p.locator('.rb-hint').count() === 0, 'un toque y usa el que ya tenías');
      await p.locator('.rb-n').first().fill('Pastelería'); await p.locator('.rb-r').first().click(); await idle();
      ok(await p.locator('.rb-hint').count() === 0, 'si es un rubro nuevo de verdad, no dice nada');
      // rubros parecidos → un grupo más amplio
      const pin = [await api('POST', '/api/contact', { name: 'Pía Pintora', closeness: 2, rubros: [{ name: 'Pintura', role: 'acuarelista' }] }), await api('POST', '/api/contact', { name: 'Pablo Pintor', closeness: 2, rubros: [{ name: 'Pintura' }, { name: 'Docencia' }] })];
      const fr = await api('POST', '/api/ai/rubros', {});
      ok(fr.fams?.[0]?.name === 'Arte' && fr.fams[0].members.join() === 'Pintura,Música', 'Claude propone juntar rubros parecidos en uno más amplio');
      await p.evaluate(() => { window.RedApp.S.dirty = false; }); await p.reload(); await idle(); await p.goto(U + '#/red'); await idle();
      ok(/Pintura y Música.*Arte/.test(await p.locator('.banner[data-act=supopen]').innerText().catch(() => '')), 'el mapa sugiere juntarlos');
      await p.click('[data-act=supmapno]'); await idle();
      ok(await p.locator('.banner[data-act=supopen]').count() === 0 && (await data()).settings.superMapNo.includes('arte'), 'la idea se cierra en el mapa con la cruz');
      await p.reload(); await idle(); await p.goto(U + '#/red'); await idle();
      ok(await p.locator('.banner[data-act=supopen]').count() === 0, 'y no vuelve al mapa');
      await p.goto(U + '#/dinamicas'); await idle();
      ok(await p.locator('.sup-card:has-text("Expresiones artísticas")').count() === 1, 'Dinámicas muestra la sugerencia con el porqué');
      await p.click('.sup-card [data-act=supopen]'); await idle();
      ok(/Arte pasa a ser el rubro principal de 6 personas/.test(await p.textContent('#sp-sum')), 'antes de juntar, dice qué va a pasar: ' + await p.textContent('#sp-sum'));
      await p.locator('.sp-m').nth(0).uncheck(); await idle();
      ok(/de 4 personas/.test(await p.textContent('#sp-sum')), 'se puede dejar afuera un rubro');
      await p.locator('.sp-m').nth(0).check(); await p.click('#fsuper button[type=submit]'); await idle();
      let dd2 = await data(); const rub = (n) => dd2.contacts.find((c) => c.name === n).rubros.map((r) => r.name + (r.role ? '/' + r.role : '')).join(',');
      ok(rub('Gus Guitarra') === 'Arte,Músico/guitarrista' && rub('Pía Pintora') === 'Arte,Pintura/acuarelista' && rub('Pablo Pintor') === 'Arte,Pintura,Docencia' && rub('Leo Músico') === 'Arte,musica', 'al aceptar, el grupo amplio pasa a ser el principal y el de antes queda segundo');
      ok(await p.locator('.sup-card').count() === 0, 'y la sugerencia ya no aparece');
      await p.click('#toast button'); await idle(); dd2 = await data();
      ok(rub('Gus Guitarra') === 'Músico/guitarrista' && rub('Pablo Pintor') === 'Pintura,Docencia', 'Deshacer lo deja como estaba');
      await p.click('.sup-card [data-act=superno]'); await idle();
      ok(await p.locator('.sup-card').count() === 0 && (await data()).settings.superNo.includes('arte'), '"Ahora no" la saca y no vuelve');
      await api('PUT', '/api/settings', { superNo: [], superMapNo: [] });
      for (const c of [...mus, ema, ...pin]) { await api('DELETE', '/api/contact/' + c.id); await api('DELETE', `/api/contact/${c.id}?hard=1`); } // queda como antes para el resto de la prueba
      await p.goto(U + '#/hoy'); await p.reload(); await idle(); }

    console.log('Cerrar el círculo y pedido sin novedad');
    await p.click('[data-act=thank]'); await idle(); ok((await p.inputValue('#th-msg')).includes('gracias a que me presentaste a Beto Local'), 'mensaje de agradecimiento listo');
    await p.click('#sheet [data-act=thankdone]'); await idle();
    d = await data(); ok((d.intros[0].thanked || []).includes(ana.id), 'queda anotado que le contaste');
    await p.click('[data-act=stalekeep]'); await idle(); d = await data(); ok(!!d.requests[0].checkedAt, '"Sigue" pospone la pregunta');

    console.log('Recordatorio en la ficha');
    await p.goto(U + '#/contacto/' + caro.id); await idle();
    await p.click('[data-act=newremind]'); await p.fill('#rm-why', 'preguntarle por el local'); await p.fill('#rm-due', days(0)); await p.fill('#rm-time', '09:30'); await p.click('#fremind button[type=submit]'); await idle();
    d = await data(); const rem = d.tasks.find((t) => t.type === 'escribir');
    ok(rem && rem.title === 'Escribirle a Caro: preguntarle por el local' && rem.time === '09:30' && rem.contactId === caro.id, 'recordatorio guardado con motivo, fecha y hora');
    await p.goto(U + '#/hoy'); await idle(); await p.click('[data-act=remwrite]'); await idle();
    ok((await p.textContent('#rc-why')).includes('preguntarle por el local'), 'Escribirle abre el mensaje con el motivo');
    await p.click('#sheet [data-act=rcdone]'); await idle(); d = await data(); ok(d.tasks.find((t) => t.id === rem.id).done === true, 'registrar el mensaje cierra el recordatorio');

    console.log('Contacto nuevo presentado por alguien');
    await p.goto(U + '#/editar/nuevo'); await idle(); await p.fill('#f-name', 'Dani Nuevo'); await p.click('#f-more summary'); await p.fill('#f-by-q', 'ana ab'); await idle(); await p.press('#f-by-q', 'Enter'); await p.click('#fc button[type=submit]'); await idle();
    d = await data(); const dani = d.contacts.find((c) => c.name === 'Dani Nuevo');
    ok(d.relations.some((r) => [r.a, r.b].sort().join() === [dani.id, ana.id].sort().join()), 'se crea el vínculo con quien lo presentó');

    console.log('Árbol de presentaciones');
    await p.goto(U + '#/arbol'); await idle(); ok((await p.locator('.card:has-text("Ana Abre")').first().innerText()).includes('2 en total'), 'Ana aparece con 2 presentados');
    await p.goto(U + '#/arbol/' + ana.id); await idle(); ok((await p.locator('ul.tree').first().innerText()).includes('Beto Local'), 'subárbol de Ana');

    console.log('Descartar y lo aprendido');
    await p.goto(U + '#/conectar'); await idle();
    if (await p.locator('[data-act=dismiss]').count()) {
      ok(/Chance de que sirva: (alta|media|baja)/.test(await p.locator('.card:has([data-act=dismiss])').first().innerText()), 'cada sugerencia dice qué chance tiene de servir');
      await p.click('[data-act=dismiss] >> nth=0'); await p.fill('#dw-note', 'Compiten por los mismos clientes'); await p.click('[data-act=dismisswhy][data-v=sin-sentido]'); await idle();
      { const all = await api('GET', '/api/all'); const it = all.intros.find((i) => i.status === 'descartada' && i.why === 'sin-sentido');
        ok(it?.note === 'Compiten por los mismos clientes', 'al descartar se guarda el motivo que escribió el usuario');
        const n0 = calls.length; await api('POST', '/api/ai/ask', { question: '¿a quién presento?' });
        ok(calls.slice(n0).some((c) => /motivo del usuario: \\"Compiten por los mismos clientes/.test(c.body || '')), 'el motivo escrito le llega a Claude');
        ok(!!it && it.sig && it.sig.v === 1 && typeof it.sig.biz === 'number' && typeof it.sig.cl === 'number' && Array.isArray(it.tokens) && it.tokens.length > 0, 'la intro descartada guarda las señales del momento y sus palabras');
        ok(Array.isArray(all.settings.sugLog) && all.settings.sugLog.length > 0 && all.settings.sugLog.every((x) => /^\d+-\d+$/.test(x.k) && x.n >= 1 && x.sig), 'queda anotado qué sugerencias se mostraron'); }
      await p.goto(U + '#/ajustes/sugerencias'); await idle();
      ok((await p.locator('.section:has-text("Chance de que una intro sirva") + .card').innerText()).includes('Aprendió de 1 intro tuya'), 'el predictor cuenta de cuántas intros aprendió');
      ok((await p.locator('.section:has-text("Lo que aprendí") + .card').textContent()).includes('Compiten por los mismos clientes'), 'Ajustes muestra los motivos escritos al descartar');
      await p.click('[data-act=sharestats]'); await idle();
      { const st = (await api('GET', '/api/all')).settings; ok(st.shareStats === true && st.collective && Object.keys(st.collective).length === 0, 'al sumarse a lo colectivo no recibe cruces que aportó una sola persona'); }
      await p.click('[data-act=sharestats]'); await idle();
      { const st = (await api('GET', '/api/all')).settings; ok(st.shareStats === false && st.collective === null, 'apagado, no comparte ni recibe'); }
      await p.goto(U + '#/ajustes/sugerencias'); await idle(); ok(await p.locator('.section:has-text("Lo que aprendí") + .card .tag').count() > 0, 'Resumen muestra las palabras que pesan menos');
      await p.click('[data-act=unlearnall]'); await idle(); { const t = await p.locator('.section:has-text("Lo que aprendí") + .card').textContent(); ok(t.includes('Todavía nada') && !t.includes('Compiten por'), 'olvidar todo lo aprendido (también los motivos escritos)'); }
    } else ok(false, 'había sugerencias para descartar');

    console.log('Ciudad y país');
    await p.goto(U + '#/editar/' + beto.id); await idle(); await p.fill('#f-city', 'Montevideo'); await p.fill('#f-country', 'Uruguay'); await p.click('#fc button[type=submit]'); await idle();
    ok((await p.locator('[data-act=placesearch]').first().innerText()).includes('Montevideo, Uruguay'), 'la ficha muestra ciudad y país');
    await p.goto(U + '#/buscar'); await idle(); await p.click('[data-act=selmode]'); await p.click(`[data-act=selt][data-id="${caro.id}"]`); await p.click(`[data-act=selt][data-id="${ana.id}"]`);
    await p.click('[data-act=bulk][data-v=place]'); await p.fill('#bp-city', 'Montevideo'); await idle();
    ok(await p.inputValue('#bp-country') === 'Uruguay', 'al elegir una ciudad conocida completa el país');
    await p.click('#fbulkplace button[type=submit]'); await idle();
    d = await data(); ok(d.contacts.filter((c) => c.city === 'Montevideo' && c.country === 'Uruguay').length === 3, 'cambio de lugar en lote');
    await p.click('[data-act=selmode]'); await idle(); await p.click('[data-act=searchf][data-v="place:Montevideo"]'); await idle();
    ok((await p.textContent('#rcount')).startsWith('3 '), 'filtro por ciudad en Buscar');
    await p.goto(U + '#/dinamicas'); await idle(); ok(await p.locator('.section:has-text("Dónde está tu red") + .card:has-text("Uruguay")').count() === 1, 'Dinámicas muestra dónde está tu red');
    await p.goto(U + '#/red'); await idle(); if (await p.locator('[data-act=mapadv]').count()) { await p.click('[data-act=mapadv]'); await idle(); } ok(await p.locator('#colorby option[value=pais]').count() === 1, 'el mapa se puede colorear por país');

    console.log('Zoom en mapas');
    await p.goto(U + '#/red'); await idle();
    const svgSel = '#mapbox svg'; const vb = () => p.getAttribute(svgSel, 'viewBox'); const vb0 = await vb();
    const box = await p.locator(svgSel).boundingBox(); const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await p.mouse.move(cx, cy); await p.mouse.wheel(0, -400); await idle();
    const vb1 = await vb(); ok(+vb1.split(' ')[2] < +vb0.split(' ')[2], 'la rueda acerca el mapa');
    await p.mouse.wheel(0, 2000); await idle(); ok(await vb() === vb0, 'la rueda aleja hasta ver todo');
    const cdp = await ctx.newCDPSession(p); const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i })) });
    await touch('touchStart', [[cx - 20, cy], [cx + 20, cy]]); for (let k = 1; k <= 5; k++) await touch('touchMove', [[cx - 20 - k * 12, cy], [cx + 20 + k * 12, cy]]); await touch('touchEnd', []); await idle();
    const vb2 = await vb(); ok(+vb2.split(' ')[2] < +vb0.split(' ')[2] * 0.7, 'pellizcar con dos dedos acerca');
    await touch('touchStart', [[cx, cy]]); await touch('touchEnd', []); await idle(); await touch('touchStart', [[cx, cy]]); await touch('touchEnd', []); await idle();
    ok(await vb() === vb0, 'doble toque vuelve a ver todo');

    console.log('Intro con link para responder');
    await api('PUT', '/api/settings', { myName: 'Gus' });
    await p.goto(U + '#/conectar'); await idle();
    await p.evaluate(([a, b]) => { const x = document.createElement('button'); x.dataset.act = 'intro'; x.dataset.a = a; x.dataset.b = b; x.dataset.t = 'negocio'; x.dataset.why = 'Edu busca local y Beto tiene uno'; document.body.append(x); x.click(); x.remove(); }, [String(beto.id), String(edu.id)]); await idle();
    await p.click('[data-act=optinlink][data-side=a]'); await idle();
    const link = ((await p.inputValue('#ia-a')).match(/https?:\/\/\S+\/si\/[\w-]+/) || [])[0];
    ok(!!link, 'el mensaje lleva el link para responder');
    const pub = await (await browser.newContext({ locale: 'es-AR' })).newPage(); await pub.goto(link); await settle(pub);
    ok((await pub.textContent('main')).includes('Gus te quiere presentar a alguien') && (await pub.textContent('main')).includes('Edu Busca'), 'la página pública muestra quién y por qué (sin entrar a la app)');
    await pub.fill('#note', 'dale, la semana que viene'); await pub.click('button.yes'); await settle(pub);
    ok((await pub.textContent('main')).includes('Genial'), 'responder sí desde el link');
    d = await data(); let it = d.intros.find((i) => i.status === 'consultando' && [i.a, i.b].sort().join() === [beto.id, edu.id].sort().join());
    ok(it && it.aOk === true && it.optin.a.note === 'dale, la semana que viene', 'la respuesta queda anotada en la intro');
    const { aOk, ...stale } = it; await api('PUT', `/api/intro/${it.id}`, { ...stale, bAsked: true });
    d = await data(); it = d.intros.find((i) => i.id === it.id); ok(it.aOk === true && it.optin.a.answer === 'si', 'guardar una copia vieja no borra la respuesta del link');
    await p.reload(); await idle(); await p.goto(U + '#/conectar'); await idle();
    await p.evaluate(([a, b]) => { const x = document.createElement('button'); x.dataset.act = 'intro'; x.dataset.a = a; x.dataset.b = b; document.body.append(x); x.click(); x.remove(); }, [String(beto.id), String(edu.id)]); await idle();
    ok((await p.textContent('#sheet')).includes('Respondió por el link: sí'), 'la app muestra que respondió por el link');
    await p.click('#sheet [data-act=close]');
    await p.evaluate(([a, b]) => { const x = document.createElement('button'); x.dataset.act = 'intro'; x.dataset.a = a; x.dataset.b = b; document.body.append(x); x.click(); x.remove(); }, [String(edu.id), String(beto.id)]); await idle();
    ok((await p.locator('label[for=ia-a]').textContent()).includes('Beto') && (await p.textContent('#sheet')).includes('Respondió por el link: sí'), 'abierta al revés, cada lado sigue siendo el mismo');
    await p.click('#sheet [data-act=close]');
    await pub.goto(U + 'si/token-que-no-existe-123'); ok((await pub.textContent('body')).includes('ya no existe'), 'un link inventado no muestra nada');
    await pub.close();

    console.log('Viajes');
    await p.goto(U + '#/viajes'); await idle(); await p.click('[data-act=newtrip]'); await p.fill('#tr-city', 'Montevideo'); await p.fill('#tr-country', 'Uruguay'); await p.fill('#tr-from', days(5)); await p.fill('#tr-to', days(8)); await p.click('#ftrip button[type=submit]'); await idle();
    ok(/Para ver · 3/.test(await p.textContent('.wrap')), 'el viaje muestra a los 3 que viven ahí');
    await p.click('[data-act=tripseen] >> nth=0'); await idle(); d = await data();
    ok(d.trips[0].seen.length === 1 && d.interactions.some((i) => i.summary === 'Nos vimos en Montevideo'), '"Lo vi" lo anota como encuentro');
    await p.click('[data-act=tripwrite] >> nth=0'); await idle(); ok((await p.inputValue('#rc-msg')).includes('Voy a estar en Montevideo'), 'mensaje listo para avisar que vas'); await p.click('#sheet [data-act=close]');
    await p.click('[data-act=tripai]'); await idle(); ok(await p.locator('[data-act=tripai]:has-text("Pensar de nuevo")').count() === 1, 'Claude piensa el viaje');
    await p.goto(U + '#/hoy'); await idle(); ok(await p.locator('.card:has-text("Viajás a Montevideo en 5 días")').count() === 1, 'Hoy avisa del viaje que se viene');

    console.log('Eventos');
    await p.goto(U + '#/eventos'); await idle(); await p.click('[data-act=newgathering]'); await p.fill('#ga-t', 'Cumbre Fintech'); await p.fill('#ga-d', days(0)); await p.click('#fgath button[type=submit]'); await idle();
    await p.click('[data-act=gathatt]'); await p.fill('#att-paste', 'Ana Abre\nCaro Chef\nZoe Nueva'); await p.fill('#att-q', 'beto'); await idle();
    ok(await p.locator('.att-row:visible').count() === 1, 'buscar en la lista de tu red');
    await p.check(`.att-c[value="${beto.id}"]`); await p.click('#fatt button[type=submit]'); await idle();
    ok(/Van de tu red · 3/.test(await p.textContent('.wrap')) && (await p.textContent('.wrap')).includes('No están en tu red: Zoe Nueva'), 'pegar la lista de asistentes encuentra a los conocidos');
    await p.click('[data-act=gathcreate]'); await idle(); d = await data(); const zoe = d.contacts.find((c) => c.name === 'Zoe Nueva');
    ok(zoe && d.gatherings[0].attendees.includes(zoe.id), 'los que no estaban se agregan como contactos');
    await p.check(`.ev-met[value="${zoe.id}"]`); await p.check(`.ev-met[value="${ana.id}"]`); await p.click('[data-act=gathmet]'); await idle();
    d = await data(); ok(d.interactions.some((i) => i.summary === 'En Cumbre Fintech' && i.contactIds.length === 2), 'con quién hablaste queda como encuentro');
    await p.click('[data-act=gathwrite] >> nth=0'); await idle(); ok((await p.inputValue('#rc-msg')).includes('verte en Cumbre Fintech'), 'mensaje de seguimiento listo');
    await p.click('#sheet [data-act=rcdone]'); await idle(); await p.click('[data-act=gathtasks]'); await idle();
    d = await data(); ok(d.gatherings[0].followed.length === 1 && d.tasks.filter((t) => t.gatherId === d.gatherings[0].id).length === 1, 'seguimientos: uno escrito, pendiente para el otro');

    console.log('Borrar para siempre e intros cerradas');
    await api('DELETE', `/api/contact/${zoe.id}`); const purged = await api('DELETE', `/api/contact/${zoe.id}?hard=1`);
    d = await data(); ok(purged.ok && !d.trash.some((c) => c.id === zoe.id) && !d.gatherings[0].attendees.includes(zoe.id) && !d.gatherings[0].met.includes(zoe.id), 'borrar para siempre lo saca también de eventos');
    { const it2 = d.intros.find((i) => i.optin && i.status === 'consultando'); await api('PUT', `/api/intro/${it2.id}`, { ...it2, status: 'descartada' });
      const tok = it2.optin.a.token; const r = await fetch(U + 'api/public/optin/' + tok, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ answer: 'no' }) });
      ok(r.status === 409, 'una intro cerrada no acepta respuestas por link'); }

    console.log('Copiloto');
    await p.goto(U + '#/conectar'); await idle();
    await p.fill('#ask', '¿A quién le presento a Ana? (lento)'); await p.click('[data-act=ask]'); await shows(p, '#jobs:not(.hidden)');
    ok(/#\/copiloto/.test(p.url()) && await p.locator('.msg.me:has-text("presento a Ana")').count() === 1, 'preguntar desde Conectar abre el copiloto con la pregunta');
    ok(await p.locator('#jobs:not(.hidden)').count() === 1, 'se ve que Claude está pensando');
    await p.click('.nav [data-go=red]'); await shows(p, '#toast:has-text("El copiloto te respondió")'); await idle();
    ok(/#\/red/.test(p.url()) && await p.locator('#toast:has-text("El copiloto te respondió")').count() === 1, 'cambiar de pestaña no corta el pedido: avisa al terminar');
    ok(await p.locator('#jobs.hidden').count() === 1, 'al terminar deja de decir que está pensando');
    await p.click('#toast button'); await idle();
    ok(/#\/copiloto/.test(p.url()) && await p.locator('.answer:has-text("Respuesta lenta")').count() === 1, '"Ver" vuelve a la conversación con la respuesta');
    await p.fill('#chat-q', '¿Y a Beto? (lento)'); await p.click('#fchat button[type=submit]'); await shows(p, '#jobs:not(.hidden)'); await p.reload(); await idle();
    ok(await p.locator('.answer:has-text("Respuesta lenta")').count() === 2 && await p.locator('.msg.me').count() === 2, 'si la app se recarga, retoma el pedido y la conversación sigue ahí');
    await p.fill('#chat-q', 'anotá que conocí a Nico, sommelier'); await p.click('#fchat button[type=submit]'); await idle();
    ok(await p.locator('.chat-act').count() === 2 && await p.locator('.chat-act:has-text("Crear el contacto Nico Nuevo")').count() === 1 && await p.locator('.answer:has-text("Caro Chef")').count() === 1, 'el copiloto consulta la red y propone acciones');
    ok(!(await data()).contacts.some((c) => c.name === 'Nico Nuevo'), 'lo que propone no se hace hasta que lo confirmás');
    await p.click('[data-act=chatdo][data-k=all]'); await idle();
    { const dd = await data(); const nico = dd.contacts.find((c) => c.name === 'Nico Nuevo'); const tk = nico && dd.tasks.find((t) => t.contactId === nico.id && t.title === 'Escribirle a Nico');
      ok(!!nico && !!tk && await p.locator('.chat-act:has-text("Hecho")').count() === 2, 'al confirmar crea el contacto y el pendiente que dependía de él');
    ok(await p.locator('.answer:has-text("Mensaje listo para Nico")').count() === 1 && await p.locator('.answer:has-text("Te dejé listo el contacto")').count() === 1, 'lo que escribió antes de usar una herramienta (un mensaje redactado) también se muestra');
    { const sys = calls.filter((c) => c.tools).at(-1)?.sys || '';
      ok(sys.includes('INTROS YA HECHAS, POSPUESTAS O DESCARTADAS') && sys.includes('SUGERENCIAS DE LA APP'), 'el copiloto sabe qué intros ya pasaron y ve las sugerencias de la app'); }
      if (tk) await api('DELETE', '/api/task/' + tk.id); if (nico) await api('DELETE', `/api/contact/${nico.id}?hard=1`); }
    await p.click('[data-act=chatnew]'); await idle();
    ok(await p.locator('.msg').count() === 0 && await p.locator('[data-act=chatq]').count() >= 3, '"Nueva" empieza otra conversación');
    await p.fill('#chat-q', '¿Qué tengo hoy? (sobrecarga)'); await p.click('#fchat button[type=submit]'); await idle();
    ok(ext.overloaded === 1 && await p.locator('.answer').count() === 1 && await p.locator('.msg.err').count() === 0, 'si la API de Claude está sobrecargada, reintenta sola y contesta');
    await p.click('[data-act=chatnew]'); await idle();
    await p.fill('#chat-q', 'anotá que conocí a Nico, sommelier (cortar)'); await p.click('#fchat button[type=submit]'); await idle();
    ok(await p.locator('.answer:has-text("Se cortó la conexión con Claude")').count() === 1 && await p.locator('.answer:has-text("Mensaje listo para Nico")').count() === 1 && await p.locator('.chat-act').count() === 2, 'si Claude se cae después de proponer, quedan el texto y las acciones que ya había armado');
    await p.click('[data-act=chatnew]'); await idle();

    console.log('Sugerencias: lo de Claude que quedó viejo y las intros que llegan sin señales');
    { const zoe = await api('POST', '/api/contact', { name: 'Zoe Sommelier', closeness: 3, canHelp: 'vinos naturales' });
      const ivan = await api('POST', '/api/contact', { name: 'Iván Bodega', closeness: 3, seeks: 'proveedor de vinos', seeksAt: days(0) });
      await api('POST', '/api/ai/match');
      const card = () => p.locator('.card:has-text("Zoe Sommelier × Iván Bodega")');
      await p.goto(U + '#/hoy'); await p.reload(); await idle(); await p.goto(U + '#/conectar'); await idle();
      ok(await card().count() === 1 && /bodega de Iván necesita/.test(await card().innerText()), 'la intro que propuso Claude aparece con su razón');
      await api('PUT', '/api/contact/' + ivan.id, { ...ivan, seeks: '', seeksAt: days(0) });
      await p.reload(); await idle(); await p.goto(U + '#/conectar'); await idle();
      ok(await card().count() === 0, 'si lo que busca cambió desde que Claude lo leyó, su razón deja de mostrarse (y las reglas ya no la sugieren)');
      const it = await api('POST', '/api/intro', { a: zoe.id, b: ivan.id, type: 'negocio', reason: 'Desde el copiloto', date: days(0), status: 'propuesta', source: 'copiloto' });
      ok(!it.sig, 'la intro del copiloto llega sin señales');
      await p.reload(); await idle();
      { const got = (await data()).intros.find((i) => i.id === it.id);
        ok(!!got && got.sig && got.sig.bf === 1 && typeof got.sig.pf === 'number' && Array.isArray(got.tokens), 'la app le completa las señales y las palabras la primera vez que la ve'); }
      await api('DELETE', `/api/contact/${zoe.id}?hard=1`); await api('DELETE', `/api/contact/${ivan.id}?hard=1`); await api('POST', '/api/ai/match'); }

    console.log('Ritmo por persona');
    await p.goto(U + '#/contacto/' + ana.id); await idle();
    await p.click('[data-act=cadence]'); await idle(); await p.click('[data-act=cadset][data-v="90"]'); await idle();
    ok((await data()).contacts.find((c) => c.id === ana.id).cadence === 90 && /cada 3 meses/.test(await p.locator('[data-act=cadence]').innerText()), 'el ritmo se elige con un toque desde la ficha');
    await p.click('[data-act=cadence]'); await idle(); await p.click('[data-act=cadquiet]'); await idle();
    ok((await data()).contacts.find((c) => c.id === ana.id).quiet === true && await p.locator('.big:has-text("En pausa")').count() === 1, 'se puede dejar de recibir avisos por una persona');
    await p.click('[data-act=cadence]'); await idle(); await p.click('[data-act=cadset][data-v="0"]'); await idle();
    { const c = (await data()).contacts.find((x) => x.id === ana.id); ok(!c.cadence && !c.quiet && /una vez por mes/.test(await p.locator('[data-act=cadence]').innerText()), 'y volver al ritmo de su cercanía'); }
    await api('PUT', '/api/settings', { cadences: { 4: 21 } });
    ok((await data()).settings.cadences[4] === 21 && (await data()).settings.cadences[5] === 14, 'el ritmo de cada cercanía se puede cambiar');
    await api('PUT', '/api/settings', { cadences: {} });

    console.log('Conector MCP');
    { const mk = await api('POST', '/api/tokens', { name: 'Claude', scope: 'mcp' }); const sk = await api('POST', '/api/tokens', { name: 'Siri' });
      const rpc = async (tok, body) => { const r = await fetch(U + 'mcp/' + tok, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
      const call = (name, args) => rpc(mk.token, { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } }).then((r) => r.json.result);
      ok((await rpc(sk.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status === 401 && (await rpc('red_' + '0'.repeat(40), { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status === 401, 'el token de un atajo (o uno inventado) no sirve para leer la red');
      const init = await rpc(mk.token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } } });
      const hdr = await fetch(U + 'mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + mk.token }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) }).then((r) => r.json());
      ok(init.json.result.protocolVersion === '2025-06-18' && hdr.result.tools.length >= 10 && hdr.result.tools.every((t) => t.inputSchema && t.description), 'el conector se presenta y lista sus herramientas (token en la URL o en el header)');
      ok((await rpc(mk.token, { jsonrpc: '2.0', method: 'notifications/initialized' })).status === 202, 'las notificaciones no esperan respuesta');
      const priv = await api('POST', '/api/contact', { name: 'Priscila Vedada', private: true, canHelp: 'cocina' });
      const found = await call('buscar_contactos', { consulta: 'cocina' });
      ok(/Caro Chef/.test(found.content[0].text) && !/Priscila/.test(found.content[0].text) && (await call('ver_contacto', { id: priv.id })).isError === true, 'Claude encuentra gente por lo que hace, y nunca ve a los privados');
      await api('DELETE', `/api/contact/${priv.id}?hard=1`);
      const made = await call('crear_pendiente', { titulo: 'Desde Claude', contacto_id: ana.id, fecha: days(3) });
      const tk = (await data()).tasks.find((t) => t.title === 'Desde Claude');
      ok(made.isError === false && !!tk && tk.contactId === ana.id, 'desde Claude se puede anotar un pendiente');
      if (tk) await api('DELETE', '/api/task/' + tk.id);
      ok((await fetch(U + '.well-known/oauth-authorization-server')).status === 404, 'no anuncia OAuth: se entra con el token');
      for (const t of await api('GET', '/api/tokens')) if ([mk.id, sk.id].includes(t.id)) await api('DELETE', '/api/tokens/' + t.id);
      ok((await rpc(mk.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status === 401, 'al revocar el token, el conector deja de andar'); }

    console.log('Gasto de IA');
    { const post = (url, body) => fetch(U + url.replace(/^\//, ''), { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
      const msgs = () => calls.filter((c) => c.kind === 'message');
      // lo automático va por lotes
      const nb = calls.filter((c) => c.kind === 'batch').length;
      const lote = await api('POST', '/api/contact', { name: 'Lola Lote', closeness: 2, canHelp: 'etiquetas' });
      let tagged; for (let t = Date.now(); Date.now() - t < 12000; await sleep(300)) { tagged = (await data()).contacts.find((c) => c.id === lote.id); if ((tagged.ai?.offers || []).length) break; } // el servidor etiqueta por su cuenta a los 4 s, por lotes
      ok(calls.filter((c) => c.kind === 'batch').length > nb && calls.some((c) => c.kind === 'results') && (tagged.ai?.offers || [])[0] === 'por lote', 'el etiquetado automático va por lotes y las etiquetas llegan solas');
      { const r = (await api('GET', '/api/admin')).usage.routes.find((x) => x.route === 'etiquetado'); ok(!!r && r.cost > 0, 'lo pedido por lotes queda en el registro de gasto'); }
      await api('DELETE', `/api/contact/${lote.id}?hard=1`);
      // copiloto: modelo según el pedido y cache de la conversación
      let n = msgs().length; await post('/api/ai/agent', { message: '¿Qué pendientes tengo?' });
      ok(msgs().length === n + 1 && /haiku/.test(msgs().at(-1).model) && msgs().at(-1).cached, 'una consulta simple al copiloto va al modelo rápido, con la conversación marcada para cache');
      n = msgs().length; await post('/api/ai/agent', { message: 'anotá que conocí a Nico, sommelier' });
      ok(msgs().length === n + 2 && msgs().slice(-2).every((c) => /sonnet/.test(c.model) && c.cached && c.marks === 1), 'lo que cambia algo va al modelo principal, y cada vuelta lleva una sola marca de cache');
      await api('PUT', '/api/admin/settings', { agentFast: false }); await post('/api/ai/agent', { message: '¿Qué pendientes tengo?' });
      ok(/sonnet/.test(msgs().at(-1).model), 'el modelo rápido del copiloto se puede apagar'); await api('PUT', '/api/admin/settings', { agentFast: true });
      ok((await api('GET', '/api/admin')).agent.asks >= 3, 'queda la cuenta de pedidos al copiloto');
      // lo que no cambió no se vuelve a pedir
      n = msgs().length; const b1 = await (await post('/api/ai/brief', { contactId: beto.id })).json(); const b2 = await (await post('/api/ai/brief', { contactId: beto.id })).json();
      ok(msgs().length === n + 1 && b1.text === b2.text && msgs().at(-1).effort === 'low', 'un brief repetido sale de lo guardado, sin volver a llamar a Claude');
      await api('POST', '/api/interaction', { date: days(0), contactIds: [beto.id], summary: 'Café nuevo', pending: '' }); await post('/api/ai/brief', { contactId: beto.id });
      ok(msgs().length === n + 2, 'si hubo un encuentro nuevo, el brief se vuelve a armar');
      { const it = (await data()).interactions.find((i) => i.summary === 'Café nuevo'); if (it) await api('DELETE', '/api/interaction/' + it.id); }
      // presupuesto
      let adm = await api('GET', '/api/admin'); ok(adm.budget.spent > 0 && adm.settings.aiBudget === 30 && adm.settings.aiCapUsd === 5, 'la administración muestra el gasto del mes y los topes (sin elegir nada, el presupuesto es de US$ 30)');
      ok((await post('/api/admin/settings', {})).status === 404 && (await fetch(U + 'api/admin/settings', { method: 'PUT', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ aiBudget: 'mucho' }) })).status === 400, 'el presupuesto tiene que ser un monto');
      await api('PUT', '/api/admin/settings', { aiBudget: '0,01' }); n = msgs().length;
      ok((await post('/api/ai/brief', { contactId: ana.id })).status === 200 && msgs().length === n + 1, 'pasado el presupuesto, lo que pedís vos sigue andando');
      const nb2 = calls.filter((c) => c.kind === 'batch').length; const l2 = await api('POST', '/api/contact', { name: 'Tito Tarde', closeness: 2, canHelp: 'nada' }); await idle();
      ok(calls.filter((c) => c.kind === 'batch').length === nb2 && msgs().length === n + 1, 'pero las tareas automáticas quedan en pausa');
      await api('DELETE', `/api/contact/${l2.id}?hard=1`);
      await api('PUT', '/api/admin/settings', { aiBudgetHard: true });
      const cut = await post('/api/ai/agent', { message: 'hola' }); ok(cut.status === 429 && /presupuesto/.test((await cut.json()).error), 'con el corte total, tampoco sale lo tuyo');
      await api('PUT', '/api/admin/settings', { aiBudget: '', aiBudgetHard: false });
      ok((await post('/api/ai/agent', { message: 'hola' })).status === 200, 'sin presupuesto no hay corte');
      await p.goto(U + '#/admin'); await idle(); await p.click('[data-act=xtab][data-v=uso]'); await idle();
      ok(await p.locator('#xbudget').count() === 1 && await p.locator('#xcapusd').inputValue() === '5' && await p.locator('[data-act=xagentfast]').isChecked() && await p.locator('.row.small:has-text("Copiloto")').count() >= 1, 'los controles de gasto están en Administración');
      await p.fill('#xbudget', '20'); await p.click('[data-act=xbudget]'); await idle();
      ok(await p.locator('[role=progressbar]').count() === 1 && (await api('GET', '/api/admin')).settings.aiBudget === 20, 'al poner un presupuesto se ve cuánto va');
      await api('PUT', '/api/admin/settings', { aiBudget: '' }); }

    console.log('¿Quién hace…?');
    const gabi = await api('POST', '/api/contact', { name: 'Gabi Gastro', closeness: 3, seeks: 'un local comercial' });
    await p.goto(U + '#/buscar'); await p.reload(); await idle(); await p.fill('#q', 'local comercial'); await idle();
    await p.click('#results [data-act=wq]'); await idle();
    ok(/#\/quien/.test(p.url()) && await p.inputValue('#w-q') === 'local comercial', 'desde Buscar se pregunta quién hace eso');
    ok(await p.locator('.section:has-text("Lo hacen") + .who-card:has-text("Beto Local")').count() === 1, 'Beto ofrece local comercial: lo hace');
    ok(await p.locator('.who-card:has-text("Beto Local"):has-text("te lo presentó Ana Abre")').count() === 1, 'trae data relacionada: quién te lo presentó');
    ok(await p.locator('.section:has-text("Lo buscan")').count() === 1 && await p.locator(`.card:has-text("Gabi Gastro") [data-act=intro][data-a="${gabi.id}"][data-b="${beto.id}"]`).count() === 1, 'quien lo busca, con el botón para presentarlo a Beto');
    ok(await p.locator('.card:has-text("Edu Busca")').count() === 1 && await p.locator('.card:has-text("Edu Busca") [data-act=intro]').count() === 0, 'si ya hay intro con Beto, no la vuelve a ofrecer');
    await p.goto(U + '#/conectar'); await idle(); await p.fill('#w-q', 'cocina'); await p.press('#w-q', 'Enter'); await idle();
    ok(/#\/quien/.test(p.url()) && await p.locator('.who-card:has-text("Caro Chef")').count() === 1, 'desde Conectar también, con Enter');
    await p.click('[data-act=wai]'); await p.waitForSelector('.who-card .ai-tag', { timeout: 5000 }).catch(() => {});
    ok(await p.locator('.who-card:has-text("Caro Chef"):has-text("Es chef y busca socio")').count() === 1 && await p.locator('.who-card').count() === 1, 'con IA: explica por qué y descarta ids que no existen');
    ok(await p.locator('[data-act=wq][data-v="gastronomía"]').count() === 1, 'propone búsquedas afines');

    console.log('Contacto por voz');
    await p.goto(U + '#/hoy'); await idle(); await p.click('.capture [data-act=vcontact]'); await idle();
    ok(await p.locator('#vc-text').count() === 1, 'Hoy tiene el acceso para cargar un contacto por voz');
    await p.fill('#vc-text', 'Conocí a Juan Pérez en el cumple de Ana, es abogado societario, su WhatsApp es 11 5555 1234'); await p.click('[data-act=vcgo]');
    await p.waitForURL(/#\/contacto\/\d+/, { timeout: 6000 }).catch(() => {}); await idle();
    d = await data(); const juan = d.contacts.find((c) => c.name === 'Juan Pérez');
    ok(juan && juan.rubros[0]?.role === 'abogado societario' && juan.canHelp === 'armar sociedades para startups' && juan.city === 'Buenos Aires' && juan.birthday === '--04-03', 'Claude arma la ficha y se guarda sola');
    ok(juan && juan.methods.length === 3 && juan.phone === '+5491155551234' && juan.email === 'juan@estudio.com' && juan.methods.some((m) => m.type === 'other' && m.value === '123'), 'medios de contacto cargados (uno de tipo raro queda como "otro")');
    ok(juan && juan.introducedBy === ana.id && d.relations.some((r) => [r.a, r.b].sort().join() === [ana.id, juan.id].sort().join()), 'quien te lo presentó queda vinculado');
    ok(juan && p.url().endsWith('#/contacto/' + juan.id) && await p.locator('h1:has-text("Juan Pérez")').count() === 1, 'abre la ficha nueva');
    await p.click('#toast button'); await idle(); d = await data();
    ok(!d.contacts.some((c) => c.name === 'Juan Pérez') && !(d.trash || []).some((c) => c.name === 'Juan Pérez'), '"Deshacer" lo borra del todo');
    await p.click('.nav [data-go=red]'); await idle(); await p.click('[data-act=fab]'); await idle(); await p.click('#sheet [data-act=vcontact]'); await idle();
    await p.fill('#vc-text', 'Me crucé a Beto Local, ahora hace alquileres, su mail es beto arroba local punto com'); await p.click('[data-act=vcgo]');
    await p.waitForSelector('#sheet [data-act=vcmerge]', { timeout: 6000 }).catch(() => {});
    ok(await p.locator('#sheet h2:has-text("¿Es Beto Local?")').count() === 1, 'si ya lo tenés, pregunta antes de duplicarlo');
    await p.click('#sheet [data-act=vcmerge]'); await idle(); d = await data(); const b2 = d.contacts.find((c) => c.id === beto.id);
    ok(d.contacts.filter((c) => c.name === 'Beto Local').length === 1 && b2.email === 'beto@local.com' && /local comercial en Núñez, alquileres/.test(b2.canHelp) && b2.methods.some((m) => m.type === 'whatsapp'), 'suma los datos sin pisar lo que tenía');

    console.log('Selector de contactos');
    await p.goto(U + '#/contacto/' + beto.id); await idle(); await p.click('[data-act=addrel]'); await idle();
    const known = (await data()).relations.filter((r) => r.a === beto.id || r.b === beto.id).map((r) => (r.a === beto.id ? r.b : r.a));
    const listed = await p.$$eval('#sheet .cp-item[data-act=cppick]', (xs) => xs.map((x) => +x.dataset.id));
    ok(known.length && !known.some((x) => listed.includes(x)) && !listed.includes(beto.id), 'no ofrece a los que ya conoce (ni a él mismo)');
    ok(await p.locator('#sheet .cp-head:has-text("Sugeridos")').count() === 1, 'arranca con sugeridos');
    await p.fill('#rel-b-q', 'gabi'); await idle();
    ok(await p.locator('#sheet .cp-item[data-act=cppick]').count() === 1, 'se busca escribiendo');
    await p.press('#rel-b-q', 'Enter'); await p.fill('#rel-b-q', 'Hugo Recién'); await idle(); await p.click('#sheet [data-act=cpnew]'); await idle();
    ok(await p.locator('#sheet .cp-chip').count() === 2 && await p.locator('#rel-ok:has-text("Agregar 2 vínculos")').count() === 1, 'elegir varios, y sumar a alguien nuevo sin salir');
    await p.click('#rel-ok'); await idle(); d = await data(); const hugo = d.contacts.find((c) => c.name === 'Hugo Recién');
    const rel = (x, y) => d.relations.some((r) => [r.a, r.b].sort().join() === [x, y].sort().join());
    ok(hugo && rel(beto.id, gabi.id) && rel(beto.id, hugo.id), 'crea los vínculos con todos los elegidos');
    await p.setViewportSize({ width: 1366, height: 820 }); await idle();
    ok(await p.locator('.nav-add').isVisible() && !(await p.locator('.fab').isVisible()), 'en escritorio: barra lateral con Agregar, sin botón flotante');
    await p.click('[data-act=addrel]'); await idle(); const bb = await p.locator('#sheet .panel').boundingBox();
    ok(bb && bb.y > 40 && bb.y + bb.height < 780, 'en escritorio el panel queda centrado, no pegado abajo');
    await p.click('#sheet [data-act=close]'); await p.setViewportSize({ width: 402, height: 874 }); await idle();

    console.log('Red extendida');
    await p.goto(U + '#/contacto/' + ana.id); await idle(); await p.click('[data-act=extadd]'); await idle();
    await p.fill('#x-role', 'escribana'); await p.fill('#x-rel', 'cuñada'); await p.click('#fext button[type=submit]'); await idle();
    d = await data(); const esc1 = d.exts.find((e) => e.role === 'escribana');
    ok(esc1 && esc1.via === ana.id && esc1.status === 'ok', 'anota a quién conoce un contacto fuera de tu red');
    ok(await p.locator('.person:has-text("escribana")').count() === 1, 'aparece en su ficha');
    await p.goto(U + '#/quien'); await idle(); await p.fill('#w-q', 'escribana'); await p.press('#w-q', 'Enter'); await idle();
    ok(await p.locator('.section:has-text("Conocidos de tus contactos")').count() === 1 && await p.locator('[data-act=extintro]').count() >= 1, '¿Quién hace…? la encuentra vía quien la conoce');
    await p.fill('#w-q', 'veterinario'); await p.press('#w-q', 'Enter'); await idle();
    ok(await p.locator('[data-act=extask]').count() >= 1, 'si nadie lo hace, propone a quién preguntarle');
    await p.click('[data-act=extask] >> nth=0'); await idle();
    d = await data(); ok(d.exts.some((e) => e.status === 'pendiente' && e.role === 'veterinario'), 'queda pendiente la respuesta');
    if (await p.locator('#sheet [data-act=close]').count()) await p.click('#sheet [data-act=close] >> nth=0');
    await api('PUT', '/api/settings', { requestLink: 'new' }); const tok = (await data()).settings.requestLink.token;
    let pr = await fetch(U + 'conocidos/' + tok); ok(pr.ok && /A quién me podrías presentar/.test(await pr.text()), 'la página pública de conocidos abre');
    pr = await fetch(U + 'api/public/ext/' + tok, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Edu', contact: '', people: [{ role: 'dueño de una bodega +54 9 11 4444 5555', relation: 'primo', city: 'Mendoza' }] }) });
    d = await data(); const nx = d.exts.find((e) => e.status === 'nuevo');
    ok(pr.ok && nx && nx.role === 'dueño de una bodega', 'el link guarda lo que te contaron, sin teléfonos');
    await p.goto(U + '#/hoy'); await p.reload(); await idle();
    ok(await p.locator('.card:has-text("te contó que conoce a")').count() === 1, 'Hoy te pide confirmarlo');
    await p.click('[data-act=extaccept]'); await idle(); await p.fill('#x-via-q', 'Edu'); await idle(); await p.press('#x-via-q', 'Enter'); await idle();
    await p.click('#fext button[type=submit]'); await idle();
    d = await data(); const nx2 = d.exts.find((e) => e.id === nx.id); ok(nx2?.status === 'ok' && nx2?.via === edu.id, 'confirmado y anotado a quien lo conoce');
    await p.goto(U + '#/contacto/' + ana.id); await idle(); await p.click('.person:has-text("escribana")'); await idle(); await p.click('#sheet [data-act=extpromote]'); await idle();
    d = await data(); const nc = d.contacts.find((c) => c.name === 'Escribana');
    ok(nc && nc.introducedBy === ana.id && !d.exts.some((e) => e.id === esc1.id), 'pasarlo a contacto lo carga con quién te lo presentó');

    console.log('Grupo de WhatsApp');
    await p.goto(U + '#/importar'); await idle();
    await p.fill('#wa-text', '[1/2/25, 10:00:00] Ana Abre: hola\n[1/2/25, 10:01:00] Caro Chef: buenas\n[1/2/25, 10:02:00] Zeta Nadie: hey\n[1/2/25, 10:03:00] Edu Busca: dale');
    await p.click('[data-act=waparse]'); await idle();
    ok(await p.locator('#wa-res .wa-on').count() === 3 && await p.locator('#wa-res:has-text("Zeta Nadie")').count() === 1, 'reconoce a los del grupo que están en tu red');
    await p.click('[data-act=wasave]'); await idle();
    d = await data(); const relx = (x, y) => d.relations.some((r) => [r.a, r.b].sort().join() === [x, y].sort().join());
    ok(relx(ana.id, caro.id) && relx(caro.id, edu.id) && relx(ana.id, edu.id), 'anota que se conocen entre sí');

    console.log('Importar: el cargo sin empresa no se pierde, y el rubro sale del cargo');
    const imp = async (name, mimeType, text) => { await p.goto(U + '#/importar'); await p.reload(); await idle(); await p.setInputFiles('#imp-file', { name, mimeType, buffer: Buffer.from(text) }); await idle(); };
    await imp('lia.vcf', 'text/vcard', 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Lía Sola\r\nEMAIL:lia@sola-e2e.com\r\nTITLE:CFO\r\nEND:VCARD\r\n');
    ok(await p.locator('.imp-on').count() === 1 && await p.locator('.list-check:has-text("CFO")').count() === 1, 'vCard: la vista previa muestra el cargo');
    await p.click('[data-act=impsave]'); await idle();
    await imp('tito.csv', 'text/csv', 'First Name,Last Name,E-mail Address,Company,Job Title\nTito,Compras,tito@compras-e2e.com,,Jefe de compras\n');
    await p.click('[data-act=impsave]'); await idle();
    await imp('google.csv', 'text/csv', 'Name,Given Name,Family Name,E-mail 1 - Value,Organization Name,Organization Title\nVera Vino,Vera,Vino,vera@bodega-e2e.com,Bodega Sur,Enóloga\n');
    await p.click('[data-act=impsave]'); await idle();
    d = await data(); const lia = d.contacts.find((c) => c.name === 'Lía Sola'), tito = d.contacts.find((c) => c.name === 'Tito Compras'), vera = d.contacts.find((c) => c.name === 'Vera Vino');
    ok(vera && vera.company === 'Bodega Sur' && JSON.stringify(vera.rubros) === JSON.stringify([{ name: 'Gastronomía', role: 'Enóloga' }]), `Google: la empresa queda como empresa y el rubro sale del cargo, en tus palabras (${JSON.stringify(vera && vera.rubros)})`);
    ok(lia && JSON.stringify(lia.rubros) === JSON.stringify([{ name: 'Finanzas', role: 'CFO' }]), `vCard: guarda el cargo como rol y lo pone en tu rubro de Finanzas (${JSON.stringify(lia && lia.rubros)})`);
    ok(tito && JSON.stringify(tito.rubros) === JSON.stringify([{ name: '', role: 'Jefe de compras' }]) && tito.company === '', 'CSV: guarda el cargo aunque no haya empresa');
    await p.goto(U + '#/quien'); await idle(); await p.fill('#w-q', 'un cfo'); await p.press('#w-q', 'Enter'); await idle();
    ok(await p.locator('.card:has-text("Lía Sola")').count() >= 1, '¿Quién hace…? la encuentra por el cargo');
    await p.goto(U + '#/contacto/' + lia.id); await idle();
    ok(await p.locator('.tag:has-text("CFO")').count() === 1, 'la ficha muestra el cargo');
    await p.goto(U + '#/editar/' + lia.id); await idle(); await p.click('#fc button[type=submit]'); await idle();
    d = await data(); ok(JSON.stringify(d.contacts.find((c) => c.id === lia.id).rubros) === JSON.stringify([{ name: 'Finanzas', role: 'CFO' }]), 'editar y guardar no le borra el cargo');
    await api('DELETE', `/api/contact/${lia.id}?hard=1`); await api('DELETE', `/api/contact/${tito.id}?hard=1`); if (vera) await api('DELETE', `/api/contact/${vera.id}?hard=1`); // no cambian las cuentas del resto de la prueba

    console.log('Contacto automático y empresas');
    await api('PUT', '/api/contact/' + ana.id, { ...(await data()).contacts.find((c) => c.id === ana.id), methods: [{ type: 'whatsapp', value: '+54 9 11 5555 0001' }, { type: 'email', value: 'ana@abre.com' }] });
    await api('PUT', '/api/settings', { myEmails: ['yo@mio.com'] }); const tk = (await api('POST', '/api/tokens', { name: 'mail' })).token;
    const mr = await fetch(U + 'api/hook/email?token=' + tk, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ From: 'Yo <yo@mio.com>', To: 'Ana <ana@abre.com>', Subject: 'Propuesta', TextBody: 'hola' }) });
    d = await data(); ok((await mr.json()).logged && d.interactions.some((i) => i.summary === 'Mail: Propuesta' && i.contactIds.includes(ana.id)) && !d.inboxs.some((i) => /Propuesta/.test(i.text || '')), 'mail tuyo en copia oculta: queda anotado sin pasar por la bandeja');
    const pia = await api('POST', '/api/contact', { name: 'Pía Chat', closeness: 3 });
    await p.goto(U + '#/importar'); await p.reload(); await idle();
    await p.fill('#wa-text', `[2/1/25, 10:00:00] Pía Chat: hola\n[${new Date(Date.now() - 864e5).toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric', year: '2-digit' })}, 18:00:00] Yo: dale`);
    await p.click('[data-act=waparse]'); await idle();
    ok(await p.locator('#wa1-res:has-text("Pía Chat")').count() === 1 && await p.locator('[data-act=wa1save]').count() === 1, 'chat 1 a 1: reconoce con quién es');
    await p.click('[data-act=wa1save]'); await idle(); d = await data();
    ok(d.interactions.some((i) => i.source === 'whatsapp' && i.contactIds.includes(pia.id) && i.date === days(-1)), 'queda anotado con la fecha del último mensaje');
    await p.goto(U + '#/editar/' + edu.id); await idle(); await p.fill('#f-co', 'Mercado Libre'); await p.fill('#f-pco', 'Globant'); await p.click('#fc button[type=submit]'); await idle();
    d = await data(); ok(d.contacts.find((c) => c.id === edu.id).company === 'Mercado Libre', 'guarda la empresa');
    await p.goto(U + '#/quien'); await idle(); await p.fill('#w-q', 'globant'); await p.press('#w-q', 'Enter'); await idle();
    ok(await p.locator('.card:has-text("Edu Busca")').count() >= 1, '¿Quién hace…? encuentra a quien estuvo en una empresa');

    console.log('Objetivos, ronda y lo que te dio tu red');
    await p.goto(U + '#/objetivos'); await idle(); await p.click('[data-act=goaladd]'); await idle();
    await p.fill('#g-title', 'Abrir un restaurante'); await p.fill('#g-q', 'cocina, gastronómico'); await p.click('#fgoal button[type=submit]'); await idle();
    d = await data(); const goal = d.goals.find((g) => g.title === 'Abrir un restaurante');
    ok(goal && /#\/objetivo\//.test(p.url()) && await p.locator('.section:has-text("Lo hacen")').count() === 1, 'objetivo: muestra quién lo hace');
    await p.fill('#gn-text', 'vi dos locales'); await p.click('#fgoalnote button[type=submit]'); await idle();
    ok((await data()).goals.find((g) => g.id === goal.id).notes?.[0]?.text === 'vi dos locales', 'anota avances');
    await p.goto(U + '#/hoy'); await idle(); ok(await p.locator('.section:has-text("Tus objetivos")').count() === 1 && await p.locator('.card:has-text("Abrir un restaurante")').count() >= 1, 'Hoy muestra el próximo paso de cada objetivo');
    await p.goto(U + '#/ronda'); await idle(); const nR = await p.locator('[data-act=rondawrite]').count(); const nS = await p.locator('text=escrito ✓').count();
    ok(nR >= 1, 'la ronda propone gente para escribirle');
    await p.click('[data-act=rondawrite] >> nth=0'); await idle(); await p.click('#sheet [data-act=rcdone]'); await idle();
    ok(await p.locator('[data-act=rondawrite]').count() === nR - 1 && await p.locator('text=escrito ✓').count() === nS + 1, 'al escribirle queda marcado en la ronda');
    await p.goto(U + '#/dinamicas'); await idle(); ok(await p.locator('.section:has-text("Lo que te dio tu red")').count() === 1, 'Dinámicas: lo que te dio tu red por trimestre');

    console.log('Red de un socio');
    await p.goto(U + '#/ajustes/conexiones'); await idle();
    const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 8000 }).catch(() => null), p.click('[data-act=sharenet]')]);
    const sh = dl ? JSON.parse(require('fs').readFileSync(await dl.path(), 'utf8')) : null;
    ok(sh && sh.kind === 'red-share' && sh.people.length && !JSON.stringify(sh).includes('5555') && !JSON.stringify(sh).includes('ana@abre.com'), 'descarga tu red sin teléfonos ni mails');
    const anaH = sh?.people.find((x) => x.n === 'Ana Abre')?.h || [];
    const peerJson = JSON.stringify({ v: 1, kind: 'red-share', from: 'Socio Sur', at: days(0), people: [{ n: 'Lola Pérez', co: 'Fondo Pampa', ro: 'inversora', cl: 4, h: [] }, { n: 'Ana A.', cl: 5, h: anaH }] });
    await p.setInputFiles('#peer-file', { name: 'red-socio.json', mimeType: 'application/json', buffer: Buffer.from(peerJson) }); await idle();
    d = await data(); ok(d.peers.length === 1 && d.peers[0].people.length === 2, 'suma la red del socio');
    await p.goto(U + '#/contacto/' + ana.id); await idle(); ok(await p.locator('text=También lo conoce Socio Sur').count() === 1, 'en la ficha: a quién conocen los dos');
    await p.goto(U + '#/quien'); await idle(); await p.fill('#w-q', 'inversora'); await p.press('#w-q', 'Enter'); await idle();
    ok(await p.locator('.section:has-text("En la red de Socio Sur")').count() === 1 && await p.locator('[data-act=peerask]').count() === 1, '¿Quién hace…? busca también en la red del socio');

    console.log('Papelera');
    await p.goto(U + '#/contacto/' + dani.id); await idle(); await p.click('[data-act=delcontact]'); await idle();
    d = await data(); ok(d.trash.some((c) => c.id === dani.id) && !d.relations.some((r) => r.a === dani.id || r.b === dani.id), 'borrar manda a la papelera y oculta sus vínculos');
    await p.click('#toast button'); await idle(); d = await data(); ok(d.contacts.some((c) => c.id === dani.id) && d.relations.some((r) => r.a === dani.id || r.b === dani.id), 'deshacer lo recupera con sus vínculos');

    console.log('Invitados y red extendida');
    const lau = await api('POST', '/api/contact', { name: 'Laura Invitada', closeness: 3, methods: [{ type: 'whatsapp', value: '+54 9 11 5555 0100' }] });
    await api('POST', '/api/contact', { name: 'Carlos Común', closeness: 3, methods: [{ type: 'whatsapp', value: '+54 9 11 5555 0300' }] });
    await p.goto(U + '#/contacto/' + lau.id); await p.reload(); await idle();
    await p.click('[data-act=xinvite]'); await idle(); await p.click('[data-act=xinvitego]'); await idle();
    const inviteUrl = await p.locator('#xi-out [data-act=copy]').getAttribute('data-v').catch(() => '');
    ok(/\/sumate\/[\w-]{20,}$/.test(inviteUrl || ''), 'crea el link de invitación desde la ficha');
    await p.click('[data-act=close]'); await idle();
    const mctx = await browser.newContext({ locale: 'es-AR', viewport: { width: 402, height: 874 } }); const mp = await mctx.newPage();
    mp.on('pageerror', (e) => errs.push('invitada: ' + e.message)); mp.on('dialog', (dg) => dg.accept());
    await mp.goto(inviteUrl); await settle(mp);
    ok(await mp.locator('text=ve tu red').count() >= 1 && await mp.inputValue('#name') === 'Laura Invitada', 'la invitación muestra el aviso y su nombre');
    await mp.fill('#email', 'Laura@Ejemplo.com'); await mp.fill('#pw', 'clave-larga-1'); await mp.click('button[type=submit]'); await settle(mp);
    ok((await mp.locator('#msg').innerText()).includes('aceptar'), 'sin aceptar el aviso no se crea la cuenta');
    await mp.check('#ok'); await mp.click('button[type=submit]'); await mp.waitForURL(U, { timeout: 8000 }).catch(() => {}); await settle(mp);
    const mget = (url) => mp.evaluate((u) => fetch(u).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) })), url);
    const msend = (method, url, body) => mp.evaluate(([m2, u, b]) => fetch(u, { method: m2, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) })), [method, url, body]);
    // recorrido: la primera vez arranca solo, sobre la red de ejemplo, y al final la borra
    for (let i = 0; i < 20 && !(await mp.locator('.tour .tour-card').count()); i++) await new Promise((r) => setTimeout(r, 100)); // arranca a los 500 ms de quedar en Hoy
    const tourOk = await mp.locator('.tour .tour-card:has-text("Red, en dos minutos")').count() === 1 && await mp.locator('.ob-sample').count() === 1;
    if (!tourOk) console.log('  recorrido: no arrancó', JSON.stringify(await mp.evaluate(() => ({ url: location.href, hash: location.hash, sheet: document.getElementById('sheet')?.className, sheetText: (document.getElementById('sheet')?.innerText || '').slice(0, 200), contacts: (typeof S !== 'undefined' && S.data && S.data.contacts || []).map((c) => ({ n: c.name, host: !!c.host, sample: (c.lists || []).includes('ejemplo') })), done: localStorage.getItem('red.tour.done'), authed: typeof S !== 'undefined' && S.authed, body: document.body.innerText.slice(0, 300) }))));
    ok(tourOk, 'la primera vez el recorrido arranca solo, con la red de ejemplo');
    const seen = []; for (let k = 0; k < 12 && await mp.locator('.tour [data-tour=next]').count(); k++) { await mp.click('.tour [data-tour=next]'); await settle(mp); seen.push(await mp.evaluate(() => (location.hash.slice(2) || 'hoy') + (document.querySelector('.tour').classList.contains('center') ? ':centro' : ''))); }
    ok(seen.join(' ') === 'hoy hoy red dinamicas conectar conectar ideas copiloto hoy hoy:centro', 'el recorrido pasa por cada pantalla y encuentra qué resaltar (' + seen.join(' ') + ')');
    await mp.click('.tour [data-tour=start]'); await settle(mp);
    ok(await mp.locator('.tour').count() === 0 && await mp.locator('.ob-sample').count() === 0 && await mp.evaluate(() => localStorage.getItem('red.tour.done')) === 'true', 'al terminar borra los ejemplos y deja la guía');
    await mp.reload(); await settle(mp);
    ok(await mp.locator('.tour').count() === 0, 'el recorrido no vuelve a arrancar solo');
    let md = (await mget('/api/all')).body;
    ok(await mp.locator('h1:has-text("Hola, Laura")').count() === 1 && await mp.locator('.ob .ob-step.cur:has-text("Traé tu agenda")').count() === 1, 'el primer día la guía saluda, y quien te invitó no cuenta como tu agenda');
    ok(md && md.contacts.length === 1 && md.contacts[0].closeness === 4 && md.contacts[0].host === true, 'la invitada arranca con su red aparte: solo quien la invitó, como Cercano');
    ok(!JSON.stringify(md).includes('Carlos Común') && (md.members || []).length === 0, 'no ve los contactos de quien la invitó');
    ok((await mget('/api/admin')).status === 403, 'no entra a la administración');
    ok((await msend('POST', '/api/admin/invites', { name: 'Alguien Más' })).status === 403 && await mp.locator('[data-act=xinvite]').count() === 0, 'una invitada no puede invitar a nadie');
    await mp.goto(U + '#/contacto/' + md.contacts[0].id); await settle(mp);
    ok(await mp.locator('[data-act=xinvite]').count() === 0, 'ni ve el botón de invitar en una ficha');
    await mp.goto(U + '#/hoy'); await settle(mp);
    await msend('POST', '/api/contact', { name: 'Inés Arquitecta', company: 'Estudio Sur', rubros: [{ name: 'Arquitectura', role: 'arquitecta de locales' }], canHelp: 'diseño de locales gastronómicos', city: 'Rosario', closeness: 4, notes: 'nota secreta', methods: [{ type: 'whatsapp', value: '+54 9 341 555 0199' }] });
    await msend('POST', '/api/contact', { name: 'Pedro Privado', private: true, closeness: 5 });
    await msend('POST', '/api/contact', { name: 'Carlos C.', closeness: 4, methods: [{ type: 'phone', value: '11 5555-0300' }] });
    d = await data(); const lm = (d.members || [])[0]; const lmJson = JSON.stringify(lm || {});
    ok((d.members || []).length === 1 && lm.from === 'Laura Invitada' && lm.people.length === 2, 'ves la red de tu invitada');
    ok(!lmJson.includes('5550199') && !lmJson.includes('0300') && !lmJson.includes('nota secreta') && !lmJson.includes('Pedro') && lm.people.every((x) => !('h' in x)), 'sin teléfonos, notas, contactos privados ni huellas de las que sacar un teléfono');
    ok(lm.names === false && lm.people.every((x) => !('n' in x)) && !lmJson.includes('Inés') && !lmJson.includes('Carlos C.') && lm.people.some((x) => x.ro === 'arquitecta de locales' && x.co === 'Estudio Sur'), 'sin nombres: solo a qué se dedica cada persona');
    ok((await mget('/api/account')).body.names === false && (await api('GET', '/api/admin')).users[0].names === false, 'los nombres arrancan apagados, y se ve en Tu cuenta y en Administración');
    if (process.env.DATA_KEY) { // cifrado en la base: lo sensible no se lee mirando Postgres, ni en la red del dueño ni en la de la invitada
      const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
      const dump = async (schema) => (await c.query(`SELECT string_agg(data::text, ' ') AS t FROM ${schema}.items WHERE kind <> 'user'`)).rows[0].t || '';
      // se buscan los teléfonos de la prueba, no "5555" suelto: un hash al azar (de una sesión, una huella) puede tenerlo
      const pub = await dump('public'); const inv = await dump('u' + lm.member); await c.end();
      ok(!/5555[ -]?0[0-9]{3}|1155550|@abre\.com/.test(pub) && pub.includes('red:enc:v1:') && pub.includes('Laura Invitada'), 'en la base, tus teléfonos y mails están cifrados (los nombres no)');
      ok(!inv.includes('nota secreta') && !/555\s?0199/.test(inv) && inv.includes('Inés Arquitecta'), 'y las notas y teléfonos de la red de tu invitada también');
    }
    const lc = d.contacts.find((c) => c.id === lau.id);
    ok(lc && lc.closeness === 4 && lc.memberId === lm.member, 'tu invitada queda como Cercano en tu red');
    // vigencia: con el aviso nuevo, ve en rangos si está en contacto; nunca fechas ni lo que hablaron
    const ines = (await mget('/api/all')).body.contacts.find((c) => c.name === 'Inés Arquitecta');
    await msend('POST', '/api/interaction', { date: '2026-01-02', contactIds: [ines.id], summary: 'charla reservada sobre el local' });
    await msend('POST', '/api/interaction', { date: new Date().toISOString().slice(0, 10), contactIds: [ines.id], summary: 'café' });
    d = await data(); let vm = (d.members || [])[0]; let vmJson = JSON.stringify(vm || {});
    ok(vm.people.find((x) => x.co === 'Estudio Sur').vg === 'vigente' && vm.people.every((x) => ['vigente', 'tibia', 'vieja', 'sin_registro'].includes(x.vg)), 've si tu invitada está en contacto con su gente, en rangos');
    ok(!vmJson.includes('2026-01-02') && !vmJson.includes('reservada'), 'sin fechas ni lo que hablaron');
    ok((await mget('/api/account')).body.vig === true && (await api('GET', '/api/admin')).users[0].vig === true, 'quien entra con el aviso nuevo lo comparte, y se ve en Tu cuenta y en Administración');
    ok((await msend('POST', '/api/account/vig', { on: false })).status === 200, 'la invitada lo puede apagar');
    d = await data(); vm = (d.members || [])[0];
    ok(vm.people.every((x) => !('vg' in x)) && (await api('GET', '/api/admin')).users[0].vigAsked === true, 'apagado, ya no lo ves');
    ok(!!(await api('POST', '/api/account/vig', { on: true })).error, 'quien administra no puede prenderlo por ella');
    { const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); await c.query(`UPDATE items SET data = data - 'vig' || '{"notice":{"v":1}}'::jsonb WHERE kind='user'`); await c.end(); }
    await mp.reload(); await settle(mp);
    ok(await mp.locator('.sheet:has-text("si estás en contacto")').count() === 1, 'a quien entró con el aviso viejo se le pregunta una vez');
    await mp.click('[data-act=xvigask][data-v=on]'); await settle(mp);
    d = await data(); vm = (d.members || [])[0];
    ok(vm.people.find((x) => x.co === 'Estudio Sur').vg === 'vigente' && (await mget('/api/me')).body.vigAsk === false, 'al aceptarlo lo ves, y no se le vuelve a preguntar');
    ok(((await mget('/api/account')).body.vig) === true, 'su cuenta dice que lo comparte');
    await p.goto(U + '#/extendida/buscar'); await p.reload(); await idle();
    await p.fill('#xq', 'arquitecta'); await idle();
    ok(await p.locator('#xres .card:has-text("arquitecta de locales")').count() === 1 && await p.locator('#xres [data-act=peerask]').count() === 1 && await p.locator('#xres .card:has-text("Inés")').count() === 0, 'buscar en redes extendidas encuentra a su gente, sin decir cómo se llama');
    ok((await p.locator('#xres [data-act=peerask]').getAttribute('data-n')).includes('la persona de tu red que es arquitecta de locales'), 'la intro se pide describiendo a la persona');
    ok(await p.locator('#xres .card:has-text("arquitecta de locales"):has-text("hablaron hace poco")').count() === 1, 'dice si tu invitada está en contacto con esa persona');
    // nombres: solo la invitada los puede prender
    ok(!!(await api('POST', '/api/account/names', { on: true })).error, 'quien administra no puede prender los nombres por ella');
    ok((await msend('POST', '/api/account/names', { on: true })).status === 200 && (await mget('/api/account')).body.names === true, 'la invitada puede mostrar los nombres');
    d = await data(); vm = (d.members || [])[0];
    ok(vm.names === true && vm.people.some((x) => x.n === 'Inés Arquitecta') && !JSON.stringify(vm).includes('Pedro') && (await api('GET', '/api/admin')).users[0].names === true, 'prendido, ves los nombres (nunca los privados)');
    { // pedir la intro desde la app: a la invitada le llega a quién, decide, y quien pidió se entera del nombre cuando se hace
      const ines = vm.people.find((x) => x.n === 'Inés Arquitecta');
      const ask = await api('POST', '/api/ext/ask', { member: vm.member, k: ines.k, why: 'Estoy armando un local', desc: 'Arquitecta de locales' });
      const again = await api('POST', '/api/ext/ask', { member: vm.member, k: ines.k, why: 'otra vez' });
      let inbox = (await mget('/api/all')).body.extAsks.inbox;
      ok(!!ask.id && again.existing === true && again.id === ask.id && inbox.length === 1 && inbox[0].who.name === 'Inés Arquitecta' && inbox[0].why === 'Estoy armando un local', 'pedir la intro desde la app: a la invitada le llega a quién, aunque no se la hayas nombrado (y no se duplica)');
      await mp.goto(U + '#/hoy'); await mp.reload(); await settle(mp);
      ok(await mp.locator('.card:has-text("te pide que le presentes a Inés Arquitecta") [data-act=extaskyes]').count() === 1, 'lo ve en Hoy, con el botón para presentar');
      const ans = await msend('POST', `/api/ext/ask/${ask.id}/answer`, { ok: true });
      const gi = (await mget('/api/all')).body.intros.find((i) => i.id === ans.body.intro);
      let mineA = (await data()).extAsks.mine.find((x) => x.id === ask.id);
      ok(ans.status === 200 && gi && gi.source === 'extendida' && gi.status === 'consultando' && !!gi.optin?.b?.token && mineA.state === 'aceptada' && !JSON.stringify((await data()).extAsks).includes('Inés'), 'al aceptar, la intro queda en su Conectar con el link; quien pidió ve que aceptó, sin el nombre');
      if (gi) await msend('PUT', '/api/intro/' + gi.id, { ...gi, status: 'hecha' });
      mineA = (await data()).extAsks.mine.find((x) => x.id === ask.id);
      ok(mineA.state === 'hecha' && mineA.revealed === 'Inés Arquitecta' && (await mget('/api/all')).body.extAsks.inbox.length === 0, 'cuando la intro se hace, quien pidió se entera de quién es');
      if (gi) await msend('DELETE', '/api/intro/' + gi.id);
      const anon = (u) => fetch(U + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ks: ['0123456789abcdef'], k: '0123456789abcdef', member: vm.member, id: 0, ok: true }) }).then((r) => r.status);
      ok((await anon('api/ext/same')) === 401 && (await anon('api/ext/ask')) === 401 && (await anon(`api/ext/ask/${ask.id}/answer`)) === 401, 'sin sesión no se puede contestar "es la misma" ni pedir o contestar una intro'); }
    { // reclamá tu ficha entre redes: lo que llega por el link de otra red espera el OK; nadie lee ni borra lo de otro lado
      const pub = (tok, body) => fetch(U + 'api/public/ficha/' + tok, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}).then((r) => r.json());
      const mine = await api('POST', '/api/contact', { name: 'Rita Reclamo', closeness: 3, company: 'Banco Viejo', seeks: 'nada', methods: [{ type: 'whatsapp', value: '+54 9 11 5555 9911' }] });
      const hers = (await msend('POST', '/api/contact', { name: 'Rita R.', closeness: 3, seeks: 'lo que anotó la invitada', methods: [{ type: 'phone', value: '11 5555-9911' }] })).body;
      const short = (await msend('POST', '/api/contact', { name: 'Otra Rita', closeness: 3, seeks: 'otra cosa', methods: [{ type: 'phone', value: '5555-9911' }] })).body;
      const l1 = await api('POST', `/api/contacts/${mine.id}/claim`, {});
      ok(l1.spread === true && (await msend('POST', `/api/contacts/${short.id}/claim`, {})).body.spread === false, 'un teléfono con menos de 10 dígitos no alcanza para decir que es la misma persona en otra red');
      await pub(l1.token, { canHelp: 'diseño de producto', role: 'product manager', company: 'Fintech Nueva', seeks: 'clientes en Chile', contactPref: 'WhatsApp, de tarde', share: true });
      let ownC = (await data()).contacts.find((c) => c.id === mine.id); let gC = (await mget('/api/all')).body.contacts.find((c) => c.id === hers.id);
      const sC = (await mget('/api/all')).body.contacts.find((c) => c.id === short.id);
      ok(ownC.seeks === 'clientes en Chile' && ownC.company === 'Fintech Nueva' && ownC.rubros?.[0]?.name === 'product manager', 'en la red del link se usa enseguida, también dónde trabaja y a qué se dedica');
      ok(ownC.contactPref === 'WhatsApp, de tarde' && (await pub(l1.token)).profile.contactPref === 'WhatsApp, de tarde', 'por dónde prefiere que le escriban queda en su ficha y vuelve a su link');
      const was = p.url(); await p.goto(U + '#/contacto/' + mine.id); await p.reload(); await idle(); await p.waitForSelector('.qa');
      ok((await p.locator('.mrow b', { hasText: /preferido|preferred/ }).count()) === 1 && /primary/.test(await p.locator('.qa a').first().getAttribute('class')), 'la ficha marca el medio preferido y lo pone primero');
      await p.goto(was); await idle(); // las pruebas que siguen esperan la pantalla donde estaba
      ok(gC.seeks === 'lo que anotó la invitada' && gC.selfPending?.seeks === 'clientes en Chile' && gC.selfPending?.contactPref === 'WhatsApp, de tarde' && sC.seeks === 'otra cosa' && !sC.selfPending, 'en otra red no se usa solo: queda para que su dueña diga si lo usa (y a la de 8 dígitos no le llega)');
      const l2 = (await msend('POST', `/api/contacts/${hers.id}/claim`, {})).body; const g = await pub(l2.token);
      ok(g.profile === null && !JSON.stringify(g).includes('Chile') && !('shared' in g), 'el link de otra red no muestra lo que contó por otro lado');
      await mp.goto(U + '#/contacto/' + hers.id); await mp.reload(); await settle(mp);
      ok(await mp.locator('[data-act=selfpend][data-v=use]').count() === 1, 'la ficha muestra lo que llegó por otro lado con "Usar" y "No usar"');
      await mp.click('[data-act=selfpend][data-v=use]'); await settle(mp);
      gC = (await mget('/api/all')).body.contacts.find((c) => c.id === hers.id);
      ok(gC.seeks === 'clientes en Chile' && !gC.selfPending && !!gC.self, 'con "Usar" pasa a su ficha (y lo anterior queda para volver atrás)');
      await pub(l2.token, { canHelp: 'me hago pasar', seeks: 'algo falso', share: true }); // la invitada, por el link de su red
      ownC = (await data()).contacts.find((c) => c.id === mine.id);
      ok(ownC.seeks === 'clientes en Chile' && ownC.selfPending?.seeks === 'algo falso', 'quien escribe por el link de otra red no pisa lo tuyo: te queda para decidir');
      ownC = await api('POST', `/api/contacts/${mine.id}/self`, { pending: 'drop' });
      ok(!ownC.selfPending && ownC.seeks === 'clientes en Chile' && !!ownC.selfDeclined, '"No usar" lo descarta y no se vuelve a proponer');
      await pub(l1.token, { forget: true });
      gC = (await mget('/api/all')).body.contacts.find((c) => c.id === hers.id); ownC = (await data()).contacts.find((c) => c.id === mine.id);
      ok(ownC.seeks === 'nada' && ownC.company === 'Banco Viejo' && gC.seeks === 'algo falso', 'borrar desde un link vuelve atrás en esa red, pero no le borra a otra lo que ya aceptó');
      await api('DELETE', `/api/contact/${mine.id}?hard=1`); for (const x of [hers, short]) await msend('DELETE', `/api/contact/${x.id}?hard=1`); }
    { // intros: el motivo dicho para cada uno, lo que contaron desde su link, recordar, archivar y "no me propongan más" en toda la instalación
      const back = p.url(); // al terminar se vuelve a donde estaba la prueba (la siguiente sigue ahí)
      const mk = (b) => api('POST', '/api/contact', { closeness: 3, ...b });
      const ia = await mk({ name: 'Iara Abogada', canHelp: 'asesoría legal para sociedades', methods: [{ type: 'whatsapp', value: '+54 9 11 6666 1234' }] });
      const ib = await mk({ name: 'Ivo Emprende', seeks: 'abogado para armar la sociedad' });
      const sig = (await msend('POST', '/api/contact', { name: 'Iara A.', closeness: 3, methods: [{ type: 'phone', value: '11 6666-1234' }] })).body;
      await p.goto(U + '#/hoy'); await p.reload(); await idle();
      await p.evaluate(([a, b]) => { const el = document.createElement('button'); el.dataset.act = 'intro'; el.dataset.a = a; el.dataset.b = b; el.dataset.t = 'negocio'; el.dataset.why = 'Iara ofrece asesoría legal para sociedades, que Ivo busca.'; document.body.appendChild(el); el.click(); el.remove(); }, [ia.id, ib.id]); await idle();
      const ta = await p.inputValue('#ia-a'), tb = await p.inputValue('#ia-b');
      ok(!/\(Iara ofrece/.test(ta) && /Ivo busca asesoría legal para sociedades, que es lo tuyo/.test(ta) && /Iara tiene asesoría legal para sociedades, que vos buscás/.test(tb), 'el motivo de la intro le llega a cada uno dicho para él, no "Iara ofrece…, que Ivo busca"');
      await p.click('[data-act=close] >> nth=0', { timeout: 2000 }).catch(() => {}); await idle();
      // recordar y archivar: Iara no contesta hace 12 días; Ivo ya dijo que sí
      const it = await api('POST', '/api/intro', { a: ia.id, b: ib.id, type: 'negocio', reason: 'x', date: days(-12), status: 'consultando', askedAt: days(-12), aAsked: true, aAskedAt: days(-12), bAsked: true, bOk: true });
      await p.goto(U + '#/hoy'); await p.reload(); await idle();
      const hc = p.locator('.card:has-text("Iara Abogada × Ivo Emprende")');
      ok(await hc.locator('[data-act=introremind]:has-text("Recordarle a Iara")').count() === 1 && await hc.locator('[data-act=introarchiveid]').count() === 1, 'si alguien no contesta, Hoy ofrece recordarle (y, pasados 10 días, archivar)');
      await hc.locator('[data-act=introremind]').click(); await idle();
      ok(/Pudiste ver lo de conocer a Ivo/.test(await p.inputValue('#rc-msg')) && !!(await data()).intros.find((x) => x.id === it.id).aRemindedAt, 'recordarle arma el mensaje y no lo vuelve a pedir por unos días');
      await p.click('[data-act=close] >> nth=0', { timeout: 2000 }).catch(() => {}); await p.goto(U + '#/hoy'); await p.reload(); await idle();
      ok(await p.locator('.card:has-text("Iara Abogada × Ivo Emprende") [data-act=introremind]').count() === 0, 'después de recordarle, no insiste enseguida');
      await p.locator('.card:has-text("Iara Abogada × Ivo Emprende") [data-act=introarchiveid]').click(); await idle();
      ok((await data()).intros.find((x) => x.id === it.id).status === 'descartada' && /^Hola Ivo! .*intro con Iara no se dio/.test(await p.inputValue('#rc-msg')), 'al archivar, un mensaje listo para Ivo, que había dicho que sí');
      await p.click('[data-act=close] >> nth=0', { timeout: 2000 }).catch(() => {});
      // lo que cuentan desde su link y "no me propongan más" en todas las redes
      const done = await api('POST', '/api/intro', { a: ia.id, b: ib.id, type: 'negocio', reason: 'Iara está desesperada por un socio', date: days(-20), status: 'hecha' });
      const ta2 = await api('POST', `/api/intro/${done.id}/optin`, { side: 'a' });
      ok((await (await fetch(U + 'api/public/optin/' + ta2.token)).json()).why === '', 'el link para contar cómo le fue no le muestra un motivo que habla de ella');
      await fetch(U + 'api/public/optin/' + ta2.token, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ outcome: 'si' }) });
      await p.goto(U + '#/conectar'); await p.reload(); await idle();
      const fc = p.locator('.card:has-text("Iara Abogada × Ivo Emprende"):has([data-act=introst])');
      ok(await fc.locator(':text("Iara contó que le sirvió")').count() === 1 && await fc.locator('[data-act=introst][data-v=dio_fruto].primary').count() === 1 && await fc.locator('[data-act=askoutcome]').count() === 1, 'lo que contó desde su link se ve en "¿Cómo salieron?", con "Dio fruto" a mano y para preguntarle al otro');
      await fetch(U + 'api/public/optin/' + ta2.token, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ never: true }) });
      ok((await data()).contacts.find((c) => c.id === ia.id).noOffer === true && (await mget('/api/all')).body.contacts.find((c) => c.id === sig.id).noOffer === true, '"no quiero que me propongan más" desde el link vale en todas las redes que la tienen con ese teléfono');
      for (const c of [ia, ib]) await api('DELETE', `/api/contact/${c.id}?hard=1`); await msend('DELETE', `/api/contact/${sig.id}?hard=1`); await p.goto(back); await idle(); }
    { // los contactos de ejemplo de un invitado no son gente de verdad: no aparecen en la red extendida de quien lo invitó
      const before = vm.people.length;
      const s1 = await msend('POST', '/api/contact', { name: 'Zulma Ejemplo', closeness: 4, company: 'Empresa De Muestra', rubros: [{ name: 'Finanzas', role: 'inversora' }], canHelp: 'capital de muestra', tags: ['ejemplo'] });
      d = await data(); const sm = (d.members || [])[0]; const sj = JSON.stringify(sm);
      ok(s1.status < 300 && sm.people.length === before && !sj.includes('Zulma') && !sj.includes('Empresa De Muestra') && !sj.includes('capital de muestra'), 'los contactos de ejemplo de tu invitada no aparecen en tu red extendida');
      // la app guarda la red extendida y solo la vuelve a pedir si cambió la clave: una clave de antes de esta regla tiene que traerla de nuevo
      // la clave cambia de verdad si algo toca esas redes en el medio (el etiquetado automático llega por lotes): se
      // compara contra la clave que se acaba de recibir y, si cambió entre las dos llamadas, se vuelve a probar
      const all = (mk) => api('GET', '/api/all?since=' + encodeURIComponent(new Date(Date.now() - 1000).toISOString()) + '&trash=0&mk=' + encodeURIComponent(mk));
      let stale, fresh; for (let k = 0; k < 5; k++) { stale = await all('clave-vieja'); fresh = await all(stale.membersKey); if (fresh.membersKey === stale.membersKey) break; await idle(); }
      ok(Array.isArray(stale.members) && stale.members.length === 1 && fresh.membersKey === stale.membersKey && !('members' in fresh), 'quien tenía guardada la red extendida de antes la recibe de nuevo; si no cambió, no viaja');
      await msend('DELETE', `/api/contact/${s1.body.id}?hard=1`); }
    await p.reload(); await idle(); await p.fill('#xq', 'arquitecta'); await idle();
    ok(await p.locator('#xres .card:has-text("Inés Arquitecta")').count() === 1 && await p.locator('#xres [data-act=peerask]').getAttribute('data-n') === 'Inés Arquitecta', 'y la intro se pide por nombre');
    ok((await msend('POST', '/api/account/names', { on: false })).status === 200, 'y los puede volver a apagar');
    d = await data(); vm = (d.members || [])[0];
    ok(vm.people.every((x) => !('n' in x)), 'apagado, los nombres dejan de viajar');
    await p.reload(); await idle();
    await p.fill('#xq', ''); await p.click('[data-act=xchip][data-v=comun]'); await idle();
    ok(await p.locator('#xres .card').count() === 1 && await p.locator('#xres [data-go^="contacto/"]').count() === 1, 'marca a quién ya tenés en tu red');
    await p.click('[data-act=xchip][data-v=todos]'); await idle();
    await p.goto(U + '#/extendida'); await idle();
    ok(await p.locator('svg [data-act=xsel]').count() === 1 && await p.locator('svg [data-act=xperson]').count() === 2, 'el mapa muestra a tu invitada y a su gente');
    await p.click('svg [data-act=xsel]'); await idle();
    ok(await p.locator('text=te comparte').count() === 1, 'al tocarla ves cuánta gente te abre');
    await p.goto(U + '#/extendida/' + lm.member); await idle();
    ok(await p.locator('#xmres .card').count() === 2 && await p.locator('.section:has-text("En común")').count() === 1, 'la red de una invitada: su gente y a quién conocen los dos');
    { // su rubro y el tuyo, aunque se escriban distinto: "sommelier" en su red es tu "Enología", y no es un hueco
      const enz = await api('POST', '/api/contact', { name: 'Ena Enóloga', closeness: 2, rubros: [{ name: 'Enología' }] });
      const sl = (await msend('POST', '/api/contact', { name: 'Sol Sommelier', closeness: 3, rubros: [{ name: 'sommelier', role: 'cata de vinos naturales' }] })).body;
      const zo = (await msend('POST', '/api/contact', { name: 'Zoe Zoóloga', closeness: 3, rubros: [{ name: 'Zoología', role: 'cuidado de fauna' }] })).body;
      const xr = await api('POST', '/api/ai/rubros', {});
      ok(xr.ext && xr.ext.sommelier === 'Enología' && !('zoologia' in xr.ext), 'Claude cruza sus rubros con los tuyos, sin inventar uno que no tenés');
      await p.goto(U + '#/extendida/buscar'); await p.reload(); await idle(); await p.click('[data-act=xchip][data-v=hueco]'); await idle();
      ok(await p.locator('#xres .card:has-text("cuidado de fauna")').count() === 1 && await p.locator('#xres .card:has-text("cata de vinos")').count() === 0, 'su "sommelier" no es un hueco en tu red, su "Zoología" sí');
      await p.click('[data-act=xchip][data-v=todos]'); await p.fill('#xq', 'enología'); await idle();
      ok(await p.locator('#xres .card:has-text("cata de vinos")').count() === 1, 'buscar con tu palabra encuentra su rubro escrito distinto');
      await p.goto(U + '#/extendida/' + lm.member); await idle();
      const grp = await p.locator('.section:has-text("Sus grupos") + .card').innerText().catch(() => '');
      ok(/Enología/.test(grp) && !/sommelier/.test(grp) && /Zoología\s*hueco en tu red/.test(grp) && !/Enología\s*hueco/.test(grp), 'sus grupos se ven con tus nombres y solo los que no tenés son huecos: ' + grp.replace(/\s+/g, ' '));
      for (const c of [sl, zo]) { await msend('DELETE', '/api/contact/' + c.id); await msend('DELETE', `/api/contact/${c.id}?hard=1`); }
      await api('DELETE', '/api/contact/' + enz.id); await api('DELETE', `/api/contact/${enz.id}?hard=1`); await p.reload(); await idle(); } // queda como antes para el resto de la prueba
    await p.goto(U + '#/admin'); await idle();
    ok(await p.locator('.card:has-text("laura@ejemplo.com")').count() === 1, 'la administración lista a la invitada');
    ok((await msend('POST', '/api/ai/ask', { question: 'hola' })).status === 200, 'la invitada usa la IA');
    await idle(); let adm = await api('GET', '/api/admin');
    ok(adm.users[0].usage.counted === 1 && adm.usage.total.calls >= 1, 'queda registrado cuánta IA usa cada uno');
    await api('PUT', '/api/admin/users/' + lm.member, { aiCap: 1 });
    ok((await msend('POST', '/api/ai/ask', { question: 'hola de nuevo' })).status === 429, 'al llegar al tope de IA, se corta');
    const dgs = await msend('POST', '/api/digest', {}); await msend('POST', '/api/ai/tag', { force: true }); await idle(); adm = await api('GET', '/api/admin');
    ok(dgs.status === 200 && adm.users[0].usage.counted === 1, 'con el tope alcanzado, el resumen pedido a mano sale sin gastar IA');
    await api('PUT', '/api/admin/users/' + lm.member, { aiCap: null }); await api('PUT', '/api/admin/settings', { aiCap: 0 });
    ok((await api('GET', '/api/admin')).settings.aiCap === 0 && (await msend('POST', '/api/ai/ask', { question: 'otra' })).status === 429, 'un tope general de 0 apaga la IA de los invitados');
    await api('PUT', '/api/admin/settings', { aiCap: 300 });
    ok((await msend('POST', '/api/ai/ask', { question: 'con tope en dólares' })).status === 200, 'con el tope de consultas repuesto, vuelve a usar la IA');
    await api('PUT', '/api/admin/settings', { aiCapUsd: '0.01' }); await idle();
    ok((await msend('POST', '/api/ai/ask', { question: 'otra más' })).status === 429, 'el tope en dólares por invitado también corta');
    await api('PUT', '/api/admin/settings', { aiCapUsd: '5' });
    console.log('Red PRO: la red de agentes');
    { const put = (url, body) => api('PUT', url, body); const proOf = async () => api('GET', '/api/pro');
      const post = async (url, body) => { const r = await fetch(U + url.replace(/^\//, ''), { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body || {}) }); return { status: r.status, body: await r.json().catch(() => null) }; };
      ok(proDefault, 'en una instalación nueva, Red PRO viene prendida');
      ok((await proOf()).enabled === false && (await post('/api/pro/quest', { need: 'alguien de cocina para un restaurante' })).status === 403 && (await mget('/api/me')).body.pro === false, 'con PRO apagado la red de agentes no existe (LITE)');
      await p.goto(U + '#/conectar'); await idle();
      ok(await p.locator('[data-go=agentes]').count() === 0, 'ni aparece en la app');
      await put('/api/admin/settings', { pro: true });
      ok((await mget('/api/me')).body.pro === true && (await proOf()).enabled === true && (await proOf()).mode === 'ask', 'al prenderla, cada uno arranca en "me pregunta antes"');
      // la invitada busca; el agente del dueño no contesta sin preguntarle
      const q1 = await msend('POST', '/api/pro/quest', { need: 'alguien de cocina para un restaurante' });
      let ms = (await mget('/api/pro')).body; let mine = await proOf();
      ok(q1.status === 200 && ms.quests[0].offers.length === 0 && !('waiting' in ms.quests[0]) && mine.inbox.length === 1 && mine.inbox[0].kind === 'pre' && mine.inbox[0].candidates.some((c) => c.name === 'Caro Chef'), 'un pedido llega primero al dueño de la red, que ve quién encaja');
      ok(!JSON.stringify(ms).includes('Caro'), 'quien busca no ve nombres');
      await post('/api/pro/answer', { q: mine.inbox[0].q, o: mine.inbox[0].o, ok: true });
      ms = (await mget('/api/pro')).body; const of1 = ms.quests[0].offers[0];
      ok(ms.quests[0].offers.length === 1 && of1.state === 'disponible' && of1.hops === 1 && !JSON.stringify(ms).includes('Caro') && /Todavía no hicieron nada|Sin intros todavía/.test(of1.reason), 'con su OK aparece un camino, con el motivo y sin la persona');
      await msend('POST', `/api/pro/quest/${ms.quests[0].id}/pick`, { o: of1.id });
      mine = await proOf(); const hold = mine.inbox.find((x) => x.kind === 'hold'); const caroId = hold.candidates.find((c) => c.name === 'Caro Chef').id;
      ok(!!hold && hoursOk(hold.deadline) && (await mget('/api/pro')).body.quests[0].offers[0].state === 'elegida', 'al elegir el camino, quien presenta tiene 48 horas');
      { // el motivo de confianza sale en el idioma de quien lo lee: en la app y en el link de un toque
        const EN = /^(You haven't done anything together here yet\.|No intros yet; you logged \d+ meetings? with \S+\.)$/, ES = /^(Todavía no hicieron nada juntos por acá\.|Sin intros todavía; registraste \d+ encuentros? con \S+\.)$/;
        const proEn = await (await fetch(U + 'api/pro', { headers: { cookie: cookie + '; red_lang=en' } })).json();
        const dec = (lang) => fetch(U + 'api/public/decide/' + hold.link.replace('/ok/', ''), { headers: { 'accept-language': lang } }).then((r) => r.json());
        ok(ES.test(hold.reason) && EN.test(proEn.inbox.find((x) => x.kind === 'hold').reason) && proEn.peers.every((x) => !/^(Todavía|Sin |Con )/.test(x.reason)) && EN.test((await dec('en-US')).reason) && ES.test((await dec('es-AR')).reason), 'los motivos de confianza se leen en inglés o en español según quien mira');
      }
      ok((await post('/api/pro/answer', { q: hold.q, o: hold.o, ok: true, candidate: 999999 })).status === 400, 'solo se puede presentar a alguien que encajaba');
      const acc = await post('/api/pro/answer', { q: hold.q, o: hold.o, ok: true, candidate: caroId });
      let it = (await data()).intros.find((i) => i.id === acc.body.intro);
      ok(!!it && it.b === caroId && it.status === 'consultando' && it.aOk === true && it.source === 'agentes' && !!it.optin.b.token && (await data()).contacts.find((c) => c.id === it.a).memberId === lm.member, 'al aceptar, la intro queda armada en su Red con el link para el tercero');
      ms = (await mget('/api/pro')).body;
      ok(ms.quests[0].offers[0].state === 'aceptada' && !JSON.stringify(ms).includes('Caro'), 'quien busca ve el avance, todavía sin el nombre');
      // el tercero decide por sí mismo, se le explica de dónde viene y puede pedir que no lo propongan más
      const tok = it.optin.b.token; const pub = await (await fetch(U + 'api/public/optin/' + tok)).json();
      const pubPost = (body) => fetch(U + 'api/public/optin/' + tok, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      ok(pub.why === 'Busca: alguien de cocina para un restaurante' && (await (await fetch(U + 'api/public/optin/' + tok, { headers: { 'accept-language': 'en-US' } })).json()).why === 'Looking for: alguien de cocina para un restaurante', 'el motivo del link del tercero se lee en su idioma');
      ok(pub.agents === true && pub.open === true && (await pubPost({ outcome: 'si' })).status === 409, 'al tercero se le avisa que llegó por la red de agentes');
      await pubPost({ answer: 'si', never: true });
      ok((await data()).contacts.find((c) => c.id === caroId).noOffer === true, 'puede pedir que no lo propongan más');
      it = (await data()).intros.find((i) => i.id === it.id); await put('/api/intro/' + it.id, { ...it, status: 'hecha' });
      ms = (await mget('/api/pro')).body; const done = ms.quests[0].offers[0];
      ok(done.state === 'hecha' && done.revealed.target === 'Caro Chef', 'cuando los dos dijeron que sí, se revela quién es');
      ok((await pubPost({ outcome: 'si' })).status === 200 && (await (await fetch(U + 'api/public/optin/' + tok)).json()).outcome === 'si', 'la persona presentada también cuenta cómo le fue');
      await msend('POST', `/api/pro/quest/${ms.quests[0].id}/outcome`, { o: done.id, ok: true });
      ms = (await mget('/api/pro')).body; mine = await proOf();
      ok(ms.quests[0].offers[0].state === 'fruto' && /dio fruto/.test(ms.peers[0].reason) && ms.peers[0].trust > 60 && ms.quota.max === 3 && mine.quota.max === 4, 'la confianza sale de lo que pasó, y quien ayudó gana una búsqueda más');
      ok(/dio fruto|intro/.test(mine.peers.find((x) => !x.remote).reason) && !('trust' in (ms.quests[0].offers[0].revealed || {})), 'cada uno ve motivos sobre su gente, no un puntaje público');
      // reglas: no participar, memoria de pedidos parecidos, cupo
      await put('/api/pro/settings', { mode: 'off' });
      await msend('POST', '/api/pro/quest', { need: 'diseño de interiores para un local' }); ms = (await mget('/api/pro')).body;
      ok(ms.quests[0].offers.length === 0 && (await proOf()).inbox.length === 0, 'si alguien no participa, su agente no contesta');
      await put('/api/pro/settings', { mode: 'auto' });
      // "responde solo" contesta sin preguntar cuando encajan al menos dos personas (un pedido que apunta a una sola lo decide el dueño)
      const deco = await api('POST', '/api/contact', { name: 'Dora Deco', closeness: 4, canHelp: 'diseño de interiores para locales' });
      await msend('POST', '/api/pro/quest', { need: 'un diseño de interiores para mi local' }); ms = (await mget('/api/pro')).body;
      ok(ms.quests[0].offers.length === 1 && ms.quests[0].offers[0].state === 'disponible', 'y al volver a participar en modo "responde solo", contesta al toque');
      ok(ms.quests[0].offers[0].id >= 1e6, 'el id de un camino es al azar: no dice cuántos caminos hay ni cuántos no se ven');
      await api('DELETE', `/api/contact/${deco.id}?hard=1`);
      const over = await msend('POST', '/api/pro/quest', { need: 'una persona de finanzas para una ronda' });
      ok(over.status === 429 && /búsquedas/.test(over.body.error), 'cada uno tiene un cupo de búsquedas por mes');
      // el dueño busca en la red de su invitada, que responde sola a gente de confianza; a quién se ofrece
      await msend('PUT', '/api/pro/settings', { mode: 'auto' });
      const alba = (await msend('POST', '/api/contact', { name: 'Alba Arquitecta', closeness: 3, canHelp: 'arquitecta de locales gastronómicos' })).body;
      await post('/api/pro/quest', { need: 'una arquitecta de locales gastronómicos' }); mine = await proOf();
      await msend('DELETE', `/api/contact/${alba.id}?hard=1`);
      ok(mine.quests[0].offers.length === 1 && mine.quests[0].offers[0].state === 'disponible' && mine.quests[0].offers[0].strength === 'cercano' && !JSON.stringify(mine.quests).includes('Inés'), 'en modo "responde solo", el agente dice que hay camino sin revelar a nadie');
      // vigencia en "responde solo": si con quien encaja no habla hace más de un año, pregunta antes y el camino es "conocido"
      await msend('POST', '/api/contact', { name: 'Teo Tornero', closeness: 5, metAt: '2020-01-01', canHelp: 'piezas de tornería de precisión' });
      const teo = (await mget('/api/all')).body.contacts.find((c) => c.name === 'Teo Tornero');
      await msend('POST', '/api/interaction', { date: '2024-03-01', contactIds: [teo.id], summary: 'asado' });
      await post('/api/pro/quest', { need: 'alguien de tornería de precisión' }); mine = await proOf();
      const tin = (await mget('/api/pro')).body.inbox.find((x) => x.kind === 'pre' && x.candidates.some((c) => c.name === 'Teo Tornero'));
      ok(mine.quests[0].offers.length === 0 && !!tin && /más de un año/.test(tin.candidates.find((c) => c.name === 'Teo Tornero').note || ''), 'en "responde solo", si con quien encaja no habla hace más de un año, le pregunta antes y se lo dice');
      await msend('POST', '/api/pro/answer', { q: tin.q, o: tin.o, ok: true }); mine = await proOf();
      ok(mine.quests[0].offers[0].state === 'disponible' && mine.quests[0].offers[0].strength === 'conocido' && !JSON.stringify(mine.quests).includes('Teo'), 'con su OK hay camino, pero figura como "conocido", no "cercano"');
      await post(`/api/pro/quest/${mine.quests[0].id}/close`, {}); // cerrada, y fuera del cupo del mes para el resto de la prueba
      await editQuests('alguien de tornería de precisión', (d) => { d.at = '2000-01-01T00:00:00Z'; });
      // memoria: a un pedido que no tuvo respuesta, insistir con otras palabras no le cambia la respuesta aunque ahora haya alguien
      await post('/api/pro/quest', { need: 'un veterinario de caballos de carrera' });
      await msend('POST', '/api/contact', { name: 'Vera Vet', closeness: 4, canHelp: 'veterinaria de caballos de carrera' });
      await post('/api/pro/quest', { need: 'veterinario para caballos de carrera' }); mine = await proOf();
      ok(mine.quests[0].offers.length === 0 && mine.quests[1].offers.length === 0 && mine.quests[2].offers.length === 1, 'insistir con el mismo pedido en otras palabras no cambia la respuesta');
      // vigencia: la única cercana que encaja hace más de un año que no habla con su dueña → "conocido", y a la dueña se le avisa
      { const olga = (await msend('POST', '/api/contact', { name: 'Olga Restauradora', closeness: 5, metAt: '2020-03-01', canHelp: 'restauración de muebles antiguos' })).body;
        await msend('POST', '/api/interaction', { date: '2024-02-01', contactIds: [olga.id], summary: 'taller' });
        await msend('PUT', '/api/pro/settings', { mode: 'ask' });
        await post('/api/pro/quest', { need: 'alguien de restauración de muebles antiguos' });
        const pre = (await mget('/api/pro')).body.inbox.find((x) => x.kind === 'pre' && /muebles/.test(x.need)); const oc = pre && pre.candidates.find((c) => c.name === 'Olga Restauradora');
        ok(!!oc && /hace más de un año que no hablan/.test(oc.note) && !/\d/.test(oc.note), 'a la dueña de la red se le avisa que el vínculo está frío, sin fechas');
        await msend('POST', '/api/pro/answer', { q: pre.q, o: pre.o, ok: true }); await msend('PUT', '/api/pro/settings', { mode: 'auto' }); mine = await proOf();
        const qo = mine.quests.find((q) => /muebles/.test(q.need)); const oo = qo && qo.offers[0]; const raw = JSON.stringify(qo || {});
        ok(qo && qo.offers.length === 1 && oo.state === 'disponible' && oo.strength === 'conocido' && !/Olga|2024|vieja|tibia|vigente|hablan/.test(raw), 'si la única cercana está "vieja", el agente contesta "conocido" y no cuenta nada más');
        // sale del cupo del mes (la prueba de otras redes de más abajo usa la última búsqueda que le queda)
        { const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); await c.query(`DELETE FROM items WHERE kind='quest' AND id=$1`, [qo.id]); await c.end(); } }
      { // nada queda abierto para siempre, la misma búsqueda no se repite y tener a alguien en tu agenda no cambia lo que contestan
        const sql = async (q, args) => { const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); try { return await c.query(q, args); } finally { await c.end(); } };
        const drop = (need) => dropQuests(need); // fuera del cupo del mes para lo que sigue
        const arq = (await proOf()).quests.find((q) => /arquitecta de locales/.test(q.need)); const used = (await proOf()).quota.used;
        const again = await post('/api/pro/quest', { need: 'una arquitecta para locales gastronómicos' });
        ok(again.status === 200 && again.body.existing === true && again.body.id === arq.id && (await proOf()).quota.used === used, 'la misma búsqueda con otras palabras, mientras sigue abierta, devuelve esa y no gasta otra');
        const vito = (await msend('POST', '/api/contact', { name: 'Vito Vitralista', closeness: 4, canHelp: 'vitrales artesanales', methods: [{ type: 'phone', value: '+54 11 4444 7788' }] })).body;
        await msend('PUT', '/api/pro/settings', { mode: 'ask' });
        await post('/api/pro/quest', { need: 'alguien que haga vitrales artesanales' });
        const pre = (await mget('/api/pro')).body.inbox.find((x) => x.kind === 'pre' && /vitrales/.test(x.need));
        ok(!!pre && hoursOk(pre.deadline, 72), 'quien tiene que dar su OK ve el plazo: 72 horas');
        await editQuests('alguien que haga vitrales artesanales', (d) => { d.offers[0].deadline = '2000-01-01T00:00:00Z'; });
        let vq = (await proOf()).quests.find((q) => /vitrales/.test(q.need));
        ok(vq && vq.offers.length === 0 && !(await mget('/api/pro')).body.inbox.some((x) => /vitrales/.test(x.need)), 'si no da su OK a tiempo, se cierra callado (como un "no") y sale de su bandeja');
        await drop('alguien que haga vitrales artesanales'); await msend('PUT', '/api/pro/settings', { mode: 'auto' });
        // con una sola persona que encaja, "responde solo" igual le pregunta a la dueña: un pedido tan preciso lo decide ella
        await post('/api/pro/quest', { need: 'alguien que haga vitrales artesanales' });
        vq = (await proOf()).quests.find((q) => /vitrales/.test(q.need));
        ok(vq && vq.offers.length === 0 && (await mget('/api/pro')).body.inbox.some((x) => x.kind === 'pre' && /vitrales/.test(x.need)), 'en "responde solo", si encaja una sola persona, le pregunta antes a la dueña');
        await drop('alguien que haga vitrales artesanales');
        const vilma = (await msend('POST', '/api/contact', { name: 'Vilma Vitrales', closeness: 4, canHelp: 'vitrales artesanales' })).body;
        await post('/api/pro/quest', { need: 'alguien que haga vitrales artesanales' });
        vq = (await proOf()).quests.find((q) => /vitrales/.test(q.need));
        ok(vq && vq.offers.length === 1 && vq.offers[0].state === 'disponible', 'con el dueño respondiendo solo, hay camino');
        await msend('DELETE', `/api/contact/${vilma.id}?hard=1`);
        await editQuests('alguien que haga vitrales artesanales', (d) => { d.offers[0].availUntil = '2000-01-01T00:00:00Z'; });
        vq = (await proOf()).quests.find((q) => /vitrales/.test(q.need));
        ok(vq && vq.offers[0].state === 'vencida' && /ya no está disponible/.test(vq.offers[0].why), 'un camino que nadie eligió en 14 días deja de estar disponible');
        ok((await (await fetch(U + 'api/pro', { headers: { cookie: cookie + '; red_lang=en' } })).json()).quests.find((q) => /vitrales/.test(q.need)).offers[0].why === 'That path is no longer available.', 'y el porqué se lee en inglés con la app en inglés');
        await drop('alguien que haga vitrales artesanales');
        { // retirar un pedido: quien busca se arrepiente antes de que contesten, y nadie queda mal
          await post('/api/pro/quest', { need: 'alguien que haga vitrales artesanales' });
          const pv = (await mget('/api/pro')).body.inbox.find((x) => x.kind === 'pre' && /vitrales/.test(x.need)); await msend('POST', '/api/pro/answer', { q: pv.q, o: pv.o, ok: true });
          vq = (await proOf()).quests.find((q) => /vitrales/.test(q.need)); const oid = vq.offers[0].id; await post(`/api/pro/quest/${vq.id}/pick`, { o: oid });
          const held = (await mget('/api/pro')).body.inbox.some((x) => x.kind === 'hold' && /vitrales/.test(x.need));
          const trustWas = (await proOf()).peers.find((x) => !x.remote).trust;
          const wd = await post(`/api/pro/quest/${vq.id}/withdraw`, { o: oid }); const after = await proOf(); vq = after.quests.find((q) => /vitrales/.test(q.need));
          ok(held && wd.status === 200 && vq.offers[0].state === 'rechazada' && /retiró/.test(vq.offers[0].why) && vq.offers[0].whyCode === 'withdrawn' && !(await mget('/api/pro')).body.inbox.some((x) => /vitrales/.test(x.need)) && after.peers.find((x) => !x.remote).trust === trustWas && (await post(`/api/pro/quest/${vq.id}/withdraw`, { o: oid })).status === 409, 'quien busca puede retirar un pedido antes de que contesten: sale de la bandeja de quien presenta y a nadie le cuesta');
          await drop('alguien que haga vitrales artesanales'); }
        const mineV = await api('POST', '/api/contact', { name: 'Vito de mi agenda', closeness: 2, methods: [{ type: 'phone', value: '011 4444-7788' }] });
        await post('/api/pro/quest', { need: 'alguien que haga vitrales artesanales' });
        vq = (await proOf()).quests.find((q) => /vitrales/.test(q.need));
        ok(vq && (vq.offers.length === 1 || (await mget('/api/pro')).body.inbox.some((x) => /vitrales/.test(x.need))), 'tener a esa persona en tu propia agenda no cambia la respuesta (si no, serviría para averiguar si alguien está en una red)');
        await drop('alguien que haga vitrales artesanales'); await api('DELETE', `/api/contact/${mineV.id}?hard=1`); await msend('DELETE', `/api/contact/${vito.id}?hard=1`); }
      // agenda de nombre y teléfono: lo que dice el nombre sirve para buscar ("Juan Plomero"), y si nadie encaja, el agente le
      // pregunta a la dueña si conoce a alguien; lo que cuenta queda en la ficha
      { const bare = ['Nico Bare', 'Sole Bare', 'Fer Bare', 'Gabi Bare', 'Lu Bare', 'Mati Bare'].map((name, i) => ({ name, methods: [{ type: 'phone', value: '11 4000-00' + (10 + i) }] }));
        await msend('POST', '/api/contacts/bulk', { contacts: [...bare, { name: 'Juan Plomero', closeness: 3, methods: [{ type: 'phone', value: '11 4000-0099' }] }] });
        const sql = async (q, a) => { const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); const r = await c.query(q, a); await c.end(); return r; };
        const modeWas = (await mget('/api/pro')).body.mode; await msend('PUT', '/api/pro/settings', { mode: 'ask' }); // que pregunte, para ver a quién encontró
        await post('/api/pro/quest', { need: 'un plomero de confianza' });
        let inb = (await mget('/api/pro')).body.inbox; const pl = inb.find((x) => x.kind === 'pre' && /plomero/.test(x.need));
        await msend('PUT', '/api/pro/settings', { mode: modeWas });
        ok(!!pl && !pl.blind && pl.candidates.some((c) => c.name === 'Juan Plomero'), 'lo que dice el nombre ("Juan Plomero") alcanza para que el agente lo encuentre');
        await dropQuests('un plomero de confianza'); // vuelve al cupo del mes
        // los pedidos de antes en esta prueba ya le pudieron mandar "¿conocés a alguien?" (su agenda importada es de nombres): no cuentan para el tope acá
        for (const r of await questRows()) {
          const offs = r.data.offers || []; if (!offs.some((o) => o.blind && o.holder === 'u' + lm.member)) continue;
          await sql(`UPDATE items SET data=$2 WHERE id=$1`, [r.id, { ...r.data, offers: offs.map((o) => (o.blind && o.holder === 'u' + lm.member ? { ...o, blind: false } : o)) }]);
        }
        await post('/api/pro/quest', { need: 'alguien que importe vinos de Mendoza' }); mine = await proOf();
        const qv = mine.quests.find((q) => /vinos/.test(q.need));
        inb = (await mget('/api/pro')).body.inbox; const bl = inb.find((x) => x.kind === 'pre' && /vinos/.test(x.need));
        ok(qv && qv.offers.length === 0 && !!bl && bl.blind === true && bl.candidates.length === 0 && !JSON.stringify(mine.quests).includes('Bare'), 'si nadie encaja y la red es casi toda nombre y teléfono, le pregunta a la dueña si conoce a alguien (quien busca no ve nada)');
        await mp.goto(U + '#/agentes'); await mp.reload(); await idle();
        const card = mp.locator('[data-act=pro-open]', { hasText: 'vinos' });
        ok(await card.count() === 1 && /Conocés a alguien/.test(await card.innerText()), 'en su pantalla aparece como "¿Conocés a alguien?"');
        await card.click(); await idle();
        await mp.fill('#pro-who', 'Nico Bare'); await mp.fill('#pro-what', 'importa vinos de Mendoza');
        await mp.locator('[data-act=pro-answer][data-blind="1"]').click(); await idle();
        mine = await proOf(); const ov = mine.quests.find((q) => /vinos/.test(q.need)).offers[0];
        const nico = (await mget('/api/all')).body.contacts.find((c) => c.name === 'Nico Bare');
        ok(ov && ov.state === 'disponible' && ov.strength === 'conocido' && !JSON.stringify(mine.quests).includes('Nico'), 'al elegir a alguien aparece el camino, como "conocido", sin el nombre');
        ok(nico.canHelp === 'importa vinos de Mendoza', 'lo que contó de qué hace queda en su ficha');
        // tope: ya le preguntó dos veces esta semana (la de los vinos se borra para liberar el cupo; quedan dos de otra persona)
        await dropQuests('alguien que importe vinos de Mendoza');
        for (const k of [1, 2]) await sql(`INSERT INTO items(kind, data) VALUES ('quest', $1)`, [{ from: 'u999', need: 'tope ' + k, at: new Date().toISOString(), offers: [{ id: 1, holder: 'u' + lm.member, via: [], state: 'oculta', blind: true }] }]);
        await post('/api/pro/quest', { need: 'una persona que sepa de cetrería' }); inb = (await mget('/api/pro')).body.inbox;
        ok(!inb.some((x) => /cetrería/.test(x.need)), 'como mucho dos veces por semana');
        await dropQuests('una persona que sepa de cetrería'); await sql(`DELETE FROM items WHERE kind='quest' AND data->>'from' = 'u999'`);
        await sql(`DELETE FROM items WHERE kind='contact' AND data->>'name' = ANY($1)`, [[...bare.map((x) => x.name), 'Juan Plomero']]); }
      { const nf = (path, b) => fetch(U + 'api/public/no-ofrecer' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
        const ph = await nf('', { value: '11 5555-0300' }); const phj = await ph.json();
        ok(ph.status === 400 && phj.code === 'phone_needs_link' && !(await mget('/api/all')).body.contacts.find((c) => c.name === 'Carlos C.').noOffer, 'un teléfono escrito en /no-ofrecer no saca a nadie: no se puede comprobar que es de quien lo escribe');
        const nm = await nf('', { value: 'olga.opt@example.com' }); ok(nm.status === 503 && (await nm.json()).code === 'no_mail', 'un mail tampoco, si el servidor no puede mandar el link para confirmarlo');
        const olga = (await msend('POST', '/api/contact', { name: 'Olga Optout', closeness: 3, methods: [{ type: 'email', value: 'Olga.Opt@example.com' }] })).body;
        // el link que le llegaría por mail (acá, la fila que deja el pedido): sirve una vez y vale en todas las redes que la tienen con ese mail
        const req = async (undo) => { const tok = crypto.randomBytes(18).toString('base64url'); await dbq(`INSERT INTO items(kind, data) VALUES ('optoutreq', $1)`, [{ hash: crypto.createHash('sha256').update(tok).digest('hex'), email: 'olga.opt@example.com', undo, exp: new Date(Date.now() + 3600e3).toISOString() }]); return tok; };
        const reg = async () => +(await dbq(`SELECT count(*)::int AS n FROM items WHERE kind='optout'`)).rows[0].n; const before = await reg();
        const t1 = await req(false); const c1 = await nf('/confirm', { c: t1 });
        ok(c1.status === 200 && (await mget('/api/all')).body.contacts.find((c) => c.id === olga.id).noOffer === true && (await reg()) === before + 1, 'con el link del mail, no la proponen más (y queda en el registro, sin su mail)');
        ok((await nf('/confirm', { c: t1 })).status === 404, 'el link de confirmación sirve una sola vez');
        ok(!JSON.stringify((await dbq(`SELECT data FROM items WHERE kind='optout'`)).rows).includes('olga'), 'el registro no guarda el mail');
        ok((await nf('/confirm', { c: await req(true) })).status === 200 && !(await mget('/api/all')).body.contacts.find((c) => c.id === olga.id).noOffer && (await reg()) === before, 'con el mismo mail confirmado, puede volver atrás');
        await msend('DELETE', '/api/contact/' + olga.id); }
      // pantallas
      await p.goto(U + '#/agentes'); await p.reload(); await idle();
      const mainOk = await p.locator('#fquest').count() === 1 && await p.locator('.card:has-text("Por Laura")').count() === 1 && await p.locator('[data-act=pro-pick]').count() === 1 && await p.locator('[data-act=pro-mode]').count() === 0;
      await p.goto(U + '#/agentes/ajustes'); await idle();
      ok(mainOk && await p.locator('.pro-tag').count() >= 1 && await p.locator('[data-act=pro-mode].on:has-text("Responde solo")').count() === 1, 'la red de agentes muestra búsquedas y caminos; las reglas están en "Tu agente"');
      await p.goto(U + '#/agentes'); await idle();
      await p.goto(U + '#/conectar'); await idle();
      ok(await p.locator('[data-go=agentes]').count() >= 1, 'con PRO hay acceso desde Conectar');
      // copiloto y conector
      { const mk = await api('POST', '/api/tokens', { name: 'Claude', scope: 'mcp' }); const rpc = (body) => fetch(U + 'mcp/' + mk.token, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
        const names = (await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).result.tools.map((t) => t.name);
        const seen = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'ver_caminos', arguments: {} } });
        ok(names.includes('buscar_camino') && /arquitecta de locales/.test(seen.result.content[0].text) && !/Inés/.test(seen.result.content[0].text), 'con PRO, Claude también puede ver y lanzar búsquedas');
        await put('/api/admin/settings', { pro: false });
        ok(!(await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' })).result.tools.some((t) => t.name === 'buscar_camino') && (await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'ver_caminos', arguments: {} } })).result.isError === true, 'y con PRO apagado esas herramientas no existen');
        await put('/api/admin/settings', { pro: true }); for (const t of await api('GET', '/api/tokens')) if (t.id === mk.id) await api('DELETE', '/api/tokens/' + t.id); }

      console.log('Red PRO: entre dos instalaciones');
      const PB = PORT + 2, UB = `http://localhost:${PB}/`; const dbB = process.env.DATABASE_URL.replace(/\/[^/?]+(\?|$)/, '/red_e2e_b$1');
      { const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); if (!(await c.query(`SELECT 1 FROM pg_database WHERE datname='red_e2e_b'`)).rows.length) await c.query('CREATE DATABASE red_e2e_b'); await c.end();
        const cb = new Client({ connectionString: dbB }); await cb.connect(); await cb.query('DROP TABLE IF EXISTS items'); await cb.end(); }
      const srvB = spawn(process.execPath, [path.join(__dirname, '..', '..', 'server.js')], { env: { ...process.env, DATABASE_URL: dbB, PORT: String(PB), APP_PASSWORD: PW, ANTHROPIC_API_KEY: '', PRO_NOISE: '0', PRO_SYNC_MS: '0', FED_ALLOW_LOCAL: '1', CALENDAR_ICS_URL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
      let logB = ''; srvB.stdout.on('data', (x) => (logB += x)); srvB.stderr.on('data', (x) => (logB += x));
      try {
        for (let i = 0; i < 100 && !/escuchando/.test(logB); i++) await idle();
        let ck = ''; const apiB = async (method, url, body) => { const r = await fetch(UB + url.replace(/^\//, ''), { method, headers: { 'content-type': 'application/json', cookie: ck }, body: body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) ck = sc.split(';')[0]; return { status: r.status, body: await r.json().catch(() => null) }; };
        await apiB('POST', '/api/login', { password: PW }); await apiB('PUT', '/api/settings', { myName: 'Berta Remota' });
        const mex = (await apiB('POST', '/api/contact', { name: 'Mario México', closeness: 4, canHelp: 'abrir operación fintech en México', rubros: [{ name: 'Fintech', role: 'country manager' }] })).body;
        const opta = (await apiB('POST', '/api/contact', { name: 'Olivia Opta', closeness: 3, canHelp: 'operación fintech en México', methods: [{ type: 'email', value: 'olivia.opta@example.com' }] })).body;
        const code = (await post('/api/pro/links', {})).body.code;
        await apiB('PUT', '/api/admin/settings', { pro: false }); // viene prendida: se apaga para probar que así no conecta
        ok((await apiB('POST', '/api/pro/links/join', { code })).status === 403, 'una red sin PRO no se puede conectar');
        await apiB('PUT', '/api/admin/settings', { pro: true }); await apiB('PUT', '/api/pro/settings', { mode: 'auto' });
        ok((await post('/api/pro/links/join', { code })).status === 400, 'un código propio no sirve para conectarse con uno mismo');
        const join = await apiB('POST', '/api/pro/links/join', { code }); mine = await proOf();
        ok(join.status === 200 && join.body.pending === true && mine.links.length === 1 && mine.links[0].status === 'confirmar' && mine.links[0].name === 'Berta Remota' && !mine.peers.some((x) => x.remote) && (await apiB('GET', '/api/pro')).body.links[0].status === 'esperando', 'quien pegó el código espera: del otro lado tienen que confirmar que es quien esperaban');
        ok((await fetch(U + 'api/fed/ask', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + 'b'.repeat(48) }, body: JSON.stringify({ need: 'alguien de fintech en México' }) })).status === 401 && (await post(`/api/pro/links/${mine.links[0].id}/confirm`, { ok: true })).status === 200, 'y hasta que confirman, ese vínculo no pregunta ni contesta');
        mine = await proOf();
        ok(mine.links.length === 1 && mine.links[0].status === 'activo' && mine.peers.some((x) => x.remote && x.name === 'Berta Remota') && (await apiB('GET', '/api/pro')).body.links[0].status === 'activo' && (await apiB('POST', '/api/pro/links/join', { code })).status === 400, 'dos instalaciones se conectan con un código de un solo uso');
        ok((await fetch(UB + 'api/fed/ask', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + 'a'.repeat(48) }, body: JSON.stringify({ need: 'alguien de fintech en México' }) })).status === 401, 'sin el secreto del vínculo, la otra red no contesta');
        const fq = await post('/api/pro/quest', { need: 'alguien que haya abierto operación fintech en México' }); mine = await proOf();
        // aunque allá "responde solo", a una Red recién conectada (todavía sin ninguna presentación hecha) no le contesta sin preguntar
        const preB = (await apiB('GET', '/api/pro')).body.inbox.find((x) => x.kind === 'pre');
        ok(!mine.quests[0].offers.some((o) => o.by === 'Berta Remota') && !!preB, 'a una Red recién conectada, "responde solo" igual le pregunta antes a su dueña');
        await apiB('POST', '/api/pro/answer', { q: preB.q, o: preB.o, ok: true }); mine = await proOf();
        const ro = mine.quests[0].offers.find((o) => o.by === 'Berta Remota');
        ok(fq.status === 200 && !!ro && ro.state === 'disponible' && !JSON.stringify(mine.quests).includes('Mario'), 'el agente de otra instalación contesta que hay un camino, sin nombres');
        await post(`/api/pro/quest/${mine.quests[0].id}/pick`, { o: ro.id });
        const inB = (await apiB('GET', '/api/pro')).body.inbox.find((x) => x.kind === 'hold');
        ok(!!inB && inB.candidates[0].name === 'Mario México' && (await proOf()).quests[0].offers.find((o) => o.id === ro.id).state === 'elegida', 'el pedido llega a la otra red, donde su dueño ve a quién presentar');
        { // pidió acá (en la otra instalación) que no la propongan: allá no se la puede presentar, y acá nadie se entera de a quién consultaron
          const tok = crypto.randomBytes(18).toString('base64url'); await dbq(`INSERT INTO items(kind, data) VALUES ('optoutreq', $1)`, [{ hash: crypto.createHash('sha256').update(tok).digest('hex'), email: 'olivia.opta@example.com', undo: false, exp: new Date(Date.now() + 3600e3).toISOString() }]);
          await fetch(U + 'api/public/no-ofrecer/confirm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ c: tok }) });
          const set = await fetch(U + 'api/fed/optout', { method: 'GET' }); ok(set.status === 401, 'lo que se publica de "no me propongan" es solo para instalaciones vinculadas');
          ok(inB.candidates.some((c) => c.name === 'Olivia Opta'), 'allá encaja con el pedido');
          const blocked = await apiB('POST', '/api/pro/answer', { q: inB.q, o: inB.o, ok: true, candidate: opta.id });
          const rawA = JSON.stringify((await dbq(`SELECT data FROM items WHERE kind IN ('optout','questlog','fedlink','quest')`)).rows);
          ok(blocked.status === 409 && (await apiB('GET', '/api/all')).body.contacts.find((c) => c.id === opta.id).noOffer === true && !/olivia/i.test(rawA), 'quien pidió en una instalación vinculada que no la propongan no se puede presentar allá, y esta instalación no se entera de a quién le preguntaron');
          ok((await proOf()).quests[0].offers.find((o) => o.id === ro.id).state === 'elegida', 'el camino sigue en pie: su dueña elige a otra persona'); }
        const accB = await apiB('POST', '/api/pro/answer', { q: inB.q, o: inB.o, ok: true, candidate: mex.id });
        { // la otra instalación avisa (vacío y firmado) cuando cambia lo que quien buscó vería: acá se pone al día sin preguntar
          let st = ''; for (let i = 0; i < 40 && st !== 'aceptada'; i++) { await new Promise((r) => setTimeout(r, 150)); st = ((await questRows()).find((r) => r.data.need === 'alguien que haya abierto operación fintech en México')?.data.offers || []).find((o) => o.id === ro.id)?.state; }
          ok(st === 'aceptada', 'cuando allá eligen a quién presentar, acá se entera solo (sin que nadie mire la búsqueda)'); }
        const allB = (await apiB('GET', '/api/all')).body; const itB = allB.intros.find((i) => i.id === accB.body.intro);
        ok(!!itB && itB.b === mex.id && /llegó por la red de agentes/i.test(allB.contacts.find((c) => c.id === itB.a).notes) && (await proOf()).quests[0].offers.find((o) => o.id === ro.id).state === 'aceptada', 'la intro se arma allá y acá se ve el avance');
        // la persona presentada dice que sí desde su link, en un navegador: ahí se crea su propia clave, que la instalación no tiene
        const tc = await browser.newContext({ locale: 'es-AR' }); const tp = await tc.newPage(); tp.on('pageerror', (e) => errs.push('si: ' + e.message));
        await tp.goto(UB + 'si/' + itB.optin.b.token); await settle(tp); await tp.click('button[data-a=si]'); await settle(tp);
        const itB2 = (await apiB('GET', '/api/all')).body.intros.find((i) => i.id === itB.id);
        ok(itB2.optin.b.answer === 'si' && /^[\w-]{43}$/.test(itB2.optin.b.key || '') && !/priv/i.test(JSON.stringify(itB2.optin.b)), 'al decir que sí, el navegador de la persona presentada crea su clave y manda solo la parte pública');
        await apiB('PUT', '/api/intro/' + itB.id, { ...itB2, bOk: true, status: 'hecha' }); mine = await proOf(); const rd = mine.quests[0].offers.find((o) => o.id === ro.id);
        ok(rd.state === 'hecha' && rd.revealed.target === 'Mario México' && rd.revealed.holder === 'Berta Remota', 'y al final se revela la persona, también entre instalaciones');
        { // los pedidos entre las dos instalaciones van firmados: ninguna guarda ya un secreto para llamar a la otra
          const rows = async (url) => { const c = new Client({ connectionString: url }); await c.connect(); try { return (await c.query(`SELECT data FROM items WHERE kind='fedlink' AND NOT (data ? 'guest')`)).rows.map((r) => r.data); } finally { await c.end(); } };
          const la = (await rows(process.env.DATABASE_URL)).find((l) => l.name === 'Berta Remota'); let lb = (await rows(dbB))[0];
          const wk = await (await fetch(UB + '.well-known/wpp.json')).json();
          ok(!!la && !!la.sig && !la.out && !la.inHash && !!lb.sig && !lb.out && !lb.inHash && !lb.sig.pending && la.sig.peerKey === wk.keys.requests.key && la.sig.out === lb.sig.in && lb.sig.out === la.sig.in && wk.features.includes('signatures') && wk.features.includes('withdraw'), 'el vínculo pasó solo a pedidos firmados, con la clave que cada instalación publica');
          ok((await fetch(UB + 'api/fed/quest/1', { headers: { 'wpp-link': lb.sig.in, 'signature-input': 'sig1=("@method" "@target-uri" "wpp-link");created=' + Math.floor(Date.now() / 1000) + ';nonce="abcdefgh1234";keyid="x";alg="ed25519"', signature: 'sig1=:' + Buffer.alloc(64).toString('base64') + ':' } })).status === 401, 'una firma que no es de la otra instalación no pasa');
          // renovar la clave: a la otra instalación se le avisa en la próxima llamada, firmando con la anterior
          const before = lb.sig.peerKey; const rot = await post('/api/admin/pro/rotate-key', {}); await proOf(); lb = (await rows(dbB))[0];
          const wa = await (await fetch(U + '.well-known/wpp.json')).json();
          ok(rot.status === 200 && lb.sig.peerKey !== before && lb.sig.peerKey === wa.keys.requests.key && wa.keys.requests.kid === rot.body.kid, 'al renovar la clave, la otra instalación se entera sola y sigue todo andando'); }
        await post(`/api/pro/quest/${mine.quests[0].id}/outcome`, { o: ro.id, ok: true }); mine = await proOf();
        ok(mine.quests[0].offers.find((o) => o.id === ro.id).state === 'fruto' && /dio fruto/.test(mine.peers.find((x) => x.remote).reason) && /intro/.test((await apiB('GET', '/api/pro')).body.peers[0].reason), 'la confianza se anota de los dos lados');
        { // recibos entre instalaciones: lo firma la de quien presentó, y quien buscó lo contrafirma desde la suya
          const verify = async (base, receipt) => (await fetch(base + 'api/public/receipts/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ receipt }) })).json();
          const one = async (url, sql) => { const c = new Client({ connectionString: url }); await c.connect(); try { return (await c.query(sql)).rows.map((r) => r.data); } finally { await c.end(); } };
          const rA = mine.receipts.find((r) => r.foreign); let prB = (await apiB('GET', '/api/pro')).body; let rB = prB.receipts[0];
          ok(!!rA && rA.foreign === UB.slice(0, -1) && rA.issuer === UB.slice(0, -1) && rA.seekerAt === U.slice(0, -1) && rA.connector === 'Berta Remota' && rA.v === 4 && rA.text.split('~')[0].split('.').length === 3 && !rA.to && !JSON.stringify(rA).includes('Mario'), 'cuando una presentación entre dos instalaciones da fruto, quien buscó recibe el recibo que firmó la otra, sin el nombre de la persona presentada');
          ok(!!rB && rB.text.split('~')[0] === rA.text.split('~')[0] && rA.signed.seeker === true && rB.signed.seeker === true && rB.signed.target === false, 'quien buscó lo contrafirma con la clave de su agente, y la contrafirma vuelve a la instalación que lo emitió');
          const qB = (await questRows(dbB)).pop().data;
          ok(/^[\w-]{43}$/.test((qB.seeker || {}).key || '') && qB.behalf === '' && !!rA.seekerKey, 'el pedido viajó firmado por quien busca: la otra red anotó su clave, y es la que nombra el recibo');
          ok(!mine.creds.some((c) => c.role === 'seeker' && c.foreign) && !prB.creds.some((c) => c.role === 'connector'), 'las credenciales (en lo que se apoya un tercero) esperan a que la persona presentada confirme que le sirvió');
          const vA = await verify(U, rA.text), vB = await verify(UB, rA.text);
          ok(vA.valid === true && vA.issuedBy === UB.slice(0, -1) && vA.countersigned.seeker === true && vB.valid === true && !vB.issuedBy && (await verify(U, rA.text.replace(/^(.{30})./, (m0, a) => a + (m0[30] === 'A' ? 'B' : 'A')))).valid === false, 'el recibo se comprueba en cualquiera de las dos instalaciones');
          // la persona presentada cuenta que le sirvió, desde el mismo navegador: firma con su clave
          await tp.goto(UB + 'si/' + itB.optin.b.token); await settle(tp); await tp.click('button[data-o=si]'); await settle(tp);
          prB = (await apiB('GET', '/api/pro')).body; rB = prB.receipts[0]; mine = await proOf(); mine = await proOf(); const rA2 = mine.receipts.find((r) => r.foreign);
          const full = await verify(UB, rB.text);
          ok(rB.signed.targetOwn === true && rB.signed.target === true && !!rB.targetOwnKey && full.countersigned.targetOwn === true && full.countersigned.seeker === true, 'la persona presentada firma el recibo con su propia clave, la que quedó en su navegador');
          ok(!!rA2 && rA2.signed.targetOwn === true && rA2.text === rB.text, 'y esa firma le llega también a quien buscó, en la otra instalación');
          ok(mine.creds.some((c) => c.role === 'seeker' && c.foreign === UB.slice(0, -1)) && prB.creds.some((c) => c.role === 'connector' && !c.foreign), 'con su confirmación, cada uno se queda con su credencial: quien buscó, la que firmó la otra red (le llega con el estado del camino)');
          const rawB = await one(dbB, `SELECT data FROM items WHERE kind IN ('quest','receipt','intro','questlog','cred','setting')`); const stored = JSON.stringify(rawB.map((x) => sealer.openDeep(JSON.parse(JSON.stringify(x)))));
          ok(/"tkey":\{/.test(stored) && !/"tkey":\{[^}]*"priv"/.test(stored), 'la instalación no se queda con ninguna clave privada de esa presentación');
          if (process.env.DATA_KEY) { const raw = JSON.stringify(rawB.filter((x) => !x.optin)) + JSON.stringify(rawB.filter((x) => x.optin).map((x) => x.optin)); // de la intro (que vive en la red de quien presenta, con sus nombres en claro como el resto) se mira solo el link
            ok(/fintech en México/.test(stored) && /PRIVATE KEY/.test(stored) && raw.includes(itB.optin.b.token) === false && stored.includes(itB.optin.b.token) && !/fintech en México|PRIVATE KEY|"connector"|"holder":"u0"/.test(raw) && /"th":"[0-9a-f]{64}"/.test(raw), 'en la base van cifrados lo que se buscó, quién encajó, los nombres del recibo, las claves y el link de la persona presentada (del que queda solo la huella)'); }
          await tc.close(); }
      } finally { srvB.kill(); }
      console.log('Red PRO: otra implementación del protocolo le habla a esta instalación y la revisa');
      { // El corredor de conformidad (wpp/conformance.js) se conecta como un nodo mínimo, hecho aparte de esta app, y
        // recorre el protocolo entero. Del lado de Red hay una persona: confirma la conexión, dice que hay un camino,
        // elige a quién presentar; y la persona presentada dice que sí.
        const { runConformance } = require('../../wpp/conformance.js');
        await api('POST', '/api/contact', { name: 'Clara Conformidad', closeness: 4, canHelp: 'auditorías de conformidad de protocolos entre agentes', rubros: [{ name: 'Auditoría de protocolos', role: 'auditora' }] });
        await api('POST', '/api/contact', { name: 'Ciro Conforme', closeness: 4, canHelp: 'auditorías de conformidad de protocolos', rubros: [{ name: 'Auditoría de protocolos', role: 'socio' }] });
        const code = (await post('/api/pro/links', {})).body.code; let done = false; const steps = [];
        const drive = (async () => { while (!done) { try {
          const st = await proOf();
          for (const l of st.links.filter((x) => x.status === 'confirmar' && x.name === 'WPP conformance runner')) await post(`/api/pro/links/${l.id}/confirm`, { ok: true });
          for (const x of st.inbox.filter((i) => /auditor/.test(i.need))) {
            if (x.kind === 'pre') await post('/api/pro/answer', { q: x.q, o: x.o, ok: true });
            if (x.kind === 'hold') { const acc = await post('/api/pro/answer', { q: x.q, o: x.o, ok: true, candidate: x.candidates[0].id }); const it = (await api('GET', '/api/all')).intros.find((i) => i.id === acc.body.intro);
              await fetch(U + 'api/public/optin/' + it.optin.b.token, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ answer: 'si' }) });
              await api('PUT', '/api/intro/' + it.id, { ...(await api('GET', '/api/all')).intros.find((i) => i.id === it.id), bOk: true, status: 'hecha' }); }
          } } catch (_) { /* se vuelve a intentar */ } await idle(); } })();
        const r = await runConformance({ target: U.slice(0, -1), code, allowLocal: true, waitMs: 40000, full: { need: 'alguien que haga auditorías de conformidad de protocolos' }, onStep: (x) => steps.push(x) });
        done = true; await drive;
        ok(r.failed === 0 && r.passed >= 24 && r.results.some((x) => x.id === 'full-receipt' && x.status === 'pass'), 'Red pasa el corredor de conformidad, de la tarjeta al recibo contrafirmado' + (r.failed ? ': ' + r.results.filter((x) => x.status === 'fail').map((x) => x.id + ' (' + x.detail + ')').join('; ') : ''));
        ok(!(await proOf()).links.some((l) => l.name === 'WPP conformance runner'), 'y al terminar, el corredor corta el vínculo'); }
      await put('/api/pro/settings', { mode: 'ask' }); await put('/api/admin/settings', { pro: false });
      await p.goto(U + '#/conectar'); await p.reload(); await idle();
      ok(await p.locator('[data-go=agentes]').count() === 0 && (await proOf()).enabled === false, 'al apagar PRO, Red vuelve a ser LITE'); }

    ok((await msend('POST', '/api/account/password', { current: 'clave-larga-1', next: 'corta' })).status === 400 && (await msend('POST', '/api/account/password', { current: 'clave-larga-1', next: 'clave-larga-1' })).status === 200, 'la invitada puede cambiar su contraseña');
    await api('PUT', '/api/admin/users/' + lm.member, { aiCap: null, status: 'paused' });
    ok((await mget('/api/all')).status === 401, 'con el acceso en pausa no entra');
    await api('PUT', '/api/admin/users/' + lm.member, { status: 'active' });
    ok((await mget('/api/all')).status === 200, 'al devolverle el acceso vuelve a entrar');
    const lg = await (await browser.newContext({ locale: 'es-AR' })).newPage(); await lg.goto(U); await settle(lg);
    const st1 = await lg.evaluate(() => fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'laura@ejemplo.com', password: 'mala' }) }).then((r) => r.status));
    const st2 = await lg.evaluate(() => fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'laura@ejemplo.com', password: 'clave-larga-1' }) }).then((r) => r.status));
    const who = await lg.evaluate(() => fetch('/api/me').then((r) => r.json()));
    ok(st1 === 401 && st2 === 200 && who.authed && who.admin === false, 'la invitada entra con su mail y contraseña');
    await lg.context().close();
    await api('PUT', '/api/admin/settings', { shareOthers: true });
    ok(((await mget('/api/all')).body.members || []).length === 0, 'con una sola invitada no hay otras redes para mostrarle');
    await api('PUT', '/api/admin/settings', { shareOthers: false });
    console.log('Atar invitados a fichas que ya tenías');
    { // alguien que ya usa Red y quedó con otra ficha: se ata a la que corresponde, sin unir o uniendo
      const otra = await api('POST', '/api/contact', { name: 'Laura I. (trabajo)', closeness: 2, company: 'Estudio Norte' });
      await api('POST', '/api/interaction', { date: '2026-10-01', contactIds: [otra.id], summary: 'almuerzo de trabajo con Laura' });
      let r = await api('PUT', `/api/admin/users/${lm.member}/contact`, { contactId: otra.id, merge: false }); d = await data();
      ok(r.ok && d.contacts.find((c) => c.id === otra.id).memberId === lm.member && d.contacts.find((c) => c.id === otra.id).closeness === 4 && !d.contacts.find((c) => c.id === lau.id).memberId && (await api('GET', '/api/admin')).users[0].contactId === otra.id, 'se puede atar a alguien que usa Red a otra ficha, sin unir');
      r = await api('PUT', `/api/admin/users/${lm.member}/contact`, { contactId: lau.id }); d = await data();
      ok(r.ok && r.merged === 1 && !d.contacts.find((c) => c.id === otra.id) && d.contacts.find((c) => c.id === lau.id).memberId === lm.member && d.contacts.find((c) => c.id === lau.id).company === 'Estudio Norte' && d.interactions.some((i) => /almuerzo de trabajo/.test(i.summary) && i.contactIds.includes(lau.id)) && d.members[0].contactId === lau.id, 'y uniendo, la ficha que tenía pasa a la elegida con sus encuentros');
      // y al revés: del lado de la invitada, quien la invitó se ata a la ficha que ya tenía de esa persona
      let md2 = (await mget('/api/all')).body; const hc = md2.contacts.find((c) => c.host);
      const ya = (await msend('POST', '/api/contact', { name: hc.name, closeness: 3, company: 'Su empresa' })).body;
      await msend('POST', '/api/interaction', { date: '2026-09-01', contactIds: [hc.id], summary: 'charla con quien me invitó' });
      await mp.goto(U + '#/ajustes/cuenta'); await mp.reload(); await settle(mp);
      ok(await mp.locator('[data-act=xhost]').count() === 1 && await mp.locator('text=Parece que ya tenías otra ficha suya').count() === 1, 'la invitada ve quién es en su red quien la invitó, y si parece tener otra ficha suya');
      await mp.click('[data-act=xhost]'); await settle(mp);
      ok(await mp.locator(`.cpick[data-cp="xh-c"] .cp-chip:has-text("${hc.name}")`).count() === 1 && await mp.locator('#xh-merge').count() === 1, 'y puede elegir esa ficha');
      await mp.click('[data-act=close]'); await settle(mp);
      ok((await api('PUT', '/api/account/host', { contactId: 1 })).error === 'Esto es para quien fue invitado', 'quien administra no tiene "quien te invitó"');
      const hr = await msend('PUT', '/api/account/host', { contactId: ya.id }); md2 = (await mget('/api/all')).body; const nh = md2.contacts.find((c) => c.host);
      ok(hr.status === 200 && hr.body.merged === 1 && nh && nh.id === ya.id && md2.contacts.filter((c) => c.host).length === 1 && !md2.contacts.find((c) => c.id === hc.id) && nh.closeness === 4 && md2.interactions.some((i) => /quien me invitó/.test(i.summary) && i.contactIds.includes(ya.id)), 'uniendo, queda una sola ficha de quien la invitó, con sus encuentros');
      ok(!(await data()).members[0].people.some((x) => x.co === 'Su empresa'), 'y esa ficha sigue sin contar como su red');
      // a quién marcaste que conoce: se le sugiere sumarlos a su red, solo con el nombre
      const juan = await api('POST', '/api/contact', { name: 'Juan Común', closeness: 3, methods: [{ type: 'phone', value: '11 4444 0001' }], notes: 'nota de juan' });
      const pia = await api('POST', '/api/contact', { name: 'Pía Privada', closeness: 3, private: true });
      const olga2 = await api('POST', '/api/contact', { name: 'Olga Restauradora', closeness: 2 });
      await api('POST', '/api/contact', { name: 'Beto Presentado', closeness: 2, introducedBy: lau.id });
      for (const x of [juan, pia, olga2]) await api('POST', '/api/relation', { a: lau.id, b: x.id, source: 'manual', date: '2026-11-01' });
      for (const [nm, src] of [['Nadia Grupo', 'whatsapp'], ['Ezequiel Evento', 'encuentro'], ['Sin Origen', null]]) { const x = await api('POST', '/api/contact', { name: nm, closeness: 2 }); await api('POST', '/api/relation', { a: lau.id, b: x.id, ...(src ? { source: src } : {}), date: '2026-11-01' }); }
      let sd = (await mget('/api/account/seeds')).body;
      ok(sd && sd.list.map((x) => x.n).join('|') === 'Juan Común|Beto Presentado' && !/4444|nota de juan|Pía|"id"/.test(JSON.stringify(sd)), 'a la invitada se le sugiere a quién marcaste que conoce: solo nombres, sin privados ni a quien ya tiene');
      ok(!/Nadia|Ezequiel|Sin Origen/.test(JSON.stringify(sd)), 'solo lo que marcaste vos: no los vínculos que salen solos de un encuentro, un grupo de WhatsApp o sin origen');
      await mp.goto(U + '#/hoy'); await mp.reload(); await settle(mp);
      ok(await mp.locator('[data-act=xseeds]').count() === 1, 'lo ve en Hoy');
      await mp.click('[data-act=xseeds]'); await settle(mp);
      await mp.locator('input[name=xseed]').nth(1).uncheck(); await mp.click('[data-act=xseedsgo]:not([data-v])'); await settle(mp);
      md2 = (await mget('/api/all')).body; const nj = md2.contacts.find((c) => c.name === 'Juan Común'); const hostNow = md2.contacts.find((c) => c.host);
      ok(nj && !nj.phone && !nj.notes.includes('nota de juan') && !md2.contacts.some((c) => c.name === 'Beto Presentado') && md2.relations.some((r) => [+r.a, +r.b].includes(nj.id) && [+r.a, +r.b].includes(hostNow.id)), 'al tildarla se crea su ficha (solo el nombre) y el vínculo con quien la invitó');
      ok((await mget('/api/account/seeds')).body.list.length === 0 && await mp.locator('[data-act=xseeds]').count() === 0, 'lo agregado o descartado no se vuelve a sugerir');
      const tomi = await api('POST', '/api/contact', { name: 'Tomi Nuevo', closeness: 2 }); await api('POST', '/api/relation', { a: lau.id, b: tomi.id, source: 'manual', date: '2026-11-02' });
      ok((await mget('/api/account/seeds')).body.list.map((x) => x.n).join() === 'Tomi Nuevo', 'si después marcás a alguien más, se le sugiere');
      // a quién sumó: quien la invitó lo ve como en común (aunque la ficha nueva no tenga teléfono ni mail) y se entera
      let od = await data(); let lmem = od.members.find((x) => x.member === lm.member);
      ok(lmem.seedN === 4 && lmem.people.filter((x) => x.s).length === 1 && lmem.people.find((x) => x.s).m === juan.id && !lmem.people.some((x) => x.n), 'quien la invitó ve a quién sumó de los que le sugirió, como en común y sin que viajen nombres');
      ok(!JSON.stringify((await mget('/api/all')).body.members || []).includes('"s":1'), 'eso lo ve solo quien la invitó');
      await p.goto(U + '#/hoy'); await p.reload(); await idle();
      ok(await p.locator(`button.banner[data-go="extendida/${lm.member}"]:has-text("Juan")`).count() === 1, 'y se lo avisa en Hoy');
      await p.click(`button.banner[data-go="extendida/${lm.member}"]`); await idle();
      ok(await p.locator('.card:has-text("Sumó a") .tag:has-text("Juan Común")').count() === 1 && await p.locator('#xmres .card:has-text("porque marcaste que se conocen")').count() === 1, 'en su red figura quiénes sumó por tu sugerencia');
      await p.goto(U + '#/hoy'); await idle();
      ok(await p.locator(`button.banner[data-go="extendida/${lm.member}"]`).count() === 0, 'una vez visto, el aviso de Hoy se va');
      // versión nueva: si el servidor sirve otra versión que la de la página abierta, avisa y pide actualizar
      const build = await p.evaluate(() => document.querySelector('meta[name="red-build"]').content);
      ok(/^[0-9a-f]{12}$/.test(build) && (await p.evaluate(() => fetch('/api/version').then((r) => r.json()))).build === build && await p.locator('#upd').count() === 0, 'la página sabe con qué versión se armó y, si es la del servidor, no avisa nada');
      await p.evaluate(() => { document.querySelector('meta[name="red-build"]').content = 'vieja'; return fetch('/api/all'); }); await api('GET', '/api/settings').catch(() => {});
      await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await idle();
      ok(await p.locator('#upd:has-text("Hay una versión nueva")').count() === 1 && await p.locator('#upd .upd-go').count() === 1, 'si quedó vieja, aparece el aviso de versión nueva con el botón para actualizar');
      await p.click('#upd .upd-go'); await idle();
      ok(await p.locator('#upd').count() === 0 && await p.evaluate(() => document.querySelector('meta[name="red-build"]').content) === build, 'al actualizar se recarga con la versión nueva y el aviso se va');
      // la misma persona sin teléfono ni mail en común: se cruza por el nombre, con un % de certeza
      const fran = await api('POST', '/api/contact', { name: 'Francisco Lejano', closeness: 2 }); const marta = await api('POST', '/api/contact', { name: 'Marta Similar', closeness: 2 }); await api('POST', '/api/contact', { name: 'Martín Distinto', closeness: 2 });
      await msend('POST', '/api/contact', { name: 'Pancho Lejano', closeness: 2, company: 'Lejanos SA' }); await msend('POST', '/api/contact', { name: 'Marta Similar Gómez', closeness: 2, company: 'Similares SRL' }); await msend('POST', '/api/contact', { name: 'Martina Distinto', closeness: 2, company: 'Distintos' });
      od = await data(); lmem = od.members.find((x) => x.member === lm.member); const by = (co) => lmem.people.find((x) => x.co === co);
      ok(by('Lejanos SA').m === fran.id && by('Lejanos SA').c >= 88 && by('Lejanos SA').c < 100, 'un apodo y el mismo apellido alcanzan para darla por conocida, con su % de certeza');
      ok(!by('Similares SRL').m && !by('Similares SRL').pm && !by('Distintos').m && !by('Distintos').pm, 'sin ver los nombres solo se dice lo casi seguro; Martín y Martina no son la misma persona');
      await msend('POST', '/api/account/names', { on: true }); od = await data(); lmem = od.members.find((x) => x.member === lm.member);
      ok(by('Similares SRL').pm === marta.id && by('Similares SRL').c >= 60 && by('Similares SRL').c < 88 && !by('Similares SRL').m && !by('Distintos').pm, 'si muestra los nombres, un nombre parecido se ofrece como "puede que ya la conozcas"');
      await p.goto(U + '#/extendida/buscar'); await p.reload(); await idle(); await p.click('[data-act=xchip][data-v=quizas]'); await idle();
      ok(await p.locator('#xres .card').count() === 1 && await p.locator('#xres .card:has-text("se parece a")').count() === 1 && await p.locator('#xres [data-act=peerask]').count() === 1, 'en la búsqueda avisa antes de pedir la intro');
      await p.click('#xres [data-act=xsame]:has-text("Es la misma")'); await idle();
      od = await data(); lmem = od.members.find((x) => x.member === lm.member);
      ok(by('Similares SRL').m === marta.id && !by('Similares SRL').c && await p.locator('#xres .card:has-text("se parece a")').count() === 0 && await p.locator('#xres [data-act=peerask]').count() === 0, '"Es la misma" la deja como en común y ya no se ofrece para una intro');
      ok((await api('POST', '/api/ext/same', { ks: [by('Lejanos SA').k], id: 0 })).ok && !(lmem = (await data()).members.find((x) => x.member === lm.member), by('Lejanos SA')).m && !by('Lejanos SA').pm, '"No es" la vuelve a dejar como nueva y no se pregunta más');
      ok(!!(await api('POST', '/api/ext/same', { ks: [by('Lejanos SA').k], id: 99999999 })).error && !!(await api('POST', '/api/ext/same', { ks: ['x'], id: 0 })).error, 'solo contra un contacto propio');
      await msend('POST', '/api/account/names', { on: false });
      // cómo te ven tus invitados: tu nombre siempre; lo demás, si lo compartís. Se completa sin pisar lo que cambiaron
      ok((await fetch(U + 'api/admin/settings', { method: 'PUT', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ hostCard: { email: 'no-es-mail' } }) })).status === 400, 'tu ficha para invitados valida el mail');
      await api('PUT', '/api/admin/settings', { hostCard: { email: 'gus@ejemplo.com', city: 'Rosario', company: 'Otra empresa' } }); md2 = (await mget('/api/all')).body; let hh = md2.contacts.find((c) => c.host);
      ok(hh && hh.email === 'gus@ejemplo.com' && hh.city === 'Rosario' && hh.company === 'Su empresa' && (await api('GET', '/api/admin')).settings.hostCard.email === 'gus@ejemplo.com', 'lo que compartís llega a la ficha tuya que ya tiene cada invitado, sin pisar lo que cambió');
      await api('PUT', '/api/settings', { myName: 'Gustavo M.' }); md2 = (await mget('/api/all')).body; hh = md2.contacts.find((c) => c.host);
      ok(hh && hh.name === 'Gustavo M.', 'si cambiás tu nombre, también cambia en su red');
      await api('PUT', '/api/settings', { myName: '' });
      const sinNombre = await fetch(U + 'api/admin/invites', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ name: 'Alguien' }) });
      const conNombre = await api('POST', '/api/admin/invites', { name: 'Alguien', myName: 'Gus' }); md2 = (await mget('/api/all')).body;
      ok(sinNombre.status === 400 && !!conNombre.id && md2.contacts.find((c) => c.host).name === 'Gus', 'sin tu nombre no se invita (así entienden que sos vos), y al ponerlo se actualiza en su red');
      await api('DELETE', '/api/admin/invites/' + conNombre.id);
      // una invitación sin usar: se ata a una ficha que ya tenías y, al aceptarla, no se crea otra
      const inv = await api('POST', '/api/admin/invites', { name: 'Nora Nueva' }); const nora = await api('POST', '/api/contact', { name: 'Nora N.', closeness: 3, city: 'Córdoba' });
      ok((await api('PUT', `/api/admin/invites/${inv.id}`, { contactId: lau.id })).error === 'Esa ficha ya es de otra persona que usa Red' && (await api('PUT', `/api/admin/users/${lm.member}/contact`, { contactId: 999999 })).error === 'Ese contacto no existe', 'no se ata a una ficha de otra persona que usa Red ni a una que no existe');
      await api('PUT', `/api/admin/invites/${inv.id}`, { contactId: nora.id });
      ok((await api('GET', '/api/admin')).invites.find((i) => i.id === inv.id).contactId === nora.id, 'una invitación sin usar se ata a una ficha que ya tenías');
      const acc = await fetch(U + 'api/public/invite/' + inv.path.split('/').pop(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Nora Nueva', email: 'nora@ejemplo.com', password: 'clave-larga-2', accept: true }) });
      d = await data(); const nu = (await api('GET', '/api/admin')).users.find((u) => u.email === 'nora@ejemplo.com');
      const ncookie = (acc.headers.get('set-cookie') || '').split(';')[0]; const nd = await (await fetch(U + 'api/all', { headers: { cookie: ncookie } })).json(); const noraHost = (nd.contacts || []).find((c) => c.host);
      ok(noraHost && noraHost.name === 'Gus' && noraHost.email === 'gus@ejemplo.com' && noraHost.city === 'Rosario' && noraHost.company === 'Otra empresa' && nd.contacts.length === 1, 'quien acepta arranca con tu ficha: tu nombre y lo que elegiste compartir');
      ok(acc.status === 200 && nu && nu.contactId === nora.id && d.contacts.filter((c) => /Nora/.test(c.name)).length === 1 && d.contacts.find((c) => c.id === nora.id).memberId === nu.id && d.contacts.find((c) => c.id === nora.id).closeness === 4, 'al aceptarla queda atada a esa ficha, como Cercano, sin crear otra');
      // pantallas
      await p.goto(U + '#/admin'); await p.reload(); await idle();
      // la lista de Administración puede llegar antes que la sincronización que trae su ficha: se espera a que esté
      ok(await shows(p, '.card:has-text("Nora Nueva"):has-text("su ficha: Nora N.")', 5000) && await p.locator('.card:has-text("Nora Nueva"):has-text("su ficha: Nora N.")').count() === 1, 'Administración muestra la ficha de cada uno');
      ok(await p.inputValue('#hc-name') === 'Gus' && await p.inputValue('#hc-email') === 'gus@ejemplo.com', 'en Administración ves cómo te ven tus invitados');
      await p.click(`[data-act=xuser][data-id="${nu.id}"]`); await idle();
      ok(await p.locator('.cpick[data-cp="xu-c"] .cp-chip:has-text("Nora N.")').count() === 1 && await p.locator('#xu-merge').count() === 1 && await p.locator('[data-act=xulink]').count() === 1, 'en Opciones se elige su ficha');
      await p.click('[data-act=close]'); await idle();
      await p.click('[data-act=xinvite]'); await idle();
      ok(await p.locator('.cpick[data-cp="xi-c"]').count() === 1, 'al invitar a alguien se puede elegir su ficha');
      await p.click('[data-act=close]'); await idle();
      await api('DELETE', '/api/admin/users/' + nu.id); }
    await api('DELETE', '/api/admin/users/' + lm.member);
    d = await data();
    ok((d.members || []).length === 0 && !d.contacts.find((c) => c.id === lau.id).memberId && (await mget('/api/all')).status === 401, 'borrar la cuenta saca su red y la deja como contacto');
    await mctx.close();

    console.log('Sincronización liviana');
    await api('PUT', `/api/contact/${caro.id}`, { ...d.contacts.find((c) => c.id === caro.id), name: 'Caro Renombrada' });
    await api('DELETE', `/api/request/${d.requests[0].id}`);
    allReqs.length = 0; await p.goto(U + '#/buscar'); await p.reload(); await idle();
    ok(allReqs.some((u) => /since=/.test(u)), 'al volver a abrir pide solo los cambios');
    ok(await p.locator('#results:has-text("Caro Renombrada")').count() === 1, 'trae el cambio hecho en otro lado');
    await p.goto(U + '#/conectar'); await idle(); ok(await p.locator('.section:has-text("Pedidos abiertos · 0")').count() === 1, 'lo borrado en otro lado desaparece');

    console.log('Encuentro: crear a la persona ahí mismo');
    await p.goto(U + '#/encuentro'); await idle(); await p.fill('#e-who-q', 'Zoe Recién'); await idle(); await p.click('[data-act=cpnew]'); await idle();
    await p.click('[data-act=edate][data-v="1"]'); await p.fill('#e-sum', 'Café en el centro'); await p.click('#fe button[type=submit]'); await idle();
    { const dd = await p.evaluate(() => fetch('/api/all').then((r) => r.json())); const z = dd.contacts.find((c) => c.name === 'Zoe Recién'); const it = z && dd.interactions.find((i) => (i.contactIds || []).includes(z.id));
      ok(z && it && it.summary === 'Café en el centro' && it.date === days(-1), 'encuentro con alguien nuevo: se crea el contacto y queda el encuentro de ayer');
      ok(z && (await p.evaluate(() => location.hash)) === '#/contacto/' + z.id && await p.locator('.add-row [data-act=addfavor]').count() === 1 && await p.locator('[data-act=xinvite]').count() === 1, 'la ficha nueva junta lo vacío en "Sumar a la ficha" y ya ofrece invitar'); }

    console.log('¿Lo mandaste? y cómo escribís');
    { const tap = (attrs) => p.evaluate((a) => { const b = document.createElement('button'); Object.entries(a).forEach(([k, v]) => b.setAttribute('data-' + k, v)); b.style.display = 'none'; document.body.appendChild(b); b.click(); b.remove(); }, attrs);
      await p.goto(U + '#/hoy'); await idle();
      await p.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; });
      // volver de WhatsApp: la app solo pregunta si pasó al menos 1,5 s desde que se abrió (si no, todavía no se fue), así que se deja pasar ese tiempo y nada más
      const back = async () => { await idle(); const at = await p.evaluate(() => { try { return JSON.parse(localStorage.getItem('red.sentq')).at; } catch { return 0; } }); await sleep(Math.max(0, at + 1600 - Date.now())); await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await idle(); };
      const styles = () => api('GET', '/api/style');
      await tap({ act: 'reconnect', id: edu.id }); await idle();
      await p.fill('#rc-msg', 'Che Edu! ¿Cómo va eso? Te mando un abrazo grande 🙌 y escribime a edu@busca-e2e.com'); await p.click('[data-act=wa][data-src=rc-msg]'); await idle();
      const st1 = await styles();
      ok(/wa\.me\/5491155550/.test((await p.evaluate(() => window.__opened)).join(' ')) || (await p.evaluate(() => window.__opened)).length === 1, 'Enviar por WhatsApp abre WhatsApp');
      ok(st1.samples.length === 1 && /abrazo grande/.test(st1.samples[0].final) && /\[nombre\]/.test(st1.samples[0].final) && /\[mail\]/.test(st1.samples[0].final) && !/Edu|busca-e2e/.test(st1.samples[0].final) && st1.samples[0].kind === 'reconnect', 'cambiaste el borrador: queda como ejemplo de tu estilo, sin nombres ni mails');
      await back();
      ok(await p.locator('#sentq:has-text("¿Le mandaste el mensaje a Edu?")').count() === 1, 'al volver de WhatsApp pregunta si lo mandaste');
      await p.click('#sentq [data-v="1"]'); await idle();
      { const dd = await data(); ok(dd.interactions.some((i) => (i.contactIds || []).includes(edu.id) && i.date === days(0) && /^Le escribí: Che Edu/.test(i.summary || '')) && await p.locator('#rc-msg').count() === 0 && await p.locator('#sentq').count() === 0, '"Sí" lo anota como "Ya le escribí" y cierra el panel'); }
      // sin cambios no aprende nada; cerrar la barra no anota nada
      const wrote = async (id) => (await data()).interactions.filter((i) => (i.contactIds || []).includes(id) && /^Le escribí/.test(i.summary || '')).length; const w0 = await wrote(caro.id);
      await tap({ act: 'reconnect', id: caro.id }); await idle(); await p.click('[data-act=wa][data-src=rc-msg]'); await idle();
      ok((await styles()).samples.length === 1, 'el borrador mandado tal cual no cuenta como ejemplo');
      await back(); await p.click('#sentq .upd-x'); await idle();
      ok(await wrote(caro.id) === w0 && await p.locator('#sentq').count() === 0, 'cerrar la pregunta no anota nada');
      await p.click('[data-act=close]', { timeout: 2000 }).catch(() => {}); await idle();
      // Claude redacta con tus ejemplos
      const n0 = calls.length; await tap({ act: 'reconnect', id: beto.id }); await idle(); await p.click('[data-act=rcai]'); await idle();
      const rsys = calls.slice(n0).map((c) => c.allSys).join(' ');
      ok(/CÓMO ESCRIBE EL USUARIO/.test(rsys) && /abrazo grande/.test(rsys) && !/busca-e2e/.test(rsys), 'Claude redacta con tus ejemplos de estilo');
      ok(await p.inputValue('#rc-msg') === 'Hola, te escribo por lo que hablamos.', 'el borrador de Claude queda en el mensaje');
      await p.click('[data-act=close]'); await idle();
      // intro: tocar WhatsApp la marca como preguntada; "No" lo deshace
      await tap({ act: 'intro', a: ana.id, b: edu.id, t: 'negocio', why: 'prueba' }); await idle(); await p.click('[data-act=wa][data-src=ia-a]'); await idle();
      const pairI = async () => (await data()).intros.find((i) => [i.a, i.b].sort().join() === [ana.id, edu.id].sort().join());
      const i1 = await pairI(); const sd = i1 && +i1.a === ana.id ? 'a' : 'b';
      ok(i1 && i1[sd + 'Asked'] === true, 'intro: al tocar WhatsApp queda como preguntada');
      await back(); ok(await p.locator('#sentq:has-text("Ana")').count() === 1, 'intro: también pregunta si lo mandaste');
      await p.click('#sentq [data-v="0"]'); await idle();
      { const i2 = await pairI(); ok(i2 && i2[sd + 'Asked'] === false, 'intro: "No" deja como que todavía no le preguntaste'); }
      await p.click('[data-act=close]', { timeout: 2000 }).catch(() => {}); await idle();
      // apagarlo borra lo aprendido y Claude ya no ve ejemplos
      await api('PUT', '/api/settings', { styleLearn: false }); const off = await styles();
      const n1 = calls.length; await tap({ act: 'reconnect', id: beto.id }); await idle(); await p.click('[data-act=rcai]'); await idle();
      ok(off.on === false && off.samples.length === 0 && !/CÓMO ESCRIBE EL USUARIO/.test(calls.slice(n1).map((c) => c.allSys).join(' ')), 'apagar "Aprender cómo escribís" borra los ejemplos y Claude no los ve');
      await p.click('[data-act=close]'); await api('PUT', '/api/settings', { styleLearn: true });
    }

    console.log('Tu QR: que te dejen sus datos');
    { await api('PUT', '/api/settings', { meetLink: true }); const ml = (await data()).settings.meetLink;
      ok(ml && ml.enabled && /^[\w-]{16}$/.test(ml.token), 'se crea el link del QR');
      const ev = await api('POST', '/api/gathering', { title: 'Meetup QR', date: days(0), attendees: [], met: [] });
      await p.goto(U + '#/hoy'); await p.reload(); await idle(); await p.goto(U + '#/qr'); await idle();
      ok(await p.locator('#meet-qr svg path').count() === 1 && await p.locator('.chip.on:has-text("Meetup QR")').count() === 1 && (await p.textContent('.sheet code')).includes(`/conoceme/${ml.token}?e=${ev.id}`), 'el QR se abre con el evento de hoy elegido');
      const vc = await browser.newContext({ locale: 'es-AR', viewport: { width: 390, height: 844 } }); const vp = await vc.newPage(); vp.on('pageerror', (e) => errs.push('conoceme: ' + e.message));
      await vp.goto(U + `conoceme/${ml.token}?e=${ev.id}`); await settle(vp);
      ok(/Nos conocimos en Meetup QR/.test(await vp.textContent('#lead')), 'quien lo escanea ve en qué evento se conocieron');
      await vp.fill('#name', 'Pía Escaneó'); await vp.click('button[type=submit]'); await settle(vp);
      ok(/teléfono o un mail/.test(await vp.textContent('#msg')), 'pide un teléfono o un mail');
      await vp.fill('#phone', '+54 9 11 4444 1234'); await vp.fill('#role', 'abogada laboral'); await vp.fill('#seeks', 'clientes pyme'); await vp.click('button[type=submit]'); await settle(vp);
      ok(/tus datos/.test(await vp.textContent('main')), 'al mandar le confirma');
      await p.waitForSelector('#meet-got:has-text("Pía Escaneó")', { timeout: 9000 }).catch(() => {});
      ok(await p.locator('#meet-got:has-text("Pía Escaneó te dejó sus datos")').count() === 1, 'mientras mostrás el QR ves quién te dejó sus datos');
      await p.click('.sheet [data-act=close]'); await idle();
      { const dd = await data(); const pia = dd.contacts.find((c) => c.name === 'Pía Escaneó'); const g = dd.gatherings.find((x) => x.id === ev.id);
        ok(pia && pia.source === 'qr' && pia.closeness === 2 && pia.seeks === 'clientes pyme' && /abogada laboral/.test(JSON.stringify(pia.rubros)) && (pia.methods || []).some((m) => m.type === 'whatsapp') && pia.self, 'queda como contacto nuevo con lo que contó');
        ok(pia && g && g.attendees.includes(pia.id) && g.met.includes(pia.id) && dd.interactions.some((i) => (i.contactIds || []).includes(pia.id) && i.summary === 'En Meetup QR'), 'queda anotada en el evento, como alguien con quien hablaste');
        ok(await p.locator('.card:has-text("Te dejaron sus datos con tu QR"):has-text("Pía Escaneó")').count() === 1, 'Hoy muestra a quién llegó por el QR');
        await p.click('.card:has-text("Te dejaron sus datos con tu QR") [data-act=qrseen]'); await idle();
        ok(await p.locator('.card:has-text("Te dejaron sus datos con tu QR")').count() === 0, '"Listo" lo saca de Hoy');
        const n = dd.contacts.length;
        const r = await fetch(U + 'api/public/meet/' + ml.token, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Ana Impostora', phone: '+54 9 11 5555 0001', seeks: 'otra cosa' }) });
        const d2 = await data(); const a2 = d2.contacts.find((c) => c.id === ana.id);
        ok(r.status === 200 && d2.contacts.length === n && a2.name === 'Ana Abre' && a2.selfPending && a2.selfPending.seeks === 'otra cosa' && a2.seeks !== 'otra cosa', 'si ya lo tenías no crea otro ni cambia nada: lo que contó espera tu OK');
        await api('POST', `/api/contacts/${ana.id}/self`, { pending: 'keep' }); }
      await api('PUT', '/api/settings', { meetLink: 'new' }); const ml2 = (await data()).settings.meetLink;
      ok(ml2.token !== ml.token && (await fetch(U + 'conoceme/' + ml.token)).status === 404 && (await fetch(U + 'conoceme/' + ml2.token)).status === 200, 'generar otro QR corta el anterior');
      await api('PUT', '/api/settings', { meetLink: false }); ok((await fetch(U + 'conoceme/' + ml2.token)).status === 404, 'apagado, el link no anda');
      await vc.close();
    }

    console.log('Importar eligiendo a quiénes, y borrar contactos');
    { const vc = (n, extra = '') => `BEGIN:VCARD\nVERSION:3.0\nFN:${n}\nTEL:+54 9 11 6000 ${String(1000 + n.length * 37 + n.charCodeAt(1)).slice(-4)}\n${extra}END:VCARD\n`;
      const people = Array.from({ length: 36 }, (_, i) => vc(`Agenda Persona ${String.fromCharCode(65 + (i % 26))}${i}`));
      const vcf = [vc('Zeta Favorita', 'BDAY:1990-05-04\nNOTE:amiga del club\n'), vc('Plomero Juan'), vc('Yami Notas', 'NOTE:la conocí en el viaje\nEMAIL:yami@notas-e2e.com\n'), ...people].join('');
      await p.goto(U + '#/importar'); await idle();
      await p.setInputFiles('#imp-file', { name: 'agenda-grande.vcf', mimeType: 'text/vcard', buffer: Buffer.from(vcf) }); await idle();
      ok(await p.locator('.imp-on').count() === 39 && await p.locator('.imp-on:checked').count() === 0 && await p.locator('[data-act=impsave][disabled]').count() === 1, 'agenda grande: arrancan todos sin marcar y no se puede importar sin elegir');
      ok(/Zeta Favorita/.test(await p.locator('.imp-on').first().locator('xpath=..').innerText()) && /Plomero Juan/.test(await p.locator('.imp-on').last().locator('xpath=..').innerText()), 'arriba los que parecen gente de verdad, al fondo lo que parece un servicio');
      await p.click('[data-act=impsel][data-v=sug]'); await idle();
      ok(await p.locator('.imp-on:checked').count() === 2 && /Importar 2 contactos/.test(await p.textContent('[data-act=impsave]')), '"Marcar sugeridos" marca a los que tienen cumpleaños, notas o más de un dato');
      await p.fill('#imp-q', 'persona f5'); await idle();
      ok(await p.locator('.imp-on').count() === 1, 'el buscador filtra la lista');
      await p.check('.imp-on'); await p.fill('#imp-q', ''); await idle();
      ok(/39 encontrados · 3 para importar/.test(await p.textContent('#imp-head')) && await p.locator('.imp-on:checked').count() === 3, 'lo marcado se mantiene al buscar');
      const before = (await data()).contacts.length;
      await p.click('[data-act=impsave]'); await idle();
      const d1 = await data(); const got = d1.contacts.filter((c) => ['Zeta Favorita', 'Yami Notas', 'Agenda Persona F5'].includes(c.name));
      ok(d1.contacts.length === before + 3 && got.length === 3, 'importa solo a los 3 elegidos');
      // borrar: los de la importación de hoy (con la confirmación escrita) y deshacer
      await p.goto(U + '#/ajustes/datos'); await idle();
      ok(await p.locator('[data-act=wipe]:has-text("Borrar contactos importados")').count() === 1, 'Tus datos tiene "Borrar contactos importados…"'); await p.click('[data-act=wipe]'); await idle();
      const imported = d1.contacts.filter((c) => c.source === 'import' && !c.host).map((c) => c.id);
      ok(await p.locator('[data-act=wipepick]').count() === 1 && /Todos los importados/.test(await p.textContent('[data-act=wipepick][data-v=imp]')), 'ofrece borrar los importados, nunca a todos tus contactos');
      await p.click('[data-act=wipepick][data-v=imp]'); await idle();
      ok(await p.locator('[data-act=wipego][disabled]').count() === 1, 'hasta escribir BORRAR no se puede borrar');
      await p.fill('#wipe-ok', 'borrar'); await idle(); await p.click('[data-act=wipego]'); await idle();
      { const d2 = await data(); ok(imported.length >= 3 && imported.every((id) => !d2.contacts.some((c) => c.id === id) && d2.trash.some((c) => c.id === id)) && d2.contacts.some((c) => c.id === ana.id) && d2.contacts.length === d1.contacts.length - imported.length, 'borra solo los importados (los cargados a mano quedan) y van a la papelera'); }
      await p.click('#toast button'); await idle();
      { const d3 = await data(); ok(imported.every((id) => d3.contacts.some((c) => c.id === id)), '"Deshacer" los recupera a todos'); }
      for (const c of got) await api('DELETE', `/api/contact/${c.id}?hard=1`);
      await p.goto(U + '#/hoy'); await p.reload(); await idle(); // Ajustes guarda el estado de las conexiones hasta recargar
    }

    console.log('Importar la red de LinkedIn (el .zip tal como llega)');
    { const zlib = require('zlib');
      const zip = (files) => { const parts = [], central = []; let off = 0;
        for (const [name, text] of Object.entries(files)) { const raw = Buffer.from(text, 'utf8'), dd = zlib.deflateRawSync(raw), nm = Buffer.from(name);
          const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(dd.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nm.length, 26);
          const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(dd.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
          parts.push(lh, nm, dd); central.push(ch, nm); off += 30 + nm.length + dd.length; }
        const cd = Buffer.concat(central); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
        return Buffer.concat([...parts, cd, end]); };
      const lina = await api('POST', '/api/contact', { name: 'Lina Previa', closeness: 4, methods: [{ type: 'linkedin', value: 'linkedin.com/in/lina-previa' }] });
      const nora = await api('POST', '/api/contact', { name: 'Nora Homónima', closeness: 3, methods: [{ type: 'phone', value: '+54 9 11 7000 1234' }] }); // mismo nombre, nada más: puede ser otra persona
      const N = 1200, roles = ['Senior Software Engineer', 'Abogada', 'Sales Manager', 'Founder & CEO'];
      const rows = Array.from({ length: N }, (_, i) => `Conexión${i},"Apellido${i}, MBA",https://www.linkedin.com/in/conexion-${i},${i % 10 ? '' : `c${i}@li-e2e.com`},Empresa ${i % 40},${roles[i % 4]},${(i % 28) + 1} Mar ${2010 + (i % 15)}`);
      const csv = 'Notes:\n"When exporting your connection data, you may notice that some of the email addresses are missing. You can learn more here https://www.linkedin.com/help/linkedin/answer/261"\n\nFirst Name,Last Name,URL,Email Address,Company,Position,Connected On\n'
        + [...rows, 'Lina,Previa,https://www.linkedin.com/in/lina-previa/,,Kaszek,Partner,10 Oct 2015', 'Nora,Homónima,https://www.linkedin.com/in/nora-otra,,Otra SA,CEO,01 Jan 2020'].join('\n') + '\n';
      const before = (await data()).contacts.length;
      await p.goto(U + '#/importar'); await p.reload(); await idle();
      await p.setInputFiles('#imp-file', { name: 'Basic_LinkedInDataExport_11-25-2026.zip', mimeType: 'application/zip', buffer: zip({ 'messages.csv': 'CONVERSATION ID,FROM\n1,a\n', 'Connections.csv': csv }) }); await idle();
      ok(new RegExp(`${N + 2} encontrados · 0 para importar`).test(await p.textContent('#imp-head')), 'lee el Connections.csv de adentro del .zip y arrancan sin marcar');
      ok(await p.inputValue('#imp-tag') === 'linkedin', 'quedan en la lista "linkedin"');
      const first = await p.locator('.list-check .check').first().innerText();
      ok(/^Conexión\d+ Apellido\d+ /.test(first) && !/MBA/.test(first) && /conectados en \d{4}/.test(first), 'el nombre sin el título y con el año en que se conectaron');
      await p.fill('#imp-q', 'lina'); await idle();
      ok(await p.locator('.list-check .check:has-text("Ya está: Lina Previa · mismo LinkedIn")').count() === 1 && await p.locator('.imp-on:checked').count() === 0, 'la que ya está aparece por su LinkedIn, sin marcar');
      await p.fill('#imp-q', 'abogada'); await idle();
      ok(await p.locator(`[data-act=impsel][data-v=shown]:has-text("(${N / 4})")`).count() === 1, 'buscar por cargo: "Marcar los que se ven" dice cuántos');
      await p.click('[data-act=impsel][data-v=shown]'); await idle();
      await p.click('[data-act=impsel][data-v=unshown]'); await idle();
      ok(/0 para importar/.test(await p.textContent('#imp-head')), '"Desmarcar los que se ven" los saca');
      await p.fill('#imp-q', ''); await idle();
      await p.click('[data-act=impsel][data-v=shown]'); await idle();
      ok(await p.locator('[data-act=impsel][data-v=have]:has-text("(1)")').count() === 1, 'ofrece completar a la que ya tenés por su LinkedIn, no a la que solo se llama igual');
      await p.click('[data-act=impsel][data-v=have]'); await idle();
      ok(new RegExp(`Importar ${N} y completar 1`).test(await p.textContent('[data-act=impsave]')), 'el botón dice cuántos entran y cuántos se completan');
      // la primera respuesta se pierde (el servidor la guardó, la app no se entera): el reintento no duplica
      let cut = 0; await p.route('**/api/contacts/bulk', async (route) => { if (cut++) return route.continue(); await route.fetch(); await route.abort('connectionreset'); });
      await p.click('[data-act=impsave]'); await idle(); await p.unroute('**/api/contacts/bulk');
      const d = await data(); const got = d.contacts.filter((c) => /^Conexión\d+ Apellido\d+$/.test(c.name));
      ok(got.length === N && new Set(got.map((c) => c.name)).size === N && d.contacts.length === before + N, `entran los ${N}, de a lotes, sin duplicar aunque se corte una respuesta`);
      const sw = got.find((c) => c.name === 'Conexión0 Apellido0'), law = got.find((c) => c.name === 'Conexión1 Apellido1'), fo = got.find((c) => c.name === 'Conexión3 Apellido3');
      ok(sw && sw.company === 'Empresa 0' && sw.rubros[0].role === 'Senior Software Engineer' && sw.rubros[0].name && sw.rubros[0].name !== 'Empresa 0' && sw.metAt === '2010-03-01' && sw.tags.includes('linkedin') && sw.email === 'c0@li-e2e.com', 'la empresa queda como empresa, el cargo como rol, el rubro sale del cargo y "lo conociste" es cuando se conectaron');
      ok(law && /Abogac|Legal/.test(law.rubros[0].name) && fo && !fo.rubros[0].name && fo.rubros[0].role === 'Founder & CEO', `abogada va a tu rubro de abogacía (${law && law.rubros[0].name}); "Founder" queda sin rubro inventado`);
      ok(new Set(got.flatMap((c) => c.rubros.map((r) => r.name)).filter(Boolean)).size <= 4, 'mil conexiones no arman mil rubros');
      const l2 = d.contacts.find((c) => c.id === lina.id);
      const n2 = d.contacts.find((c) => c.id === nora.id);
      ok(n2 && !n2.company && !(n2.methods || []).some((m) => m.type === 'linkedin'), 'a la que solo se llama igual no se le toca nada');
      ok(l2 && l2.company === 'Kaszek' && l2.closeness === 4 && l2.metAt === '2015-10-10' && l2.methods.filter((m) => m.type === 'linkedin').length === 1 && !d.contacts.some((c) => c.id !== lina.id && c.name === 'Lina Previa'), 'la que ya tenías se completa (empresa, desde cuándo) sin duplicarla ni tocar su cercanía');
      for (const c of [...got, l2, n2].filter(Boolean)) await api('DELETE', `/api/contact/${c.id}?hard=1`);
      await p.goto(U + '#/hoy'); await p.reload(); await idle();
    }

    console.log('Ordenar rubros viejos: la empresa guardada como rubro');
    { const old = await api('POST', '/api/contacts/bulk', { contacts: [
        { name: 'Vieja Globant', company: 'Globant', rubros: [{ name: 'Globant', role: 'Senior Developer' }] },
        { name: 'Vieja Sin Cargo', company: 'Acme Viejo', rubros: [{ name: 'Acme Viejo', role: '' }] },
        { name: 'Vieja Bien', company: 'Otra SA', rubros: [{ name: 'Logística', role: 'jefa de depósito' }] }] });
      const mine = await api('POST', '/api/contact', { name: 'Mía Kaszek', company: 'Kaszek Viejo', rubros: [{ name: 'Kaszek Viejo', role: 'Partner' }], closeness: 3 }); // cargado a mano: es tu rubro
      const imp2 = await api('POST', '/api/contacts/bulk', { contacts: [{ name: 'Vieja Kaszek', company: 'Kaszek Viejo', rubros: [{ name: 'Kaszek Viejo', role: 'Analyst' }] }] });
      const backupsBefore = (await api('GET', '/api/backups')).list.length;
      const r = await api('POST', '/api/maintenance/company-rubros');
      const d = await data(); const by = (n) => d.contacts.find((c) => c.name === n);
      const vg = by('Vieja Globant').rubros;
      ok(r.changed === 2 && vg.length === 1 && vg[0].role === 'Senior Developer' && vg[0].name && vg[0].name !== 'Globant' && by('Vieja Globant').company === 'Globant', `la empresa deja de ser rubro y el rubro sale del cargo (${JSON.stringify(by('Vieja Globant').rubros)}, ${r.changed})`);
      ok(JSON.stringify(by('Vieja Sin Cargo').rubros) === '[]' && by('Vieja Sin Cargo').company === 'Acme Viejo', 'sin cargo: queda solo la empresa');
      ok(JSON.stringify(by('Vieja Bien').rubros) === JSON.stringify([{ name: 'Logística', role: 'jefa de depósito' }]) && by('Mía Kaszek').rubros[0].name === 'Kaszek Viejo' && by('Vieja Kaszek').rubros[0].name === 'Kaszek Viejo', 'no toca lo que ya estaba bien ni un nombre que usás como rubro');
      ok((await api('GET', '/api/backups')).list.length === Math.min(8, backupsBefore + 1) && r.backupId, 'antes de cambiar nada guarda un backup');
      ok((await api('POST', '/api/maintenance/company-rubros')).changed === 0, 'una segunda vez no cambia nada');
      for (const c of [...old.created, ...imp2.created, mine]) await api('DELETE', `/api/contact/${c.id}?hard=1`);
    }

    console.log('Idioma');
    { const open = async (locale) => { const c = await browser.newContext({ locale, viewport: { width: 402, height: 874 } }); const q = await c.newPage(); q.on('pageerror', (e) => errs.push(locale + ': ' + e.message)); await q.goto(U); await settle(q); return q; };
      const text = (q) => q.evaluate(() => document.body.innerText); const html = (q) => q.evaluate(() => document.body.innerHTML);
      const es = await open('es-MX'); ok(await es.evaluate(() => document.documentElement.lang) === 'es' && /Contraseña/.test(await html(es)), 'con el sistema en español (de cualquier país) la app está en español');
      const fr = await open('fr-FR'); ok(await fr.evaluate(() => document.documentElement.lang) === 'en' && /Password/.test(await html(fr)) && !/Contraseña/.test(await html(fr)), 'con el sistema en otro idioma (francés) la app está en inglés');
      const en = await open('en-US'); await en.fill('#pw', 'mala'); await en.click('#flogin button'); await settle(en);
      ok(/Wrong password/.test(await text(en)), 'los errores del servidor llegan en inglés');
      await en.fill('#pw', PW); await en.click('#flogin button'); await settle(en);
      const home = await text(en); ok(/Today/.test(home) && /Connect/.test(home) && !/\bHoy\b/.test(home) && !/Conectar/.test(home), 'en inglés: la navegación y Hoy están traducidos');
      await en.goto(U + '#/contacto/' + beto.id); await settle(en); const ficha = await text(en);
      ok(/Beto Local/.test(ficha) && /cocina|contador|local/.test(ficha) && !/[¿¡]/.test(ficha), 'en inglés: la ficha muestra los datos tal como se cargaron y la interfaz no deja texto en español');
      await en.goto(U + '#/ajustes'); await settle(en);
      for (const h of ['#/ajustes', '#/ajustes/cuenta', '#/red', '#/conectar', '#/dinamicas', '#/buscar']) { await en.goto(U + h); await settle(en); const t = await text(en); ok(!/[¿¡]|\b(Guardar|Ajustes|Borrar|Pendientes?|Encuentros?|Cercan[oa]s?|Todavía|Tocá|Elegí)\b/.test(t), 'en inglés: ' + h + ' sin texto en español'); }
      await en.goto(U + '#/ajustes/cuenta'); await settle(en);
      ok(await en.locator('[data-act=lang]').count() === 3 && await en.locator('[data-act=lang].on').getAttribute('data-v') === '', 'Ajustes ofrece Automático, Español e English, y arranca en automático');
      await en.click('[data-act=lang][data-v=es]'); await settle(en);
      ok(await en.evaluate(() => document.documentElement.lang) === 'es' && /idioma/i.test(await text(en)) && !/language/i.test(await text(en)) && await en.evaluate(() => localStorage.getItem('red.lang')) === 'es', 'elegir Español a mano le gana al idioma del sistema');
      await en.goto(U + '#/ajustes/cuenta'); await settle(en); await en.click('[data-act=lang][data-v=""]'); await settle(en);
      ok(await en.evaluate(() => document.documentElement.lang) === 'en' && await en.evaluate(() => localStorage.getItem('red.lang')) === null, 'Automático vuelve a seguir al sistema');
      const man = (q) => q.evaluate(() => fetch('/manifest.json').then((r) => r.json()));
      const mEn = await man(en), mEs = await man(es);
      ok(mEn.lang === 'en' && /your network/.test(mEn.name) && mEn.shortcuts[0].name === 'Log a meeting' && mEn.icons.length === mEs.icons.length && /tu red/.test(mEs.name) && mEs.shortcuts[0].name === 'Registrar encuentro', 'el manifest (nombre de la app instalada y accesos directos) sale en el idioma de cada uno');
      ok(await en.evaluate(() => document.querySelector('meta[name=description]').content.includes('Your network')), 'la descripción de la página también');
      const pub = await open('en-GB'); await pub.goto(U + 'no-ofrecer'); await settle(pub);
      ok(/Stop suggesting me/.test(await text(pub)) && !/propongan/.test(await text(pub)), 'las páginas públicas también salen en inglés'); }

    console.log('Mail: Gmail, solo metadatos');
    { const nav = (u) => fetch(U + u, { headers: { cookie }, redirect: 'manual' });
      const st = await api('GET', '/api/mail'); ok(st.providers.gmail && !st.providers.outlook && !st.connected, 'ofrece Gmail (configurado) y no Outlook (sin credenciales)');
      const loc = new URL((await nav('api/mail/connect/gmail')).headers.get('location'));
      ok(loc.searchParams.get('scope') === 'https://www.googleapis.com/auth/gmail.metadata' && loc.searchParams.get('access_type') === 'offline' && /\/api\/mail\/callback$/.test(loc.searchParams.get('redirect_uri')), 'pide solo el permiso de metadatos');
      ok(/mail=vencido/.test((await nav('api/mail/callback?code=x&state=inventado')).headers.get('location')), 'un pedido de conexión que no salió de acá no conecta nada');
      const juan = await api('POST', '/api/contact', { name: 'Mara Correo', closeness: 2, methods: [{ type: 'email', value: 'mara@correo-e2e.com' }] });
      ok(/mail=ok/.test((await nav('api/mail/callback?code=abc&state=' + loc.searchParams.get('state'))).headers.get('location')), 'vuelve conectado');
      const gmailRows = async () => (await api('GET', '/api/all')).interactions.filter((i) => i.source === 'gmail');
      let rows = await until(async () => { const r = await gmailRows(); return r.length && r[0].count === 2 ? r : null; }) || await gmailRows(); // la importación sigue en el servidor
      ok(rows.length === 1 && rows[0].contactIds.length === 1 && rows[0].contactIds[0] === juan.id && rows[0].count === 2 && [days(-1), days(0)].includes(rows[0].date), 'anota una fila por contacto y por mes: con quién te escribiste y cuándo');
      ok(ext.gmail.filter((u) => /\/messages\/m/.test(u)).every((u) => /format=metadata/.test(u)) && !ext.gmail.some((u) => /subject|format=(full|raw)/i.test(u)), 'nunca pide el asunto ni el texto de un mail');
      const again = await api('POST', '/api/mail/sync'); rows = (await api('GET', '/api/all')).interactions.filter((i) => i.source === 'gmail');
      ok(again.messages === 0 && rows.length === 1 && rows[0].count === 2, 'leer de nuevo no vuelve a contar los mismos mails');
      const conn = (await api('GET', '/api/mail')).connected; ok(conn && conn.email === 'yo@red.com' && conn.provider === 'gmail' && !('token' in conn), 'el estado muestra la cuenta, nunca el permiso guardado');
      ok(!JSON.stringify((await api('GET', '/api/all')).settings).includes('rt-'), 'el permiso guardado no viaja a la app');
      await p.goto(U + '#/ajustes/conexiones'); await settle(p); ok(/yo@red\.com/.test(await p.locator('.section:has-text("Gmail") + .card').innerText()), 'Ajustes muestra el mail conectado');
      await api('DELETE', '/api/mail'); ok(!(await api('GET', '/api/mail')).connected && (await api('GET', '/api/all')).interactions.some((i) => i.source === 'gmail'), 'desconectar borra el permiso y deja lo ya anotado'); }

    console.log('Discord: bot de la comunidad');
    { const send = async (body, signed = true) => { const ts = String(Math.floor(Date.now() / 1000)); const raw = JSON.stringify(body); const r = await fetch(U + 'api/public/discord/interactions', { method: 'POST', headers: { 'content-type': 'application/json', ...(signed ? { 'x-signature-ed25519': crypto.sign(null, Buffer.from(ts + raw), dcKeys.privateKey).toString('hex'), 'x-signature-timestamp': ts } : {}) }, body: raw }); return { status: r.status, j: await r.json() }; };
      const cmd = (uid, name, sub, opts = {}) => send({ type: 2, guild_id: 'g1', locale: 'es-ES', member: { user: { id: uid, username: name.toLowerCase(), global_name: name } }, data: { name: 'red', options: [{ type: 1, name: sub, options: Object.entries(opts).map(([k, v]) => ({ type: 3, name: k, value: v })) }] } });
      const click = (uid, custom_id) => send({ type: 3, locale: 'es-ES', user: { id: uid, username: 'x' }, data: { custom_id } });
      ok((await send({ type: 1 }, false)).status === 401, 'sin la firma de Discord no contesta');
      ok((await send({ type: 1 })).j.type === 1, 'contesta el saludo de Discord');
      ok(/Primero contame/.test((await cmd('111', 'Uno', 'match')).j.data.content), 'sin perfil no hay con quién cruzar');
      const p1 = await cmd('111', 'Uno Diseño', 'perfil', { ofrezco: 'diseño de marca', busco: 'abogado societario' }); await cmd('222', 'Dos Legal', 'perfil', { ofrezco: 'asesoría legal, contratos' });
      let cs = (await api('GET', '/api/all')).contacts.filter((c) => c.discordId);
      ok(p1.j.data.flags === 64 && cs.length === 2 && cs.every((c) => (c.tags || []).includes('discord') && c.discordGuild === 'g1'), 'cada perfil queda como contacto en la lista "discord", y la respuesta la ve solo quien la pidió');
      const m = await cmd('111', 'Uno Diseño', 'match'); const btn = m.j.data.components[0].components[0];
      ok(/legal/.test(m.j.data.content) && !/Dos Legal/.test(m.j.data.content) && /^red:ask:\d+:\d+$/.test(btn.custom_id), 'propone por qué encajan, sin decir quién es');
      ok(/no es tuyo/.test((await click('999', btn.custom_id)).j.data.content), 'otra persona no puede usar ese botón');
      const asked = await click('111', btn.custom_id); const dm = ext.dms.find((d) => d.to === '222');
      ok(asked.j.type === 7 && dm && !/Uno/.test(dm.content) && /^red:yes:\d+$/.test(dm.components[0].components[0].custom_id), 'le pregunta a la otra persona por privado, sin el nombre de quien pidió');
      let intro = (await api('GET', '/api/all')).intros.find((i) => i.source === 'discord');
      ok(intro && intro.status === 'consultando' && intro.aOk === true, 'la presentación queda como intro en curso');
      ok(/no es tuyo/.test((await click('111', dm.components[0].components[0].custom_id)).j.data.content), 'quien pidió no puede contestar por la otra persona');
      const yes = await click('222', dm.components[0].components[0].custom_id);
      intro = await until(async () => { const x = (await api('GET', '/api/all')).intros.find((i) => i.source === 'discord'); return x && x.status === 'hecha' ? x : null; }) || (await api('GET', '/api/all')).intros.find((i) => i.source === 'discord');
      ok(/<@111>/.test(yes.j.data.content) && ext.dms.some((d) => d.to === '111' && /<@222>/.test(d.content)) && intro.status === 'hecha' && intro.bOk === true, 'cuando dice que sí, los dos reciben el nombre del otro y la intro queda hecha');
      ok(/Ya le pregunté|no encuentro|única/.test((await cmd('111', 'Uno Diseño', 'match')).j.data.content), 'no vuelve a proponer a la misma persona');
      await api('POST', '/api/discord/register'); const info = await api('GET', '/api/discord');
      ok(ext.commands && ext.commands[0].name === 'red' && info.configured && info.members === 2 && /api\/public\/discord\/interactions$/.test(info.url), 'registra el comando /red y muestra la dirección para Discord');
      await cmd('111', 'Uno Diseño', 'baja'); ok((await api('GET', '/api/all')).contacts.filter((c) => c.discordId).length === 1, 'la baja saca su perfil'); }

    console.log('¿Son cercanos? y tu agente hoy');
    { const lu = await api('POST', '/api/contact', { name: 'Lu Seguido', closeness: 2, rubros: [{ name: 'Logística', role: 'jefa de operaciones' }] });
      const mo = await api('POST', '/api/contact', { name: 'Mo Dosveces', closeness: 2, company: 'Acme' });
      const ni = await api('POST', '/api/contact', { name: 'Ni Calendario', closeness: 2 });
      for (const k of [-5, -12, -20, -33, -60]) await api('POST', '/api/interaction', { date: days(k), contactIds: [lu.id], summary: 'café' });
      for (const k of [-40, -90]) await api('POST', '/api/interaction', { date: days(k), contactIds: [mo.id], summary: 'almuerzo' });
      await api('POST', '/api/interaction', { date: days(-15), contactIds: [ni.id], summary: 'llamada' });
      await api('POST', '/api/inbox', { type: 'calendar', title: 'Reunión', date: days(-2), contactIds: [ni.id], attendees: ['Ni Calendario'] });
      await api('PUT', '/api/admin/settings', { pro: true });
      await p.goto(U + '#/hoy'); await p.reload(); await idle();
      ok(await p.locator('.banner[data-act=closereview]:has-text("más cercanas de lo que dice tu agenda")').count() === 1, 'Hoy avisa cuando hay gente que parece más cercana de lo que dice la agenda');
      await p.click('.banner[data-act=closereview]'); await idle();
      const row = (n) => p.locator(`#fclose label:has-text("${n}")`);
      ok(/Cercano/.test(await row('Lu Seguido').innerText()) && /5 encuentros/.test(await row('Lu Seguido').innerText()) && /Colega/.test(await row('Mo Dosveces').innerText()) && /sin registrar/.test(await row('Ni Calendario').innerText()), 'propone cuánto subir a cada uno y por qué (encuentros, reuniones del calendario)');
      await row('Ni Calendario').locator('input').uncheck(); await p.click('#fclose button[type=submit]'); await idle();
      const dd = await data(); const got = (id) => dd.contacts.find((c) => c.id === id);
      ok(got(lu.id).closeness === 4 && got(mo.id).closeness === 3 && got(ni.id).closeness === 2 && [lu, mo, ni].every((c) => got(c.id).closenessAt === require('../../lib.js').localDate()), 'al confirmar sube a los tildados y no toca al que destildaste'); // la fecha del servidor (APP_TZ), no la de esta máquina
      ok(!(await p.evaluate(() => window.RedApp.closeSugs().map((x) => x.id))).some((id) => [lu.id, mo.id, ni.id].includes(id)), 'no vuelve a preguntar por quien ya revisaste');
      await p.goto(U + '#/agentes'); await idle();
      const card = p.locator('.card:has-text("Puede ofrecer a")');
      ok(await p.locator('.section:has-text("Tu agente hoy")').count() === 1 && await card.count() === 1 && /de tus \d+ contactos/.test(await card.innerText()), 'la red de agentes muestra a cuántos de los tuyos puede ofrecer tu agente'); }

    console.log('Comunidad, decidir con un toque y el pulso');
    { await api('PUT', '/api/admin/settings', { pro: true });
      await p.goto(U + '#/admin'); await p.reload(); await idle();
      await p.fill('#xc-name', 'Cohorte Otoño'); await p.fill('#xc-max', '3'); await p.click('[data-act=xcomnew]'); await idle();
      const adm = await api('GET', '/api/admin'); const comUrl = U + adm.community.path.replace(/^\//, '');
      ok(adm.community.name === 'Cohorte Otoño' && adm.community.max === 3 && adm.community.uses === 0 && await p.locator('.card:has-text("Cohorte Otoño")').count() === 1, 'quien organiza crea un solo link para toda la comunidad');
      ok(adm.invites.every((i) => !/Cohorte/.test(i.name)), 'el link de la comunidad no se mezcla con las invitaciones personales');
      // dos personas se suman con el mismo link
      const join = async (name, email) => {
        const c = await browser.newContext({ locale: 'es-AR', viewport: { width: 402, height: 874 } }); const pg = await c.newPage(); pg.on('pageerror', (e) => errs.push(name + ': ' + e.message));
        await pg.goto(comUrl); await settle(pg);
        const notice = await pg.locator('main').innerText();
        await pg.check('#ok'); await pg.fill('#name', name); await pg.fill('#email', email); await pg.fill('#pw', 'clave-larga-1'); await pg.click('button[type=submit]'); await pg.waitForURL(U, { timeout: 8000 }).catch(() => {}); await settle(pg);
        const get = (u) => pg.evaluate((x) => fetch(x).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) })), u);
        const send = (m, u, b) => pg.evaluate(([m2, x, bb]) => fetch(x, { method: m2, headers: { 'content-type': 'application/json' }, body: JSON.stringify(bb) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) })), [m, u, b]);
        return { c, pg, get, send, notice };
      };
      const cami = await join('Cami Busca', 'cami@comunidad.com'); const dino = await join('Dino Conoce', 'dino@comunidad.com');
      ok(/Sumate a Cohorte Otoño/.test(cami.notice) && /ve tu red, sin nombres/.test(cami.notice) && /lo apagás cuando quieras/.test(cami.notice) && /Los demás miembros no ven tu red/.test(cami.notice), 'la página de la comunidad explica qué ve quien organiza (sin nombres, y se puede apagar) y que los demás no ven nada');
      ok(await cami.pg.evaluate(() => location.hash) === '#/bienvenida' && await cami.pg.locator('text=Paso 1 de 3').count() === 1 && await cami.pg.locator('#w-stand:checked').count() === 1 && await cami.pg.locator('.tour').count() === 0, 'quien se suma arranca por "¿A quién necesitás llegar?", no por el recorrido');
      const adm2 = await api('GET', '/api/admin'); const uC = adm2.users.find((u) => u.name === 'Cami Busca'), uD = adm2.users.find((u) => u.name === 'Dino Conoce');
      ok(uC && uD && uC.community && uD.community && adm2.community.uses === 2, 'el mismo link sirve para varias personas y cuenta los lugares');
      ok((await api('GET', '/api/all')).contacts.filter((c) => c.memberId && (c.tags || []).includes('comunidad')).every((c) => c.closeness === 2), 'en la red de quien organiza quedan como Conocido, en la lista "comunidad"');
      await dino.send('POST', '/api/contact', { name: 'Fer Fiscal', closeness: 4, canHelp: 'abogado tributario en Madrid', methods: [{ type: 'whatsapp', value: '+34 600 111 222' }] });
      await dino.send('POST', '/api/contact', { name: 'Gala Privada', closeness: 4, canHelp: 'asesora tributaria en Madrid', private: true });
      const dinoNet = async () => JSON.stringify(((await api('GET', '/api/all')).members || []).find((m) => m.from === 'Dino Conoce') || {});
      let dn = await dinoNet();
      ok(/tributario/.test(dn) && !/Fer Fiscal|Gala/.test(dn) && (await dino.get('/api/account')).body.netShare === true, 'quien organiza ve la red de cada miembro sin nombres (ni privados), como con una invitación personal');
      await dino.send('POST', '/api/account/share', { on: false }); dn = await dinoNet(); const uD2 = (await api('GET', '/api/admin')).users.find((u) => u.name === 'Dino Conoce');
      ok(!/tributario/.test(dn) && uD2.hidden === true && uD2.contacts === 0, 'si el miembro la deja de mostrar, quien organiza no ve nada (ni cuántos contactos tiene)');
      await dino.send('POST', '/api/account/share', { on: true });
      ok(/tributario/.test(await dinoNet()) && (await cami.send('POST', '/api/account/share', { on: false })).status === 200 && (await api('POST', '/api/account/share', { on: false })).error, 'y la vuelve a mostrar cuando quiere; lo elige cada miembro de la comunidad');
      await cami.send('POST', '/api/account/share', { on: true });
      ok((await cami.get('/api/pro')).body.community === true && (await cami.get('/api/pro')).body.peers.some((x) => x.name === 'Dino Conoce'), 'los agentes de la comunidad se hablan entre sí desde el primer minuto');
      // Cami busca desde la bienvenida; el agente de Dino le pregunta antes, con un link para decidir de un toque
      await cami.pg.fill('#w-need', 'un abogado tributario en Madrid'); await cami.pg.click('#fwelcome button[type=submit]'); await settle(cami.pg);
      ok(await cami.pg.locator('text=Paso 2 de 3').count() === 1 && await cami.pg.locator('#w-self').count() === 1 && /Pedir una referencia/.test(await cami.pg.innerText('.wrap')) && !!(await cami.get('/api/pro')).body.quests[0].standing, 'pide algo en la bienvenida: sin camino a la vista queda en pie, y ve qué más hace su agente');
      await cami.pg.click('[data-act=pro-welcome-next]'); await settle(cami.pg);
      ok(await cami.pg.locator('text=Paso 3 de 3').count() === 1 && await cami.pg.locator('[data-act=pro-welcome-import]').count() === 1 && (await cami.get('/api/pro')).body.self.on === false, 'después le propone traer su agenda para ayudar a los demás (y si no contó en qué ayuda, no queda prendido nada)');
      await cami.pg.click('[data-act=pro-welcome-done]'); await settle(cami.pg);
      ok(await cami.pg.evaluate(() => location.hash) === '#/hoy' && (await cami.get('/api/me')).body.welcome === false, '"Más tarde" lo deja en Hoy, y la bienvenida no vuelve');
      await cami.pg.goto(U + '#/hoy'); await cami.pg.reload(); await settle(cami.pg);
      ok(await cami.pg.locator('.ob:has-text("Tu agente en un minuto")').count() === 1 && await cami.pg.locator('.ob:has-text("de 4")').count() === 1 && await cami.pg.locator('.ob [data-act=pro-goself]').count() === 1 && await cami.pg.locator('nav [data-go=agentes]').count() === 1 && await cami.pg.locator('nav [data-go=dinamicas], nav [data-go=ideas]').count() === 0, 'quien entra por la comunidad ve la app enfocada: cuatro pasos, hasta su primer pedido y en qué puede ayudar');
      await cami.pg.goto(U + '#/ideas'); await settle(cami.pg);
      ok((await cami.pg.evaluate(() => location.hash)) === '#/hoy', 'lo que no lleva a una presentación no aparece');
      let din = (await dino.get('/api/pro')).body; const pre = din.inbox.find((x) => x.kind === 'pre');
      ok(!!pre && /^\/ok\/[\w-]+\.[\w-]{22}$/.test(pre.link) && pre.candidates.some((c) => c.name === 'Fer Fiscal') && !pre.candidates.some((c) => c.name === 'Gala Privada'), 'a quien conoce le llega el pedido con su link de un toque');
      const anon = await browser.newContext({ locale: 'es-AR', viewport: { width: 402, height: 874 } }); const ap = await anon.newPage(); ap.on('pageerror', (e) => errs.push('ok: ' + e.message));
      await ap.goto(U + pre.link.slice(1)); await settle(ap);
      ok(await ap.locator('h1:has-text("Tu agente necesita tu OK")').count() === 1 && /abogado tributario/.test(await ap.innerText('main')) && /Fer Fiscal/.test(await ap.innerText('main')), 'el link abre la decisión sin entrar a la app');
      await ap.click('button[data-c=yes]'); await settle(ap);
      let cq = (await cami.get('/api/pro')).body.quests[0]; const of = cq.offers.find((o) => o.by === 'Dino Conoce');
      ok(await ap.locator('h1:has-text("Listo")').count() === 1 && of && of.state === 'disponible' && !JSON.stringify(cq).includes('Fer'), 'con un toque le dice que hay camino, sin revelar a nadie');
      await ap.reload(); await settle(ap);
      ok(await ap.locator('h1:has-text("Ya está decidido")').count() === 1, 'el mismo link no decide dos veces');
      const bad = pre.link.slice(0, -3) + (pre.link.slice(-3) === 'AAA' ? 'BBB' : 'AAA');
      ok((await ap.evaluate((u) => fetch('/api/public/decide/' + u.split('/').pop()).then((r) => r.status), bad)) === 404, 'un link tocado no sirve');
      // Cami elige el camino; Dino presenta con un toque y le queda el mensaje listo para mandar por WhatsApp
      await cami.send('POST', `/api/pro/quest/${cq.id}/pick`, { o: of.id });
      din = (await dino.get('/api/pro')).body; const hold = din.inbox.find((x) => x.kind === 'hold');
      await ap.goto(U + hold.link.slice(1)); await settle(ap);
      ok(await ap.locator('h1:has-text("Te piden una presentación")').count() === 1 && await ap.locator('input[name=cand]:checked').count() === 1, 'para presentar, propone a quién (ya elegido el primero)');
      await ap.click('button[data-c=yes]'); await settle(ap);
      const wa = await ap.locator('#wa').getAttribute('href').catch(() => '');
      ok(await ap.locator('h1:has-text("Falta un paso")').count() === 1 && /^https:\/\/wa\.me\/34600111222\?text=/.test(wa || '') && /%2Fsi%2F/.test(wa || ''), 'al aceptar, el mensaje queda listo para mandar por WhatsApp con el link para que responda');
      const it = (await dino.get('/api/all')).body.intros.find((i) => i.source === 'agentes');
      ok(it && it.status === 'consultando' && it.aOk === true, 'la intro queda armada en la Red de quien presenta');
      // la persona dice que sí, la presentan, y a Cami le sirvió: eso es lo que mide el pulso
      await ap.goto(U + 'si/' + it.optin.b.token); await settle(ap); await ap.click('button[data-a=si]'); await settle(ap);
      ok(await ap.locator('#join:has-text("Sumarme a Cohorte Otoño")').count() === 1, 'a quien presentan por la red de agentes se le ofrece su propio agente, en la comunidad');
      await ap.click('#join'); await ap.waitForURL(/\/sumate\/.*via=/, { timeout: 5000 }).catch(() => {}); await settle(ap);
      ok(await ap.inputValue('#name') === 'Fer Fiscal', 'llega a sumarse con su nombre ya puesto');
      await ap.check('#ok'); await ap.fill('#email', 'fer@fiscal.com'); await ap.fill('#pw', 'clave-larga-1'); await ap.click('button[type=submit]'); await ap.waitForURL(U, { timeout: 8000 }).catch(() => {}); await settle(ap);
      { const fer = await ap.evaluate(() => fetch('/api/all').then((r) => r.json()));
        ok(fer.contacts.some((c) => c.name === 'Dino Conoce' && c.peerNode) && fer.contacts.some((c) => c.name === 'Cami Busca'), 'en su red nueva ya están quien la presentó y quien la buscaba'); }
      await dino.send('PUT', '/api/intro/' + it.id, { ...(await dino.get('/api/all')).body.intros.find((i) => i.id === it.id), status: 'hecha' });
      cq = (await cami.get('/api/pro')).body.quests[0]; const done = cq.offers.find((o) => o.by === 'Dino Conoce');
      ok(done.state === 'hecha' && done.revealed && done.revealed.target === 'Fer Fiscal', 'recién presentados se revela el nombre');
      await cami.send('POST', `/api/pro/quest/${cq.id}/outcome`, { o: done.id, ok: true });
      const pl = (await api('GET', '/api/pro')).pulse;
      ok(pl && pl.thisWeek >= 1 && pl.weeks.length === 8 && pl.hoursToYes != null && pl.hoursToYes < 48 && pl.answerRate > 0, 'el pulso cuenta las intros que dieron fruto esta semana, cuánto tardó el sí y quién contesta');
      ok(!(await cami.get('/api/pro')).body.pulse, 'el pulso lo ve solo quien administra');
      ok(pl.saidYes >= 1 && pl.joined >= 1 && pl.joinRate > 0, 'el pulso cuenta cuántos presentados se suman: así crece la red');
      await p.goto(U + '#/agentes'); await p.reload(); await idle();
      ok(await p.locator('.section:has-text("El pulso de la red")').count() === 1 && await p.locator('[role=img][aria-label^="Semana del"]').count() === 8, 'quien administra ve el pulso semana a semana');
      // recibos: la presentación dio fruto, y los que participaron tienen su recibo firmado
      { const rc = (await cami.get('/api/pro')).body.receipts || []; const rd = (await dino.get('/api/pro')).body.receipts || [];
        ok(rc.length === 1 && rd.length === 1 && rc[0].connector === 'Dino Conoce' && !('to' in rc[0]) && !Buffer.from(rc[0].text.split('.')[1], 'base64url').toString('utf8').includes('Fer Fiscal') && Buffer.from(rc[0].text.split('.')[1], 'base64url').toString('utf8').includes('VerifiableCredential') && rc[0].from === 'Cami Busca' && rc[0].outcome === 'fruit' && !JSON.stringify(rc[0]).match(/monto|amount|\$/), 'cuando la presentación da fruto, quien buscó y quien presentó tienen el mismo recibo firmado, sin montos');
        ok(!((await api('GET', '/api/pro')).receipts || []).some((r) => r.id === rc[0].id) && !((await (await fetch(U + 'api/public/receipts/key')).json()).list), 'quien no participó no lo ve: no hay directorio');
        const v = await (await fetch(U + 'api/public/receipts/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ receipt: rc[0].text }) })).json();
        const t = rc[0].text; const bad = t.slice(0, 30) + (t[30] === 'A' ? 'B' : 'A') + t.slice(31);
        const v2 = await (await fetch(U + 'api/public/receipts/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ receipt: bad }) })).json();
        ok(v.valid === true && v.receipt.connector === 'Dino Conoce' && v2.valid === false, 'cualquiera con el recibo comprueba que es auténtico; uno tocado no pasa');
        await ap.goto(U + 'si/' + it.optin.b.token); await settle(ap);
        ok(await ap.locator('text=Tu recibo de esta presentación').count() === 1 && (await ap.inputValue('textarea[readonly]')) === rc[0].text, 'la persona presentada también tiene su copia, en su link');
        await p.goto(U + 'recibo'); await p.fill('#r', rc[0].text); await p.click('#go'); await idle();
        ok(await p.locator('.ok:has-text("Auténtico")').count() === 1, 'la página /recibo lo comprueba');
        // contrafirmas: quien buscó firma al decir que dio fruto; la persona presentada, cuando dice que le sirvió
        ok(rc[0].v === 4 && rc[0].signed && rc[0].signed.seeker === true && v.countersigned && v.countersigned.seeker === true, 'el recibo lleva la firma de quien buscó, además de la de la instalación');
        await fetch(U + 'api/public/optin/' + it.optin.b.token, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ outcome: 'si' }) });
        const rc2 = (await cami.get('/api/pro')).body.receipts; const full = rc2[0].text;
        const v3 = await (await fetch(U + 'api/public/receipts/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ receipt: full }) })).json();
        ok(rc2[0].signed.target === true && full.split('~').length === 3 && v3.valid === true && v3.countersigned.seeker === true && v3.countersigned.target === true && !JSON.stringify(v3).includes('Fer Fiscal'), 'cuando la persona presentada dice que le sirvió, también lo firma, sin que el recibo diga quién es');
        const swap = [full.split('~')[0], full.split('~')[1], full.split('~')[1]].join('~'); // la firma de otro en el lugar de la persona presentada
        const v4 = await (await fetch(U + 'api/public/receipts/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ receipt: swap }) })).json();
        ok(v4.valid === true && v4.countersigned.seeker === true && v4.countersigned.target === false, 'una contrafirma que no es de quien el recibo dice no cuenta'); }
      // que me encuentren a mí: el pedido encaja con la persona misma, por lo que contó de sí (nunca por sus contactos)
      { await dino.send('PUT', '/api/pro/settings', { self: { on: true, text: 'marketing de crecimiento para startups' } });
        await cami.send('POST', '/api/pro/quest', { need: 'alguien de marketing de crecimiento' });
        const pre = (await dino.get('/api/pro')).body.inbox.find((x) => x.kind === 'pre' && x.self);
        ok(!!pre && !(await cami.get('/api/pro')).body.quests[0].offers.some((o) => o.self), 'a quien contó que hace eso le llega primero, y quien busca no sabe nada todavía');
        const spc = await browser.newContext({ locale: 'es-AR' }); const sp = await spc.newPage(); await sp.goto(U + pre.link.slice(1)); await settle(sp);
        ok(await sp.locator('h1:has-text("Alguien busca a alguien como vos")').count() === 1 && await sp.locator('text=Fer Fiscal').count() === 0, 'decide con un toque, sin mostrar sus contactos');
        await sp.click('button[data-c=yes]'); await settle(sp);
        let q = (await cami.get('/api/pro')).body.quests[0]; const so = q.offers.find((o) => o.self);
        ok(so && so.state === 'disponible' && so.by === 'Dino Conoce' && !so.revealed, 'con su OK, quien busca ve que puede ayudar, todavía sin su mail');
        await cami.send('POST', `/api/pro/quest/${q.id}/pick`, { o: so.id });
        const hold = (await dino.get('/api/pro')).body.inbox.find((x) => x.kind === 'hold' && x.self);
        await sp.goto(U + hold.link.slice(1)); await settle(sp); await sp.click('button[data-c=yes]'); await settle(sp);
        q = (await cami.get('/api/pro')).body.quests[0]; const done2 = q.offers.find((o) => o.self);
        ok(done2.state === 'hecha' && done2.revealed.contact === 'dino@comunidad.com', 'y solo si lo eligen y vuelve a decir que sí, le pasamos su mail');
        await spc.close(); }
      // en una comunidad grande, un pedido no le llega a todo el mundo
      await api('POST', '/api/admin/community', { name: 'Grande', max: 20, days: 1 });
      { const big = U + (await api('GET', '/api/admin')).community.path.replace('/sumate/', 'api/public/invite/'); const many = [];
        for (let i = 0; i < 11; i++) {
          const r = await fetch(big, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.9.0.' + i }, body: JSON.stringify({ accept: true, name: 'Vino ' + i, email: `vino${i}@c.com`, password: 'clave-larga-1' }) });
          const ck = (r.headers.get('set-cookie') || '').split(';')[0]; many.push(ck);
          if (i) await fetch(U + 'api/contact', { method: 'POST', headers: { 'content-type': 'application/json', cookie: ck }, body: JSON.stringify({ name: 'Sommelier de ' + i, closeness: 4, canHelp: 'sommelier de vinos naturales' }) });
        }
        await fetch(U + 'api/pro/quest', { method: 'POST', headers: { 'content-type': 'application/json', cookie: many[0] }, body: JSON.stringify({ need: 'un sommelier de vinos naturales' }) });
        const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
        await c.end(); const q = (await questsBy('un sommelier de vinos naturales'))[0];
        ok(q && q.data.offers.filter((o) => !o.remote && !o.self).length === 8, 'en una comunidad grande un pedido le llega solo a los 8 con más chance, no a todos'); }
      // la comunidad se llena: el link deja de servir
      await api('POST', '/api/admin/community', { name: 'Chica', max: 2, days: 1 });
      const small = U + (await api('GET', '/api/admin')).community.path.replace(/^\//, '');
      const r1 = await fetch(small.replace('/sumate/', '/api/public/invite/'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accept: true, name: 'Uno', email: 'uno@c.com', password: 'clave-larga-1' }) });
      const r2 = await fetch(small.replace('/sumate/', '/api/public/invite/'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accept: true, name: 'Dos', email: 'dos@c.com', password: 'clave-larga-1' }) });
      const r3 = await fetch(small.replace('/sumate/', '/api/public/invite/'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accept: true, name: 'Tres', email: 'tres@c.com', password: 'clave-larga-1' }) });
      ok(r1.ok && r2.ok && r3.status === 404 && comUrl !== small && (await fetch(comUrl)).status === 404, 'con el cupo lleno, o con un link nuevo, el anterior deja de servir');
      await api('DELETE', '/api/admin/community'); ok(!(await api('GET', '/api/admin')).community, 'el link se puede anular');
      await cami.c.close(); await dino.c.close(); await anon.close(); }
    console.log('Agenda importada: a quién completar primero');
    { const vcf = ['Abel (plomero)|BDAY:1980-01-01', 'Adelina Agenda|', 'Yago Cumple|BDAY:1990-03-04', 'Zulema Favorita|CATEGORIES:myContacts,starred'].map((x, i) => { const [fn, extra] = x.split('|'); return `BEGIN:VCARD\nVERSION:3.0\nFN:${fn}\nTEL:+54 9 11 4000 00${i}0\n${extra ? extra + '\n' : ''}END:VCARD`; }).join('\n');
      await p.goto(U + '#/importar'); await idle();
      await p.setInputFiles('#imp-file', { name: 'agenda.vcf', mimeType: 'text/vcard', buffer: Buffer.from(vcf) }); await idle(); await p.click('[data-act=impsave]'); await idle();
      ok((await data()).contacts.find((c) => c.name === 'Zulema Favorita')?.starred === true, 'el favorito de Google queda marcado al importar');
      await p.goto(U + '#/cercanos'); await idle();
      const names = (await p.$$eval('#cerc-list .cerc', (xs) => xs.map((x) => x.dataset.name))).filter((x) => /^(abel \(plomero|adelina agenda|yago cumple|zulema favorita)/.test(x)).map((x) => x.split(' ')[0]);
      ok(JSON.stringify(names) === JSON.stringify(['zulema', 'yago', 'adelina', 'abel']), 'Tus más cercanos, recién importada la agenda: favoritos y con cumpleaños primero, los servicios al fondo (no por orden alfabético): ' + names.join(',')); }

    console.log('Comunidades que crea cualquier miembro');
    { await api('PUT', '/api/admin/settings', { pro: true });
      const J = (ck, method, url, body, ip) => fetch(U + url.replace(/^\//, ''), { method, headers: { 'content-type': 'application/json', ...(ck ? { cookie: ck } : {}), ...(ip ? { 'x-forwarded-for': ip } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] }));
      ok((await fetch(U + 'crear')).status === 404 && (await J('', 'POST', '/api/public/crear', { accept: true, community: 'X', name: 'X', email: 'x@x.com', password: 'clave-larga-1' })).status === 404, 'la página pública para crear comunidades está apagada hasta que quien administra la prende');
      await api('PUT', '/api/admin/settings', { openComms: true });
      // Olga no tiene cuenta: crea la suya y su comunidad en un paso
      const oc = await browser.newContext({ locale: 'es-AR', viewport: { width: 402, height: 874 } }); const op = await oc.newPage(); op.on('pageerror', (e) => errs.push('crear: ' + e.message)); op.on('dialog', (dg) => dg.accept());
      await op.goto(U + 'crear'); await settle(op);
      ok(/Nadie ve la red de nadie/.test(await op.innerText('main')) && /servidor de/.test(await op.innerText('main')), 'la página dice que nadie ve la red de nadie y en qué servidor quedan los datos');
      await op.check('#ok'); await op.fill('#comm', 'Ex Compañeros'); await op.fill('#name', 'Olga Organiza'); await op.fill('#email', 'olga@ex.com'); await op.fill('#pw', 'clave-larga-1'); await op.click('button[type=submit]'); await op.waitForURL(/#\/(agentes|bienvenida)/, { timeout: 8000 }).catch(() => {}); await settle(op);
      const og = (u) => op.evaluate((x) => fetch(x).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) })), u);
      const os = (m2, u, b) => op.evaluate(([mm, x, bb]) => fetch(x, { method: mm, headers: { 'content-type': 'application/json' }, body: JSON.stringify(bb || {}) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) })), [m2, u, b]);
      let opro = (await og('/api/pro')).body; const ex = (opro.comms || [])[0];
      ok(ex && ex.mine && ex.name === 'Ex Compañeros' && /^\/sumate\//.test(ex.path) && (await og('/api/me')).body.hosted === true, 'en un paso tiene cuenta, comunidad y el link para mandar');
      // Pepe se suma con el link
      const info = await J('', 'GET', '/api/public/invite/' + ex.path.split('/').pop());
      ok(info.body.hosted === true && info.body.from === 'Olga Organiza' && info.body.community === 'Ex Compañeros', 'el link dice quién organiza y que es una comunidad creada por un miembro');
      { const pc = await browser.newContext({ locale: 'es-AR' }); const pg = await pc.newPage(); await pg.goto(U + ex.path.slice(1)); await settle(pg); const t = await pg.innerText('main');
        ok(/Nadie ve tu red en la app/.test(t) && !/ve tu red, sin nombres/.test(t), 'a quien se suma se le dice que nadie ve su red (ni quien organiza)'); await pc.close(); }
      const pepe = await J('', 'POST', '/api/public/invite/' + ex.path.split('/').pop(), { accept: true, name: 'Pepe Nuevo', email: 'pepe@ex.com', password: 'clave-larga-1' }, '10.7.0.1');
      const P1 = (await J(pepe.cookie, 'GET', '/api/pro')).body;
      ok(pepe.status === 200 && P1.peers.some((x) => x.name === 'Olga Organiza') && P1.peers.length === 1 && P1.comms[0].name === 'Ex Compañeros' && !P1.comms[0].mine && P1.comms[0].organizer === 'Olga Organiza' && !P1.pulse, 'su agente habla solo con los de su comunidad, y el pulso no lo ve');
      // nada de esto toca a quien administra: ni contactos, ni red extendida, ni agentes
      { const all = await api('GET', '/api/all'); const adm = await api('GET', '/api/admin'); const mine = await api('GET', '/api/pro');
        ok(!all.contacts.some((c) => /Olga Organiza|Pepe Nuevo/.test(c.name)) && !JSON.stringify(all.members || []).match(/Olga|Pepe/) && adm.users.find((u) => u.name === 'Pepe Nuevo').hosted === true && !mine.peers.some((x) => /Olga|Pepe/.test(x.name)), 'quien administra el servidor no los tiene en su red, no ve la de ellos y su agente no habla con los suyos'); }
      // el pedido de Olga le llega a Pepe y a nadie de afuera
      await J(pepe.cookie, 'POST', '/api/contact', { name: 'Tina Tributos', closeness: 4, canHelp: 'especialista en precios de transferencia' });
      await os('POST', '/api/pro/quest', { need: 'especialista en precios de transferencia' });
      ok((await J(pepe.cookie, 'GET', '/api/pro')).body.inbox.some((x) => /precios de transferencia/.test(x.need)) && !(await api('GET', '/api/pro')).inbox.some((x) => /precios de transferencia/.test(x.need)), 'un pedido le llega a quien comparte la comunidad, y no a quien administra');
      opro = (await og('/api/pro')).body;
      ok(opro.pulseMine === true && opro.pulse && opro.pulse.weeks.length === 8 && opro.pulse.quests >= 1, 'quien organiza ve el pulso de su comunidad: solo cuentas');
      // Pepe crea la suya y Olga se suma con la cuenta que ya tiene
      const am = await J(pepe.cookie, 'POST', '/api/comms', { name: 'Amigos de Pepe', max: 10, days: 5 });
      await op.goto(U + am.body.path.slice(1)); await settle(op);
      ok(am.status === 200 && await op.locator('#joinme').count() === 1 && await op.locator('#pw').count() === 0, 'cualquier miembro crea una comunidad; quien ya tiene cuenta no tiene que hacerse otra');
      await op.click('#joinme'); await op.waitForURL(/#\/agentes/, { timeout: 6000 }).catch(() => {}); await settle(op);
      opro = (await og('/api/pro')).body; await op.goto(U + '#/agentes/ajustes'); await settle(op);
      ok(opro.comms.length === 2 && opro.comms.some((c) => c.name === 'Amigos de Pepe' && !c.mine) && await op.locator('.card:has-text("Amigos de Pepe")').count() >= 1 && await op.locator('.card:has-text("la organizás vos")').count() >= 1, 'una persona puede estar en varias comunidades y las ve en la red de agentes');
      await op.goto(U + am.body.path.slice(1)); await settle(op);
      ok(/Ya sos parte de esta comunidad/.test(await op.innerText('main')), 'abrir de nuevo el link no la suma dos veces');
      // salir, y los límites
      const amId = opro.comms.find((c) => c.name === 'Amigos de Pepe').id;
      ok((await os('POST', `/api/comms/${ex.id}/leave`)).status === 409 && (await os('POST', `/api/comms/${amId}/leave`)).status === 200 && (await og('/api/pro')).body.comms.length === 1, 'de una comunidad ajena se puede salir; de la que organizás, no');
      const c2 = await os('POST', '/api/comms', { name: 'Dos', max: 5, days: 1 }); const c3 = await os('POST', '/api/comms', { name: 'Tres', max: 5, days: 1 }); const c4 = await os('POST', '/api/comms', { name: 'Cuatro', max: 5, days: 1 });
      ok(c2.status === 200 && c3.status === 200 && c4.status === 409, 'hasta 3 comunidades abiertas por persona');
      // anular el link no saca a nadie; un link nuevo vuelve a servir
      await os('DELETE', `/api/comms/${ex.id}/link`);
      ok((await fetch(U + ex.path.slice(1))).status === 404 && (await J(pepe.cookie, 'GET', '/api/pro')).body.peers.some((x) => x.name === 'Olga Organiza'), 'anular el link no saca a nadie');
      ok((await os('POST', '/api/comms', { name: 'Cuatro', max: 5, days: 1 })).status === 200 && (await os('POST', `/api/comms/${ex.id}/link`)).status === 409, 'con 3 abiertas no se reabre otra');
      await os('DELETE', `/api/comms/${c3.body.id}/link`); const again = await os('POST', `/api/comms/${ex.id}/link`);
      ok(again.status === 200 && (await fetch(U + again.body.path.slice(1))).status === 200, 'un link nuevo vuelve a abrir la comunidad');
      console.log('Red PRO: comunidades conectadas entre instalaciones');
      { const PB = PORT + 2, UB = `http://localhost:${PB}/`; const dbB = process.env.DATABASE_URL.replace(/\/[^/?]+(\?|$)/, '/red_e2e_b$1');
        { const cb = new Client({ connectionString: dbB }); await cb.connect(); await cb.query('DROP TABLE IF EXISTS items'); for (const r of (await cb.query(`SELECT nspname FROM pg_namespace WHERE nspname ~ '^u[0-9]+$'`)).rows) await cb.query(`DROP SCHEMA "${r.nspname}" CASCADE`); await cb.end(); }
        const srvB = spawn(process.execPath, [path.join(__dirname, '..', '..', 'server.js')], { env: { ...process.env, DATABASE_URL: dbB, PORT: String(PB), APP_PASSWORD: PW, ANTHROPIC_API_KEY: '', PRO_NOISE: '0', PRO_SYNC_MS: '0', FED_ALLOW_LOCAL: '1', CALENDAR_ICS_URL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
        let logB = ''; srvB.stdout.on('data', (x) => (logB += x)); srvB.stderr.on('data', (x) => (logB += x));
        try {
          for (let i = 0; i < 100 && !/escuchando/.test(logB); i++) await new Promise((r) => setTimeout(r, 100));
          let ck = ''; const apiB = async (method, url, body) => { const r = await fetch(UB + url.replace(/^\//, ''), { method, headers: { 'content-type': 'application/json', cookie: ck }, body: body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) ck = sc.split(';')[0]; return { status: r.status, body: await r.json().catch(() => null) }; };
          await apiB('POST', '/api/login', { password: PW }); await apiB('PUT', '/api/settings', { myName: 'Carla Comunidad' }); await apiB('PUT', '/api/admin/settings', { pro: true });
          await apiB('POST', '/api/contact', { name: 'Nora Naval', closeness: 4, canHelp: 'derecho marítimo y seguros navales', rubros: [{ name: 'Derecho marítimo', role: 'abogada' }] });
          await apiB('POST', '/api/contact', { name: 'Nico Naviero', closeness: 4, canHelp: 'derecho marítimo para navieras', rubros: [{ name: 'Derecho marítimo', role: 'socio' }] });
          // solo quien organiza una comunidad la puede conectar
          ok((await J(pepe.cookie, 'POST', '/api/pro/links', { comm: ex.id })).status === 404, 'conectar una comunidad con otra red es de quien la organiza');
          const code = (await os('POST', '/api/pro/links', { comm: ex.id })).body.code;
          const join = await apiB('POST', '/api/pro/links/join', { code, comm: 'adm' }); let ol = (await og('/api/pro')).body.links.find((l) => l.status === 'confirmar');
          ok(join.status === 200 && join.body.pending === true && join.body.name === 'Ex Compañeros' && !!ol && ol.comm === 'Ex Compañeros' && ol.peerComm === true && ol.name === 'Comunidad de Carla Comunidad', 'dos comunidades se conectan con el mismo código de un solo uso: cada lado ve el nombre de la otra, y que es una comunidad');
          await os('POST', `/api/pro/links/${ol.id}/confirm`, { ok: true });
          let pp = (await J(pepe.cookie, 'GET', '/api/pro')).body;
          ok(pp.peers.some((x) => x.remote && x.comm && x.name === 'Comunidad de Carla Comunidad') && pp.links.length === 0 && !(await api('GET', '/api/pro')).peers.some((x) => x.remote && x.comm), 'el agente de cada miembro habla con la otra comunidad; el vínculo lo maneja solo quien organiza, y quien no es de la comunidad no lo tiene');
          // un miembro (que no es quien conectó) busca: le llega a la otra comunidad con su nombre, firmado por él
          const pq = await J(pepe.cookie, 'POST', '/api/pro/quest', { need: 'alguien que sepa de derecho marítimo' });
          const preB = (await apiB('GET', '/api/pro')).body.inbox.find((x) => x.kind === 'pre' && /marítimo/.test(x.need));
          ok(pq.status === 200 && !!preB && preB.who === 'Alguien de Ex Compañeros' && !preB.comm && !preB.voucher && preB.hops === 1 && !JSON.stringify((await apiB('GET', '/api/pro')).body).includes('Pepe'), 'el pedido de un miembro le llega a la otra comunidad sin su nombre: solo de qué comunidad es');
          { const rq = (await questRows(dbB)).pop().data; ok(rq.anon === true && rq.behalf === '' && /^[\w-]{43}$/.test(rq.seeker.nameHash || '') && !rq.seeker.name && !JSON.stringify(rq).includes('Pepe'), 'con el pedido viaja la huella del nombre, firmada; el nombre todavía no'); }
          await apiB('POST', '/api/pro/answer', { q: preB.q, o: preB.o, ok: true }); pp = (await J(pepe.cookie, 'GET', '/api/pro')).body;
          const po = pp.quests.find((q) => /marítimo/.test(q.need)).offers.find((o) => o.by === 'Comunidad de Carla Comunidad');
          ok(!!po && po.state === 'disponible' && po.hops === 1 && !JSON.stringify(pp.quests).includes('Nora'), 'y vuelve un camino, sin nombres');
          // al elegir el camino, ahí sí llega quién es (y tiene que ser el nombre que firmó)
          const pk = await J(pepe.cookie, 'POST', `/api/pro/quest/${pp.quests.find((q) => /marítimo/.test(q.need)).id}/pick`, { o: po.id });
          const holdB = (await apiB('GET', '/api/pro')).body.inbox.find((x) => x.kind === 'hold' && /marítimo/.test(x.need));
          ok(pk.status === 200 && !!holdB && holdB.who === 'Pepe Nuevo' && holdB.comm === 'Ex Compañeros' && holdB.candidates.some((c) => c.name === 'Nora Naval'), 'al elegir el camino, quien presenta ve quién busca, y recién entonces');
          // y al revés: quien pide desde la otra comunidad les llega a los miembros de esta, cada uno con sus reglas
          const bq = await apiB('POST', '/api/pro/quest', { need: 'especialista en precios de transferencia para una filial' });
          const pin = (await J(pepe.cookie, 'GET', '/api/pro')).body.inbox.find((x) => x.kind === 'pre' && /filial/.test(x.need));
          ok(bq.status === 200 && !!pin && pin.who === 'Alguien de Comunidad de Carla Comunidad' && !pin.comm && pin.candidates.some((c) => c.name === 'Tina Tributos') && !(await api('GET', '/api/pro')).inbox.some((x) => /filial/.test(x.need)), 'un pedido de la otra comunidad le llega a cada miembro que tiene a alguien, y lo decide él; a nadie de afuera de la comunidad');
          await J(pepe.cookie, 'POST', '/api/pro/answer', { q: pin.q, o: pin.o, ok: true });
          const bo = (await apiB('GET', '/api/pro')).body.quests.find((q) => /filial/.test(q.need)).offers;
          ok(bo.length === 1 && bo[0].by === 'Ex Compañeros' && bo[0].state === 'disponible' && bo[0].hops === 1, 'y del otro lado ven un camino por la comunidad, no por una persona');
        } finally { if (srvB.exitCode === null) { const gone = new Promise((r) => srvB.once('exit', r)); srvB.kill(); await gone; } } }
      await api('PUT', '/api/admin/settings', { openComms: false });
      ok((await fetch(U + 'crear')).status === 404, 'al apagarla, la página pública deja de existir');
      await oc.close(); }

    console.log('Invitar a alguien de confianza');
    { await api('PUT', '/api/admin/settings', { pro: true, openComms: true });
      const J = (ck, method, url, body, ip) => fetch(U + url.replace(/^\//, ''), { method, headers: { 'content-type': 'application/json', ...(ck ? { cookie: ck } : {}), ...(ip ? { 'x-forwarded-for': ip } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] }));
      // la idea en el mapa sigue mostrando su tarjeta (no la de los primeros pasos de la red de agentes)
      { const idea = await api('POST', '/api/idea', { title: 'Idea para el mapa', needs: [{ label: 'cocina' }] }); await p.goto(U + '#/ideas'); await p.reload(); await idle();
        await p.click(`[data-act=ideamap][data-id="${idea.id}"]`); await idle();
        ok(await p.locator('.card.focus:has-text("Idea en el mapa")').count() === 1 && await p.locator('.card.focus:has-text("Idea para el mapa")').count() === 1, '"Ver en el mapa" de una idea muestra la tarjeta de la idea');
        await p.click('[data-act=ideaclose]', { timeout: 2000 }).catch(() => {}); }
      const rita = await J('', 'POST', '/api/public/crear', { accept: true, community: 'Raíz', name: 'Rita Raíz', email: 'rita@raiz.com', password: 'clave-larga-1' }, '10.6.0.1');
      const inv1 = await J(rita.cookie, 'POST', '/api/friends/invite', {}); const tok1 = inv1.body.path.split('/').pop();
      const info = await J('', 'GET', '/api/public/invite/' + tok1);
      ok(inv1.status === 200 && info.body.friend === true && info.body.from === 'Rita Raíz' && !info.body.community, 'cualquiera con cuenta invita a alguien de confianza con un link');
      { const pc = await browser.newContext({ locale: 'es-AR' }); const pg = await pc.newPage(); await pg.goto(U + inv1.body.path.slice(1)); await settle(pg); const t = await pg.innerText('main');
        ok(/Rita Raíz te invita a conectar sus agentes/.test(t) && /Nadie ve la red del otro/.test(t) && !/ve tu red, sin nombres/.test(t), 'la invitación dice que quedan conectados los dos y que nadie ve la red del otro'); await pc.close(); }
      // Saúl no tiene cuenta: la crea desde el link y queda conectado solo con Rita
      const saul = await J('', 'POST', '/api/public/invite/' + tok1, { accept: true, name: 'Saúl Amigo', email: 'saul@amigo.com', password: 'clave-larga-1' }, '10.6.0.2');
      let S1 = (await J(saul.cookie, 'GET', '/api/pro')).body; let R1 = (await J(rita.cookie, 'GET', '/api/pro')).body;
      ok(saul.status === 200 && S1.peers.length === 1 && S1.peers[0].name === 'Rita Raíz' && R1.peers.some((x) => x.name === 'Saúl Amigo') && R1.trusted.friends.some((f) => f.name === 'Saúl Amigo') && R1.trusted.invites.length === 0, 'quien acepta queda conectado con quien lo invitó, y solo con esa persona');
      ok((await fetch(U + inv1.body.path.slice(1))).status === 404 && (await J('', 'POST', '/api/public/invite/' + tok1, { accept: true, name: 'Otro', email: 'otro@x.com', password: 'clave-larga-1' }, '10.6.0.3')).status === 404, 'el link sirve una sola vez');
      // nadie ve la red de nadie, tampoco quien administra el servidor
      { const all = await api('GET', '/api/all'); const adm = await api('GET', '/api/admin'); const mine = await api('GET', '/api/pro'); const su = adm.users.find((u) => u.name === 'Saúl Amigo');
        await J(saul.cookie, 'POST', '/api/contact', { name: 'Vito Vidriero', closeness: 4, canHelp: 'vitrales emplomados a medida' });
        ok(su && su.hosted === true && su.shared === 0 && !all.contacts.some((c) => /Saúl Amigo/.test(c.name)) && !JSON.stringify((await api('GET', '/api/all')).members || []).match(/Saúl|vitrales/) && !mine.peers.some((x) => /Saúl|Rita/.test(x.name)), 'quien administra no lo tiene en su red, no ve la suya y sus agentes no se hablan'); }
      // el pedido de Rita le llega a Saúl y a nadie más
      await J(rita.cookie, 'POST', '/api/pro/quest', { need: 'vitrales emplomados a medida' });
      ok((await J(saul.cookie, 'GET', '/api/pro')).body.inbox.some((x) => /vitrales/.test(x.need)) && !(await api('GET', '/api/pro')).inbox.some((x) => /vitrales/.test(x.need)), 'un pedido le llega a su gente de confianza y a nadie de afuera');
      // Saúl invita a Tere: Tere queda con Saúl, no con Rita
      const inv2 = await J(saul.cookie, 'POST', '/api/friends/invite', {});
      const tere = await J('', 'POST', '/api/public/invite/' + inv2.body.path.split('/').pop(), { accept: true, name: 'Tere Tercera', email: 'tere@tercera.com', password: 'clave-larga-1' }, '10.6.0.4');
      const T1 = (await J(tere.cookie, 'GET', '/api/pro')).body;
      ok(tere.status === 200 && T1.peers.length === 1 && T1.peers[0].name === 'Saúl Amigo', 'los invitados de alguien no quedan conectados con quien lo invitó a él: solo con él');
      // con cuenta: Tere acepta una invitación de Rita con un toque
      const inv3 = await J(rita.cookie, 'POST', '/api/friends/invite', {});
      ok((await J(rita.cookie, 'POST', '/api/friends/accept', { token: inv3.body.path.split('/').pop() })).status === 400, 'nadie acepta su propia invitación');
      { const tc = await browser.newContext({ locale: 'es-AR', viewport: { width: 402, height: 874 } }); const [k, v] = tere.cookie.split('='); await tc.addCookies([{ name: k, value: v, url: U }]); const tp = await tc.newPage(); tp.on('pageerror', (e) => errs.push('amiga: ' + e.message));
        await tp.goto(U + inv3.body.path.slice(1)); await settle(tp);
        ok(await tp.locator('#joinme:has-text("Conectar con Rita")').count() === 1 && await tp.locator('#pw').count() === 0, 'quien ya tiene cuenta no tiene que hacerse otra');
        await tp.click('#joinme'); await tp.waitForURL(/#\/(agentes|bienvenida)/, { timeout: 6000 }).catch(() => {}); await settle(tp);
        const T2 = (await J(tere.cookie, 'GET', '/api/pro')).body;
        ok(T2.peers.some((x) => x.name === 'Rita Raíz') && T2.peers.some((x) => x.name === 'Saúl Amigo') && (await J(rita.cookie, 'GET', '/api/pro')).body.trusted.friends.length === 2, 'y queda conectada con las dos personas que la invitaron');
        await tp.goto(U + '#/agentes/ajustes'); await tp.reload(); await settle(tp);
        ok(await tp.locator('.section:has-text("Tu gente de confianza")').count() === 1 && await tp.locator('[data-act=pro-friend-drop]').count() === 2 && await tp.locator('nav [data-go=dinamicas]').count() === 0, 've a su gente de confianza en la red de agentes, con la app enfocada');
        await tc.close(); }
      // desconectarse, y el tope de invitaciones sin usar
      R1 = (await J(rita.cookie, 'GET', '/api/pro')).body; const saulId = R1.trusted.friends.find((f) => f.name === 'Saúl Amigo').id;
      await J(rita.cookie, 'DELETE', '/api/friends/' + saulId);
      ok(!(await J(rita.cookie, 'GET', '/api/pro')).body.peers.some((x) => x.name === 'Saúl Amigo') && !(await J(saul.cookie, 'GET', '/api/pro')).body.peers.some((x) => x.name === 'Rita Raíz'), 'cualquiera de los dos se desconecta, y deja de valer para los dos');
      let last = null; for (let i = 0; i < 10; i++) last = await J(rita.cookie, 'POST', '/api/friends/invite', {});
      const over = await J(rita.cookie, 'POST', '/api/friends/invite', {});
      ok(last.status === 200 && over.status === 409, 'hasta 10 invitaciones sin usar por persona');
      await J(rita.cookie, 'DELETE', '/api/friends/invite/' + last.body.id);
      ok((await fetch(U + last.body.path.slice(1))).status === 404 && (await J(rita.cookie, 'POST', '/api/friends/invite', {})).status === 200, 'una invitación anulada deja de servir y libera el lugar');
      // ---------- la capa social entre agentes: en pie, de qué se trata, la puerta, credenciales, otros verbos, viajes, la semana ----------
      console.log('Red PRO: la capa social entre agentes');
      { const AG = require('../../agents.js'); const JSONH = { 'content-type': 'application/json' };
        const nilda = await J('', 'POST', '/api/public/crear', { accept: true, community: 'Social', name: 'Nilda Nodo', email: 'nilda@nodo.com', password: 'clave-larga-1' }, '10.7.0.1');
        const tokN = (await J(nilda.cookie, 'POST', '/api/friends/invite', {})).body.path.split('/').pop();
        const omar = await J('', 'POST', '/api/public/invite/' + tokN, { accept: true, name: 'Omar Otro', email: 'omar@otro.com', password: 'clave-larga-1' }, '10.7.0.2');
        const N = (m, u, b) => J(nilda.cookie, m, u, b), O = (m, u, b) => J(omar.cookie, m, u, b); const proN = async () => (await N('GET', '/api/pro')).body, proO = async () => (await O('GET', '/api/pro')).body;
        const pia = (await N('POST', '/api/contact', { name: 'Pía Pastelera', closeness: 4, canHelp: 'pastelería, tortas de boda', rubros: [{ name: 'Gastronomía', role: 'pastelera' }], methods: [{ type: 'whatsapp', value: '+54 9 11 5555 0777' }] })).body;
        const db = new Client({ connectionString: process.env.DATABASE_URL }); await db.connect();
        const nextDay = (qid) => db.query(`UPDATE items SET data = jsonb_set(data, '{standing,checkedAt}', to_jsonb($1::text)) WHERE kind='quest' AND id=$2`, [new Date(Date.now() - 37 * 3600e3).toISOString(), qid]); // 24 h más la espera al azar (hasta 12 h) de cada vuelta
        // búsquedas en pie
        const q1 = (await O('POST', '/api/pro/quest', { need: 'un luthier que arregle violines', brief: { intent: 'servicio', urgency: 'sin_apuro' } })).body;
        const st1 = await O('POST', `/api/pro/quest/${q1.id}/standing`, { on: true }); let po = await proO();
        ok(po.quests[0].offers.length === 0 && /^\d{4}-\d\d-\d\d$/.test(st1.body.standing.until) && po.quests[0].standing.until === st1.body.standing.until && po.quests[0].brief.intent === 'servicio', 'una búsqueda sin camino se puede dejar en pie');
        ok((await O('POST', '/api/pro/quest', { need: 'un luthier que arregle violines' })).body.existing === true && (await proO()).quota.used === 1, 'repetir una búsqueda en pie no gasta otra');
        await N('POST', '/api/contact', { name: 'Lucho Luthier', closeness: 4, canHelp: 'luthier, arregla violines y guitarras' }); await proO();
        ok((await proN()).inbox.length === 0, 'el agente no vuelve a preguntar en el momento en que cambia una red');
        await nextDay(q1.id); await proO(); let inb = (await proN()).inbox;
        ok(inb.length === 1 && inb[0].kind === 'pre' && inb[0].candidates[0].name === 'Lucho Luthier' && inb[0].brief.urgency === 'sin_apuro', 'al otro día pregunta de nuevo, y el pedido dice para qué es y si apura');
        await N('POST', '/api/pro/answer', { q: inb[0].q, o: inb[0].o, ok: false }); await nextDay(q1.id); await proO();
        ok((await proN()).inbox.length === 0, 'a quien dijo que no, no se le insiste por la misma persona');
        await N('POST', '/api/contact', { name: 'Lara Lutería', closeness: 3, canHelp: 'luthier de violines' }); await nextDay(q1.id); await proO(); inb = (await proN()).inbox;
        ok(inb.length === 1 && inb[0].candidates.some((c) => c.name === 'Lara Lutería'), 'si aparece alguien nuevo, sí');
        await N('POST', '/api/pro/answer', { q: inb[0].q, o: inb[0].o, ok: true }); po = await proO();
        ok(po.quests[0].offers.length === 1 && po.quests[0].offers[0].state === 'disponible' && !JSON.stringify(po.quests).includes('Lara') && po.quota.used === 1, 'el camino aparece sin nombres y sin gastar otra búsqueda');
        await O('POST', `/api/pro/quest/${q1.id}/standing`, { on: false });
        // de qué se trata: lo que el dueño no acepta no le llega
        await N('PUT', '/api/pro/settings', { funding: false });
        await O('POST', '/api/pro/quest', { need: 'inversores para levantar una ronda seed de pastelería', brief: { intent: 'consejo' } });
        ok((await proN()).inbox.length === 0 && (await proO()).quests[0].brief.intent === 'inversion', 'un pedido de inversión no le llega a quien no los acepta, aunque diga que es un consejo');
        // la puerta: el agente de alguien de afuera
        const door = (await N('POST', '/api/pro/doors', { name: 'Marta Afuera' })).body; const durl = U + door.path.slice(1);
        const card = await (await fetch(durl)).json(); const ikey = await (await fetch(U + 'api/public/receipts/key')).json();
        ok(/^\/puerta\/[0-9a-f]{48}$/.test(door.path) && card.agent === 'Nilda Nodo' && card.for === 'Marta Afuera' && AG.verifyCard(ikey.key, card) && !AG.verifyCard(ikey.key, { ...card, for: 'Otra' }) && !JSON.stringify(card).includes(door.path.split('/').pop()), 'la puerta es para una persona, y su tarjeta va firmada por la instalación');
        ok((await fetch(U + 'puerta/' + 'a'.repeat(48))).status === 404 && !/Nilda|Marta|Omar/.test(JSON.stringify(await (await fetch(U + '.well-known/wpp.json')).json())), 'no hay listado de puertas ni de agentes');
        const rpc = async (method, params) => (await (await fetch(durl, { method: 'POST', headers: JSONH, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
        const call = async (name, args) => (await rpc('tools/call', { name, arguments: args })).content[0].text;
        ok((await rpc('tools/list')).tools.map((t) => t.name).join() === 'find_path,list_paths,pick_path,withdraw_path,report_outcome', 'por la puerta se pide, se mira, se elige y se cuenta: nada decide por el dueño');
        ok(/No paths yet/.test(await call('find_path', { need: 'está Pía Pastelera en tu red' })) && (await proN()).inbox.length === 0, 'un pedido que nombra a alguien tampoco se contesta por la puerta');
        const fp = await call('find_path', { need: 'una pastelera para una torta de boda' }); inb = (await proN()).inbox;
        ok(/No paths yet/.test(fp) && fp.replace(/Ask \d+/, '') === (await call('find_path', { need: 'está Pía Pastelera en tu red' })).replace(/Ask \d+/, '') && !/Pía/.test(fp) && inb.length === 1 && inb[0].who === 'Marta Afuera', 'el pedido de afuera le llega al dueño como cualquier otro, y la respuesta no dice si su red encajó');
        await N('POST', '/api/pro/answer', { q: inb[0].q, o: inb[0].o, ok: true });
        ok(/1 hop, close relationship, available/.test(await call('list_paths', {})) && (await proN()).doors[0].lastUsed, 'con su OK, el agente de afuera ve que hay un camino');
        const d2 = (await N('POST', '/api/pro/doors', { name: 'Otro' })).body; await O('DELETE', '/api/pro/links/' + d2.id);
        ok((await fetch(U + d2.path.slice(1))).status === 200 && (await N('DELETE', '/api/pro/links/' + d2.id)).status === 200 && (await fetch(U + d2.path.slice(1))).status === 404, 'la puerta la cierra solo su dueño, y cerrada deja de existir');
        { // la misma puerta para un agente que habla A2A: otra puerta, para otra persona, y el camino entero
          const da = (await N('POST', '/api/pro/doors', { name: 'Ariel A2A' })).body; const abase = U + da.path.slice(1); const tok = da.path.split('/').pop();
          const acard = await (await fetch(abase + '/.well-known/agent-card.json')).json(); const wcard = await (await fetch(abase)).json();
          ok(acard.supportedInterfaces[0].url === abase + '/a2a' && acard.supportedInterfaces[0].protocolBinding === 'JSONRPC' && acard.supportedInterfaces[0].protocolVersion === '1.0' && acard.skills[0].id === 'find_path' && Array.isArray(acard.skills[0].tags) && acard.capabilities.extensions[0].uri === 'urn:wpp:a2a:1.0' && ['name', 'description', 'version', 'defaultInputModes', 'defaultOutputModes'].every((f) => f in acard) && /Nilda Nodo/.test(acard.name) && /Ariel A2A/.test(acard.description), 'la puerta tiene también su tarjeta de A2A, con lo que se puede pedir');
          ok(wcard.a2a.version === '1.0' && !JSON.stringify(wcard).includes(tok) && AG.verifyCard(ikey.key, wcard) && (await fetch(U + 'puerta/' + 'a'.repeat(48) + '/.well-known/agent-card.json')).status === 404, 'la tarjeta firmada de la puerta dice que habla A2A, sin llevar la llave; y una puerta que no existe no tiene tarjeta');
          const a2a = async (method, params, headers = { 'A2A-Version': '1.0' }) => (await fetch(abase + '/a2a', { method: 'POST', headers: { ...JSONH, ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params }) })).json();
          const msg = (parts, extra = {}) => ({ message: { messageId: 'm-' + Math.random().toString(36).slice(2), role: 'ROLE_USER', parts, ...extra } });
          ok((await a2a('SendMessage', msg([{ text: 'alguien de pastelería fina' }]), {})).error.code === -32009 && (await a2a('tasks/get', { id: '1' })).error.code === -32601 && (await a2a('SendStreamingMessage', {})).error.code === -32004 && (await a2a('GetTask', { id: '999999999' })).error.code === -32001 && (await a2a('SendMessage', { message: { role: 'ROLE_USER', parts: [] } })).error.code === -32602, 'sin decir la versión, con un método de antes o con algo que no hace, contesta el error que corresponde');
          const named = (await a2a('SendMessage', msg([{ text: 'está Pía Pastelera en tu red' }]))).result.task;
          ok(named.status.state === 'TASK_STATE_WORKING' && /No paths yet/.test(named.status.message.parts[0].text) && named.artifacts[0].parts[0].data.paths.length === 0, 'un pedido que nombra a alguien queda como cualquier otro sin camino');
          const short = (await a2a('SendMessage', msg([{ text: 'hola' }]))).result; ok(!!short.message && short.message.role === 'ROLE_AGENT' && /more detail/.test(short.message.parts[0].text) && !short.task, 'un pedido que no alcanza no arma una tarea: vuelve un mensaje');
          let t = (await a2a('SendMessage', msg([{ data: { need: 'una pastelera para un evento de empresa', intent: 'service' }, mediaType: 'application/json' }]))).result.task;
          const waiting = t.status.state === 'TASK_STATE_WORKING' && t.artifacts[0].parts[0].data.paths.length === 0 && t.status.message.parts[0].text === named.status.message.parts[0].text;
          const pre = (await proN()).inbox.find((x) => x.kind === 'pre' && /evento/.test(x.need)); await N('POST', '/api/pro/answer', { q: pre.q, o: pre.o, ok: true });
          ok(waiting && !!pre && pre.who === 'Ariel A2A', 'mientras la dueña decide, la tarea "trabaja" y dice lo mismo que una sin nadie: no se nota que le están preguntando');
          t = (await a2a('GetTask', { id: t.id })).result; const path = t.artifacts[0].parts[0].data.paths[0];
          ok(t.status.state === 'TASK_STATE_INPUT_REQUIRED' && path.state === 'available' && path.strength && path.revealed === null && !JSON.stringify(t).includes('Pía') && !('kind' in t), 'cuando hay un camino, la tarea pide que se elija; los caminos van como datos, con los valores del protocolo y sin nombres');
          ok((await a2a('SendMessage', msg([{ text: 'el primero' }], { taskId: t.id }))).error.code === -32602 && (await a2a('SendMessage', msg([{ data: { action: 'pick', path: 1 } }], { taskId: t.id }))).error.code === -32602 && (await a2a('SendMessage', msg([{ data: { action: 'pick', path: path.id } }], { taskId: t.id, contextId: 'otro' }))).error.code === -32602, 'para seguir hace falta decir qué (elegir, retirar, contar cómo fue) y sobre qué camino de esa tarea');
          t = (await a2a('SendMessage', msg([{ data: { action: 'pick', path: path.id } }], { taskId: t.id, contextId: t.contextId }))).result.task;
          const hold = (await proN()).inbox.find((x) => x.kind === 'hold' && /evento/.test(x.need));
          ok(t.status.state === 'TASK_STATE_WORKING' && t.artifacts[0].parts[0].data.paths[0].state === 'picked' && !!hold && hold.candidates.length >= 1, 'al elegir, le llega a la dueña a quién presentar: lo decide ella');
          const acc = await N('POST', '/api/pro/answer', { q: hold.q, o: hold.o, ok: true, candidate: hold.candidates[0].id }); const allN = (await N('GET', '/api/all')).body; const itA = allN.intros.find((i) => i.id === acc.body.intro);
          await fetch(U + 'api/public/optin/' + itA.optin.b.token, { method: 'POST', headers: JSONH, body: JSON.stringify({ answer: 'si' }) }); await N('PUT', '/api/intro/' + itA.id, { ...(await N('GET', '/api/all')).body.intros.find((i) => i.id === itA.id), bOk: true, status: 'hecha' });
          t = (await a2a('GetTask', { id: t.id })).result; const dn = t.artifacts[0].parts[0].data.paths[0];
          ok(t.status.state === 'TASK_STATE_INPUT_REQUIRED' && dn.state === 'done' && dn.revealed.target === hold.candidates[0].name && /Say whether it was useful/.test(t.status.message.parts[0].text), 'hecha la presentación, se revela a quién, y la tarea pide contar cómo fue');
          t = (await a2a('SendMessage', msg([{ data: { action: 'outcome', path: dn.id, useful: true } }], { taskId: t.id }))).result.task;
          ok(t.status.state === 'TASK_STATE_COMPLETED' && t.artifacts[0].parts[0].data.paths[0].state === 'fruit' && (await a2a('SendMessage', msg([{ data: { action: 'pick', path: dn.id } }], { taskId: t.id }))).error.code === -32004 && (await a2a('CancelTask', { id: t.id })).error.code === -32002, 'al contar que sirvió la tarea termina, y una tarea terminada no acepta más mensajes');
          const t2 = (await a2a('SendMessage', msg([{ text: 'alguien que haga catering de eventos grandes' }]))).result.task; const cn = (await a2a('CancelTask', { id: t2.id })).result;
          ok(cn.status.state === 'TASK_STATE_CANCELED' && (await a2a('SendMessage', msg([{ text: 'otro pedido más para la misma puerta ya' }]))).result.message && /quota/.test((await a2a('SendMessage', msg([{ text: 'y otro pedido más para esta puerta' }]))).result.message.parts[0].text), 'cancelar la tarea cierra el pedido, y el cupo de la puerta vale igual que por MCP');
          await N('DELETE', '/api/pro/links/' + da.id); ok((await fetch(abase + '/a2a', { method: 'POST', headers: { ...JSONH, 'A2A-Version': '1.0' }, body: '{}' })).status === 404, 'cerrada la puerta, tampoco contesta por A2A'); }
        // credenciales: una presentación que da fruto
        const q3 = (await O('POST', '/api/pro/quest', { need: 'una pastelera para la torta de un casamiento' })).body; let pre = (await proN()).inbox.find((x) => x.q === q3.id);
        ok(!!pre && !pre.shown, 'sin credenciales, quien pide no muestra nada');
        await N('POST', '/api/pro/answer', { q: pre.q, o: pre.o, ok: true }); await O('POST', `/api/pro/quest/${q3.id}/pick`, { o: pre.o });
        const hold = (await proN()).inbox.find((x) => x.kind === 'hold' && x.q === q3.id); const acc = await N('POST', '/api/pro/answer', { q: hold.q, o: hold.o, ok: true, candidate: pia.id });
        const itN = (await N('GET', '/api/all')).body.intros.find((i) => i.id === acc.body.intro);
        await fetch(U + 'api/public/optin/' + itN.optin.b.token, { method: 'POST', headers: JSONH, body: JSON.stringify({ answer: 'si' }) });
        await N('PUT', '/api/intro/' + itN.id, { ...(await N('GET', '/api/all')).body.intros.find((i) => i.id === itN.id), status: 'hecha' });
        await proO(); await O('POST', `/api/pro/quest/${q3.id}/outcome`, { o: pre.o, ok: true }); po = await proO(); let pn = await proN();
        ok(po.creds.length === 0 && pn.creds.length === 0, 'cuando quien buscó dice que dio fruto, todavía no hay credenciales: falta la palabra de la persona presentada');
        await fetch(U + 'api/public/optin/' + itN.optin.b.token, { method: 'POST', headers: JSONH, body: JSON.stringify({ outcome: 'si' }) }); await idle(); po = await proO(); pn = await proN();
        const vc = await (await fetch(U + 'api/public/receipts/verify', { method: 'POST', headers: JSONH, body: JSON.stringify({ receipt: po.creds[0].text }) })).json();
        ok(po.creds.length === 1 && po.creds[0].role === 'seeker' && pn.creds[0].role === 'connector' && po.creds_on === false && vc.valid && vc.receipt.type === 'red.intro-credential' && !/Omar|Nilda|Pía/.test(JSON.stringify(vc.receipt)), 'cuando da fruto, cada uno recibe una credencial sin nombres; mostrarla viene apagado');
        // tu agente esta semana
        ok(pn.week.asked >= 3 && pn.week.said >= 2 && pn.week.intros === 2 && pn.week.fruit === 2 && po.week.searches === 3 && po.week.trust[0].name === 'Nilda Nodo' && /dio fruto/.test(po.week.trust[0].reason), 'cada uno ve lo que hizo su agente en la semana, con motivos');
        // otros verbos
        const s1 = (await O('POST', '/api/pro/signal', { verb: 'ask', text: '¿Qué proveedor de harina usan las pastelerías?' })).body; pn = await proN();
        ok(pn.sigs.length === 1 && pn.sigs[0].who === 'Omar Otro' && (await O('POST', `/api/pro/signal/${s1.id}/answer`, { ok: true, reply: 'yo' })).status === 409, 'una pregunta le llega a su gente, y contesta solo a quien le llegó');
        await N('POST', `/api/pro/signal/${s1.id}/answer`, { ok: true, reply: 'Molinos del Sur, cumplen.' });
        ok((await proO()).signals[0].replies[0].by === 'Nilda Nodo', 'la respuesta vuelve solo a quien preguntó');
        await O('POST', '/api/pro/signal', { verb: 'ask', text: '¿Qué tal es trabajar con Pía Pastelera?' });
        ok((await proN()).sigs.length === 0, 'preguntar por alguien con nombre no le llega a quien lo tiene en su red');
        await O('POST', '/api/pro/signal', { verb: 'pass', text: 'Un estudio busca traductores de japonés' });
        const s2 = (await O('POST', '/api/pro/signal', { verb: 'pass', text: 'Un salón de fiestas busca pastelera para tortas de boda' })).body; pn = await proN();
        ok(pn.sigs.length === 1 && pn.sigs[0].id === s2.id && pn.sigs[0].candidates.some((c) => c.name === 'Pía Pastelera'), 'una oportunidad le llega solo a quien le encaja a alguien de su red');
        const pa = await N('POST', `/api/pro/signal/${s2.id}/answer`, { ok: true, candidate: pia.id }); po = await proO();
        ok(pa.body.state === 'pasada' && po.signals[0].passed[0] === 'Nilda Nodo' && !JSON.stringify(po.signals[0]).includes('Pía'), 'quien la pasó ve que llegó a alguien, no a quién');
        const nid = +po.peers.find((x) => x.name === 'Nilda Nodo').node.slice(1);
        ok((await O('POST', '/api/pro/signal', { verb: 'vouch', text: 'como proveedor de catering', audience: 'Marta Ruiz, de Acme', to: 999999 })).status === 400, 'una referencia se pide solo a alguien de tu gente');
        const s3 = (await O('POST', '/api/pro/signal', { verb: 'vouch', text: 'como proveedor de catering', audience: 'Marta Ruiz, de Acme', to: nid })).body;
        await N('POST', `/api/pro/signal/${s3.id}/answer`, { ok: true, note: 'Trabajamos juntos dos años.' }); po = await proO();
        const vv = await (await fetch(U + 'api/public/receipts/verify', { method: 'POST', headers: JSONH, body: JSON.stringify({ receipt: po.signals[0].vouch }) })).json();
        ok(vv.valid && vv.receipt.type === 'red.vouch' && vv.receipt.voucher === 'Nilda Nodo' && vv.receipt.subject === 'Omar Otro' && vv.receipt.audience === 'Marta Ruiz, de Acme', 'quien acepta responder por alguien deja una referencia firmada, para el destinatario que esa persona nombró');
        // viajes: solo los que su dueño elige contar
        const dayN = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
        const trip = (await O('POST', '/api/trip', { city: 'Madrid', country: 'España', from: dayN(5), to: dayN(9), seen: [] })).body; await idle();
        ok((await proN()).around.length === 0, 'un viaje no se le cuenta a nadie si su dueño no lo elige');
        await O('PUT', '/api/trip/' + trip.id, { ...trip, share: true }); await idle(); const ar = (await proN()).around;
        ok(ar.length === 1 && ar[0].name === 'Omar Otro' && ar[0].city === 'Madrid' && !('notes' in ar[0]), 'si lo elige, su gente de confianza ve la ciudad y las fechas');
        // lo que llega a otros tiene que tener forma de fecha: una "fecha" con HTML no se comparte ni se dibuja
        await O('POST', '/api/trip', { city: 'Lima', country: 'Perú', from: '<img src=x onerror=window.__xss=1>', to: '9999-12-31', seen: [], share: true }); await idle();
        ok((await proN()).around.length === 1 && !JSON.stringify((await proN()).around).includes('onerror'), 'un viaje con fechas que no son fechas no se le cuenta a nadie');
        // lo que salió de la revisión de seguridad
        { const home = await fetch(U); const js = await fetch(U + 'app.js', { headers: { 'accept-encoding': 'gzip' } }); const csp = home.headers.get('content-security-policy') || '';
          ok(/script-src 'self' 'sha256-/.test(csp) && /frame-ancestors 'none'/.test(csp) && !/unsafe-inline'[^;]*;[^;]*script/.test(csp.split(';').find((x) => /script-src/.test(x)) || '') && home.headers.get('x-content-type-options') === 'nosniff' && js.headers.get('content-encoding') === 'gzip', 'la app sale con política de contenido (solo scripts propios), sin poder enmarcarse y comprimida');
          const forged = (await O('POST', '/api/intro', { a: 1, b: 2, type: 'puntual', reason: 'x', date: dayN(0), status: 'propuesta', quest: { q: q3.id, o: pre.o }, source: 'agentes' })).body;
          const back = (await O('PUT', '/api/intro/' + forged.id, { ...forged, quest: { q: q3.id, o: pre.o } })).body;
          ok(!('quest' in forged) && !('quest' in back) && forged.source !== 'agentes', 'una intro no puede decirse parte de un pedido de la red de agentes: eso lo escribe solo el servidor');
          await O('DELETE', '/api/intro/' + forged.id);
          await db.query(`UPDATE items SET data = jsonb_set(data, '{standing,since}', to_jsonb($1::text)) WHERE kind='quest' AND id=$2`, [new Date(Date.now() - 181 * 864e5).toISOString(), q1.id]).catch(() => {});
          const q9 = (await N('POST', '/api/pro/quest', { need: 'alguien que restaure pianos antiguos' })).body; await N('POST', `/api/pro/quest/${q9.id}/standing`, { on: true });
          await db.query(`UPDATE items SET data = jsonb_set(data, '{standing,since}', to_jsonb($1::text)) WHERE kind='quest' AND id=$2`, [new Date(Date.now() - 181 * 864e5).toISOString(), q9.id]);
          ok((await N('POST', `/api/pro/quest/${q9.id}/standing`, { on: true })).status === 409, 'una búsqueda no queda en pie para siempre: renovando, 180 días como mucho');
          await N('POST', `/api/pro/quest/${q9.id}/close`, {}); }
        // en la app
        const sc = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'es-AR' }); const [ck, cv] = nilda.cookie.split('='); await sc.addCookies([{ name: ck, value: cv, url: U }]);
        const sp = await sc.newPage(); sp.on('pageerror', (e) => errs.push('social: ' + e.message)); await sp.goto(U + '#/agentes'); await settle(sp);
        ok(await sp.locator('.section:has-text("Tu agente esta semana")').count() === 1 && !(await sp.evaluate(() => window.__xss)) && await sp.locator('[data-act=pro-verb]').count() === 3 && await sp.locator('[data-go="agentes/ajustes"]').count() === 2 && await sp.locator('.section:has-text("Tu gente en viaje")').count() === 1 && await sp.locator('#pro-proof .section:has-text("Tus credenciales")').count() === 1 && await sp.locator('.section:has-text("Cómo responde tu agente")').count() === 0, 'la red de agentes muestra la semana, los verbos, los viajes y los comprobantes; la configuración va aparte');
        await sp.goto(U + '#/agentes/ajustes'); await settle(sp);
        ok(await sp.locator('.section:has-text("Agentes de afuera")').count() === 1 && await sp.locator('.section:has-text("Cómo responde tu agente")').count() === 1 && await sp.locator('#fquest').count() === 0, 'en "Tu agente": cómo responde, su gente, otras redes y la puerta');
        await sp.goto(U + '#/agentes'); await settle(sp);
        // la primera vez: qué más hace tu agente (se va con "Entendido"), y el recorrido pasa por la red de agentes
        ok(await sp.locator('#pro-news:has-text("Tu agente hace más que buscar")').count() === 1, 'la primera vez en la red de agentes explica qué más hace tu agente');
        await sp.click('[data-act=pro-news-ok]'); await settle(sp); await sp.reload(); await settle(sp);
        ok(await sp.locator('#pro-news').count() === 0, 'y no vuelve después de "Entendido"');
        await sp.evaluate(() => window.RedTour.start()); await settle(sp); const tseen = [];
        for (let k = 0; k < 14 && await sp.locator('.tour [data-tour=next]').count(); k++) { await sp.click('.tour [data-tour=next]'); await settle(sp); tseen.push(await sp.evaluate(() => (location.hash.slice(2) || 'hoy') + (document.querySelector('.tour').classList.contains('center') ? ':centro' : ''))); }
        ok(/agentes agentes agentes/.test(tseen.join(' ')) && !/dinamicas|ideas/.test(tseen.join(' ')) && /Tu agente en un minuto/.test(await sp.innerText('.tour-card')), 'con PRO el recorrido muestra la red de agentes, y en la app enfocada no pasa por lo que no tiene (' + tseen.join(' ') + ')');
        await sp.click('.tour [data-tour=start]'); await settle(sp); await sp.goto(U + '#/agentes'); await settle(sp);
        await sp.click('[data-act=pro-verb][data-v=ask]'); await settle(sp);
        ok(await sp.locator('#fsig[data-verb=ask] #sg-text').count() === 1, 'preguntarle a tu gente se abre desde ahí');
        await sc.close();
        const ec = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US' }); await ec.addCookies([{ name: ck, value: cv, url: U }]);
        const ep = await ec.newPage(); await ep.goto(U + '#/agentes'); await shows(ep, 'text=/Your agent this week/i'); await settle(ep); const et = await ep.innerText('body');
        // lo que cargó cada uno (pedidos, preguntas) queda como lo escribió: se mira solo el texto de la interfaz (los títulos de sección se leen en mayúsculas)
        ok(/Your agent this week/i.test(et) && /Your agent can also/i.test(et) && /Ask your people/i.test(et) && /Proof · \d/i.test(et) && /Your people on the move/i.test(et) && !/Tu agente esta semana|Agentes de afuera|Preguntarle a tu gente|Tus credenciales|Tu gente en viaje|Lo que mandaste|Dejarla en pie|Abrir una puerta|Mostrarlas cuando/i.test(et), 'en inglés: lo nuevo de la red de agentes está traducido');
        await ec.close(); await db.end(); }
      await api('PUT', '/api/admin/settings', { openComms: false }); }
  } catch (e) { fails.push('excepción: ' + e.message); console.log(e); }
  ok(errs.length === 0, 'sin errores en la consola' + (errs.length ? ': ' + errs.join(' | ') : ''));
  console.log('Olvidé mi contraseña');
  { // una cuenta aparte, para no cerrarle la sesión a nadie de lo anterior
    const post = (u, b, ck) => fetch(U + u, { method: 'POST', headers: { 'content-type': 'application/json', ...(ck ? { cookie: ck } : {}) }, body: JSON.stringify(b || {}) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null), sid: (r.headers.get('set-cookie') || '').split(';')[0] }));
    const inv = await api('POST', '/api/admin/invites', { name: 'Olga Olvida' });
    const up = await post('api/public/invite/' + inv.token, { accept: true, name: 'Olga Olvida', email: 'olga@olvida-e2e.com', password: 'primera-clave' });
    const ou = (await api('GET', '/api/admin')).users.find((x) => x.email === 'olga@olvida-e2e.com');
    const f1 = await post('api/public/forgot', { email: 'olga@olvida-e2e.com' }), f2 = await post('api/public/forgot', { email: 'nadie@olvida-e2e.com' });
    ok(f1.status === 200 && f1.body.mail === false && JSON.stringify(f1.body) === JSON.stringify(f2.body), 'pedir el link contesta lo mismo exista o no la cuenta (sin mails: se le avisa a quien administra)');
    ok((await post(`api/admin/users/${ou.id}/reset`, {}, up.sid)).status === 403, 'el link para elegir otra contraseña lo crea solo quien administra');
    const old = await api('POST', `/api/admin/users/${ou.id}/reset`), rs = await api('POST', `/api/admin/users/${ou.id}/reset`);
    ok(/^\/clave\/[\w-]{20,}$/.test(rs.path) && (await fetch(U + old.path.slice(1))).status === 404, 'quien administra crea el link, y el anterior deja de servir');
    const rp = await (await browser.newContext({ locale: 'es-AR' })).newPage(); rp.on('pageerror', (e) => errs.push('clave: ' + e.message)); await rp.goto(U + rs.path.slice(1)); await rp.waitForSelector('#pw');
    await rp.fill('#pw', 'segunda-clave'); await rp.fill('#pw2', 'no-es-igual'); await rp.click('button[type=submit]'); await idle();
    ok(/no son iguales/.test(await rp.textContent('#msg')) && /olga@olvida-e2e\.com/.test(await rp.textContent('main')), 'la página dice de qué cuenta es y pide la contraseña dos veces');
    await rp.fill('#pw2', 'segunda-clave'); await rp.click('button[type=submit]'); await rp.waitForURL(U); await idle();
    ok((await rp.evaluate(() => fetch('/api/me').then((r) => r.json()))).name === 'Olga Olvida', 'al guardarla entra a su Red');
    ok((await fetch(U + 'api/me', { headers: { cookie: up.sid } }).then((r) => r.json())).authed === false, 'las sesiones que tenía abiertas dejan de valer');
    ok((await post('api/login', { email: 'olga@olvida-e2e.com', password: 'primera-clave' })).status === 401 && (await post('api/login', { email: 'olga@olvida-e2e.com', password: 'segunda-clave' })).status === 200, 'entra con la contraseña nueva y ya no con la vieja');
    ok((await post('api/public/reset/' + rs.path.split('/')[2], { password: 'tercera-clave' })).status === 404, 'el link sirve una sola vez');
    await rp.context().close(); await api('DELETE', '/api/admin/users/' + ou.id);
    const lp = await (await browser.newContext({ locale: 'es-AR' })).newPage(); await lp.goto(U); await lp.waitForSelector('#flogin'); await lp.fill('#em', 'olga@olvida-e2e.com'); await lp.click('[data-act=forgot]'); await lp.waitForSelector('#fforgot');
    const pre = await lp.inputValue('#fem'); await lp.click('#fforgot button'); await lp.waitForSelector('#fforgot', { state: 'detached' });
    ok(pre === 'olga@olvida-e2e.com' && /quien administra/.test(await lp.textContent('.login')), 'desde la pantalla de entrada: "Olvidé mi contraseña" con el mail ya escrito');
    await lp.context().close();
  }
  await browser.close(); srv.kill(); mock.close();
  console.log(`\n${checks - fails.length}/${checks} ok`);
  if (fails.length) { console.log('Fallaron:\n- ' + fails.join('\n- ')); console.log(log.split('\n').slice(-20).join('\n')); process.exit(1); }
})();
