// Red — tu red de contactos para ser superconector
// Express + Postgres. Un solo usuario (login con APP_PASSWORD).

const express = require('express');
const cookieParser = require('cookie-parser');
const crypto = require('crypto');
const path = require('path');
const { Pool } = require('pg');

const PORT = process.env.PORT || 3000;
const APP_PASSWORD = process.env.APP_PASSWORD || '';
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || '';
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5-5';
const KINDS = ['contact', 'relation', 'interaction', 'request', 'idea', 'intro'];

if (!process.env.DATABASE_URL) {
  console.error('Falta DATABASE_URL (agregá Postgres en Railway).');
  process.exit(1);
}
if (!APP_PASSWORD) console.warn('ATENCIÓN: APP_PASSWORD no está definida; nadie va a poder entrar.');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined,
});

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
  `);
}

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

// ---------- auth ----------
const token = () => crypto.createHmac('sha256', SESSION_SECRET).update('red-ok:' + APP_PASSWORD).digest('hex');
function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
const authed = (req) => !!APP_PASSWORD && safeEq(req.cookies.sid || '', token());

app.post('/api/login', (req, res) => {
  if (!APP_PASSWORD || !safeEq(req.body.password || '', APP_PASSWORD)) {
    return res.status(401).json({ error: 'Contraseña incorrecta' });
  }
  res.cookie('sid', token(), {
    httpOnly: true, sameSite: 'lax', secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
    maxAge: 1000 * 60 * 60 * 24 * 180,
  });
  res.json({ ok: true });
});
app.post('/api/logout', (req, res) => { res.clearCookie('sid'); res.json({ ok: true }); });
app.get('/api/me', (req, res) => res.json({ authed: authed(req), ai: !!ANTHROPIC_API_KEY }));

app.use('/api', (req, res, next) => (authed(req) ? next() : res.status(401).json({ error: 'No autorizado' })));

// ---------- CRUD ----------
const row = (r) => ({ id: r.id, ...r.data, createdAt: r.created_at, updatedAt: r.updated_at });

app.get('/api/all', async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT * FROM items ORDER BY id');
    const out = {};
    KINDS.forEach((k) => (out[k + 's'] = []));
    rows.forEach((r) => out[r.kind + 's'] && out[r.kind + 's'].push(row(r)));
    res.json(out);
  } catch (e) { next(e); }
});

function checkKind(req, res) {
  if (!KINDS.includes(req.params.kind)) { res.status(404).json({ error: 'Tipo desconocido' }); return false; }
  return true;
}
function clean(body) { const d = { ...body }; delete d.id; delete d.createdAt; delete d.updatedAt; return d; }

app.post('/api/:kind', async (req, res, next) => {
  if (!checkKind(req, res)) return;
  try {
    const { rows } = await pool.query('INSERT INTO items(kind, data) VALUES ($1,$2) RETURNING *', [req.params.kind, clean(req.body)]);
    res.json(row(rows[0]));
  } catch (e) { next(e); }
});

app.put('/api/:kind/:id', async (req, res, next) => {
  if (!checkKind(req, res)) return;
  try {
    const { rows } = await pool.query(
      'UPDATE items SET data=$1, updated_at=now() WHERE id=$2 AND kind=$3 RETURNING *',
      [clean(req.body), Number(req.params.id), req.params.kind]);
    if (!rows[0]) return res.status(404).json({ error: 'No existe' });
    res.json(row(rows[0]));
  } catch (e) { next(e); }
});

app.delete('/api/:kind/:id', async (req, res, next) => {
  if (!checkKind(req, res)) return;
  const id = Number(req.params.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM items WHERE id=$1 AND kind=$2', [id, req.params.kind]);
    if (req.params.kind === 'contact') {
      // borrar relaciones e intros que lo incluyen; sacarlo de encuentros
      await client.query(`DELETE FROM items WHERE kind IN ('relation','intro') AND ((data->>'a')::int=$1 OR (data->>'b')::int=$1)`, [id]);
      await client.query(`UPDATE items SET data = jsonb_set(data,'{contactIds}',
        COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements(data->'contactIds') x WHERE x::text <> $1::text), '[]'::jsonb))
        WHERE kind='interaction'`, [id]);
    }
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) { await client.query('ROLLBACK'); next(e); } finally { client.release(); }
});

// ---------- Claude ----------
async function claude(system, user, maxTokens = 1500) {
  if (!ANTHROPIC_API_KEY) throw Object.assign(new Error('Falta ANTHROPIC_API_KEY'), { status: 400 });
  const r = await fetch((process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com') + '/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }),
  });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.error?.message || 'Error de Claude'), { status: 502 });
  return (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
}

function extractJson(text) {
  const s = text.indexOf('{'), e = text.lastIndexOf('}');
  if (s < 0 || e < 0) throw Object.assign(new Error('Claude no devolvió JSON'), { status: 502 });
  return JSON.parse(text.slice(s, e + 1));
}

async function loadAll() {
  const { rows } = await pool.query('SELECT * FROM items ORDER BY id');
  const by = {}; KINDS.forEach((k) => (by[k] = []));
  rows.forEach((r) => by[r.kind].push(row(r)));
  return by;
}

app.post('/api/ai/parse', async (req, res, next) => {
  try {
    const text = String(req.body.text || '').slice(0, 8000);
    if (!text.trim()) return res.status(400).json({ error: 'Texto vacío' });
    const { contact } = await loadAll();
    const list = contact.map((c) => `${c.id}: ${c.name}${c.rubros?.length ? ' (' + c.rubros.map((r) => r.name).join(', ') + ')' : ''}`).join('\n');
    const today = new Date().toISOString().slice(0, 10);
    const system = `Sos el asistente de una app personal de red de contactos. El usuario te dicta (en español rioplatense) qué pasó en un encuentro o qué averiguó de alguien. Extraé datos estructurados. Respondé SOLO un objeto JSON, sin texto alrededor.`;
    const user = `Hoy es ${today}.
