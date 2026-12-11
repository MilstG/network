// Integraciones: Gmail / Outlook (solo metadatos) y Discord.
//
// Mail: lee de quién, para quién y cuándo de cada mail. Nunca el asunto ni el cuerpo: los permisos que se piden
// (gmail.metadata, Mail.ReadBasic) no dejan leer el contenido. Con eso anota con quién te escribiste cada mes, así la
// vigencia de cada vínculo se mantiene al día sin registrar encuentros a mano.
//
// Discord: un bot para una comunidad. Cada miembro carga qué ofrece y qué busca (/red perfil) y pide una presentación
// (/red match). El bot le pregunta a la otra persona por mensaje privado y recién si dice que sí se conocen los nombres.
// Los miembros quedan como contactos de quien administra Red (lista "discord") y cada presentación, como una intro.
const crypto = require('crypto');
const core = require('./public/core.js');
const i18n = require('./public/i18n.js');

// ---------- mail: piezas puras ----------
const DAY = 864e5;
const MAX_RECIPIENTS = 10; // un mail a más gente que esto es un envío masivo: no cuenta como haber hablado
// Direcciones de un encabezado ("Ana <ana@x.com>, beto@y.com") → ['ana@x.com', 'beto@y.com']
const parseAddrs = (v) => [...new Set((String(v || '').toLowerCase().match(/[^\s<>,;"'()]+@[^\s<>,;"'()]+\.[a-z0-9-]+/g) || []))];
// Con quién te escribiste. messages: [{ms, from, to: [], cc: []}]; mine: tus direcciones; contacts: tus contactos.
// Cuenta un mail tuyo a un contacto, o uno de un contacto a vos, siempre que no sea masivo.
// → Map contactId → Map 'YYYY-MM' → {last: 'YYYY-MM-DD', n}
function mailTouches(messages, mine, contacts, zoneDate = (ms) => new Date(ms).toISOString().slice(0, 10)) {
  const me = new Set([...mine].map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)); const out = new Map(); if (!me.size) return out;
  const byMail = new Map(); (contacts || []).forEach((c) => core.emailsOf(c).forEach((e) => { if (!me.has(e) && !byMail.has(e)) byMail.set(e, c.id); }));
  const touch = (cid, ms) => { const d = zoneDate(ms), k = d.slice(0, 7); if (!out.has(cid)) out.set(cid, new Map()); const x = out.get(cid).get(k) || { last: d, n: 0 }; x.n++; if (d > x.last) x.last = d; out.get(cid).set(k, x); };
  (messages || []).forEach((m) => {
    if (!m || !m.ms || !m.from) return; const from = String(m.from).toLowerCase(); const rcpt = [...new Set([...(m.to || []), ...(m.cc || [])].map((x) => String(x).toLowerCase()))];
    if (!rcpt.length || rcpt.length > MAX_RECIPIENTS) return;
    if (me.has(from)) new Set(rcpt.map((e) => byMail.get(e)).filter(Boolean)).forEach((cid) => touch(cid, m.ms));
    else if (byMail.has(from) && rcpt.some((e) => me.has(e))) touch(byMail.get(from), m.ms);
  });
  return out;
}

// ---------- mail: proveedores ----------
const env = (k, d = '') => process.env[k] || d;
const PROVIDERS = {
  gmail: {
    label: 'Gmail', id: () => env('GOOGLE_CLIENT_ID'), secret: () => env('GOOGLE_CLIENT_SECRET'),
    scope: 'https://www.googleapis.com/auth/gmail.metadata',
    authUrl: () => env('GOOGLE_AUTH_URL', 'https://accounts.google.com/o/oauth2/v2/auth'), tokenUrl: () => env('GOOGLE_TOKEN_URL', 'https://oauth2.googleapis.com/token'),
    extra: { access_type: 'offline', prompt: 'consent' },
    api: () => env('GMAIL_API_BASE', 'https://gmail.googleapis.com'),
    async me(get) { return String((await get('/gmail/v1/users/me/profile')).emailAddress || '').toLowerCase(); },
    // Con el permiso de metadatos Gmail no deja filtrar por fecha: se piden los más nuevos y se corta al llegar a `since`.
    async list(get, since, max) {
      const out = []; let page = '';
      for (let p = 0; p < 6 && out.length < max; p++) {
        const r = await get('/gmail/v1/users/me/messages?maxResults=100' + (page ? '&pageToken=' + encodeURIComponent(page) : '')); const ids = (r.messages || []).map((m) => m.id); if (!ids.length) break;
        let old = false;
        for (let i = 0; i < ids.length; i += 8) {
          const got = await Promise.all(ids.slice(i, i + 8).map((id) => get(`/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc`).catch(() => null)));
          got.forEach((m) => {
            if (!m) return; const ms = +m.internalDate || 0; if (ms <= since) { old = true; return; }
            if ((m.labelIds || []).some((l) => l === 'DRAFT' || l === 'CHAT')) return;
            const h = (n) => ((m.payload && m.payload.headers) || []).filter((x) => String(x.name).toLowerCase() === n).map((x) => x.value).join(', ');
            out.push({ ms, from: parseAddrs(h('from'))[0] || '', to: parseAddrs(h('to')), cc: parseAddrs(h('cc')) });
          });
        }
        page = r.nextPageToken || ''; if (old || !page) break;
      }
      return out.slice(0, max);
    },
  },
  outlook: {
    label: 'Outlook', id: () => env('MS_CLIENT_ID'), secret: () => env('MS_CLIENT_SECRET'),
    scope: 'offline_access User.Read Mail.ReadBasic',
    authUrl: () => env('MS_AUTH_URL', 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize'), tokenUrl: () => env('MS_TOKEN_URL', 'https://login.microsoftonline.com/common/oauth2/v2.0/token'),
    extra: {},
    api: () => env('MS_GRAPH_BASE', 'https://graph.microsoft.com'),
    async me(get) { const r = await get('/v1.0/me'); return String(r.mail || r.userPrincipalName || '').toLowerCase(); },
    async list(get, since, max) {
      const out = []; const addr = (x) => String((x && x.emailAddress && x.emailAddress.address) || '').toLowerCase();
      let url = `/v1.0/me/messages?$select=from,toRecipients,ccRecipients,receivedDateTime,isDraft&$top=100&$orderby=receivedDateTime desc&$filter=${encodeURIComponent('receivedDateTime gt ' + new Date(since).toISOString())}`;
      for (let p = 0; p < 6 && url && out.length < max; p++) {
        const r = await get(url);
        (r.value || []).forEach((m) => { const ms = Date.parse(m.receivedDateTime) || 0; if (m.isDraft || ms <= since) return; out.push({ ms, from: addr(m.from), to: (m.toRecipients || []).map(addr).filter(Boolean), cc: (m.ccRecipients || []).map(addr).filter(Boolean) }); });
        url = r['@odata.nextLink'] || '';
      }
      return out.slice(0, max);
    },
  },
};
const providerOn = (p) => !!(PROVIDERS[p] && PROVIDERS[p].id() && PROVIDERS[p].secret());

// ---------- Discord: piezas puras ----------
// Firma de Discord (Ed25519) sobre timestamp + cuerpo tal cual llegó
function verifyDiscord(publicKeyHex, signatureHex, timestamp, rawBody) {
  try {
    if (!/^[0-9a-f]{64}$/i.test(String(publicKeyHex)) || !/^[0-9a-f]{128}$/i.test(String(signatureHex)) || !timestamp) return false;
    const key = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKeyHex, 'hex')]), format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.concat([Buffer.from(String(timestamp)), Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ''))]), key, Buffer.from(signatureHex, 'hex'));
  } catch (_) { return false; }
}
// El comando /red con sus subcomandos (lo que se registra en Discord)
const DISCORD_COMMANDS = [{
  name: 'red', description: 'Conectá con gente de esta comunidad', description_localizations: { 'en-US': 'Meet people in this community', 'en-GB': 'Meet people in this community' },
  options: [
    { type: 1, name: 'perfil', description: 'Contá qué ofrecés y qué buscás', description_localizations: { 'en-US': 'Say what you offer and what you are looking for' }, options: [
      { type: 3, name: 'ofrezco', description: 'En qué podés ayudar (ej: diseño de marca, inversión ángel)', max_length: 300 },
      { type: 3, name: 'busco', description: 'Qué estás buscando ahora (ej: socio técnico, clientes B2B)', max_length: 300 },
      { type: 3, name: 'intereses', description: 'Temas que te interesan', max_length: 300 }] },
    { type: 1, name: 'match', description: 'Te sugiero a alguien de acá para presentarte', description_localizations: { 'en-US': 'Get an intro to someone here' } },
    { type: 1, name: 'baja', description: 'Borrar tu perfil', description_localizations: { 'en-US': 'Delete your profile' } },
    { type: 1, name: 'ayuda', description: 'Cómo funciona', description_localizations: { 'en-US': 'How it works' } },
  ],
}];
const EPHEMERAL = 64;
const say = (content, components) => ({ type: 4, data: { content, flags: EPHEMERAL, ...(components ? { components } : {}) } });
const update = (content) => ({ type: 7, data: { content, components: [] } });
const buttons = (...bs) => [{ type: 1, components: bs.map(([label, custom_id, style = 2]) => ({ type: 2, style, label, custom_id })) }];
const tokensOf = (c) => { const O = core.phraseTokens(c.canHelp), S = core.phraseTokens(c.seeks), I = core.phraseTokens(c.interests); return { id: c.id, o: O.all, oh: O.head, s: S.all, sh: S.head, i: I.all, ih: I.head }; };
// El mejor cruce para `me` entre los demás miembros. skip: ids que no se pueden proponer (ya presentados, ya vistos).
// → {other, reason: ['ofrece'|'busca'|'comparten', palabras]} o null
function bestMatch(me, members, skip = new Set()) {
  const pool = members.filter((c) => c.id !== me.id && !skip.has(c.id)); if (!pool.length) return null;
  // en una comunidad chica toda palabra parece común y pesaría poco: ninguna vale menos que 1
  const items = [me, ...pool].map(tokensOf); const idf = core.tokenWeights(items); const w = (t) => Math.max(1, idf(t)); const mine = items[0]; let best = null;
  items.slice(1).forEach((t, k) => {
    const m = core.matchPair(mine, t, w, 'amplia'); if (!m.ok) return;
    if (!best || m.score > best.m.score) best = { other: pool[k], m };
  });
  if (!best) return null;
  const { m, other } = best; const words = (text, toks) => [...new Set(String(text || '').split(/[,;|\n]+/).map((p) => p.trim()).filter((p) => core.overlap(core.tokens(p), new Set(toks)).length))].slice(0, 2).join(', ');
  const reason = m.ba.length ? ['ofrece', words(other.canHelp, m.ba)] : m.ab.length ? ['busca', words(me.canHelp, m.ab)] : m.bi.length ? ['ofrece', words(other.canHelp, m.bi)] : m.ai.length ? ['busca', words(me.canHelp, m.ai)] : ['comparten', words(me.interests, m.shared)];
  return { other, reason, score: m.score };
}

