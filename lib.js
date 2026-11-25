// Red — utilidades puras del servidor (zona horaria, calendario, unir contactos). Testeables con `npm test`.
const core = require('./public/core.js');

const APP_TZ = process.env.APP_TZ || 'America/Argentina/Buenos_Aires';

// Partes de una fecha en una zona IANA
function tzParts(d = new Date(), zone = APP_TZ) {
  const p = {};
  new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' })
    .formatToParts(d).forEach((x) => { p[x.type] = x.value; });
  return p;
}
// Diferencia (ms) entre la hora local de la zona y UTC en ese instante
function tzOffsetMs(d, zone = APP_TZ) {
  const p = tzParts(d, zone);
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(d.getTime() / 1000) * 1000;
}
const localDate = (d = new Date(), zone = APP_TZ) => { const p = tzParts(d, zone); return `${p.year}-${p.month}-${p.day}`; };
const localClock = (d = new Date(), zone = APP_TZ) => { const p = tzParts(d, zone); return { hour: +p.hour, minute: +p.minute, weekday: p.weekday, date: `${p.year}-${p.month}-${p.day}` }; };
const validZone = (z) => { try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return true; } catch (_) { return false; } };

// Fechas ICS: UTC ("Z"), con TZID, o flotantes (se toman en APP_TZ). Las fechas sin hora quedan al mediodía.
function parseIcsDate(v, params = []) {
  if (!v) return null;
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/); if (!m) return null;
  const [, y, mo, d, h = '12', mi = '00', s = '00', z] = m;
  const utc = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s);
  if (z) return new Date(utc);
  const tzid = (params.find((p) => /^TZID=/i.test(p)) || '').slice(5).replace(/"/g, '');
  const zone = tzid && validZone(tzid) ? tzid : APP_TZ;
  // dos pasadas para acertar el offset cerca de cambios de horario
  let t = utc - tzOffsetMs(new Date(utc), zone);
  t = utc - tzOffsetMs(new Date(t), zone);
  return new Date(t);
}
function parseIcs(text) {
  const lines = String(text || '').replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const evs = []; let ev = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { ev = { attendees: [] }; continue; }
    if (line === 'END:VEVENT') { if (ev) evs.push(ev); ev = null; continue; }
    if (!ev) continue;
    const i = line.indexOf(':'); if (i < 0) continue;
    const [name, ...params] = line.slice(0, i).split(';'); const val = line.slice(i + 1);
    if (name === 'SUMMARY') ev.title = val.replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\n/gi, ' ');
    else if (name === 'UID') ev.uid = val;
    else if (name === 'DTSTART') { ev.start = parseIcsDate(val, params); ev.allDay = /^\d{8}$/.test(val); }
    else if (name === 'DTEND') ev.end = parseIcsDate(val, params);
    else if (name === 'ATTENDEE') {
      const cn = (params.find((p) => p.startsWith('CN=')) || '').slice(3).replace(/"/g, '');
      ev.attendees.push({ name: cn, email: val.replace(/^mailto:/i, '').toLowerCase() });
    }
  }
  return evs;
}

