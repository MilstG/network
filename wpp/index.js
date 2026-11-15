// Warm Path Protocol: the signed formats, with no dependency beyond Node's crypto.
// This is what another implementation needs to speak the protocol: keys, signed requests between installations,
// signed asks, receipts and their countersignatures, credentials and their presentations.
// The reference installation (agents.js) uses this same file. See docs/agent-intro-protocol.md.
'use strict';
const crypto = require('crypto');
// ---------- recibos de presentación ----------
// Cuando quien buscó dice que una presentación dio fruto, la instalación firma un recibo: quién buscó, quién lo
// conectó (y por quién pasó), a quién conoció, de qué tema y cuándo. Lo tienen solo quienes participaron; no hay
// directorio ni montos. Cualquiera con el recibo puede comprobar la firma con la clave pública de la instalación.
const RECEIPT_TYPE = 'red.intro-receipt';
// Lo que firma una instalación: el recibo (con nombres, para quienes participaron), la credencial (el mismo hecho sin
// nombres, para mostrar) y la referencia (alguien responde por otro, a pedido de esa persona).
const CRED_TYPE = 'red.intro-credential', VOUCH_TYPE = 'red.vouch'; const SIGNED_TYPES = [RECEIPT_TYPE, CRED_TYPE, VOUCH_TYPE];
const canonical = (o) => JSON.stringify(Object.keys(o).sort().reduce((a, k) => ((a[k] = o[k]), a), {}));
function signReceipt(privPem, payload) {
  const body = canonical(payload);
  return Buffer.from(body).toString('base64url') + '.' + crypto.sign(null, Buffer.from(body), crypto.createPrivateKey(privPem)).toString('base64url');
}
// → el contenido si la firma es de esa clave, o null
function verifyReceipt(pubPem, text) {
  const m = /^([A-Za-z0-9_-]{20,6000})\.([A-Za-z0-9_-]{60,120})$/.exec(String(text || '').trim()); if (!m) return null;
  try {
    const body = Buffer.from(m[1], 'base64url');
    if (!crypto.verify(null, body, crypto.createPublicKey(pubPem), Buffer.from(m[2], 'base64url'))) return null;
    const p = JSON.parse(body.toString('utf8')); return p && SIGNED_TYPES.includes(p.type) ? p : null;
  } catch (_) { return null; }
}
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const rawPub = (pem) => crypto.createPublicKey(pem).export({ type: 'spki', format: 'der' }).subarray(-32); // los 32 bytes de una clave Ed25519
const pemOfRaw = (raw) => crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(raw, 'base64url')]), format: 'der', type: 'spki' });
const keyId = (raw) => b64u(crypto.createHash('sha256').update(Buffer.from(raw, 'base64url')).digest()).slice(0, 22); // huella corta de una clave
const deep = (v) => (Array.isArray(v) ? v.map(deep) : v && typeof v === 'object' ? Object.keys(v).sort().reduce((a, k) => ((a[k] = deep(v[k])), a), {}) : v);
const signCard = (privPem, card) => ({ ...card, sig: b64u(crypto.sign(null, Buffer.from(JSON.stringify(deep(card))), crypto.createPrivateKey(privPem))) });
function verifyCard(pubPem, card) {
  try { const { sig, ...rest } = card || {}; return typeof sig === 'string' && crypto.verify(null, Buffer.from(JSON.stringify(deep(rest))), crypto.createPublicKey(pubPem), Buffer.from(sig, 'base64url')); } catch (_) { return false; }
}
// ---------- pedidos firmados entre instalaciones (HTTP Message Signatures, RFC 9421, con Ed25519) ----------
// Cada instalación tiene una clave para firmar lo que le manda a otra. Se firma el método, la dirección completa, a qué
// vínculo va (wpp-link: el nombre que le puso quien recibe) y, si hay cuerpo, su huella (Content-Digest, RFC 9530).
// Así el secreto no viaja en cada pedido, un pedido no se puede cambiar por el camino ni volver a mandar más tarde, y
// la clave se puede renovar. Los componentes van siempre en este orden.
const SIG_WINDOW_S = 300; const SIG_COMPS = ['@method', '@target-uri', 'wpp-link', 'content-digest'];
const digestOf = (body) => 'sha-256=:' + crypto.createHash('sha256').update(body || '').digest('base64') + ':';
const sigBase = (vals, comps, params) => comps.map((c) => `"${c}": ${vals[c]}`).join('\n') + `\n"@signature-params": ${params}`;
// key: { kid, priv }; link: el nombre del vínculo del otro lado → las cabeceras que se suman al pedido
function signRequest(key, { method, url, body, link }, now = Date.now()) {
  const vals = { '@method': String(method).toUpperCase(), '@target-uri': url, 'wpp-link': link }; const comps = ['@method', '@target-uri', 'wpp-link']; const headers = { 'wpp-link': link };
  if (body != null && body !== '') { vals['content-digest'] = digestOf(body); comps.push('content-digest'); headers['content-digest'] = vals['content-digest']; }
  const params = `(${comps.map((c) => `"${c}"`).join(' ')});created=${Math.floor(now / 1000)};nonce="${b64u(crypto.randomBytes(12))}";keyid="${key.kid}";alg="ed25519"`; // nonce: dos pedidos iguales en el mismo segundo no dan la misma firma
  return { ...headers, 'signature-input': 'sig1=' + params, signature: 'sig1=:' + crypto.sign(null, Buffer.from(sigBase(vals, comps, params)), crypto.createPrivateKey(key.priv)).toString('base64') + ':' };
}
// pubRaw: la clave del otro lado; urls: las formas en que esta instalación se conoce a sí misma (detrás de un proxy puede
// haber más de una); body: los bytes que llegaron. → { keyid, created, sig } si la firma vale y es reciente; si no, null.
function verifyRequest(pubRaw, { method, urls, body, headers }, now = Date.now()) {
  try {
    const m = /^sig1=(\(([^)]{1,200})\);created=(\d{1,12});nonce="[A-Za-z0-9_-]{8,64}";keyid="([A-Za-z0-9_-]{1,64})";alg="ed25519")$/.exec(String((headers || {})['signature-input'] || '')); const sg = /^sig1=:([A-Za-z0-9+/]{86}==):$/.exec(String((headers || {}).signature || ''));
    if (!m || !sg) return null;
    const comps = m[2].split(' ').map((c) => c.replace(/^"|"$/g, '')); const has = !!(body && body.length);
    // lo que tiene que estar firmado sí o sí; y nada que no se conozca
    if (new Set(comps).size !== comps.length || comps.some((c) => !SIG_COMPS.includes(c)) || !['@method', '@target-uri', 'wpp-link'].every((c) => comps.includes(c)) || comps.includes('content-digest') !== has) return null;
    if (Math.abs(now / 1000 - +m[3]) > SIG_WINDOW_S) return null;
    if (has && String(headers['content-digest'] || '') !== digestOf(body)) return null;
    const pub = pemOfRaw(pubRaw); const sig = Buffer.from(sg[1], 'base64');
    for (const url of urls || []) { const vals = { '@method': String(method).toUpperCase(), '@target-uri': url, 'wpp-link': String(headers['wpp-link'] || ''), 'content-digest': String(headers['content-digest'] || '') }; if (crypto.verify(null, Buffer.from(sigBase(vals, comps, m[1])), pub, sig)) return { keyid: m[4], created: +m[3], sig: sg[1] }; }
    return null;
  } catch (_) { return null; }
}
const RAW_KEY = /^[A-Za-z0-9_-]{43}$/, HANDLE = /^[A-Za-z0-9_-]{16,64}$/; // una clave Ed25519 (32 bytes) y el nombre de un vínculo
// Qué sabe hacer otra instalación, según su tarjeta (/.well-known/wpp.json): lo que lista en `features` o, para lo que
// es anterior a que las listara, la versión que dice hablar.
const SINCE = { close: '0.4', unlink: '0.4', 'reason-codes': '0.4', idempotency: '0.4', withdraw: '0.5', confirm: '0.5' };
const verNum = (v) => { const [a, b] = String(v || '').split('.').map((x) => parseInt(x, 10) || 0); return a * 1000 + b; };
const supportsIn = (card, f) => !!card && ((Array.isArray(card.features) && card.features.includes(f)) || (!!SINCE[f] && Array.isArray(card.wpp) && card.wpp.some((v) => verNum(v) >= verNum(SINCE[f]))));
const FEATURES = ['receipts', 'credentials', 'doors', 'brief', 'standing', 'reason-codes', 'idempotency', 'close', 'unlink', 'withdraw', 'confirm', 'signatures', 'rotate', 'countersigned-receipts', 'signed-asks', 'remote-receipts', 'target-keys', 'communities', 'late-name'];
// ---------- recibos con contrafirma ----------
// El recibo lo firma la instalación. Además lo firman quien buscó (con la clave de su agente) y la persona presentada
// (con una clave que existe solo para esa presentación, así no dice quién es): cada uno firma "este recibo, mi papel,
// dio fruto". Las contrafirmas van pegadas al recibo: recibo;s=clave.firma;t=clave.firma. El recibo dice de antemano
// la huella de cada clave (seekerKey, targetKey), así nadie puede contrafirmar con otra.
// Desde 0.7 la persona presentada puede tener además una clave propia, creada en su navegador al decir que sí
// (targetOwnKey): esa no la tiene la instalación. Su contrafirma vale con cualquiera de las dos, y se dice con cuál.
const csMsg = (text, role) => Buffer.from(['wpp-countersign', text, role, 'fruit'].join('|'));
const countersign = (key, text, role) => key.pub + '.' + b64u(crypto.sign(null, csMsg(text, role), crypto.createPrivateKey(key.priv)));
const withCountersigs = (text, cs) => text + (cs && cs.s ? ';s=' + cs.s : '') + (cs && cs.t ? ';t=' + cs.t : '');
function splitReceipt(full) {
  const [text, ...rest] = String(full || '').trim().split(';'); const out = { text };
  rest.forEach((x) => { const m = /^([st])=([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{86})$/.exec(x); if (m && !out[m[1]]) out[m[1]] = { pub: m[2], sig: m[3] }; });
  return out;
}
// payload: el recibo ya comprobado → quién lo contrafirmó de verdad (null si es un recibo de antes, sin huellas)
function countersigned(payload, full) {
  if (!payload || payload.type !== RECEIPT_TYPE || !(payload.seekerKey || payload.targetKey || payload.targetOwnKey)) return null;
  const p = splitReceipt(full); const ok = (c, role, fp) => { try { return !!c && !!fp && keyId(c.pub) === fp && crypto.verify(null, csMsg(p.text, role), pemOfRaw(c.pub), Buffer.from(c.sig, 'base64url')); } catch (_) { return false; } };
  const own = ok(p.t, 'target', payload.targetOwnKey);
  return { seeker: ok(p.s, 'seeker', payload.seekerKey), target: own || ok(p.t, 'target', payload.targetKey), ...(payload.targetOwnKey ? { targetOwn: own } : {}) };
}
// ---------- el pedido firmado por quien busca ----------
// Quien busca firma su pedido con la clave de su agente: qué pide, con qué nombre, para qué instalación (aud) y cuándo.
// Así quien lo pasa a otra red no puede cambiarle el nombre ni el pedido, ni hacerlo pasar por un pedido directo: si
// `aud` no es quien lo recibe, llegó pasado por alguien y no se pasa más lejos. La clave queda anotada en el pedido:
// con ella se sabe después de quién es la contrafirma del recibo.
const ASK_SIG_S = 300;
const normNeed = (s) => String(s || '').trim().replace(/\s+/g, ' ').slice(0, 300);
// El nombre puede no viajar con el pedido: en su lugar va una huella (nameHash, de un valor al azar y el nombre), y el
// nombre llega recién cuando quien busca elige ese camino. Así una red que no tiene a nadie no se entera de quién pidió,
// y quien sí tiene comprueba que el nombre que llega después es el que se firmó.
const nameHashOf = (salt, name) => b64u(crypto.createHash('sha256').update(String(salt) + '|' + oneLine(name, 80)).digest());
const SALT = /^[A-Za-z0-9_-]{16,64}$/;
// reveal: { name, salt } → el nombre, si es el que firmó quien busca; si no, ''
const revealedName = (seeker, reveal) => { const r = reveal && typeof reveal === 'object' ? reveal : {}; const name = typeof r.name === 'string' ? oneLine(r.name, 80) : ''; return seeker && seeker.nameHash && name && name === r.name && SALT.test(String(r.salt || '')) && nameHashOf(r.salt, name) === seeker.nameHash ? name : ''; };
const askMsg = (s, need) => Buffer.from('wpp-ask\n' + canonical({ aud: s.aud, created: s.created, ...(s.nameHash ? { nameHash: s.nameHash } : { name: s.name }), need: normNeed(need), nonce: s.nonce }));
// salt: si viene, el nombre no viaja (va su huella)
function signAsk(agent, { need, name, aud, salt }, now = Date.now()) {
  const s = { key: agent.pub, ...(salt ? { nameHash: nameHashOf(salt, name) } : { name: oneLine(name, 80) }), aud: normAud(aud), nonce: b64u(crypto.randomBytes(12)), created: Math.floor(now / 1000) };
  return { ...s, sig: b64u(crypto.sign(null, askMsg(s, need), crypto.createPrivateKey(agent.priv))) };
}
// La clave con la que alguien firma sus pedidos para UNA instalación: sale de la clave de su agente y de esa dirección.
// Es siempre la misma para esa instalación (ahí valen sus recibos y credenciales) y distinta para cada otra, así dos
// instalaciones no pueden saber, comparando claves, que les pidió la misma persona.
function derivedKey(agent, aud) {
  const seed = crypto.createHmac('sha256', String(agent.priv)).update('wpp-seeker|' + normAud(aud)).digest();
  const priv = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  return { pub: b64u(rawPub(crypto.createPublicKey(priv).export({ type: 'spki', format: 'pem' }))), priv: priv.export({ type: 'pkcs8', format: 'pem' }) };
}
// → lo firmado ({ key, name | nameHash, aud, nonce, created, sig }) si la firma vale y es reciente; si no, null
function verifyAsk(s, need, now = Date.now()) {
  try {
    if (!s || typeof s !== 'object' || !RAW_KEY.test(String(s.key || ''))) return null;
    const hidden = s.nameHash != null; // el nombre o su huella: una de las dos, nunca las dos
    if (hidden ? s.name != null || !RAW_KEY.test(String(s.nameHash)) : typeof s.name !== 'string' || !s.name || s.name !== oneLine(s.name, 80)) return null;
    if (typeof s.aud !== 'string' || !s.aud || s.aud.length > 200 || s.aud !== normAud(s.aud) || !/^[A-Za-z0-9_-]{8,64}$/.test(String(s.nonce || '')) || !/^[A-Za-z0-9_-]{86}$/.test(String(s.sig || ''))) return null;
    if (!Number.isInteger(s.created) || Math.abs(now / 1000 - s.created) > ASK_SIG_S) return null;
    if (!crypto.verify(null, askMsg(s, need), pemOfRaw(s.key), Buffer.from(s.sig, 'base64url'))) return null;
    return { key: s.key, ...(hidden ? { nameHash: s.nameHash } : { name: s.name }), aud: s.aud, nonce: s.nonce, created: s.created, sig: s.sig };
  } catch (_) { return null; }
}
const newKeyPair = () => { const k = crypto.generateKeyPairSync('ed25519'); return { pub: b64u(rawPub(k.publicKey.export({ type: 'spki', format: 'pem' }))), priv: k.privateKey.export({ type: 'pkcs8', format: 'pem' }) }; };
const monthsAgo = (month, now = Date.now()) => { const [y, m] = String(month || '').split('-').map(Number); const d = new Date(now); return y && m ? (d.getUTCFullYear() - y) * 12 + (d.getUTCMonth() + 1 - m) : Infinity; };
const credFresh = (p, now = Date.now()) => { const a = monthsAgo(p && p.month, now); return a >= -1 && a <= CRED_MONTHS; };
// agent: { pub, priv } del dueño; aud: para quién es (el nodo o la dirección de la otra instalación)
function present(agent, cred, aud, now = Date.now()) {
  const exp = Math.floor((now + PRESENT_MS) / 1000).toString(36);
  return [cred, agent.pub, exp, b64u(crypto.sign(null, Buffer.from([cred, aud, exp].join('|')), crypto.createPrivateKey(agent.priv)))].join('~');
}
// → el contenido de la credencial si la firmó esa instalación, es de quien la muestra, es para mí y no venció; o null
function checkPresentation(issuerPem, text, aud, now = Date.now()) {
  const parts = String(text || '').split('~'); if (parts.length !== 4) return null; const [cred, pub, exp, sig] = parts;
  const p = verifyReceipt(issuerPem, cred); if (!p || p.type !== CRED_TYPE || !credFresh(p, now)) return null;
  try {
    if (keyId(pub) !== p.holder || !(parseInt(exp, 36) * 1000 > now)) return null;
    return crypto.verify(null, Buffer.from([cred, aud, exp].join('|')), pemOfRaw(pub), Buffer.from(sig, 'base64url')) ? p : null;
  } catch (_) { return null; }
}
const normAud = (u) => String(u || '').trim().toLowerCase().replace(/\/+$/, '');
const oneLine = (v, max) => String(v || '').trim().replace(/\s+/g, ' ').slice(0, max);
const WPP_VERSION = '0.7';
const CRED_MONTHS = 24, PRESENT_MS = 3600e3;

module.exports = { RECEIPT_TYPE, CRED_TYPE, VOUCH_TYPE, SIGNED_TYPES, canonical, signReceipt, verifyReceipt, b64u, rawPub, pemOfRaw, keyId, deep, signCard, verifyCard, SIG_WINDOW_S, SIG_COMPS, digestOf, sigBase, signRequest, verifyRequest, RAW_KEY, HANDLE, SINCE, verNum, supportsIn, FEATURES, csMsg, countersign, withCountersigs, splitReceipt, countersigned, ASK_SIG_S, normNeed, nameHashOf, SALT, revealedName, askMsg, signAsk, derivedKey, verifyAsk, newKeyPair, monthsAgo, credFresh, present, checkPresentation, normAud, oneLine, WPP_VERSION, CRED_MONTHS, PRESENT_MS };