// ---------- Slack: piezas puras ----------
// Firma de Slack (HMAC-SHA256) sobre "v0:<timestamp>:<rawBody>" con ventana de 5 minutos contra replay
function verifySlack(signingSecret, timestamp, signature, rawBody, nowSec = Math.floor(Date.now() / 1000)) {
  try {
    const secret = String(signingSecret || ''), ts = Number(timestamp), sig = String(signature || '');
    if (!secret || !Number.isFinite(ts) || Math.abs(nowSec - ts) > 300 || !/^v0=[0-9a-f]{64}$/i.test(sig)) return false;
    const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
    const expected = 'v0=' + crypto.createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest('hex');
    const a = Buffer.from(sig.toLowerCase(), 'utf8'), b = Buffer.from(expected, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch (_) { return false; }
}
// Parsea "/red perfil ofrezco: ... | busco: ... | intereses: ...", "/red match", "/red baja", "/red ayuda"
function parseSlackCommand(text) {
  const raw = String(text || '').trim();
  if (!raw) return { sub: 'ayuda', fields: {} };
  const m = raw.match(/^([a-zA-Z]+)(?:\s+([\s\S]*))?$/);
  const cmd = (m ? m[1] : 'ayuda').toLowerCase();
  const rest = (m && m[2] ? m[2] : '').trim();
  const alias = { help: 'ayuda', profile: 'perfil', delete: 'baja', remove: 'baja', leave: 'baja' };
  const sub = alias[cmd] || cmd;
  if (sub !== 'perfil') return { sub, rest, fields: {} };
  const fields = {};
  const map = { ofrezco: 'canHelp', ofrece: 'canHelp', offer: 'canHelp', help: 'canHelp', busco: 'seeks', busca: 'seeks', seek: 'seeks', seeks: 'seeks', looking: 'seeks', intereses: 'interests', interes: 'interests', interests: 'interests' };
  for (const part of rest.split(/[|\n]+/).map((s) => s.trim()).filter(Boolean)) {
    const kv = part.match(/^([a-zA-Záéíóúñ]+)\s*[:=]\s*([\s\S]+)$/i);
    if (!kv) continue;
    const key = map[kv[1].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')];
    if (key) fields[key] = kv[2].trim().slice(0, 300);
  }
  return { sub, rest, fields };
}
const slackMsg = (text, actions) => ({
  response_type: 'ephemeral', text,
  ...(actions && actions.length ? { blocks: [{ type: 'section', text: { type: 'mrkdwn', text } }, { type: 'actions', elements: actions.map(([label, value, style]) => ({ type: 'button', text: { type: 'plain_text', text: label }, action_id: value, value, ...(style ? { style } : {}) })) }] } : {}),
});

// ---------- motor ----------
module.exports = function makeIntegrations(d) {
  const { app, getSetting, setSetting, runAs, uidNow, isAdmin, loadAll, insert, pool, sealer, localDate, tenantIds, origin, pushAll } = d;
  const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });
  const jfetch = async (url, opts = {}) => { const r = await fetch(url, opts); const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : {}; } catch (_) { j = { raw: t.slice(0, 200) }; } if (!r.ok) throw fail(`${r.status} ${String((j && (j.error_description || (j.error && j.error.message) || j.error || j.message)) || '').slice(0, 160)}`, 502); return j; };

  // ===== mail =====
  const states = new Map(); // state de OAuth → {uid, provider, exp}
  setInterval(() => { const now = Date.now(); for (const [k, v] of states) if (v.exp < now) states.delete(k); }, 600e3).unref();
  const redirectUri = (req) => origin(req) + '/api/mail/callback';
  const publicCfg = (c) => (c && c.token ? { provider: c.provider, email: c.email, at: c.at || null, n: c.n || 0, err: c.err || '' } : null);
  async function tokenCall(P, params) { return jfetch(P.tokenUrl(), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: P.id(), client_secret: P.secret(), ...params }).toString() }); }
  const getter = (P, access) => (pathOrUrl) => jfetch(/^https?:\/\//.test(pathOrUrl) ? pathOrUrl : P.api() + pathOrUrl, { headers: { authorization: 'Bearer ' + access } });

  // Trae lo nuevo y anota con quién te escribiste. Una fila por contacto y por mes (no una por mail).
  async function mailSync() {
    const cfg = await getSetting('mail'); if (!cfg || !cfg.token || !providerOn(cfg.provider)) return null;
    const P = PROVIDERS[cfg.provider];
    try {
      const tok = await tokenCall(P, { grant_type: 'refresh_token', refresh_token: sealer.open(cfg.token) });
      const since = cfg.since || Date.now() - 90 * DAY;
      const msgs = await P.list(getter(P, tok.access_token), since, 500);
      const mine = [cfg.email, ...((await getSetting('myEmails')) || [])];
      const { contact } = await loadAll();
      const touches = mailTouches(msgs, mine, contact, (ms) => localDate(new Date(ms)));
      let rows = 0;
      for (const [cid, months] of touches) for (const [month, x] of months) {
        const cur = (await pool.query(`SELECT id, data FROM items WHERE kind='interaction' AND data->>'source'=$1 AND data->>'month'=$2 AND data->'contactIds' = to_jsonb(ARRAY[$3::int]) ORDER BY id LIMIT 1`, [cfg.provider, month, cid])).rows[0];
        const count = (cur ? +cur.data.count || 0 : 0) + x.n; const date = cur && cur.data.date > x.last ? cur.data.date : x.last;
        const data = { date, contactIds: [cid], summary: `${P.label}: ${count} ${count === 1 ? 'mail' : 'mails'}`, source: cfg.provider, month, count, auto: true };
        if (cur) await pool.query(`UPDATE items SET data=$2, updated_at=now() WHERE id=$1`, [cur.id, data]); else await insert('interaction', data);
        rows++;
      }
      const last = msgs.reduce((a, m) => Math.max(a, m.ms), since);
      // si el proveedor rota el refresh token, se guarda el nuevo
      const next = { ...cfg, token: tok.refresh_token ? sealer.seal(tok.refresh_token) : cfg.token, since: last, at: new Date().toISOString(), n: (cfg.n || 0) + msgs.length, err: '' };
      await setSetting('mail', next);
      return { messages: msgs.length, contacts: touches.size, rows };
    } catch (e) {
      await setSetting('mail', { ...cfg, err: String(e.message || e).slice(0, 200), errAt: new Date().toISOString() });
      throw e;
    }
  }
  // Cada 6 horas por persona (lo llama el tick del servidor)
  const lastSync = new Map();
  async function mailTick() {
    const uid = uidNow(); if (Date.now() - (lastSync.get(uid) || 0) < 6 * 3600e3) return; lastSync.set(uid, Date.now());
    await mailSync().catch((e) => console.error('mail sync', uid, e.message));
  }

  app.get('/api/mail', async (req, res, next) => { try { res.json({ providers: { gmail: providerOn('gmail'), outlook: providerOn('outlook') }, connected: publicCfg(await getSetting('mail')), redirect: redirectUri(req) }); } catch (e) { next(e); } });
  app.get('/api/mail/connect/:provider', async (req, res, next) => {
    try {
      const p = req.params.provider; if (!providerOn(p)) throw fail('Ese proveedor no está configurado en este servidor');
      const P = PROVIDERS[p]; const state = crypto.randomBytes(18).toString('base64url'); states.set(state, { uid: uidNow(), provider: p, exp: Date.now() + 600e3 });
      res.redirect(P.authUrl() + '?' + new URLSearchParams({ client_id: P.id(), redirect_uri: redirectUri(req), response_type: 'code', scope: P.scope, state, ...P.extra }).toString());
    } catch (e) { next(e); }
  });
  app.get('/api/mail/callback', async (req, res) => {
    const back = (msg) => res.redirect('/?mail=' + encodeURIComponent(msg) + '#/ajustes/conexiones');
    try {
      const st = states.get(String(req.query.state || '')); states.delete(String(req.query.state || ''));
      if (!st || st.exp < Date.now() || st.uid !== uidNow()) return back('vencido');
      if (req.query.error || !req.query.code) return back('cancelado');
      const P = PROVIDERS[st.provider];
      const tok = await tokenCall(P, { grant_type: 'authorization_code', code: String(req.query.code), redirect_uri: redirectUri(req) });
      if (!tok.refresh_token) return back('sin-permiso');
      const email = await P.me(getter(P, tok.access_token));
      await setSetting('mail', { provider: st.provider, email, token: sealer.seal(tok.refresh_token), connectedAt: new Date().toISOString(), since: 0, n: 0, err: '' });
      lastSync.set(uidNow(), Date.now()); mailSync().catch((e) => console.error('mail sync', e.message)); // la primera pasada, sin hacer esperar
      back('ok');
    } catch (e) { console.error('mail callback', e.message); back('error'); }
  });
  app.post('/api/mail/sync', async (req, res, next) => { try { const r = await mailSync(); if (!r) throw fail('No hay un mail conectado'); lastSync.set(uidNow(), Date.now()); res.json(r); } catch (e) { next(e); } });
  // Desconectar: se borra el permiso guardado. Lo ya anotado (con quién te escribiste cada mes) queda, salvo que pidas borrarlo.
  app.delete('/api/mail', async (req, res, next) => {
    try {
      const cfg = await getSetting('mail'); await setSetting('mail', null);
      let removed = 0; if (cfg && req.query.purge === '1') removed = (await pool.query(`DELETE FROM items WHERE kind='interaction' AND data->>'source'=$1 AND (data->>'auto')::boolean IS TRUE`, [cfg.provider])).rowCount;
      res.json({ ok: true, removed });
    } catch (e) { next(e); }
  });

  // ===== Discord =====
  const DC = { app: () => env('DISCORD_APP_ID'), key: () => env('DISCORD_PUBLIC_KEY'), token: () => env('DISCORD_BOT_TOKEN'), api: () => env('DISCORD_API_BASE', 'https://discord.com/api/v10'), guilds: () => env('DISCORD_GUILD_IDS').split(',').map((x) => x.trim()).filter(Boolean) };
  const discordOn = () => !!(DC.app() && DC.key() && DC.token());
  const dapi = (method, path, body) => jfetch(DC.api() + path, { method, headers: { authorization: 'Bot ' + DC.token(), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const dm = async (userId, content, components) => { const ch = await dapi('POST', '/users/@me/channels', { recipient_id: String(userId) }); return dapi('POST', `/channels/${ch.id}/messages`, { content, ...(components ? { components } : {}) }); };
  // Los miembros con perfil: contactos de quien administra, con discordId (y de ese servidor)
  const members = async (guild) => (await loadAll()).contact.filter((c) => c.discordId && (!guild || c.discordGuild === guild));
  const byId = async (id) => (await pool.query(`SELECT id, data FROM items WHERE kind='contact' AND id=$1 AND NOT (data ? 'deletedAt')`, [+id])).rows.map((r) => ({ id: r.id, ...r.data }))[0] || null;
  const introPairs = async () => new Set((await pool.query(`SELECT data->>'a' AS a, data->>'b' AS b FROM items WHERE kind='intro'`)).rows.map((r) => [+r.a, +r.b].sort((x, y) => x - y).join('-')));
  const REASON = { ofrece: 'ofrece {0}, que vos buscás', busca: 'busca {0}, que vos ofrecés', comparten: 'comparte con vos el interés por {0}' };
  const REASON_OTHER = { ofrece: 'busca {0}, que vos ofrecés', busca: 'ofrece {0}, que vos buscás', comparten: 'comparte con vos el interés por {0}' };

  // Lo que contesta el bot a cada interacción. Todo corre como quien administra (uid 0).
  async function interaction(i) {
    const __ = i18n.to(i18n.fromLocale(i.locale || 'es')); const user = (i.member && i.member.user) || i.user || {}; const uid = String(user.id || ''); const guild = String(i.guild_id || '');
    if (i.type === 1) return { type: 1 };
    if (!uid) return say(__('No pude saber quién sos.'));
    const allowed = DC.guilds(); if (guild && allowed.length && !allowed.includes(guild)) return say(__('Este servidor no está habilitado.'));
    const mine = async () => (await members()).find((c) => c.discordId === uid) || null;

    if (i.type === 2 && i.data && i.data.name === 'red') {
      const sub = (i.data.options || [])[0] || {}; const opt = (n) => String(((sub.options || []).find((o) => o.name === n) || {}).value || '').trim().slice(0, 300);
      if (sub.name === 'ayuda') return say(__('Con `/red perfil` contás qué ofrecés y qué buscás. Con `/red match` te sugiero a alguien de acá: si querés, le pregunto por privado, y solo si dice que sí los presento. Nadie ve tu nombre antes. `/red baja` borra tu perfil.'));
      if (sub.name === 'perfil') {
        if (!guild) return say(__('Usá este comando dentro del servidor.'));
        const p = { canHelp: opt('ofrezco'), seeks: opt('busco'), interests: opt('intereses') }; const me = await mine();
        if (!p.canHelp && !p.seeks && !p.interests) return say(me ? __('Tu perfil: ofrecés «{0}», buscás «{1}», te interesa «{2}». Para cambiarlo, completá alguna opción del comando.', me.canHelp || '—', me.seeks || '—', me.interests || '—') : __('Completá al menos una opción: qué ofrecés, qué buscás o qué te interesa.'));
        const name = String(user.global_name || (i.member && i.member.nick) || user.username || 'Discord').slice(0, 80); const today = localDate();
        if (me) await pool.query(`UPDATE items SET data = data || $2::jsonb, updated_at=now() WHERE id=$1`, [me.id, { ...Object.fromEntries(Object.entries(p).filter(([, v]) => v)), ...(p.seeks ? { seeksAt: today } : {}), discordGuild: guild }]);
        else await insert('contact', { name, ...p, ...(p.seeks ? { seeksAt: today } : {}), closeness: 1, tags: ['discord'], metAt: today, discordId: uid, discordGuild: guild, methods: [{ type: 'other', value: 'Discord: @' + String(user.username || uid) }] });
        return say(__('Listo, guardé tu perfil. Probá `/red match` para que te sugiera a alguien.'));
      }
      if (sub.name === 'baja') { const me = await mine(); if (!me) return say(__('No tenías un perfil cargado.')); await pool.query(`UPDATE items SET data = data || jsonb_build_object('deletedAt', $2::text), updated_at=now() WHERE id=$1`, [me.id, new Date().toISOString()]); return say(__('Borré tu perfil. Ya no te voy a proponer a nadie.')); }
      if (sub.name === 'match') { const me = await mine(); if (!me) return say(__('Primero contame qué ofrecés y qué buscás con `/red perfil`.')); return propose(me, guild, new Set(), __, false); }
      return say(__('No conozco ese comando.'));
    }

    if (i.type === 3 && i.data && /^red:/.test(String(i.data.custom_id))) {
      const [, act, x, y] = String(i.data.custom_id).split(':');
      if (act === 'next') { const me = await byId(x); if (!me || me.discordId !== uid) return update(__('Este botón no es tuyo.')); return propose(me, me.discordGuild, new Set(String(y || '').split('.').filter(Boolean).map(Number)), __, true); }
      if (act === 'ask') {
        const me = await byId(x), other = await byId(y); if (!me || me.discordId !== uid) return update(__('Este botón no es tuyo.'));
        if (!other || !other.discordId) return update(__('Esa persona ya no está disponible. Probá de nuevo con `/red match`.'));
        if ((await introPairs()).has([me.id, other.id].sort((p, q) => p - q).join('-'))) return update(__('Ya le pregunté a esa persona.'));
        const m = bestMatch(me, [other]); const why = m ? i18n.fill(i18n.to('es')(REASON[m.reason[0]]), [m.reason[1]]) : '';
        const it = await insert('intro', { a: me.id, b: other.id, type: m && m.reason[0] === 'comparten' ? 'afinidad' : 'negocio', reason: `Discord: ${other.name} ${why}`.trim(), date: localDate(), status: 'consultando', askedAt: localDate(), aAsked: true, aOk: true, bAsked: true, source: 'discord' });
        try { await dm(other.discordId, __('Alguien de la comunidad {0}. ¿Querés que los presente? Si decís que no, no le paso tu nombre.', m ? __(REASON_OTHER[m.reason[0]], m.reason[1]) : __('quiere conocerte')), buttons([__('Sí, presentanos'), `red:yes:${it.id}`, 3], [__('Ahora no'), `red:no:${it.id}`, 2])); }
        catch (e) { await pool.query(`UPDATE items SET data = data || '{"status":"descartada","why":"sin-dm"}'::jsonb WHERE id=$1`, [it.id]); return update(__('No pude escribirle: tiene los mensajes privados cerrados. Probá con otra persona con `/red match`.')); }
        return update(__('Listo, le pregunté. Si dice que sí, les escribo a los dos por privado.'));
      }
      if (act === 'yes' || act === 'no') {
        const row = (await pool.query(`SELECT id, data FROM items WHERE kind='intro' AND id=$1`, [+x])).rows[0]; if (!row || row.data.source !== 'discord') return update(__('Esta presentación ya no existe.'));
        const it = row.data; const me = await byId(it.a), other = await byId(it.b);
        if (!other || other.discordId !== uid) return update(__('Este botón no es tuyo.'));
        if (it.status !== 'consultando') return update(__('Ya habías contestado.'));
        if (act === 'no' || !me) { await pool.query(`UPDATE items SET data = data || $2::jsonb, updated_at=now() WHERE id=$1`, [row.id, { status: 'descartada', bOk: false }]); if (me) dm(me.discordId, __('Esta vez no se dio la presentación que pediste. Probá con otra persona con `/red match`.')).catch(() => {}); return update(__('Entendido. No le paso tu nombre.')); }
        await pool.query(`UPDATE items SET data = data || $2::jsonb, updated_at=now() WHERE id=$1`, [row.id, { status: 'hecha', bOk: true, date: localDate() }]);
        const line = (a, b) => __('Te presento a <@{0}>. {1}', b.discordId, [b.canHelp && __('Ofrece: {0}.', b.canHelp), b.seeks && __('Busca: {0}.', b.seeks)].filter(Boolean).join(' '));
        dm(me.discordId, line(me, other)).catch((e) => console.error('discord dm', e.message));
        if (pushAll) pushAll({ title: 'Discord', body: `${me.name} × ${other.name}`, url: '/#/conectar' }).catch(() => {});
        return update(line(other, me));
      }
    }
    return say(__('No entendí ese pedido.'));
  }
  // Propone a alguien sin decir quién es: solo por qué encajan
  async function propose(me, guild, seen, __, edit) {
    const done = await introPairs(); const all = await members(guild);
    const skip = new Set([...seen, ...all.filter((c) => done.has([me.id, c.id].sort((p, q) => p - q).join('-'))).map((c) => c.id)]);
    const m = bestMatch(me, all, skip); const wrap = edit ? (content, comps) => ({ type: 7, data: { content, components: comps || [] } }) : say;
    if (!m) return wrap(all.length < 2 ? __('Todavía sos la única persona con perfil. Invitá a otros a usar `/red perfil`.') : __('Por ahora no encuentro a nadie que encaje con lo que cargaste. Sumá detalle con `/red perfil` o probá más adelante.'));
    const next = [...seen, m.other.id].slice(-8).join('.');
    return wrap(__('Hay alguien acá que {0}. ¿Le pregunto si quiere que los presente? No ve tu nombre hasta que diga que sí.', __(REASON[m.reason[0]], m.reason[1])), buttons([__('Sí, preguntale'), `red:ask:${me.id}:${m.other.id}`, 1], [__('Otra persona'), `red:next:${me.id}:${next}`, 2]));
  }

  // Discord firma cada pedido: sin firma válida no se contesta (y Discord lo comprueba al guardar la URL)
  // (la ruta es pública y se monta en server.js antes del control de sesión)
  const discordHandler = (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    if (!discordOn() || !verifyDiscord(DC.key(), req.get('x-signature-ed25519'), req.get('x-signature-timestamp'), raw)) return res.status(401).json({ error: 'invalid request signature' });
    let i; try { i = JSON.parse(raw.toString('utf8')); } catch (_) { return res.status(400).json({ error: 'bad json' }); }
    runAs(0, () => interaction(i)).then((out) => res.json(out)).catch((e) => { console.error('discord', e.message); res.json(say('Algo falló. Probá de nuevo en un rato.')); });
  };
  app.get('/api/discord', async (req, res, next) => {
    try {
      if (!isAdmin()) return res.json({ admin: false });
      res.json({ admin: true, configured: discordOn(), url: origin(req) + '/api/public/discord/interactions', invite: DC.app() ? `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(DC.app())}&scope=applications.commands%20bot&permissions=0` : '', registeredAt: await getSetting('discordRegisteredAt'), members: discordOn() ? (await members()).length : 0 });
    } catch (e) { next(e); }
  });
  // Registra /red en Discord (hace falta una vez, y de nuevo si cambian los comandos)
  app.post('/api/discord/register', async (req, res, next) => {
    try {
      if (!isAdmin()) throw fail('Solo quien administra puede hacerlo', 403); if (!discordOn()) throw fail('Faltan DISCORD_APP_ID, DISCORD_PUBLIC_KEY o DISCORD_BOT_TOKEN');
      await dapi('PUT', `/applications/${encodeURIComponent(DC.app())}/commands`, DISCORD_COMMANDS); const at = new Date().toISOString(); await setSetting('discordRegisteredAt', at); res.json({ ok: true, at });
    } catch (e) { next(e); }
  });

  // ===== Slack =====
  const SL = { secret: () => env('SLACK_SIGNING_SECRET'), token: () => env('SLACK_BOT_TOKEN'), api: () => env('SLACK_API_BASE', 'https://slack.com/api'), teams: () => env('SLACK_TEAM_IDS').split(',').map((x) => x.trim()).filter(Boolean) };
  const slackOn = () => !!(SL.secret() && SL.token());
  const sapi = async (method, body) => {
    const r = await jfetch(`${SL.api()}/${method}`, { method: 'POST', headers: { authorization: 'Bearer ' + SL.token(), 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(body || {}) });
    if (r && r.ok === false) throw fail('slack: ' + (r.error || 'error'), 502);
    return r;
  };
  const sdm = async (userId, text, actions) => {
    const ch = await sapi('conversations.open', { users: String(userId) });
    const msg = slackMsg(text, actions);
    return sapi('chat.postMessage', { channel: ch.channel.id, text: msg.text, ...(msg.blocks ? { blocks: msg.blocks } : {}) });
  };
  const slackMembers = async (team) => (await loadAll()).contact.filter((c) => c.slackId && (!team || c.slackTeam === team));

  async function slackPropose(me, team, seen, __) {
    const done = await introPairs(); const all = await slackMembers(team);
    const skip = new Set([...seen, ...all.filter((c) => done.has([me.id, c.id].sort((p, q) => p - q).join('-'))).map((c) => c.id)]);
    const m = bestMatch(me, all, skip);
    if (!m) return slackMsg(all.length < 2 ? __('Todavía sos la única persona con perfil. Invitá a otros a usar `/red perfil`.') : __('Por ahora no encuentro a nadie que encaje con lo que cargaste. Sumá detalle con `/red perfil` o probá más adelante.'));
    const next = [...seen, m.other.id].slice(-8).join('.');
    return slackMsg(__('Hay alguien acá que {0}. ¿Le pregunto si quiere que los presente? No ve tu nombre hasta que diga que sí.', __(REASON[m.reason[0]], m.reason[1])), [[__('Sí, preguntale'), `red:ask:${me.id}:${m.other.id}`, 'primary'], [__('Otra persona'), `red:next:${me.id}:${next}`]]);
  }

  async function slackCommand(p) {
    const __ = i18n.to(i18n.fromLocale(p.locale || 'es'));
    const uid = String(p.user_id || ''); const team = String(p.team_id || '');
    if (!uid) return slackMsg(__('No pude saber quién sos.'));
    const allowed = SL.teams(); if (team && allowed.length && !allowed.includes(team)) return slackMsg(__('Este servidor no está habilitado.'));
    const mine = async () => (await slackMembers()).find((c) => c.slackId === uid) || null;
    const parsed = parseSlackCommand(p.text);
    if (parsed.sub === 'ayuda') return slackMsg(__('Usá `/red perfil ofrezco: … | busco: … | intereses: …` para cargar tu perfil, `/red match` para pedir una presentación con doble opt-in, y `/red baja` para borrar tu perfil.'));
    if (parsed.sub === 'perfil') {
      const f = parsed.fields; const me = await mine();
      if (!f.canHelp && !f.seeks && !f.interests) return slackMsg(me ? __('Tu perfil: ofrecés «{0}», buscás «{1}», te interesa «{2}». Para cambiarlo, completá alguna opción del comando.', me.canHelp || '—', me.seeks || '—', me.interests || '—') : __('Completá al menos una opción: qué ofrecés, qué buscás o qué te interesa.'));
      const name = String(p.user_name || 'Slack').slice(0, 80); const today = localDate();
      if (me) await pool.query(`UPDATE items SET data = data || $2::jsonb, updated_at=now() WHERE id=$1`, [me.id, { ...f, ...(f.seeks ? { seeksAt: today } : {}), slackTeam: team }]);
      else await insert('contact', { name, canHelp: f.canHelp || '', seeks: f.seeks || '', interests: f.interests || '', ...(f.seeks ? { seeksAt: today } : {}), closeness: 1, tags: ['slack'], metAt: today, slackId: uid, slackTeam: team, methods: [{ type: 'other', value: 'Slack: @' + name }] });
      return slackMsg(__('Listo, guardé tu perfil. Probá `/red match` para que te sugiera a alguien.'));
    }
    if (parsed.sub === 'baja') {
      const me = await mine(); if (!me) return slackMsg(__('No tenías un perfil cargado.'));
      await pool.query(`UPDATE items SET data = data || jsonb_build_object('deletedAt', $2::text), updated_at=now() WHERE id=$1`, [me.id, new Date().toISOString()]);
      return slackMsg(__('Borré tu perfil. Ya no te voy a proponer a nadie.'));
    }
    if (parsed.sub === 'match') {
      const me = await mine(); if (!me) return slackMsg(__('Primero contame qué ofrecés y qué buscás con `/red perfil`.'));
      return slackPropose(me, team, new Set(), __);
    }
    return slackMsg(__('No conozco ese comando.'));
  }

  async function slackAction(payload) {
    const __ = i18n.to(i18n.fromLocale((payload.user && payload.user.locale) || 'es'));
    const uid = String((payload.user && payload.user.id) || '');
    const actObj = (payload.actions || [])[0] || {};
    const cid = String(actObj.value || actObj.action_id || '');
    if (!uid || !/^red:/.test(cid)) return { replace_original: false, text: __('No entendí ese pedido.') };
    const [, act, x, y] = cid.split(':');
    if (act === 'next') {
      const me = await byId(x); if (!me || me.slackId !== uid) return { replace_original: false, text: __('Este botón no es tuyo.') };
      const msg = await slackPropose(me, me.slackTeam, new Set(String(y || '').split('.').filter(Boolean).map(Number)), __);
      return { replace_original: true, ...msg };
    }
    if (act === 'ask') {
      const me = await byId(x), other = await byId(y);
      if (!me || me.slackId !== uid) return { replace_original: false, text: __('Este botón no es tuyo.') };
      if (!other || !other.slackId) return { replace_original: true, text: __('Esa persona ya no está disponible. Probá de nuevo con `/red match`.') };
      if ((await introPairs()).has([me.id, other.id].sort((p, q) => p - q).join('-'))) return { replace_original: true, text: __('Ya le pregunté a esa persona.') };
      const m = bestMatch(me, [other]); const why = m ? i18n.fill(i18n.to('es')(REASON[m.reason[0]]), [m.reason[1]]) : '';
      const it = await insert('intro', { a: me.id, b: other.id, type: m && m.reason[0] === 'comparten' ? 'afinidad' : 'negocio', reason: `Slack: ${other.name} ${why}`.trim(), date: localDate(), status: 'consultando', askedAt: localDate(), aAsked: true, aOk: true, bAsked: true, source: 'slack' });
      try { await sdm(other.slackId, __('Alguien de la comunidad {0}. ¿Querés que los presente? Si decís que no, no le paso tu nombre.', m ? __(REASON_OTHER[m.reason[0]], m.reason[1]) : __('quiere conocerte')), [[__('Sí, presentanos'), `red:yes:${it.id}`, 'primary'], [__('Ahora no'), `red:no:${it.id}`]]); }
      catch (_) { await pool.query(`UPDATE items SET data = data || '{"status":"descartada","why":"sin-dm"}'::jsonb WHERE id=$1`, [it.id]); return { replace_original: true, text: __('No pude escribirle: tiene los mensajes privados cerrados. Probá con otra persona con `/red match`.') }; }
      return { replace_original: true, text: __('Listo, le pregunté. Si dice que sí, les escribo a los dos por privado.') };
    }
    if (act === 'yes' || act === 'no') {
      const row = (await pool.query(`SELECT id, data FROM items WHERE kind='intro' AND id=$1`, [+x])).rows[0];
      if (!row || row.data.source !== 'slack') return { replace_original: true, text: __('Esta presentación ya no existe.') };
      const it = row.data; const me = await byId(it.a), other = await byId(it.b);
      if (!other || other.slackId !== uid) return { replace_original: false, text: __('Este botón no es tuyo.') };
      if (it.status !== 'consultando') return { replace_original: true, text: __('Ya habías contestado.') };
      if (act === 'no' || !me) {
        await pool.query(`UPDATE items SET data = data || $2::jsonb, updated_at=now() WHERE id=$1`, [row.id, { status: 'descartada', bOk: false }]);
        if (me) sdm(me.slackId, __('Esta vez no se dio la presentación que pediste. Probá con otra persona con `/red match`.')).catch(() => {});
        return { replace_original: true, text: __('Entendido. No le paso tu nombre.') };
      }
      await pool.query(`UPDATE items SET data = data || $2::jsonb, updated_at=now() WHERE id=$1`, [row.id, { status: 'hecha', bOk: true, date: localDate() }]);
      const line = (b) => __('Te presento a <@{0}>. {1}', b.slackId, [b.canHelp && __('Ofrece: {0}.', b.canHelp), b.seeks && __('Busca: {0}.', b.seeks)].filter(Boolean).join(' '));
      sdm(me.slackId, line(other)).catch((e) => console.error('slack dm', e.message));
      if (pushAll) pushAll({ title: 'Slack', body: `${me.name} × ${other.name}`, url: '/#/conectar' }).catch(() => {});
      return { replace_original: true, text: line(me) };
    }
    return { replace_original: false, text: __('No entendí ese pedido.') };
  }

  const slackCommandHandler = (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    if (!slackOn() || !verifySlack(SL.secret(), req.get('x-slack-request-timestamp'), req.get('x-slack-signature'), raw)) return res.status(401).json({ error: 'invalid slack signature' });
    const params = Object.fromEntries(new URLSearchParams(raw.toString('utf8')));
    runAs(0, () => slackCommand(params)).then((out) => res.json(out)).catch((e) => { console.error('slack cmd', e.message); res.json(slackMsg('Algo falló. Probá de nuevo en un rato.')); });
  };
  const slackInteractionHandler = (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    if (!slackOn() || !verifySlack(SL.secret(), req.get('x-slack-request-timestamp'), req.get('x-slack-signature'), raw)) return res.status(401).json({ error: 'invalid slack signature' });
    const params = new URLSearchParams(raw.toString('utf8'));
    let payload; try { payload = JSON.parse(params.get('payload') || '{}'); } catch (_) { return res.status(400).json({ error: 'bad payload' }); }
    runAs(0, () => slackAction(payload)).then(async (out) => {
      if (payload.response_url && /^https:\/\/hooks\.slack\.com\//.test(payload.response_url)) {
        await fetch(payload.response_url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(out) }).catch(() => {});
        return res.status(200).send('');
      }
      res.json(out);
    }).catch((e) => { console.error('slack act', e.message); res.status(200).json({ text: 'Algo falló. Probá de nuevo en un rato.' }); });
  };
  app.get('/api/slack', async (req, res, next) => {
    try {
      if (!isAdmin()) return res.json({ admin: false });
      res.json({ admin: true, configured: slackOn(), commandUrl: origin(req) + '/api/public/slack/commands', interactiveUrl: origin(req) + '/api/public/slack/interactions', members: slackOn() ? (await slackMembers()).length : 0 });
    } catch (e) { next(e); }
  });

  return { mailTick, mailSync, interaction, discordHandler, slackCommand, slackAction, slackCommandHandler, slackInteractionHandler };
};
Object.assign(module.exports, { parseAddrs, mailTouches, verifyDiscord, verifySlack, parseSlackCommand, slackMsg, bestMatch, DISCORD_COMMANDS, PROVIDERS, providerOn, MAX_RECIPIENTS });