// Un contacto importado (vCard, CSV o la lista de un evento) listo para guardar: recorta largos y se queda con lo que sirve
function cleanImported(c, today = localDate()) {
  const methods = core.methodsOf({ methods: Array.isArray(c.methods) ? c.methods.map((m) => ({ type: String(m.type || ''), value: String(m.value || '').slice(0, 300), label: String(m.label || '').slice(0, 40) })) : undefined, phone: c.phone, email: c.email });
  return {
    name: String(c.name || '').trim().slice(0, 200), rubros: core.jobsOf(c).slice(0, 8).map((r) => ({ name: String(r.name || '').trim().slice(0, 80), role: String(r.role || '').trim().slice(0, 80) })), // un cargo sin empresa queda como rol solo
    methods, ...core.legacyFields(methods), closeness: Math.min(5, Math.max(1, +c.closeness || 2)), birthday: core.parseBirthday(c.birthday) || '',
    city: String(c.city || '').trim().slice(0, 80), country: String(c.country || '').trim().slice(0, 80), company: String(c.company || '').trim().slice(0, 120),
    notes: String(c.notes || '').slice(0, 4000), tags: (c.tags || []).map(String).slice(0, 20), metAt: /^\d{4}-\d{2}-\d{2}$/.test(String(c.metAt || '')) && String(c.metAt) <= today ? String(c.metAt) : today, canHelp: '', seeks: '', interests: '', source: 'import', // metAt roto o del futuro: hoy
    ...(c.starred ? { starred: true } : {}), // favorito en Google: sirve para ordenar a quién completar primero
    ...(c.importKey ? { importKey: String(c.importKey).slice(0, 80) } : {}), // si un lote se manda dos veces (se cortó la conexión), no se duplica
  };
}
// Al importar a alguien que ya está en tu red: se completa lo que le falta, sin pisar nada de lo que cargaste.
// Devuelve el data nuevo, o null si no suma nada.
function fillMissing(have, imp) {
  const out = { ...have }; let ch = false;
  const mine = core.methodsOf(have); const methods = core.mergeMethods(mine, core.methodsOf(imp));
  if (methods.length > mine.length) { out.methods = methods; Object.assign(out, core.legacyFields(methods)); ch = true; }
  if (!core.jobsOf(have).length && core.jobsOf(imp).length) { out.rubros = core.jobsOf(imp).slice(0, 8); ch = true; }
  for (const k of ['company', 'birthday']) if (!String(have[k] || '').trim() && String(imp[k] || '').trim()) { out[k] = imp[k]; ch = true; }
  if (!have.city && !have.country && (imp.city || imp.country)) { out.city = imp.city || ''; out.country = imp.country || ''; ch = true; }
  if (!String(have.notes || '').trim() && String(imp.notes || '').trim()) { out.notes = imp.notes; ch = true; }
  if (imp.metAt && (!have.metAt || imp.metAt < have.metAt)) { out.metAt = imp.metAt; ch = true; } // la conexión de LinkedIn es de antes: se conocen desde ahí
  if (imp.starred && !have.starred) { out.starred = true; ch = true; }
  const tags = (imp.tags || []).filter((t) => t && !(have.tags || []).includes(t)); if (tags.length) { out.tags = [...(have.tags || []), ...tags].slice(0, 30); ch = true; } // entra también a la lista de la importación ("linkedin")
  return ch ? out : null;
}

// Une dos contactos: `keep` gana en lo simple, se suman listas y textos distintos.
function mergeContactData(keep, drop) {
  const txt = (a, b) => { a = String(a || '').trim(); b = String(b || '').trim(); if (!b || core.norm(a).includes(core.norm(b))) return a; if (!a) return b; return a + ', ' + b; };
  const rubros = [...(keep.rubros || [])];
  core.jobsOf(drop).forEach((r) => { if (r.name ? !rubros.some((x) => x && core.norm(x.name) === core.norm(r.name)) : !rubros.some((x) => x && core.norm(x.role) === core.norm(r.role))) rubros.push(r); }); // un rol solo (sin rubro) también se suma
  const methods = core.mergeMethods(core.methodsOf(keep), core.methodsOf(drop));
  const tags = [...new Set([...(keep.tags || []), ...(drop.tags || [])])];
  const metAt = [keep.metAt, drop.metAt].filter(Boolean).sort()[0] || '';
  const notes = [keep.notes, drop.notes].map((x) => String(x || '').trim()).filter(Boolean);
  const out = {
    ...drop, ...keep,
    rubros, methods, ...core.legacyFields(methods), tags, metAt,
    closeness: Math.max(+keep.closeness || 0, +drop.closeness || 0) || 2,
    canHelp: txt(keep.canHelp, drop.canHelp), seeks: txt(keep.seeks, drop.seeks), interests: txt(keep.interests, drop.interests),
    notes: [...new Set(notes)].join('\n'),
    birthday: keep.birthday || drop.birthday || '', contactPref: keep.contactPref || drop.contactPref || '',
    company: keep.company || drop.company || '', pastCompanies: txt(txt(keep.pastCompanies, drop.pastCompanies), keep.company && drop.company && core.norm(keep.company) !== core.norm(drop.company) ? drop.company : ''),
    ...(keep.city || keep.country ? { city: keep.city || '', country: keep.country || '' } : { city: drop.city || '', country: drop.country || '' }), // el lugar va junto: ciudad y país del mismo
    cadence: keep.cadence || drop.cadence || null,
    introducedBy: keep.introducedBy || drop.introducedBy || null,
  };
  delete out.id; delete out.createdAt; delete out.updatedAt; delete out.ai;
  if (out.introducedBy === keep.id || out.introducedBy === drop.id) out.introducedBy = null;
  return out;
}