Contactos existentes (id: nombre (rubros)):
${list || '(ninguno)'}

Nota del usuario:
"""${text}"""

Devolvé este JSON:
{
  "date": "YYYY-MM-DD del encuentro (hoy si no se dice)",
  "summary": "resumen breve de qué se habló",
  "pending": "qué quedó pendiente, o vacío",
  "existingIds": [ids de contactos existentes mencionados que estuvieron presentes o se habló con ellos],
  "newContacts": [{"name": "...", "rubros": [{"name": "Rubro", "role": "rol corto"}], "canHelp": "...", "interests": "...", "closeness": 1-5}],
  "togetherKnow": true si las personas mencionadas estaban juntas o se conocen entre sí,
  "updates": [{"id": id existente, "canHelp": "agregar si se aprendió algo", "interests": "agregar si se aprendió algo"}],
  "requests": [{"fromId": id o null si el pedido es del usuario, "fromNewName": "nombre si es un contacto nuevo", "need": "qué necesita"}],
  "ideas": [{"title": "...", "needs": ["qué hace falta"]}]
}
Usá solo ids de la lista. Si alguien no está en la lista, va en newContacts. Campos vacíos como "" o [].`;
    const out = extractJson(await claude(system, user));
    res.json(out);
  } catch (e) { next(e); }
});

app.post('/api/ai/ask', async (req, res, next) => {
  try {
    const q = String(req.body.question || '').slice(0, 2000);
    if (!q.trim()) return res.status(400).json({ error: 'Pregunta vacía' });
    const d = await loadAll();
    const name = Object.fromEntries(d.contact.map((c) => [c.id, c.name]));
    const last = {};
    d.interaction.forEach((i) => (i.contactIds || []).forEach((id) => { if (!last[id] || i.date > last[id]) last[id] = i.date; }));
    const ctx = [
      'CONTACTOS:',
      ...d.contact.map((c) => `- ${c.name} | rubros: ${(c.rubros || []).map((r) => r.name + (r.role ? ' (' + r.role + ')' : '')).join(', ')} | cercanía ${c.closeness || '?'}/5 | puede ayudar con: ${c.canHelp || '-'} | le interesa: ${c.interests || '-'} | último contacto: ${last[c.id] || 'nunca'}${c.notes ? ' | notas: ' + c.notes : ''}`),
      'SE CONOCEN ENTRE SÍ:',
      ...d.relation.map((r) => `- ${name[r.a]} ↔ ${name[r.b]}`),
      'PEDIDOS ABIERTOS:',
      ...d.request.filter((r) => r.status !== 'resuelto').map((r) => `- ${r.fromId ? name[r.fromId] : 'El usuario'} necesita: ${r.need}`),
      'IDEAS:',
      ...d.idea.map((i) => `- ${i.title}: necesita ${(i.needs || []).map((n) => n.label).join(', ')}`),
      'INTROS YA HECHAS:',
      ...d.intro.map((i) => `- ${name[i.a]} × ${name[i.b]} (${i.type}, ${i.status})`),
    ].join('\n');
    const system = `Sos el copiloto de un superconector: alguien que conecta gente por negocios, favores puntuales o afinidad. Respondés en español rioplatense, directo y breve (máximo ~150 palabras), usando SOLO los datos de su red. Proponé nombres concretos y por qué. Si para algo no hay nadie, decilo y sugerí qué tipo de persona sumar.`;
    const answer = await claude(system, `${ctx}\n\nPREGUNTA: ${q}`, 800);
    res.json({ answer });
  } catch (e) { next(e); }
});

// ---------- static ----------
app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0 }));
app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || 'Error' });
});

migrate().then(() => app.listen(PORT, () => console.log('Red escuchando en :' + PORT)))
  .catch((e) => { console.error('Error migrando DB', e); process.exit(1); });
