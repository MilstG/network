// Red — tu red de contactos para ser superconector
// Express + Postgres. El dueño entra con APP_PASSWORD; cada invitado tiene su cuenta y su red aparte.
// Aislamiento: la red del dueño vive en el esquema `public` y la de cada invitado en el suyo (`u<id>`).
// Todas las consultas pasan por `pool`, que elige el esquema según de quién es el pedido (AsyncLocalStorage),
// así ninguna consulta puede leer la red de otro por olvidarse un filtro.

const express = require('express');
const cookieParser = require('cookie-parser');
const crypto = require('crypto');
const { AsyncLocalStorage } = require('async_hooks');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const webpush = require('web-push');
const { Pool } = require('pg');
const webauthn = require('@simplewebauthn/server');
const nodemailer = require('nodemailer');
const lib = require('./lib');
const tools = require('./tools');
const zlib = require('zlib');
const makeAgents = require('./agents');
const makeIntegrations = require('./integrations');
const makePlatform = require('./platform');
const { core } = lib;

const PORT = process.env.PORT || 3000;
const APP_PASSWORD = process.env.APP_PASSWORD || '';
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || '';
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5-5';
const CLAUDE_EFFORT = process.env.CLAUDE_EFFORT ?? 'medium'; // low | medium | high | xhigh | max; vacío = no mandarlo
const ANTHROPIC_BASE_URL = process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com';
// Tipos que maneja el cliente. Internos (no se exponen ni se tocan por CRUD): setting, pushsub, session, apitoken, passkey, backup.
const KINDS = ['contact', 'relation', 'interaction', 'request', 'idea', 'intro', 'favor', 'inbox', 'task', 'trip', 'gathering', 'ext', 'goal', 'peer'];

if (!process.env.DATABASE_URL) { console.error('Falta DATABASE_URL (agregá Postgres en Railway).'); process.exit(1); }
if (!APP_PASSWORD) console.warn('ATENCIÓN: APP_PASSWORD no está definida; nadie va a poder entrar.');

const pg = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined,
});
// Candados entre procesos (varias instancias contra la misma base): conexiones aparte, así lo que corre con un candado
// puesto nunca espera una conexión que tiene tomada otro candado. Ver lib.makeLock.
const lockPg = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined, max: +process.env.LOCK_POOL || 25 });
const dbLock = lib.makeLock(lockPg);
// ---------- de quién es cada pedido ----------
// uid 0 = el dueño (esquema public); uid N = el invitado N (esquema uN).
const als = new AsyncLocalStorage();
// ---------- idioma ----------
// La interfaz está en español; quien entra con el sistema en otro idioma la ve en inglés (public/i18n.js y en.js).
// El navegador manda su idioma en la cookie red_lang; sin cookie vale Accept-Language.
const i18n = require('./public/i18n.js'); i18n.load('en', require('./public/en.js'));
const { tx } = i18n;
const langOf = (req) => (i18n.LANGS.includes(req.cookies?.red_lang) ? req.cookies.red_lang : i18n.fromHeader(req.get('accept-language')));
// Idioma de quien va a leer: el del pedido si viene de la app; si no (tareas de fondo, links públicos), el último que usó
const langNow = async () => als.getStore()?.lang || (await getSetting('lang').catch(() => null)) || 'es';
const AI_LANG = { en: '\n\nLANGUAGE: the user reads English. Write every piece of natural-language text you produce in English, including text values inside JSON. Keep JSON keys, enum values, ids and tool names exactly as specified. Messages meant to be sent to another person go in the language that person appears to use; if you cannot tell, use English.' };
const withLang = (system, lang) => (!AI_LANG[lang] || !system ? system : typeof system === 'string' ? system + AI_LANG[lang] : Array.isArray(system) ? [...system, { type: 'text', text: AI_LANG[lang].trim() }] : system);
const uidNow = () => als.getStore()?.uid || 0;
const isAdmin = () => uidNow() === 0;
const schemaOf = (uid) => (+uid ? 'u' + Math.trunc(+uid) : 'public');
const runAs = (uid, fn) => als.run({ uid: Math.trunc(+uid) || 0 }, fn);
// Estado en memoria que es de cada usuario (calendario, etiquetado en curso…)
const tstates = new Map();
const tstate = () => { const u = uidNow(); if (!tstates.has(u)) tstates.set(u, { calCache: { at: 0, events: [] }, calPolling: null, lastCal: 0, tagTimer: null, tagging: false }); return tstates.get(u); };
// Una conexión con el esquema del usuario ya elegido. Cada conexión recuerda el último que usó para no repetir el SET.
async function tclient() {
  const schema = schemaOf(uidNow()); const c = await pg.connect(); sealClient(c);
  if (c.__schema !== schema) {
    try { await c.query(`SET search_path TO ${schema}`); c.__schema = schema; } catch (e) { c.__schema = null; c.release(e); throw e; }
  }
  return c;
}
// Cifrado en la base (DATA_KEY): todo pasa por acá. Al escribir, los campos sensibles de cada objeto JSON salen
// cifrados; al leer, lo cifrado vuelve en claro. El resto del código nunca ve texto cifrado. Las filas de usuarios no
// se tocan: el mail de la cuenta se busca en SQL.
const sealer = lib.makeSealer(process.env.DATA_KEY);
// De qué tipo es el registro que se escribe: lo dice el SQL (kind='quest') o, si el tipo va como parámetro, ese parámetro
const kindOf = (sql, params) => { const m = /\bkind\s*=\s*'([a-z]+)'/i.exec(sql) || /VALUES\s*\(\s*'([a-z]+)'/i.exec(sql); return m ? m[1] : params.find((p) => typeof p === 'string' && lib.SEAL_KINDS.has(p)) || ''; };
const sealParams = (sql, params) => {
  if (!Array.isArray(params) || !/^\s*(INSERT|UPDATE)\b/i.test(sql) || /'user'/.test(sql)) return params;
  const kind = kindOf(sql, params); const optin = params.some((p) => typeof p === 'string' && /^\{optin,[ab]\}$/.test(p)); // un lado de una intro, escrito con jsonb_set
  return params.map((p) => (lib.isPlainObject(p) ? sealer.sealData(optin ? sealer.sealOptin(p) : p, kind) : p));
};
const openResult = (r) => { if (r && Array.isArray(r.rows)) for (const row of r.rows) for (const k in row) { const v = row[k]; if (typeof v === 'string' ? sealer.isSealed(v) : v && typeof v === 'object') row[k] = sealer.openDeep(v); } return r; };
function sealClient(c) {
  if (c.__raw) return; const raw = c.query.bind(c); c.__raw = raw; // __raw: sin cifrar ni abrir (para migrar y verificar la clave)
  if (sealer.on) c.query = (sql, params) => (typeof sql === 'string' ? raw(sql, sealParams(sql, params)).then(openResult) : raw(sql, params));
}
const pool = {
  async query(sql, params) { const c = await tclient(); try { return await c.query(sql, params); } finally { c.release(); } },
  connect: tclient,
};
// Lo que es de la instalación y no de una red (usuarios, invitaciones, sesiones, uso de IA) vive en public
const gq = (sql, params) => runAs(0, () => pool.query(sql, params));

async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS items (
      id SERIAL PRIMARY KEY,
      kind TEXT NOT NULL,
      data JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS items_kind ON items(kind);
    CREATE INDEX IF NOT EXISTS items_session_hash ON items((data->>'hash')) WHERE kind='session';
    CREATE UNIQUE INDEX IF NOT EXISTS items_user_email ON items((data->>'email')) WHERE kind='user';
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS items_kind_updated ON items(kind, updated_at)`);
  // Lo que se busca seguido por un dato de adentro: con quién fue cada encuentro, de quién es cada consulta entre agentes,
  // las respuestas de Claude guardadas, los tokens, el uso de IA por cuenta y lo compartido por cada uno
  await pool.query(`
    CREATE INDEX IF NOT EXISTS items_interaction_contacts ON items USING gin ((data->'contactIds')) WHERE kind='interaction';
    CREATE INDEX IF NOT EXISTS items_questlog_from ON items((data->>'from')) WHERE kind='questlog';
    CREATE INDEX IF NOT EXISTS items_questlog_to ON items((data->>'to')) WHERE kind='questlog';
    CREATE INDEX IF NOT EXISTS items_aicache_key ON items((data->>'key')) WHERE kind='aicache';
    CREATE INDEX IF NOT EXISTS items_token_hash ON items((data->>'hash')) WHERE kind IN ('apitoken','invite');
    CREATE INDEX IF NOT EXISTS items_owner ON items((data->>'owner')) WHERE kind IN ('tripshare','cred');
    CREATE INDEX IF NOT EXISTS items_import_key ON items((data->>'importKey')) WHERE kind='contact';
  `);
  // quien te presentó a alguien lo conoce: completar el vínculo para los contactos cargados antes de que esto fuera automático
  await pool.query(`
    INSERT INTO items(kind, data)
    SELECT DISTINCT 'relation', jsonb_build_object('a', LEAST(c.id, p.id), 'b', GREATEST(c.id, p.id), 'source', 'presentado')
    FROM items c JOIN items p ON p.kind = 'contact' AND c.data->>'introducedBy' = p.id::text
    WHERE c.kind = 'contact' AND c.id <> p.id AND NOT EXISTS (
      SELECT 1 FROM items r WHERE r.kind = 'relation' AND (
        (r.data->>'a' = c.id::text AND r.data->>'b' = p.id::text) OR (r.data->>'a' = p.id::text AND r.data->>'b' = c.id::text)))`);
}

// ---------- helpers DB ----------
const row = (r) => ({ id: r.id, ...r.data, createdAt: r.created_at, updatedAt: r.updated_at });
// Contactos borrados: quedan 30 días en la papelera (deletedAt) y no aparecen en ningún lado; después se borran de verdad.
const TRASH_DAYS = 30;
async function loadAll({ raw = false } = {}) {
  const { rows } = await pool.query(`SELECT * FROM items WHERE kind = ANY($1) ORDER BY id`, [KINDS]);
  const by = {}; KINDS.forEach((k) => (by[k] = []));
  rows.forEach((r) => by[r.kind].push(row(r)));
  if (raw) return by;
  const trash = by.contact.filter((c) => c.deletedAt);
  const out = lib.hideContacts(by, new Set(trash.map((c) => c.id)));
  out.trash = trash;
  return out;
}
// Lo que puede ver Claude: sin contactos privados y, si así lo elegiste, sin las notas de cada contacto
async function aiView(d) {
  const priv = new Set(d.contact.filter((c) => c.private).map((c) => c.id));
  const v = lib.hideContacts(d, priv);
  if (priv.size) {
    // el texto de un encuentro con un privado habla de él, y su pedido no es "del usuario": no van
    v.interaction = d.interaction.filter((i) => !(i.contactIds || []).some((x) => priv.has(+x)));
    v.request = d.request.filter((r) => !priv.has(+r.fromId)).map((r) => (priv.has(+r.resolvedBy) ? { ...r, resolvedBy: null } : r));
    v.inbox = [];
  }
  if ((await getSetting('aiNotes')) === false) { v.contact = v.contact.map((c) => ({ ...c, notes: '' })); v.intro = v.intro.map((i) => (i.note ? { ...i, note: '' } : i)); }
  return v;
}
const aiData = async () => aiView(await loadAll());
const PRIVATE_ERR = () => Object.assign(new Error('Este contacto es privado: no se comparte con Claude'), { status: 400 });
async function getSetting(key) {
  const { rows } = await pool.query(`SELECT data FROM items WHERE kind='setting' AND data->>'key'=$1 LIMIT 1`, [key]);
  return rows[0] ? rows[0].data.value : null;
}
// Varias opciones de una sola consulta (lo que no está guardado no aparece)
async function getSettings(keys) {
  const { rows } = await pool.query(`SELECT data FROM items WHERE kind='setting' AND data->>'key' = ANY($1) ORDER BY id`, [keys]);
  const out = {}; rows.forEach((r) => { if (!(r.data.key in out)) out[r.data.key] = r.data.value; }); return out;
}
async function setSetting(key, value) {
  const r = await pool.query(`UPDATE items SET data=$2, updated_at=now() WHERE kind='setting' AND data->>'key'=$1`, [key, { key, value }]);
  if (!r.rowCount) await pool.query(`INSERT INTO items(kind,data) VALUES ('setting',$1)`, [{ key, value }]);
}
async function insert(kind, data) {
  const { rows } = await pool.query('INSERT INTO items(kind, data) VALUES ($1,$2) RETURNING *', [kind, data]);
  return row(rows[0]);
}

const app = express();
app.set('trust proxy', 1); // Railway: un proxy delante; req.ip sale de X-Forwarded-For
// Cuerpos JSON: chicos para lo público, grandes solo para restaurar y mails con adjuntos
// entre instalaciones: se guardan los bytes tal como llegaron, que es lo que va firmado
const jsonFed = express.json({ limit: '100kb', verify: (req, res, buf) => { req.rawBody = buf; } });
const jsonTiny = express.json({ limit: '100kb' }), jsonCapture = express.json({ limit: '2mb' }), jsonSmall = express.json({ limit: '6mb' }), jsonBig = express.json({ limit: '60mb' });
const PUBLIC_RE = /^\/api\/(public\/|fed\/|passkey\/(available|login)|login)/; // el atajo (con token) puede mandar chats largos
const rawSigned = express.raw({ type: () => true, limit: '200kb' }); // Discord, Slack y Stripe firman el cuerpo tal cual llega: hay que verificarlo sin interpretar
const RAW_SIGNED_PATHS = new Set(['/api/public/discord/interactions', '/api/public/slack/commands', '/api/public/slack/interactions', '/api/public/stripe/webhook']);
app.use((req, res, next) => (RAW_SIGNED_PATHS.has(req.path) ? rawSigned : req.path === '/api/restore' || req.path === '/api/hook/email' ? jsonBig : req.path === '/api/hook/capture' ? jsonCapture : req.path.startsWith('/api/fed/') ? jsonFed : PUBLIC_RE.test(req.path) ? jsonTiny : jsonSmall)(req, res, next));
app.use(cookieParser());
// Respuestas comprimidas: la app son ~1 MB de texto y los datos de una red grande, varios MB de JSON
app.use(require('compression')());
// ---------- encabezados de seguridad ----------
// La app arma la pantalla con texto de muchas fuentes (otras personas, archivos importados, Claude). Si alguna vez algo
// se escapara mal, esta política hace que el navegador no ejecute nada que no sea de la app: solo scripts propios y los
// pocos que van escritos dentro de las páginas (por su huella). Nada de afuera, salvo las tipografías.
const CSP = (() => {
  const dir = path.join(__dirname, 'public'); const hashes = new Set();
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.html'))) for (const m of fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) hashes.add(`'sha256-${crypto.createHash('sha256').update(m[1], 'utf8').digest('base64')}'`);
  return ["default-src 'self'", `script-src 'self' ${[...hashes].join(' ')}`, "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", "font-src 'self' data: https://fonts.gstatic.com", "img-src 'self' data: blob: https:", "connect-src 'self'", "worker-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"].join('; ');
})();
app.use((req, res, next) => {
  res.set('content-security-policy', CSP).set('x-content-type-options', 'nosniff').set('x-frame-options', 'DENY').set('referrer-policy', 'no-referrer');
  if (req.secure) res.set('strict-transport-security', 'max-age=15552000');
  next();
});
// Idioma del pedido, y los errores en ese idioma
app.use((req, res, next) => {
  req.lang = langOf(req); req.__ = i18n.to(req.lang);
  if (req.lang !== 'es') { const json = res.json.bind(res); res.json = (o) => json(o && typeof o.error === 'string' ? { ...o, error: req.__(o.error) } : o); }
  next();
});

// ---------- auth ----------
// Sesiones: token al azar en la cookie `sid`; en la base solo guardamos su SHA-256 (kind='session').
const SESSION_DAYS = 180;
const SESSION_MS = 1000 * 60 * 60 * 24 * SESSION_DAYS;
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
function safeEq(a, b) { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); }
// Devuelve de quién es la sesión ({ uid }) o null. Las sesiones de antes (sin uid) son del dueño.
async function authed(req) {
  const sid = req.cookies.sid;
  if (typeof sid !== 'string' || !/^[0-9a-f]{64}$/.test(sid)) return null;
  const { rows } = await gq(
    `SELECT data FROM items WHERE kind='session' AND data->>'hash'=$1 AND created_at > now() - make_interval(days => $2) LIMIT 1`,
    [sha256(sid), SESSION_DAYS]);
  if (!rows[0]) return null;
  const uid = +rows[0].data.uid || 0;
  if (!uid) return APP_PASSWORD ? { uid: 0 } : null;
  const u = await userById(uid); if (!u || u.status !== 'active') return null;
  return { uid, user: u };
}
const cookieOpts = (req) => ({ httpOnly: true, sameSite: 'lax', secure: req.secure });

// Límite de intentos de login fallidos por IP (en memoria; alcanza con una sola réplica).
const LOGIN_MAX_FAILS = 5;
const LOGIN_WINDOW_MS = 15 * 60e3;
const loginFails = new Map(); // ip -> { count, first }
const LOGIN_ACCT_FAILS = 20;
function loginBlocked(ip, max = LOGIN_MAX_FAILS) {
  const f = loginFails.get(ip);
  if (f && Date.now() - f.first > LOGIN_WINDOW_MS) { loginFails.delete(ip); return false; }
  return !!f && f.count >= max;
}
function loginFailed(ip) {
  const f = loginFails.get(ip);
  if (!f || Date.now() - f.first > LOGIN_WINDOW_MS) loginFails.set(ip, { count: 1, first: Date.now() });
  else f.count++;
}
setInterval(() => { const now = Date.now(); for (const [ip, f] of loginFails) if (now - f.first > LOGIN_WINDOW_MS) loginFails.delete(ip); }, LOGIN_WINDOW_MS).unref();

async function startSession(req, res, uid = 0) {
  const sid = crypto.randomBytes(32).toString('hex');
  await gq(`INSERT INTO items(kind,data) VALUES ('session',$1)`, [{ hash: sha256(sid), uid: +uid || 0, createdAt: new Date().toISOString() }]);
  gq(`DELETE FROM items WHERE kind='session' AND created_at <= now() - make_interval(days => $1)`, [SESSION_DAYS]).catch((e) => console.error('limpiar sesiones', e.message));
  res.cookie('sid', sid, { ...cookieOpts(req), maxAge: SESSION_MS });
}
app.post('/api/login', async (req, res, next) => {
  try {
    const ip = req.ip || 'unknown';
    const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 200), pw = String(req.body?.password || '');
    const acct = 'cuenta:' + (email || 'admin'); // por cuenta: 20 fallos en 15 minutos, vengan de donde vengan
    if (loginBlocked(ip) || loginBlocked(acct, LOGIN_ACCT_FAILS)) return res.status(429).json({ error: 'Demasiados intentos, probá en unos minutos' });
    let uid = 0;
    if (email) { // invitado: mail y contraseña
      const u = await userByEmail(email);
      if (!u) await scrypt(pw, 'sin-cuenta'); // que tarde lo mismo exista o no la cuenta
      const good = !!u && (await checkPassword(pw, u)); // el aviso de pausa, solo a quien puso bien su contraseña
      if (!good || u.status !== 'active') { loginFailed(ip); loginFailed(acct); return res.status(401).json({ error: good ? 'Tu acceso está en pausa. Hablá con quien te invitó.' : 'Mail o contraseña incorrectos' }); }
      uid = u.id;
    } else if (!APP_PASSWORD || !safeEq(pw, APP_PASSWORD)) {
      loginFailed(ip); loginFailed(acct);
      return res.status(401).json({ error: 'Contraseña incorrecta' });
    }
    loginFails.delete(ip); loginFails.delete(acct);
    await startSession(req, res, uid);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
app.post('/api/logout', async (req, res, next) => {
  try {
    const sid = req.cookies.sid;
    if (typeof sid === 'string' && sid) await gq(`DELETE FROM items WHERE kind='session' AND data->>'hash'=$1`, [sha256(sid)]);
    res.clearCookie('sid', cookieOpts(req));
    res.json({ ok: true });
  } catch (e) { next(e); }
});
// welcome: quien se acaba de sumar a una instalación con PRO arranca por "¿A quién necesitás llegar?" (una vez, en sus
// primeras dos semanas; quien administra no)
const welcomeFor = (u, pro) => !!u && pro && !u.welcomed && Date.now() - (Date.parse(u.acceptedAt) || 0) < 14 * 864e5;
app.get('/api/me', async (req, res, next) => { try { const a = await authed(req); const pro = !!a && (await proEnabled()); res.json({ authed: !!a, ai: !!ANTHROPIC_API_KEY, admin: !!a && !a.uid, uid: a ? a.uid : null, name: a?.user?.name || '', pro, vigAsk: !!a?.user && a.user.vig == null, welcome: welcomeFor(a?.user, pro), community: a?.user?.community ? a.user.communityName || true : false, hosted: !!a?.user?.hosted }); } catch (e) { next(e); } });
app.post('/api/me/welcomed', async (req, res, next) => { try { const a = await authed(req); if (!a) return res.status(401).json({ error: 'Entrá de nuevo' }); if (a.uid) await gq(`UPDATE items SET data = data || jsonb_build_object('welcomed', $2::text) WHERE id=$1 AND kind='user'`, [a.uid, new Date().toISOString()]); res.json({ ok: true }); } catch (e) { next(e); } });

// ---------- compartir desde otras apps (PWA share target) ----------
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 3 } });
app.post('/share-target', upload.any(), async (req, res, next) => {
  try {
    const who = await authed(req); if (!who) return res.redirect(303, '/');
    let text = [req.body.title, req.body.text, req.body.url].filter(Boolean).join('\n');
    (req.files || []).forEach((f) => { if (/text|plain|octet/.test(f.mimetype) || /\.txt$/i.test(f.originalname)) text += '\n' + f.buffer.toString('utf8'); });
    text = text.trim();
    if (text.length > 15000) text = '…' + text.slice(-15000); // chats exportados: lo más reciente
    if (!text) return res.redirect(303, '/');
    const it = await runAs(who.uid, () => insert('inbox', { type: 'share', text, date: localDate() }));
    res.redirect(303, '/#/bandeja/' + it.id);
  } catch (e) { next(e); }
});

// ---------- tokens para atajos (Siri, mail reenviado) ----------
// Se crean en Resumen → Atajos; en la base solo queda su SHA-256.
async function tokenOk(tok) {
  if (typeof tok !== 'string' || !/^red_[0-9a-f]{40}$/.test(tok)) return false;
  const { rows } = await pool.query(`SELECT id FROM items WHERE kind='apitoken' AND data->>'hash'=$1 LIMIT 1`, [sha256(tok)]);
  if (!rows[0]) return false;
  pool.query(`UPDATE items SET data = data || jsonb_build_object('lastUsed', $2::text) WHERE id=$1`, [rows[0].id, new Date().toISOString()]).catch(() => {});
  return true;
}
// Lo que llega sin sesión (atajos con token, links públicos) puede ser de cualquiera de las redes: se busca de quién es
// y el pedido sigue como esa persona. Si no es de nadie, sigue como el dueño y la ruta responde su error de siempre.
async function tenantIds() { const { rows } = await gq(`SELECT id FROM items WHERE kind='user' AND data->>'status'='active' ORDER BY id`); return [0, ...rows.map((r) => r.id)]; }
async function findTenant(check) {
  for (const uid of await tenantIds()) { try { if (await runAs(uid, check)) return uid; } catch (e) { console.error('buscar red', uid, e.message); } }
  return null;
}
const asTenant = (check, handler) => async (req, res, next) => {
  try { if (limited(req, 'tenant', 1200, 3600e3)) return res.status(429).json({ error: 'Demasiados pedidos' }); // buscar de quién es un token recorre todas las redes: primero el tope
    const uid = await findTenant(() => check(req)); return runAs(uid || 0, () => handler(req, res, next)); } catch (e) { next(e); }
};
const byApiToken = async (req) => { const tok = bearer(req); if (typeof tok !== 'string' || !/^red_[0-9a-f]{40}$/.test(tok)) return false; return (await pool.query(`SELECT 1 FROM items WHERE kind='apitoken' AND data->>'hash'=$1 LIMIT 1`, [sha256(tok)])).rows.length > 0; };
const byOptin = async (req) => !!(await optinByToken(req.params.token));
const byRequestLink = async (req) => { const l = await requestLink(); return !!(l && l.enabled && safeEq(req.params.token, l.token)); };
const bearer = (req) => (String(req.headers.authorization || '').match(/^Bearer\s+(\S+)/i) || [])[1] || req.query.token;
// Límite simple por IP para lo público (atajos, link de pedidos)
const hits = new Map();
function limited(req, key, max, ms) { const k = key + '|' + (req.ip || '?'); const now = Date.now(); const h = (hits.get(k) || []).filter((t) => now - t < ms); if (h.length <= max) h.push(now); hits.set(k, h); return h.length > max; }
setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (!h.some((t) => now - t < 3600e3)) hits.delete(k); }, 600e3).unref();

// Atajo de Siri / cualquier app: POST /api/hook/capture  (Authorization: Bearer red_…)  {"text": "…"} o texto plano
app.post('/api/hook/capture', express.text({ type: 'text/*', limit: '2mb' }), asTenant(byApiToken, async (req, res, next) => {
  try {
    if (limited(req, 'capture', 60, 3600e3)) return res.status(429).json({ error: 'Demasiados pedidos' });
    if (!(await tokenOk(bearer(req)))) return res.status(401).json({ error: 'Token inválido' });
    let text = String(typeof req.body === 'string' ? req.body : req.body?.text || '').trim();
    if (text.length > 15000) text = '…' + text.slice(-15000); // chats exportados: lo más reciente
    if (!text) return res.status(400).json({ error: 'Texto vacío' });
    const it = await insert('inbox', { type: 'share', source: 'atajo', text, date: localDate() });
    res.json({ ok: true, id: it.id, message: 'Anotado en Red' });
  } catch (e) { next(e); }
}));
// Discord, Slack y Stripe: públicas, firmadas criptográficamente. Ver integrations.js y platform.js
app.post('/api/public/discord/interactions', (req, res) => (integrations ? integrations.discordHandler(req, res) : res.status(503).json({ error: 'Todavía no' })));
app.post('/api/public/slack/commands', (req, res) => (integrations ? integrations.slackCommandHandler(req, res) : res.status(503).json({ error: 'Todavía no' })));
app.post('/api/public/slack/interactions', (req, res) => (integrations ? integrations.slackInteractionHandler(req, res) : res.status(503).json({ error: 'Todavía no' })));
app.post('/api/public/stripe/webhook', (req, res) => (platform ? platform.stripeWebhookHandler(req, res) : res.status(503).json({ error: 'Todavía no' })));
app.get('/api/public/brand', (req, res, next) => (platform ? platform.brandHandler(req, res, next) : res.json(makePlatform.DEFAULT_BRAND)));
app.get('/wpp/v1.jsonld', (req, res) => res.type('application/ld+json').sendFile(path.join(__dirname, 'wpp', 'context-v1.jsonld')));
app.get(['/comunidades', '/communities'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'comunidades.html')));
// Mail reenviado (Postmark / SendGrid / Mailgun / genérico): POST /api/hook/email?token=red_…
// los adjuntos no se guardan: solo interesa el texto (sin tope de cantidad, para no rechazar mails con muchos archivos)
const discard = { _handleFile(req, file, cb) { file.stream.on('end', () => cb(null, { size: 0 })).on('error', cb).resume(); }, _removeFile(req, file, cb) { cb(null); } };
const uploadMail = multer({ storage: discard, limits: { files: 100, fileSize: 40 * 1024 * 1024, fieldSize: 10 * 1024 * 1024, fields: 60, parts: 200 } }); // sin tope de campos, un solo pedido podía ocupar toda la memoria
app.post('/api/hook/email', uploadMail.any(), express.urlencoded({ extended: false, limit: '10mb' }), asTenant(byApiToken, async (req, res, next) => {
  try {
    if (limited(req, 'email', 120, 3600e3)) return res.status(429).json({ error: 'Demasiados pedidos' });
    if (!(await tokenOk(bearer(req)))) return res.status(401).json({ error: 'Token inválido' });
    // copia oculta de un mail tuyo a un contacto: queda anotado que hablaron, sin pasar por la bandeja
    const mine = [...((await getSetting('myEmails')) || []), isAdmin() ? process.env.BACKUP_EMAIL : ''].filter(Boolean);
    const bcc = lib.bccLog(req.body || {}, mine, (await loadAll()).contact);
    if (bcc) { const it = await insert('interaction', { date: localDate(), contactIds: bcc.contactIds, summary: bcc.subject ? `Mail: ${bcc.subject}` : 'Mail', source: 'mail' }); return res.json({ ok: true, logged: it.id }); }
    const text = lib.emailToText(req.body || {});
    if (!text.trim()) return res.json({ ok: true, skipped: true });
    // quiénes estaban en el mail: los que son contactos quedan anotados (sirve para "¿se conocen?")
    const people = lib.emailPeople(req.body || {}); const { contact: cs } = await loadAll();
    const contactIds = [...new Set(people.map((p) => cs.find((c) => core.emailsOf(c).includes(p.email))?.id).filter(Boolean))];
    const it = await insert('inbox', { type: 'share', source: 'mail', text, date: localDate(), contactIds, people: people.map((p) => p.name || p.email).slice(0, 15) });
    pushAll({ title: tx('Mail en la bandeja'), body: text.split('\n').slice(0, 2).join(' · ').slice(0, 140), url: '/#/bandeja/' + it.id }).catch(() => {});
    res.json({ ok: true, id: it.id });
  } catch (e) { next(e); }
}));

// ---------- link público para que te pidan una intro ----------
async function requestLink() { return (await getSetting('requestLink')) || null; }
async function optinByToken(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{16,40}$/.test(token)) return null;
  // por la huella del link (así se guarda cuando la base va cifrada) o, para los que quedaron en claro, por el link mismo
  const { rows } = await pool.query(`SELECT id, data FROM items WHERE kind='intro' AND (data->'optin'->'a'->>'th' = $2 OR data->'optin'->'b'->>'th' = $2 OR data->'optin'->'a'->>'token' = $1 OR data->'optin'->'b'->>'token' = $1)`, [token, lib.tokenHash(token)]);
  if (!rows[0]) return null; const d = rows[0].data; const side = d.optin.a?.token === token ? 'a' : 'b';
  if (Date.now() - Date.parse(d.optin[side].createdAt || 0) > 45 * 864e5) return null; // los links duran 45 días
  return { id: rows[0].id, d, side, other: side === 'a' ? 'b' : 'a' };
}
app.get('/si/:token', asTenant(byOptin, async (req, res, next) => { try { if (!(await optinByToken(req.params.token))) return res.status(404).send(req.__('Este link ya no existe.')); res.sendFile(path.join(__dirname, 'public', 'si.html')); } catch (e) { next(e); } }));
app.get('/api/public/optin/:token', asTenant(byOptin, async (req, res, next) => {
  try {
    const o = await optinByToken(req.params.token); if (!o) return res.status(404).json({ error: 'Este link ya no existe' });
    const { rows } = await pool.query(`SELECT id, data FROM items WHERE kind='contact' AND id = ANY($1)`, [[+o.d[o.side], +o.d[o.other]]]);
    const me = rows.find((r) => r.id === +o.d[o.side])?.data, ot = rows.find((r) => r.id === +o.d[o.other])?.data;
    if (!me || !ot) return res.status(404).json({ error: 'Este link ya no existe' });
    const r0 = (ot.rubros || []).find((r) => r && r.name);
    // solo lo justo: nombre, a qué se dedica, dónde está y el motivo que escribiste
    res.json({ from: (await getSetting('myName')) || '', you: String(me.name || '').split(/\s+/)[0], other: { name: ot.name, what: r0 ? [r0.role, r0.name].filter(Boolean).join(' · ') : '', place: core.placeOf(ot) }, why: o.d.quest ? makeAgents.introWhy(o.d.optin[o.side].why, req.__) : o.d.optin[o.side].why || '', answer: o.d.optin[o.side].answer || null, open: ['consultando', 'propuesta'].includes(o.d.status) || !o.d.status,
      // PRO: la presentación llegó por la red de agentes. Se le explica, puede pedir que no lo propongan más y, una vez hecha, contar cómo le fue
      agents: !!o.d.quest, done: ['hecha', 'dio_fruto'].includes(o.d.status), outcome: o.d.optin[o.side].outcome || null,
      // a quien presentan por la red de agentes se le ofrece tener su propio agente, en la comunidad (si hay una con lugar)
      join: o.d.quest && !(me.joined) ? (await liveCommunity(uidNow()))?.name || '' : '',
      // la persona presentada también participó: si la presentación dio fruto, tiene su copia del recibo
      receipt: o.d.quest && o.side === 'b' ? await agents.receiptFor(o.d.quest.q, o.d.quest.o) : '',
      // y puede firmarlo con su propia clave (la que creó su navegador al decir que sí), si todavía no lo hizo
      sign: !!o.d.quest && o.side === 'b' && o.d.optin[o.side].outcome === 'si' && (await agents.ownSigDue(o.d.quest.q, o.d.quest.o)) });
  } catch (e) { next(e); }
}));
app.get('/api/public/optin/:token/card', asTenant(byOptin, (req, res, next) => (platform ? platform.introCardHandler(req, res, next) : res.status(503).json({ error: 'Todavía no' }))));
app.post('/api/public/optin/:token', asTenant(byOptin, async (req, res, next) => {
  try {
    if (limited(req, 'optin', 30, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' });
    const o = await optinByToken(req.params.token); if (!o) return res.status(404).json({ error: 'Este link ya no existe' });
    if (req.body?.never) {
      await pool.query(`UPDATE items SET data = data || '{"noOffer": true, "noOfferBy": "lo pidió desde un link"}'::jsonb, updated_at = now() WHERE id=$1 AND kind='contact'`, [+o.d[o.side]]);
      // vale para todas las redes de esta instalación que la tienen con el mismo teléfono o mail, como /no-ofrecer
      const me = (await pool.query(`SELECT data FROM items WHERE id=$1 AND kind='contact'`, [+o.d[o.side]])).rows[0]?.data;
      if (me) await runAs(0, () => agents.optoutAdd(agents.keysOfContact(me), 'link')).catch((e) => console.error('no me propongan', e.message)); // para los que se carguen después y para las instalaciones vinculadas
      if (me) await eachClaimMatch(claimHashes(me), { uid: uidNow(), id: +o.d[o.side] }, async (r) => { if (!r.data.noOffer) await pool.query(`UPDATE items SET data = data || '{"noOffer": true, "noOfferBy": "pedido propio"}'::jsonb, updated_at = now() WHERE id=$1 AND kind='contact'`, [r.id]); });
    }
    if (req.body?.countersign != null) { // la persona presentada firma el recibo con su propia clave: solo si dijo que le sirvió
      if (!o.d.quest || o.side !== 'b' || o.d.optin[o.side].outcome !== 'si') return res.status(409).json({ error: 'Esta presentación todavía no tiene recibo' });
      return res.json(await agents.countersignOwn(o.d.quest.q, o.d.quest.o, String(req.body.countersign)));
    }
    if (['si', 'no'].includes(req.body?.outcome)) { // ¿le sirvió la presentación? (una vez hecha)
      if (!['hecha', 'dio_fruto'].includes(o.d.status)) return res.status(409).json({ error: 'Esta presentación todavía no se hizo' });
      await pool.query(`UPDATE items SET data = jsonb_set(data, $2::text[], $3::jsonb), updated_at = now() WHERE id=$1`, [o.id, `{optin,${o.side}}`, { ...o.d.optin[o.side], outcome: req.body.outcome, outcomeAt: new Date().toISOString() }]);
      if (o.d.quest) agents.touchQuest(o.d.quest.q);
      if (!o.d.optin[o.side].outcome) { // te avisa una vez: así podés cerrar la intro con lo que contó
        const nm = (await pool.query(`SELECT data->>'name' AS name FROM items WHERE kind='contact' AND id=$1`, [+o.d[o.side]])).rows[0]?.name || '';
        pushAll({ title: req.body.outcome === 'si' ? tx('A {0} le sirvió la intro', String(nm).split(/\s+/)[0]) : tx('A {0} no le sirvió la intro', String(nm).split(/\s+/)[0]), body: tx('Lo contó desde su link.'), url: '/#/conectar', tag: 'outcome-' + o.id , mail: true }).catch(() => {});
      }
      return res.json({ ok: true });
    }
    const answer = req.body?.answer === 'si' ? 'si' : req.body?.answer === 'no' ? 'no' : null; if (!answer) return res.status(req.body?.never ? 200 : 400).json(req.body?.never ? { ok: true } : { error: 'Elegí sí o no' });
    if (o.d.status && !['consultando', 'propuesta'].includes(o.d.status)) return res.status(409).json({ error: 'Esta intro ya está cerrada' });
    const note = String(req.body?.note || '').trim().slice(0, 500);
    const s = o.side; const today = localDate();
    const patch = { [s + 'Ok']: answer === 'si', [s + 'Asked']: true, [s + 'AskedAt']: o.d[s + 'AskedAt'] || today };
    // por la red de agentes: al decir que sí, su navegador crea una clave que solo tiene ella y manda la parte pública.
    // Con esa va a poder firmar el recibo, si la presentación da fruto.
    const ownKey = o.d.quest && s === 'b' && answer === 'si' && /^[A-Za-z0-9_-]{43}$/.test(String(req.body?.key || '')) ? { key: String(req.body.key) } : {};
    const entry = { ...o.d.optin[s], answer, note, answeredAt: new Date().toISOString(), ...ownKey };
    const { rows } = await pool.query(`UPDATE items SET data = jsonb_set(data || $2::jsonb, $3::text[], $4::jsonb), updated_at = now() WHERE id=$1 RETURNING data`, [o.id, patch, `{optin,${s}}`, entry]);
    const d = rows[0].data;
    const { rows: cs } = await pool.query(`SELECT id, data->>'name' AS name FROM items WHERE kind='contact' AND id = ANY($1)`, [[+d.a, +d.b]]); const nm = Object.fromEntries(cs.map((r) => [r.id, r.name]));
    const who = nm[+d[s]] || 'Alguien', with_ = nm[+d[o.other]] || 'la otra persona';
    const both = d.aOk === true && d.bOk === true;
    if (d.quest) agents.touchQuest(d.quest.q);
    pushAll({ title: both ? tx('¡Los dos dijeron que sí!') : answer === 'si' ? tx('{0} dijo que sí', who) : tx('{0} prefiere no', who), body: both ? tx('Ya podés presentar a {0} y {1}.', nm[+d.a] || '', nm[+d.b] || '') : tx('A conocer a {0}.{1}', with_, note ? ' "' + note.slice(0, 100) + '"' : ''), url: '/#/conectar', tag: 'optin-' + o.id , mail: true }).catch(() => {});
    res.json({ ok: true });
  } catch (e) { next(e); }
}));
// ---------- link público: "¿a quién me podrías presentar?" (mismo link activado que /pedir) ----------
// Solo se guarda qué hace cada persona y qué es de quien la cuenta: nada de teléfonos ni mails de terceros.
app.get('/conocidos/:token', asTenant(byRequestLink, async (req, res, next) => {
  try { const l = await requestLink(); if (!l || !l.enabled || !safeEq(req.params.token, l.token)) return res.status(404).send(req.__('Este link no existe o fue desactivado.')); res.sendFile(path.join(__dirname, 'public', 'conocidos.html')); } catch (e) { next(e); }
}));
app.post('/api/public/ext/:token', asTenant(byRequestLink, async (req, res, next) => {
  try {
    if (limited(req, 'conocidos', 6, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' });
    const l = await requestLink(); if (!l || !l.enabled || !safeEq(req.params.token, l.token)) return res.status(404).json({ error: 'Link inválido' });
    const b = req.body || {}; if (b.website) return res.json({ ok: true });
    const name = String(b.name || '').trim().slice(0, 120), contact = String(b.contact || '').trim().slice(0, 160);
    const strip = (v, n) => String(v || '').slice(0, 2000).replace(/\+?\d[\d\s().-]{6,}\d/g, '').replace(/\S+@\S+/g, '').trim().slice(0, n); // sin teléfonos ni mails de terceros
    const people = (Array.isArray(b.people) ? b.people : []).slice(0, 8).map((x) => ({ name: strip(x?.name, 80), role: strip(x?.role, 160), relation: strip(x?.relation, 80), city: strip(x?.city, 80) })).filter((x) => x.role);
    if (!name || !people.length) return res.status(400).json({ error: 'Completá tu nombre y al menos a qué se dedica una persona' });
    const { contact: cs } = await loadAll(); const cd = core.digits(contact); const ce = contact.toLowerCase();
    const match = cs.find((c) => (cd.length >= 8 && core.phonesOf(c).some((p) => p.slice(-8) === cd.slice(-8))) || (ce.includes('@') && core.emailsOf(c).includes(ce)));
    for (const x of people) await insert('ext', { ...x, rubro: '', via: match ? match.id : null, viaName: match ? '' : name, status: 'nuevo', source: 'link', date: localDate() });
    pushAll({ title: tx('{0} te contó a quién conoce', name), body: people.map((x) => x.role).join(' · ').slice(0, 140), url: '/#/hoy', mail: true }).catch(() => {});
    res.json({ ok: true });
  } catch (e) { next(e); }
}));
app.get('/pedir/:token', asTenant(byRequestLink, async (req, res, next) => {
  try { const l = await requestLink(); if (!l || !l.enabled || !safeEq(req.params.token, l.token)) return res.status(404).send(req.__('Este link no existe o fue desactivado.')); res.sendFile(path.join(__dirname, 'public', 'pedir.html')); } catch (e) { next(e); }
}));
app.post('/api/public/request/:token', asTenant(byRequestLink, async (req, res, next) => {
  try {
    if (limited(req, 'pedir', 8, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' });
    const l = await requestLink(); if (!l || !l.enabled || !safeEq(req.params.token, l.token)) return res.status(404).json({ error: 'Link inválido' });
    const b = req.body || {};
    if (b.website) return res.json({ ok: true }); // trampa para bots
    const name = String(b.name || '').trim().slice(0, 120), contact = String(b.contact || '').trim().slice(0, 160), need = String(b.need || '').trim().slice(0, 1000), target = String(b.target || '').trim().slice(0, 300);
    if (!name || !need) return res.status(400).json({ error: 'Completá tu nombre y qué necesitás' });
    const { contact: cs } = await loadAll(); const cd = core.digits(contact); const ce = contact.toLowerCase();
    // solo por teléfono o mail: el nombre solo no alcanza (dos personas pueden llamarse igual)
    const match = cs.find((c) => (cd.length >= 8 && core.phonesOf(c).some((p) => p.slice(-8) === cd.slice(-8))) || (ce.includes('@') && core.emailsOf(c).includes(ce)));
    await insert('request', { fromId: match ? match.id : null, fromName: match ? '' : name, fromContact: contact, need: target ? `${need} (quiere llegar a: ${target})` : need, status: 'abierto', date: localDate(), source: 'link' });
    pushAll({ title: tx('Pedido de {0}', name), body: need.slice(0, 140), url: '/#/conectar', mail: true }).catch(() => {});
    res.json({ ok: true });
  } catch (e) { next(e); }
}));

// ---------- tu QR: quien te conoce en persona te deja sus datos ----------
// Un link propio (aparte del de pedidos: se muestra en persona y se puede cortar sin tocar el otro). Lo que llega se
// guarda como contacto nuevo; si ya lo tenías (mismo teléfono o mail), lo que contó queda para que digas si lo usás, como
// con su ficha: cualquiera que sepa un teléfono podría hacerse pasar por esa persona.
async function meetLink() { return (await getSetting('meetLink')) || null; }
const byMeetLink = async (req) => { const l = await meetLink(); return !!(l && l.enabled && safeEq(req.params.token, l.token)); };
const MEET_DAY_MAX = 80; // contactos por día que puede crear el QR de una red (lo frena si alguien lo publica)
// El evento del QR: solo si es de esa red y es de hoy, ayer o mañana (no deja anotar gente en eventos viejos)
async function meetEvent(id) {
  if (!/^\d{1,12}$/.test(String(id || ''))) return null;
  const { rows } = await pool.query(`SELECT id, data FROM items WHERE kind='gathering' AND id=$1`, [+id]); const e = rows[0]; if (!e || !e.data.date) return null;
  return Math.abs(daysSince(e.data.date)) <= 1 ? { id: e.id, ...e.data } : null;
}
app.get('/conoceme/:token', asTenant(byMeetLink, async (req, res, next) => {
  try { if (!(await byMeetLink(req))) return res.status(404).send(req.__('Este link no existe o fue desactivado.')); res.sendFile(path.join(__dirname, 'public', 'conoceme.html')); } catch (e) { next(e); }
}));
app.get('/api/public/meet/:token', asTenant(byMeetLink, async (req, res, next) => {
  try {
    if (!(await byMeetLink(req))) return res.status(404).json({ error: 'Link inválido' });
    const ev = await meetEvent(req.query.e);
    res.json({ from: (await getSetting('myName')) || '', event: ev ? ev.title || '' : '' });
  } catch (e) { next(e); }
}));
app.post('/api/public/meet/:token', asTenant(byMeetLink, async (req, res, next) => {
  try {
    if (limited(req, 'meet', 10, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' });
    if (!(await byMeetLink(req))) return res.status(404).json({ error: 'Link inválido' });
    const b = req.body || {}; if (b.website) return res.json({ ok: true }); // trampa para bots
    const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    const phone = String(b.phone || '').trim().slice(0, 40), email = String(b.email || '').trim().toLowerCase().slice(0, 160);
    const linkedin = String(b.linkedin || '').trim().slice(0, 200);
    if (!name) return res.status(400).json({ error: 'Completá tu nombre' });
    const pd = core.digits(phone); const mailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);
    if (pd.length < 6 && !mailOk) return res.status(400).json({ error: 'Dejá un teléfono o un mail para que te pueda escribir' });
    const today = localDate();
    const { rows: nToday } = await pool.query(`SELECT count(*)::int AS n FROM items WHERE kind='contact' AND data->>'source'='qr' AND data->>'metAt'=$1`, [today]);
    if (nToday[0].n >= MEET_DAY_MAX) return res.status(429).json({ error: 'Probá de nuevo en un rato' });
    const profile = lib.cleanSelf(b); const at = new Date().toISOString();
    const ev = await meetEvent(b.e); const tr = i18n.to(await langNow()); // lo que queda guardado, en el idioma de quien tiene la red
    const { contact: cs } = await loadAll();
    // ya lo tenías: por teléfono (los últimos 10 dígitos, como con la ficha) o por mail. El nombre solo no alcanza.
    const match = cs.find((c) => (pd.length >= 10 && core.phonesOf(c).some((p) => p.length >= 10 && p.slice(-10) === pd.slice(-10))) || (mailOk && core.emailsOf(c).includes(email)));
    let id;
    if (match) {
      id = match.id;
      const { rows } = await pool.query(`SELECT id, data FROM items WHERE id=$1 AND kind='contact'`, [id]);
      if (rows[0] && (profile.canHelp || profile.seeks || profile.role || profile.company || profile.city)) await offerSelfTo(rows[0], profile, at);
    } else {
      const methods = [...(pd.length >= 6 ? [{ type: 'whatsapp', value: phone }] : []), ...(mailOk ? [{ type: 'email', value: email }] : []), ...(/linkedin\.com\//i.test(linkedin) ? [{ type: 'linkedin', value: linkedin }] : [])];
      const base = { name, rubros: [], methods, ...core.legacyFields(methods), closeness: 2, metAt: today, source: 'qr', notes: ev ? tr('Lo conocí en {0}.', ev.title || '') : '', tags: [], canHelp: '', seeks: '', interests: '', city: '', country: '', company: '' };
      const data = lib.applySelf(base, profile, at, () => '') || base; // lo contó la persona: queda como su ficha (y al día)
      id = (await insert('contact', data)).id;
      scheduleTagging();
    }
    await insert('interaction', { date: today, contactIds: [id], summary: ev ? tr('En {0}', ev.title || '') : tr('Nos conocimos: me dejó sus datos con el QR'), pending: '', source: 'qr' });
    if (ev) { // queda entre los que fueron y con quienes hablaste: así el evento te arma el seguimiento
      const { rows } = await pool.query(`SELECT data FROM items WHERE kind='gathering' AND id=$1`, [ev.id]); const g = rows[0]?.data;
      if (g) await pool.query(`UPDATE items SET data=$2, updated_at=now() WHERE id=$1 AND kind='gathering'`, [ev.id, { ...g, attendees: [...new Set([...(g.attendees || []), id])], met: [...new Set([...(g.met || []), id])] }]);
    }
    pushAll({ title: tx('{0} te dejó sus datos', name.split(/\s+/)[0]), body: [profile.role, profile.company, ev ? ev.title : ''].filter(Boolean).join(' · ').slice(0, 140) || name, url: '/#/contacto/' + id, tag: 'meet-' + id }).catch(() => {});
    res.json({ ok: true }); // sin decir si ya estaba en tu red
  } catch (e) { next(e); }
}));

// ---------- usuarios e invitaciones ----------
// Cada invitado es una fila kind='user' en public (nombre, mail, contraseña con scrypt, estado) y tiene su red en el esquema u<id>.
const NOTICE_VERSION = 3; // versión del aviso que aceptan al crear la cuenta (qué ve de su red quien los invitó)
// Versión 2: además, en rangos, si el invitado está en contacto con cada persona (vigencia del vínculo). Quien entró con
// la versión 1 lo elige (vig: true/false; sin elegir no se comparte); cualquiera lo puede apagar en Tu cuenta.
const VIG_NOTICE = 2;
const sharesVig = (u) => !!u && u.vig === true;
// Versión 3: los nombres de los contactos no se comparten. Quien quiere se los muestra a quien lo invitó (names: true,
// en Tu cuenta); sin elegir, o apagado, viajan sin nombre. Vale también para quien aceptó un aviso anterior.
const sharesNames = (u) => !!u && u.names === true;
// Quien entra con el link de la comunidad le muestra su red a quien organiza, como con una invitación personal (sin
// nombres), pero la puede dejar de mostrar en Tu cuenta (netShare: false) y volver a prenderla. A los otros miembros no
// se la muestra nunca. Con una invitación personal se comparte siempre, como dice ese aviso.
const sharesNet = (u) => !!u && !u.hosted && !(u.community && u.netShare === false); // hosted: no es invitado de quien administra, no le muestra nada
const userRow = (r) => (r ? { id: r.id, ...r.data, createdAt: r.created_at } : null);
async function allUsers() { const { rows } = await gq(`SELECT * FROM items WHERE kind='user' ORDER BY id`); return rows.map(userRow); }
async function userById(id) { const { rows } = await gq(`SELECT * FROM items WHERE kind='user' AND id=$1`, [+id || 0]); return userRow(rows[0]); }
async function userByEmail(email) { const { rows } = await gq(`SELECT * FROM items WHERE kind='user' AND data->>'email'=$1 LIMIT 1`, [String(email).trim().toLowerCase()]); return userRow(rows[0]); }
const scrypt = (pw, salt) => new Promise((ok, no) => crypto.scrypt(String(pw), String(salt), 32, (e, k) => (e ? no(e) : ok(k.toString('hex')))));
async function checkPassword(pw, u) { return !!(u && u.salt && u.hash) && safeEq(await scrypt(pw, u.salt), u.hash); }
async function ensureSchema(uid) { await gq(`CREATE SCHEMA IF NOT EXISTS ${schemaOf(uid)}`); await runAs(uid, migrate); }
const seenAt = new Map();
function touchSeen(u) { // última vez que entró (como mucho una escritura por hora) y en qué semana de su cuenta cae: de ahí sale quién vuelve
  if (!u || Date.now() - (seenAt.get(u.id) || 0) < 3600e3) return; seenAt.set(u.id, Date.now());
  gq(`UPDATE items SET data = data || jsonb_build_object('lastSeen', $2::text, 'seenSince', COALESCE(data->>'seenSince', $2::text),
      'seenWeeks', CASE WHEN COALESCE(data->'seenWeeks', '[]'::jsonb) @> to_jsonb($3::int) THEN COALESCE(data->'seenWeeks', '[]'::jsonb) ELSE COALESCE(data->'seenWeeks', '[]'::jsonb) || to_jsonb($3::int) END)
    WHERE id=$1 AND kind='user'`, [u.id, new Date().toISOString(), lib.weekOf(u.createdAt)]).catch(() => {});
}
function touchOwner() { // quien administra no tiene fila de usuario: su última vez queda en sus ajustes
  if (Date.now() - (seenAt.get(0) || 0) < 3600e3) return; seenAt.set(0, Date.now());
  runAs(0, () => setSetting('lastSeen', new Date().toISOString())).catch(() => {});
}
const adminSetting = (key) => runAs(0, () => getSetting(key));
// En qué paso de la guía quedó una cuenta (el primero que le falta), con las cuentas de su red. null: no muestra su red.
const guideStep = (net) => (!net || net.hidden ? null : !net.total ? 'agenda' : net.profiles < 3 ? 'cercanos' : !net.enc ? 'encuentro' : 'listo');
// Red PRO viene prendida: solo está apagada si quien administra la apagó (el ajuste guardado en false)
const proEnabled = async () => (await adminSetting('pro')) !== false;
const HOST_GENERIC = 'Quien te invitó';
const hostName = async () => (await adminSetting('myName')) || HOST_GENERIC;
// La ficha de quien administra en la red de cada invitado. Siempre con su nombre, para que se entienda que es él; y, si
// quiere, con lo que eligió compartir en Administración (mail, teléfono, rubro, empresa, ciudad, por dónde prefiere que le escriban). Vacío = no se comparte.
const HOST_CARD = { email: 160, phone: 40, rubro: 80, role: 80, company: 120, city: 80, contactPref: 80 };
async function hostContactData() {
  const name = await hostName(); const card = (await adminSetting('hostCard')) || {};
  const methods = [card.email && { type: 'email', value: card.email }, card.phone && { type: 'phone', value: card.phone }].filter(Boolean);
  return { name, hostAs: name, methods, ...core.legacyFields(methods), rubros: card.rubro ? [{ name: card.rubro, role: card.role || '' }] : [], company: card.company || '', city: card.city || '', contactPref: card.contactPref || '' };
}
// Al cambiar tu nombre o lo que compartís: se completa la ficha tuya que ya tiene cada invitado, sin pisar lo que haya
// cambiado él. El nombre se actualiza solo si sigue siendo el que puso Red (no si lo renombró). prev: tu nombre anterior.
async function syncHostCards(prev = '') {
  const d = await hostContactData();
  for (const u of await allUsers()) await runAs(u.id, async () => {
    const { rows } = await pool.query(`SELECT id, data FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt') AND (data->>'host')::boolean IS TRUE ORDER BY id LIMIT 1`);
    if (!rows[0]) return;
    const c = rows[0].data; const out = { ...c };
    if (!c.name || [HOST_GENERIC, c.hostAs, prev].filter(Boolean).includes(c.name)) out.name = d.name;
    out.hostAs = d.name;
    out.methods = core.mergeMethods(core.methodsOf(c), d.methods); Object.assign(out, core.legacyFields(out.methods));
    if (!(c.rubros || []).some((r) => r && r.name) && d.rubros.length) out.rubros = d.rubros;
    if (!c.company && d.company) out.company = d.company;
    if (!c.city && d.city) out.city = d.city;
    if (!c.contactPref && d.contactPref) out.contactPref = d.contactPref;
    if (JSON.stringify(out) !== JSON.stringify(c)) await pool.query(`UPDATE items SET data=$2, updated_at=now() WHERE id=$1`, [rows[0].id, out]);
  });
}

// El link de la comunidad que está vivo y con lugar (o null): para ofrecérselo a quien acaban de presentar
// uid = de quién es la presentación: primero una comunidad suya (creada por un miembro); si es invitado de quien
// administra, la de quien administra.
async function liveCommunity(uid = 0) {
  const { rows } = await gq(`SELECT id, data FROM items WHERE kind='invite' AND (data->>'community')::boolean IS TRUE ORDER BY id DESC`);
  const live = (d) => d && d.sealed && !d.revoked && Date.parse(d.expiresAt) > Date.now() && (+d.uses || 0) < (+d.max || 0);
  const u = uid ? await userById(uid) : null; const mine = new Set((u && u.comms) || []);
  const r = rows.find((x) => x.data.owner != null && mine.has(x.id) && live(x.data)) || (u && u.hosted ? null : rows.find((x) => x.data.owner == null && live(x.data)));
  return r ? { id: r.id, name: r.data.name || '', token: sealer.open(r.data.sealed) } : null;
}
// ---------- comunidades que crea cualquier miembro ----------
// Una comunidad es un link para sumarse (un `invite` con community) con dueño: quien la creó (owner). Las de quien
// administra no tienen owner y siguen como siempre. Quien pertenece a una lo lleva anotado en su cuenta (comms).
// hosted: la cuenta nació en una comunidad creada por un miembro (o en /crear): no es invitada de quien administra, así
// que no figura en su red, no le muestra nada y su agente no habla con el de quien administra.
const COMM_PER_OWNER = 3, COMM_MAX = 200, COMM_DAYS = 90;
const commAlive = (d) => !!d && !d.revoked && Date.parse(d.expiresAt) > Date.now();
async function commsFor(uid) {
  if (!uid) return [];
  const u = await userById(uid); const ids = (u && u.comms) || []; if (!ids.length) return [];
  const { rows } = await gq(`SELECT id, data FROM items WHERE kind='invite' AND id = ANY($1) ORDER BY id`, [ids]); const users = await allUsers();
  return rows.filter((r) => r.data.community && r.data.owner != null).map((r) => { const d = r.data; const mine = +d.owner === uid;
    return { id: r.id, name: d.name || '', mine, organizer: users.find((x) => x.id === +d.owner)?.name || '', members: users.filter((x) => x.status === 'active' && (x.comms || []).includes(r.id)).length,
      ...(mine ? { max: +d.max || 0, uses: +d.uses || 0, expiresAt: d.expiresAt, live: commAlive(d), path: commAlive(d) && d.sealed ? '/sumate/' + sealer.open(d.sealed) : '' } : {}) }; });
}
const setComms = async (uid, fn) => { const u = await userById(uid); if (u) await gq(`UPDATE items SET data = data || $2::jsonb WHERE id=$1 AND kind='user'`, [uid, { comms: fn((u.comms || []).map(Number)) }]); };
const addComm = (uid, id) => setComms(uid, (xs) => [...new Set([...xs, +id])]);
async function createComm(uid, b) {
  const name = String(b.name || '').trim().slice(0, 80); if (!name) throw Object.assign(new Error('Ponele un nombre a la comunidad'), { status: 400 });
  const { rows } = await gq(`SELECT data FROM items WHERE kind='invite' AND (data->>'community')::boolean IS TRUE AND (data->>'owner')::int = $1`, [uid]);
  if (rows.filter((r) => commAlive(r.data)).length >= COMM_PER_OWNER) throw Object.assign(new Error(`Podés tener hasta ${COMM_PER_OWNER} comunidades abiertas a la vez. Anulá el link de una para crear otra.`), { status: 409 });
  const max = Math.min(COMM_MAX, Math.max(2, Math.round(+b.max) || 50)); const days = Math.min(COMM_DAYS, Math.max(1, Math.round(+b.days) || 30));
  const token = crypto.randomBytes(24).toString('base64url'); const now = Date.now();
  const id = (await gq(`INSERT INTO items(kind,data) VALUES ('invite',$1) RETURNING id`, [{ hash: sha256(token), sealed: sealer.seal(token), community: true, owner: uid, name, max, uses: 0, createdAt: new Date(now).toISOString(), expiresAt: new Date(now + days * 864e5).toISOString() }])).rows[0].id;
  await addComm(uid, id);
  return { id, name, path: '/sumate/' + token };
}
// ---------- invitar a alguien de confianza ----------
// Cualquiera con cuenta manda un link que sirve una vez: quien lo acepta (con cuenta nueva o con la que ya tiene) queda
// conectado con quien invitó, y solo con esa persona: sus agentes se hablan, y nadie ve la red de nadie. Queda anotado en
// la cuenta de los dos (friends). Quien administra sigue invitando desde Administración, con sus reglas de siempre.
const FRIEND_OPEN = 10, FRIEND_DAYS = 7;
const setFriends = async (uid, fn) => { const u = await userById(uid); if (u) await gq(`UPDATE items SET data = data || $2::jsonb WHERE id=$1 AND kind='user'`, [uid, { friends: fn((u.friends || []).map(Number)) }]); };
const connectFriends = async (a, b) => { await setFriends(a, (xs) => [...new Set([...xs, +b])]); await setFriends(b, (xs) => [...new Set([...xs, +a])]); };
const friendInvitesOf = async (uid) => (await gq(`SELECT id, data FROM items WHERE kind='invite' AND (data->>'friend')::boolean IS TRUE AND (data->>'owner')::int = $1 AND NOT (data ? 'usedAt') ORDER BY id DESC`, [uid])).rows.filter((r) => Date.parse(r.data.expiresAt) > Date.now());
async function friendsFor(uid) {
  if (!uid) return null;
  const u = await userById(uid); const users = await allUsers(); const ids = new Set((u && u.friends) || []);
  return { friends: users.filter((x) => ids.has(x.id) && x.status === 'active').map((x) => ({ id: x.id, name: x.name })),
    invites: (await friendInvitesOf(uid)).map((r) => ({ id: r.id, expiresAt: r.data.expiresAt, path: r.data.sealed ? '/sumate/' + sealer.open(r.data.sealed) : '' })), limits: { open: FRIEND_OPEN, days: FRIEND_DAYS } };
}
const ownedComm = async (uid, id) => { const r = (await gq(`SELECT id, data FROM items WHERE kind='invite' AND id=$1 AND (data->>'community')::boolean IS TRUE AND (data->>'owner')::int = $2`, [+id || 0, uid])).rows[0]; if (!r) throw Object.assign(new Error('Esa comunidad no es tuya'), { status: 404 }); return r; };
// Quien se suma desde una presentación de la red de agentes (via = el token de su link /si/): queda anotado en la búsqueda
// (para el pulso) y en la red de quien lo presentó; en su red nueva ya están quien lo presentó y quien lo buscaba.
async function joinedFromIntro(uid, via, name) {
  if (typeof via !== 'string' || !/^[A-Za-z0-9_-]{16,40}$/.test(via)) return;
  const owner = await findTenant(() => optinByToken(via)); if (owner == null) return;
  const o = await runAs(owner, () => optinByToken(via)); if (!o || !o.d.quest || o.d.optin[o.side].answer !== 'si') return;
  const now = new Date().toISOString();
  await runAs(owner, () => pool.query(`UPDATE items SET data = data || jsonb_build_object('joined', $2::jsonb), updated_at = now() WHERE id=$1 AND kind='contact'`, [+o.d[o.side], { uid, at: now }]));
  const { rows } = await gq(`SELECT id, data FROM items WHERE kind='quest' AND id=$1`, [+o.d.quest.q]); const q = rows[0]?.data; if (!q) return;
  const of = (q.offers || []).find((x) => x.id === +o.d.quest.o); if (!of || of.joinedAt) return;
  Object.assign(of, { joinedAt: now, joinedUid: uid }); await gq(`UPDATE items SET data=$2, updated_at=now() WHERE id=$1 AND kind='quest'`, [rows[0].id, q]);
  const nameOf = async (node) => (node === 'u0' ? await hostName() : node[0] === 'u' ? (await userById(+node.slice(1)))?.name || '' : '');
  const holder = await nameOf(of.holder), asker = q.behalf ? '' : await nameOf(q.from);
  await runAs(uid, async () => {
    if (holder && of.holder !== 'u0') await insert('contact', { name: holder, closeness: 3, peerNode: of.holder, metAt: localDate(), notes: 'Te presentó por la red de agentes.', source: 'agentes', methods: [], rubros: [] });
    if (asker && q.from !== 'u0' && q.from !== of.holder) await insert('contact', { name: asker, closeness: 2, peerNode: q.from, metAt: localDate(), notes: `Te buscaba: ${q.need}`.slice(0, 300), source: 'agentes', methods: [], rubros: [] });
  });
  if (of.holder[0] === 'u') runAs(+of.holder.slice(1), () => pushAll({ title: tx('{0} se sumó a Red por tu presentación', name), body: tx('Ahora tiene su propio agente, en la misma comunidad.'), url: '/#/agentes' , mail: true })).catch(() => {});
}
async function inviteByToken(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,60}$/.test(token)) return null;
  const { rows } = await gq(`SELECT id, data FROM items WHERE kind='invite' AND data->>'hash'=$1 LIMIT 1`, [sha256(token)]);
  const d = rows[0]?.data; if (!d || d.usedAt || Date.parse(d.expiresAt) < Date.now()) return null;
  if (d.community && ((+d.uses || 0) >= (+d.max || 0) || d.revoked)) return null; // el link de la comunidad se llenó, o lo anularon
  return { id: rows[0].id, ...d };
}
// Crear una comunidad sin tener cuenta: la página pública existe solo si quien administra la prendió (Privacidad y uso)
const openComms = async () => !!(await adminSetting('openComms')) && (await proEnabled());
app.get('/crear', async (req, res, next) => { try { if (!(await openComms())) return res.status(404).send(req.__('Esta página no está disponible.')); res.sendFile(path.join(__dirname, 'public', 'crear.html')); } catch (e) { next(e); } });
app.get('/api/public/crear', async (req, res, next) => { try { if (!(await openComms())) return res.status(404).json({ error: 'Esta página no está disponible.' }); res.json({ host: await hostName(), sealed: sealer.on, max: COMM_MAX, days: COMM_DAYS }); } catch (e) { next(e); } });
app.post('/api/public/crear', async (req, res, next) => {
  try {
    if (!(await openComms())) return res.status(404).json({ error: 'Esta página no está disponible.' });
    if (limited(req, 'crear', 3, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' });
    const b = req.body || {}; const name = String(b.name || '').trim().slice(0, 120), email = String(b.email || '').trim().toLowerCase().slice(0, 160), pw = String(b.password || ''), comm = String(b.community || '').trim().slice(0, 80);
    if (b.website) return res.json({ ok: true }); // casilla trampa: la llenan los robots
    if (b.accept !== true) return res.status(400).json({ error: 'Para crear tu cuenta tenés que aceptar el aviso' });
    if (!name) return res.status(400).json({ error: 'Poné tu nombre' });
    if (!comm) return res.status(400).json({ error: 'Ponele un nombre a la comunidad' });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Ese mail no parece válido' });
    if (pw.length < 8) return res.status(400).json({ error: 'La contraseña tiene que tener al menos 8 caracteres' });
    if (await userByEmail(email)) return res.status(409).json({ error: 'Ya hay una cuenta con ese mail' });
    const now = new Date().toISOString(); const salt = crypto.randomBytes(16).toString('hex'); let uid = null;
    try {
      uid = (await gq(`INSERT INTO items(kind,data) VALUES ('user',$1) RETURNING id`, [{ name, email, salt, hash: await scrypt(pw, salt), status: 'active', acceptedAt: now, lastSeen: now, notice: { v: NOTICE_VERSION, at: now }, vig: false, community: true, communityName: comm, hosted: true, comms: [], netShare: false, aiCap: 0, via: 'crear' }])).rows[0].id;
      await ensureSchema(uid);
      await runAs(uid, async () => { await setSetting('myName', name); await setSetting('agentMode', 'ask'); });
      const c = await createComm(uid, { name: comm, max: b.max, days: b.days });
      await startSession(req, res, uid);
      runAs(0, () => pushAll({ title: tx('{0} creó la comunidad {1}', name, comm), body: tx('Desde la página pública para crear comunidades.'), url: '/#/admin' })).catch(() => {});
      res.json({ ok: true, path: c.path });
    } catch (e) {
      if (uid) { await gq(`DELETE FROM items WHERE kind='invite' AND (data->>'owner')::int = $1`, [uid]).catch(() => {}); await gq(`DELETE FROM items WHERE id=$1 AND kind='user'`, [uid]).catch(() => {}); await gq(`DROP SCHEMA IF EXISTS ${schemaOf(uid)} CASCADE`).catch(() => {}); }
      throw e;
    }
  } catch (e) { next(e); }
});
app.get('/sumate/:token', async (req, res, next) => { try { if (!(await inviteByToken(req.params.token))) return res.status(404).send(req.__('Esta invitación ya no sirve. Pedile otra a quien te invitó.')); res.sendFile(path.join(__dirname, 'public', 'sumate.html')); } catch (e) { next(e); } });
app.get('/api/public/invite/:token', async (req, res, next) => {
  try { const inv = await inviteByToken(req.params.token); if (!inv) return res.status(404).json({ error: 'Esta invitación ya no sirve' }); let viaName = ''; if (inv.community && typeof req.query.via === 'string') { const owner = await findTenant(() => optinByToken(req.query.via)).catch(() => null); if (owner != null) { const o = await runAs(owner, () => optinByToken(req.query.via)); if (o && o.d.quest) viaName = (await runAs(owner, () => pool.query(`SELECT data->>'name' AS n FROM items WHERE id=$1 AND kind='contact'`, [+o.d[o.side]]))).rows[0]?.n || ''; } }
    // creada por un miembro: la organiza esa persona, nadie ve la red de nadie, y los datos quedan en este servidor
    const owner = inv.owner != null ? await userById(+inv.owner) : null; const who = inv.owner != null ? await authed(req) : null;
    res.json({ from: owner ? owner.name : await hostName(), name: inv.community ? viaName : inv.name || '', community: inv.community ? inv.name || '' : '', sealed: sealer.on,
      ...(inv.owner != null ? { hosted: true, host: await hostName(), canJoin: !!(who && who.uid) && !(inv.friend && who.uid === +inv.owner), member: !!(who && who.uid && (inv.friend ? ((who.user && who.user.friends) || []).includes(+inv.owner) : ((who.user && who.user.comms) || []).includes(inv.id))) } : {}),
      ...(inv.friend ? { friend: true } : {}) }); } catch (e) { next(e); }
});
// ---------- olvidé mi contraseña ----------
// Un link de un solo uso para elegir una contraseña nueva (kind='pwreset'; en la base queda solo su SHA-256). Sale por
// mail si el servidor manda mails (SMTP_URL) y conoce su dirección; si no, le llega un aviso a quien administra, que
// genera el link desde la cuenta de esa persona y se lo manda. Hay un solo link vivo por cuenta.
const RESET_MAIL_MIN = 60, RESET_ADMIN_HOURS = 24;
const appOrigin = async () => process.env.APP_ORIGIN || (await adminSetting('origin')) || ''; // nunca del pedido: el link no puede apuntar a donde diga un encabezado
const resetMailOn = async () => !!process.env.SMTP_URL && !!(await appOrigin());
async function issueReset(uid, by) {
  const now = Date.now();
  await gq(`DELETE FROM items WHERE kind='pwreset' AND ((data->>'uid')::int = $1 OR data->>'expiresAt' < $2)`, [uid, new Date(now).toISOString()]);
  const token = crypto.randomBytes(24).toString('base64url');
  const expiresAt = new Date(now + (by === 'admin' ? RESET_ADMIN_HOURS * 3600e3 : RESET_MAIL_MIN * 60e3)).toISOString();
  await gq(`INSERT INTO items(kind,data) VALUES ('pwreset',$1)`, [{ hash: sha256(token), uid, by, createdAt: new Date(now).toISOString(), expiresAt }]);
  return { path: '/clave/' + token, expiresAt };
}
async function resetByToken(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,60}$/.test(token)) return null;
  const { rows } = await gq(`SELECT id, data FROM items WHERE kind='pwreset' AND data->>'hash'=$1 LIMIT 1`, [sha256(token)]);
  const d = rows[0]?.data; if (!d || d.usedAt || !(Date.parse(d.expiresAt) > Date.now())) return null;
  const user = await userById(+d.uid); if (!user) return null;
  return { id: rows[0].id, user };
}
const RESET_GONE = 'Este link ya no sirve. Pedí uno nuevo desde la pantalla de entrada.';
// Contesta siempre lo mismo, exista o no la cuenta, y antes de buscarla: desde afuera no se puede saber quién usa Red
app.post('/api/public/forgot', async (req, res, next) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 200);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Ese mail no parece válido' });
    if (limited(req, 'forgot', 5, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' });
    const mail = await resetMailOn();
    res.json({ ok: true, mail });
    if (limited({ ip: email }, 'forgot-cuenta', 3, 3600e3)) return; // por cuenta: tres por hora, vengan de donde vengan
    (async () => {
      const u = await userByEmail(email); if (!u) return;
      // sin mail (o si el mail falla), quien administra se entera y le genera el link
      const tellAdmin = () => runAs(0, () => pushAll({ title: tx('{0} olvidó su contraseña', u.name), body: tx('Generale un link para elegir una nueva desde su cuenta, en Administración.'), url: '/#/admin' }));
      if (!mail) return tellAdmin();
      try {
        const r = await issueReset(u.id, 'mail'); const lang = (await runAs(u.id, () => getSetting('lang'))) || 'es'; const t = i18n.to(lang);
        await nodemailer.createTransport(process.env.SMTP_URL).sendMail({ from: process.env.BACKUP_FROM || process.env.BACKUP_EMAIL || u.email, to: u.email, subject: 'Red · ' + t('Elegí una contraseña nueva'),
          text: t('Hola {0}:\n\nPediste cambiar tu contraseña de Red. Con este link elegís una nueva:\n\n{1}\n\nSirve una sola vez y vence en {2} minutos. Si no fuiste vos, no hagas nada: tu contraseña sigue siendo la misma.', String(u.name).split(/\s+/)[0], (await appOrigin()) + r.path, RESET_MAIL_MIN) });
      } catch (e) { console.error('mail para cambiar la contraseña', e.message); await tellAdmin(); }
    })().catch((e) => console.error('olvidé mi contraseña', e.message));
  } catch (e) { next(e); }
});
app.get('/clave/:token', async (req, res, next) => { try { if (!(await resetByToken(req.params.token))) return res.status(404).send(req.__(RESET_GONE)); res.sendFile(path.join(__dirname, 'public', 'clave.html')); } catch (e) { next(e); } });
app.get('/api/public/reset/:token', async (req, res, next) => {
  try {
    if (limited(req, 'reset-ver', 60, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' });
    const r = await resetByToken(req.params.token); if (!r) return res.status(404).json({ error: RESET_GONE });
    res.json({ name: String(r.user.name || '').split(/\s+/)[0], email: r.user.email });
  } catch (e) { next(e); }
});
app.post('/api/public/reset/:token', async (req, res, next) => {
  try {
    if (limited(req, 'reset', 10, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' });
    const r = await resetByToken(req.params.token); if (!r) return res.status(404).json({ error: RESET_GONE });
    const pw = String(req.body?.password || '');
    if (pw.length < 8) return res.status(400).json({ error: 'La contraseña tiene que tener al menos 8 caracteres' });
    // sirve una sola vez: se toma antes de cambiar nada
    const claim = await gq(`UPDATE items SET data = data || jsonb_build_object('usedAt', $2::text), updated_at = now() WHERE id=$1 AND kind='pwreset' AND NOT (data ? 'usedAt') RETURNING id`, [r.id, new Date().toISOString()]);
    if (!claim.rows[0]) return res.status(404).json({ error: RESET_GONE });
    const u = r.user; const salt = crypto.randomBytes(16).toString('hex');
    await gq(`UPDATE items SET data = data || $2::jsonb WHERE id=$1 AND kind='user'`, [u.id, { salt, hash: await scrypt(pw, salt) }]);
    // todas las sesiones de esa cuenta dejan de valer: quien la tenía abierta en otro lado tiene que entrar de nuevo
    await gq(`DELETE FROM items WHERE kind='session' AND (data->>'uid')::int = $1`, [u.id]);
    loginFails.delete('cuenta:' + u.email);
    const active = u.status === 'active'; if (active) await startSession(req, res, u.id);
    res.json({ ok: true, paused: !active });
  } catch (e) { next(e); }
});
// Después de unir contactos o restaurar un backup en la red del dueño: cada invitado vuelve a quedar atado a un contacto
// (si su ficha ya no está, se crea de nuevo como Cercano)
async function syncMemberContacts() {
  if (!isAdmin()) return;
  for (const u of await allUsers()) {
    if (u.hosted) continue; // de una comunidad creada por un miembro: no es invitado de quien administra
    const { rows } = await pool.query(`SELECT id FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt') AND (data->>'memberId')::int = $1 ORDER BY id LIMIT 1`, [u.id]);
    const cid = rows[0] ? rows[0].id : await linkMember(u.id, null, u.name, u.email);
    if (cid !== u.contactId) await gq(`UPDATE items SET data = data || jsonb_build_object('contactId', $2::int) WHERE id=$1 AND kind='user'`, [u.id, cid]);
  }
}
// En la red del dueño: el invitado queda como contacto Cercano (o sigue Íntimo si ya lo era), atado a su cuenta
async function linkMember(uid, contactId, name, email, community = false) {
  // de una comunidad: en la red de quien la organiza queda como Conocido, en la lista "comunidad" (no lo conoce por eso)
  if (community) return (await insert('contact', { name, closeness: 2, memberId: uid, tags: ['comunidad'], methods: [{ type: 'email', value: email }], metAt: localDate(), source: 'comunidad' })).id;
  if (contactId) {
    const { rows } = await pool.query(`UPDATE items SET data = data || jsonb_build_object('memberId', $2::int, 'closeness', GREATEST(COALESCE((data->>'closeness')::int, 2), 4)), updated_at = now()
      WHERE id=$1 AND kind='contact' AND NOT (data ? 'deletedAt') RETURNING id`, [+contactId, uid]);
    if (rows[0]) return rows[0].id;
  }
  return (await insert('contact', { name, closeness: 4, memberId: uid, methods: [{ type: 'email', value: email }], metAt: localDate() })).id;
}
app.post('/api/public/invite/:token', async (req, res, next) => {
  try {
    if (limited(req, 'sumate', 10, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' });
    const inv = await inviteByToken(req.params.token); if (!inv) return res.status(404).json({ error: 'Esta invitación ya no sirve. Pedile otra a quien te invitó.' });
    const b = req.body || {}; const name = String(b.name || '').trim().slice(0, 120), email = String(b.email || '').trim().toLowerCase().slice(0, 160), pw = String(b.password || '');
    if (b.accept !== true) return res.status(400).json({ error: 'Para crear tu cuenta tenés que aceptar el aviso' });
    if (!name) return res.status(400).json({ error: 'Poné tu nombre' });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Ese mail no parece válido' });
    if (pw.length < 8) return res.status(400).json({ error: 'La contraseña tiene que tener al menos 8 caracteres' });
    if (await userByEmail(email)) return res.status(409).json({ error: 'Ya hay una cuenta con ese mail' });
    const now = new Date().toISOString();
    // la invitación personal sirve una sola vez: se toma antes de crear nada; la de una comunidad, hasta llenar el cupo
    const claim = inv.community
      ? await gq(`UPDATE items SET data = jsonb_set(data, '{uses}', to_jsonb(COALESCE((data->>'uses')::int, 0) + 1)), updated_at = now() WHERE id=$1 AND kind='invite' AND COALESCE((data->>'uses')::int, 0) < (data->>'max')::int RETURNING id`, [inv.id])
      : await gq(`UPDATE items SET data = data || jsonb_build_object('usedAt', $2::text), updated_at = now() WHERE id=$1 AND kind='invite' AND NOT (data ? 'usedAt') RETURNING id`, [inv.id, now]);
    if (!claim.rows[0]) return res.status(409).json({ error: inv.community ? 'La comunidad ya está completa' : 'Esta invitación ya se usó' });
    let uid = null; const hosted = (!!inv.community || !!inv.friend) && inv.owner != null; const owner = hosted ? await userById(+inv.owner) : null;
    if (inv.friend && (!owner || owner.status !== 'active')) return res.status(404).json({ error: 'Esta invitación ya no sirve. Pedile otra a quien te invitó.' });
    try {
      const salt = crypto.randomBytes(16).toString('hex');
      // de una comunidad: su red no se comparte con nadie; solo su agente contesta "hay un camino"
      uid = (await gq(`INSERT INTO items(kind,data) VALUES ('user',$1) RETURNING id`, [{ name, email, salt, hash: await scrypt(pw, salt), status: 'active', inviteId: inv.id, acceptedAt: now, lastSeen: now, notice: { v: NOTICE_VERSION, at: now }, vig: !inv.community, ...(inv.community ? { community: true, communityName: inv.name || '' } : {}), ...(hosted ? { hosted: true, ...(inv.friend ? { friends: [+inv.owner] } : { comms: [inv.id] }), netShare: false, vig: false, aiCap: 0 } : {}) }])).rows[0].id;
      await ensureSchema(uid);
      const hostCard = hosted ? null : await hostContactData();
      // de una comunidad creada por un miembro: su primer contacto es quien la organiza, y no figura en la red de quien administra
      if (hosted) await runAs(uid, async () => { if (owner) await insert('contact', { name: owner.name, closeness: inv.friend ? 3 : 2, peerNode: 'u' + owner.id, metAt: localDate(), notes: inv.friend ? 'Te invitó a Red.' : `Organiza ${inv.name || 'la comunidad'}.`, source: inv.friend ? 'invitacion' : 'comunidad', methods: [], rubros: [] }); await setSetting('myName', name); await setSetting('agentMode', 'ask'); });
      else await runAs(uid, async () => { await insert('contact', { ...hostCard, closeness: inv.community ? 2 : 4, metAt: localDate(), host: true, notes: inv.community ? `Organiza ${inv.name || 'la comunidad'}.` : 'Te invitó a Red.' }); await setSetting('myName', name); if (inv.community) await setSetting('agentMode', 'ask'); });
      if (!hosted) { const contactId = await runAs(0, () => linkMember(uid, inv.contactId, name, email, !!inv.community));
        await gq(`UPDATE items SET data = data || $2::jsonb WHERE id=$1`, [uid, { contactId }]); }
      if (!inv.community) await gq(`UPDATE items SET data = data || $2::jsonb WHERE id=$1`, [inv.id, { usedBy: uid }]);
      if (inv.friend) await setFriends(+inv.owner, (xs) => [...new Set([...xs, uid])]);
    } catch (e) {
      if (uid) { await gq(`UPDATE items SET data = data - 'memberId', updated_at = now() WHERE kind='contact' AND (data->>'memberId')::int = $1`, [uid]).catch(() => {}); await gq(`DELETE FROM items WHERE id=$1 AND kind='user'`, [uid]).catch(() => {}); await gq(`DROP SCHEMA IF EXISTS ${schemaOf(uid)} CASCADE`).catch(() => {}); }
      await gq(inv.community ? `UPDATE items SET data = jsonb_set(data, '{uses}', to_jsonb(GREATEST(0, COALESCE((data->>'uses')::int, 1) - 1))) WHERE id=$1 AND kind='invite'` : `UPDATE items SET data = data - 'usedAt' WHERE id=$1 AND kind='invite'`, [inv.id]).catch(() => {});
      throw e;
    }
    if (inv.community && b.via) await joinedFromIntro(uid, String(b.via), name).catch((e) => console.error('sumarse desde una intro', e.message));
    await startSession(req, res, uid);
    if (hosted) { if (owner) runAs(owner.id, () => pushAll(inv.friend ? { title: tx('{0} aceptó tu invitación', name), body: tx('Sus agentes ya se hablan. Nadie ve la red del otro.'), url: '/#/agentes' } : { title: tx('{0} se sumó a {1}', name, inv.name || 'tu comunidad'), body: tx('Su agente ya es parte de la red de la comunidad.'), url: '/#/agentes' })).catch(() => {}); return res.json({ ok: true }); }
    runAs(0, async () => { scheduleTagging(); await pushAll(inv.community ? { title: tx('{0} se sumó a {1}', name, inv.name || 'tu comunidad'), body: tx('Su agente ya es parte de la red de la comunidad.'), url: '/#/admin' } : { title: tx('{0} ya usa Red', name), body: tx('Aceptó tu invitación. Ya ves su red extendida.'), url: '/#/extendida' }); }).catch(() => {});
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---------- red extendida: lo que el dueño ve de la red de cada invitado ----------
// De cada contacto: empresa, rubro, rol, qué ofrece, ciudad y cercanía; el nombre (n) solo si el invitado eligió mostrarlo.
// Nunca teléfonos, mails, notas ni contactos privados: es lo que dice el aviso. A quién conocen los dos (y a quién conocen varios invitados) se cruza acá, en el servidor,
// comparando teléfonos y mails; al navegador solo va el resultado (m: tu contacto, g: número de persona), nunca una huella
// de la que se pueda sacar el teléfono.
// Sin teléfono ni mail en común también se cruza, con un % de certeza (core.samePct: nombre parecido, y empresa, ciudad o
// rubro iguales suman): de SAME_HIGH para arriba cuenta como "ya está en tu red" (m, con c: el %); entre SAME_MID y
// SAME_HIGH va como "puede que ya la conozcas" (pm + c) y quien mira decide (extSame). Si el invitado no muestra los
// nombres, solo se dice lo que es casi seguro. Y a quien el invitado sumó porque el dueño marcó que lo conoce (seedK),
// el dueño lo ve como en común y sumado por su sugerencia (s).
const contactKeys = (c) => [...new Set([...core.phonesOf(c).map((p) => core.digits(p).slice(-8)).filter((d) => d.length === 8).map((d) => 'p:' + d), ...core.emailsOf(c).map((e) => 'e:' + e)])];
const NET_V = 2; // 2: los contactos de ejemplo ya no se comparten
const netCache = new Map(); // uid → { key, people, keys y priv (no salen del servidor), total, privates }
// vg (solo si el invitado lo aceptó): qué tan vigente está su vínculo con esa persona, en rangos ('vigente', 'tibia',
// 'vieja', 'sin_registro'). Sale de sus encuentros, pero nunca viajan fechas ni lo que hablaron.
async function memberNetwork(uid) {
  const usr = await userById(uid); const vig = sharesVig(usr); const names = sharesNames(usr); const today = localDate();
  // la dejó de mostrar: no sale nada (ni cuántos contactos tiene). Lo mismo para la red extendida, la búsqueda y el copiloto.
  if (!sharesNet(usr)) return { key: 'oculta', people: [], keys: [], priv: [], total: 0, privates: 0, vig: false, names: false, hidden: true };
  return runAs(uid, async () => {
    const k = (await pool.query(`SELECT count(*)::int AS n, max(updated_at) AS t FROM items WHERE kind IN ('contact', 'interaction')`)).rows[0];
    // NET_V: subirlo cada vez que cambia QUÉ se comparte de una red (no solo los datos). La app guarda la red extendida y
    // solo la vuelve a pedir si esta clave cambia: sin esto, un cambio de reglas no llega a quien ya la tenía cargada.
    const alias = ((await getSetting('rubroAlias')) || {}).map || {}; // sus rubros, con los nombres que juntó en su Red ("abogado" → "Legal")
    const key = NET_V + '|' + k.n + '|' + (k.t ? new Date(k.t).toISOString() : '') + (vig ? '|vig|' + today : '') + (names ? '|n' : '|sin') + '|' + sha256(JSON.stringify(alias)).slice(0, 8); // la vigencia cambia con los días
    const hit = netCache.get(uid); if (hit && hit.key === key) return hit;
    const { rows } = await pool.query(`SELECT id, data FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt') ORDER BY id`);
    const cs = rows.filter((r) => !r.data.host && !core.isSample(r.data)).map((r) => ({ ...r.data, id: r.id })); // quien lo invitó no cuenta como "su red", y los contactos de ejemplo tampoco
    const shown = cs.filter((c) => !c.private && c.name);
    const last = new Map(); let cads = null;
    if (vig) {
      const { rows: ints } = await pool.query(`SELECT data FROM items WHERE kind='interaction'`); cads = await getSetting('cadences');
      ints.forEach((r) => { const d = String(r.data.date || '').slice(0, 10); (r.data.contactIds || []).forEach((x) => { if (d && (!last.has(+x) || d > last.get(+x))) last.set(+x, d); }); });
    }
    const people = shown.map((c) => {
      const rub = core.jobsOf(c);
      const p = { ...(names ? { n: String(c.name).slice(0, 120) } : {}), co: String(c.company || '').slice(0, 120), r: [...new Set(rub.map((r) => r.name && (alias[core.rubKey(r.name)] || r.name)).filter(Boolean))].join(', ').slice(0, 200), ro: rub.map((r) => r.role).filter(Boolean).join(', ').slice(0, 200), o: String(c.canHelp || '').slice(0, 200), ci: String(c.city || '').slice(0, 80), cl: Math.min(5, Math.max(1, +c.closeness || 2)) };
      if (vig) p.vg = core.vigencia(c, { today, last: last.get(c.id), cadence: core.cadenceOf(c, cads) }).link;
      return p;
    });
    const enc = (await pool.query(`SELECT count(*)::int AS n FROM items WHERE kind='interaction'`)).rows[0].n; // para saber en qué paso de la guía quedó (solo cuentas)
    const out = { key, people, keys: shown.map(contactKeys), priv: shown.map((c) => ({ id: c.id, name: String(c.name), seedK: c.seedK || null, src: c.source || '' })), total: cs.length, privates: cs.filter((c) => c.private).length, profiles: cs.filter((c) => c.canHelp || c.seeks || c.interests).length, enc, vig, names };
    netCache.set(uid, out); return out;
  });
}
// Las redes que ve quien pide: el dueño, las de todos sus invitados; un invitado, ninguna (o las de los otros si el dueño lo habilitó)
const memCache = new Map(); // quien mira → { key, out }: cruzar por nombre cuesta, y esto se pide en cada carga
async function membersFor() {
  const me = uidNow(); const users = await allUsers();
  const share = !!(await adminSetting('shareOthers'));
  const meU = me ? users.find((u) => u.id === me) : null; // alguien de una comunidad no ve redes de nadie, y la suya no se ve
  const vis = me === 0 ? users.filter((u) => !u.hosted) : share && !(meU && meU.community) ? users.filter((u) => u.id !== me && u.status === 'active' && !u.community) : [];
  if (!vis.length) return { key: '', list: [], share };
  const vk = (await pool.query(`SELECT count(*)::int AS n, max(updated_at) AS t FROM items WHERE kind='contact'`)).rows[0];
  const nets = []; for (const u of vis) nets.push(await memberNetwork(u.id));
  const same = (await getSetting('extSame')) || {}; // lo que quien mira ya contestó: clave de la persona → su contacto (es la misma) o 0 (no es)
  // a quiénes les sugirió el dueño (solo él los ve): para saber a cuáles sumó cada invitado
  const seeds = []; for (const u of vis) seeds.push(me === 0 ? await seedCandidates(u) : []);
  const key = sha256(vis.map((u, i) => [u.id, nets[i].key, u.status, u.name, me === 0 ? u.contactId || '' : '', seeds[i].map((x) => x.id).join(',')].join(':')).join('|') + '|' + vk.n + '|' + (vk.t ? new Date(vk.t).toISOString() : '') + '|' + JSON.stringify(same)).slice(0, 16);
  const hit = memCache.get(me); if (hit && hit.key === key) return { key, list: hit.list, share };
  // los contactos de quien mira, para marcar a quién ya tiene; y un número por persona para juntar a la que conocen varios
  const { rows: own } = await pool.query(`SELECT id, data FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt')`);
  const mine = new Map(); own.forEach((r) => contactKeys(r.data).forEach((k) => mine.set(k, r.id)));
  const ownIds = new Set(own.map((r) => r.id));
  const ni = core.nameIndex(own.filter((r) => r.data.name), (r) => r.data.name);
  const fld = (r) => ({ name: r.data.name, company: r.data.company, city: r.data.city, rubro: (r.data.rubros || []).map((x) => x && x.name).join(' ') });
  const groups = new Map(); let gi = 0; const list = [];
  // la misma persona en la red de dos invitados: por teléfono o mail (keys) o, si no hay, por un nombre completo muy
  // parecido con la misma empresa o ciudad. Así "La conocen 2 o más" no depende de que la hayan agendado con teléfono.
  const named = []; const eqf = (a, b) => !!core.norm(a).trim() && core.norm(a).trim() === core.norm(b).trim();
  vis.forEach((u, ui) => {
    const net = nets[ui]; const seedBy = new Map(seeds[ui].map((x) => [x.k, x.id]));
    const nameIx = named.length ? core.nameIndex(named) : null; const mineNamed = [];
    const minPct = me === 0 && net.names ? core.SAME_MID : core.SAME_HIGH; // sin ver los nombres, solo lo casi seguro
    // la vigencia (vg) y los nombres (n) los aceptaron mostrar a quien los invitó, no a los otros invitados
    const people = net.people.map((p, i) => {
      const ks = net.keys[i]; const pv = net.priv[i];
      let g = ks.map((k) => groups.get(k)).find((x) => x != null);
      if (g == null && nameIx && String(pv.name || '').trim().split(/\s+/).length >= 2) {
        const b = core.bestSame(nameIx, { name: pv.name, company: p.co, city: p.ci, rubro: p.r }, core.SAME_HIGH);
        if (b && (eqf(b.item.company, p.co) || eqf(b.item.city, p.ci))) g = b.item.g;
      }
      if (g == null) g = gi++; ks.forEach((k) => groups.set(k, g));
      if (pv.name) mineNamed.push({ name: pv.name, company: p.co, city: p.ci, rubro: p.r, g });
      const k = sha256(['same', me, u.id, pv.id].join(':')).slice(0, 16); const dec = same[k];
      // sumado por la sugerencia del dueño: por la marca de la ficha o, en las de antes, por venir de la invitación con ese nombre
      let sid = seedBy.get(pv.seedK) || null; let viaSeed = !!sid;
      if (!sid && seeds[ui].length) { const near = seeds[ui].find((x) => core.nameSim(x.n, pv.name) >= 0.95); if (near) { sid = near.id; viaSeed = pv.src === 'invitacion'; } }
      let m = null, c = 0, pm = null;
      if (dec > 0 && ownIds.has(+dec)) m = +dec;
      else if (sid && ownIds.has(sid) && dec !== 0) m = sid;
      else if ((m = ks.map((x) => mine.get(x)).find(Boolean) || null)) c = 0;
      else if (dec !== 0) {
        const b = core.bestSame(ni, { name: pv.name, company: p.co, city: p.ci, rubro: p.r }, minPct, fld);
        if (b && b.pct >= core.SAME_HIGH) { m = b.item.id; c = b.pct; } else if (b) { pm = b.item.id; c = b.pct; }
      }
      const { vg, n, ...rest } = p;
      return { ...(me === 0 ? p : rest), g, k, m, ...(c ? { c } : {}), ...(pm ? { pm } : {}), ...(viaSeed && m === sid ? { s: 1 } : {}) };
    });
    named.push(...mineNamed); // recién después de terminar con este invitado: sus duplicados no se juntan entre sí
    list.push({ id: -u.id, member: u.id, from: u.name, at: String(u.acceptedAt || '').slice(0, 10), status: u.status, contactId: me === 0 ? u.contactId || null : null, names: me === 0 && net.names, ...(me === 0 ? { seedN: seeds[ui].length } : {}), people, key: net.key });
  });
  memCache.set(me, { key, list });
  return { key, list, share };
}
// "Es la misma persona" / "No es": lo que quien mira contesta sobre alguien de una red extendida que se parece a un
// contacto suyo. ks: las claves de esa persona (una por cada invitado que la conoce); id: su contacto, 0 = no es, null = borrar.

// ---------- Pedir una intro en la red extendida, desde la app ----------
// Quien mira (el dueño, o un invitado si el dueño lo habilitó) le pide a un invitado que le presente a alguien de su red.
// La persona se identifica con la clave k que ya viaja con la red extendida: no se manda ningún id de la red del invitado.
// El invitado ve a quién (es su contacto) y decide; si acepta, la intro queda en su Conectar con el link de siempre para
// el tercero. Quien pidió ve en qué está, y el nombre recién cuando la intro se hace.
const EXT_PENDING_MS = 14 * 864e5, EXT_ACCEPT_MS = 21 * 864e5;
const extAsks = async () => (await gq(`SELECT id, data FROM items WHERE kind='extask' ORDER BY id`)).rows.map((r) => ({ id: r.id, ...r.data }));
const saveExtAsk = ({ id, ...data }) => gq(`UPDATE items SET data=$2, updated_at=now() WHERE id=$1 AND kind='extask'`, [id, data]);
const userName = async (uid) => (uid === 0 ? await hostName() : (await allUsers()).find((u) => u.id === uid)?.name) || 'Alguien';
const extNotify = (uid, payload) => runAs(uid, () => pushAll({ url: '/#/hoy', mail: true, ...payload })).catch(() => {});
// Pone al día un pedido: plazos y qué pasó con la intro en la red del invitado. Devuelve si cambió.
async function syncExtAsk(a) {
  const now = Date.now(); const was = JSON.stringify(a);
  if (a.state === 'pendiente') {
    const c = await runAs(a.to, async () => (await pool.query(`SELECT data FROM items WHERE id=$1 AND kind='contact' AND NOT (data ? 'deletedAt')`, [a.pid])).rows[0]?.data);
    if (!c || c.private || c.noOffer) Object.assign(a, { state: 'vencida', why: 'Ya no está para presentar.' });
    else if (now - Date.parse(a.at) > EXT_PENDING_MS) Object.assign(a, { state: 'vencida', why: 'No contestó a tiempo.' });
  } else if ((a.state === 'aceptada' || a.state === 'vencida') && a.intro) {
    const it = await runAs(a.to, async () => (await pool.query(`SELECT i.data, c.data->>'name' AS target FROM items i LEFT JOIN items c ON c.id = (i.data->>'b')::int AND c.kind='contact' WHERE i.id=$1 AND i.kind='intro'`, [a.intro])).rows[0]);
    if (!it) { if (a.state === 'aceptada') Object.assign(a, { state: 'rechazada', why: 'La presentación se canceló.' }); }
    else if (it.data.status === 'hecha' || it.data.status === 'dio_fruto') { // también si el tercero contestó tarde
      Object.assign(a, { state: 'hecha', why: '', revealed: it.target || '' });
      extNotify(a.from, { title: tx('Ya están presentados'), body: tx('{0} te presentó a {1}.', await userName(a.to), it.target || '') });
    } else if (a.state === 'aceptada' && (it.data.bOk === false || ['descartada', 'archivada'].includes(it.data.status))) Object.assign(a, { state: 'rechazada', why: 'La otra persona prefirió que no.' });
    else if (a.state === 'aceptada' && now - Date.parse(a.acceptedAt || a.at) > EXT_ACCEPT_MS) Object.assign(a, { state: 'vencida', why: 'La otra persona no contestó.' });
  }
  if (JSON.stringify(a) === was) return false;
  await saveExtAsk(a); return true;
}
// Lo que ve cada uno: los pedidos que le hicieron (con el nombre de su contacto) y los que hizo (sin nombre hasta que se hace)
// El porqué de un pedido que no se hizo se guarda en español y se muestra en el idioma de quien mira
async function extAskState(me, __ = i18n.to('es')) {
  const all = await extAsks(); const inbox = [], mine = [];
  for (const a of all.filter((x) => x.from === me || x.to === me)) {
    await syncExtAsk(a);
    if (a.to === me && a.state === 'pendiente') {
      const c = (await pool.query(`SELECT data FROM items WHERE id=$1 AND kind='contact'`, [a.pid])).rows[0]?.data;
      inbox.push({ id: a.id, from: await userName(a.from), why: a.why || '', who: { id: a.pid, name: c?.name || '' }, at: a.at });
    }
    if (a.from === me && Date.now() - Date.parse(a.at) < 60 * 864e5) mine.push({ id: a.id, member: a.to, k: a.k, to: await userName(a.to), desc: a.desc, state: a.state, why: ['rechazada', 'vencida'].includes(a.state) ? __(a.why || '') : a.why || '', revealed: a.revealed || '', at: a.at });
  }
  return { inbox, mine };
}

// ---------- passkeys (Face ID / huella) ----------
const challenges = new Map(); // id -> { challenge, exp }
const putChallenge = (challenge) => { const id = crypto.randomBytes(16).toString('hex'); challenges.set(id, { challenge, exp: Date.now() + 5 * 60e3 }); return id; };
const takeChallenge = (id) => { const c = challenges.get(id); challenges.delete(id); return c && c.exp > Date.now() ? c.challenge : null; };
setInterval(() => { const now = Date.now(); for (const [k, c] of challenges) if (c.exp < now) challenges.delete(k); }, 600e3).unref();
// rpID y origen salen del mismo host (el público si hay proxy) para que no se contradigan
// La dirección pública de la app, para los links que salen por mail (si no está APP_ORIGIN): la última con la que se entró
let knownOrigin = null;
// Solo la fija un pedido de quien administra: es la que va en los mails con links para decidir y en lo que se firma,
// así que no puede salir de un encabezado que manda cualquier cuenta.
function rememberOrigin(req) { if (process.env.APP_ORIGIN || !isAdmin()) return; const o = rp(req).origin; if (o && o !== knownOrigin) { knownOrigin = o; runAs(0, () => setSetting('origin', o)).catch(() => {}); } }
const rp = (req) => { const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim(); return { rpID: process.env.RP_ID || host.replace(/:\d+$/, ''), origin: process.env.APP_ORIGIN || `${req.protocol}://${host}` }; };
const b64u = (buf) => Buffer.from(buf).toString('base64url');
async function passkeys() { const { rows } = await pool.query(`SELECT id, data, created_at FROM items WHERE kind='passkey' ORDER BY id`); return rows; }
async function passkeysAll() { const out = []; for (const uid of await tenantIds()) for (const r of await runAs(uid, passkeys)) out.push({ ...r, uid }); return out; }
app.get('/api/passkey/available', async (req, res, next) => { try { res.json({ count: (await passkeysAll()).length }); } catch (e) { next(e); } });
app.post('/api/passkey/login/options', async (req, res, next) => {
  try {
    if (loginBlocked(req.ip || 'unknown')) return res.status(429).json({ error: 'Demasiados intentos, probá en unos minutos' });
    const opts = await webauthn.generateAuthenticationOptions({ rpID: rp(req).rpID, userVerification: 'required', allowCredentials: (await passkeysAll()).map((r) => ({ id: r.data.credId, transports: r.data.transports })) });
    res.json({ options: opts, challengeId: putChallenge(opts.challenge) });
  } catch (e) { next(e); }
});
app.post('/api/passkey/login/verify', async (req, res, next) => {
  const ip = req.ip || 'unknown';
  try {
    if (loginBlocked(ip)) return res.status(429).json({ error: 'Demasiados intentos, probá en unos minutos' });
    const expected = takeChallenge(String(req.body.challengeId || '')); const resp = req.body.response || {};
    const row = (await passkeysAll()).find((r) => r.data.credId === resp.id);
    if (!expected || !row) { loginFailed(ip); return res.status(401).json({ error: 'No reconocí ese Face ID. Entrá con la contraseña.' }); }
    const { rpID, origin } = rp(req);
    const v = await webauthn.verifyAuthenticationResponse({ response: resp, expectedChallenge: expected, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true, credential: { id: row.data.credId, publicKey: Buffer.from(row.data.publicKey, 'base64url'), counter: row.data.counter || 0, transports: row.data.transports } });
    if (!v.verified) { loginFailed(ip); return res.status(401).json({ error: 'No se pudo verificar' }); }
    await runAs(row.uid, () => pool.query(`UPDATE items SET data = data || $2::jsonb WHERE id=$1`, [row.id, { counter: v.authenticationInfo.newCounter, lastUsed: new Date().toISOString() }]));
    loginFails.delete(ip); await startSession(req, res, row.uid); res.json({ ok: true });
  } catch (e) { loginFailed(ip); next(Object.assign(e, { status: 400 })); }
});

// ---------- Red PRO: pedidos entre instalaciones (de servidor a servidor, con el secreto del vínculo) ----------
let agents; // se arma más abajo, cuando existen las funciones que necesita
let integrations; // ídem (Gmail / Outlook, Discord y Slack)
let platform; // ídem (impact report, branding, rerank, enrichment, peering, billing, gdpr)
const fedAuth = (handler) => async (req, res) => {
  try {
    // por dirección, antes de saber quién llama (frena a quien prueba secretos); después, por vínculo: una instalación con
    // muchas búsquedas abiertas no le gasta el cupo a otra que salga por la misma dirección
    if (limited(req, 'fed', 3000, 3600e3)) return res.status(429).set('Retry-After', '3600').json({ error: 'Demasiados pedidos', code: 'rate_limited' });
    // Firmado (RFC 9421) o, para un vínculo que todavía no pasó a firmas y para las puertas, con su secreto. Lo firmado
    // incluye la dirección completa: se prueba con las formas en que esta instalación se conoce (detrás de un proxy, más de una).
    res.set('WPP-Version', makeAgents.WPP_VERSION);
    const signed = !!req.headers['signature-input'];
    const link = await runAs(0, async () => (signed
      ? agents.linkBySignature({ method: req.method, urls: [...new Set([process.env.APP_ORIGIN, await adminSetting('origin'), rp(req).origin, `${req.protocol}://${req.get('host')}`].filter(Boolean).map((o) => String(o).replace(/\/+$/, '') + req.originalUrl))], raw: req.rawBody || Buffer.alloc(0), headers: req.headers })
      : agents.linkByBearer((String(req.headers.authorization || '').match(/^Bearer\s+(\S+)/i) || [])[1])));
    if (!link) return res.status(401).json({ error: 'Vínculo inválido', code: 'invalid_link' });
    req.fedSigned = signed;
    if (await runAs(0, () => agents.rateHit('fedlink:' + link.id, 3600e3, 600))) return res.status(429).set('Retry-After', '3600').json({ error: 'Demasiados pedidos', code: 'rate_limited' });
    if (link.guest) await runAs(0, () => agents.touchDoor(link)).catch(() => {}); // su dueño ve cuándo se usó, también por HTTP directo
    // a quien habla 1.0 se le contesta con los valores del protocolo (en inglés); a una instalación de antes, y a una
    // puerta que no dice versión, como siempre
    const out = await runAs(0, () => handler(link, req));
    res.json(makeAgents.wpp.speaksNeutral(req.headers['wpp-version']) ? makeAgents.wpp.responseToWire(out) : out);
  } catch (e) { const st = e.status || 500; if (st === 429) res.set('Retry-After', '3600'); res.status(st).json({ error: e.status ? e.message : 'Error', code: FED_CODE[st] || 'error' }); if (!e.status) console.error('fed', e); }
};
// El texto del error es para una persona; el código, para la otra instalación
const FED_CODE = { 400: 'bad_request', 401: 'invalid_link', 403: 'network_off', 404: 'not_found', 409: 'wrong_state', 429: 'rate_limited', 500: 'error' };
app.post('/api/fed/join', async (req, res) => { try { if (limited(req, 'fedjoin', 20, 3600e3)) return res.status(429).json({ error: 'Probá más tarde' }); res.json(await runAs(0, () => agents.fedJoin(req.body || {}))); } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Error', code: FED_CODE[e.status || 500] || 'error' }); } });
app.post('/api/fed/ask', fedAuth((link, req) => agents.fedAsk(link, req.body || {}, [rp(req).origin, `${req.protocol}://${req.get('host')}`])));
app.post('/api/fed/quest/:id/countersign', fedAuth((link, req) => agents.fedCountersign(link, req.params.id, req.body || {}))); // quien buscó contrafirma el recibo que le mandamos
app.get('/api/fed/quest/:id', fedAuth((link, req) => agents.fedQuest(link, req.params.id)));
app.post('/api/fed/quest/:id/pick', fedAuth((link, req) => agents.fedPick(link, req.params.id, req.body?.o, req.body?.seeker))); // seeker: el nombre de quien busca, si con el pedido fue solo su huella
app.post('/api/fed/quest/:id/outcome', fedAuth((link, req) => agents.fedOutcome(link, req.params.id, req.body?.o, !!req.body?.ok)));
app.post('/api/fed/quest/:id/withdraw', fedAuth((link, req) => agents.fedWithdraw(link, req.params.id, req.body?.o))); // quien buscaba retiró el camino que había elegido
app.post('/api/fed/confirm', fedAuth(() => ({ ok: true })));
app.post('/api/fed/rotate', fedAuth((link, req) => agents.fedRotate(link, req.body || {}, !!req.fedSigned))); // pasar el vínculo a firmas, o avisar que la clave se renovó // la otra instalación confirmó la conexión (el vínculo se activa al llegar esta llamada)
app.post('/api/fed/quest/:id/close', fedAuth((link, req) => agents.fedClose(link, req.params.id))); // quien buscaba dejó de buscar
app.post('/api/fed/unlink', fedAuth((link) => agents.fedUnlink(link))); // la otra instalación cortó el vínculo
// quiénes pidieron no ser propuestos, sin que se pueda leer quiénes son, y la consulta a ciegas (SPEC §5.11)
app.post('/api/fed/poke', fedAuth((link, req) => agents.fedPoke(link, req.body || {}))); // algo visible cambió en una búsqueda nuestra que está allá: se pregunta ya
app.get('/api/fed/optout', fedAuth((link) => agents.fedOptout(link)));
app.post('/api/fed/optout/eval', fedAuth((link, req) => agents.fedOptoutEval(link, req.body || {})));
// Quien no quiere que lo propongan: deja su mail o teléfono y, si figura en alguna red de acá, deja de ser ofrecido.
// No se le contesta si figura o no (sería una forma de averiguar quién está en la red de quién).
app.get('/no-ofrecer', (req, res) => res.sendFile(path.join(__dirname, 'public', 'no-ofrecer.html')));
// "No me propongan" (/no-ofrecer). Se pide con el mail y vale cuando la persona abre el link que le llega: si no,
// cualquiera podría sacar a cualquiera de las presentaciones escribiendo su mail o su teléfono. Un teléfono no se puede
// comprobar desde acá; para eso está "No me propongan más" en los links de Red que le llegan a esa persona (una
// presentación, completar su ficha). Lo confirmado queda en el registro (agents.optoutAdd): vale también para los
// contactos que se carguen después y, sin decir quién es, para las instalaciones vinculadas. Con el mismo mail se puede
// volver atrás.
const OPTOUT_REQ_HOURS = 48;
const OPTOUT_PHONE = 'Un teléfono no se puede comprobar desde acá. Si te llegó un link de Red (para una presentación o para completar tu ficha), ahí podés pedir que no te propongan más.';
app.post('/api/public/no-ofrecer', async (req, res, next) => {
  try {
    if (limited(req, 'noofrecer', 10, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' });
    const v = String(req.body?.value || '').trim().toLowerCase().slice(0, 200); const undo = req.body?.undo === true;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return res.status(400).json(core.digits(v).length >= 8 ? { error: OPTOUT_PHONE, code: 'phone_needs_link' } : { error: 'Poné tu mail', code: 'bad_request' });
    if (!(await resetMailOn())) return res.status(503).json({ error: 'Este servidor no manda mails, así que no puede comprobar que el mail es tuyo. Si te llegó un link de Red, ahí podés pedir que no te propongan más.', code: 'no_mail' });
    res.json({ ok: true, sent: true }); // lo mismo figure o no en alguna red: desde afuera no se puede saber quién está
    if (limited({ ip: v }, 'noofrecer-mail', 3, 864e5)) return; // a un mismo mail, como mucho tres por día
    try {
      const token = crypto.randomBytes(18).toString('base64url'); const now = Date.now();
      await gq(`DELETE FROM items WHERE kind='optoutreq' AND data->>'exp' < $1`, [new Date(now).toISOString()]);
      await gq(`INSERT INTO items(kind, data) VALUES ('optoutreq', $1)`, [{ hash: sha256(token), email: v, undo, exp: new Date(now + OPTOUT_REQ_HOURS * 3600e3).toISOString() }]);
      const t = i18n.to(langOf(req)); const link = (await appOrigin()) + '/no-ofrecer?c=' + token;
      await nodemailer.createTransport(process.env.SMTP_URL).sendMail({ from: process.env.BACKUP_FROM || process.env.BACKUP_EMAIL || v, to: v,
        subject: 'Red · ' + t(undo ? 'Confirmá que te pueden volver a proponer' : 'Confirmá que no querés que te propongan'),
        text: undo ? t('Pediste que te puedan volver a proponer para presentaciones. Para confirmarlo, abrí este link:\n\n{0}\n\nVence en {1} horas. Si no fuiste vos, no hagas nada.', link, OPTOUT_REQ_HOURS)
          : t('Pediste que no te propongan para presentaciones. Para confirmarlo, abrí este link:\n\n{0}\n\nVence en {1} horas. Si no fuiste vos, no hagas nada: no cambia nada.', link, OPTOUT_REQ_HOURS) });
    } catch (e) { console.error('no me propongan: mail', e.message); }
  } catch (e) { next(e); }
});
app.post('/api/public/no-ofrecer/confirm', async (req, res, next) => {
  try {
    if (limited(req, 'noofrecer-ok', 20, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' });
    const c = String(req.body?.c || ''); const gone = () => res.status(404).json({ error: 'Este link ya no sirve. Pedilo de nuevo.' });
    if (!/^[A-Za-z0-9_-]{20,40}$/.test(c)) return gone();
    const row = (await gq(`DELETE FROM items WHERE kind='optoutreq' AND data->>'hash'=$1 RETURNING data`, [sha256(c)])).rows[0]?.data; // sirve una sola vez
    if (!row || !row.email || !(Date.parse(row.exp) > Date.now())) return gone();
    const key = 'e:' + row.email; const hs = [sha256('claim|' + key)];
    if (row.undo) {
      await runAs(0, () => agents.optoutRemove([key]));
      // si otro de sus teléfonos o mails sigue en el registro (lo pidió desde un link), queda como estaba: si no, al otro día volvería
      await eachClaimMatch(hs, null, async (r) => { if (!r.data.noOffer || r.data.noOfferBy !== 'pedido propio' || (await runAs(0, () => agents.optedOutHere(agents.keysOfContact(r.data))))) return; const o = { ...r.data }; delete o.noOffer; delete o.noOfferBy; await pool.query(`UPDATE items SET data=$2, updated_at=now() WHERE id=$1 AND kind='contact'`, [r.id, o]); });
    } else {
      await runAs(0, () => agents.optoutAdd([key], 'mail'));
      await eachClaimMatch(hs, null, async (r) => { if (!r.data.noOffer) await pool.query(`UPDATE items SET data = data || '{"noOffer": true, "noOfferBy": "pedido propio"}'::jsonb, updated_at = now() WHERE id=$1 AND kind='contact'`, [r.id]); });
    }
    res.json({ ok: true, undo: !!row.undo });
  } catch (e) { next(e); }
});

// ---------- Reclamá tu ficha: cada persona cuenta qué ofrece y qué busca (/ficha/<token>) ----------
// Quien la agendó le manda el link desde la ficha. Lo que carga pisa lo anotado (lo anterior queda para volver atrás) y,
// si lo permite, también les llega a las otras redes de esta instalación que la tienen con el mismo teléfono o mail.
// Nunca se le dice quiénes son ni cuántos, y a esas redes no se les dice por quién llegó.
// Para decir "es la misma persona" en otra red hace falta más que en el resto de la app: los últimos 8 dígitos de un
// teléfono se repiten entre países y ciudades (+54 11 4444 7788 y +34 91 4444 7788). Acá cuentan los últimos 10, y un
// teléfono con menos dígitos no sirve; el mail, entero.
const claimKeys = (c) => [...new Set([...core.phonesOf(c).map((p) => core.digits(p)).filter((d) => d.length >= 10).map((d) => 'q:' + d.slice(-10)), ...core.emailsOf(c).map((e) => 'e:' + e)])];
const claimHashes = (c) => claimKeys(c).map((k) => sha256('claim|' + k));
async function claimByToken(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{16,40}$/.test(token)) return null;
  const { rows } = await pool.query(`SELECT id, data FROM items WHERE kind='contact' AND data->'claim'->>'token' = $1 AND NOT (data ? 'deletedAt') LIMIT 1`, [token]);
  return rows[0] ? { id: rows[0].id, d: rows[0].data } : null;
}
const byClaim = async (req) => !!(await claimByToken(req.params.token));
// Lo que la persona eligió compartir con todas las redes de acá: vive en public, con los teléfonos y mails como huellas
async function sharedClaims(hashes) { if (!hashes.length) return []; return (await gq(`SELECT id, data FROM items WHERE kind='claim' AND data->'keys' ?| $1::text[] ORDER BY id`, [hashes])).rows; }
function selfEvent(tr, changed, p) {
  const ch = changed.filter((k) => k !== 'noOffer'); if (!ch.length) return '';
  if (ch.includes('seeks')) return p.seeks ? tr('Contó que ahora busca: {0}', p.seeks) : tr('Contó que ya no busca nada');
  if (ch.includes('canHelp')) return tr('Contó que ofrece: {0}', p.canHelp);
  return tr('Actualizó su ficha');
}
// Aplica lo que contó la persona a un contacto de la red en curso. Devuelve si cambió algo.
async function applySelfTo(r, profile, at) {
  const tr = i18n.to(await langNow());
  const out = lib.applySelf(r.data, profile, at, (ch) => selfEvent(tr, ch, profile)); if (!out) return false;
  await pool.query(`UPDATE items SET data=$2, updated_at=now() WHERE id=$1 AND kind='contact'`, [r.id, out]);
  scheduleTagging();
  const ev = (out.events || []).length > (r.data.events || []).length ? out.events.at(-1).text : '';
  if (ev) pushAll({ title: tx('{0} actualizó su ficha', String(out.name || '').split(/\s+/)[0]), body: ev, url: '/#/contacto/' + r.id, tag: 'self-' + r.id , mail: true }).catch(() => {});
  return true;
}
// Lo que la persona contó por el link de otra red no se aplica solo: queda para que quien tiene este contacto diga si lo
// usa (cualquiera con su teléfono podría haberse hecho pasar por ella). "No me propongan" sí se respeta enseguida, como en
// /no-ofrecer: solo restringe. Devuelve si cambió algo.
async function offerSelfTo(r, profile, at) {
  const d = r.data; if (!d || d.deletedAt || d.selfOff) return false;
  if ((d.self && String(d.self.at || '') >= String(at)) || (d.selfPending && String(d.selfPending.at || '') >= String(at)) || (d.selfDeclined && String(d.selfDeclined) >= String(at))) return false;
  const out = { ...d };
  if (profile.noOffer && !out.noOffer) { out.noOffer = true; out.noOfferBy = 'pedido propio'; }
  const differs = lib.selfDiffers(d, profile); if (differs) out.selfPending = { ...lib.cleanSelf(profile), at };
  if (JSON.stringify(out) === JSON.stringify(d)) return false;
  await pool.query(`UPDATE items SET data=$2, updated_at=now() WHERE id=$1 AND kind='contact'`, [r.id, out]);
  if (differs) { const tr = i18n.to(await langNow()); pushAll({ title: tr('{0} contó qué hace y qué busca', String(out.name || '').split(/\s+/)[0]), body: tr('Llegó por otro lado: fijate si lo usás.'), url: '/#/contacto/' + r.id, tag: 'self-' + r.id , mail: true }).catch(() => {}); }
  return true;
}
// En todas las redes: los contactos con alguno de esos teléfonos o mails (menos el de origen)
async function eachClaimMatch(hashes, skip, fn) {
  if (!hashes.length) return;
  for (const uid of await tenantIds()) await runAs(uid, async () => {
    const { rows } = await pool.query(`SELECT id, data FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt')`);
    for (const r of rows) if (!(skip && skip.uid === uid && skip.id === r.id) && claimHashes(r.data).some((h) => hashes.includes(h))) await fn(r);
  }).catch((e) => console.error('ficha propia', uid, e.message));
}
// Una vez por día y por red: lo compartido les llega también a los contactos cargados después
async function applySharedClaims() {
  const claims = (await gq(`SELECT data FROM items WHERE kind='claim'`)).rows.map((r) => r.data); if (!claims.length) return;
  const { rows } = await pool.query(`SELECT id, data FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt') AND NOT (data ? 'selfOff')`);
  for (const r of rows) {
    const hs = claimHashes(r.data); if (!hs.length) continue;
    const cl = claims.filter((c) => (c.keys || []).some((k) => hs.includes(k))).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
    if (cl) await offerSelfTo(r, cl.profile, cl.at); // a quien la agendó después también le llega, para que diga si lo usa
  }
}
app.get('/ficha/:token', asTenant(byClaim, async (req, res, next) => { try { if (!(await claimByToken(req.params.token))) return res.status(404).send(req.__('Este link ya no existe.')); res.sendFile(path.join(__dirname, 'public', 'ficha.html')); } catch (e) { next(e); } }));
app.get('/api/public/ficha/:token', asTenant(byClaim, async (req, res, next) => {
  try {
    const c = await claimByToken(req.params.token); if (!c) return res.status(404).json({ error: 'Este link ya no existe' });
    const hs = claimHashes(c.d);
    // se completa solo con lo que escribió la persona por ESTE link: nunca con lo que anotó de ella quien la agendó, ni con
    // lo que contó por el link de otra red (quien tiene este link podría no ser ella: con su teléfono alcanzaba para verlo)
    const mine = c.d.self || (c.d.selfOff && typeof c.d.selfOff === 'object' ? c.d.selfOff : null);
    res.json({ from: (await getSetting('myName')) || '', you: String(c.d.name || '').split(/\s+/)[0], profile: mine ? Object.fromEntries([...lib.SELF_FIELDS, 'noOffer'].map((k) => [k, mine[k] || (k === 'noOffer' ? false : '')])) : null, at: mine?.at || null, spread: hs.length > 0 });
  } catch (e) { next(e); }
}));
app.post('/api/public/ficha/:token', asTenant(byClaim, async (req, res, next) => {
  try {
    if (limited(req, 'ficha', 20, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' });
    const c = await claimByToken(req.params.token); if (!c) return res.status(404).json({ error: 'Este link ya no existe' });
    const hs = claimHashes(c.d); const here = { uid: uidNow(), id: c.id };
    if (req.body?.forget) { // borrar lo que cargó: en esta ficha y en las demás redes, y deja de compartirse
      const out = lib.forgetSelf(c.d); if (out) await pool.query(`UPDATE items SET data=$2, updated_at=now() WHERE id=$1 AND kind='contact'`, [c.id, out]);
      if (hs.length) {
        await gq(`DELETE FROM items WHERE kind='claim' AND data->'keys' ?| $1::text[]`, [hs]);
        // en las otras redes se retira lo que esperaba su OK; lo que su dueño ya aceptó es suyo (si no, quien tuviera un
        // link de cualquier red podría borrarle a otra lo que la persona contó)
        await eachClaimMatch(hs, here, async (r) => { if (!r.data.selfPending) return; const o = { ...r.data }; delete o.selfPending; await pool.query(`UPDATE items SET data=$2, updated_at=now() WHERE id=$1 AND kind='contact'`, [r.id, o]); });
      }
      scheduleTagging(); return res.json({ ok: true });
    }
    const profile = lib.cleanSelf(req.body || {});
    if (!profile.canHelp && !profile.seeks && !profile.interests && !profile.noOffer) return res.status(400).json({ error: 'Contá al menos qué hacés o qué buscás' });
    const at = new Date().toISOString();
    await applySelfTo({ id: c.id, data: c.d }, profile, at);
    // "no me propongan" desde su ficha: también al registro. Desde una ficha no se saca: quien la armó también tiene el link.
    if (profile.noOffer) await runAs(0, () => agents.optoutAdd(agents.keysOfContact(c.d), 'ficha')).catch((e) => console.error('no me propongan', e.message));
    if (hs.length) {
      const old = await sharedClaims(hs);
      if (req.body?.share === false) await gq(`DELETE FROM items WHERE kind='claim' AND data->'keys' ?| $1::text[]`, [hs]);
      else {
        const keys = [...new Set([...hs, ...old.flatMap((r) => r.data.keys || [])])];
        if (old.length) { await gq(`UPDATE items SET data=$2, updated_at=now() WHERE id=$1`, [old[0].id, { keys, profile, at }]); if (old.length > 1) await gq(`DELETE FROM items WHERE kind='claim' AND id = ANY($1)`, [old.slice(1).map((r) => r.id)]); }
        else await gq(`INSERT INTO items(kind, data) VALUES ('claim', $1)`, [{ keys, profile, at }]);
        await eachClaimMatch(hs, here, (r) => offerSelfTo(r, profile, at)); // en las otras redes, para que digan si lo usan
      }
    }
    res.json({ ok: true }); // sin decir a cuántas redes les llegó
  } catch (e) { next(e); }
}));
// Desde el link de una intro: la persona puede pasar a contar ella misma qué hace y qué busca
app.post('/api/public/optin/:token/ficha', asTenant(byOptin, async (req, res, next) => {
  try {
    if (limited(req, 'optinficha', 10, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' });
    const o = await optinByToken(req.params.token); if (!o) return res.status(404).json({ error: 'Este link ya no existe' });
    const e = await ensureClaim(+o.d[o.side]); if (!e) return res.status(404).json({ error: 'Este link ya no existe' });
    res.json({ path: '/ficha/' + e.token });
  } catch (e) { next(e); }
}));
app.post('/api/public/optin/:token/join', asTenant(byOptin, async (req, res, next) => {
  try {
    if (limited(req, 'optinjoin', 10, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' });
    const o = await optinByToken(req.params.token); if (!o || !o.d.quest) return res.status(404).json({ error: 'Este link ya no existe' });
    if (o.d.optin[o.side].answer !== 'si') return res.status(409).json({ error: 'Primero respondé si querés que te presenten' });
    const c = await liveCommunity(uidNow()); if (!c) return res.status(404).json({ error: 'La comunidad ya está completa' });
    res.json({ path: '/sumate/' + c.token + '?via=' + encodeURIComponent(req.params.token) });
  } catch (e) { next(e); }
}));
async function ensureClaim(id, renew = false) {
  const { rows } = await pool.query(`SELECT data FROM items WHERE id=$1 AND kind='contact' AND NOT (data ? 'deletedAt')`, [id]); if (!rows[0]) return null;
  const cur = rows[0].data.claim; if (cur?.token && !renew) return cur;
  const entry = { token: crypto.randomBytes(16).toString('base64url'), createdAt: new Date().toISOString() };
  await pool.query(`UPDATE items SET data = data || jsonb_build_object('claim', $2::jsonb), updated_at = now() WHERE id=$1`, [id, entry]);
  return entry;
}

// Versión de la app que sirve este servidor: una huella de los archivos de public/. Va en la página (meta red-build) y en
// cada respuesta de la API (x-red-build): si la app abierta es otra, avisa que hay una versión nueva y pide actualizar.
const BUILD = sha256(['index.html', 'i18n.js', 'en.js', 'app.js', 'core.js', 'ext.js', 'pro.js', 'tour.js', 'styles.css', 'sw.js'].map((f) => { try { return fs.readFileSync(path.join(__dirname, 'public', f)); } catch (e) { return ''; } }).join('|')).slice(0, 12);
// Decidir con un toque (desde el aviso, el mail o WhatsApp): el link firmado es la llave, no hace falta la sesión
app.get('/ok/:token', (req, res) => res.sendFile(path.join(__dirname, 'public', 'ok.html')));
// Recibos de presentación: la clave pública de esta instalación y una forma de comprobar uno. No hay listado: el recibo
// lo tiene quien participó, y comprobarlo no guarda ni devuelve nada que no esté ya en el recibo.
// La puerta: el agente de otra persona (Claude u otro) le pide caminos al de alguien de acá. La dirección es la llave y
// es para una sola persona; no hay listado de puertas ni de agentes. GET devuelve la tarjeta firmada (de quién es, qué
// se puede pedir, con qué reglas); POST habla MCP con cuatro herramientas. Ninguna decide por el dueño.
const doorOf = async (req) => (/^[0-9a-f]{48}$/.test(req.params.token) ? runAs(0, () => agents.doorByToken(req.params.token)) : null);
app.get('/puerta/:token', async (req, res, next) => { try {
  if (limited(req, 'door', 300, 3600e3)) return res.status(429).json({ error: 'Too many requests' });
  const link = await doorOf(req); if (!link) return res.status(404).json({ error: 'This door is closed.' });
  res.set('cache-control', 'no-store').set('referrer-policy', 'no-referrer').json(await runAs(0, () => agents.doorCard(link, rp(req).origin)));
} catch (e) { next(e); } });
app.post('/puerta/:token', async (req, res) => { try {
  if (limited(req, 'door', 300, 3600e3)) return res.status(429).json(rpcErr(null, -32000, 'Too many requests'));
  const link = await doorOf(req); if (!link) return res.status(404).json(rpcErr(null, -32001, 'This door is closed.'));
  const owner = (await runAs(0, () => agents.doorCard(link, rp(req).origin))).agent;
  const host = { info: { name: 'red-door', title: `Red · ${owner}`, version: require('./package.json').version },
    instructions: `This is a door into the warm-introduction network of ${owner || 'one person'}, opened for ${link.name || 'one person'}. You can ask whether their network reaches someone who fits a need (find_path), see the paths (list_paths), pick one (pick_path) and report whether an introduction was useful (report_outcome). Answers are coarse: a path exists or not, never who. A person is named only after they agreed to that introduction. A human decides every introduction, so paths may take hours to appear. Do not name specific people in an ask.`,
    list: () => agents.doorTools().map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: { title: t.title, readOnlyHint: !t.write, destructiveHint: false, idempotentHint: !t.write, openWorldHint: true } })),
    call: (name, args) => runAs(0, () => agents.doorCall(link, name, args)) };
  const batch = Array.isArray(req.body); const out = [];
  for (const m of (batch ? req.body : [req.body]).slice(0, 20)) { const r = await mcpServe(m, host); if (r) out.push(r); }
  if (!out.length) return res.status(202).end();
  res.json(batch ? out : out[0]);
} catch (e) { console.error('puerta', e); res.status(500).json(rpcErr(null, -32603, 'Internal error')); } });
app.all('/puerta/:token', (req, res) => res.status(405).set('Allow', 'GET, POST').json({ error: 'GET or POST' }));
// La misma puerta para un agente que habla A2A (Agent2Agent 1.0): su tarjeta, y un punto de entrada JSON-RPC donde un
// pedido es una tarea. Las reglas son las mismas que por MCP: nada decide por el dueño.
const doorBase = (req) => rp(req).origin + '/puerta/' + req.params.token;
app.get('/puerta/:token/.well-known/agent-card.json', async (req, res, next) => { try {
  if (limited(req, 'door', 300, 3600e3)) return res.status(429).json({ error: 'Too many requests' });
  const link = await doorOf(req); if (!link) return res.status(404).json({ error: 'This door is closed.' });
  res.set('cache-control', 'no-store').set('referrer-policy', 'no-referrer').json(await runAs(0, () => agents.doorA2ACard(link, doorBase(req))));
} catch (e) { next(e); } });
app.post('/puerta/:token/a2a', async (req, res) => { try {
  if (limited(req, 'door', 300, 3600e3)) return res.status(429).json(rpcErr(null, -32000, 'Too many requests'));
  const link = await doorOf(req); if (!link) return res.status(404).json(rpcErr(null, -32001, 'This door is closed.'));
  res.set('cache-control', 'no-store').set('A2A-Version', makeAgents.A2A_VERSION).json(await runAs(0, () => agents.doorA2A(link, req.body, req.headers['a2a-version'] || req.query['A2A-Version'])));
} catch (e) { console.error('puerta a2a', e); res.status(500).json(rpcErr(null, -32603, 'Internal error')); } });
app.get('/recibo', (req, res) => res.sendFile(path.join(__dirname, 'public', 'recibo.html')));
app.get('/api/public/receipts/key', async (req, res, next) => { try { res.json({ alg: 'Ed25519', key: await runAs(0, () => agents.receiptPublicKey()) }); } catch (e) { next(e); } });
app.post('/api/public/receipts/verify', async (req, res, next) => { try { if (limited(req, 'receipt', 60, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' }); const p = await runAs(0, () => agents.checkReceiptFull(String((req.body || {}).receipt || ''))); res.json(p ? { valid: true, ...p } : { valid: false }); } catch (e) { next(e); } });
app.get('/api/public/decide/:token', async (req, res, next) => { try { if (limited(req, 'decide', 120, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' }); res.json(i18n.resolveAll(await runAs(0, () => agents.decisionView(req.params.token)), req.lang)); } catch (e) { e.status ? res.status(e.status).json({ error: e.message }) : next(e); } });
app.post('/api/public/decide/:token', async (req, res, next) => { try { if (limited(req, 'decide', 60, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' }); { const r = await runAs(0, () => agents.decide(req.params.token, req.body || {})); res.json({ ...r, done: r.done ? req.__(r.done) : '' }); }; } catch (e) { e.status ? res.status(e.status).json({ error: e.message }) : next(e); } });
app.post('/api/public/act/:token', jsonTiny, async (req, res, next) => { try {
  if (limited(req, 'act', 120, 3600e3)) return res.status(429).json({ error: 'Probá de nuevo en un rato' });
  const a = lib.readAct(await actSecret(), req.params.token); const u = a && a.u ? await userById(a.u) : null;
  if (!a || a.k === 'mailoff' || (a.u && (!u || u.status !== 'active'))) return res.status(404).json({ error: 'Este aviso ya venció. Abrí Red para hacerlo.' });
  if (a.u) touchSeen(u); else touchOwner(); // resolver desde el aviso cuenta como haber pasado por Red
  const lang = (await runAs(a.u, () => getSetting('lang'))) || 'es';
  res.json({ done: String(i18n.resolve(await runAs(a.u, () => actFromNotice(a, req.body?.choice === 'yes')), lang)) });
} catch (e) { next(e); } });
// El link de cada mail para no recibir más: una página con un botón (un GET no cambia nada: hay programas de mail que abren los links solos)
const mailOffPage = (req, title, body, form) => `<!doctype html><html lang="${req.lang === 'en' ? 'en' : 'es'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Red</title><body style="font-family:system-ui,sans-serif;max-width:420px;margin:12vh auto;padding:0 20px;line-height:1.5"><h1 style="font-size:20px">${title}</h1><p>${body}</p>${form}</body></html>`;
const mailOffUser = async (req) => { const a = lib.readAct(await actSecret(), req.params.token); return a && a.k === 'mailoff' && (!a.u || (await userById(a.u))) ? a : null; };
app.get('/avisos-mail/:token', async (req, res, next) => { try {
  const __ = req.__; res.set('cache-control', 'no-store');
  if (!(await mailOffUser(req))) return res.status(404).send(mailOffPage(req, __('Este link ya no sirve'), __('Los avisos por mail se apagan también desde Red, en Ajustes → Avisos.'), ''));
  res.send(mailOffPage(req, __('¿No recibir más mails de Red?'), __('Dejan de llegarte el resumen de la semana y los avisos de cuando alguien te contesta. Tu cuenta y tu red quedan como están.'), `<form method="post"><button style="font:inherit;padding:10px 16px;border-radius:10px;border:0;background:#111;color:#fff">${__('No recibir más mails')}</button></form>`));
} catch (e) { next(e); } });
app.post('/avisos-mail/:token', async (req, res, next) => { try {
  const __ = req.__; if (limited(req, 'mailoff', 30, 3600e3)) return res.status(429).send(mailOffPage(req, 'Red', __('Probá de nuevo en un rato'), ''));
  const a = await mailOffUser(req); if (!a) return res.status(404).send(mailOffPage(req, __('Este link ya no sirve'), __('Los avisos por mail se apagan también desde Red, en Ajustes → Avisos.'), ''));
  await runAs(a.u, () => setSetting('mailNotif', false));
  res.set('cache-control', 'no-store').send(mailOffPage(req, __('Listo: no te llegan más mails de Red'), __('Si cambiás de idea, se vuelven a prender en Ajustes → Avisos.'), ''));
} catch (e) { next(e); } });
app.use('/api', (req, res, next) => { res.set('x-red-build', BUILD).set('cache-control', 'no-store'); next(); }); // los datos de cada uno no se guardan en ningún caché intermedio
app.get('/api/version', (req, res) => res.json({ build: BUILD }));
app.use('/api', (req, res, next) => authed(req).then((who) => {
  if (!who) return res.status(401).json({ error: 'No autorizado' });
  if (who.uid) touchSeen(who.user); else touchOwner();
  als.run({ uid: who.uid, user: who.user || null, route: req.path.replace(/^\//, ''), lang: req.cookies?.red_lang ? req.lang : undefined }, () => {
    // se guarda el idioma de la app para los avisos y las tareas de fondo
    if (req.cookies?.red_lang) getSetting('lang').then((cur) => ((cur || 'es') !== req.lang ? setSetting('lang', req.lang) : null)).catch(() => {});
    next();
  });
}, next));
const adminOnly = (req, res, next) => (isAdmin() ? next() : res.status(403).json({ error: 'Solo quien administra esta Red puede hacer eso' }));
// Red extendida: "es la misma / no es" y pedir una intro desde la app. Van después del login: antes de él no hay
// sesión, así que cualquiera podía escribir "es la misma" en la Red de quien administra.
app.post('/api/ext/same', async (req, res, next) => {
  try {
    const ks = [...new Set([].concat(req.body.ks || []).map(String))].filter((k) => /^[0-9a-f]{16}$/.test(k)).slice(0, 20);
    if (!ks.length) return res.status(400).json({ error: 'Falta la persona' });
    const id = req.body.id == null ? null : Math.trunc(+req.body.id) || 0;
    if (id > 0 && !(await pool.query(`SELECT 1 FROM items WHERE id=$1 AND kind='contact' AND NOT (data ? 'deletedAt')`, [id])).rows[0]) return res.status(404).json({ error: 'Ese contacto no existe' });
    const cur = { ...((await getSetting('extSame')) || {}) };
    ks.forEach((k) => { delete cur[k]; if (id != null) cur[k] = Math.max(0, id); });
    await setSetting('extSame', Object.fromEntries(Object.entries(cur).slice(-5000)));
    res.json({ ok: true });
  } catch (e) { next(e); }
});
app.post('/api/ext/ask', async (req, res, next) => {
  try {
    const me = uidNow(); const to = Math.trunc(+req.body.member); const k = String(req.body.k || '');
    if (!/^[0-9a-f]{16}$/.test(k) || !Number.isInteger(to) || to === me) return res.status(400).json({ error: 'Falta a quién' });
    if (!(await membersFor()).list.some((x) => x.member === to)) return res.status(404).json({ error: 'Esa red no está a tu alcance' });
    const net = await memberNetwork(to); const pv = net.priv.find((x) => sha256(['same', me, to, x.id].join(':')).slice(0, 16) === k);
    if (!pv) return res.status(404).json({ error: 'Esa persona ya no está en su red' });
    const open = (await extAsks()).find((a) => a.from === me && a.to === to && a.pid === pv.id && ['pendiente', 'aceptada'].includes(a.state));
    if (open) return res.json({ id: open.id, state: open.state, existing: true });
    const a = { from: me, to, pid: pv.id, k, why: String(req.body.why || '').replace(/\s+/g, ' ').trim().slice(0, 300), desc: String(req.body.desc || '').slice(0, 160), at: new Date().toISOString(), state: 'pendiente' };
    const id = (await gq(`INSERT INTO items(kind,data) VALUES ('extask',$1) RETURNING id`, [a])).rows[0].id;
    extNotify(to, { title: tx('{0} te pide una presentación', await userName(me)), body: a.why ? tx('Para: {0}', a.why.slice(0, 90)) : tx('A alguien de tu red') });
    res.json({ id, state: a.state });
  } catch (e) { next(e); }
});
app.post('/api/ext/ask/:id/answer', async (req, res, next) => {
  try {
    const me = uidNow(); const a = (await extAsks()).find((x) => x.id === +req.params.id && x.to === me);
    if (!a) return res.status(404).json({ error: 'Ese pedido ya no existe' });
    await syncExtAsk(a); if (a.state !== 'pendiente') return res.status(409).json({ error: 'Eso ya fue contestado' });
    const fromName = await userName(a.from);
    if (!req.body.ok) { Object.assign(a, { state: 'rechazada', why: 'Prefirió no hacerla.' }); await saveExtAsk(a); return res.json({ ok: true, state: a.state }); }
    // quien pide, como contacto de esta red: quien la invitó (host) o alguien que llegó por acá antes; si no, se crea
    const key = 'u' + a.from; const find = async (cond, params) => (await pool.query(`SELECT id FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt') AND ${cond} LIMIT 1`, params)).rows[0]?.id;
    const asker = (a.from === 0 ? await find(`(data->>'host')::boolean IS TRUE`, []) : null) || (await find(`data->>'peerNode'=$1`, [key]))
      || (await insert('contact', { name: fromName, closeness: 2, peerNode: key, metAt: localDate(), notes: 'Te pidió una presentación desde Red.', source: 'extendida', methods: [], rubros: [] })).id;
    const intro = await insert('intro', { a: asker, b: a.pid, type: 'puntual', reason: a.why || `Pedido de ${fromName} desde la red extendida`, date: localDate(), status: 'consultando', aAsked: true, aOk: true, aAskedAt: localDate(), source: 'extendida',
      optin: { b: { token: crypto.randomBytes(16).toString('base64url'), createdAt: new Date().toISOString(), why: a.why || '' } } });
    Object.assign(a, { state: 'aceptada', intro: intro.id, acceptedAt: new Date().toISOString() }); await saveExtAsk(a);
    extNotify(a.from, { title: tx('{0} aceptó presentarte', await userName(me)), body: tx('Le está preguntando a la persona. Te aviso cuando conteste.') });
    res.json({ ok: true, state: a.state, intro: intro.id });
  } catch (e) { next(e); }
});

// ---------- pedidos a Claude en segundo plano ----------
// Con el header "x-job: 1", un pedido a Claude contesta al toque con un id y sigue corriendo acá; el cliente
// consulta /api/jobs/:id. Así podés cambiar de pantalla, o el teléfono puede dormir la app, sin perder la respuesta.
// La ruta corre igual que siempre: solo se captura lo que manda con res.status/res.json en vez de enviarlo.
const jobs = new Map(); const JOB_TTL = 60 * 60e3;
const JOB_RE = /^\/api\/(ai\/[a-z-]+|digest)$/;
app.use((req, res, next) => {
  if (req.method !== 'POST' || req.get('x-job') !== '1' || !JOB_RE.test(req.path)) return next();
  const now = Date.now(); for (const [k, j] of jobs) if (now - j.at > JOB_TTL) jobs.delete(k);
  const id = crypto.randomUUID(); const job = { status: 'running', at: now, uid: uidNow() }; jobs.set(id, job);
  res.status(202).json({ jobId: id });
  let code = 200;
  res.status = (c) => { code = c; return res; };
  res.json = res.send = (body) => {
    if (job.status === 'running') Object.assign(job, code < 400 ? { status: 'done', result: body } : { status: 'error', error: body?.error || 'Error de Claude' }, { at: Date.now() });
    return res;
  };
  next();
});
app.get('/api/jobs/:id', (req, res) => {
  const j = jobs.get(req.params.id);
  if (!j || j.uid !== uidNow()) return res.status(404).json({ error: 'Se perdió el pedido a Claude (se reinició el servidor). Probá de nuevo.' });
  res.json(j.status === 'done' ? { status: 'done', result: j.result } : j.status === 'error' ? { status: 'error', error: j.error } : { status: 'running' });
});


// ---------- administración (solo el dueño): invitados, invitaciones, privacidad y uso de IA ----------
// Precio estimado por millón de tokens: [entrada, salida, lectura de cache]. La escritura de cache cuesta 1,25× la entrada.
const PRICES = { 'claude-fable-5-2': [8, 40, 0.2], 'claude-fable-5-1': [10, 50, 1], 'claude-fable-5': [10, 50, 1], 'claude-opus-5-5': [4, 20, 0.2], 'claude-opus-5': [5, 25, 0.5], 'claude-opus-4-8': [5, 25, 0.5], 'claude-opus-4-7': [5, 25, 0.5], 'claude-opus-4-6': [5, 25, 0.5],
  'claude-sonnet-5-5': [2, 10, 0.1], 'claude-sonnet-5': [2, 10, 0.2], 'claude-sonnet-4-6': [3, 15, 0.3], 'claude-haiku-5-5': [0.1, 0.5, 0.01], 'claude-haiku-4-5': [1, 5, 0.1] };
// Para el presupuesto, un modelo sin precio cargado se cuenta a precio de un modelo intermedio: mejor cortar de más que no cortar
const costEst = (model, u) => costOf(model, u) ?? costOf('claude-sonnet-4-6', u);
const costOf = (model, u) => { const p = PRICES[model]; return p ? ((+u.tin || 0) * p[0] + (+u.tout || 0) * p[1] + (+u.cr || 0) * p[2] + (+u.cw || 0) * p[0] * 1.25) / 1e6 : null; };
const DEFAULT_AI_CAP = 300; // consultas a Claude por invitado y por mes
const globalAiCap = async () => { const g = await adminSetting('aiCap'); return g == null || !Number.isFinite(+g) ? DEFAULT_AI_CAP : +g; }; // 0 es un tope válido: sin IA
const aiCapOf = async (u) => (Number.isFinite(+u?.aiCap) && u.aiCap != null && u.aiCap !== '' ? +u.aiCap : globalAiCap());
const capInput = (v) => (/^\d{1,6}$/.test(String(v).trim()) ? +v : null);
async function usageMonth() {
  // follow: vueltas siguientes de un mismo pedido al copiloto (no cuentan como otra consulta). batch: pedido por lotes, a mitad de precio.
  const { rows } = await gq(`SELECT COALESCE((data->>'uid')::int, 0) AS uid, COALESCE(data->>'route', '') AS route, COALESCE(data->>'model', '') AS model, (data ? 'bg' OR data ? 'follow') AS bg, (data ? 'batch') AS batch, count(*)::int AS calls,
    COALESCE(sum((data->>'in')::bigint), 0)::float8 AS tin, COALESCE(sum((data->>'out')::bigint), 0)::float8 AS tout, COALESCE(sum((data->>'cr')::bigint), 0)::float8 AS cr, COALESCE(sum((data->>'cw')::bigint), 0)::float8 AS cw
    FROM items WHERE kind='usage' AND created_at >= date_trunc('month', now()) GROUP BY 1, 2, 3, 4, 5`);
  return rows.map((r) => { const k = r.batch ? 0.5 : 1; const c = costOf(r.model, r); return { ...r, cost: c == null ? null : c * k, est: costEst(r.model, r) * k }; });
}
// counted: las consultas que cuentan para el tope (las tareas automáticas no)
// ---------- presupuesto de IA ----------
// aiBudget: tope en dólares por mes para toda la instalación (vos y tus invitados). Al 80 % avisa; al 100 % se pausan las tareas
// automáticas y la IA de los invitados, y lo que pedís vos sigue salvo que elijas el corte total (aiBudgetHard).
// El gasto es una estimación con precios de lista: el número exacto y el corte de verdad están en la consola de Anthropic.
const DEFAULT_CAP_USD = 5; // tope en dólares por invitado y por mes, además del de consultas
let spend = { at: 0, month: '', total: 0, by: new Map() };
const monthKey = () => new Date().toISOString().slice(0, 7);
async function monthSpend() {
  if (Date.now() - spend.at < 60e3 && spend.month === monthKey()) return spend;
  const by = new Map(); let total = 0;
  (await usageMonth()).forEach((r) => { total += r.est; by.set(r.uid, (by.get(r.uid) || 0) + r.est); });
  return (spend = { at: Date.now(), month: monthKey(), total, by });
}
const guestCapUsd = async () => { const v = await adminSetting('aiCapUsd'); return v === 'none' ? null : v == null ? DEFAULT_CAP_USD : +v; };
const budgetErr = (msg) => Object.assign(new Error(msg), { status: 429, budget: true });
let budgetNoticed = '';
async function budgetNotice(level, spent, budget) {
  const key = `${monthKey()}:${level}`; if (budgetNoticed === key) return; budgetNoticed = key;
  const prev = await adminSetting('aiBudgetNoticed'); if (prev === key || (level === 80 && prev === `${monthKey()}:100`)) return;
  await runAs(0, async () => {
    await setSetting('aiBudgetNoticed', key);
    await pushAll(level === 100 ? { title: tx('IA: llegaste al presupuesto del mes'), body: tx('Van US$ {0} de {1}. Quedan en pausa las tareas automáticas y la IA de los invitados hasta el mes que viene (o hasta que lo subas).', spent.toFixed(2), budget), url: '/#/admin' }
      : { title: tx('IA: 80 % del presupuesto del mes'), body: tx('Van US$ {0} de {1}.', spent.toFixed(2), budget), url: '/#/admin' });
  });
}
// Sin elegir nada, la instalación tiene un presupuesto de IA por mes: sin eso, el gasto no tenía techo. Vacío (0) lo saca.
const AI_BUDGET_DEFAULT = +process.env.AI_BUDGET_DEFAULT || 30;
const aiBudgetOf = async () => { const v = await adminSetting('aiBudget'); return v == null ? AI_BUDGET_DEFAULT : +v || 0; };
async function budgetGate(bg) {
  const b = await aiBudgetOf(); if (!(b > 0)) return;
  const sp = await monthSpend(); const pct = sp.total / b;
  if (pct >= 0.8) budgetNotice(pct >= 1 ? 100 : 80, sp.total, b).catch((e) => console.error('aviso de presupuesto', e.message));
  if (pct < 1) return;
  if (bg) throw budgetErr('Presupuesto de IA del mes agotado: las tareas automáticas quedan en pausa.');
  if (uidNow()) throw budgetErr('La IA de esta Red llegó a su presupuesto del mes. Tu Red sigue andando sin IA y el mes que viene vuelve.');
  if (await adminSetting('aiBudgetHard')) throw budgetErr(`Llegaste al presupuesto de IA del mes (US$ ${b}). Para seguir, subilo en Resumen → Administración.`);
}
// qué salió del copiloto este mes (para ver si lo que cuesta rinde)
async function bumpAgent(add) {
  const m = monthKey(); const cur = await getSetting('agentStats'); const st = cur && cur.m === m ? cur : { m, asks: 0, proposed: 0, done: 0 };
  for (const k of ['asks', 'proposed', 'done']) st[k] += +add[k] || 0;
  await setSetting('agentStats', st);
}
const sumUsage = (rows) => rows.reduce((a, r) => ({ calls: a.calls + r.calls, counted: a.counted + (r.bg ? 0 : r.calls), tokens: a.tokens + r.tin + r.tout + r.cr + r.cw, cost: a.cost + (r.cost || 0), unpriced: a.unpriced || r.cost == null }), { calls: 0, counted: 0, tokens: 0, cost: 0, unpriced: false });
// Las conexiones MCP de una red: sus tokens con alcance "mcp", cuándo se usaron, cuánto y desde qué app
const mcpConnections = (uid) => runAs(uid, async () => (await pool.query(`SELECT id, data, created_at FROM items WHERE kind='apitoken' AND data->>'scope'='mcp' ORDER BY id`)).rows
  .map((r) => ({ id: r.id, createdAt: r.created_at, lastUsed: r.data.lastUsed || null, calls: +r.data.calls || 0, client: r.data.client || '' })));
app.get('/api/admin', adminOnly, async (req, res, next) => {
  try {
    const users = await allUsers(); const usage = await usageMonth(); const cap = await globalAiCap();
    const out = [];
    const mailOn = await mailReady();
    for (const u of users) { const net = await memberNetwork(u.id); const reach = await runAs(u.id, async () => ((await pool.query(`SELECT 1 FROM items WHERE kind='pushsub' LIMIT 1`)).rows.length ? 'push' : mailOn && u.email && (await getSetting('mailNotif')) !== false ? 'mail' : ''));
      out.push({ step: guideStep(net), reach, id: u.id, name: u.name, email: u.email, community: !!u.community, hosted: !!u.hosted, status: u.status, acceptedAt: u.acceptedAt, lastSeen: u.lastSeen || null, noticeVersion: u.notice?.v || null, vig: sharesVig(u), vigAsked: u.vig != null, names: sharesNames(u), contactId: u.contactId || null, contacts: net.total, privates: net.privates, hidden: !!net.hidden, shared: net.people.length, aiCap: u.aiCap ?? null, usage: sumUsage(usage.filter((r) => r.uid === u.id)) }); }
    const { rows: inv0 } = await pool.query(`SELECT id, data FROM items WHERE kind='invite' AND NOT (data ? 'usedAt') ORDER BY id DESC`); const inv = inv0.filter((r) => !r.data.community);
    const com = inv0.find((r) => r.data.community && r.data.owner == null && Date.parse(r.data.expiresAt) > Date.now()); // las que crean los miembros no son de quien administra
    const routes = {}; usage.forEach((r) => { const k = r.route || 'otros'; routes[k] = sumUsage([...(routes[k]?.rows || []), r]); routes[k].rows = [...(routes[k].rows || []), r]; });
    const live = out.filter((u) => u.status === 'active'); const count = (k, f) => Object.fromEntries(k.map((x) => [x, live.filter((u) => f(u) === x).length]));
    res.json({
      users: out,
      // ¿vuelven?: solo cuentas. De quien no muestra su red no se sabe en qué paso quedó.
      retention: { ...lib.retention(users.filter((u) => u.status === 'active')), steps: count(['agenda', 'cercanos', 'encuentro', 'listo'], (u) => u.step), reach: count(['push', 'mail', ''], (u) => u.reach), mailOn },
      community: com ? { id: com.id, name: com.data.name || '', max: +com.data.max || 0, uses: +com.data.uses || 0, expiresAt: com.data.expiresAt, path: com.data.sealed ? '/sumate/' + sealer.open(com.data.sealed) : '', members: users.filter((u) => u.community && u.status === 'active').length } : null,
      invites: inv.filter((r) => Date.parse(r.data.expiresAt) > Date.now()).map((r) => ({ id: r.id, name: r.data.name || '', contactId: r.data.contactId || null, createdAt: r.data.createdAt, expiresAt: r.data.expiresAt })),
      settings: { aiCap: cap, shareOthers: !!(await getSetting('shareOthers')), aiBudget: (await aiBudgetOf()) || null, aiBudgetHard: !!(await getSetting('aiBudgetHard')), aiCapUsd: await guestCapUsd(), agentFast: (await getSetting('agentFast')) !== false, pro: (await getSetting('pro')) !== false, openComms: !!(await getSetting('openComms')), myName: (await getSetting('myName')) || '', hostCard: (await getSetting('hostCard')) || {} },
      budget: { spent: usage.reduce((a, r) => a + r.est, 0) },
      agent: await (async () => { const t = { asks: 0, proposed: 0, done: 0 }; for (const uid of await tenantIds()) { const st = await runAs(uid, () => getSetting('agentStats')); if (st && st.m === monthKey()) for (const k of Object.keys(t)) t[k] += +st[k] || 0; } return t; })(),
      usage: { mine: sumUsage(usage.filter((r) => r.uid === 0)), members: sumUsage(usage.filter((r) => r.uid !== 0)), total: sumUsage(usage), routes: Object.entries(routes).map(([route, v]) => ({ route, calls: v.calls, tokens: v.tokens, cost: v.cost })).sort((a, b) => b.cost - a.cost || b.tokens - a.tokens) },
      noticeVersion: NOTICE_VERSION, sealed: sealer.on,
      // quiénes usan Red desde Claude u otra app por MCP: vos y cada cuenta activa
      mcp: lib.mcpSummary(await Promise.all([{ id: 0, name: (await getSetting('myName')) || '', owner: true }, ...users.filter((u) => u.status === 'active').map((u) => ({ id: u.id, name: u.name, email: u.email }))]
        .map(async (p) => ({ ...p, connections: await mcpConnections(p.id) })))),
    });
  } catch (e) { next(e); }
});
app.post('/api/admin/invites', adminOnly, async (req, res, next) => {
  try {
    const contactId = +req.body.contactId || null; let name = String(req.body.name || '').trim().slice(0, 120);
    // tu nombre: es lo que hace que en su red se entienda que esa ficha sos vos
    const me = String(req.body.myName || '').trim().slice(0, 80); if (me) { const prev = await getSetting('myName'); await setSetting('myName', me); if (prev !== me) await syncHostCards(prev || ''); }
    if (!(await getSetting('myName'))) return res.status(400).json({ error: 'Poné tu nombre: así te va a ver en su red' });
    if (contactId) {
      const { rows } = await pool.query(`SELECT data FROM items WHERE id=$1 AND kind='contact' AND NOT (data ? 'deletedAt')`, [contactId]);
      if (!rows[0]) return res.status(404).json({ error: 'Ese contacto no existe' });
      if (rows[0].data.memberId) return res.status(409).json({ error: 'Esa persona ya usa Red' });
      name = name || rows[0].data.name;
      await pool.query(`DELETE FROM items WHERE kind='invite' AND NOT (data ? 'usedAt') AND (data->>'contactId')::int = $1`, [contactId]); // una invitación viva por persona
    }
    const token = crypto.randomBytes(24).toString('base64url'); const now = Date.now();
    const r = await insert('invite', { hash: sha256(token), contactId, name, createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 7 * 864e5).toISOString() });
    res.json({ id: r.id, token, path: '/sumate/' + token, expiresAt: r.expiresAt, name });
  } catch (e) { next(e); }
});
// Comunidad: un solo link para que se sume todo un grupo (una cohorte, una asociación). Cada uno tiene su Red y su
// agente; sus agentes se hablan entre sí desde el primer minuto. Nadie ve la red de nadie, tampoco quien la organiza.
app.post('/api/admin/community', adminOnly, async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim().slice(0, 80); if (!name) return res.status(400).json({ error: 'Ponele un nombre a la comunidad' });
    if (!(await getSetting('myName'))) return res.status(400).json({ error: 'Poné tu nombre: así te va a ver en su red' });
    const max = Math.min(500, Math.max(2, Math.round(+req.body.max) || 100)); const days = Math.min(90, Math.max(1, Math.round(+req.body.days) || 30));
    await pool.query(`DELETE FROM items WHERE kind='invite' AND (data->>'community')::boolean IS TRUE AND NOT (data ? 'owner')`); // un link vivo por vez: el anterior deja de servir
    const token = crypto.randomBytes(24).toString('base64url'); const now = Date.now();
    await insert('invite', { hash: sha256(token), sealed: sealer.seal(token), community: true, name, max, uses: 0, createdAt: new Date(now).toISOString(), expiresAt: new Date(now + days * 864e5).toISOString() });
    if ((await getSetting('pro')) === false) await setSetting('pro', true); // sin la red de agentes, una comunidad no tiene sentido
    res.json({ path: '/sumate/' + token, name, max });
  } catch (e) { next(e); }
});
app.delete('/api/admin/community', adminOnly, async (req, res, next) => { try { await pool.query(`DELETE FROM items WHERE kind='invite' AND (data->>'community')::boolean IS TRUE AND NOT (data ? 'owner')`); res.json({ ok: true }); } catch (e) { next(e); } });
app.delete('/api/admin/invites/:id', adminOnly, async (req, res, next) => { try { await pool.query(`DELETE FROM items WHERE id=$1 AND kind='invite' AND NOT (data ? 'usedAt')`, [+req.params.id]); res.json({ ok: true }); } catch (e) { next(e); } });
app.put('/api/admin/users/:id', adminOnly, async (req, res, next) => {
  try {
    const u = await userById(+req.params.id); if (!u) return res.status(404).json({ error: 'No existe' });
    const patch = {};
    if (['active', 'paused'].includes(req.body.status)) patch.status = req.body.status;
    if ('aiCap' in req.body) { const none = req.body.aiCap === null || req.body.aiCap === ''; if (!none && capInput(req.body.aiCap) == null) return res.status(400).json({ error: 'El tope tiene que ser un número' }); patch.aiCap = none ? null : capInput(req.body.aiCap); }
    await pool.query(`UPDATE items SET data = data || $2::jsonb, updated_at = now() WHERE id=$1 AND kind='user'`, [u.id, patch]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
// Olvidó su contraseña: un link de un solo uso (24 horas) para que elija una nueva. Quien administra nunca la ve.
app.post('/api/admin/users/:id/reset', adminOnly, async (req, res, next) => {
  try { const u = await userById(+req.params.id); if (!u) return res.status(404).json({ error: 'No existe' }); res.json(await issueReset(u.id, 'admin')); } catch (e) { next(e); }
});
// Atar a alguien que usa Red (o una invitación sin usar) a una ficha que ya tenías. Si la ficha ya es de otra persona
// que usa Red, no se puede: serían dos cuentas en una misma ficha.
async function ownContact(id, uid = null) {
  const { rows } = await pool.query(`SELECT id, data FROM items WHERE id=$1 AND kind='contact' AND NOT (data ? 'deletedAt')`, [+id || 0]);
  if (!rows[0]) throw Object.assign(new Error('Ese contacto no existe'), { status: 404 });
  if (rows[0].data.memberId && +rows[0].data.memberId !== uid) throw Object.assign(new Error('Esa ficha ya es de otra persona que usa Red'), { status: 409 });
  return { id: rows[0].id, ...rows[0].data };
}
// merge (por defecto): la ficha que tenía hasta ahora (por ejemplo la que se creó sola al aceptar) se une con la elegida,
// con sus encuentros, vínculos e intros. merge: false la deja como un contacto más, ya sin cuenta.
app.put('/api/admin/users/:id/contact', adminOnly, async (req, res, next) => {
  try {
    const u = await userById(+req.params.id); if (!u) return res.status(404).json({ error: 'No existe' });
    const c = await ownContact(req.body.contactId, u.id);
    const { rows: cur } = await pool.query(`SELECT id FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt') AND (data->>'memberId')::int = $1 AND id <> $2`, [u.id, c.id]);
    if (req.body.merge === false) { if (cur.length) await pool.query(`UPDATE items SET data = data - 'memberId', updated_at = now() WHERE id = ANY($1)`, [cur.map((r) => r.id)]); }
    else for (const r of cur) await mergeContacts(c.id, r.id, { member: u.id });
    const contactId = await linkMember(u.id, c.id, u.name, u.email);
    await gq(`UPDATE items SET data = data || jsonb_build_object('contactId', $2::int) WHERE id=$1 AND kind='user'`, [u.id, contactId]);
    await pool.query(`DELETE FROM items WHERE kind='invite' AND NOT (data ? 'usedAt') AND (data->>'contactId')::int = $1`, [contactId]); // ya usa Red
    res.json({ ok: true, contactId, merged: req.body.merge === false ? 0 : cur.length });
  } catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); next(e); }
});
// Una invitación que todavía no se usó: al aceptarla, la persona queda atada a esa ficha en vez de crear una nueva
app.put('/api/admin/invites/:id', adminOnly, async (req, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT id, data FROM items WHERE id=$1 AND kind='invite' AND NOT (data ? 'usedAt')`, [+req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Esa invitación ya no está' });
    let contactId = null;
    if (req.body.contactId) {
      contactId = (await ownContact(req.body.contactId)).id;
      await pool.query(`DELETE FROM items WHERE kind='invite' AND NOT (data ? 'usedAt') AND (data->>'contactId')::int = $1 AND id <> $2`, [contactId, rows[0].id]); // una invitación viva por persona
    }
    await pool.query(`UPDATE items SET data = data || jsonb_build_object('contactId', $2::int), updated_at = now() WHERE id=$1`, [rows[0].id, contactId]);
    res.json({ ok: true, contactId });
  } catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); next(e); }
});
// Borra la cuenta de un invitado y toda su red. En la red del dueño sigue como contacto, ya sin cuenta.
async function deleteUser(uid) {
  await gq(`DELETE FROM items WHERE kind IN ('session','pwreset') AND (data->>'uid')::int = $1`, [uid]);
  await gq(`DELETE FROM items WHERE id=$1 AND kind='user'`, [uid]);
  await gq(`DROP SCHEMA IF EXISTS ${schemaOf(uid)} CASCADE`);
  await gq(`UPDATE items SET data = data - 'memberId', updated_at = now() WHERE kind='contact' AND (data->>'memberId')::int = $1`, [uid]);
  for (const x of await allUsers()) if ((x.friends || []).map(Number).includes(uid)) await setFriends(x.id, (xs) => xs.filter((y) => y !== uid));
  await gq(`DELETE FROM items WHERE kind='invite' AND (data->>'friend')::boolean IS TRUE AND (data->>'owner')::int = $1 AND NOT (data ? 'usedAt')`, [uid]);
  // las comunidades que organizaba: su link deja de servir (quienes se sumaron siguen conectados entre sí)
  await gq(`UPDATE items SET data = data || '{"revoked": true}'::jsonb WHERE kind='invite' AND (data->>'community')::boolean IS TRUE AND (data->>'owner')::int = $1`, [uid]);
  netCache.delete(uid); tstates.delete(uid); seenAt.delete(uid);
}
app.delete('/api/admin/users/:id', adminOnly, async (req, res, next) => {
  try { const u = await userById(+req.params.id); if (!u) return res.status(404).json({ error: 'No existe' }); await deleteUser(u.id); res.json({ ok: true }); } catch (e) { next(e); }
});
// A propósito no hay forma de bajar la red completa de un invitado desde acá: el aviso que aceptó dice que el dueño
// no ve sus teléfonos, mails ni notas. Cada invitado baja sus datos desde su propio Resumen › Backups.
// renovar la clave con la que esta instalación firma lo que le manda a otras (a cada una se le avisa en la próxima llamada)
app.post('/api/admin/pro/rotate-key', adminOnly, async (req, res, next) => { try { res.json(await runAs(0, () => agents.rotateKey())); } catch (e) { next(e); } });
app.put('/api/admin/settings', adminOnly, async (req, res, next) => {
  try {
    if ('aiCap' in req.body) { if (capInput(req.body.aiCap) == null) return res.status(400).json({ error: 'El tope tiene que ser un número' }); await setSetting('aiCap', capInput(req.body.aiCap)); }
    const usd = (v) => (v === '' || v == null ? null : /^\d{1,6}([.,]\d{1,2})?$/.test(String(v).trim()) ? +String(v).trim().replace(',', '.') : NaN);
    if ('aiBudget' in req.body) { const v = usd(req.body.aiBudget); if (Number.isNaN(v)) return res.status(400).json({ error: 'El presupuesto tiene que ser un monto en dólares (o vacío para no tener)' }); await setSetting('aiBudget', v || 0); await setSetting('aiBudgetNoticed', null); budgetNoticed = ''; }
    if ('aiBudgetHard' in req.body) await setSetting('aiBudgetHard', !!req.body.aiBudgetHard);
    if ('aiCapUsd' in req.body) { const v = usd(req.body.aiCapUsd); if (Number.isNaN(v)) return res.status(400).json({ error: 'El tope tiene que ser un monto en dólares (o vacío para no tener)' }); await setSetting('aiCapUsd', v || 'none'); }
    if ('agentFast' in req.body) await setSetting('agentFast', !!req.body.agentFast);
    if ('pro' in req.body) await setSetting('pro', !!req.body.pro);
    if ('openComms' in req.body) await setSetting('openComms', !!req.body.openComms); // la página pública para crear una comunidad
    if ('hostCard' in req.body) {
      const b = req.body.hostCard || {}; const card = {};
      for (const [k, max] of Object.entries(HOST_CARD)) { const v = String(b[k] || '').trim().slice(0, max); if (v) card[k] = v; }
      if (card.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(card.email)) return res.status(400).json({ error: 'Ese mail no parece válido' });
      if (card.phone && core.digits(card.phone).length < 6) return res.status(400).json({ error: 'Ese teléfono no parece válido' });
      await setSetting('hostCard', card); await syncHostCards();
    }
    if ('shareOthers' in req.body) {
      const on = !!req.body.shareOthers, was = !!(await getSetting('shareOthers'));
      await setSetting('shareOthers', on);
      if (on && !was) { // cambia lo que aceptaron al crear la cuenta: se les avisa
        const host = await hostName();
        for (const u of (await allUsers()).filter((x) => x.status === 'active')) runAs(u.id, () => pushAll({ title: tx('Cambió quién ve tu red'), body: tx('Desde ahora los otros invitados de {0} también ven tu red (nombre, rubro, qué ofrece y ciudad). Mirá Ajustes › Tu cuenta.', host), url: '/#/ajustes/cuenta' })).catch(() => {});
      }
    }
    res.json({ ok: true });
  } catch (e) { next(e); }
});
// La cuenta de un invitado: qué se comparte de su red, y borrarla
app.get('/api/account', async (req, res, next) => {
  try {
    if (isAdmin()) return res.json({ admin: true });
    const u = als.getStore().user; const net = await memberNetwork(u.id);
    res.json({ admin: false, sealed: sealer.on, name: u.name, email: u.email, host: await hostName(), shared: net.people.length, privates: net.privates, shareOthers: !!(await adminSetting('shareOthers')), acceptedAt: u.acceptedAt, vig: sharesVig(u), vigAsked: u.vig != null, names: sharesNames(u), community: !!u.community, hosted: !!u.hosted, netShare: sharesNet(u) });
  } catch (e) { next(e); }
});// Quien entró con el link de la comunidad: mostrarle o no su red a quien organiza (empresa, rubro, qué ofrece, ciudad y
// cercanía de cada contacto; sin nombres, teléfonos, mails ni notas)
app.post('/api/account/share', async (req, res, next) => {
  try {
    const u = als.getStore().user; if (isAdmin() || !u.community || u.hosted) return res.status(400).json({ error: 'Esto lo elige quien entró con el link de la comunidad' });
    const on = req.body.on === true;
    await gq(`UPDATE items SET data = data || $2::jsonb WHERE id=$1 AND kind='user'`, [u.id, { netShare: on, netShareAt: new Date().toISOString() }]);
    netCache.delete(u.id); memCache.clear();
    if (on) runAs(0, () => pushAll({ title: tx('{0} te muestra su red', u.name), body: tx('Ya la ves en la red extendida, sin nombres.'), url: '/#/extendida' })).catch(() => {});
    res.json({ ok: true, netShare: on });
  } catch (e) { next(e); }
});

// Compartir o no con quien te invitó si estás en contacto con cada persona (en rangos). Aceptarlo es aceptar el aviso 2.
app.post('/api/account/vig', async (req, res, next) => {
  try {
    if (isAdmin()) return res.status(400).json({ error: 'Esto lo elige cada invitado' });
    const on = req.body.on === true; const u = als.getStore().user;
    const patch = on ? { vig: true, notice: { v: Math.max(VIG_NOTICE, +u.notice?.v || 0), at: new Date().toISOString() } } : { vig: false };
    await gq(`UPDATE items SET data = data || $2::jsonb WHERE id=$1 AND kind='user'`, [u.id, patch]);
    netCache.delete(u.id); res.json({ ok: true, vig: on });
  } catch (e) { next(e); }
});
// Mostrarle o no a quien te invitó el nombre de cada contacto. Apagado si nadie lo prende; solo lo elige el invitado.
app.post('/api/account/names', async (req, res, next) => {
  try {
    if (isAdmin()) return res.status(400).json({ error: 'Esto lo elige cada invitado' });
    const on = req.body.on === true; const u = als.getStore().user;
    await gq(`UPDATE items SET data = data || $2::jsonb WHERE id=$1 AND kind='user'`, [u.id, { names: on }]);
    netCache.delete(u.id); res.json({ ok: true, names: on });
  } catch (e) { next(e); }
});
// Del lado del invitado, lo mismo que hace quien administra con su ficha: quien lo invitó (la ficha "host", que se crea
// sola al aceptar) se ata a un contacto que ya tenía. Por defecto se unen las dos; sin unir, la de antes queda como un
// contacto más. La ficha host no cuenta como "su red" (quien lo invitó no se ve a sí mismo en su red extendida).
app.put('/api/account/host', async (req, res, next) => {
  try {
    if (isAdmin()) return res.status(400).json({ error: 'Esto es para quien fue invitado' });
    const { rows } = await pool.query(`SELECT id, data FROM items WHERE id=$1 AND kind='contact' AND NOT (data ? 'deletedAt')`, [+req.body.contactId || 0]);
    if (!rows[0]) return res.status(404).json({ error: 'Ese contacto no existe' });
    if (rows[0].data.peerNode) return res.status(409).json({ error: 'Esa ficha ya es de otra persona que usa Red' });
    const cid = rows[0].id;
    const { rows: cur } = await pool.query(`SELECT id FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt') AND (data->>'host')::boolean IS TRUE AND id <> $1`, [cid]);
    if (req.body.merge === false) { if (cur.length) await pool.query(`UPDATE items SET data = data - 'host', updated_at = now() WHERE id = ANY($1)`, [cur.map((r) => r.id)]); }
    else for (const r of cur) await mergeContacts(cid, r.id);
    await pool.query(`UPDATE items SET data = data || jsonb_build_object('host', true, 'closeness', GREATEST(COALESCE((data->>'closeness')::int, 2), 4)), updated_at = now() WHERE id=$1`, [cid]);
    netCache.delete(uidNow());
    res.json({ ok: true, contactId: cid, merged: req.body.merge === false ? 0 : cur.length });
  } catch (e) { next(e); }
});
// Para poblar su red más rápido: la gente que quien administra marcó en su red que el invitado conoce. Solo lo que marcó
// él (SEED_SOURCES: a mano en la ficha, confirmado en el grafo, una intro que hizo, el copiloto con su OK, o "te lo
// presentó"); nunca lo que se deduce solo (estar en el mismo encuentro o grupo de WhatsApp, vínculos sin origen).
// Solo los nombres: ni teléfonos, ni mails, ni notas. Nunca los privados ni quien pidió no ser ofrecido.
// k: una clave opaca por persona (no es el id de la red del dueño).
const SEED_SOURCES = ['manual', 'grafo', 'intro', 'presentado', 'copiloto'];
async function seedCandidates(u) {
  if (!u.contactId) return [];
  return runAs(0, async () => {
    const cid = +u.contactId; const ids = new Set();
    (await pool.query(`SELECT data FROM items WHERE kind='relation' AND (data->>'a' = $1 OR data->>'b' = $1) AND data->>'source' = ANY($2)`, [String(cid), SEED_SOURCES])).rows.forEach((r) => ids.add(+r.data.a === cid ? +r.data.b : +r.data.a));
    (await pool.query(`SELECT id FROM items WHERE kind='contact' AND data->>'introducedBy' = $1`, [String(cid)])).rows.forEach((r) => ids.add(r.id));
    const me = (await pool.query(`SELECT data->>'introducedBy' AS by FROM items WHERE id=$1 AND kind='contact'`, [cid])).rows[0]; if (me && +me.by) ids.add(+me.by);
    ids.delete(cid); if (!ids.size) return [];
    const { rows } = await pool.query(`SELECT id, data FROM items WHERE kind='contact' AND id = ANY($1) AND NOT (data ? 'deletedAt') ORDER BY id`, [[...ids]]);
    return rows.filter((r) => r.data.name && !r.data.private && !r.data.noOffer && +r.data.memberId !== u.id).map((r) => ({ k: sha256(u.id + ':' + r.id).slice(0, 16), n: String(r.data.name).slice(0, 120), id: r.id })); // id: no sale del servidor
  });
}
// Las que todavía no tiene en su red (por nombre: igual, en otro orden o con apodo) ni ya agregó o descartó
async function pendingSeeds(u) {
  const list = await seedCandidates(u); if (!list.length) return [];
  const seen = new Set((await getSetting('seedSeen')) || []);
  const { rows } = await pool.query(`SELECT data->>'name' AS n FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt')`);
  const ni = core.nameIndex(rows.filter((r) => r.n), (r) => r.n);
  const has = (name) => { const { parts, list: near } = ni.near(name); return near.some(([, p2]) => core.nameSim(parts, p2) >= 0.95); };
  return list.filter((x) => !seen.has(x.k) && !has(x.n));
}
app.get('/api/account/seeds', async (req, res, next) => {
  try { if (isAdmin()) return res.json({ list: [] }); res.json({ from: await hostName(), list: (await pendingSeeds(als.getStore().user)).map(({ k, n }) => ({ k, n })) }); } catch (e) { next(e); }
});
// add: las que conoce (se crea su ficha, solo con el nombre, y el vínculo con quien lo invitó); skip: las que no.
// La ficha lleva seedK (la clave opaca de esa sugerencia): así quien lo invitó la ve como "en común" aunque no tenga
// teléfono ni mail, y no termina pidiendo una intro a alguien que ya conoce. Se le avisa a quiénes sumó (el aviso lo dice).
app.post('/api/account/seeds', async (req, res, next) => {
  try {
    if (isAdmin()) return res.status(400).json({ error: 'Esto es para quien fue invitado' });
    const u = als.getStore().user; const list = await pendingSeeds(u); const byK = new Map(list.map((x) => [x.k, x]));
    const add = [...new Set([].concat(req.body.add || []).map(String))].filter((k) => byK.has(k)); const skip = [].concat(req.body.skip || []).map(String).filter((k) => byK.has(k));
    const host = (await pool.query(`SELECT id FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt') AND (data->>'host')::boolean IS TRUE ORDER BY id LIMIT 1`)).rows[0];
    const from = await hostName(); let created = 0;
    for (const k of add) {
      const c = await insert('contact', { name: byK.get(k).n, closeness: 2, source: 'invitacion', notes: `Te lo sugirió ${from} al sumarte a Red.`, methods: [], rubros: [], seedK: k }); created++;
      if (host) await insert('relation', { a: host.id, b: c.id, source: 'invitacion', date: localDate() });
    }
    await setSetting('seedSeen', [...new Set([...((await getSetting('seedSeen')) || []), ...add, ...skip])].slice(-5000));
    if (created) {
      scheduleTagging(); netCache.delete(u.id);
      const names = add.map((k) => byK.get(k).n); const who = String(u.name || 'Tu invitado');
      runAs(0, () => pushAll({ title: created === 1 ? tx('{0} sumó a {1}', who, names[0]) : tx('{0} sumó a {1} personas que marcaste que conoce', who, created), body: created === 1 ? tx('Marcaste que se conocen: ya figura en su red, en común con la tuya.') : tx('{0}. Ya figuran en su red, en común con la tuya.', names.slice(0, 6).join(', ') + (names.length > 6 ? ' +' + (names.length - 6) : '')), url: '/#/extendida/' + u.id })).catch(() => {});
    }
    res.json({ ok: true, created, left: list.length - add.length - skip.length });
  } catch (e) { next(e); }
});
app.post('/api/account/password', async (req, res, next) => {
  try {
    if (isAdmin()) return res.status(400).json({ error: 'La contraseña de quien administra se cambia en la variable APP_PASSWORD' });
    const u = await userById(uidNow()); const next2 = String(req.body.next || '');
    if (!(await checkPassword(String(req.body.current || ''), u))) return res.status(401).json({ error: 'La contraseña actual no es esa' });
    if (next2.length < 8) return res.status(400).json({ error: 'La contraseña nueva tiene que tener al menos 8 caracteres' });
    const salt = crypto.randomBytes(16).toString('hex');
    await gq(`UPDATE items SET data = data || $2::jsonb WHERE id=$1 AND kind='user'`, [u.id, { salt, hash: await scrypt(next2, salt) }]);
    // las demás sesiones de esa cuenta dejan de valer (queda la de este dispositivo)
    await gq(`DELETE FROM items WHERE kind='session' AND (data->>'uid')::int = $1 AND data->>'hash' <> $2`, [u.id, sha256(String(req.cookies.sid || ''))]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
app.post('/api/account/delete', async (req, res, next) => {
  try {
    if (isAdmin()) return res.status(400).json({ error: 'La cuenta de quien administra no se borra desde acá' });
    const u = await userById(uidNow());
    if (!(await checkPassword(String(req.body.password || ''), u))) return res.status(401).json({ error: 'Contraseña incorrecta' });
    await deleteUser(u.id); res.clearCookie('sid', cookieOpts(req)); res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---------- con sesión: tokens, passkeys, backups (antes del CRUD genérico, que responde 404 a tipos que no conoce) ----------
app.get('/api/tokens', async (req, res, next) => { try { const { rows } = await pool.query(`SELECT id, data, created_at FROM items WHERE kind='apitoken' ORDER BY id`); res.json(rows.map((r) => ({ id: r.id, name: r.data.name, hint: r.data.hint, scope: r.data.scope || 'atajo', lastUsed: r.data.lastUsed || null, createdAt: r.created_at }))); } catch (e) { next(e); } });
app.post('/api/tokens', async (req, res, next) => {
  try { const token = 'red_' + crypto.randomBytes(20).toString('hex'); const name = String(req.body.name || 'Atajo').slice(0, 60); const scope = req.body.scope === 'mcp' ? 'mcp' : 'atajo'; // 'mcp': puede leer y cambiar la red desde Claude; 'atajo': solo deja cosas en la bandeja
    const r = await insert('apitoken', { hash: sha256(token), name, hint: token.slice(-4), scope }); res.json({ id: r.id, name, token, scope }); } catch (e) { next(e); }
});
app.delete('/api/tokens/:id', async (req, res, next) => { try { await pool.query(`DELETE FROM items WHERE id=$1 AND kind='apitoken'`, [+req.params.id]); res.json({ ok: true }); } catch (e) { next(e); } });

app.get('/api/passkeys', async (req, res, next) => { try { res.json((await passkeys()).map((r) => ({ id: r.id, name: r.data.name, lastUsed: r.data.lastUsed || null, createdAt: r.created_at }))); } catch (e) { next(e); } });
app.delete('/api/passkeys/:id', async (req, res, next) => { try { await pool.query(`DELETE FROM items WHERE id=$1 AND kind='passkey'`, [+req.params.id]); res.json({ ok: true }); } catch (e) { next(e); } });
app.post('/api/passkey/register/options', async (req, res, next) => {
  try {
    let uid = await getSetting('passkeyUser'); if (!uid) { uid = b64u(crypto.randomBytes(16)); await setSetting('passkeyUser', uid); }
    const opts = await webauthn.generateRegistrationOptions({ rpName: 'Red', rpID: rp(req).rpID, userName: als.getStore()?.user?.email || 'red', userDisplayName: als.getStore()?.user?.name || 'Red', userID: Buffer.from(uid, 'base64url'), attestationType: 'none', excludeCredentials: (await passkeys()).map((r) => ({ id: r.data.credId, transports: r.data.transports })), authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' } });
    res.json({ options: opts, challengeId: putChallenge(opts.challenge) });
  } catch (e) { next(e); }
});
app.post('/api/passkey/register/verify', async (req, res, next) => {
  try {
    const expected = takeChallenge(String(req.body.challengeId || '')); if (!expected) return res.status(400).json({ error: 'Se venció el pedido, probá de nuevo' });
    const { rpID, origin } = rp(req);
    const v = await webauthn.verifyRegistrationResponse({ response: req.body.response, expectedChallenge: expected, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
    if (!v.verified || !v.registrationInfo) return res.status(400).json({ error: 'No se pudo registrar' });
    const cr = v.registrationInfo.credential;
    const r = await insert('passkey', { credId: cr.id, publicKey: b64u(cr.publicKey), counter: cr.counter || 0, transports: cr.transports || req.body.response?.response?.transports || [], name: String(req.body.name || 'Este dispositivo').slice(0, 60) });
    res.json({ ok: true, id: r.id });
  } catch (e) { next(Object.assign(e, { status: 400 })); }
});

// ---------- backups automáticos y restaurar ----------
async function exportData() {
  const d = await loadAll({ raw: true });
  const out = { app: 'red', version: 2, exportedAt: new Date().toISOString(), data: {} };
  KINDS.forEach((k) => (out.data[k + 's'] = d[k]));
  out.settings = { about: await getSetting('about'), icsUrl: await getSetting('icsUrl'), aiMatch: await getSetting('aiMatch'), digest: await getSetting('digest'), bridgeMin: await getSetting('bridgeMin'), notDup: await getSetting('notDup'), notKnown: await getSetting('notKnown'), sugLevel: await getSetting('sugLevel'), aiNotes: await getSetting('aiNotes'), myName: await getSetting('myName') };
  return out;
}
const countsOf = (x) => Object.fromEntries(Object.entries(x.data || {}).map(([k, v]) => [k, (v || []).length]));
// Los backups se guardan comprimidos (y, si hay DATA_KEY, cifrados enteros): una red grande ocupaba varios MB por copia
// y se guardan ocho. Los de antes, sin comprimir, se siguen leyendo igual.
const packBackup = (data) => sealer.seal(zlib.gzipSync(JSON.stringify(data)).toString('base64'));
const backupData = (row) => (row && typeof row.gz === 'string' ? JSON.parse(zlib.gunzipSync(Buffer.from(row.gz, 'base64')).toString('utf8')) : row ? row.data : undefined);
async function snapshot(reason) {
  const data = await exportData();
  const r = await insert('backup', { at: data.exportedAt, reason, counts: countsOf(data), gz: packBackup(data) });
  await pool.query(`DELETE FROM items WHERE kind='backup' AND id NOT IN (SELECT id FROM items WHERE kind='backup' ORDER BY id DESC LIMIT 8)`);
  return { id: r.id, data };
}
async function mailBackup(data) {
  if (!isAdmin() || !process.env.SMTP_URL || !process.env.BACKUP_EMAIL) return false; // el mail de backups es del dueño: la red de un invitado no se le manda
  const t = nodemailer.createTransport(process.env.SMTP_URL);
  await t.sendMail({ from: process.env.BACKUP_FROM || process.env.BACKUP_EMAIL, to: process.env.BACKUP_EMAIL, subject: `Red · backup ${localDate()}`, text: i18n.to(await langNow())('Backup automático de Red: {0}.\nPara restaurarlo: Ajustes → Tus datos → Restaurar desde archivo.', Object.entries(countsOf(data)).map(([k, v]) => `${v} ${k}`).join(', ')), attachments: [{ filename: `red-backup-${localDate()}.json`, content: JSON.stringify(data) }] });
  return true;
}
app.get('/api/backups', async (req, res, next) => { try { const { rows } = await pool.query(`SELECT id, data->>'at' AS at, data->>'reason' AS reason, data->'counts' AS counts FROM items WHERE kind='backup' ORDER BY id DESC`); res.json({ list: rows, email: !!(process.env.SMTP_URL && process.env.BACKUP_EMAIL) }); } catch (e) { next(e); } });
app.post('/api/backups', async (req, res, next) => { try { const s2 = await snapshot('manual'); let mailed = false; try { mailed = await mailBackup(s2.data); } catch (e) { console.error('mail backup', e.message); } res.json({ id: s2.id, mailed }); } catch (e) { next(e); } });
app.get('/api/backups/:id', async (req, res, next) => { try { const { rows } = await pool.query(`SELECT data FROM items WHERE kind='backup' AND id=$1`, [+req.params.id]); if (!rows[0]) return res.status(404).json({ error: 'No existe' }); res.setHeader('content-disposition', `attachment; filename="red-backup-${String(rows[0].data.at).slice(0, 10)}.json"`); res.json(backupData(rows[0].data)); } catch (e) { next(e); } });
// Reemplaza todos los datos por los del backup (antes guarda una copia de lo actual). Los ids se renuevan y se reescriben las referencias.
// Reclamá tu ficha, del lado de quien agendó: el link para mandarle, y usar o no lo que carga la persona
app.post('/api/contacts/:id/claim', async (req, res, next) => {
  try {
    const e = await ensureClaim(+req.params.id, !!req.body?.renew); if (!e) return res.status(404).json({ error: 'No existe' });
    const { rows } = await pool.query(`SELECT data FROM items WHERE id=$1`, [+req.params.id]);
    res.json({ token: e.token, path: '/ficha/' + e.token, spread: claimKeys(rows[0].data).length > 0 });
  } catch (e) { next(e); }
});
app.post('/api/contacts/:id/self', async (req, res, next) => {
  try {
    const id = +req.params.id; const { rows } = await pool.query(`SELECT data FROM items WHERE id=$1 AND kind='contact'`, [id]); if (!rows[0]) return res.status(404).json({ error: 'No existe' });
    const d = rows[0].data;
    // lo que llegó por el link de otra red: usarlo o no (si no, no se vuelve a proponer lo mismo)
    if (req.body?.pending === 'use' || req.body?.pending === 'drop') {
      const p = d.selfPending; const base = { ...d }; delete base.selfPending;
      if (p && req.body.pending === 'drop') base.selfDeclined = p.at;
      await pool.query(`UPDATE items SET data=$2, updated_at=now() WHERE id=$1`, [id, base]);
      if (p && req.body.pending === 'use') { delete base.selfDeclined; await applySelfTo({ id, data: base }, lib.cleanSelf(p), p.at); }
      const r = await pool.query(`SELECT * FROM items WHERE id=$1`, [id]); return res.json(row(r.rows[0]));
    }
    if (req.body?.use === false) { // vuelve a lo anotado; lo que había cargado queda guardado por si lo quiere de nuevo
      if (!d.self) return res.json(row({ id, data: d }));
      const out = { ...lib.forgetSelf(d), selfOff: { ...d.self } };
      const r = await pool.query(`UPDATE items SET data=$2, updated_at=now() WHERE id=$1 RETURNING *`, [id, out]); scheduleTagging(); return res.json(row(r.rows[0]));
    }
    const base = { ...d }; const kept = typeof d.selfOff === 'object' ? d.selfOff : null; delete base.selfOff;
    // vuelve lo que cargó por el link de esta red; lo más nuevo que haya contado por otro lado queda para que digas si lo usás
    const shared = (await sharedClaims(claimHashes(d))).map((x) => x.data).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
    await pool.query(`UPDATE items SET data=$2, updated_at=now() WHERE id=$1`, [id, base]);
    if (kept) await applySelfTo({ id, data: base }, lib.cleanSelf(kept), kept.at);
    if (shared) { const cur = (await pool.query(`SELECT data FROM items WHERE id=$1`, [id])).rows[0].data; await offerSelfTo({ id, data: cur }, shared.profile, shared.at); }
    const r = await pool.query(`SELECT * FROM items WHERE id=$1`, [id]); res.json(row(r.rows[0]));
  } catch (e) { next(e); }
});

// Link para que cada lado de una intro diga sí o no sin ida y vuelta: /si/<token>
app.post('/api/intro/:id/optin', async (req, res, next) => {
  try {
    const side = req.body.side === 'b' ? 'b' : req.body.side === 'a' ? 'a' : null; if (!side) return res.status(400).json({ error: 'Lado inválido' });
    const { rows } = await pool.query(`SELECT data FROM items WHERE id=$1 AND kind='intro'`, [+req.params.id]); if (!rows[0]) return res.status(404).json({ error: 'No existe' });
    const cur = rows[0].data.optin?.[side];
    let why = req.body.why ?? cur?.why;
    if (why == null) { // nadie lo dijo para esa persona: el motivo de la intro sirve solo si no habla de ella (lo va a leer en su link)
      const reason = String(rows[0].data.reason || '');
      const name = (await pool.query(`SELECT data->>'name' AS n FROM items WHERE id=$1 AND kind='contact'`, [+rows[0].data[side] || 0])).rows[0]?.n || '';
      const first = core.norm(name.trim().split(/\s+/)[0] || '');
      why = !first || core.norm(reason).includes(first) ? '' : reason;
    }
    why = String(why).trim().slice(0, 400);
    const entry = cur?.token && !cur.answer ? { ...cur, why } : { token: crypto.randomBytes(16).toString('base64url'), createdAt: new Date().toISOString(), why };
    await pool.query(`UPDATE items SET data = jsonb_set(data || jsonb_build_object('optin', COALESCE(data->'optin', '{}'::jsonb)), $2::text[], $3::jsonb), updated_at = now() WHERE id=$1`, [+req.params.id, `{optin,${side}}`, entry]);
    res.json({ token: entry.token, path: '/si/' + entry.token });
  } catch (e) { next(e); }
});

app.post('/api/restore', async (req, res, next) => {
  try {
    const b = req.body && req.body.backupId ? backupData((await pool.query(`SELECT data FROM items WHERE kind='backup' AND id=$1`, [+req.body.backupId])).rows[0]?.data) : req.body;
    if (!b || b.app !== 'red' || !b.data || !Array.isArray(b.data.contacts)) return res.status(400).json({ error: 'Ese archivo no es un backup de Red' });
    await snapshot('antes de restaurar');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM items WHERE kind = ANY($1)', [KINDS]);
      const map = new Map(); const created = [];
      for (const k of KINDS) for (const it of b.data[k + 's'] || []) {
        const { id, createdAt, updatedAt, ...data } = it;
        if (k === 'intro') delete data.optin; // los links de sí/no se vuelven a generar: un backup armado a mano no puede traer el de otro
        if (k === 'contact' && !isAdmin()) delete data.memberId;
        const { rows } = await client.query('INSERT INTO items(kind,data,created_at) VALUES ($1,$2,COALESCE($3::timestamptz, now())) RETURNING id', [k, data, createdAt || null]);
        if (id != null) map.set(+id, rows[0].id); created.push([rows[0].id, k, data]);
      }
      for (const [nid, k, data] of created) { const nd = lib.remapAll(k, data, map); if (JSON.stringify(nd) !== JSON.stringify(data)) await client.query('UPDATE items SET data=$1, updated_at=now() WHERE id=$2', [nd, nid]); }
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    await syncMemberContacts(); // los ids cambiaron (o el backup es de antes de invitarlos)
    const st = b.settings || {};
    for (const k of ['about', 'icsUrl', 'bridgeMin', 'sugLevel', 'aiNotes', 'myName']) if (st[k] != null) await setSetting(k, st[k]);
    await setSetting('aiMatch', null); await setSetting('notDup', []); await setSetting('notKnown', []); await setSetting('extSame', {}); await setSetting('sugLog', []); // los ids cambian al restaurar
    scheduleTagging();
    res.json({ ok: true, counts: countsOf(b) });
  } catch (e) { next(e); }
});


// ---------- CRUD ----------
// Con ?since=<syncAt anterior>&trash=<trashKey> devuelve solo lo que cambió, más los ids de cada tipo (para ver qué se borró).
// Si cambió la papelera, devuelve todo: esconder o recuperar a alguien cambia cómo se ven otras filas.
app.get('/api/all', async (req, res, next) => {
  try {
    const syncAt = (await pool.query('SELECT now() AS t')).rows[0].t; // antes de leer: lo que cambie mientras tanto entra la próxima vez
    // índice liviano (sin los datos): alcanza para saber qué hay, qué está en la papelera y qué esconder
    const { rows: idx } = await pool.query(`SELECT id, kind, data->>'a' AS a, data->>'b' AS b, data->>'contactId' AS cid, data->>'via' AS via, (data ? 'deletedAt') AS del FROM items WHERE kind = ANY($1) ORDER BY id`, [KINDS]);
    const gone = new Set(idx.filter((r) => r.kind === 'contact' && r.del).map((r) => r.id));
    const trashKey = sha256([...gone].sort((a, b) => a - b).join(',')).slice(0, 16);
    const since = Date.parse(String(req.query.since || ''));
    const partial = Number.isFinite(since) && req.query.trash === trashKey;
    const out = { syncAt: syncAt.toISOString(), trashKey };
    let d;
    if (partial) {
      const { rows } = await pool.query(`SELECT * FROM items WHERE kind = ANY($1) AND updated_at >= $2 ORDER BY id`, [KINDS, new Date(since)]);
      const by = {}; KINDS.forEach((k) => (by[k] = [])); rows.forEach((r) => by[r.kind].push(row(r)));
      d = lib.hideContacts(by, gone);
      d.trash = gone.size ? (await pool.query(`SELECT * FROM items WHERE kind='contact' AND data ? 'deletedAt' ORDER BY id`)).rows.map(row) : [];
      const g = (v) => v != null && gone.has(+v);
      const visible = (r) => !(r.kind === 'contact' && r.del) && !((r.kind === 'relation' || r.kind === 'intro') && (g(r.a) || g(r.b))) && !(r.kind === 'favor' && g(r.cid)) && !(r.kind === 'ext' && g(r.via));
      out.partial = true; out.ids = Object.fromEntries(KINDS.map((k) => [k + 's', []])); idx.forEach((r) => { if (visible(r)) out.ids[r.kind + 's'].push(r.id); });
    } else d = await loadAll();
    KINDS.forEach((k) => (out[k + 's'] = d[k]));
    out.trash = d.trash.map((c) => ({ id: c.id, name: c.name, rubros: c.rubros || [], deletedAt: c.deletedAt }));
    const mem = await membersFor(); out.membersKey = mem.key; if (req.query.mk !== mem.key) out.members = mem.list; // solo viajan si cambiaron
    out.extAsks = await extAskState(uidNow(), req.__); // pedidos de intro en la red extendida: los que te hicieron y los que hiciste
    out.pro = (await agents.enabled()) ? { inbox: await agents.badge(uidNow()) } : null;
    out.aiMatch = await getSetting('aiMatch');
    out.digest = await getSetting('digest');
    const st = await getSettings(['about', 'icsUrl', 'notDup', 'notKnown', 'myEmails', 'bridgeMin', 'cadences', 'sugLevel', 'dailyPush', 'mailNotif', 'aiNotes', 'myName', 'reviewAt', 'sugLog', 'shareStats', 'styleLearn', 'styleSamples', 'rubroAlias', 'superNo', 'superMapNo', 'extRubros']); // de una sola consulta
    out.settings = { about: st.about || '', icsUrl: st.icsUrl || '', icsEnv: !!icsEnv(), notDup: st.notDup || [], notKnown: st.notKnown || [], myEmails: st.myEmails || [], bridgeMin: st.bridgeMin || 2, cadences: core.cadenceDefaults(st.cadences), sugLevel: st.sugLevel || 'normal', dailyPush: st.dailyPush !== false, mailNotif: st.mailNotif !== false, mailOn: (await mailReady()) && !!(await ownEmail(uidNow())), requestLink: await requestLink(), meetLink: await meetLink(), aiNotes: st.aiNotes !== false, myName: st.myName || '', reviewAt: st.reviewAt || '', sugLog: st.sugLog || [], shareStats: st.shareStats === true, styleLearn: st.styleLearn !== false, styleCount: (st.styleSamples || []).length };
    out.settings.rubroAlias = (st.rubroAlias && st.rubroAlias.map) || {}; // el mismo rubro escrito distinto → un solo nombre
    out.settings.rubroFams = (st.rubroAlias && st.rubroAlias.fams) || []; // rubros parecidos que se podrían juntar en uno más amplio
    out.settings.superNo = st.superNo || [];
    out.settings.superMapNo = st.superMapNo || [];
    out.settings.extRubros = (st.extRubros && st.extRubros.v === EXT_RUBRO_V && st.extRubros.map) || {}; // los rubros de las redes de tus invitados, en tus palabras
    out.settings.collective = out.settings.shareStats ? (await collectiveStats()).stats : null; // solo recibe quien también aporta
    res.json(out);
  } catch (e) { next(e); }
});

// La app no ve a los contactos en la papelera (ver loadAll): al guardar algo que los mencionaba, se los devuelve
// para que recuperar un contacto lo deje exactamente como estaba.
async function keepTrashedRefs(kind, id, data) {
  if (!['interaction', 'inbox', 'task', 'request', 'idea', 'contact'].includes(kind)) return data;
  const { rows: t } = await pool.query(`SELECT id FROM items WHERE kind='contact' AND data ? 'deletedAt'`); if (!t.length) return data;
  const { rows } = await pool.query('SELECT data FROM items WHERE id=$1', [id]); const old = rows[0]?.data; if (!old) return data;
  const gone = new Set(t.map((r) => r.id)); const g = (v) => v != null && v !== '' && gone.has(+v); const out = { ...data };
  if (Array.isArray(old.contactIds)) { const keep = old.contactIds.filter(g); if (keep.length) out.contactIds = [...new Set([...(out.contactIds || []), ...keep])]; }
  if (kind === 'task' && g(old.contactId) && !out.contactId) out.contactId = old.contactId;
  if (kind === 'contact' && g(old.introducedBy) && !out.introducedBy) out.introducedBy = old.introducedBy;
  if ((kind === 'request' || kind === 'idea') && g(old.fromId) && !out.fromId) { out.fromId = old.fromId; if (kind === 'request') out.fromName = old.fromName || ''; }
  if (kind === 'request' && g(old.resolvedBy) && !out.resolvedBy) out.resolvedBy = old.resolvedBy;
  if (kind === 'idea' && Array.isArray(out.needs)) { const was = new Map((old.needs || []).filter((n) => g(n.contactId)).map((n) => [n.label, n.contactId])); out.needs = out.needs.map((n) => (!n.contactId && was.has(n.label) ? { ...n, contactId: was.get(n.label) } : n)); }
  return out;
}
const taskTitle = (t, byId, __ = i18n.to('es')) => { const c = t.contactId && byId[t.contactId]; return t.type === 'escribir' && c ? __('Escribirle a {0}{1}', c.name.split(' ')[0], t.reason ? ': ' + t.reason : '') : t.title; };
// Una intro respondida por link: si la app manda una copia sin esa respuesta, se conserva la del link
async function keepOptinAnswers(id, data) {
  const { rows } = await pool.query(`SELECT data FROM items WHERE id=$1 AND kind='intro'`, [id]); const o = rows[0]?.data?.optin; if (!o) return;
  for (const side of ['a', 'b']) if (o[side]?.answer && data[side + 'Ok'] == null) { data[side + 'Ok'] = o[side].answer === 'si'; data[side + 'Asked'] = true; }
}
function checkKind(req, res) { if (!KINDS.includes(req.params.kind)) { res.status(404).json({ error: 'Tipo desconocido' }); return false; } return true; }
function clean(body) { const d = { ...body }; delete d.id; delete d.createdAt; delete d.updatedAt; return d; }
// campos que solo escribe el servidor: no se aceptan al crear (el link de una intro, a qué cuenta está atado un contacto)
function cleanNew(kind, body) { const d = clean(body); if (kind === 'intro') { delete d.optin; delete d.followupPushed; delete d.quest; delete d.source; } if (kind === 'contact') { delete d.peerNode; delete d.joined; delete d.memberId; delete d.ai; delete d.deletedAt; delete d.claim; delete d.self; delete d.selfOff; delete d.selfPending; delete d.selfDeclined; } return d; }

// ---------- Red PRO: la red de agentes (ver agents.js). Con PRO apagado nada de esto existe: LITE queda como siempre. ----------
// Sin avisos activados, lo que hay que decidir en la red de agentes llega por mail con el link para decidir de un toque
async function mailDecision(uid, payload, linkPath) {
  if (!process.env.SMTP_URL) return false;
  const origin = process.env.APP_ORIGIN || (await adminSetting('origin')); if (!origin) return false;
  const to = uid === 0 ? process.env.BACKUP_EMAIL || ((await runAs(0, () => getSetting('myEmails'))) || [])[0] : (await userById(uid))?.email;
  if (!to) return false;
  const lang = (await runAs(uid, () => getSetting('lang'))) || 'es'; const t = (x) => String(i18n.resolve(x, lang));
  await nodemailer.createTransport(process.env.SMTP_URL).sendMail({ from: process.env.BACKUP_FROM || process.env.BACKUP_EMAIL || to, to, subject: 'Red · ' + t(payload.title), text: t(payload.body) + '\n\n' + t(tx('Decidí con un toque: {0}', origin + linkPath)) });
  return true;
}
// El mail de cada uno: se le pasa a quien lo busca solo si dice que sí (red de agentes, "puedo ayudar yo")
const ownEmail = async (uid) => (uid ? (await userById(uid))?.email || '' : process.env.BACKUP_EMAIL || ((await runAs(0, () => getSetting('myEmails'))) || [])[0] || '');
agents = makeAgents({ lock: dbLock, gq, runAs, pool, insert, getSetting, getSettings, setSetting, adminSetting, allUsers, hostName, pushAll: (p) => pushAll(p), mailDecision, ownEmail, commsOwned: async (uid) => (await gq(`SELECT id FROM items WHERE kind='invite' AND (data->>'community')::boolean IS TRUE AND (data->>'owner')::int = $1`, [uid])).rows.map((r) => r.id),
  // el nombre de una comunidad: la de quien administra (0: el de su último link de comunidad) o la que creó un miembro
  commName: async (id) => (+id ? (await gq(`SELECT data->>'name' AS name FROM items WHERE kind='invite' AND id=$1 AND (data->>'community')::boolean IS TRUE`, [+id])).rows[0]?.name : (await gq(`SELECT data->>'name' AS name FROM items WHERE kind='invite' AND (data->>'community')::boolean IS TRUE AND NOT (data ? 'owner') ORDER BY id DESC LIMIT 1`)).rows[0]?.name) || (+id ? '' : await (async () => { const n = await adminSetting('myName'); return n ? 'Comunidad de ' + n : 'Comunidad'; })()), localDate: (when) => (when ? localDate(when) : localDate()), sha256, assertPublicUrl: (u) => assertPublicUrl(u), publicFetch: (u, o) => publicFetch(u, o), contactKeys });
// Gmail / Outlook (solo metadatos), Discord y Slack: ver integrations.js
integrations = makeIntegrations({ app, getSetting, setSetting, runAs, uidNow, isAdmin, loadAll, insert, pool, sealer, localDate: (x) => localDate(x), tenantIds, origin: (req) => rp(req).origin, pushAll: (p) => pushAll(p) });
// Plataforma 10x (impact report, branding, hybrid rerank, enrichment, intro card, peering, billing, gdpr): ver platform.js
platform = makePlatform({ app, gq, runAs, pool, loadAll, insert, getSetting, setSetting, adminSetting, isAdmin, uidNow, allUsers, origin: (req) => rp(req).origin, agents, optinByToken, tenantIds });
// Un viaje cambió: si su dueño eligió contárselo a su gente, se pone al día lo compartido (red de agentes)
const tripShared = () => { const uid = uidNow(); agents.tripSync(uid).catch((e) => console.error('viajes compartidos', e.message)); };
const proOn = async (req, res, next) => { try { if (await agents.enabled()) return next(); res.status(403).json({ error: 'La red de agentes es de la versión PRO, que está apagada.' }); } catch (e) { next(e); } };
// los motivos de confianza llegan como tx(): se contestan en el idioma de quien mira
const pro = (fn) => async (req, res, next) => { try { res.json(i18n.resolveAll(await fn(req), req.lang)); } catch (e) { next(e); } };
app.get('/api/pro', pro(async (req) => { rememberOrigin(req); const st = await agents.stateFor(uidNow()); return st.enabled && uidNow() ? { ...st, comms: await commsFor(uidNow()), commLimits: { perOwner: COMM_PER_OWNER, max: COMM_MAX, days: COMM_DAYS }, trusted: await friendsFor(uidNow()) } : st; }));
// Comunidades que crea cualquier miembro (quien administra tiene la suya en Administración)
const memberOnly = (req, res, next) => (uidNow() ? next() : res.status(400).json({ error: 'Quien administra crea su comunidad desde Administración' }));
app.post('/api/comms', proOn, memberOnly, pro((req) => createComm(uidNow(), req.body || {})));
// sumarse con la cuenta que ya tenés
app.post('/api/comms/join', proOn, memberOnly, pro(async (req) => {
  const inv = await inviteByToken(String((req.body || {}).token || '')); if (!inv || !inv.community || inv.owner == null) throw Object.assign(new Error('Este link ya no sirve.'), { status: 404 });
  const u = await userById(uidNow()); if ((u.comms || []).includes(inv.id)) return { ok: true, name: inv.name || '', already: true };
  const claim = await gq(`UPDATE items SET data = jsonb_set(data, '{uses}', to_jsonb(COALESCE((data->>'uses')::int, 0) + 1)), updated_at = now() WHERE id=$1 AND kind='invite' AND COALESCE((data->>'uses')::int, 0) < (data->>'max')::int RETURNING id`, [inv.id]);
  if (!claim.rows[0]) throw Object.assign(new Error('La comunidad ya está completa'), { status: 409 });
  await addComm(u.id, inv.id);
  runAs(+inv.owner, () => pushAll({ title: tx('{0} se sumó a {1}', u.name, inv.name || 'tu comunidad'), body: tx('Su agente ya es parte de la red de la comunidad.'), url: '/#/agentes' })).catch(() => {});
  return { ok: true, name: inv.name || '' };
}));
// anular el link (quienes ya se sumaron siguen adentro) o generar uno nuevo
app.delete('/api/comms/:id/link', proOn, memberOnly, pro(async (req) => { const r = await ownedComm(uidNow(), req.params.id); await gq(`UPDATE items SET data = data || '{"revoked": true}'::jsonb, updated_at = now() WHERE id=$1`, [r.id]); return { ok: true }; }));
app.post('/api/comms/:id/link', proOn, memberOnly, pro(async (req) => {
  const r = await ownedComm(uidNow(), req.params.id); const days = Math.min(COMM_DAYS, Math.max(1, Math.round(+(req.body || {}).days) || 30)); const token = crypto.randomBytes(24).toString('base64url');
  if (!commAlive(r.data)) { const { rows } = await gq(`SELECT data FROM items WHERE kind='invite' AND (data->>'community')::boolean IS TRUE AND (data->>'owner')::int = $1`, [uidNow()]); if (rows.filter((x) => commAlive(x.data)).length >= COMM_PER_OWNER) throw Object.assign(new Error(`Podés tener hasta ${COMM_PER_OWNER} comunidades abiertas a la vez. Anulá el link de una para crear otra.`), { status: 409 }); }
  await gq(`UPDATE items SET data = (data - 'revoked') || $2::jsonb, updated_at = now() WHERE id=$1`, [r.id, { hash: sha256(token), sealed: sealer.seal(token), expiresAt: new Date(Date.now() + days * 864e5).toISOString() }]);
  return { ok: true, path: '/sumate/' + token };
}));
// Invitar a alguien de confianza: un link de un solo uso
app.post('/api/friends/invite', proOn, memberOnly, pro(async () => {
  if ((await friendInvitesOf(uidNow())).length >= FRIEND_OPEN) throw Object.assign(new Error(`Tenés ${FRIEND_OPEN} invitaciones sin usar. Anulá alguna para mandar otra.`), { status: 409 });
  const token = crypto.randomBytes(24).toString('base64url'); const now = Date.now();
  const id = (await gq(`INSERT INTO items(kind,data) VALUES ('invite',$1) RETURNING id`, [{ hash: sha256(token), sealed: sealer.seal(token), friend: true, owner: uidNow(), createdAt: new Date(now).toISOString(), expiresAt: new Date(now + FRIEND_DAYS * 864e5).toISOString() }])).rows[0].id;
  return { id, path: '/sumate/' + token };
}));
app.delete('/api/friends/invite/:id', proOn, memberOnly, pro(async (req) => { await gq(`DELETE FROM items WHERE id=$1 AND kind='invite' AND (data->>'friend')::boolean IS TRUE AND (data->>'owner')::int = $2 AND NOT (data ? 'usedAt')`, [+req.params.id || 0, uidNow()]); return { ok: true }; }));
// aceptar con la cuenta que ya tenés
app.post('/api/friends/accept', proOn, memberOnly, pro(async (req) => {
  const inv = await inviteByToken(String((req.body || {}).token || '')); if (!inv || !inv.friend || inv.owner == null) throw Object.assign(new Error('Este link ya no sirve.'), { status: 404 });
  const me = await userById(uidNow()); const owner = await userById(+inv.owner);
  if (!owner || owner.status !== 'active') throw Object.assign(new Error('Este link ya no sirve.'), { status: 404 });
  if (owner.id === me.id) throw Object.assign(new Error('Esta invitación es tuya: mandásela a otra persona.'), { status: 400 });
  if ((me.friends || []).map(Number).includes(owner.id)) return { ok: true, name: owner.name, already: true };
  const claim = await gq(`UPDATE items SET data = data || $2::jsonb, updated_at = now() WHERE id=$1 AND kind='invite' AND NOT (data ? 'usedAt') RETURNING id`, [inv.id, { usedAt: new Date().toISOString(), usedBy: me.id }]);
  if (!claim.rows[0]) throw Object.assign(new Error('Esta invitación ya se usó'), { status: 409 });
  await connectFriends(owner.id, me.id);
  runAs(owner.id, () => pushAll({ title: tx('{0} aceptó tu invitación', me.name), body: tx('Sus agentes ya se hablan. Nadie ve la red del otro.'), url: '/#/agentes' })).catch(() => {});
  return { ok: true, name: owner.name };
}));
// desconectarse: cualquiera de los dos, cuando quiera
app.delete('/api/friends/:uid', proOn, memberOnly, pro(async (req) => { const other = +req.params.uid || 0; await setFriends(uidNow(), (xs) => xs.filter((x) => x !== other)); await setFriends(other, (xs) => xs.filter((x) => x !== uidNow())); return { ok: true }; }));
// salir de una comunidad (quien la organiza no puede: es suya)
app.post('/api/comms/:id/leave', proOn, memberOnly, pro(async (req) => {
  const id = +req.params.id || 0; const r = (await gq(`SELECT data FROM items WHERE kind='invite' AND id=$1`, [id])).rows[0];
  if (r && +r.data.owner === uidNow()) throw Object.assign(new Error('Sos quien organiza esta comunidad: podés anular su link, no salir.'), { status: 409 });
  await setComms(uidNow(), (xs) => xs.filter((x) => x !== id));
  return { ok: true };
}));
app.put('/api/pro/settings', proOn, pro((req) => agents.setPrefs(uidNow(), req.body || {})));
app.post('/api/pro/quest', proOn, pro(async (req) => { const q = await agents.createQuest(uidNow(), req.body?.need, req.body?.brief); return { id: q.id, existing: !!q.existing }; }));
app.post('/api/pro/quest/:id/pick', proOn, pro((req) => agents.pick(uidNow(), req.params.id, req.body?.o)));
app.post('/api/pro/quest/:id/withdraw', proOn, pro((req) => agents.withdraw(uidNow(), req.params.id, req.body?.o))); // retirar un camino que elegiste
app.post('/api/pro/quest/:id/outcome', proOn, pro((req) => agents.outcome(uidNow(), req.params.id, req.body?.o, !!req.body?.ok)));
// dejarla en pie: el agente vuelve a preguntar una vez por día, hasta 90 días (on: false deja de buscar)
app.post('/api/pro/quest/:id/standing', proOn, pro((req) => agents.setStanding(uidNow(), req.params.id, req.body?.on !== false)));
app.post('/api/pro/quest/:id/close', proOn, pro((req) => agents.closeQuest(uidNow(), req.params.id)));
app.post('/api/pro/answer', proOn, pro((req) => agents.answer(uidNow(), req.body?.q, req.body?.o, req.body || {})));
app.post('/api/pro/links', proOn, pro((req) => agents.newLink(uidNow(), rp(req).origin, req.body?.contactId, req.body?.comm)));
app.post('/api/pro/links/join', proOn, pro((req) => agents.joinLink(uidNow(), rp(req).origin, req.body?.code, req.body?.contactId, req.body?.comm)));
// otros verbos: preguntarle a tu gente, pasar una oportunidad, pedir que alguien responda por vos
app.post('/api/pro/signal', proOn, pro((req) => agents.sendSignal(uidNow(), req.body || {})));
app.post('/api/pro/signal/:id/answer', proOn, pro((req) => agents.answerSignal(uidNow(), req.params.id, req.body || {})));
app.post('/api/pro/signal/:id/close', proOn, pro((req) => agents.closeSignal(uidNow(), req.params.id)));
// abrirle la puerta al agente de alguien (se cierra con el mismo DELETE de un vínculo)
app.post('/api/pro/doors', proOn, pro((req) => agents.newDoor(uidNow(), req.body?.name)));
app.post('/api/pro/links/:id/confirm', proOn, pro((req) => agents.confirmLink(uidNow(), req.params.id, req.body?.ok !== false))); // quien generó el código confirma a quien lo pegó
app.delete('/api/pro/links/:id', proOn, pro((req) => agents.dropLink(uidNow(), req.params.id)));

app.post('/api/:kind', async (req, res, next) => {
  if (!KINDS.includes(req.params.kind)) return next(); // rutas como /api/digest se definen más abajo
  try { const r = await insert(req.params.kind, cleanNew(req.params.kind, req.body)); if (r && req.params.kind === 'contact') scheduleTagging(); if (req.params.kind === 'trip') tripShared(); res.json(r); } catch (e) { next(e); }
});
app.put('/api/:kind/:id', async (req, res, next) => {
  if (!checkKind(req, res)) return;
  try {
    const data = await keepTrashedRefs(req.params.kind, Number(req.params.id), clean(req.body));
    // campos que escribe solo el servidor (etiquetas de IA, papelera, aviso de seguimiento ya enviado): conservar los de la base
    if (req.params.kind === 'intro') await keepOptinAnswers(Number(req.params.id), data);
    const own = { contact: ['ai', 'deletedAt', 'memberId', 'claim', 'self', 'selfOff', 'selfPending', 'selfDeclined', 'peerNode', 'joined'], intro: ['followupPushed', 'optin', 'quest'] }[req.params.kind]; // quest: a qué pedido de la red de agentes pertenece una intro (da acceso a su recibo)
    const sql = own
      ? `UPDATE items SET data = ($1::jsonb ${own.map((k) => `- '${k}'`).join(' ')}) || jsonb_strip_nulls(jsonb_build_object(${own.map((k) => `'${k}', data->'${k}'`).join(', ')})), updated_at=now() WHERE id=$2 AND kind=$3 RETURNING *`
      : 'UPDATE items SET data=$1, updated_at=now() WHERE id=$2 AND kind=$3 RETURNING *';
    const { rows } = await pool.query(sql, [data, Number(req.params.id), req.params.kind]);
    if (!rows[0]) return res.status(404).json({ error: 'No existe' });
    if (req.params.kind === 'contact') scheduleTagging();
    if (req.params.kind === 'trip') tripShared();
    if (req.params.kind === 'intro' && rows[0].data && rows[0].data.quest) agents.touchQuest(rows[0].data.quest.q); // de la red de agentes: quien buscó se entera ya
    res.json(row(rows[0]));
  } catch (e) { next(e); }
});
// Borra un contacto de verdad y todo lo que cuelga de él (dentro de una transacción)
async function purgeContact(client, id) {
  await client.query('DELETE FROM items WHERE id=$1 AND kind=$2', [id, 'contact']);
  await client.query(`DELETE FROM items WHERE kind IN ('relation','intro') AND ((data->>'a')::int=$1 OR (data->>'b')::int=$1)`, [id]);
  await client.query(`DELETE FROM items WHERE kind='favor' AND (data->>'contactId')::int=$1`, [id]);
  await client.query(`DELETE FROM items WHERE kind='ext' AND (data->>'via')::int=$1`, [id]); // sus conocidos se van con él
  await client.query(`UPDATE items SET updated_at = now(), data = jsonb_set(data,'{contactIds}',
    COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements(data->'contactIds') x WHERE x::text <> $1::text), '[]'::jsonb))
    WHERE kind='interaction' AND data ? 'contactIds'`, [id]);
  await client.query(`UPDATE items SET data = data - 'introducedBy', updated_at = now() WHERE kind='contact' AND (data->>'introducedBy')::int=$1`, [id]);
  await client.query(`UPDATE items SET data = data - 'contactId', updated_at = now() WHERE kind='task' AND (data->>'contactId')::int=$1`, [id]);
  for (const k of ['seen', 'attendees', 'met', 'followed']) {
    await client.query(`UPDATE items SET updated_at = now(), data = jsonb_set(data, $2::text[],
      COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements(data->$3) x WHERE x::text <> $4), '[]'::jsonb))
      WHERE kind IN ('trip','gathering') AND jsonb_typeof(data->$3) = 'array' AND data->$3 @> to_jsonb($1::int)`, [id, `{${k}}`, k, String(id)]);
  }
}
// Recuperar varios de la papelera de una vez (ids), o todos (all: true): para deshacer un "Borrar contactos"
app.post('/api/contacts/restore-many', async (req, res, next) => {
  try {
    const ids = [...new Set((req.body?.ids || []).map(Number).filter(Boolean))].slice(0, 20000);
    if (!req.body?.all && !ids.length) return res.status(400).json({ error: 'No elegiste contactos' });
    const { rowCount } = req.body?.all ? await pool.query(`UPDATE items SET data = data - 'deletedAt', updated_at=now() WHERE kind='contact' AND data ? 'deletedAt'`)
      : await pool.query(`UPDATE items SET data = data - 'deletedAt', updated_at=now() WHERE kind='contact' AND data ? 'deletedAt' AND id = ANY($1)`, [ids]);
    res.json({ restored: rowCount });
  } catch (e) { next(e); }
});
app.post('/api/contacts/:id/restore', async (req, res, next) => {
  try {
    const { rows } = await pool.query(`UPDATE items SET data = data - 'deletedAt', updated_at=now() WHERE id=$1 AND kind='contact' RETURNING *`, [+req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Ya no está en la papelera' });
    res.json(row(rows[0]));
  } catch (e) { next(e); }
});
app.delete('/api/:kind/:id', async (req, res, next) => {
  if (!checkKind(req, res)) return;
  const id = Number(req.params.id);
  // un contacto va primero a la papelera; ?hard=1 (o si ya estaba en la papelera) lo borra del todo
  if (req.params.kind === 'contact' && req.query.hard !== '1') {
    try {
      const { rowCount } = await pool.query(`UPDATE items SET data = data || jsonb_build_object('deletedAt', $2::text), updated_at=now() WHERE id=$1 AND kind='contact' AND NOT (data ? 'deletedAt')`, [id, new Date().toISOString()]);
      if (rowCount) return res.json({ ok: true, trashed: true });
    } catch (e) { return next(e); }
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (req.params.kind === 'contact') await purgeContact(client, id);
    else await client.query('DELETE FROM items WHERE id=$1 AND kind=$2', [id, req.params.kind]);
    await client.query('COMMIT');
    if (req.params.kind === 'trip') tripShared();
    res.json({ ok: true });
  } catch (e) { await client.query('ROLLBACK'); next(e); } finally { client.release(); }
});
async function purgeTrash() {
  const { rows } = await pool.query(`SELECT id FROM items WHERE kind='contact' AND data ? 'deletedAt' AND (data->>'deletedAt')::timestamptz < now() - make_interval(days => $1)`, [TRASH_DAYS]);
  for (const r of rows) {
    const client = await pool.connect();
    try { await client.query('BEGIN'); await purgeContact(client, r.id); await client.query('COMMIT'); }
    catch (e) { await client.query('ROLLBACK'); console.error('papelera', e.message); } finally { client.release(); }
  }
  return rows.length;
}

// --- lo que les funciona a otros (capa colectiva del predictor de fruto) ---
// Cuentas por cruce de rubros y tipo de intro, sumadas entre quienes aceptaron compartirlas (Ajustes → Cómo sugiere la
// app). No viajan personas, nombres ni fechas; los contactos privados no cuentan; y un cruce aparece recién cuando lo
// aportan al menos dos personas distintas (core.collectiveMerge), así nadie puede deducir lo que hizo otro.
let collCache = { at: 0, stats: {}, users: 0 };
async function collectiveStats() {
  if (Date.now() - collCache.at < 3600e3) return collCache;
  const uids = [0, ...(await allUsers()).filter((u) => u.status === 'active').map((u) => u.id)]; const list = [];
  for (const uid of uids) {
    try { await runAs(uid, async () => { if ((await getSetting('shareStats')) !== true) return; const d = await loadAll(); list.push(core.collectiveCounts(d.intro, d.contact.filter((c) => !c.private && !core.isSample(c)))); }); }
    catch (e) { console.error('colectivo', uid, e.message); }
  }
  return (collCache = { at: Date.now(), stats: core.collectiveMerge(list, 2), users: list.length });
}
// Señales de una sugerencia que manda el cliente: solo números, redondeados y acotados
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const cleanSig = (g) => { if (!g || typeof g !== 'object') return null; const out = {}; for (const k of ['v', 'biz', 'soft', 'ai', 'cl', 'fr', 'cm', 'sg', 'sc', 'ob', 'co', 'mo', 'fa', 'ac', 'pf', 'pa', 'ex']) { if (g[k] == null) { if (k === 'co' || k === 'ac') out[k] = null; continue; } const n = +g[k]; if (Number.isFinite(n)) out[k] = Math.round(Math.min(1000, Math.max(-1000, n)) * 100) / 100; } return out; };

// ---------- cómo escribís: lo que corregís de los borradores antes de mandarlos ----------
// Cuando mandás un mensaje que la app (o Claude) te dejó listo y lo cambiaste, queda el par borrador → lo que mandaste,
// sin nombres, links, teléfonos ni mails. Claude los ve como ejemplos de tu estilo al redactar (no su contenido).
// Nunca de un contacto privado. Se apaga y se borra en Ajustes → IA y privacidad.
const STYLE_MAX = 12, STYLE_SHOWN = 6;
const styleScrub = lib.styleScrub;
async function styleSamples() { return (await getSetting('styleLearn')) === false ? [] : (await getSetting('styleSamples')) || []; }
// El bloque para el prompt de sistema (vacío si no hay ejemplos o lo apagaste)
async function styleBlock(when = '') {
  const xs = (await styleSamples()).slice(0, STYLE_SHOWN); if (!xs.length) return '';
  return '\n\nCÓMO ESCRIBE EL USUARIO: así corrigió borradores antes de mandarlos. ' + when + 'Imitá su estilo (largo, saludo, tono, puntuación, emojis, despedida), no el contenido. [nombre] es el nombre de la persona.\n' + xs.map((x) => `Borrador: «${x.draft}»\nLo mandó así: «${x.final}»`).join('\n\n');
}
app.post('/api/style', async (req, res, next) => {
  try {
    if ((await getSetting('styleLearn')) === false) return res.json({ ok: true, skipped: true });
    const b = req.body || {}; const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Boolean).slice(0, 4);
    const { contact: cs } = await loadAll(); const who = ids.map((id) => cs.find((c) => c.id === id)).filter(Boolean);
    if (who.some((c) => c.private)) return res.json({ ok: true, skipped: true }); // lo de un privado no va a Claude, tampoco así
    const names = [...who.map((c) => c.name), ...(Array.isArray(b.names) ? b.names.map(String).slice(0, 4) : [])];
    const draft = styleScrub(b.draft, names), final = styleScrub(b.final, names);
    if (!draft || !final || core.norm(draft) === core.norm(final) || final.length < 8) return res.json({ ok: true, skipped: true });
    const kind = ['reconnect', 'intro', 'thank', 'other'].includes(b.kind) ? b.kind : 'other';
    const prev = (await getSetting('styleSamples')) || [];
    await setSetting('styleSamples', [{ kind, ai: !!b.ai, draft, final, at: localDate() }, ...prev.filter((x) => core.norm(x.final) !== core.norm(final))].slice(0, STYLE_MAX));
    res.json({ ok: true });
  } catch (e) { next(e); }
});
app.get('/api/style', async (req, res, next) => { try { res.json({ on: (await getSetting('styleLearn')) !== false, samples: (await getSetting('styleSamples')) || [] }); } catch (e) { next(e); } });
app.delete('/api/style', async (req, res, next) => { try { await setSetting('styleSamples', []); res.json({ ok: true }); } catch (e) { next(e); } });
// Mientras mostrás tu QR: quiénes te dejaron sus datos desde que lo abriste (sin after: hasta dónde va la cuenta)
app.get('/api/meet/recent', async (req, res, next) => {
  try {
    const after = Math.max(0, Math.trunc(+req.query.after) || 0);
    const { rows } = await pool.query(`SELECT id, data->'contactIds' AS ids FROM items WHERE kind='interaction' AND data->>'source'='qr' AND id > $1 ORDER BY id DESC LIMIT 30`, [after]);
    const last = rows[0]?.id || after;
    if (!req.query.after) return res.json({ last: (await pool.query(`SELECT COALESCE(max(id), 0)::int AS m FROM items WHERE kind='interaction' AND data->>'source'='qr'`)).rows[0].m, people: [] });
    const ids = [...new Set(rows.flatMap((r) => (Array.isArray(r.ids) ? r.ids : []).map(Number)))];
    const { rows: cs } = ids.length ? await pool.query(`SELECT id, data->>'name' AS name FROM items WHERE kind='contact' AND id = ANY($1) AND NOT (data ? 'deletedAt')`, [ids]) : { rows: [] };
    res.json({ last, people: ids.map((id) => cs.find((c) => c.id === id)).filter(Boolean).map((c) => ({ id: c.id, name: c.name })) });
  } catch (e) { next(e); }
});
app.put('/api/settings', async (req, res, next) => {
  try {
    if ('about' in req.body) await setSetting('about', String(req.body.about || '').slice(0, 2000));
    if ('icsUrl' in req.body) await setSetting('icsUrl', String(req.body.icsUrl || '').trim());
    if (Array.isArray(req.body.notDup)) await setSetting('notDup', req.body.notDup.map(String).slice(-2000));
    if (Array.isArray(req.body.myEmails)) await setSetting('myEmails', req.body.myEmails.map((x) => String(x).trim().toLowerCase()).filter((x) => /^[^@\s]+@[^@\s]+$/.test(x)).slice(0, 10));
    if (Array.isArray(req.body.notKnown)) await setSetting('notKnown', req.body.notKnown.map(String).slice(-5000));
    if ('dailyPush' in req.body) await setSetting('dailyPush', !!req.body.dailyPush);
    if ('mailNotif' in req.body) await setSetting('mailNotif', !!req.body.mailNotif);
    if ('aiNotes' in req.body) await setSetting('aiNotes', !!req.body.aiNotes);
    if ('styleLearn' in req.body) { await setSetting('styleLearn', !!req.body.styleLearn); if (!req.body.styleLearn) await setSetting('styleSamples', []); } // apagarlo también borra lo aprendido
    if ('myName' in req.body) { const prev = await getSetting('myName'); const v = String(req.body.myName || '').trim().slice(0, 80); await setSetting('myName', v); if (isAdmin() && v && v !== prev) await syncHostCards(prev || ''); }
    if ('reviewAt' in req.body) await setSetting('reviewAt', /^\d{4}-\d{2}-\d{2}$/.test(req.body.reviewAt) ? req.body.reviewAt : localDate());
    if ('requestLink' in req.body) { const cur = await requestLink(); const want = req.body.requestLink; await setSetting('requestLink', want === 'new' || (!cur && want) ? { token: crypto.randomBytes(12).toString('base64url'), enabled: true } : cur ? { ...cur, enabled: !!want } : null); }
    if ('meetLink' in req.body) { const cur = await meetLink(); const want = req.body.meetLink; await setSetting('meetLink', want === 'new' || (!cur && want) ? { token: crypto.randomBytes(12).toString('base64url'), enabled: true } : cur ? { ...cur, enabled: !!want } : null); }
    if ('sugLevel' in req.body && ['estricta', 'normal', 'amplia'].includes(req.body.sugLevel)) await setSetting('sugLevel', req.body.sugLevel);
    if ('cadences' in req.body) { const c = req.body.cadences && typeof req.body.cadences === 'object' ? req.body.cadences : {}; await setSetting('cadences', Object.fromEntries([1, 2, 3, 4, 5].map((k) => [k, core.cadenceDays(c[k])]).filter((x) => x[1]))); }
    if ('shareStats' in req.body) { await setSetting('shareStats', req.body.shareStats === true); collCache.at = 0; }
    if (Array.isArray(req.body.sugLog)) await setSetting('sugLog', req.body.sugLog.filter((x) => x && /^\d+-\d+$/.test(String(x.k)) && DAY_RE.test(x.d) && DAY_RE.test(x.l)).slice(-200).map((x) => ({ k: String(x.k), d: x.d, l: x.l, n: Math.min(999, Math.max(1, Math.round(+x.n) || 1)), sig: cleanSig(x.sig) })));
    if (Array.isArray(req.body.superMapNo)) await setSetting('superMapNo', [...new Set(req.body.superMapNo.map((x) => core.rubKey(x)).filter(Boolean))].slice(-200)); // ideas para ordenar el mapa que cerraste ahí
    if (Array.isArray(req.body.superNo)) await setSetting('superNo', [...new Set(req.body.superNo.map((x) => core.rubKey(x)).filter(Boolean))].slice(-200)); // familias de rubros que no quisiste juntar
    if ('bridgeMin' in req.body) await setSetting('bridgeMin', Math.min(5, Math.max(2, Math.round(+req.body.bridgeMin) || 2)));
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---------- importar, unir duplicados, vínculos en lote, backup ----------
const cleanContact = (c) => lib.cleanImported(c, localDate());
// Una agenda grande (una red de LinkedIn puede tener 30.000) llega de a lotes: la app manda IMPORT_MAX por pedido.
// Más que eso se rechaza entero en vez de cortarlo callado. Cada contacto trae su importKey: si un lote se reenvía
// porque se cortó la conexión, los que ya entraron no se duplican (vuelven como creados). updates: los que ya estaban
// en tu red y elegiste completar con lo que trae el archivo.
const IMPORT_MAX = 2000;
app.post('/api/contacts/bulk', async (req, res, next) => {
  const raw = Array.isArray(req.body.contacts) ? req.body.contacts : []; const ups = Array.isArray(req.body.updates) ? req.body.updates : [];
  if (raw.length + ups.length > IMPORT_MAX) return res.status(413).json({ error: `Mandá de a ${IMPORT_MAX} contactos por vez`, max: IMPORT_MAX });
  const list = raw.map(cleanContact).filter((c) => c.name);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('import:' || current_schema()))`); // un reintento que llega mientras el lote anterior todavía se guarda, espera y lo ve
    const keys = list.map((c) => c.importKey).filter(Boolean); const had = new Map();
    if (keys.length) (await client.query(`SELECT * FROM items WHERE kind='contact' AND data->>'importKey' = ANY($1) AND NOT (data ? 'deletedAt')`, [keys])).rows.forEach((r) => had.set(r.data.importKey, row(r)));
    const fresh = list.filter((c) => !c.importKey || !had.has(c.importKey));
    const ins = fresh.length ? (await client.query(`INSERT INTO items(kind,data) SELECT 'contact', d FROM unnest($1::jsonb[]) WITH ORDINALITY AS t(d, n) ORDER BY n RETURNING *`, [fresh.map((c) => JSON.stringify(sealer.sealData(c, 'contact')))])).rows.map(row) : [];
    const byKey = new Map(ins.filter((c) => c.importKey).map((c) => [c.importKey, c]));
    const created = list.map((c) => (c.importKey ? had.get(c.importKey) || byKey.get(c.importKey) : null)).filter(Boolean);
    ins.filter((c) => !c.importKey).forEach((c) => created.push(c));
    // Completar a los que ya estaban: si el mismo llega dos veces, se suma lo de las dos. Vuelven todos (cambien o no),
    // así la app tiene la ficha al día aunque sea un reintento; filled: cuántos cambiaron.
    let updated = [], filled = 0;
    const want = new Map(); for (const u of ups) { if (!u || !+u.id) continue; const c = u.contact || {}; const metOk = /^\d{4}-\d{2}-\d{2}$/.test(String(c.metAt || '')) && String(c.metAt) <= localDate();
      const { name, source, closeness, canHelp, seeks, interests, importKey, metAt, ...fill } = cleanContact({ ...c, name: 'x' }); (want.get(+u.id) || want.set(+u.id, []).get(+u.id)).push({ ...fill, metAt: metOk ? metAt : '' }); }
    if (want.size) {
      const { rows } = await client.query(`SELECT * FROM items WHERE kind='contact' AND id = ANY($1) AND NOT (data ? 'deletedAt') FOR UPDATE`, [[...want.keys()]]);
      const ch = []; for (const r of rows) { let d = r.data, any = false; for (const f of want.get(r.id)) { const nd = lib.fillMissing(d, f); if (nd) { d = nd; any = true; } } if (any) ch.push([r.id, d]); else updated.push(row(r)); }
      filled = ch.length;
      if (ch.length) updated.push(...(await client.query(`UPDATE items SET data = v.d, updated_at = now() FROM (SELECT unnest($1::int[]) AS id, unnest($2::jsonb[]) AS d) v WHERE items.id = v.id RETURNING items.*`, [ch.map((x) => x[0]), ch.map((x) => JSON.stringify(sealer.sealData(x[1], 'contact')))])).rows.map(row));
    }
    await client.query('COMMIT');
    if (ins.length || filled) scheduleTagging();
    res.json({ created, updated, filled });
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); next(e); } finally { client.release(); }
});

// Ordenar los rubros viejos (core.companyRubroFixes): antes, importar guardaba la empresa como rubro. Corre una vez por
// red al arrancar (setting companyRubroFix) y se puede volver a pedir. Antes de cambiar nada guarda un backup (se
// restaura desde Ajustes → Backups). Las etiquetas de Claude siguen valiendo (son del mismo cargo y empresa): se les
// actualiza la huella para no volver a etiquetar toda la red. updated_at cambia, así la app trae las fichas nuevas.
async function cleanCompanyRubros() {
  const { rows } = await pool.query(`SELECT * FROM items WHERE kind='contact'`);
  const fixes = core.companyRubroFixes(rows.map((r) => ({ id: r.id, ...r.data })));
  if (!fixes.length) return { changed: 0 };
  const backup = await snapshot('antes de ordenar los rubros importados');
  const byId = new Map(rows.map((r) => [r.id, r.data]));
  const ch = fixes.map((f) => { const d = { ...byId.get(f.id) }; const was = hashContact(d); d.rubros = f.rubros; if (d.ai && d.ai.hash === was) d.ai = { ...d.ai, hash: hashContact(d) }; return [f.id, d]; });
  for (let i = 0; i < ch.length; i += 1000) { const part = ch.slice(i, i + 1000);
    await pool.query(`UPDATE items SET data = v.d, updated_at = now() FROM (SELECT unnest($1::int[]) AS id, unnest($2::jsonb[]) AS d) v WHERE items.id = v.id AND items.kind = 'contact'`, [part.map((x) => x[0]), part.map((x) => JSON.stringify(sealer.sealData(x[1], 'contact')))]); }
  return { changed: ch.length, backupId: backup.id };
}
async function cleanCompanyRubrosOnce() {
  if (await getSetting('companyRubroFix')) return null;
  const r = await cleanCompanyRubros();
  await setSetting('companyRubroFix', { v: 1, at: new Date().toISOString(), changed: r.changed, backupId: r.backupId || null });
  if (r.changed) { console.log(`rubros: ${r.changed} contactos importados ya no tienen la empresa como rubro (red ${uidNow()}, backup ${r.backupId})`); unifyRubros().catch(() => {}); }
  return r;
}
app.post('/api/maintenance/company-rubros', async (req, res, next) => {
  try { const r = await cleanCompanyRubros(); await setSetting('companyRubroFix', { v: 1, at: new Date().toISOString(), changed: r.changed, backupId: r.backupId || null }); if (r.changed) unifyRubros().catch(() => {}); res.json(r); } catch (e) { next(e); }
});

// Une dos contactos de la red actual: keep se queda con lo de los dos y todo lo que nombraba a drop pasa a nombrarlo.
// Devuelve la fila que queda, o null si alguno no existe. member: con qué cuenta queda atado (si no, el de alguno de los dos).
async function mergeContacts(keepId, dropId, { member = null } = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: cs } = await client.query(`SELECT * FROM items WHERE kind='contact' AND id = ANY($1) FOR UPDATE`, [[keepId, dropId]]);
    const keep = cs.find((r) => r.id === keepId), drop = cs.find((r) => r.id === dropId);
    if (!keep || !drop) { await client.query('ROLLBACK'); return null; }
    const merged = lib.mergeContactData(row(keep), row(drop));
    if (member) merged.memberId = member;
    else if (!merged.memberId && (keep.data.memberId || drop.data.memberId)) merged.memberId = keep.data.memberId || drop.data.memberId; // si uno de los dos usa Red, el que queda también
    const { rows: upd } = await client.query(`UPDATE items SET data=$1, updated_at=now() WHERE id=$2 RETURNING *`, [merged, keepId]);
    await client.query('DELETE FROM items WHERE id=$1', [dropId]);
    // reescribir referencias al contacto borrado (solo las filas que lo mencionan)
    const sid = String(dropId);
    const { rows: items } = await client.query(`SELECT id, kind, data FROM items WHERE kind = ANY($1) AND (
        data->>'a' = $2 OR data->>'b' = $2 OR data->>'contactId' = $2 OR data->>'fromId' = $2 OR data->>'resolvedBy' = $2 OR data->>'introducedBy' = $2 OR data->>'via' = $2
        OR data->'contactIds' @> $3::jsonb OR data->'needs' @> $4::jsonb OR data->'seen' @> $3::jsonb OR data->'attendees' @> $3::jsonb OR data->'met' @> $3::jsonb OR data->'followed' @> $3::jsonb)`,
      [['relation', 'intro', 'favor', 'interaction', 'inbox', 'request', 'idea', 'contact', 'task', 'trip', 'gathering', 'ext'], sid, JSON.stringify([dropId]), JSON.stringify([{ contactId: dropId }])]);
    for (const it of items) {
      const nd = lib.remapRefs(it.kind, it.data, dropId, keepId);
      if (!nd) continue;
      if ((it.kind === 'relation' || it.kind === 'intro') && +nd.a === +nd.b) { await client.query('DELETE FROM items WHERE id=$1', [it.id]); continue; }
      await client.query('UPDATE items SET data=$1, updated_at=now() WHERE id=$2', [nd, it.id]);
    }
    // vínculos del que queda: sin repetidos
    const { rows: rels } = await client.query(`SELECT id, data FROM items WHERE kind='relation' AND (data->>'a' = $1 OR data->>'b' = $1) ORDER BY id`, [String(keepId)]);
    const relSeen = new Set();
    for (const r of rels) { const k = [+r.data.a, +r.data.b].sort((x, y) => x - y).join('-'); if (relSeen.has(k)) await client.query('DELETE FROM items WHERE id=$1', [r.id]); else relSeen.add(k); }
    await client.query('COMMIT');
    scheduleTagging();
    return row(upd[0]);
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
}
app.post('/api/contacts/merge', async (req, res, next) => {
  const keepId = +req.body.keep, dropId = +req.body.drop;
  if (!keepId || !dropId || keepId === dropId) return res.status(400).json({ error: 'Elegí dos contactos distintos' });
  try {
    const r = await mergeContacts(keepId, dropId); if (!r) return res.status(404).json({ error: 'No existe' });
    await syncMemberContacts(); // si una de las dos fichas era de un invitado, su cuenta queda atada a la que queda
    res.json(r);
  } catch (e) { next(e); }
});

// Cambios en lote desde Buscar: cercanía, agregar/quitar una lista, mandar a la papelera, privado
app.post('/api/contacts/bulk-update', async (req, res, next) => {
  try {
    const ids = [...new Set((req.body.ids || []).map(Number).filter(Boolean))].slice(0, 3000);
    if (!ids.length) return res.status(400).json({ error: 'No elegiste contactos' });
    const b = req.body; const now = new Date().toISOString();
    const { rows } = await pool.query(`SELECT * FROM items WHERE kind='contact' AND id = ANY($1) AND NOT (data ? 'deletedAt')`, [ids]);
    const ch = rows.map((r) => {
      const d = { ...r.data };
      if (b.trash) d.deletedAt = now;
      if (b.closeness != null) d.closeness = Math.min(5, Math.max(1, Math.round(+b.closeness) || 2));
      if (b.closenessReviewed) d.closenessAt = localDate(); // revisaste su cercanía: no se vuelve a sugerir por un tiempo
      if (b.addTag) { const t = String(b.addTag).trim().slice(0, 40); if (t && !(d.tags || []).includes(t)) d.tags = [...(d.tags || []), t]; }
      if (b.removeTag) d.tags = (d.tags || []).filter((t) => t !== b.removeTag);
      if (b.private != null) d.private = !!b.private;
      if (b.cadence !== undefined) d.cadence = core.cadenceDays(b.cadence); // null = según su cercanía
      if (b.quiet != null) d.quiet = !!b.quiet;
      if (b.city != null) d.city = String(b.city).trim().slice(0, 80);
      if (b.country != null) d.country = String(b.country).trim().slice(0, 80);
      // juntar en un rubro más amplio: pasa a ser el principal y el que tenía queda segundo; deshacer lo saca si sigue primero
      if (b.rubroFirst) { const n = String(b.rubroFirst).replace(/\s+/g, ' ').trim().slice(0, 80); const rs = Array.isArray(d.rubros) ? d.rubros : []; if (n && !rs.some((x) => x && core.rubKey(x.name) === core.rubKey(n))) d.rubros = [{ name: n, role: '' }, ...rs].slice(0, 8); }
      if (b.rubroUnfirst) { const rs = Array.isArray(d.rubros) ? d.rubros : []; if (rs[0] && core.rubKey(rs[0].name) === core.rubKey(b.rubroUnfirst) && !rs[0].role) d.rubros = rs.slice(1); }
      return [r.id, d];
    });
    const { rows: u } = ch.length ? await pool.query(`UPDATE items SET data = v.d, updated_at = now() FROM (SELECT unnest($1::int[]) AS id, unnest($2::jsonb[]) AS d) v WHERE items.id = v.id RETURNING items.*`, [ch.map((x) => x[0]), ch.map((x) => JSON.stringify(sealer.sealData(x[1])))]) : { rows: [] };
    const out = u.map(row);
    if (b.addTag || b.removeTag || b.private != null || b.rubroFirst || b.rubroUnfirst) scheduleTagging();
    res.json({ updated: out });
  } catch (e) { next(e); }
});

// Vínculos en lote (ej: todos los que estuvieron en un encuentro se conocen entre sí)
app.post('/api/relations/bulk', async (req, res, next) => {
  try {
    const source = String(req.body.source || 'manual'); const strength = [1, 2, 3].includes(+req.body.strength) ? +req.body.strength : null;
    const { rows } = await pool.query(`SELECT data FROM items WHERE kind='relation'`);
    const have = new Set(rows.map((r) => [+r.data.a, +r.data.b].sort((x, y) => x - y).join('-')));
    const { rows: cs } = await pool.query(`SELECT id FROM items WHERE kind='contact' AND NOT (data ? 'deletedAt')`); const ids = new Set(cs.map((r) => r.id));
    const out = [];
    for (const [a, b] of (req.body.pairs || []).slice(0, 5000)) {
      const k = [+a, +b].sort((x, y) => x - y).join('-');
      if (+a === +b || have.has(k) || !ids.has(+a) || !ids.has(+b)) continue;
      have.add(k); out.push(await insert('relation', { a: +a, b: +b, source, ...(strength ? { strength } : {}), date: localDate() }));
    }
    res.json({ created: out });
  } catch (e) { next(e); }
});

app.get('/api/export', async (req, res, next) => {
  try { const out = await exportData(); res.setHeader('content-disposition', `attachment; filename="red-backup-${localDate()}.json"`); res.json(out); } catch (e) { next(e); }
});

// ---------- Claude ----------
// Los modelos actuales piensan antes de responder y ese razonamiento cuenta dentro de max_tokens:
// con un tope chico se quedaban sin lugar y la respuesta llegaba cortada o vacía ("Claude no devolvió JSON").
// Por eso el tope real tiene margen de sobra; la extensión de cada respuesta la marca el prompt.
const MIN_MAX_TOKENS = 16000;
// Tareas de extracción simples (etiquetar, ordenar un perfil, armar una ficha dictada) van a un modelo más barato.
// Si preferís el principal para todo: CLAUDE_MODEL_FAST=<el mismo que CLAUDE_MODEL>.
const CLAUDE_MODEL_FAST = process.env.CLAUDE_MODEL_FAST || 'claude-haiku-5-5';
// Lo que va antes de esta marca en el mensaje es el contexto de la red: se manda como bloque de sistema con cache,
// así las consultas seguidas (cualquiera sea la pantalla) lo pagan una vez y después a ~5%.
const CTX_SPLIT = '\n\u0000\n';
let fastBroken = false;
// Un pedido a Claude: con tiempo límite y un reintento si la API está sobrecargada o falla de su lado (429, 5xx, 529) o
// se corta la conexión. Respeta retry-after (hasta 20 s). Devuelve { r, j } como antes; si los dos intentos fallan por
// la red, el error es 502 con un mensaje para mostrar.
const CLAUDE_TIMEOUT_MS = +process.env.CLAUDE_TIMEOUT_MS || 120e3;
const CLAUDE_RETRY_MS = process.env.CLAUDE_RETRY_MS != null ? +process.env.CLAUDE_RETRY_MS : 1500;
const RETRYABLE = new Set([429, 500, 502, 503, 504, 529]);
async function anthropicPost(body) {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(ANTHROPIC_BASE_URL + '/v1/messages', { method: 'POST', headers: API_HEADERS(), body: JSON.stringify(body), signal: AbortSignal.timeout(CLAUDE_TIMEOUT_MS) });
      if (attempt < 2 && RETRYABLE.has(r.status)) {
        const ra = +r.headers.get('retry-after'); await r.text().catch(() => {});
        console.error('claude: la API contestó', r.status, '— reintento');
        await new Promise((ok) => setTimeout(ok, ra > 0 ? Math.min(20e3, ra * 1000) : CLAUDE_RETRY_MS)); continue;
      }
      return { r, j: await r.json().catch(() => ({})) };
    } catch (e) {
      if (attempt < 2) { console.error('claude: falló la conexión (' + e.message + ') — reintento'); await new Promise((ok) => setTimeout(ok, CLAUDE_RETRY_MS)); continue; }
      throw Object.assign(new Error(e.name === 'TimeoutError' ? 'Claude tardó demasiado en responder. Probá de nuevo.' : 'No pude hablar con Claude. Probá de nuevo en un rato.'), { status: 502 });
    }
  }
}
// Tope mensual de consultas de cada invitado (las tareas automáticas no cuentan). El dueño no tiene tope.
// uid → pedidos a Claude en curso (cada uno vale hasta que se anota su uso, o 2 minutos si falló)
const aiFlying = { m: new Map(), get(uid) { const now = Date.now(); const xs = (this.m.get(uid) || []).filter((t) => t > now); this.m.set(uid, xs); return xs.length; }, add(uid) { this.m.set(uid, [...(this.m.get(uid) || []), Date.now() + 120e3]); }, done(uid) { const xs = this.m.get(uid) || []; xs.shift(); if (!xs.length) this.m.delete(uid); } };
async function aiGate() {
  const uid = uidNow(); if (!uid) return;
  const u = await userById(uid); const cap = await aiCapOf(u);
  const { rows } = await gq(`SELECT count(*)::int AS n FROM items WHERE kind='usage' AND (data->>'uid')::int = $1 AND NOT (data ? 'bg') AND NOT (data ? 'follow') AND created_at >= date_trunc('month', now())`, [uid]);
  // lo que está en curso también cuenta: el uso se anota cuando Claude contesta, y varios pedidos a la vez pasaban todos
  const flying = aiFlying.get(uid) || 0;
  if (rows[0].n + flying >= cap) throw Object.assign(new Error(`Llegaste al tope de IA de este mes (${cap} consulta${cap === 1 ? '' : 's'}). Tu Red sigue andando sin IA y el mes que viene vuelve.`), { status: 429 });
  // además del tope de consultas, uno en dólares: un pedido largo al copiloto cuesta bastante más que una pregunta
  const capUsd = await guestCapUsd();
  if (capUsd != null && ((await monthSpend()).by.get(uid) || 0) >= capUsd) throw Object.assign(new Error('Llegaste al tope de IA de este mes. Tu Red sigue andando sin IA y el mes que viene vuelve.'), { status: 429 });
  aiFlying.add(uid);
}
function logUsage(model, usage, opts) {
  const u = usage || {}; const st = als.getStore() || {};
  const row = { uid: st.uid || 0, route: opts.route || st.route || 'tarea', model, in: +u.input_tokens || 0, out: +u.output_tokens || 0, cr: +u.cache_read_input_tokens || 0, cw: +u.cache_creation_input_tokens || 0 };
  if (opts.bg) row.bg = true; if (opts.follow) row.follow = true; if (opts.batch) row.batch = true;
  if (row.uid && !opts.bg && !opts.follow) aiFlying.done(row.uid); // ya quedó anotado: deja de contar como "en curso"
  const est = costEst(model, { tin: row.in, tout: row.out, cr: row.cr, cw: row.cw }) * (opts.batch ? 0.5 : 1); spend.total += est; spend.by.set(row.uid, (spend.by.get(row.uid) || 0) + est); // el corte no espera al próximo recuento
  gq(`INSERT INTO items(kind,data) VALUES ('usage',$1)`, [row]).catch((e) => console.error('uso', e.message));
}
// opts: fast (modelo barato), effort (por esta llamada), route (nombre para el registro de uso), bg (tarea automática),
// memo (días): si ya se contestó exactamente este pedido hace menos de esos días, devuelve lo guardado sin llamar a Claude.
// La clave no incluye el resumen general de la red (lo que va antes de CTX_SPLIT): solo lo propio del pedido, así un brief
// se vuelve a generar cuando cambia la ficha, los encuentros o la gente relacionada, no cada vez que tocás a otro contacto.
function claudeParts(system, user) {
  let sys = system;
  if (typeof user === 'string' && user.includes(CTX_SPLIT)) {
    const at = user.indexOf(CTX_SPLIT);
    sys = [{ type: 'text', text: 'DATOS DE LA RED DEL USUARIO:\n' + user.slice(0, at), cache_control: { type: 'ephemeral' } }, { type: 'text', text: system }];
    user = user.slice(at + CTX_SPLIT.length).trim();
  }
  return { sys, user };
}
const effortOf = (opts) => (CLAUDE_EFFORT ? opts.effort || CLAUDE_EFFORT : '');
const claudeBody = (model, sys, user, maxTokens, effort) => { const body = { model, max_tokens: Math.max(maxTokens, MIN_MAX_TOKENS), system: sys, messages: [{ role: 'user', content: user }] }; if (effort) body.output_config = { effort }; return body; };
const API_HEADERS = () => ({ 'content-type': 'application/json', 'x-api-key': ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' });
async function claude(system, user0, maxTokens = 1500, opts = {}) {
  if (!ANTHROPIC_API_KEY) throw Object.assign(new Error('Falta ANTHROPIC_API_KEY'), { status: 400 });
  const lang = await langNow(); const parts = claudeParts(system, user0); const sys = withLang(parts.sys, lang), user = parts.user;
  const memoKey = opts.memo && typeof user === 'string' ? sha256(JSON.stringify([opts.route || als.getStore()?.route || '', system, user, ...(lang === 'es' ? [] : [lang])])) : null;
  if (memoKey) { const { rows } = await pool.query(`SELECT data->>'text' AS text FROM items WHERE kind='aicache' AND data->>'key'=$1 AND created_at > now() - make_interval(days => $2) ORDER BY id DESC LIMIT 1`, [memoKey, +opts.memo]); if (rows[0]?.text) return rows[0].text; }
  if (!opts.bg) await aiGate();
  await budgetGate(!!opts.bg);
  const effort = effortOf(opts);
  const call = async (model) => {
    return { ...(await anthropicPost(claudeBody(model, sys, user, maxTokens, effort))), model };
  };
  let out = await call(opts.fast && !fastBroken ? CLAUDE_MODEL_FAST : CLAUDE_MODEL);
  // si la cuenta no tiene el modelo barato (o no acepta algún parámetro), se usa el principal
  if (!out.r.ok && opts.fast && CLAUDE_MODEL_FAST !== CLAUDE_MODEL && [400, 404].includes(out.r.status)) { console.error('claude: modelo rápido falló, uso el principal:', out.j.error?.message || out.r.status); out = await call(CLAUDE_MODEL); if (out.r.ok) fastBroken = true; } // no pagar dos llamadas cada vez
  const { r, j } = out;
  if (!r.ok) throw Object.assign(new Error(j.error?.message || 'Error de Claude'), { status: 502 });
  logUsage(out.model, j.usage, opts);
  const text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  if (j.stop_reason === 'refusal') throw Object.assign(new Error('Claude no quiso responder este pedido. Probá reformularlo.'), { status: 502 });
  if (j.stop_reason === 'max_tokens') console.error('claude: respuesta cortada por max_tokens', JSON.stringify(j.usage || {}));
  if (!text.trim()) throw Object.assign(new Error(j.stop_reason === 'max_tokens' ? 'Claude se quedó sin espacio para responder. Probá de nuevo.' : 'Claude devolvió una respuesta vacía'), { status: 502 });
  // se espera a que quede guardado: si no, el mismo pedido repetido enseguida no lo encuentra y vuelve a llamar a Claude
  if (memoKey && j.stop_reason !== 'max_tokens') await pool.query(`INSERT INTO items(kind,data) VALUES ('aicache',$1)`, [{ key: memoKey, text }]).catch((e) => console.error('memo', e.message));
  return text;
}

// ---------- pedidos por lotes (Message Batches): mitad de precio a cambio de esperar ----------
// Para lo automático que no apura (etiquetar contactos, el matchmaker de la semana). Se manda el lote, se guarda su id y
// se lo va a buscar más tarde (a los pocos minutos y en cada tick). Si la cuenta o el proxy no lo soportan, se sigue como antes.
let batchBroken = false;
const BATCH_POLL_MS = +process.env.BATCH_POLL_MS || 90e3;
// reqs: [{ custom_id, system, user, max }] → id del lote, o null si no se pudo (el que llama sigue con el pedido directo)
async function batchSubmit(reqs, opts = {}) {
  if (!ANTHROPIC_API_KEY || batchBroken || !reqs.length) return null;
  await budgetGate(true);
  const model = opts.fast && !fastBroken ? CLAUDE_MODEL_FAST : CLAUDE_MODEL;
  const requests = reqs.map((q) => { const { sys, user } = claudeParts(q.system, q.user); return { custom_id: q.custom_id, params: claudeBody(model, sys, user, q.max || 1500, effortOf(opts)) }; });
  try {
    const r = await fetch(ANTHROPIC_BASE_URL + '/v1/messages/batches', { method: 'POST', headers: API_HEADERS(), body: JSON.stringify({ requests }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && typeof j.id === 'string' && j.processing_status) return j.id;
    if (r.status !== 429 && r.status < 500) { batchBroken = true; console.error('lotes: no disponibles, sigo con pedidos directos:', j.error?.message || r.status); }
  } catch (e) { console.error('lotes', e.message); }
  return null;
}
// null: todavía no terminó. { gone: true }: ya no existe. Si terminó: Map custom_id → { text, usage, model }
async function batchResults(id) {
  const base = ANTHROPIC_BASE_URL + '/v1/messages/batches/' + encodeURIComponent(id);
  const r = await fetch(base, { headers: API_HEADERS() }); if (r.status === 404) return { gone: true };
  const j = await r.json().catch(() => ({})); if (!r.ok || j.processing_status !== 'ended') return null;
  const rr = await fetch(base + '/results', { headers: API_HEADERS() }); if (!rr.ok) return null;
  const out = new Map();
  for (const line of (await rr.text()).split('\n')) {
    if (!line.trim()) continue; let x; try { x = JSON.parse(line); } catch (_) { continue; }
    const m = x.result && x.result.type === 'succeeded' ? x.result.message : null; if (!m) continue;
    out.set(x.custom_id, { text: (m.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n'), usage: m.usage, model: m.model || CLAUDE_MODEL });
  }
  return out;
}
const pollBatchesSoon = () => [BATCH_POLL_MS, BATCH_POLL_MS * 4].forEach((ms) => setTimeout(() => collectBatches().catch((e) => console.error('lotes', e.message)), ms).unref());
async function collectBatches() {
  if (!ANTHROPIC_API_KEY) return;
  const old = (b) => Date.now() - b.at > 26 * 3600e3; // un lote vence a las 24 h
  const tb = await getSetting('tagBatch');
  if (tb) {
    const r = await batchResults(tb.id).catch((e) => { console.error('lote de etiquetas', e.message); return null; });
    if (r || old(tb)) {
      await setSetting('tagBatch', null); let n = 0;
      if (r && !r.gone) for (const [i, hashes] of (tb.chunks || []).entries()) {
        const x = r.get('tag-' + i); if (!x) continue;
        logUsage(x.model, x.usage, { route: 'etiquetado', bg: true, batch: true });
        try { n += await applyTags(extractJson(x.text), hashes); } catch (_) { /* ese grupo se vuelve a pedir cuando cambie algo */ }
      }
      if (n) scheduleTagging(); // lo que haya cambiado mientras el lote corría
    }
  }
  const mb = await getSetting('matchBatch');
  if (mb) {
    const r = await batchResults(mb.id).catch((e) => { console.error('lote del matchmaker', e.message); return null; });
    if (r || old(mb)) {
      await setSetting('matchBatch', null); const x = r && !r.gone ? r.get('match') : null;
      if (x) { logUsage(x.model, x.usage, { route: 'matchmaker', bg: true, batch: true }); try { await matchSave(extractJson(x.text), await aiData(), mb.ctxHash); } catch (e) { console.error('matchmaker por lote', e.message); } }
    }
  }
}
function extractJson(text) {
  const s = text.indexOf('{'), e = text.lastIndexOf('}');
  try {
    if (s < 0 || e < s) throw new Error('sin objeto');
    return JSON.parse(text.slice(s, e + 1));
  } catch {
    console.error('claude: respuesta sin JSON válido:', text.slice(0, 500));
    throw Object.assign(new Error('Claude no devolvió JSON'), { status: 502 });
  }
}
const JSON_ONLY = ' Respondé SOLO con un objeto JSON válido, sin texto alrededor.';
const claudeJson = async (system, user, max, opts) => extractJson(await claude(system + JSON_ONLY, user, max, opts));

const localDate = (d) => lib.localDate(d); // zona: APP_TZ (por defecto Buenos Aires)
const daysSince = (d) => Math.floor((new Date(localDate() + 'T12:00:00Z').getTime() - new Date(String(d).slice(0, 10) + 'T12:00:00Z').getTime()) / 864e5);
const SYS_BASE = 'Sos el copiloto de un superconector: alguien que conecta gente por negocios, favores puntuales o simple afinidad, convencido de que cuanta más gente conecta, más oportunidades surgen. Hablás en español rioplatense, directo y concreto.';

// Perfil compacto de cada contacto para los prompts
function profile(c, names) {
  const ai = c.ai || {};
  const parts = [`#${c.id} ${c.name}`];
  const rub = core.jobsOf(c).map((r) => (r.name ? r.name + (r.role ? ` (${r.role})` : '') : r.role)).join(', ');
  if (rub) parts.push('rubros: ' + rub);
  const place = core.placeOf(c); if (place) parts.push('vive en ' + place);
  parts.push('cercanía ' + (c.closeness || 2) + '/5');
  const offers = [c.canHelp, (ai.offers || []).join(', ')].filter(Boolean).join(' | ');
  const seeks = [c.seeks, (ai.seeks || []).join(', ')].filter(Boolean).join(' | ');
  const ints = [c.interests, (ai.interests || []).join(', ')].filter(Boolean).join(' | ');
  if (offers) parts.push('ofrece: ' + offers);
  if (seeks) parts.push('busca: ' + seeks);
  if (ints) parts.push('le interesa: ' + ints);
  if (c.contactPref) parts.push('prefiere que le escriban por: ' + c.contactPref);
  if (c.introducedBy && names[c.introducedBy]) parts.push('te lo presentó ' + names[c.introducedBy]);
  if ((c.tags || []).length) parts.push('listas: ' + c.tags.join(', '));
  const ev = (c.events || []).slice(-2); if (ev.length) parts.push('novedades: ' + ev.map((e) => `${e.text}${e.date ? ' (' + e.date + ')' : ''}`).join('; '));
  if (c.notes) parts.push('notas: ' + String(c.notes).slice(0, 160));
  return parts.join(' · ');
}
async function networkContext(d, { maxContacts = 350, withInteractions = false } = {}) {
  const names = Object.fromEntries(d.contact.map((c) => [c.id, c.name]));
  const cs = d.contact.slice().sort((a, b) => (b.closeness || 0) - (a.closeness || 0)).slice(0, maxContacts);
  const about = await getSetting('about');
  const lines = [];
  if (about) lines.push('SOBRE EL USUARIO: ' + about);
  lines.push('CONTACTOS:', ...cs.map((c) => '- ' + profile(c, names)));
  lines.push('SE CONOCEN ENTRE SÍ (pares de ids): ' + (d.relation.map((r) => `${r.a}-${r.b}`).join(', ') || 'ninguno'));
  const open = d.request.filter((r) => r.status !== 'resuelto');
  if (open.length) lines.push('PEDIDOS ABIERTOS:', ...open.map((r) => `- [pedido ${r.id}] ${r.fromId ? names[r.fromId] + ' (#' + r.fromId + ')' : 'El usuario'} necesita: ${r.need}`));
  if (d.idea.length) lines.push('IDEAS DEL USUARIO:', ...d.idea.map((i) => `- ${i.title}: necesita ${(i.needs || []).map((n) => n.label).join(', ')}`));
  const today = localDate();
  lines.push(...introMemory(d, names, today));
  // lo de arriba es igual para todas las consultas (va a cache); los encuentros cambian seguido y van aparte
  let tail = '';
  if (withInteractions) {
    const last = d.interaction.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 40);
    tail = ['ÚLTIMOS ENCUENTROS:', ...last.map((i) => `- ${i.date} con ${(i.contactIds || []).map((x) => names[x]).filter(Boolean).join(', ')}: ${i.summary || ''}${i.pending ? ' (pendiente: ' + i.pending + ')' : ''}`)].join('\n');
  }
  return lines.join('\n') + CTX_SPLIT + tail;
}
// Contexto con foco: de toda la red va un renglón corto por persona (alcanza para ubicarla y va a cache);
// la ficha completa, solo de quienes tienen que ver con la consulta. Mucho más liviano que mandar todas las fichas.
function brief1(c) {
  const ai = c.ai || {}; const parts = [`#${c.id} ${c.name}`];
  const rub = core.jobsOf(c).map((r) => (r.name ? r.name + (r.role ? ` (${r.role})` : '') : r.role)).join(', '); if (rub) parts.push(rub);
  const place = core.placeOf(c); if (place) parts.push(place);
  parts.push('c' + (c.closeness || 2));
  if ((ai.offers || []).length) parts.push('ofrece: ' + ai.offers.slice(0, 4).join(', ')); else if (c.canHelp) parts.push('ofrece: ' + String(c.canHelp).slice(0, 60));
  if ((ai.seeks || []).length) parts.push('busca: ' + ai.seeks.slice(0, 3).join(', ')); else if (c.seeks) parts.push('busca: ' + String(c.seeks).slice(0, 60));
  return parts.join(' · ');
}
// Qué intros ya pasaron (no repetirlas) y qué cruces el usuario dijo que no tienen sentido (para aprender de eso).
// Lo usan el análisis de la semana y el copiloto.
function introMemory(d, names, today = localDate()) {
  const out = [];
  const skip = d.intro.filter((i) => !(i.status === 'pospuesta' && (i.until || '') <= today));
  if (skip.length) out.push('INTROS YA HECHAS, POSPUESTAS O DESCARTADAS (no repetir): ' + skip.map((i) => `${i.a}-${i.b}`).join(', '));
  // lo descartado "por no tener sentido" y todo lo que el usuario descartó con un motivo escrito por él
  const WHY = { 'sin-sentido': 'no tenía sentido', conocidos: 'ya se conocían', momento: 'no era el momento', miedo: 'no se animó o no quiso' };
  const taught = d.intro.filter((i) => ['descartada', 'pospuesta'].includes(i.status) && ((i.why === 'sin-sentido' && i.reason) || i.note)).slice(-30);
  if (taught.length) out.push('SUGERENCIAS QUE EL USUARIO DESCARTÓ Y POR QUÉ (aprendé qué tipo de cruce NO le sirve y no propongas parecidas; cuando escribió un motivo, es lo que más pesa: puede hablar de una de las personas —y entonces vale para otros cruces con ella—, de la relación entre las dos o del tipo de cruce):',
    ...taught.map((i) => `- ${names[i.a] || '#' + i.a} y ${names[i.b] || '#' + i.b} (${WHY[i.status === 'pospuesta' ? 'momento' : i.why] || 'descartada'})${i.reason ? `: la sugerencia decía "${String(i.reason).slice(0, 160)}"` : ''}${i.note ? ` · motivo del usuario: "${String(i.note).slice(0, 300)}"` : ''}`));
  return out;
}
// opts.intros: sumar introMemory (el copiloto). Si la red no entra entera (maxContacts), se dice cuántos quedaron afuera:
// si no, Claude cree que el resumen es toda la red y contesta "no tenés a nadie" sin buscar.
async function focusContext(d, focus, { maxContacts = 350, maxFocus = 60, intros = false } = {}) {
  const names = Object.fromEntries(d.contact.map((c) => [c.id, c.name]));
  const want = [...new Set([...focus].map(Number))].filter((id) => names[id]).slice(0, maxFocus); const wset = new Set(want);
  const cs = d.contact.slice().sort((a, b) => (wset.has(b.id) - wset.has(a.id)) || (b.closeness || 0) - (a.closeness || 0)).slice(0, maxContacts).sort((a, b) => a.id - b.id);
  const about = await getSetting('about'); const lines = [];
  if (about) lines.push('SOBRE EL USUARIO: ' + about);
  const fmt = '(#id nombre · rubros · dónde vive · c = cercanía de 1 a 5 · etiquetas)';
  lines.push(cs.length < d.contact.length
    ? `LAS ${cs.length} PERSONAS MÁS CERCANAS O MÁS RELEVANTES DE UNA RED DE ${d.contact.length}, RESUMIDAS ${fmt}. Las otras ${d.contact.length - cs.length} no están acá: antes de decir que no hay nadie que sirva, buscalas con buscar_contactos.`
    : `TODA LA RED, RESUMIDA ${fmt}:`, ...cs.map((c) => '- ' + brief1(c)));
  lines.push('SE CONOCEN ENTRE SÍ (pares de ids): ' + (d.relation.map((r) => `${r.a}-${r.b}`).join(', ') || 'ninguno'));
  const open = d.request.filter((r) => r.status !== 'resuelto');
  if (open.length) lines.push('PEDIDOS ABIERTOS:', ...open.map((r) => `- [pedido ${r.id}] ${r.fromId ? names[r.fromId] + ' (#' + r.fromId + ')' : 'El usuario'} necesita: ${r.need}`));
  if (intros) lines.push(...introMemory(d, names));
  const byId = new Map(d.contact.map((c) => [c.id, c]));
  const detail = want.length ? ['FICHAS COMPLETAS DE QUIENES MÁS TIENEN QUE VER CON ESTA CONSULTA (del resto tenés el resumen de arriba):', ...want.map((id) => '- ' + profile(byId.get(id), names))].join('\n') : '';
  return lines.join('\n') + CTX_SPLIT + detail;
}
// A quiénes mirar de cerca para una consulta: los que encuentra la búsqueda local (con sinónimos), quienes los presentan y los más cercanos
function shortlistQuery(d, texts, extra = []) {
  const ids = new Set(extra.filter((x) => x != null).map(Number));
  const places = [...new Set(d.contact.flatMap((c) => [c.city, c.country]).filter(Boolean))];
  for (const t of [].concat(texts).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 10)) {
    try { const r = core.whoDoes(t, d.contact, { relations: d.relation, places }); [...r.hace, ...r.afines, ...r.seekers, ...r.connectors].slice(0, 30).forEach((x) => { if (x && x.id != null) ids.add(+x.id); if (x && x.via != null) ids.add(+x.via); }); } catch (e) { console.error('shortlist', e.message); }
  }
  d.contact.slice().sort((a, b) => (b.closeness || 0) - (a.closeness || 0)).slice(0, 15).forEach((c) => ids.add(c.id));
  return ids;
}
// Para una persona: ella, quienes conoce, quien la presentó y quienes calzan con lo que busca, ofrece o le interesa
function shortlistPerson(d, id) {
  const c = d.contact.find((x) => x.id === id); if (!c) return new Set([id]);
  const near = d.relation.filter((r) => r.a === id || r.b === id).map((r) => (r.a === id ? r.b : r.a)).slice(0, 25);
  const phrases = [c.seeks, c.canHelp, c.interests].flatMap((v) => String(v || '').split(/[,;\n]+/)).map((x) => x.trim()).filter(Boolean).slice(0, 8);
  return shortlistQuery(d, [...phrases, ...(c.rubros || []).filter((r) => r && r.name).map((r) => r.name).slice(0, 2)], [id, c.introducedBy, ...near]);
}

// --- etiquetado automático de contactos (normaliza ofrece/busca/intereses) ---
// de las notas solo cuenta lo que se le manda a Claude (los primeros 300 caracteres): editar el resto no re-etiqueta
const hashContact = (c) => crypto.createHash('md5').update(JSON.stringify([c.name, c.rubros, c.canHelp, c.seeks, c.interests, c.notes == null ? c.notes : String(c.notes).slice(0, 300), c.tags])).digest('hex');
function scheduleTagging() { if (!ANTHROPIC_API_KEY) return; const t = tstate(); clearTimeout(t.tagTimer); t.tagTimer = setTimeout(() => { tagContacts().catch((e) => console.error('tag', e.message)); unifyRubros().then(() => unifyExtRubros()).catch((e) => console.error('rubros', e.message)); }, 4000); }
// bg: tarea automática (al guardar un contacto, al arrancar): no cuenta para el tope del invitado. Pedida a mano, sí.
const TAG_SYS = SYS_BASE + ' Tu tarea: normalizar perfiles para poder cruzarlos.';
const tagPrompt = (batch) => { const list = batch.map((c) => `#${c.id} ${c.name} · rubros: ${core.jobsOf(c).map((r) => (r.name ? r.name + (r.role ? ' (' + r.role + ')' : '') : r.role)).join(', ')}${c.company ? ' · empresa: ' + c.company : ''} · puede ayudar con: ${c.canHelp || '-'} · busca: ${c.seeks || '-'} · le interesa: ${c.interests || '-'} · notas: ${String(c.notes || '-').slice(0, 300)}`).join('\n'); return `Para cada contacto devolvé etiquetas cortas (1-3 palabras, minúscula, en español, términos genéricos y canónicos para que coincidan entre personas: por ej. "inversión" para capital/fondos/inversor, "local comercial" para local/planta baja comercial, "pediatría" para pediatra). Inferí lo razonable del rubro y rol, sin inventar datos personales.
${list}

Formato: {"<id>": {"offers": [...], "seeks": [...], "interests": [...], "sectors": [...]}}  (máx. 6 por lista)`; };
const tagHashes = (batch) => Object.fromEntries(batch.map((c) => [c.id, hashContact(c)]));
// out: lo que devolvió Claude; hashes: id → huella del contacto cuando se pidió (si después cambió, se vuelve a etiquetar)
async function applyTags(out, hashes) {
  let n = 0;
  for (const [id, hash] of Object.entries(hashes)) {
    const t = out[String(id)] || out['#' + id]; if (!t) continue;
    const ai = { offers: (t.offers || []).slice(0, 6), seeks: (t.seeks || []).slice(0, 6), interests: (t.interests || []).slice(0, 6), sectors: (t.sectors || []).slice(0, 6), hash };
    await pool.query(`UPDATE items SET data = data || jsonb_build_object('ai', $1::jsonb), updated_at = now() WHERE id=$2 AND kind='contact'`, [ai, +id]);
    n++;
  }
  return n;
}
async function tagContacts(force = false, bg = true) {
  const ts = tstate();
  if (!ANTHROPIC_API_KEY || ts.tagging) return 0;
  { const u = uidNow() ? await userById(uidNow()) : null; if (u && u.hosted && !(+u.aiCap > 0)) return 0; } // cuentas de comunidades creadas por miembros: sin IA salvo que quien administra les dé tope
  ts.tagging = true;
  try {
    const { contact } = await aiData();
    const todo = contact.filter((c) => force || !c.ai || c.ai.hash !== hashContact(c));
    if (!todo.length) return 0;
    const chunks = []; for (let i = 0; i < todo.length; i += 25) chunks.push(todo.slice(i, i + 25));
    const opts = { fast: true, effort: 'low', route: 'etiquetado', bg };
    // Lo automático no apura: va por lotes (mitad de precio) y las etiquetas llegan en unos minutos. Lo que pedís a mano, al toque.
    if (bg && !batchBroken) {
      if (await getSetting('tagBatch')) return 0; // hay un lote en curso: cuando llegue se mira qué falta
      const id = await batchSubmit(chunks.map((b, i) => ({ custom_id: 'tag-' + i, system: TAG_SYS + JSON_ONLY, user: tagPrompt(b), max: 3000 })), opts);
      if (id) { await setSetting('tagBatch', { id, at: Date.now(), chunks: chunks.map(tagHashes) }); pollBatchesSoon(); return 0; }
    }
    let n = 0;
    for (const b of chunks) n += await applyTags(await claudeJson(TAG_SYS, tagPrompt(b), 3000, opts), tagHashes(b));
    return n;
  } finally { ts.tagging = false; }
}
// --- rubros: el mismo rubro escrito distinto ("musica" y "Música", "Abogado" y "Abogacía") ---
// Sin tildes ni mayúsculas ya se agrupan solos (core.rubKey). Lo demás (plurales, errores de tipeo, otro idioma, el oficio
// y su rubro, sinónimos claros) lo decide Claude, solo cuando aparece un nombre que todavía no vio. No se tocan los
// contactos: se guarda un { clave: canónico } en 'rubroAlias' y la app muestra y agrupa con eso.
const RUBRO_V = 2; // sube cuando cambia lo que se le pide a Claude: todos los rubros se vuelven a mirar
const RUBRO_SYS = SYS_BASE + ' Tu tarea: ordenar los rubros (sectores o categorías de trabajo) de una agenda de contactos.';
// De a una por usuario: si ya hay una en curso, se espera a que termine y se mira si quedó algo nuevo.
async function unifyRubros(bg = true) {
  if (!ANTHROPIC_API_KEY) return null;
  const ts = tstate(); while (ts.unifying) await ts.unifying.catch(() => {});
  const run = unifyRubrosNow(bg); ts.unifying = run;
  try { return await run; } finally { if (ts.unifying === run) ts.unifying = null; }
}
async function unifyRubrosNow(bg) {
  { const u = uidNow() ? await userById(uidNow()) : null; if (u && u.hosted && !(+u.aiCap > 0)) return null; } // igual que el etiquetado
  const { contact } = await aiData();
  const by = new Map(); // clave → { n, names: Map forma → cantidad }
  contact.forEach((c) => (c.rubros || []).forEach((r) => { const v = String((r && r.name) || '').trim(); const k = core.rubKey(v); if (!k) return; const x = by.get(k) || { n: 0, names: new Map() }; x.n++; x.names.set(v, (x.names.get(v) || 0) + 1); by.set(k, x); }));
  const prev = (await getSetting('rubroAlias')) || {}; const map = prev.map || {}; const fams = prev.fams || []; const seen = new Set(prev.v === RUBRO_V ? prev.seen || [] : []); // otra versión: se vuelve a mirar todo
  const keys = [...by.keys()]; const fresh = keys.filter((k) => !seen.has(k));
  if (!fresh.length) return { map, fams };
  if (keys.length < 2) { await setSetting('rubroAlias', { v: RUBRO_V, map, fams: [], seen: keys }); return { map, fams: [] }; }
  const top = [...by.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 300).map(([, x]) => [[...x.names.entries()].sort((a, b) => b[1] - a[1])[0][0], x.n]);
  const before = {}; Object.entries(map).forEach(([k, v]) => { if (by.has(k)) (before[v] = before[v] || []).push(top.find(([n]) => core.rubKey(n) === k)?.[0] || k); });
  const prevTxt = Object.entries(before).filter(([, vs]) => vs.length > 1).map(([v, vs]) => `- ${v}: ${vs.join(', ')}`).join('\n');
  const out = await claudeJson(RUBRO_SYS, `Rubros que cargó el usuario (entre paréntesis, cuántos contactos tiene cada uno):
${top.map(([n, c]) => `- ${n} (${c})`).join('\n')}
${prevTxt ? `\nGrupos que ya armaste antes (mantenelos y mantené su nombre, salvo un error evidente):\n${prevTxt}\n` : ''}
Agrupá los que son EL MISMO rubro escrito distinto: errores de tipeo, singular y plural, masculino y femenino, abreviaturas, en otro idioma ("Music" = "Música"), el oficio y su rubro ("Abogado" = "Abogacía", "Músico" = "Música") y sinónimos claros ("Abogacía" = "Legal", "Inmobiliaria" = "Real estate").
NO juntes rubros distintos aunque sean vecinos o uno incluya al otro: "Marketing" y "Ventas", "Salud" y "Psicología", "Tecnología" y "Software", "Finanzas" y "Contabilidad" son rubros distintos. Ante la duda, no los juntes.
Para cada grupo elegí un nombre: el más claro y bien escrito (con tildes y mayúscula inicial), en lo posible uno de la lista.

Aparte, "families": rubros DISTINTOS pero del mismo mundo que conviene ver juntos bajo un rubro más amplio, para ordenar la red en menos grupos: "Pintura" y "Música" → "Arte"; "Abogacía" y "Contabilidad" → "Servicios profesionales". Solo cuando la familia es evidente y suma claridad: de 2 a 6 rubros cada una, como mucho 5 familias, cada rubro en una sola. Si el nombre amplio ya está en la lista, usalo tal cual (y puede tener un solo rubro adentro). En "why", en pocas palabras, qué tienen en común.

Formato: {"groups": [{"name": "Música", "variants": ["musica", "Músico", "Music"]}], "families": [{"name": "Arte", "members": ["Pintura", "Música"], "why": "expresiones artísticas"}]}. En groups, solo grupos de 2 o más; lo que no se junta con nada no va. Las variantes y los miembros, tal cual aparecen en la lista.`, 2500, { fast: true, effort: 'low', route: 'rubros', bg });
  const next = core.rubroAliasClean(out, top.map(([n]) => n));
  const nextFams = core.rubroFamiliesClean(out, top.map(([n]) => n), next);
  await setSetting('rubroAlias', { v: RUBRO_V, map: next, fams: nextFams, seen: [...new Set([...keys, ...seen])].slice(-3000) });
  return { map: next, fams: nextFams };
}
// Los rubros de las redes de tus invitados, en tus palabras: si alguien tiene "abogado" y vos "Legal", es lo mismo, y en la
// red extendida no cuenta como hueco ni se pierde al buscar. Claude mira solo lo nuevo (o todo lo que no calzaba, si
// cambiaron tus rubros). Se guarda { clave de su rubro: tu rubro } en 'extRubros'. Solo viajan nombres de rubro.
const EXT_RUBRO_V = 1;
async function unifyExtRubros(bg = true) {
  if (!ANTHROPIC_API_KEY) return null;
  const ts = tstate(); while (ts.extUnifying) await ts.extUnifying.catch(() => {});
  const run = unifyExtRubrosNow(bg); ts.extUnifying = run;
  try { return await run; } finally { if (ts.extUnifying === run) ts.extUnifying = null; }
}
async function unifyExtRubrosNow(bg) {
  { const u = uidNow() ? await userById(uidNow()) : null; if (u && u.hosted && !(+u.aiCap > 0)) return null; }
  const prev = (await getSetting('extRubros')) || {}; const okPrev = prev.v === EXT_RUBRO_V;
  const mem = await membersFor(); if (!mem.list.length) return okPrev ? prev.map || {} : {};
  const alias = ((await getSetting('rubroAlias')) || {}).map || {};
  const { contact } = await aiData(); const mine = new Map(); // clave → tu nombre (el canónico)
  contact.forEach((c) => (c.rubros || []).forEach((r) => { const v = String((r && r.name) || '').trim(); const k = core.rubKey(v); if (!k) return; const n = alias[k] || v; if (!mine.has(core.rubKey(n))) mine.set(core.rubKey(n), n); }));
  const theirs = new Map(); // clave → { name, n }
  mem.list.forEach((m) => (m.people || []).forEach((p) => String(p.r || '').split(',').forEach((x) => { const v = x.trim(); const k = core.rubKey(v); if (!k || mine.has(k) || alias[k]) return; const t = theirs.get(k) || { name: v, n: 0 }; t.n++; theirs.set(k, t); })));
  const mineKey = sha256([...mine.keys()].sort().join('|')).slice(0, 16); const changed = !okPrev || prev.mineKey !== mineKey;
  const map = Object.fromEntries(Object.entries((okPrev && prev.map) || {}).filter(([k, v]) => theirs.has(k) && mine.has(core.rubKey(v)))); // lo que ya calzaba y sigue
  const seen = new Set(okPrev && !changed ? prev.seen || [] : []);
  const todo = [...theirs.entries()].filter(([k]) => !(k in map) && !seen.has(k)).sort((a, b) => b[1].n - a[1].n).slice(0, 300);
  const save = (next) => setSetting('extRubros', { v: EXT_RUBRO_V, mineKey, map: next, seen: [...new Set([...seen, ...todo.map(([k]) => k)])].slice(-5000) });
  if (!todo.length || !mine.size) { if (todo.length || changed) await save(map); return map; }
  const myList = [...mine.values()].slice(0, 300);
  const out = await claudeJson(RUBRO_SYS, `Rubros del usuario: ${myList.join(' · ')}

Rubros que aparecen en las redes de otras personas:
${todo.map(([, t]) => '- ' + t.name).join('\n')}

Para cada rubro de los otros que sea EL MISMO que uno del usuario escrito distinto (error de tipeo, singular o plural, masculino o femenino, abreviatura, otro idioma, el oficio y su rubro: "abogado" = "Legal", "contador" = "Contabilidad", o un sinónimo claro), decí cuál. Rubros vecinos o más amplios NO cuentan ("Ventas" no es "Marketing", "Pintura" no es "Arte"). Ante la duda, no. Los que no calzan con ninguno no van.
Formato: {"same": [{"other": "abogado", "mine": "Legal"}]}, los dos tal cual aparecen en las listas.`, 3000, { fast: true, effort: 'low', route: 'rubros', bg });
  const todoKeys = new Set(todo.map(([k]) => k));
  ((out && Array.isArray(out.same) && out.same) || []).forEach((x) => { const k = core.rubKey(String((x && x.other) || '')); const m = mine.get(core.rubKey(String((x && x.mine) || ''))); if (todoKeys.has(k) && m) map[k] = m; });
  await save(map);
  return map;
}
app.post('/api/ai/rubros', async (req, res, next) => {
  try {
    const r = (await unifyRubros()) || (await getSetting('rubroAlias')) || {};
    const ext = (await unifyExtRubros().catch((e) => { console.error('rubros ext', e.message); return null; })) || ((await getSetting('extRubros')) || {}).map || {};
    res.json({ map: r.map || {}, fams: r.fams || [], ext });
  } catch (e) { next(e); }
});
// Mientras cargás o editás a alguien: ¿el rubro que escribiste es uno que ya tenés escrito de otra forma? → { same: nombre | '' }
app.post('/api/ai/rubro-same', async (req, res, next) => {
  try {
    const name = String(req.body.name || '').replace(/\s+/g, ' ').trim().slice(0, 80); const k = core.rubKey(name); if (!k) return res.json({ same: '' });
    const { contact } = await aiData(); const alias = ((await getSetting('rubroAlias')) || {}).map || {};
    const cnt = new Map(); contact.forEach((c) => (c.rubros || []).forEach((r) => { const v = String((r && r.name) || '').trim(); const rk = core.rubKey(v); if (!rk) return; const cn = alias[rk] || v; cnt.set(core.rubKey(cn), [cn, ((cnt.get(core.rubKey(cn)) || [])[1] || 0) + 1]); }));
    if (cnt.has(k) || alias[k]) return res.json({ same: alias[k] || cnt.get(k)[0] });
    const list = [...cnt.values()].sort((a, b) => b[1] - a[1]).slice(0, 200).map((x) => x[0]); if (!list.length) return res.json({ same: '' });
    const out = await claudeJson(RUBRO_SYS, `Rubros que ya usa: ${list.join(' · ')}
Escribió un rubro nuevo: «${name}»
¿Es EL MISMO que alguno de la lista, escrito distinto (error de tipeo, singular o plural, masculino o femenino, abreviatura, otro idioma, el oficio y su rubro, un sinónimo claro)? Rubros vecinos o más amplios NO cuentan ("Ventas" no es "Marketing"; "Pintura" no es "Arte"). Ante la duda, no.
Formato: {"same": "el de la lista, tal cual" o ""}`, 200, { fast: true, effort: 'low', route: 'rubros', memo: 7 });
    const same = list.find((x) => core.rubKey(x) === core.rubKey(String(out.same || ''))) || '';
    res.json({ same });
  } catch (e) { next(e); }
});
app.post('/api/ai/tag', async (req, res, next) => { try { res.json({ tagged: await tagContacts(!!req.body.force && isAdmin(), false) }); } catch (e) { next(e); } }); // re-etiquetar todo: solo el dueño

// --- matchmaker: intros sugeridas + ideas que salen de cruzar gente ---
// batch: pedirlo por lotes y guardarlo cuando llegue (devuelve null); si no se puede, sale directo
async function runMatch({ auto = false, bg = auto, batch = false } = {}) {
  await tagContacts(false, bg);
  const d = await aiData();
  if (d.contact.length < 2) return { intros: [], ideas: [], at: new Date().toISOString() };
  const ctx = await networkContext(d);
  // el de todas las semanas: si nada cambió desde la última vez, Claude diría lo mismo; se deja lo que había
  const ctxHash = sha256(ctx).slice(0, 16); const prev = await getSetting('aiMatch');
  if (auto && prev && prev.ctxHash === ctxHash) { const same = { ...prev, at: new Date().toISOString() }; await setSetting('aiMatch', same); return same; }
  const prompt = `${ctx}

Pensá como el mejor conector de Buenos Aires. Proponé:
1) "intros": pares de contactos que NO se conocen y NO fueron presentados y que ganarían DE VERDAD conociéndose. Calidad antes que cantidad: si hay 3 buenas, devolvé 3; máximo 12. Cada una necesita una razón concreta y específica (qué ofrece uno que el otro busca, un pedido que resuelve, un proyecto en común). NO propongas por coincidencias genéricas: mismo rubro amplio, "tecnología", "negocios", "emprendedores", "les gusta viajar", o porque ambos invierten o ambos son de la misma ciudad. Tampoco por una palabra que se repite con otro sentido: quien "busca clientes" para su empresa no cruza con quien hace "atención al cliente". Tipos: "puntual" (uno resuelve un pedido o necesidad concreta del otro), "negocio" (oferta↔búsqueda, socios, clientes, proveedores, inversión), "afinidad" (intereses o momento de vida muy específicos en común, no genéricos). Priorizá cruces entre grupos distintos y lazos débiles. Razón concreta, máx. 25 palabras.
   "score" honesto de 1 a 10: 9-10 = uno tiene exactamente lo que el otro busca hoy; 7-8 = complementariedad clara y concreta; 5-6 = podría servir; 4 o menos = no la incluyas.
2) "ideas": hasta 5 ideas o proyectos que podrían nacer juntando a 2-4 personas de la red (y al usuario si encaja). Cada una con quiénes y qué rol cumple cada uno.
3) "gaps": hasta 3 tipos de persona que le faltan a la red para lo que el usuario y sus contactos buscan.

Formato: {"intros":[{"a":id,"b":id,"type":"puntual|negocio|afinidad","reason":"...","score":1-10}],"ideas":[{"title":"...","why":"...","people":[{"id":id,"role":"..."}]}],"gaps":[{"profile":"...","why":"..."}]}`;
  if (batch) { const id = await batchSubmit([{ custom_id: 'match', system: SYS_BASE + JSON_ONLY, user: prompt, max: 4000 }], { route: 'matchmaker' }); if (id) { await setSetting('matchBatch', { id, at: Date.now(), ctxHash }); pollBatchesSoon(); return null; } }
  return matchSave(await claudeJson(SYS_BASE, prompt, 4000, { route: 'matchmaker', bg }), d, ctxHash);
}
async function matchSave(out, d, ctxHash) {
  const ids = new Set(d.contact.map((c) => c.id));
  const today = localDate();
  const known = new Set([...d.relation, ...d.intro.filter((i) => !(i.status === 'pospuesta' && (i.until || '') <= today))].map((r) => [+r.a, +r.b].sort((x, y) => x - y).join('-')));
  const res = {
    intros: (out.intros || []).filter((x) => ids.has(+x.a) && ids.has(+x.b) && +x.a !== +x.b && !known.has([+x.a, +x.b].sort((p, q) => p - q).join('-'))).map((x) => ({ ...x, a: +x.a, b: +x.b })),
    ideas: (out.ideas || []).map((i) => ({ ...i, people: (i.people || []).filter((p) => ids.has(+p.id)).map((p) => ({ ...p, id: +p.id })) })),
    gaps: out.gaps || [],
    at: new Date().toISOString(), ctxHash,
  };
  // qué ofrecía y buscaba cada uno cuando Claude lo leyó (una huella, no el texto): si cambia antes del próximo análisis,
  // la app deja de mostrar esa intro con la razón de Claude y la evalúa con sus reglas
  const byId = new Map(d.contact.map((c) => [c.id, c]));
  res.seen = Object.fromEntries([...new Set(res.intros.flatMap((x) => [x.a, x.b]))].filter((id) => byId.has(id)).map((id) => [id, core.profileKey(byId.get(id))]));
  await setSetting('aiMatch', res);
  return res;
}
app.post('/api/ai/match', async (req, res, next) => { try { res.json(await runMatch()); } catch (e) { next(e); } }); // runMatch ya etiqueta lo que cambió; re-etiquetar todo no hacía falta

// --- procesar texto dictado / compartido / foto ---
const PARSE_SYS = SYS_BASE + ' El usuario te cuenta (dictado, pegando un chat de WhatsApp, reenviando un mail o mandando una foto de una tarjeta o nota) qué pasó en un encuentro o qué averiguó de alguien. Extraé datos estructurados.';
async function parseInstructions() {
  const { contact } = await aiData();
  const list = contact.map((c) => `${c.id}: ${c.name}${core.jobsOf(c).length ? ' (' + core.jobsOf(c).map((r) => r.name || r.role).join(', ') + ')' : ''}`).join('\n');
  return `Hoy es ${localDate()} (${new Intl.DateTimeFormat('es-AR', { weekday: 'long', timeZone: lib.APP_TZ }).format(new Date())}).
Contactos existentes (id: nombre (rubros)):
${list || '(ninguno)'}

Devolvé:
{
  "date": "YYYY-MM-DD del encuentro (hoy si no se dice)",
  "summary": "resumen breve",
  "pending": "qué quedó pendiente, o vacío",
  "existingIds": [ids de contactos existentes con los que estuvo o habló],
  "newContacts": [{"name":"...","company":"empresa donde trabaja, si se dice","rubros":[{"name":"Rubro","role":"rol corto"}],"city":"ciudad donde vive si se dice, si no vacío","country":"país, si se dice o se deduce de la ciudad, si no vacío","canHelp":"...","seeks":"qué busca ahora","interests":"...","closeness":1-5,"introducedById": id existente que se lo presentó o null,"phone":"","email":"","web":""}],
  "togetherKnow": true si las personas mencionadas estaban juntas o se conocen entre sí,
  "updates": [{"id": id existente, "canHelp":"lo nuevo que se supo","seeks":"...","interests":"...","city":"si se supo dónde vive ahora","country":"..."}],
  "requests": [{"fromId": id o null si el pedido es del usuario, "fromNewName":"nombre si es nuevo", "need":"qué necesita"}],
  "favors": [{"contactId": id existente, "dir":"di|recibi", "desc":"..."}],
  "ideas": [{"title":"...","needs":["qué hace falta"]}],
  "extended": [{"viaId": id existente que la conoce o null, "viaNewName":"si quien la conoce es alguien nuevo de newContacts", "name":"nombre si se dijo, si no vacío", "role":"qué hace (ej: escribano, dueño de una bodega)", "rubro":"rubro corto", "relation":"qué es de esa persona (cuñado, socio, ex jefe…) o vacío", "city":"dónde está si se dijo"}] (personas que el usuario NO conoció pero que un contacto conoce y mencionó; las que el usuario conoció van en newContacts; nunca pongas teléfonos ni mails),
  "tasks": [{"title":"lo que el usuario quedó en hacer, en infinitivo (ej: mandarle el contacto del contador)","contactId": id existente o null,"newName":"si es alguien nuevo","due":"YYYY-MM-DD si se dijo cuándo (el viernes → la fecha de ese viernes), si no vacío"}],
  "lifeEvents": [{"contactId": id existente o null,"newName":"si es alguien nuevo","event":"novedad de vida o trabajo (cambió de trabajo, se mudó, tuvo un hijo, se casó, lanzó algo, levantó inversión…)","date":"YYYY-MM-DD o vacío"}]
}
Usá solo ids de la lista. En un chat de WhatsApp, el usuario es quien exportó el chat. Si es una tarjeta personal, es un contacto nuevo con sus datos. Campos vacíos como "" o [].`;
}
app.post('/api/ai/parse', async (req, res, next) => {
  try {
    const text = String(req.body.text || '').slice(0, 15000);
    if (!text.trim()) return res.status(400).json({ error: 'Texto vacío' });
    res.json(await claudeJson(PARSE_SYS, `Texto:\n"""${text}"""\n\n${await parseInstructions()}`, 3000));
  } catch (e) { next(e); }
});
app.post('/api/ai/parse-image', async (req, res, next) => {
  try {
    const m = String(req.body.image || '').match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return res.status(400).json({ error: 'Imagen inválida' });
    if (m[2].length > 5.5e6) return res.status(413).json({ error: 'La foto es muy grande' });
    const note = String(req.body.note || '').slice(0, 2000);
    const content = [{ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } }, { type: 'text', text: `${note ? 'Nota del usuario: ' + note + '\n\n' : ''}La imagen puede ser una tarjeta personal, una nota escrita a mano, una captura de pantalla o un pizarrón.\n\n${await parseInstructions()}` }];
    res.json(await claudeJson(PARSE_SYS, content, 3000));
  } catch (e) { next(e); }
});

// --- contacto nuevo dictado: "conocí a Juan, es abogado, hace sociedades, su número es…" ---
app.post('/api/ai/contact', async (req, res, next) => {
  try {
    const text = String(req.body.text || '').slice(0, 6000);
    if (!text.trim()) return res.status(400).json({ error: 'Texto vacío' });
    const { contact } = await aiData();
    const list = contact.map((c) => `${c.id}: ${c.name}${core.jobsOf(c).length ? ' (' + core.jobsOf(c).map((r) => r.name || r.role).join(', ') + ')' : ''}`).join('\n');
    const out = await claudeJson(SYS_BASE + ' El usuario te dicta (por voz, así que puede haber errores de transcripción, números dichos en palabras o datos desordenados) a una persona que acaba de conocer. Armá su ficha de contacto.', `Hoy es ${localDate()}.
Lo que dictó:
"""${text}"""

Contactos que ya tiene (id: nombre (rubros)):
${list || '(ninguno)'}

Devolvé:
{
  "name": "nombre y apellido tal como se dijo, con mayúsculas bien puestas",
  "company": "empresa donde trabaja ahora, si se dice (ej: Mercado Libre), si no vacío",
  "pastCompanies": "dónde trabajó antes, separado por comas, si se dice",
  "rubros": [{"name":"Rubro (ej: Legal, Gastronomía, Tecnología)","role":"rol corto (ej: abogada societaria, dueño, CFO)"}],
  "canHelp": "qué hace o puede ofrecer, en frases cortas separadas por coma",
  "seeks": "qué busca ahora, si se dijo",
  "interests": "qué le interesa o le gusta, si se dijo",
  "city": "ciudad donde vive o trabaja, si se dijo", "country": "país, si se dijo o se deduce de la ciudad",
  "methods": [{"type":"phone|whatsapp|email|instagram|linkedin|telegram|x|web","value":"..."}],
  "birthday": "dd/mm o dd/mm/aaaa si se dijo, si no vacío",
  "closeness": 1-5 (1 = lo vio una vez; si recién lo conoció, 1 o 2),
  "introducedById": id de la lista si alguien de ahí se lo presentó, si no null,
  "metAt": "YYYY-MM-DD en que se conocieron (hoy si no se dice)",
  "notes": "dónde o cómo se conocieron y cualquier otro dato útil que no entre arriba, breve",
  "existingId": id de la lista si claramente es alguien que ya tiene cargado, si no null
}
Teléfonos: solo dígitos y + (números dichos en palabras pasalos a dígitos; si es de Argentina y no se dice el código, dejalo como se dijo). Si dice "WhatsApp" usá "whatsapp"; un celular sin aclarar va como "phone". Emails dictados ("juan arroba gmail punto com") pasalos a juan@gmail.com. Campos vacíos como "" o []. No inventes datos.`, 1500, { fast: true, effort: 'low' });
    const ids = new Set(contact.map((c) => c.id)); const TYPES = ['phone', 'whatsapp', 'email', 'instagram', 'linkedin', 'telegram', 'x', 'web', 'other'];
    const s = (v, n = 400) => String(v || '').trim().slice(0, n);
    res.json({
      name: s(out.name, 120),
      rubros: (Array.isArray(out.rubros) ? out.rubros : []).map((r) => ({ name: s(r?.name, 80), role: s(r?.role, 80) })).filter((r) => r.name).slice(0, 4),
      canHelp: s(out.canHelp), seeks: s(out.seeks), interests: s(out.interests), city: s(out.city, 80), country: s(out.country, 80), company: s(out.company, 120), pastCompanies: s(out.pastCompanies, 300),
      methods: (Array.isArray(out.methods) ? out.methods : []).map((m) => ({ type: TYPES.includes(m?.type) ? m.type : 'other', value: s(m?.value, 200) })).filter((m) => m.value).slice(0, 8),
      birthday: s(out.birthday, 10), closeness: Math.min(5, Math.max(1, Math.round(+out.closeness) || 2)),
      introducedById: ids.has(+out.introducedById) ? +out.introducedById : null,
      metAt: /^\d{4}-\d{2}-\d{2}$/.test(out.metAt || '') ? out.metAt : localDate(),
      notes: s(out.notes, 1000), existingId: ids.has(+out.existingId) ? +out.existingId : null,
    });
  } catch (e) { next(e); }
});

// --- preguntas libres ---
app.post('/api/ai/ask', async (req, res, next) => {
  try {
    const q = String(req.body.question || '').slice(0, 2000);
    if (!q.trim()) return res.status(400).json({ error: 'Pregunta vacía' });
    const ctx = await networkContext(await aiData(), { withInteractions: true });
    const answer = await claude(SYS_BASE + ' Respondés breve (máx. ~180 palabras) usando SOLO los datos de la red. Proponé nombres concretos y por qué. Si no hay nadie, decilo y sugerí qué tipo de persona sumar.', `${ctx}\n\nPREGUNTA: ${q}`, 900);
    res.json({ answer });
  } catch (e) { next(e); }
});

// --- copiloto: Claude con herramientas ---
// En vez de una consulta suelta, Claude puede buscar en la red (buscar_contactos, ver_contacto, agenda_de_hoy…) las veces
// que haga falta y proponer cambios (un pendiente, un encuentro, una intro). Lo que cambia algo NO se ejecuta acá: vuelve
// como una lista de acciones que confirmás con un toque (/api/ai/agent/apply). Las herramientas están en tools.js.
async function toolEnv(extra = {}) {
  let cache = null; const touched = (kind) => { cache = null; if (kind === 'contact') scheduleTagging(); };
  return {
    __: i18n.to(als.getStore()?.lang || 'es'), // el renglón de cada acción, en el idioma de quien la confirma
    today: localDate(), cadences: await getSetting('cadences'), refs: new Map(),
    pro: (await agents.enabled()) ? { state: () => agents.stateFor(uidNow()), quest: (need, brief) => agents.createQuest(uidNow(), need, brief), stand: (id) => agents.setStanding(uidNow(), id, true) } : null, // Red PRO: la red de agentes
    data: async () => cache || (cache = await aiData()), // lo que puede ver Claude: sin privados (y sin notas si así lo elegiste)
    insert: async (kind, data) => { const r = await insert(kind, data); touched(kind); return r; },
    patch: async (kind, id, fn) => {
      const { rows } = await pool.query(`SELECT data FROM items WHERE id=$1 AND kind=$2 AND NOT (data ? 'deletedAt')`, [id, kind]); if (!rows[0]) return null;
      const { rows: u } = await pool.query('UPDATE items SET data=$1, updated_at=now() WHERE id=$2 AND kind=$3 RETURNING *', [clean(fn(rows[0].data)), id, kind]);
      touched(kind); return u[0] ? row(u[0]) : null;
    },
    ...extra,
  };
}
const refsFrom = (o) => new Map(Object.entries(o && typeof o === 'object' ? o : {}).filter(([k, v]) => /^a\d+$/.test(k) && Number.isInteger(+v) && +v > 0).slice(0, 200).map(([k, v]) => [k, +v]));
// Una vuelta de conversación con herramientas. Devuelve la respuesta cruda (content, stop_reason).
async function claudeTurn(body, opts = {}) {
  if (!ANTHROPIC_API_KEY) throw Object.assign(new Error('Falta ANTHROPIC_API_KEY'), { status: 400 });
  await budgetGate(false);
  const lang = await langNow();
  const effort = effortOf(opts);
  const call = async (model) => {
    const req = { model, max_tokens: MIN_MAX_TOKENS, ...body, system: withLang(body.system, lang) }; if (effort) req.output_config = { effort };
    return { ...(await anthropicPost(req)), model };
  };
  let out = await call(opts.fast && !fastBroken ? CLAUDE_MODEL_FAST : CLAUDE_MODEL);
  if (!out.r.ok && opts.fast && CLAUDE_MODEL_FAST !== CLAUDE_MODEL && [400, 404].includes(out.r.status)) { console.error('copiloto: modelo rápido falló, uso el principal:', out.j.error?.message || out.r.status); out = await call(CLAUDE_MODEL); if (out.r.ok) fastBroken = true; }
  const { r, j } = out;
  if (!r.ok) throw Object.assign(new Error(j.error?.message || 'Error de Claude'), { status: 502 });
  logUsage(out.model, j.usage, opts);
  if (j.stop_reason === 'refusal') throw Object.assign(new Error('Claude no quiso responder este pedido. Probá reformularlo.'), { status: 502 });
  return j;
}
// Qué pedidos van al modelo barato: consultas cortas de "decime qué hay" (pendientes, cumpleaños, quién es, cuándo hablé).
// Todo lo que pide criterio o cambia algo (armar, presentar, redactar, anotar, recomendar) va al principal. Ante la duda, al principal.
const AGENT_EASY = /(pendientes?|cumplea|cumple\b|cu[aá]ndo (habl|vi |fue|nos)|qui[eé]n(es)? (es|son)\b|d[oó]nde vive|list[aá]me|mostr[aá]me|cu[aá]nt[oa]s |qu[eé] busca|qu[eé] ofrece|a qu[eé] se dedica|qu[eé] (tengo|hay) (para )?hoy|bandeja)/i;
const AGENT_HARD = /(arm[aá]|mesa|cena|almuerzo|evento|viaje|present|intro|redact|escrib|mensaje|excusa|estrateg|plan|convien|recomend|suger|idea|por qu[eé]|c[oó]mo |ayud|resolv|anot[aá]|registr|cre[aá]|agreg|sum[aá]|actualiz|cambi|pon[eé]|marc[aá]|cerr[aá]|qued[eé]|quedamos|almorc|cen[eé]|me junt|conoc[ií]|descuid|enfr[ií]|prioriz|deber[ií]a|mejor)/i;
const agentSimple = (msg) => msg.length <= 160 && AGENT_EASY.test(msg) && !AGENT_HARD.test(msg);
// La conversación crece en cada vuelta (respuestas y resultados de herramientas): se marca el final para que la vuelta
// siguiente lea todo lo anterior de cache en vez de pagarlo entero otra vez. Una sola marca, que se va corriendo.
function markCache(messages) {
  messages.forEach((m) => { if (Array.isArray(m.content)) m.content.forEach((b) => { if (b && b.cache_control) delete b.cache_control; }); });
  const last = messages[messages.length - 1]; if (typeof last.content === 'string') last.content = [{ type: 'text', text: last.content }];
  last.content[last.content.length - 1].cache_control = { type: 'ephemeral' };
}
const AGENT_SYS = SYS_BASE + ` Tenés herramientas para consultar la red del usuario y para proponer cambios en ella.
- Arriba tenés un resumen de toda la red (un renglón por persona, con su id). Para más detalle usá las herramientas en vez de suponer: ver_contacto antes de hablar de alguien en profundidad, agenda_de_hoy para saber qué hay pendiente.
- Las herramientas que cambian algo (crear, actualizar, registrar, anotar, cerrar, completar, vincular) NO se ejecutan: quedan como propuestas que el usuario confirma con un botón debajo de tu respuesta. Proponé todo lo que el pedido necesita en esta misma vuelta, sin preguntar antes "¿querés que lo anote?". Nunca digas que algo ya quedó hecho: decí que lo dejaste listo para confirmar.
- Si te piden un mensaje (para avisar, pedir una intro, retomar contacto), escribilo listo para copiar, en el tono del usuario: cálido, corto, sin formalidades.
- Hablá de la gente por su nombre, nunca por su id. Contestá en texto plano, sin markdown ni asteriscos; para listas usá guiones.
- Sé breve: lo que hay que hacer y por qué, con nombres concretos. Si en la red no hay nadie que sirva, decilo y sugerí qué tipo de persona sumar.
- Todo lo que escribas se le muestra al usuario, también lo que escribas antes de usar una herramienta: no narres lo que vas a buscar ("voy a fijarme…"); escribí directamente lo que le sirve.
- No propongas intros que estén en INTROS YA HECHAS, POSPUESTAS O DESCARTADAS. Si el usuario pide explícitamente volver a intentar una que descartó, pospuso o que no funcionó, registrar_intro necesita reintentar: true.
- Si te preguntan a quién presentar, mirá primero las SUGERENCIAS DE LA APP (si las hay): salen de un predictor que aprende de lo que el usuario hizo con sus intros. Sumá las tuyas si ves algo mejor y decí de dónde sale cada una.`;
// Las primeras sugerencias de intros que muestra la app (las calcula el teléfono, con lo que aprendió de tus intros):
// llegan con el pedido para que el copiloto las use. Solo pares de gente que Claude puede ver (sin privados).
const SUG_BAND = { alta: 'alta', media: 'media', baja: 'baja' }, ACC_BAND = { probable: 'probable', puede: 'puede ser', dificil: 'difícil' };
function appSuggestions(list, d) {
  const names = new Map(d.contact.map((c) => [c.id, c.name]));
  const rows = (Array.isArray(list) ? list : []).slice(0, 12).map((x) => ({ a: +(x && x.a), b: +(x && x.b), type: ['negocio', 'puntual', 'afinidad'].includes(x && x.type) ? x.type : 'negocio', reason: String((x && x.reason) || '').replace(/\s+/g, ' ').trim().slice(0, 240), pf: +(x && x.pf), pa: +(x && x.pa) }))
    .filter((x) => names.has(x.a) && names.has(x.b) && x.a !== x.b);
  if (!rows.length) return '';
  const pct = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null);
  return 'SUGERENCIAS DE LA APP (en este orden; la chance sale del predictor, que aprende de lo que el usuario hizo con sus intros):\n' + rows.map((x) => { const pf = pct(x.pf), pa = pct(x.pa);
    return `- ${names.get(x.a)} (#${x.a}) × ${names.get(x.b)} (#${x.b}) · ${x.type}${pf != null ? ' · chance de que sirva: ' + SUG_BAND[core.fruitBand(pf)] : ''}${pa != null ? ' · ¿aceptarán?: ' + ACC_BAND[core.acceptBand(pa)] : ''}${x.reason ? ' · ' + x.reason : ''}`; }).join('\n');
}
const AGENT_MAX_TURNS = 10;
app.post('/api/ai/agent', async (req, res, next) => {
  try {
    const msg = String(req.body.message || '').trim().slice(0, 4000);
    if (!msg) return res.status(400).json({ error: 'Escribí qué necesitás' });
    await aiGate(); // un pedido al copiloto cuenta como una consulta, por más vueltas que dé
    const history = (Array.isArray(req.body.history) ? req.body.history : []).slice(-12).map((h) => ({ role: h && h.role === 'assistant' ? 'assistant' : 'user', content: String((h && h.text) || '').trim().slice(0, 6000) })).filter((h) => h.content);
    while (history.length && history[0].role !== 'user') history.shift();
    const d = await aiData(); const ctx = (await focusContext(d, [], { intros: true })).split(CTX_SPLIT)[0];
    const day = new Intl.DateTimeFormat('es-AR', { weekday: 'long', timeZone: lib.APP_TZ }).format(new Date());
    const sugs = appSuggestions(req.body.sugs, d); // cambian más seguido que la red: van después de la marca de cache
    const system = [{ type: 'text', text: 'DATOS DE LA RED DEL USUARIO:\n' + ctx, cache_control: { type: 'ephemeral' } }, { type: 'text', text: `${AGENT_SYS}\nHoy es ${day} ${localDate()}.${sugs ? '\n\n' + sugs : ''}${await styleBlock('Cuando le redactes un mensaje para que mande a alguien (no en tus respuestas): ')}` }];
    const messages = [...history, { role: 'user', content: msg }];
    const pending = new Map(); const env = await toolEnv({ dry: true, pending, refs: refsFrom(req.body.refs) });
    let seq = Math.max(0, Math.trunc(+req.body.seq) || 0); const actions = []; const said = []; let cut = false;
    const fast = (await adminSetting('agentFast')) !== false && agentSimple(msg);
    for (let turn = 0; turn < AGENT_MAX_TURNS; turn++) {
      markCache(messages);
      // si una vuelta después de la primera falla (aun con el reintento), se devuelve lo que ya se había armado
      let j; try { j = await claudeTurn({ system, messages, tools: tools.forClaude(!!env.pro) }, { route: 'ai/agent', follow: turn > 0, fast }); }
      catch (e) { if (turn > 0 && (actions.length || said.length)) { console.error('copiloto: se cortó en la vuelta', turn + 1, e.message); cut = true; break; } throw e; }
      const text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
      if (text && said[said.length - 1] !== text) said.push(text);
      const calls = (j.content || []).filter((c) => c.type === 'tool_use');
      if (j.stop_reason !== 'tool_use' || !calls.length) break;
      messages.push({ role: 'assistant', content: j.content }); // tal cual llegó (incluye los bloques de razonamiento)
      const results = [];
      for (const c of calls) {
        const r = await tools.runTool(c.name, c.input, env); let out = r.error || r.text; let bad = !!r.error;
        if (!r.error && tools.isWrite(c.name)) {
          if (actions.length >= 20) { out = 'Ya hay 20 acciones propuestas en esta respuesta: no se pueden sumar más.'; bad = true; }
          else {
            const ref = 'a' + ++seq; if (c.name === 'crear_contacto' && r.name) pending.set(ref, r.name);
            actions.push({ ref, tool: c.name, input: c.input, label: await tools.describe(c.name, c.input, env) });
            out = `Propuesta ${ref} anotada. El usuario la ve con un botón para confirmarla; todavía NO está hecha.${c.name === 'crear_contacto' ? ` Para usar a esta persona en otras acciones de esta respuesta, pasá "${ref}" como su id.` : ''}`;
          }
        }
        results.push({ type: 'tool_result', tool_use_id: c.id, content: String(out).slice(0, 12000), ...(bad ? { is_error: true } : {}) });
      }
      messages.push({ role: 'user', content: results }); // todos los resultados juntos, en un solo mensaje
    }
    // la respuesta es todo lo que escribió en todas las vueltas: un mensaje redactado junto con una acción no se pierde
    let answer = said.join('\n\n') || (actions.length ? req.__('Te dejo esto listo para confirmar.') : req.__('No llegué a una respuesta. Probá con un pedido más concreto.'));
    if (cut) answer += '\n\n' + req.__('Se cortó la conexión con Claude antes de terminar: te dejo lo que alcancé a armar.');
    bumpAgent({ asks: 1, proposed: actions.length }).catch(() => {});
    res.json({ answer, actions, seq });
  } catch (e) { next(e); }
});
// Confirmar acciones que propuso el copiloto. refs: referencias ("a1") de contactos creados antes en la misma conversación.
app.post('/api/ai/agent/apply', async (req, res, next) => {
  try {
    const list = (Array.isArray(req.body.actions) ? req.body.actions : []).slice(0, 30);
    const env = await toolEnv({ refs: refsFrom(req.body.refs) }); const results = [];
    for (const a of list) {
      const ref = String((a && a.ref) || '');
      if (!a || !tools.isWrite(a.tool)) { results.push({ ref, ok: false, error: 'Acción desconocida' }); continue; }
      const r = await tools.runTool(a.tool, a.input, env);
      if (r.error) { results.push({ ref, ok: false, error: r.error }); continue; }
      if (a.tool === 'crear_contacto' && r.id && /^a\d+$/.test(ref)) env.refs.set(ref, r.id);
      results.push({ ref, ok: true, text: r.text, id: r.id || null, kind: r.kind || null });
    }
    bumpAgent({ done: results.filter((x) => x.ok).length }).catch(() => {});
    res.json({ results, refs: Object.fromEntries(env.refs) });
  } catch (e) { next(e); }
});

// --- quién resuelve un pedido o necesidad ---
app.post('/api/ai/solve', async (req, res, next) => {
  try {
    const need = String(req.body.need || '').slice(0, 500);
    const fromId = req.body.fromId ? +req.body.fromId : null;
    const d = await aiData();
    const ctx = await focusContext(d, shortlistQuery(d, need, [fromId]));
    const from = fromId ? d.contact.find((c) => c.id === fromId)?.name || 'un contacto' : 'el usuario';
    const out = await claudeJson(SYS_BASE, `${ctx}

${from} necesita: "${need}".
¿Quién de la red lo resuelve, directo o porque seguramente conoce a alguien? Si es a través de otro contacto, indicá por quién ("via").
Formato: {"candidates":[{"id":id,"via":id o null,"why":"máx 20 palabras"}],"missing":"si nadie encaja, qué tipo de persona habría que conseguir, si no vacío"}  (máx. 4 candidatos, excluí a quien pide)`, 1200);
    const ids = new Set(d.contact.map((c) => c.id));
    out.candidates = (out.candidates || []).filter((c) => ids.has(+c.id) && +c.id !== fromId).map((c) => ({ ...c, id: +c.id, via: ids.has(+c.via) ? +c.via : null }));
    res.json(out);
  } catch (e) { next(e); }
});

// --- brief antes de ver a alguien ---
app.post('/api/ai/brief', async (req, res, next) => {
  try {
    const id = +req.body.contactId; const all = await loadAll();
    const c0 = all.contact.find((x) => x.id === id); if (!c0) return res.status(404).json({ error: 'No existe' });
    if (c0.private) throw PRIVATE_ERR();
    const d = await aiView(all); const c = d.contact.find((x) => x.id === id);
    const names = Object.fromEntries(d.contact.map((x) => [x.id, x.name]));
    const hist = d.interaction.filter((i) => (i.contactIds || []).includes(id)).sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 10);
    const knows = d.relation.filter((r) => r.a === id || r.b === id).map((r) => names[r.a === id ? r.b : r.a]);
    const favs = d.favor.filter((f) => f.contactId === id);
    const ctx = await focusContext(d, shortlistPerson(d, id));
    const text = await claude(SYS_BASE + ' Escribí un brief para leer en 30 segundos antes de ver a alguien.',
      `${ctx}

PERSONA: ${profile(c, names)}
Conoce a: ${knows.join(', ') || 'nadie cargado'}
Historial: ${hist.map((i) => `${i.date}: ${i.summary || ''}${i.pending ? ' (pendiente: ' + i.pending + ')' : ''}`).join(' | ') || 'sin encuentros'}
Favores: ${favs.map((f) => (f.dir === 'di' ? 'le diste: ' : 'te dio: ') + f.desc).join(' | ') || 'ninguno registrado'}

Secciones cortas con viñetas: "Contexto" (2 líneas), "Pendientes", "Para preguntarle", "A quién le podés presentar" (nombres de la red y por qué), "Qué le podés pedir". Máx. 170 palabras.`, 900, { effort: 'low', memo: req.body.fresh ? 0 : 7 });
    res.json({ text });
  } catch (e) { next(e); }
});

// --- completar un perfil: lo que contás de alguien → ofrece / busca / le interesa / rubro ---
app.post('/api/ai/profile', async (req, res, next) => {
  try {
    const id = +req.body.contactId; const text = String(req.body.text || '').slice(0, 3000).trim();
    if (!text) return res.status(400).json({ error: 'Contame algo primero' });
    const { contact } = await loadAll(); const c = contact.find((x) => x.id === id); if (!c) return res.status(404).json({ error: 'No existe' });
    if (c.private) throw PRIVATE_ERR();
    const out = await claudeJson(SYS_BASE + ' Ordenás lo que el usuario cuenta de un contacto para completar su perfil.',
      `Contacto: ${c.name}${core.jobsOf(c).length ? ' (' + core.jobsOf(c).map((r) => core.jobLabel(r)).join(', ') + ')' : ''}
Lo que cuenta el usuario: «${text}»

Devolvé {"rubro":"rubro principal si se deduce y no lo tiene, si no vacío","role":"rol corto o vacío","city":"ciudad donde vive si se dice","country":"país si se dice o se deduce de la ciudad","canHelp":"con qué puede ayudar u ofrece, frases cortas separadas por comas","seeks":"qué anda buscando ahora, idem","interests":"qué le interesa o gusta, idem"}. Solo lo que se dice o se deduce con seguridad; si algo no aparece, "".`, 600, { fast: true, effort: 'low' });
    res.json({ rubro: String(out.rubro || ''), role: String(out.role || ''), city: String(out.city || ''), country: String(out.country || ''), canHelp: String(out.canHelp || ''), seeks: String(out.seeks || ''), interests: String(out.interests || '') });
  } catch (e) { next(e); }
});

// --- viajes: a quién ver y quién te puede abrir puertas en el lugar ---
app.post('/api/ai/trip', async (req, res, next) => {
  try {
    const t = (await pool.query(`SELECT * FROM items WHERE id=$1 AND kind='trip'`, [+req.body.id])).rows.map(row)[0]; if (!t) return res.status(404).json({ error: 'No existe' });
    const d = await aiData();
    const there = d.contact.filter((c) => [t.city, t.country].filter(Boolean).some((x) => core.norm(core.placeOf(c)).includes(core.norm(x)))).map((c) => c.id);
    const ctx = await focusContext(d, shortlistQuery(d, [t.city, t.country, t.notes], there));
    const out = await claudeJson(SYS_BASE, `${ctx}

El usuario viaja a ${[t.city, t.country].filter(Boolean).join(', ')} del ${t.from || '?'} al ${t.to || '?'}.${t.notes ? ' Para qué: ' + t.notes : ''}
1) "see": a quién de la red conviene ver allá (vive ahí, viaja seguido, o tiene algo que ver con ese lugar), máx. 6, con por qué en 15 palabras.
2) "ask": a quién de la red pedirle que le presente gente allá, y qué tipo de gente, máx. 4.
3) "tip": una línea con cómo aprovechar el viaje como conector.
Formato: {"see":[{"id":id,"why":"..."}],"ask":[{"id":id,"why":"..."}],"tip":"..."}. Usá solo ids de la red.`, 1200);
    const ids = new Set(d.contact.map((c) => c.id));
    res.json({ see: (out.see || []).filter((x) => ids.has(+x.id)).map((x) => ({ id: +x.id, why: String(x.why || '') })), ask: (out.ask || []).filter((x) => ids.has(+x.id)).map((x) => ({ id: +x.id, why: String(x.why || '') })), tip: String(out.tip || '') });
  } catch (e) { next(e); }
});
// --- eventos: a quién buscar, qué intros hacer ahí mismo y de qué hablar ---
app.post('/api/ai/gathering', async (req, res, next) => {
  try {
    const ev = (await pool.query(`SELECT * FROM items WHERE id=$1 AND kind='gathering'`, [+req.body.id])).rows.map(row)[0]; if (!ev) return res.status(404).json({ error: 'No existe' });
    const d = await aiData();
    const names = Object.fromEntries(d.contact.map((c) => [c.id, c.name])); const ids = new Set(d.contact.map((c) => c.id));
    const att = (ev.attendees || []).filter((x) => ids.has(+x));
    const ctx = await focusContext(d, att); // solo importan los que van
    const out = await claudeJson(SYS_BASE, `${ctx}

Evento: "${ev.title}"${ev.date ? ' el ' + ev.date : ''}${ev.place ? ' en ' + ev.place : ''}.${ev.notes ? ' Notas: ' + ev.notes : ''}
Van (de la red): ${att.map((x) => `#${x} ${names[x]}`).join(', ') || 'nadie cargado'}.
1) "seek": a quién de los que van conviene buscar y para qué (máx. 5).
2) "intros": pares de los que van que conviene presentar ahí mismo (máx. 4), con razón concreta.
3) "talk": 2-3 temas o preguntas para abrir conversaciones en este evento.
Formato: {"seek":[{"id":id,"why":"..."}],"intros":[{"a":id,"b":id,"why":"..."}],"talk":["..."]}. Usá solo ids de los que van.`, 1200);
    const ok = new Set(att.map(Number));
    res.json({ seek: (out.seek || []).filter((x) => ok.has(+x.id)).map((x) => ({ id: +x.id, why: String(x.why || '') })), intros: (out.intros || []).filter((x) => ok.has(+x.a) && ok.has(+x.b) && +x.a !== +x.b).map((x) => ({ a: +x.a, b: +x.b, why: String(x.why || '') })), talk: (out.talk || []).map(String).slice(0, 3) });
  } catch (e) { next(e); }
});

// --- redactar mensajes de intro (doble opt-in) ---
app.post('/api/ai/intro', async (req, res, next) => {
  try {
    const all = await loadAll();
    const a0 = all.contact.find((x) => x.id === +req.body.a), b0 = all.contact.find((x) => x.id === +req.body.b);
    if (!a0 || !b0) return res.status(404).json({ error: 'No existe' });
    if (a0.private || b0.private) throw PRIVATE_ERR();
    const d = await aiView(all); const names = Object.fromEntries(d.contact.map((x) => [x.id, x.name]));
    const a = d.contact.find((x) => x.id === a0.id), b = d.contact.find((x) => x.id === b0.id);
    const out = await claudeJson(SYS_BASE + ' Escribís mensajes de WhatsApp naturales, cálidos y cortos, como los escribiría el usuario (tuteo/voseo rioplatense, sin emojis exagerados).' + (await styleBlock()),
      `Quiero presentar a:
A: ${profile(a, names)}
B: ${profile(b, names)}
Motivo: ${req.body.reason || 'a definir'}

Devolvé {"toA":"mensaje privado para A pidiéndole permiso para presentarlo a B, explicando en 1-2 líneas por qué","toB":"lo mismo para B","group":"mensaje para el grupo de los tres, presentando a uno con el otro"} (máx. 60 palabras cada uno)`, 900, { effort: 'low' });
    res.json(out);
  } catch (e) { next(e); }
});

// --- mesa: cómo sentar y de qué hablar ---
app.post('/api/ai/table', async (req, res, next) => {
  try {
    const d = await aiData(); const names = Object.fromEntries(d.contact.map((x) => [x.id, x.name]));
    const ids = (req.body.ids || []).map(Number);
    const people = d.contact.filter((c) => ids.includes(c.id));
    const rel = d.relation.filter((r) => ids.includes(r.a) && ids.includes(r.b)).map((r) => `${names[r.a]} y ${names[r.b]}`);
    const out = await claudeJson(SYS_BASE + ' Armás mesas donde se generan conexiones.',
      `Ocasión: ${req.body.occasion || 'cena'}.
Invitados:
${people.map((c) => '- ' + profile(c, names)).join('\n')}
Ya se conocen: ${rel.join('; ') || 'nadie'}

Devolvé {"order":[ids en el orden en que se sientan alrededor de la mesa, contando al usuario como "0"],"pairs":[{"a":id,"b":id,"why":"de qué pueden hablar o qué pueden hacer juntos, máx 18 palabras"}],"opening":"cómo abrir la mesa o presentar al grupo, 2 líneas"}`, 1500);
    res.json(out);
  } catch (e) { next(e); }
});

// --- llegar a alguien que no está (o buscar el objetivo en la red) ---
app.post('/api/ai/reach', async (req, res, next) => {
  try {
    const d = await aiData(); const ctx = await focusContext(d, shortlistQuery(d, req.body.target));
    const out = await claudeJson(SYS_BASE, `${ctx}

El usuario quiere llegar a: "${String(req.body.target || '').slice(0, 300)}".
Identificá qué contactos de la red son ese objetivo o están más cerca de él (por rubro, rol, lo que ofrecen o a quién seguramente conocen).
Formato: {"targetIds":[ids, máx 4, del más al menos probable],"why":"1-2 líneas","ask":"qué pedirle a esa persona para llegar al objetivo final si no es ella misma"}`, 1000);
    const ids = new Set(d.contact.map((c) => c.id));
    out.targetIds = (out.targetIds || []).map(Number).filter((x) => ids.has(x));
    res.json(out);
  } catch (e) { next(e); }
});

// --- ¿quién de mi red hace X (o algo afín)? ---
app.post('/api/ai/who', async (req, res, next) => {
  try {
    const q = String(req.body.question || '').slice(0, 500);
    if (!q.trim()) return res.status(400).json({ error: 'Pregunta vacía' });
    const d = await aiData();
    if (!d.contact.length) return res.json({ understood: '', related: [], matches: [], seekers: [], missing: '' });
    const ctx = await focusContext(d, shortlistQuery(d, q));
    const out = await claudeJson(SYS_BASE, `${ctx}

El usuario pregunta qué contactos de su red hacen algo: "${q}".
Buscá quién se dedica a eso o a algo afín (un oficio parecido, complementario o del mismo mundo), y quién seguramente conoce a alguien que lo hace. Usá rubros, roles, lo que ofrecen, sus intereses y notas. Si la pregunta menciona un lugar, priorizá a quienes viven ahí. No inventes: si alguien no encaja, no lo pongas.
"fit": "hace" = se dedica a eso o lo ofrece; "afin" = algo parecido o complementario; "conoce" = no lo hace pero por su rubro o sus vínculos seguramente conoce a alguien que sí (indicá en "why" a quién o qué tipo de gente).
Formato: {"understood":"qué buscás, en pocas palabras","related":["actividades afines que también tuviste en cuenta", máx 6],"matches":[{"id":id,"fit":"hace|afin|conoce","why":"máx 20 palabras, concreto: qué hace de eso","via":id de un contacto cercano que te lo presenta si a esa persona la conocés poco, o null}],"seekers":[{"id":id,"why":"qué busca, máx 15 palabras"}],"missing":"si nadie lo hace, qué tipo de persona sumar; si no, vacío"}  (matches: máx 10, del más al menos relevante; seekers: quienes BUSCAN eso hoy, máx 4)`, 2000);
    const ids = new Set(d.contact.map((c) => c.id)); const FITS = ['hace', 'afin', 'conoce'];
    const uniq = (xs) => xs.filter((x, i) => xs.findIndex((y) => y.id === x.id) === i);
    res.json({
      understood: String(out.understood || ''),
      related: (Array.isArray(out.related) ? out.related : []).map(String).slice(0, 6),
      matches: uniq((out.matches || []).filter((m) => ids.has(+m.id)).map((m) => ({ id: +m.id, fit: FITS.includes(m.fit) ? m.fit : 'afin', why: String(m.why || ''), via: ids.has(+m.via) && +m.via !== +m.id ? +m.via : null }))).slice(0, 10),
      seekers: uniq((out.seekers || []).filter((m) => ids.has(+m.id)).map((m) => ({ id: +m.id, why: String(m.why || '') }))).slice(0, 4),
      missing: String(out.missing || ''),
    });
  } catch (e) { next(e); }
});

// --- excusa para escribirle a alguien que se enfría ---
app.post('/api/ai/reconnect', async (req, res, next) => {
  try {
    const id = +req.body.contactId; const all = await loadAll();
    const c0 = all.contact.find((x) => x.id === id); if (!c0) return res.status(404).json({ error: 'No existe' });
    if (c0.private) throw PRIVATE_ERR();
    const d = await aiView(all); const c = d.contact.find((x) => x.id === id);
    const names = Object.fromEntries(d.contact.map((x) => [x.id, x.name]));
    const hist = d.interaction.filter((i) => (i.contactIds || []).includes(id)).sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 6);
    const ctx = await focusContext(d, shortlistPerson(d, id));
    const out = await claudeJson(SYS_BASE + ' Ayudás a retomar contacto con alguien con quien hace rato no se habla, sin que suene forzado. Mejor si el mensaje aporta algo (una intro, un dato, una ayuda con lo que busca) en lugar de solo "¿cómo andás?".' + (await styleBlock()),
      `${ctx}

PERSONA: ${profile(c, names)}
${c.birthday ? 'Cumpleaños: ' + c.birthday : ''}
Últimos encuentros: ${hist.map((i) => `${i.date}: ${i.summary || ''}${i.pending ? ' (pendiente: ' + i.pending + ')' : ''}`).join(' | ') || 'ninguno registrado'}
${req.body.reason ? 'El usuario se anotó escribirle por esto (usalo como motivo principal): ' + String(req.body.reason).slice(0, 300) : ''}
Hoy es ${localDate()}.

Devolvé {"why":"la excusa en 1 línea","message":"mensaje de WhatsApp en voseo rioplatense, natural, máx. 50 palabras"}`, 700, { effort: 'low', memo: req.body.fresh ? 0 : 3 });
    res.json(out);
  } catch (e) { next(e); }
});

// ---------- lo bueno primero ----------
// Lo que pasó para vos desde una fecha: quién dijo que sí, a quién le sirvió una intro, quién contó qué hace, quién se
// sumó. Sale de lo que ya está guardado, sin IA. Va primero en el aviso del día, en el resumen del lunes y en el "volvé":
// lo que trae de vuelta es lo que la red hizo por vos, no la lista de cosas por cargar.
function goodNews(d, since, __, { fruit = false } = {}) {
  const nm = Object.fromEntries(d.contact.map((c) => [c.id, c])); const first = (id) => String(nm[id]?.name || '').split(/\s+/)[0];
  const after = (x) => !!x && String(x) >= (String(x).length > 10 ? since : since.slice(0, 10)); const priv = (...ids) => ids.some((id) => nm[id]?.private); const out = [];
  for (const i of d.intro) {
    if (!nm[i.a] || !nm[i.b]) continue; const o = i.optin || {}; const other = (s) => (s === 'a' ? 'b' : 'a');
    const yes = ['a', 'b'].filter((s) => o[s]?.answer === 'si' && after(o[s].answeredAt));
    if (yes.length && (!i.status || ['consultando', 'propuesta'].includes(i.status))) out.push({ kind: 'news', go: 'conectar', priv: priv(i.a, i.b), text: i.aOk === true && i.bOk === true ? __('{0} y {1} dijeron que sí: ya los podés presentar', first(i.a), first(i.b)) : __('{0} dijo que sí a conocer a {1}', first(i[yes[0]]), first(i[other(yes[0])])) });
    for (const s of ['a', 'b']) if (o[s]?.outcome === 'si' && after(o[s].outcomeAt)) out.push({ kind: 'news', go: 'conectar', priv: priv(i.a, i.b), text: __('A {0} le sirvió que le presentaras a {1}', first(i[s]), first(i[other(s)])) });
    if (fruit && i.status === 'dio_fruto' && after(i.fruitAt)) out.push({ kind: 'news', go: 'conectar', priv: priv(i.a, i.b), text: __('Tu intro de {0} y {1} dio fruto', first(i.a), first(i.b)) });
  }
  for (const c of d.contact) {
    if (c.joined && after(c.joined.at)) out.push({ kind: 'news', go: 'contacto/' + c.id, priv: !!c.private, text: __('{0} se sumó a Red por tu presentación', first(c.id)) });
    else if (c.self && after(c.self.at)) out.push({ kind: 'news', go: 'contacto/' + c.id, priv: !!c.private, text: __('{0} contó qué hace y qué busca', first(c.id)) });
  }
  return out;
}
// Los cercanos que se enfrían (pasó más de 1,2 veces su ritmo desde la última vez), del más atrasado al menos
async function coolingOf(d) {
  const last = {}; d.interaction.forEach((i) => (i.contactIds || []).forEach((id) => { if (!last[id] || i.date > last[id]) last[id] = i.date; }));
  const cads = await getSetting('cadences'); const cad = (c) => core.cadenceOf(c, cads);
  return { last, list: d.contact.filter((c) => (c.closeness || 0) >= 3 && !c.quiet && last[c.id] && daysSince(last[c.id]) / cad(c) >= 1.2).sort((a, b) => daysSince(last[b.id]) / cad(b) - daysSince(last[a.id]) / cad(a)) };
}
// ---------- volvé ----------
// A quien hace 14 días o más que no entra: un mensaje armado con lo que ya está guardado (sin IA, no cuesta nada) con lo
// que pasó mientras no estaba y lo que lo espera. Uno a los 14 días y otro a los 45; después, nada hasta que vuelva.
// Si no hay nada concreto para decirle, no se manda.
async function winback(lastSeen, now) {
  const days = Math.floor((Date.now() - Date.parse(lastSeen)) / 864e5); const want = days >= 45 ? 2 : days >= 14 ? 1 : 0; if (!want) return false;
  const st = await getSetting('winback'); const sent = st && st.seen === lastSeen ? +st.n || 0 : 0; if (sent >= want) return false;
  const d = await loadAll(); const __ = i18n.to(await langNow()); const names = (cs) => cs.slice(0, 3).map((c) => String(c.name).split(/\s+/)[0]).join(', ');
  const lines = goodNews(d, new Date(lastSeen).toISOString(), __, { fruit: false }).map((x) => x.text).slice(0, 3);
  const ready = d.intro.filter((i) => i.status === 'consultando' && i.aOk === true && i.bOk === true).length;
  if (ready && !lines.length) lines.push(ready === 1 ? __('1 intro lista para presentar: los dos dijeron que sí') : __('{0} intros listas para presentar: los dos dijeron que sí', ready));
  const cool = (await coolingOf(d)).list; if (cool.length) lines.push(cool.length === 1 ? __('{0} se está enfriando', names(cool)) : __('{0} cercanos se están enfriando: {1}', cool.length, names(cool)));
  const bd = core.upcomingBirthdays(d.contact, now.date, 7); if (bd.length) lines.push(bd.length === 1 ? __('{0} cumple esta semana', names(bd.map((x) => x.c))) : __('Cumplen esta semana: {0}', names(bd.map((x) => x.c))));
  const due = d.task.filter((t) => !t.done && t.due && t.due <= now.date).length; if (due) lines.push(due === 1 ? __('1 pendiente te espera') : __('{0} pendientes te esperan', due));
  const open = d.request.filter((r) => r.status !== 'resuelto').length; if (open) lines.push(open === 1 ? __('1 pedido abierto') : __('{0} pedidos abiertos', open));
  if (!lines.length) return false;
  await setSetting('winback', { seen: lastSeen, n: want });
  await pushAll({ title: tx('En tu red, desde la última vez'), body: lines.slice(0, 3).join(' · '), url: '/#/hoy', tag: 'volve', mail: 'also', mailAlways: true, mailBody: lines.map((l) => '· ' + l).join('\n') });
  return true;
}

// ---------- resumen semanal ----------
// auto: lo arma el servidor los lunes. Pedido a mano por un invitado, cuenta para su tope.
async function buildDigest(auto = false) {
  const d = await loadAll(); const names = Object.fromEntries(d.contact.map((x) => [x.id, x.name]));
  const { last, list: cool } = await coolingOf(d); const cooling = cool.slice(0, 3);
  const open = d.request.filter((r) => r.status !== 'resuelto');
  const pendingOutcome = d.intro.filter((i) => i.status === 'hecha' && i.date && daysSince(i.date) >= 21);
  const inbox = d.inbox.length;
  let match = await getSetting('aiMatch');
  if (ANTHROPIC_API_KEY && (!match || daysSince(String(match.at).slice(0, 10)) >= 6)) { try { match = await runMatch({ auto: true, bg: auto }); } catch (e) { console.error('match', e.message); } }
  const ids = new Set(d.contact.map((c) => c.id)); const pk = (a, b) => [+a, +b].sort((p, q) => p - q).join('-');
  const knownD = new Set([...d.relation, ...d.intro.filter((i) => !(i.status === 'pospuesta' && (i.until || '') <= localDate()))].map((r) => pk(r.a, r.b)));
  // como en la app: si lo que ofrece o busca alguno cambió desde que Claude lo leyó, su razón ya no vale
  const cById = new Map(d.contact.map((c) => [c.id, c])); const fresh = (id) => !match?.seen || match.seen[+id] === core.profileKey(cById.get(+id));
  const intros = (match?.intros || []).filter((x) => ids.has(+x.a) && ids.has(+x.b) && !knownD.has(pk(x.a, x.b)) && fresh(x.a) && fresh(x.b)).slice(0, 3);
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  const stats = { encuentros: d.interaction.filter((i) => i.date >= weekAgo).length, intros: d.intro.filter((i) => i.date >= weekAgo && i.status !== 'descartada' && i.status !== 'propuesta').length, nuevos: d.contact.filter((c) => String(c.createdAt).slice(0, 10) >= weekAgo).length };
  const __ = i18n.to(await langNow());
  // primero lo que pasó para vos esta semana (quién dijo que sí, qué intro sirvió, quién se sumó) y lo que hizo tu agente
  const news = goodNews(d, new Date(Date.now() - 7 * 864e5).toISOString(), __, { fruit: true }).slice(0, 5);
  // con PRO: lo que hizo su agente esta semana. Son cuentas suyas y quedan acá: no se le pasan a Claude.
  if (await agents.enabled()) { try { const w = await agents.weekFor(uidNow()); if (w.any) news.push({ kind: 'agent', text: __('Tu agente esta semana · consultas que recibió: {0} · caminos que ofreció: {1} · presentaciones hechas: {2}', w.asked, w.said, w.intros) }); } catch (e) { console.error('resumen: agente', e.message); } }
  const items = [
    ...news,
    ...intros.map((x) => ({ kind: 'intro', a: x.a, b: x.b, type: x.type, text: __('Presentá a {0} con {1}: {2}', names[x.a], names[x.b], x.reason) })),
    ...open.slice(0, 3).map((r) => ({ kind: 'request', id: r.id, text: r.fromId ? __('{0} necesita {1}', names[r.fromId], r.need) : __('Vos necesitás {0}', r.need) })),
    ...cooling.map((c) => ({ kind: 'cooling', id: c.id, text: __('{0}: {1} días sin hablar', c.name, daysSince(last[c.id])) })),
    ...pendingOutcome.slice(0, 3).map((i) => ({ kind: 'outcome', id: i.id, text: __('¿Qué pasó con la intro de {0} y {1}?', names[i.a], names[i.b]) })),
  ];
  core.upcomingBirthdays(d.contact, localDate(), 7).slice(0, 3).forEach((x) => items.push({ kind: 'birthday', id: x.c.id, text: x.inDays === 0 ? __('Hoy cumple {0}', x.c.name) : __('{0} cumple en {1} día{2}', x.c.name, x.inDays, x.inDays > 1 ? 's' : '') }));
  if (inbox) items.push({ kind: 'inbox', text: __('{0} encuentro{1} o chat{2} para registrar', inbox, inbox > 1 ? 's' : '', inbox > 1 ? 's' : '') });
  const good = news.filter((x) => x.kind === 'news');
  let text = (good.length ? good.slice(0, 2).map((x) => x.text).join('. ') + '. ' : '') + __('Semana: {0} encuentros, {1} intros, {2} contactos nuevos.', stats.encuentros, stats.intros, stats.nuevos);
  const priv = new Set(d.contact.filter((c) => c.private).map((c) => c.id));
  const shareable = items.filter((i) => i.kind !== 'agent' && !(i.kind === 'news' && i.priv) && !(i.kind === 'intro' ? priv.has(i.a) || priv.has(i.b) : (i.kind === 'cooling' || i.kind === 'birthday') && priv.has(i.id))
    && !(i.kind === 'request' && priv.has(d.request.find((r) => r.id === i.id)?.fromId))
    && !(i.kind === 'outcome' && (() => { const x = d.intro.find((r) => r.id === i.id); return x && (priv.has(x.a) || priv.has(x.b)); })()));
  if (ANTHROPIC_API_KEY && shareable.length) {
    try {
      text = await claude(SYS_BASE + ' Escribís el resumen semanal del usuario: motivador sin exagerar, concreto.',
        `Datos de la semana: ${JSON.stringify(stats)}\n${shareable.some((i) => i.kind === 'news') ? 'Lo que pasó para él esta semana:\n' + shareable.filter((i) => i.kind === 'news').map((i) => '- ' + i.text).join('\n') + '\n' : ''}Para hacer:\n${shareable.filter((i) => i.kind !== 'news').map((i) => '- ' + i.text).join('\n')}\n\nEscribí 3-4 líneas. Si esta semana pasó algo para él, empezá por eso (es lo que más le importa); después cómo viene su rol de conector y las 2-3 cosas que más valen la pena esta semana. Sin listas, sin saludo.`, 400, { effort: 'low', route: 'resumen semanal', bg: auto });
    } catch (e) { console.error('digest', e.message); }
  }
  const digest = { text: text.trim(), items: items.map(({ priv: _p, ...x }) => x), stats, at: new Date().toISOString() };
  await setSetting('digest', digest);
  return digest;
}
app.post('/api/digest', async (req, res, next) => { try { res.json(await buildDigest()); } catch (e) { next(e); } });

// ---------- push ----------
async function vapid() { // una sola clave para toda la instalación
  let k = await runAs(0, () => getSetting('vapid'));
  if (!k) { k = webpush.generateVAPIDKeys(); await runAs(0, () => setSetting('vapid', k)); }
  webpush.setVapidDetails('mailto:red@example.com', k.publicKey, k.privateKey);
  return k;
}
async function pushAll(payload0) {
  const lang = (await getSetting('lang').catch(() => null)) || 'es'; // el de quien recibe el aviso, no el de quien lo provocó
  const payload = { ...payload0 }; for (const k of ['title', 'body']) if (payload[k] != null) payload[k] = String(i18n.resolve(payload[k], lang)).slice(0, k === 'title' ? 100 : 220);
  if (Array.isArray(payload.actions)) payload.actions = payload.actions.slice(0, 2).map((a) => ({ action: String(a.action), title: String(i18n.resolve(a.title, lang)).slice(0, 40) })); // botones para decidir desde el aviso
  // mail: lo que también vale la pena por mail (el resumen, cuando alguien contesta). Va si ningún dispositivo recibió
  // el aviso; con 'also' va además del aviso (a quien hace rato que no entra, el dispositivo puede no estar más).
  const mail = payload.mail, mailBody = payload.mailBody, mailAlways = payload.mailAlways; delete payload.mail; delete payload.mailBody; delete payload.mailAlways;
  await vapid();
  const { rows } = await pool.query(`SELECT id, data FROM items WHERE kind='pushsub'`); let got = 0;
  for (const r of rows) {
    try { await webpush.sendNotification(r.data, JSON.stringify(payload)); got++; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await pool.query('DELETE FROM items WHERE id=$1', [r.id]); else console.error('push', e.message); }
  }
  if (mail && (!got || mail === 'also')) await mailNotice({ ...payload, mailBody: mailBody == null ? '' : String(i18n.resolve(mailBody, lang)), mailAlways }, lang).catch((e) => console.error('aviso por mail', e.message));
  return rows.length;
}
// ---------- avisos por mail ----------
// Casi todo lo que te trae de vuelta es un aviso del teléfono, y eso le llega solo a quien instaló la app y los activó.
// A los demás, el resumen del lunes y lo que pasó para ellos (alguien dijo que sí, una intro sirvió) les llega por mail.
// Hace falta que el servidor mande mails (SMTP_URL) y sepa su dirección. Cada mail trae el link para no recibir más.
const mailReady = async () => !!process.env.SMTP_URL && !!(await appOrigin());
const actSecret = async () => { let k = await adminSetting('actSecret'); if (!k) { k = crypto.randomBytes(24).toString('hex'); await runAs(0, () => setSetting('actSecret', k)); } return k; };
const MAIL_DAY_MAX = 4; // por cuenta y por día; el resumen y el "volvé" pasan igual
async function mailNotice(p, lang) {
  if (!(await mailReady()) || (await getSetting('mailNotif')) === false) return false;
  const uid = uidNow(); const to = await ownEmail(uid); if (!to) return false;
  const day = localDate(); const cnt = await getSetting('mailCount'); const n = cnt && cnt.d === day ? +cnt.n || 0 : 0;
  if (n >= MAIL_DAY_MAX && !p.mailAlways) return false;
  await setSetting('mailCount', { d: day, n: n + 1 });
  const origin = await appOrigin(); const t = i18n.to(lang); const url = /^\/(?!\/)/.test(String(p.url || '')) ? p.url : '/';
  const off = origin + '/avisos-mail/' + lib.signAct(await actSecret(), { u: uid, k: 'mailoff', i: 0 }, Date.now(), 365 * 864e5);
  await nodemailer.createTransport(process.env.SMTP_URL).sendMail({ from: process.env.BACKUP_FROM || process.env.BACKUP_EMAIL || to, to, subject: 'Red · ' + p.title, headers: { 'List-Unsubscribe': `<${off}>` },
    text: [p.mailBody || p.body || '', t('Abrir Red: {0}', origin + url), '—\n' + t('Para no recibir más mails de Red: {0}', off)].filter(Boolean).join('\n\n') });
  return true;
}
// ---------- un toque desde el aviso ----------
// Los botones de un aviso (¿dio fruto?, ¿hecho?, ¿se vieron?) resuelven ahí mismo, sin abrir la app. La llave es el
// link firmado que viaja en el aviso: dice de quién es, qué hace y sobre qué, y vence a los 14 días.
const actToken = async (k, i) => lib.signAct(await actSecret(), { u: uidNow(), k, i });
async function actFromNotice(a, yes) {
  const get = async (kind) => (await pool.query(`SELECT id, data FROM items WHERE id=$1 AND kind=$2`, [a.i, kind])).rows[0];
  const names = async (ids) => { const { rows } = await pool.query(`SELECT id, data->>'name' AS name FROM items WHERE kind='contact' AND id = ANY($1)`, [ids.map(Number)]); const nm = Object.fromEntries(rows.map((r) => [r.id, String(r.name || '').split(/\s+/)[0]])); return ids.map((id) => nm[+id] || '¿?'); };
  const gone = tx('Eso ya estaba resuelto.');
  if (a.k === 'fruit') { // ¿cómo salió la intro?
    const r = await get('intro'); if (!r || r.data.status !== 'hecha') return gone;
    await pool.query(`UPDATE items SET data = data || $2::jsonb, updated_at = now() WHERE id=$1`, [r.id, yes ? { status: 'dio_fruto', fruitAt: localDate(), fruitVia: 'aviso' } : { followupSnooze: localDate() }]);
    if (r.data.quest) agents.touchQuest(r.data.quest.q);
    const [x, y] = await names([r.data.a, r.data.b]);
    return yes ? tx('Anotado: la intro de {0} y {1} dio fruto. En Red podés sumar qué generó.', x, y) : tx('Te vuelvo a preguntar en dos semanas.');
  }
  if (a.k === 'task') { // un pendiente con hora
    const r = await get('task'); if (!r || r.data.done) return gone;
    const tomorrow = localDate(new Date(Date.now() + 864e5));
    await pool.query(`UPDATE items SET data = (data - 'pushed') || $2::jsonb, updated_at = now() WHERE id=$1`, [r.id, yes ? { done: true, doneAt: localDate() } : { due: tomorrow }]);
    return yes ? tx('Hecho.') : tx('Pasó para mañana.');
  }
  if (a.k === 'met') { // una reunión del calendario que terminó
    const r = await get('inbox'); if (!r) return gone;
    const ids = (r.data.contactIds || []).map(Number).filter(Boolean);
    if (yes && ids.length) await insert('interaction', { date: r.data.date || localDate(), contactIds: ids, summary: String(r.data.title || '').slice(0, 300), pending: '', source: 'calendar' });
    await pool.query(`DELETE FROM items WHERE id=$1 AND kind='inbox'`, [r.id]);
    return yes && ids.length ? tx('Anotado el encuentro con {0}.', (await names(ids.slice(0, 2))).join(', ')) : tx('Listo, no lo anoto.');
  }
  return gone;
}
app.get('/api/push/key', async (req, res, next) => { try { res.json({ key: (await vapid()).publicKey }); } catch (e) { next(e); } });
app.post('/api/push/subscribe', async (req, res, next) => {
  try {
    const sub = req.body; if (typeof sub?.endpoint !== 'string' || !/^https:\/\/[^\s]{8,1000}$/.test(sub.endpoint)) return res.status(400).json({ error: 'Suscripción inválida' });
    await pool.query(`DELETE FROM items WHERE kind='pushsub' AND data->>'endpoint'=$1`, [sub.endpoint]);
    await insert('pushsub', sub);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
// Al cerrar sesión, ese dispositivo deja de recibir avisos de esta cuenta
app.post('/api/push/unsubscribe', async (req, res, next) => { try { const ep = String(req.body?.endpoint || ''); if (ep) await pool.query(`DELETE FROM items WHERE kind='pushsub' AND data->>'endpoint'=$1`, [ep]); res.json({ ok: true }); } catch (e) { next(e); } });
app.post('/api/push/test', async (req, res, next) => { try { res.json({ sent: await pushAll({ title: 'Red', body: tx('Las notificaciones funcionan.'), url: '/#/resumen' }) }); } catch (e) { next(e); } });

// ---------- calendario (ICS) ----------
const parseIcs = lib.parseIcs;
async function calendarPoll() {
  const url = icsEnv() || (await getSetting('icsUrl'));
  if (!url) return { added: 0 };
  if (!isAdmin()) await assertPublicUrl(url); // un invitado no puede hacer que el servidor lea direcciones internas
  const r = await fetch(url, { redirect: isAdmin() ? 'follow' : 'error', signal: AbortSignal.timeout(15e3) }); if (!r.ok) throw new Error('No pude leer el calendario (' + r.status + ')');
  const evs = parseIcs(await r.text());
  tstate().calCache = { at: Date.now(), events: evs.filter((e) => e.start && Math.abs(e.start.getTime() - Date.now()) < 3 * 864e5) };
  const seen = new Set((await getSetting('calSeen')) || []);
  const d = await loadAll();
  const now = Date.now(); let added = 0; const newOnes = []; let one = null;
  for (const e of evs) {
    const end = e.end || e.start; if (!end || !e.uid) continue;
    const key = e.uid + '|' + end.toISOString();
    if (seen.has(key)) continue;
    if (end.getTime() > now || now - end.getTime() > 3 * 864e5) continue; // terminó en los últimos 3 días
    seen.add(key);
    const ids = new Set(lib.matchEventContacts(e, d.contact));
    if (!e.attendees.length && !ids.size && !/(con |reuni|caf|almuer|cena|meet|call|llamada)/i.test(e.title || '')) continue; // eventos personales sin gente
    const it = await insert('inbox', { type: 'calendar', title: e.title || 'Evento', date: localDate(end), contactIds: [...ids], attendees: e.attendees.filter((a) => a.name || a.email).map((a) => a.name || a.email).slice(0, 10) });
    one = ids.size ? it : null; added++; newOnes.push(e.title);
  }
  await setSetting('calSeen', [...seen].slice(-2000));
  // una sola reunión con gente de tu red: "Nos vimos" la deja anotada como encuentro desde el aviso (el detalle se suma después en Red)
  if (added) await pushAll({ title: tx('¿Cómo te fue?'), body: newOnes.length === 1 ? tx('Registrá en 10 segundos: {0}', newOnes[0]) : tx('{0} encuentros para registrar', added), url: '/#/bandeja', ...(added === 1 && one ? { tag: 'met-' + one.id, act: await actToken('met', one.id), actions: [{ action: 'yes', title: tx('Nos vimos') }, { action: 'no', title: tx('No fue') }] } : {}) }).catch(() => {});
  return { added };
}
async function assertPublicUrl(url) {
  let u; try { u = new URL(url); } catch { throw new Error('Esa dirección de calendario no es válida'); }
  if (u.protocol !== 'https:') throw new Error('La dirección del calendario tiene que empezar con https://');
  const addrs = await require('dns').promises.lookup(u.hostname, { all: true }).catch(() => []);
  if (!addrs.length || addrs.some((x) => privateAddr(x.address))) throw new Error('No puedo leer esa dirección de calendario');
}
// Direcciones que no son de internet: la propia máquina, redes internas, enlace local, multidifusión, reservadas
const privateAddr = (a) => /^(0\.|10\.|127\.|169\.254\.|192\.168\.|192\.0\.0\.|198\.1[89]\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|(22[4-9]|2[3-5]\d)\.)/.test(a) || /^(::1?$|f[cd]|fe[89ab]|ff|::ffff:|64:ff9b:)/i.test(a);
// Llamar a otra instalación (Red PRO). assertPublicUrl comprueba el nombre y después fetch lo vuelve a resolver: entre
// una cosa y la otra el nombre puede cambiar de dirección y apuntar adentro. Acá se resuelve una sola vez, se comprueba
// que todas las direcciones sean públicas y la conexión va a esas mismas. Solo https, sin seguir redirecciones, con
// tiempo límite y sin leer respuestas enormes. Devuelve lo que se usa de fetch: { ok, status, json() }.
function publicFetch(url, { method = 'GET', headers = {}, body, timeout = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(url); } catch { return reject(new Error('Dirección inválida')); }
    if (u.protocol !== 'https:') return reject(new Error('Solo https'));
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (require('net').isIP(host) && privateAddr(host)) return reject(new Error('Dirección no pública')); // una dirección escrita a mano no pasa por lookup
    const lookup = (name, opts, cb) => require('dns').lookup(name, { ...opts, all: true }, (err, addrs) => {
      if (err) return cb(err);
      if (!addrs.length || addrs.some((x) => privateAddr(x.address))) return cb(new Error('Dirección no pública'));
      return opts && opts.all ? cb(null, addrs) : cb(null, addrs[0].address, addrs[0].family);
    });
    const data = body == null ? null : Buffer.from(String(body));
    const req = require('https').request(u, { method, lookup, headers: { ...headers, ...(data ? { 'content-length': data.length } : {}) } }, (res) => {
      const parts = []; let n = 0;
      res.on('data', (c) => { n += c.length; if (n > 1e6) { req.destroy(new Error('Respuesta demasiado grande')); return; } parts.push(c); });
      res.on('end', () => { clearTimeout(timer); const text = Buffer.concat(parts).toString('utf8'); resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, json: async () => JSON.parse(text) }); });
      res.on('error', (e) => { clearTimeout(timer); reject(e); });
    });
    const timer = setTimeout(() => req.destroy(new Error('La otra red tardó demasiado')), timeout);
    req.on('error', (e) => { clearTimeout(timer); reject(e); });
    if (data) req.write(data); req.end();
  });
}
// el calendario del servidor (CALENDAR_ICS_URL) es el del dueño; cada invitado carga el suyo en Resumen
const icsEnv = () => (isAdmin() ? process.env.CALENDAR_ICS_URL || '' : '');
// un solo sondeo a la vez por usuario (el tick, Hoy y "sincronizar" pueden coincidir): si no, se duplican bandeja y avisos
const calendarPollOnce = () => { const t = tstate(); return t.calPolling || (t.calPolling = calendarPoll().finally(() => { t.calPolling = null; })); };
async function calendarEvents(maxAgeMs = 30 * 60e3) {
  const t = tstate();
  if (Date.now() - t.calCache.at > maxAgeMs) { try { await calendarPollOnce(); } catch (e) { t.calCache.at = Date.now(); throw e; } }
  return t.calCache.events;
}
// Reuniones de hoy con gente de tu red (para Hoy y para el brief)
async function todayMeetings(date = localDate(), only = () => true) {
  const url = icsEnv() || (await getSetting('icsUrl')); if (!url) return [];
  const evs = (await calendarEvents()).filter((e) => !e.allDay && localDate(e.start) === date && only(e));
  if (!evs.length) return [];
  const { contact } = await loadAll();
  return evs
    .map((e) => ({ key: (e.uid || e.title) + '|' + e.start.toISOString(), title: e.title || 'Reunión', start: e.start.toISOString(), end: (e.end || e.start).toISOString(), contactIds: lib.matchEventContacts(e, contact) }))
    .filter((m) => m.contactIds.length).sort((a, b) => a.start.localeCompare(b.start));
}
app.get('/api/calendar/today', async (req, res, next) => { try { res.json({ meetings: await todayMeetings() }); } catch (e) { next(Object.assign(e, { status: 400 })); } });
// ~30 minutos antes de una reunión con alguien de la red: aviso con el brief
async function briefPush() {
  const soon = await todayMeetings(localDate(), (e) => { const t = e.start.getTime() - Date.now(); return t > 0 && t <= 45 * 60e3; });
  if (!soon.length) return 0;
  const sent = new Set((await getSetting('briefSent')) || []); if (soon.every((m) => sent.has(m.key))) return 0;
  const { contact } = await loadAll(); let n = 0;
  for (const m of soon) {
    if (sent.has(m.key)) continue; sent.add(m.key);
    const cs = m.contactIds.map((id) => contact.find((x) => x.id === id)).filter(Boolean); const c = cs.find((x) => !x.private) || cs[0]; if (!c) continue;
    const mins = Math.max(1, Math.round((new Date(m.start).getTime() - Date.now()) / 60e3));
    const others = m.contactIds.length > 1 ? ` y ${m.contactIds.length - 1} más` : '';
    const brief = ANTHROPIC_API_KEY && !c.private; // a los privados no se les arma brief con Claude
    await pushAll({ title: tx('En {0} min: {1}', mins, m.title), body: tx('Con {0}{1}.{2}', c.name, others, brief ? tx(' Tocá para leer el brief.') : ''), url: `/#/contacto/${c.id}${brief ? '/brief' : ''}`, tag: 'brief-' + m.key }).catch(() => {});
    n++;
  }
  await setSetting('briefSent', [...sent].slice(-300));
  return n;
}
app.post('/api/calendar/sync', async (req, res, next) => { try { res.json(await calendarPollOnce()); } catch (e) { next(Object.assign(e, { status: 400 })); } });

// ---------- recordatorios con hora (pendientes con fecha y hora: aviso a esa hora) ----------
async function timedReminders() {
  const now = lib.localClock(); const hm = `${String(now.hour).padStart(2, '0')}:${String(now.minute ?? 0).padStart(2, '0')}`;
  const { rows } = await pool.query(`SELECT id, data FROM items WHERE kind='task' AND data->>'due' = $1 AND COALESCE(data->>'time','') <> '' AND COALESCE(data->>'done','false') <> 'true' AND COALESCE(data->>'pushed','') <> $1`, [now.date]);
  const due = rows.filter((r) => r.data.time <= hm); if (!due.length) return 0;
  const { contact } = await loadAll(); const nm = Object.fromEntries(contact.map((c) => [c.id, c]));
  for (const r of due) {
    const t = r.data; const c = t.contactId && nm[t.contactId];
    await pushAll({ title: t.type === 'escribir' && c ? tx('Escribirle a {0}{1}', c.name.split(' ')[0], t.reason ? ': ' + t.reason : '') : taskTitle(t, nm).slice(0, 80), body: t.reason ? t.reason.slice(0, 160) : c ? tx('Con {0}', c.name) : tx('Pendiente de hoy'), url: c ? `/#/contacto/${c.id}` : '/#/hoy', tag: 'task-' + r.id, act: await actToken('task', r.id), actions: [{ action: 'yes', title: tx('Hecho') }, { action: 'no', title: tx('Mañana') }] }).catch(() => {});
    await pool.query(`UPDATE items SET data = data || jsonb_build_object('pushed', $2::text), updated_at = now() WHERE id=$1`, [r.id, now.date]);
  }
  return due.length;
}

// ---------- tareas periódicas ----------
const weekKey = (date) => { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
async function todayItems(date) {
  const d = await loadAll(); const nm = Object.fromEntries(d.contact.map((c) => [c.id, c.name])); const byId = Object.fromEntries(d.contact.map((c) => [c.id, c])); const out = [];
  const __ = i18n.to(await langNow()); // el aviso va en el idioma de quien lo recibe
  // primero lo que pasó para vos desde ayer (alguien dijo que sí, una intro sirvió); después, lo que hay para hacer
  goodNews(d, new Date(Date.now() - 864e5).toISOString(), __).slice(0, 2).forEach((x) => out.push(x.text)); out.news = out.length;
  d.task.filter((t) => !t.done && t.due && t.due <= date).sort((a, b) => a.due.localeCompare(b.due)).forEach((t) => out.push(`${t.due < date ? __('Vencido:') + ' ' : ''}${t.time && t.due === date ? t.time + ' ' : ''}${taskTitle(t, byId, __)}${t.contactId && nm[t.contactId] && t.type !== 'escribir' ? ' (' + nm[t.contactId] + ')' : ''}`));
  const until = (x) => Math.round((Date.parse(x + 'T12:00:00Z') - Date.parse(date + 'T12:00:00Z')) / 864e5);
  d.trip.filter((t) => t.from && until(t.from) >= 1 && until(t.from) <= 3).forEach((t) => out.push(__('Viaje a {0} en {1} día{2}', t.city || t.country, until(t.from), until(t.from) > 1 ? 's' : '')));
  d.gathering.filter((e) => e.date && until(e.date) >= 0 && until(e.date) <= 1).forEach((e) => out.push(`${until(e.date) ? __('Mañana') : __('Hoy')}: ${e.title}`));
  const stale = d.request.filter((r) => r.status !== 'resuelto' && r.date && daysSince(r.date) >= 14 && (!r.checkedAt || daysSince(r.checkedAt) >= 14)).length;
  if (stale) out.push(__('{0} pedido{1} sin novedad', stale, stale > 1 ? 's' : ''));
  core.upcomingBirthdays(d.contact, date, 0).forEach((x) => out.push(__('Cumple {0}', x.c.name)));
  const late = (i, s) => i[s + 'Asked'] && i[s + 'Ok'] == null && daysSince(i[s + 'AskedAt'] || i.askedAt || i.date) >= 3;
  d.intro.filter((i) => i.status === 'consultando' && (late(i, 'a') || late(i, 'b'))).forEach((i) => out.push(__('Intro {0} × {1}: falta respuesta', nm[i.a] || '¿?', nm[i.b] || '¿?')));
  if (d.inbox.length) out.push(`${d.inbox.length} para registrar`);
  const rev = (await getSetting('reviewAt')) || '';
  const fresh = (c) => !c.reviewedAt || daysSince(c.reviewedAt) >= 30; // mismo criterio que reviewList() en la app
  if ((!rev || daysSince(rev) >= 7) && d.contact.some((c) => fresh(c) && (c.seeks || (c.closeness || 2) >= 3))) out.push('Repaso de 5 minutos');
  return out;
}
// las tareas periódicas corren una vez por cada red (la del dueño y la de cada invitado activo)
// Una vuelta a la vez: si la anterior no terminó (una red lenta, muchas cuentas), esta se saltea en vez de encimarse
let ticking = false;
// Lo de fondo corre en un solo proceso a la vez: con dos instancias, los avisos no salen dos veces ni las búsquedas en pie
// preguntan de más. Si otro proceso está en una vuelta, esta se saltea.
async function tickAll() { if (ticking) return; ticking = true; try { await dbLock.try('tick', async () => { for (const uid of await tenantIds()) await runAs(uid, tick); await runAs(0, () => agents.tick()); }); } catch (e) { console.error('tick', e.message); } finally { ticking = false; } }
async function tick() {
  try {
    const ts = tstate();
    if (Date.now() - ts.lastCal > 30 * 60e3) { ts.lastCal = Date.now(); await calendarPollOnce().catch((e) => console.error('cal', e.message)); }
    await integrations.mailTick();
    await briefPush().catch((e) => console.error('brief push', e.message));
    await timedReminders().catch((e) => console.error('recordatorios', e.message));
    const now = lib.localClock();
    if ((await getSetting('trashPurged')) !== now.date) { await setSetting('trashPurged', now.date); await purgeTrash(); await pool.query(`DELETE FROM items WHERE kind='aicache' AND created_at < now() - interval '14 days'`); }
    await collectBatches().catch((e) => console.error('lotes', e.message));
    if ((await getSetting('claimsApplied')) !== now.date) { await setSetting('claimsApplied', now.date); await applySharedClaims().catch((e) => console.error('fichas propias', e.message)); }
    // resumen: lunes 9-10 hs (hora local), una vez por semana
    // a un invitado que hace más de dos semanas que no entra no se le arma (ni se paga) el resumen
    const me = uidNow() ? await userById(uidNow()) : null;
    const idle = !!me && (!me.lastSeen || Date.now() - Date.parse(me.lastSeen) > 14 * 864e5);
    if (isAdmin() && (await getSetting('usagePurged')) !== now.date) { await setSetting('usagePurged', now.date); await pool.query(`DELETE FROM items WHERE kind='usage' AND created_at < now() - interval '400 days'`); }
    // el matchmaker de la semana se pide el domingo por lotes (mitad de precio): el lunes el resumen lo encuentra hecho
    if (ANTHROPIC_API_KEY && !idle && now.weekday === 'Sun' && now.hour >= 12 && (await getSetting('matchPrepared')) !== now.date) {
      await setSetting('matchPrepared', now.date); const m = await getSetting('aiMatch');
      if ((!m || daysSince(String(m.at).slice(0, 10)) >= 5) && !(await getSetting('matchBatch'))) await runMatch({ auto: true, batch: true }).catch((e) => console.error('matchmaker', e.message));
    }
    if (!idle && now.weekday === 'Mon' && now.hour === 9 && (await getSetting('digestSent')) !== now.date) {
      await setSetting('digestSent', now.date);
      const dg = await buildDigest(true);
      await pushAll({ title: tx('Tu semana en la red'), body: dg.text.slice(0, 180), url: '/#/resumen', mail: true, mailAlways: true, mailBody: [dg.text, ...dg.items.map((x) => '· ' + x.text)].join('\n') });
    }
    // "volvé": a quien hace rato que no entra (la última vez de quien administra queda en sus ajustes)
    if (now.hour >= 10 && (await getSetting('winbackDay')) !== now.date) {
      await setSetting('winbackDay', now.date);
      const seen = me ? me.lastSeen : await getSetting('lastSeen');
      if (seen) await winback(seen, now).catch((e) => console.error('volvé', e.message));
    }
    // "Hoy": un aviso a la mañana con lo que hay para hacer (pendientes que vencen, cumpleaños, intros esperando respuesta)
    const daily = (await getSetting('dailyPush')) !== false;
    if (daily && now.hour >= 8 && (await getSetting('hoySent')) !== now.date) {
      await setSetting('hoySent', now.date);
      const items = await todayItems(now.date);
      // si hay una buena noticia, va de título; lo que hay para hacer, abajo
      if (items.length) await pushAll(items.news && items.length > 1 ? { title: items[0], body: items.slice(1, 4).join(' · ').slice(0, 180), url: '/#/hoy' }
        : { title: items.length === 1 ? tx('Hoy en tu red') : tx('Hoy: {0} cosas en tu red', items.length), body: items.slice(0, 3).join(' · ').slice(0, 180), url: '/#/hoy' });
    }
    // backup semanal (y por mail si está configurado)
    if ((await getSetting('backupWeek')) !== weekKey(now.date)) {
      await setSetting('backupWeek', weekKey(now.date));
      const bk = await snapshot('semanal'); if (isAdmin()) mailBackup(bk.data).catch((e) => console.error('mail backup', e.message));
    }
    // cumpleaños del día (si no está el aviso diario, que ya los incluye)
    if (!daily && now.hour >= 9 && (await getSetting('bdaySent')) !== now.date) {
      await setSetting('bdaySent', now.date);
      const { contact } = await loadAll();
      const hoy = core.upcomingBirthdays(contact, now.date, 0);
      if (hoy.length) await pushAll({ title: hoy.length === 1 ? tx('Hoy cumple {0}', hoy[0].c.name) : tx('Hoy cumplen {0} personas de tu red', hoy.length), body: hoy.length === 1 ? tx('Buen momento para escribirle.') : hoy.map((x) => x.c.name).join(', '), url: hoy.length === 1 ? `/#/contacto/${hoy[0].c.id}` : '/#/red' });
    }
    // seguimiento de intros: ~3 semanas después, preguntar cómo salió (una vez por intro)
    if (now.hour >= 10 && (await getSetting('followupSent')) !== now.date) {
      await setSetting('followupSent', now.date);
      const { rows } = await pool.query(`SELECT id, data FROM items WHERE kind='intro' AND data->>'status'='hecha' AND NOT (data ? 'followupPushed')`);
      const due = rows.filter((r) => r.data.date && daysSince(r.data.date) >= 21);
      if (due.length) {
        const { contact } = await loadAll(); const nm = Object.fromEntries(contact.map((c) => [c.id, c.name]));
        // hasta 3, cada una con sus botones para contestar desde el aviso; si son más, el resto va junto
        for (const r of due.slice(0, 3)) await pushAll({ title: tx('¿Cómo salió la intro?'), body: tx('{0} y {1}: ¿dio fruto?', nm[r.data.a] || '¿?', nm[r.data.b] || '¿?'), url: '/#/conectar', tag: 'fruit-' + r.id, act: await actToken('fruit', r.id), actions: [{ action: 'yes', title: tx('Dio fruto') }, { action: 'no', title: tx('Todavía no') }] });
        if (due.length > 3) await pushAll({ title: tx('¿Cómo salió la intro?'), body: tx('{0} intros esperan resultado', due.length - 3), url: '/#/conectar' });
        await pool.query(`UPDATE items SET data = data || '{"followupPushed": true}'::jsonb, updated_at = now() WHERE id = ANY($1)`, [due.map((r) => r.id)]);
      }
    }
  } catch (e) { console.error('tick', e.message); }
}

app.use('/api', (req, res) => res.status(404).json({ error: 'No existe' }));

// ---------- conector MCP: tu red desde Claude ----------
// POST /mcp (Authorization: Bearer red_…) o POST /mcp/red_… para las apps que solo aceptan una URL. Habla JSON-RPC
// (Model Context Protocol, transporte HTTP sin sesión): initialize, tools/list y tools/call sobre las herramientas de tools.js.
// Solo sirven los tokens creados para esto (alcance "mcp"): los de los atajos siguen pudiendo únicamente dejar cosas en la bandeja.
// Claude ve lo mismo que dentro de la app: nunca los contactos privados. Acá las acciones se ejecutan al llamarlas
// (quien confirma es la app de Claude); no hay ninguna que borre.
const MCP_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const mcpToken = (req) => req.params.token || (String(req.headers.authorization || '').match(/^Bearer\s+(\S+)/i) || [])[1] || '';
const byMcpToken = async (req) => { const tok = mcpToken(req); if (!/^red_[0-9a-f]{40}$/.test(tok)) return false; return (await pool.query(`SELECT 1 FROM items WHERE kind='apitoken' AND data->>'hash'=$1 AND data->>'scope'='mcp' LIMIT 1`, [sha256(tok)])).rows.length > 0; };
const rpcErr = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
// host: quién contesta (info, instrucciones, qué herramientas hay y cómo se llama a una). Lo usan el conector de cada
// uno (las herramientas de tools.js) y la puerta para agentes de afuera (las cuatro del protocolo).
const mcpMessage = (m, env) => mcpServe(m, { info: { name: 'red', title: 'Red', version: require('./package.json').version },
  instructions: 'Red es la red de contactos del usuario: quién es cada persona, qué ofrece y qué busca, quién conoce a quién, encuentros, pendientes, pedidos, favores e intros. Empezá por agenda_de_hoy o buscar_contactos; ver_contacto da la ficha completa. Los ids de contacto son los números después de "#". Las herramientas que escriben cambian la red real del usuario: usalas cuando te lo pida. Para cargar varias personas de una vez (una lista, una planilla), crear_contactos, hasta 100 por llamada. Teléfonos y mails se pueden cargar al crear, pero ninguna herramienta los devuelve (están en la app), y los contactos que marcó como privados no aparecen.',
  list: () => tools.forMcp(!!env.pro), has: (name) => tools.TOOLS.some((t) => t.name === name), call: (name, args) => tools.runTool(name, args, env) });
async function mcpServe(m, host) {
  if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0') return rpcErr(null, -32600, 'Pedido inválido');
  if (typeof m.method !== 'string') return null; // una respuesta del cliente: nada que contestar
  const note = m.id === undefined || m.id === null; const ok = (result) => (note ? null : { jsonrpc: '2.0', id: m.id, result });
  if (m.method.startsWith('notifications/')) return null;
  if (m.method === 'initialize') {
    const want = m.params && m.params.protocolVersion;
    return ok({ protocolVersion: MCP_VERSIONS.includes(want) ? want : MCP_VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: host.info, instructions: host.instructions });
  }
  if (m.method === 'ping') return ok({});
  if (m.method === 'tools/list') return ok({ tools: host.list() });
  if (m.method === 'tools/call') {
    const name = m.params && m.params.name;
    if (!(host.has ? host.has(name) : host.list().some((t) => t.name === name))) return note ? null : rpcErr(m.id, -32602, `No existe la herramienta "${String(name).slice(0, 60)}"`);
    const r = await host.call(name, (m.params && m.params.arguments) || {});
    return ok({ content: [{ type: 'text', text: String(r.error || r.text) }], isError: !!r.error });
  }
  return note ? null : rpcErr(m.id, -32601, 'Método no soportado: ' + m.method.slice(0, 60));
}
app.post(['/mcp', '/mcp/:token'], asTenant(byMcpToken, async (req, res, next) => {
  try {
    if (limited(req, 'mcp', 900, 3600e3)) return res.status(429).json(rpcErr(null, -32000, 'Demasiados pedidos'));
    if (!(await byMcpToken(req))) return res.status(401).set('WWW-Authenticate', 'Bearer').json(rpcErr(null, -32001, 'Token inválido. Creá uno en Red → Resumen → Claude (MCP).'));
    const batch = Array.isArray(req.body); const msgs = (batch ? req.body : [req.body]).slice(0, 50);
    // para Administración: cuándo se usó, cuántas herramientas llamó y desde qué app (la que se presenta al conectarse)
    const calls = msgs.filter((m) => m && m.method === 'tools/call').length;
    const hello = msgs.find((m) => m && m.method === 'initialize' && m.params && m.params.clientInfo);
    const client = hello ? lib.mcpClientLabel(hello.params.clientInfo) : '';
    pool.query(`UPDATE items SET data = data || jsonb_build_object('lastUsed', $2::text, 'calls', COALESCE((data->>'calls')::int, 0) + $3::int) || CASE WHEN $4::text = '' THEN '{}'::jsonb ELSE jsonb_build_object('client', $4::text) END WHERE kind='apitoken' AND data->>'hash'=$1`, [sha256(mcpToken(req)), new Date().toISOString(), calls, client]).catch(() => {});
    const env = await toolEnv(); const out = [];
    for (const m of msgs) { const r = await mcpMessage(m, env); if (r) out.push(r); }
    if (!out.length) return res.status(202).end();
    res.json(batch ? out : out[0]);
  } catch (e) { console.error('mcp', e); res.status(500).json(rpcErr(null, -32603, 'Error interno')); }
}));
app.all(['/mcp', '/mcp/:token'], (req, res) => res.status(405).set('Allow', 'POST').json(rpcErr(null, -32000, 'Este conector solo acepta POST')));
// Las apps de Claude buscan acá los datos de OAuth: no hay (se entra con el token), y la respuesta no puede ser la página de la app
// Lo que esta instalación dice de sí a otras (versiones del protocolo, qué soporta, la clave con la que firma). Solo con PRO.
app.get('/.well-known/wpp.json', async (req, res, next) => { try { const w = await runAs(0, async () => agents.wellKnown(process.env.APP_ORIGIN || (await adminSetting('origin')) || rp(req).origin)); if (!w) return res.status(404).json({ error: 'not_found' }); res.set('cache-control', 'no-cache').json(w); /* sin guardar: de acá se lee la clave vigente cuando se renueva */ } catch (e) { next(e); } });
app.get('/.well-known/jwks.json', async (req, res, next) => { try { const k = await runAs(0, () => agents.jwkSet()); if (!k) return res.status(404).json({ error: 'not_found' }); res.set('cache-control', 'no-cache').json(k); } catch (e) { next(e); } }); // las claves con las que firma esta instalación (JWK Set, RFC 7517)
app.use('/.well-known', (req, res) => res.status(404).json({ error: 'not_found' }));

// ---------- static ----------
// El manifest (nombre de la app instalada, accesos directos) sale en el idioma de quien la instala
const MANIFEST = require('./public/manifest.json');
app.get('/manifest.json', (req, res) => {
  const __ = req.__; const m = req.lang === 'es' ? MANIFEST : { ...MANIFEST, lang: 'en', name: __(MANIFEST.name), description: __(MANIFEST.description),
    shortcuts: MANIFEST.shortcuts.map((x) => ({ ...x, name: __(x.name), ...(x.short_name ? { short_name: __(x.short_name) } : {}) })),
    screenshots: MANIFEST.screenshots.map((x) => ({ ...x, label: __(x.label) })) };
  res.set('Vary', 'Cookie, Accept-Language').type('application/manifest+json').send(JSON.stringify(m));
});
// la página lleva la versión con la que se armó: contra eso compara la app para saber si quedó vieja
const INDEX_HTML = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8').replace('<meta name="theme-color"', `<meta name="red-build" content="${BUILD}">\n<meta name="theme-color"`);
const sendIndex = (req, res) => res.set('cache-control', 'public, max-age=0').type('html').send(INDEX_HTML);
app.get(['/', '/index.html'], sendIndex);
app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0 }));
app.get(/^\/(?!api\/).*/, sendIndex);
// Un error de la base (trae un código de Postgres) no se le muestra a nadie: queda en el registro
app.use((err, req, res, next) => { console.error(err); res.status(err.status || 500).json({ error: (!err.status && /^[0-9A-Z]{5}$/.test(String(err.code || '')) ? '' : err.message) || 'Error' }); });

// Al arrancar: verifica que DATA_KEY sea la clave con la que se cifró (una marca en public) y cifra lo que todavía
// esté en claro, en la red del dueño y en la de cada invitado. Si los datos están cifrados y la clave falta o es otra,
// no arranca: seguir sería mostrar y guardar basura.
async function sealStored() {
  const c0 = await runAs(0, tclient);
  try {
    const tok = (await c0.__raw(`SELECT data FROM items WHERE kind='setting' AND data->>'key'='sealCheck' LIMIT 1`)).rows[0]?.data?.value;
    if (!sealer.on) { if (tok) throw new Error('Los datos están cifrados y falta DATA_KEY: poné la misma clave con la que se cifraron.'); return; }
    if (tok && sealer.open(tok) !== 'red') throw new Error('DATA_KEY no es la clave con la que se cifraron los datos.');
    if (!tok) await c0.__raw(`INSERT INTO items(kind,data) VALUES ('setting',$1)`, [{ key: 'sealCheck', value: sealer.seal('red') }]);
  } finally { c0.release(); }
  let n = 0;
  for (const uid of [0, ...(await allUsers()).map((u) => u.id)]) await runAs(uid, async () => {
    const c = await tclient();
    try {
      for (let last = 0; ;) {
        const { rows } = await c.__raw(`SELECT id, kind, data FROM items WHERE id > $1 AND kind <> 'user' ORDER BY id LIMIT 200`, [last]); if (!rows.length) break;
        for (const r of rows) { const d = sealer.sealData(r.data, r.kind); if (d !== r.data) { await c.__raw('UPDATE items SET data=$1 WHERE id=$2', [d, r.id]); n++; } }
        last = rows[rows.length - 1].id;
      }
    } finally { c.release(); }
  });
  if (n) console.log(`Cifrado: ${n} registros que estaban en claro quedaron cifrados.`);
}

migrate().then(async () => {
  for (const u of await allUsers()) await ensureSchema(u.id);
  await sealStored();
  if (!sealer.on) console.warn('ATENCIÓN: DATA_KEY no está definida; teléfonos, mails, notas, pedidos y claves se guardan sin cifrar.');
  app.listen(PORT, () => console.log('Red escuchando en :' + PORT));
  setInterval(tickAll, 10 * 60e3); setTimeout(tickAll, 20e3);
  for (const uid of await tenantIds()) runAs(uid, scheduleTagging);
  (async () => { for (const uid of await tenantIds()) await runAs(uid, cleanCompanyRubrosOnce).catch((e) => console.error('rubros viejos', uid, e.message)); })(); // de a una red, sin frenar el arranque
}).catch((e) => { console.error('Error migrando DB', e); process.exit(1); });