// Reescribe referencias de `from` a `to` en un item (devuelve el data nuevo o null si no cambia).
function remapRefs(kind, data, from, to) {
  const d = JSON.parse(JSON.stringify(data)); let ch = false;
  const fix = (o, k) => { if (o && +o[k] === from) { o[k] = to; ch = true; } };
  const fixArr = (o, k) => { if (o && Array.isArray(o[k]) && o[k].some((x) => +x === from)) { o[k] = [...new Set(o[k].map((x) => (+x === from ? to : +x)))]; ch = true; } };
  if (kind === 'relation' || kind === 'intro') { fix(d, 'a'); fix(d, 'b'); }
  if (kind === 'favor' || kind === 'task') fix(d, 'contactId');
  if (kind === 'interaction' || kind === 'inbox') fixArr(d, 'contactIds');
  if (kind === 'request') { fix(d, 'fromId'); fix(d, 'resolvedBy'); }
  if (kind === 'idea') { fix(d, 'fromId'); (d.needs || []).forEach((n) => fix(n, 'contactId')); }
  if (kind === 'trip') fixArr(d, 'seen');
  if (kind === 'gathering') ['attendees', 'met', 'followed'].forEach((k) => fixArr(d, k));
  if (kind === 'contact') fix(d, 'introducedBy');
  if (kind === 'ext') fix(d, 'via');
  return ch ? d : null;
}

// Restaurar un backup en otra base: cada item recibe un id nuevo; esto reescribe todas sus referencias.
function remapAll(kind, data, map) {
  const d = JSON.parse(JSON.stringify(data)); const m = (v) => (v == null || v === '' ? v : map.has(+v) ? map.get(+v) : null);
  const one = (o, k) => { if (o && o[k] != null && o[k] !== '') o[k] = m(o[k]); };
  const arr = (o, k) => { if (o && Array.isArray(o[k])) o[k] = [...new Set(o[k].map(m).filter((x) => x != null))]; };
  if (kind === 'relation' || kind === 'intro') { one(d, 'a'); one(d, 'b'); }
  if (kind === 'favor' || kind === 'task') one(d, 'contactId');
  if (kind === 'interaction' || kind === 'inbox') arr(d, 'contactIds');
  if (kind === 'request') { one(d, 'fromId'); one(d, 'resolvedBy'); }
  if (kind === 'idea') { one(d, 'fromId'); (d.needs || []).forEach((n) => one(n, 'contactId')); }
  if (kind === 'trip') arr(d, 'seen');
  if (kind === 'gathering') ['attendees', 'met', 'followed'].forEach((k) => arr(d, k));
  if (kind === 'contact') one(d, 'introducedBy');
  if (kind === 'ext') one(d, 'via');
  return d;
}
// Mail reenviado (Postmark, SendGrid, Mailgun, Cloudflare/genérico) → texto para la bandeja
function emailToText(b = {}) {
  const pick = (...ks) => ks.map((k) => b[k]).find((v) => v != null && String(v).trim() !== '');
  const from = pick('From', 'from', 'sender', 'Sender') || (b.FromFull && b.FromFull.Email) || '';
  const subject = pick('Subject', 'subject') || '';
  let body = pick('TextBody', 'StrippedTextReply', 'text', 'body-plain', 'stripped-text', 'plain') || '';
  if (!body) { const html = pick('HtmlBody', 'html', 'body-html') || ''; body = String(html).slice(0, 400000).replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&'); }
  const text = [from && `Mail de ${from}`, subject && `Asunto: ${subject}`, String(body).trim()].filter(Boolean).join('\n');
  return text.length > 15000 ? text.slice(0, 15000) + '…' : text;
}

// Quiénes aparecen en un mail (De, Para, CC) → [{name, email}] sin repetir. Acepta texto "Ana <a@b.com>, c@d.com"
// o las listas de Postmark (ToFull/CcFull) y Mailgun/SendGrid (to, cc, Cc).
function emailPeople(b = {}) {
  const out = []; const seen = new Set();
  const add = (name, email) => { email = String(email || '').trim().toLowerCase(); if (!/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(email) || seen.has(email)) return; seen.add(email); out.push({ name: String(name || '').replace(/^["']|["']$/g, '').trim(), email }); };
  const parse = (v) => { if (!v) return; if (typeof v === 'object' && !Array.isArray(v)) return add(v.Name || v.name, v.Email || v.email); if (Array.isArray(v)) return v.forEach((x) => (typeof x === 'object' ? add(x.Name || x.name, x.Email || x.email) : parse(x)));
    String(v).slice(0, 4000).split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).forEach((part) => { const m = part.match(/^\s*(.*?)\s*<([^>]+)>\s*$/); if (m) add(m[1], m[2]); else add('', part); }); };
  ['FromFull', 'From', 'from', 'sender', 'ToFull', 'To', 'to', 'CcFull', 'Cc', 'cc', 'CC'].forEach((k) => parse(b[k]));
  return out.slice(0, 30);
}
// Mail que mandaste vos con Red en copia oculta (CCO): no va a la bandeja, se anota solo como contacto con
// los destinatarios que son contactos. mine: tus direcciones. Devuelve {contactIds, subject} o null si no aplica
// (no lo mandaste vos, o no hay destinatarios que sean contactos: por ejemplo, un mail reenviado).
function bccLog(b = {}, mine = [], contacts = []) {
  const me = new Set(mine.map((x) => String(x).trim().toLowerCase()).filter(Boolean)); if (!me.size) return null;
  const from = emailPeople({ FromFull: b.FromFull, From: b.From, from: b.from, sender: b.sender })[0];
  if (!from || !me.has(from.email)) return null;
  const to = emailPeople({ ToFull: b.ToFull, To: b.To, to: b.to, CcFull: b.CcFull, Cc: b.Cc, cc: b.cc, CC: b.CC }).filter((p) => !me.has(p.email));
  const ids = [...new Set(to.map((p) => contacts.find((c) => core.emailsOf(c).includes(p.email))?.id).filter(Boolean))];
  if (!ids.length) return null;
  const subject = String(b.Subject || b.subject || '').trim().slice(0, 200);
  return { contactIds: ids, subject };
}
// Vista de los datos sin ciertos contactos (papelera, o privados para Claude): saca al contacto y limpia lo que lo menciona.
function hideContacts(by, ids) {
  const gone = ids instanceof Set ? ids : new Set([...ids].map(Number));
  if (!gone.size) return by;
  const g = (v) => v != null && v !== '' && gone.has(+v);
  const names = Object.fromEntries((by.contact || []).map((c) => [c.id, c.name]));
  const out = { ...by };
  out.contact = (by.contact || []).filter((c) => !gone.has(c.id)).map((c) => (g(c.introducedBy) ? { ...c, introducedBy: null } : c));
  out.relation = (by.relation || []).filter((r) => !g(r.a) && !g(r.b));
  out.intro = (by.intro || []).filter((r) => !g(r.a) && !g(r.b));
  out.favor = (by.favor || []).filter((f) => !g(f.contactId));
  const arr = (x) => (Array.isArray(x.contactIds) && x.contactIds.some(g) ? { ...x, contactIds: x.contactIds.filter((v) => !g(v)) } : x);
  out.interaction = (by.interaction || []).map(arr);
  out.inbox = (by.inbox || []).map(arr);
  out.task = (by.task || []).map((t) => (g(t.contactId) ? { ...t, contactId: null } : t));
  out.request = (by.request || []).map((r) => (g(r.fromId) || g(r.resolvedBy) ? { ...r, fromId: g(r.fromId) ? null : r.fromId, fromName: g(r.fromId) ? r.fromName || names[r.fromId] || 'Alguien' : r.fromName, resolvedBy: g(r.resolvedBy) ? null : r.resolvedBy } : r));
  const arrs = (x, ks) => (ks.some((k) => Array.isArray(x[k]) && x[k].some(g)) ? { ...x, ...Object.fromEntries(ks.filter((k) => Array.isArray(x[k])).map((k) => [k, x[k].filter((v) => !g(v))])) } : x);
  out.trip = (by.trip || []).map((t) => arrs(t, ['seen']));
  out.ext = (by.ext || []).filter((e) => !g(e.via)); // conocidos de un contacto oculto: se ocultan con él
  out.gathering = (by.gathering || []).map((e) => arrs(e, ['attendees', 'met', 'followed']));
  out.idea = (by.idea || []).map((i) => (g(i.fromId) || (i.needs || []).some((n) => g(n.contactId)) ? { ...i, fromId: g(i.fromId) ? null : i.fromId, needs: (i.needs || []).map((n) => (g(n.contactId) ? { ...n, contactId: null } : n)) } : i));
  return out;
}

// Qué contactos están en un evento del calendario (por mail, nombre exacto o nombre en el título)
function matchEventContacts(e, contacts) {
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const ids = new Set(); const title = norm(e.title);
  (e.attendees || []).forEach((a) => contacts.forEach((c) => { if ((a.email && core.emailsOf(c).includes(a.email)) || (a.name && norm(c.name) === norm(a.name))) ids.add(c.id); }));
  contacts.forEach((c) => { const fn = norm(c.name); if (fn.length > 4 && title.includes(fn)) ids.add(c.id); });
  return [...ids];
}

// ---------- cifrado de los datos personales en la base ----------
// Con DATA_KEY, estos campos se guardan cifrados (AES-256-GCM) dentro del JSON de cada fila: quien se lleve la base o
// un backup de Postgres sin la clave no lee teléfonos, mails, notas, lo que se habló ni los backups internos.
// Cada campo se cifra por separado para que los `data || parche` de SQL sigan funcionando. El nombre, el rubro y la
// ciudad quedan en claro: de ahí salen la búsqueda y los cruces.
const crypto = require('crypto');
const SEAL_PREFIX = 'red:enc:v1:';
const SEAL_KEYS = ['methods', 'phone', 'email', 'notes', 'summary', 'text', 'data'];
// La red de agentes guarda cosas igual de sensibles con otros nombres: qué buscó cada uno, quién encajó y a quién se
// presentó, los nombres de un recibo, y las claves con las que se firma. Esas se cifran según el tipo de registro (el
// mismo nombre de campo, en otro tipo, puede ser algo que la app busca por SQL). Lo que queda en claro es lo que se
// busca por SQL: quién pidió, a quién, cuándo y en qué estado.
const SEAL_BY_KIND = { quest: ['need', 'behalf', 'offers', 'remotes', 'seeker', 'shown', 'salt'], questlog: ['tokens'], receipt: ['payload', 'scred'], cred: ['payload'], fedlink: ['out', 'code'] };
// Opciones que son un secreto: las claves de la instalación y de cada agente, y el secreto del silencio al azar
const SECRET_SETTINGS = ['actSecret', 'proSecret', 'receiptKey', 'fedKeys', 'agentKey', 'vapid', 'optoutKey'];
const SEAL_KINDS = new Set([...Object.keys(SEAL_BY_KIND), 'setting']);
const tokenHash = (t) => crypto.createHash('sha256').update('optin|' + String(t)).digest('hex');
const isSealed = (v) => typeof v === 'string' && v.startsWith(SEAL_PREFIX);
const isPlainObject = (v) => !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
function makeSealer(secret) {
  const on = !!String(secret || '').trim();
  if (!on) return { on, isSealed, seal: (v) => v, open: (v) => v, sealData: (d) => d, sealOptin: (e) => e, openDeep: (v) => v };
  const key = crypto.scryptSync(String(secret).trim(), 'red-data-v1', 32);
  const seal = (v) => {
    if (v == null || v === '' || isSealed(v)) return v;
    const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([c.update(JSON.stringify(v), 'utf8'), c.final()]);
    return SEAL_PREFIX + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
  };
  // Si no se puede abrir (otra clave, o un texto que solo se parece), devuelve lo que había
  const open = (s) => {
    if (!isSealed(s)) return s;
    try {
      const b = Buffer.from(s.slice(SEAL_PREFIX.length), 'base64'); const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
      d.setAuthTag(b.subarray(12, 28));
      return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
    } catch (_) { return s; }
  };
  // El link con el que alguien contesta una presentación (/si/…) es una llave: con él se dice que sí o que no. En la base
  // queda su huella (th), para encontrarlo, y el link cifrado, para volver a mostrárselo a quien presenta.
  // El motivo que lee quien abre el link (en la red de agentes, lo que se buscó) va cifrado también.
  const sealOptin = (e) => {
    if (!isPlainObject(e)) return e; const clear = (k) => typeof e[k] === 'string' && e[k] && !isSealed(e[k]); const tok = clear('token'); const text = ['why', 'note'].filter(clear); // note: lo que escribió la persona al contestar
    return tok || text.length ? { ...e, ...(tok ? { th: tokenHash(e.token), token: seal(e.token) } : {}), ...Object.fromEntries(text.map((k) => [k, seal(e[k])])) } : e;
  };
  // Los campos sensibles de un objeto que va a la base. Devuelve el mismo objeto si no hay nada para cifrar.
  // kind: el tipo de registro, si se sabe (suma los campos de SEAL_BY_KIND y las opciones secretas).
  const sealData = (d, kind) => {
    if (!isPlainObject(d)) return d; let out = d; const put = (k, v) => { if (out === d) out = { ...d }; out[k] = v; };
    for (const k of SEAL_BY_KIND[kind] ? [...SEAL_KEYS, ...SEAL_BY_KIND[kind]] : SEAL_KEYS) { const v = d[k]; if (v == null || v === '' || isSealed(v)) continue; put(k, seal(v)); }
    if (kind === 'setting' && SECRET_SETTINGS.includes(d.key) && d.value != null && d.value !== '' && !isSealed(d.value)) put('value', seal(d.value));
    if (isPlainObject(d.optin)) { let op = d.optin; for (const s of ['a', 'b']) { const e = sealOptin(op[s]); if (e !== op[s]) { if (op === d.optin) op = { ...op }; op[s] = e; } } if (op !== d.optin) put('optin', op); }
    return out;
  };
  // Lo que vuelve de la base: abre cualquier valor cifrado, esté donde esté
  const openDeep = (v) => {
    if (typeof v === 'string') return isSealed(v) ? open(v) : v;
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) { const x = v[i]; if (typeof x === 'string' ? isSealed(x) : x && typeof x === 'object') v[i] = openDeep(x); } return v; }
    if (isPlainObject(v)) { for (const k in v) { const x = v[k]; if (typeof x === 'string' ? isSealed(x) : x && typeof x === 'object') v[k] = openDeep(x); } }
    return v;
  };
  return { on, isSealed, seal, open, sealData, sealOptin, openDeep };
}

// ---------- Reclamá tu ficha: lo que cada persona cuenta de sí misma ----------
// La persona escribe qué ofrece, qué busca y qué le interesa desde su link (/ficha/…). Eso pisa lo que tenía anotado
// quien la agendó, pero lo anterior queda en self.prev para volver atrás. "Ahora busca" se aplica aunque venga vacío:
// dejarlo en blanco es decir "no busco nada"; lo demás solo si escribió algo.
// contactPref: por dónde prefiere que le escriban ("WhatsApp", "mail, después de las 18"), para cuando la presentan
const SELF_FIELDS = ['canHelp', 'seeks', 'interests', 'city', 'country', 'company', 'role', 'contactPref'];
const SELF_MAX = { canHelp: 300, seeks: 300, interests: 300, city: 80, country: 80, company: 120, role: 120, contactPref: 80 };
function cleanSelf(b) {
  const out = {}; for (const k of SELF_FIELDS) out[k] = String((b && b[k]) || '').replace(/\s+/g, ' ').trim().slice(0, SELF_MAX[k]);
  out.noOffer = !!(b && b.noOffer); return out;
}
// "A qué se dedica" vive en el primer rubro: su rol, o su nombre si no tiene rol
const roleOf = (d) => { const r = ((d && d.rubros) || [])[0]; return r ? String(r.role || r.name || '') : ''; };
const selfValue = (d, k) => (k === 'role' ? roleOf(d) : String((d && d[k]) || ''));
// Devuelve los datos nuevos del contacto, o null si no hay nada que cambiar (lo apagó quien lo agendó, o ya tiene esto o algo más nuevo).
// event(changed): texto de la novedad para la ficha (o '' para no sumar ninguna)
function applySelf(data, profile, at, event) {
  if (!data || data.selfOff || data.deletedAt) return null;
  if (data.self && String(data.self.at || '') >= String(at)) return null;
  // lo que tenía anotado quien la agendó, para volver atrás (lo que todavía no estaba guardado se guarda ahora)
  const prev = { ...(data.self ? data.self.prev || {} : {}) };
  const out = { ...data }; const changed = [];
  for (const k of SELF_FIELDS) {
    const v = profile[k] || ''; if (!v && k !== 'seeks') continue;
    if (k === 'role') {
      if (!('rubros' in prev)) prev.rubros = JSON.parse(JSON.stringify(data.rubros || []));
      if (core.norm(roleOf(out)) !== core.norm(v)) changed.push(k);
      const rs = (out.rubros || []).map((r) => ({ ...r }));
      if (rs.length) rs[0] = rs[0].name ? { ...rs[0], role: v } : { ...rs[0], name: v }; else rs.push({ name: v, role: '' });
      out.rubros = rs; continue;
    }
    if (!(k in prev)) prev[k] = data[k] || '';
    if (core.norm(out[k] || '') !== core.norm(v)) changed.push(k);
    out[k] = v;
  }
  const day = String(at).slice(0, 10);
  out.seeksAt = day; out.reviewedAt = day; // lo dijo la persona: está al día
  if (profile.noOffer && !out.noOffer) { out.noOffer = true; out.noOfferBy = 'pedido propio'; changed.push('noOffer'); }
  if (!profile.noOffer && out.noOffer && out.noOfferBy === 'pedido propio' && data.self?.noOffer) { delete out.noOffer; delete out.noOfferBy; }
  delete out.selfPending; // lo que llegó por otro lado queda superado por esto
  out.self = { ...Object.fromEntries(SELF_FIELDS.map((k) => [k, profile[k] || ''])), noOffer: !!profile.noOffer, at, prev };
  const text = event ? event(changed) : '';
  if (text) out.events = [...(data.events || []), { text, date: day, at: day, src: 'self' }];
  return out;
}
// Deja la ficha como la tenía quien la agendó. Lo de "no me propongan" se respeta igual: borrar el perfil no es pedir que lo ofrezcan.
// Solo se devuelve lo que se había guardado: un campo que la persona nunca tocó queda como está.
function forgetSelf(data) {
  if (!data || !data.self) return null;
  const out = { ...data }; const prev = data.self.prev || {};
  for (const k of SELF_FIELDS) if (k !== 'role' && k in prev) out[k] = prev[k] || '';
  if ('rubros' in prev) out.rubros = prev.rubros;
  delete out.self; return out;
}
// ¿Lo que cuenta la persona dice algo distinto de lo que ya tiene la ficha? (para no proponer un cambio que no cambia nada)
const selfDiffers = (data, profile) => SELF_FIELDS.some((k) => (profile[k] || (k === 'seeks' && selfValue(data, k)) ? core.norm(selfValue(data, k)) !== core.norm(profile[k] || '') : false));

// Un mensaje tuyo como ejemplo de estilo para Claude: sin links, mails, teléfonos ni los nombres de las personas
// (names: los de quienes recibieron o se mencionan). Queda [nombre], [link], [mail], [teléfono].
function styleScrub(text, names) {
  let s = String(text || '').replace(/\r/g, '').slice(0, 1500);
  s = s.replace(/https?:\/\/\S+|\bwww\.\S+/gi, '[link]').replace(/\S+@\S+\.\S+/g, '[mail]').replace(/\+?\d[\d\s().-]{6,}\d/g, '[teléfono]');
  // el nombre entero y cada palabra suya de 3 letras o más (sin la puntuación de alrededor), de la más larga a la más corta
  const words = (full) => full.split(/\s+/).map((w) => w.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')).filter((w) => w.length >= 3);
  const parts = [...new Set(names.flatMap((n) => { const full = String(n || '').trim(); return full ? [full, ...words(full)] : []; }))].sort((x, y) => y.length - x.length);
  for (const p of parts) s = s.replace(new RegExp(`(^|[^\\p{L}])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'giu'), '$1[nombre]');
  return s.replace(/(\[nombre\])(\s+\[nombre\])+/g, '$1').trim().slice(0, 600);
}
// ---------- ¿vuelven? ----------
// En qué semana de vida de la cuenta cae un momento: 0 es el día en que se creó; 1, los días 1 a 7; 4, los días 22 a 28.
// De cada cuenta se guarda en qué semanas entró (seenWeeks) y desde cuándo se lleva esa cuenta (seenSince).
const DAY_MS = 864e5;
function weekOf(createdAt, at = Date.now()) {
  const days = Math.floor((new Date(at).getTime() - new Date(createdAt).getTime()) / DAY_MS);
  return !(days >= 1) ? 0 : Math.floor((days - 1) / 7) + 1;
}
// ¿Entró en su semana k? true, false, o null si no se sabe (todavía no terminó, o es de antes de llevar la cuenta).
// lastSeen es la última vez que entró: después de esa fecha seguro no entró; antes, solo se sabe lo que quedó anotado.
function cameBack(u, k, now = Date.now()) {
  const c = new Date(u.createdAt).getTime(); if (!Number.isFinite(c)) return null;
  const a = c + (7 * (k - 1) + 1) * DAY_MS, b = c + (7 * k + 1) * DAY_MS;
  if (now < b) return null;
  if ((u.seenWeeks || []).includes(k)) return true;
  const last = u.lastSeen ? Date.parse(u.lastSeen) : NaN;
  if (!Number.isFinite(last) || last < a) return false;
  if (last < b) return true;
  const since = u.seenSince ? Date.parse(u.seenSince) : NaN;
  return Number.isFinite(since) && since <= a ? false : null;
}
// Las cuentas de quien administra: cuántos entraron en los últimos 7 y 30 días y cuántos volvieron en su semana 1 y 4.
function retention(users, now = Date.now()) {
  const ago = (u) => (u.lastSeen ? (now - Date.parse(u.lastSeen)) / DAY_MS : Infinity);
  const week = (k) => { const r = users.map((u) => cameBack(u, k, now)); return { yes: r.filter((x) => x === true).length, of: r.filter((x) => x !== null).length }; };
  return { users: users.length, active7: users.filter((u) => ago(u) <= 7).length, active30: users.filter((u) => ago(u) <= 30).length, never: users.filter((u) => !u.lastSeen).length, w1: week(1), w4: week(4) };
}

// ---------- un toque desde el aviso o el mail ----------
// Un link firmado por el servidor: dice de quién es (u), qué hace (k), sobre qué (i) y hasta cuándo sirve. No guarda
// nada: si alguien lo cambia, la firma no da. Lo usan los botones de los avisos y el link para dejar de recibir mails.
const actMac = (secret, body) => require('crypto').createHmac('sha256', 'act|' + secret).update(body).digest('base64url').slice(0, 22);
function signAct(secret, { u, k, i }, now = Date.now(), ttl = 14 * DAY_MS) {
  const body = [+u || 0, String(k), +i || 0, Math.floor((now + ttl) / 1000).toString(36)].join('.');
  return Buffer.from(body).toString('base64url') + '.' + actMac(secret, body);
}
function readAct(secret, token, now = Date.now()) {
  const m = /^([A-Za-z0-9_-]{8,80})\.([A-Za-z0-9_-]{22})$/.exec(String(token || '')); if (!m) return null;
  const body = Buffer.from(m[1], 'base64url').toString('utf8'); const mac = actMac(secret, body);
  if (!require('crypto').timingSafeEqual(Buffer.from(mac), Buffer.from(m[2]))) return null;
  const [u, k, i, exp] = body.split('.');
  if (!/^\d+$/.test(u) || !/^[a-z]{2,12}$/.test(k || '') || !/^\d+$/.test(i || '') || !(parseInt(exp, 36) * 1000 > now)) return null;
  return { u: +u, k, i: +i };
}
// De a uno por clave también entre procesos: un candado de Postgres (pg_advisory_lock) tomado en una conexión propia y
// soltado al terminar. lockPool es un Pool aparte, así el trabajo que corre con el candado puesto usa las conexiones de
// siempre y no se queda esperando una que tiene tomada un candado. Si la conexión se corta, Postgres suelta el candado.
function makeLock(lockPool) {
  const keyOf = (k) => { const h = require('crypto').createHash('sha256').update('red-lock|' + k).digest(); return [h.readInt32BE(0), h.readInt32BE(4)]; };
  const hold = async (key, fn, tryOnly) => {
    const c = await lockPool.connect(); const [a, b] = keyOf(key); let held = false, broke = null;
    try {
      if (tryOnly) { held = (await c.query('SELECT pg_try_advisory_lock($1, $2) AS ok', [a, b])).rows[0].ok === true; if (!held) return { skipped: true }; }
      else { await c.query('SELECT pg_advisory_lock($1, $2)', [a, b]); held = true; }
      return tryOnly ? { value: await fn() } : await fn();
    } finally {
      if (held) await c.query('SELECT pg_advisory_unlock($1, $2)', [a, b]).catch((e) => { broke = e; }); // sin soltar: la conexión se descarta y el candado se va con ella
      c.release(broke || undefined);
    }
  };
  const lock = (key, fn) => hold(key, fn, false);
  lock.try = (key, fn) => hold(key, fn, true); // si otro proceso lo tiene, no espera: → { skipped: true }
  return lock;
}
// ---------- conexiones MCP (Administración) ----------
// El nombre con que se presenta la app al conectarse (clientInfo de initialize), corto y legible
const MCP_CLIENTS = { 'claude-ai': 'Claude', 'claude-code': 'Claude Code', 'claude-desktop': 'Claude (escritorio)', cursor: 'Cursor', 'cursor-vscode': 'Cursor', 'visual studio code': 'VS Code', vscode: 'VS Code', 'mcp-inspector': 'MCP Inspector', 'inspector-client': 'MCP Inspector' };
function mcpClientLabel(info) {
  const name = String((info && (info.title || info.name)) || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60); if (!name) return '';
  return MCP_CLIENTS[String(info.name || '').trim().toLowerCase()] || name;
}
// people: [{ id, name, owner?, connections: [{ lastUsed, calls, client, createdAt }] }] → cuántos y quiénes están conectados
function mcpSummary(people, now = Date.now()) {
  const within = (iso, days) => !!iso && now - Date.parse(iso) < days * 864e5;
  const rows = people.filter((p) => p.connections && p.connections.length).map((p) => {
    const last = p.connections.map((c) => c.lastUsed).filter(Boolean).sort().pop() || null;
    return { id: p.id, name: p.name || '', email: p.email || '', owner: !!p.owner, tokens: p.connections.length, lastUsed: last, calls: p.connections.reduce((a, c) => a + (+c.calls || 0), 0),
      clients: [...new Set(p.connections.map((c) => c.client).filter(Boolean))], since: p.connections.map((c) => c.createdAt).filter(Boolean).map((d) => new Date(d).toISOString()).sort()[0] || null };
  }).sort((a, b) => String(b.lastUsed || '').localeCompare(String(a.lastUsed || '')) || a.name.localeCompare(b.name));
  return { people: people.length, connected: rows.length, active7: rows.filter((r) => within(r.lastUsed, 7)).length, active30: rows.filter((r) => within(r.lastUsed, 30)).length, calls: rows.reduce((a, r) => a + r.calls, 0), rows };
}

module.exports = { mcpClientLabel, mcpSummary, weekOf, cameBack, retention, signAct, readAct, makeLock, cleanImported, fillMissing, styleScrub, SELF_FIELDS, cleanSelf, applySelf, forgetSelf, selfValue, selfDiffers, makeSealer, isPlainObject, SEAL_KEYS, SEAL_BY_KIND, SECRET_SETTINGS, SEAL_KINDS, tokenHash, emailPeople, bccLog, hideContacts, matchEventContacts, remapAll, emailToText, APP_TZ, tzParts, tzOffsetMs, localDate, localClock, parseIcsDate, parseIcs, mergeContactData, remapRefs, core };
