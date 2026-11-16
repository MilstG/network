// Warm Path Protocol: the signed formats, with no dependency beyond Node's crypto.
// This is what another implementation needs to speak the protocol: keys, signed requests between installations,
// signed asks, receipts and their countersignatures, credentials and their presentations.
// The reference installation (agents.js) uses this same file. See SPEC.md.
// Licensed under the Apache License, Version 2.0 (see LICENSE).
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
function verifyDocLegacy(pubPem, text) {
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
const FEATURES = ['receipts', 'credentials', 'doors', 'brief', 'standing', 'reason-codes', 'idempotency', 'close', 'unlink', 'withdraw', 'confirm', 'signatures', 'rotate', 'countersigned-receipts', 'signed-asks', 'remote-receipts', 'target-keys', 'communities', 'late-name', 'neutral-wire', 'jose', 'a2a', 'optout-lookup', 'poke'];
// ---------- recibos con contrafirma ----------
// El recibo lo firma la instalación. Además lo firman quien buscó (con la clave de su agente) y la persona presentada
// (con una clave que existe solo para esa presentación, así no dice quién es): cada uno firma "este recibo, mi papel,
// dio fruto". Las contrafirmas van pegadas al recibo: recibo;s=clave.firma;t=clave.firma. El recibo dice de antemano
// la huella de cada clave (seekerKey, targetKey), así nadie puede contrafirmar con otra.
// Desde 0.7 la persona presentada puede tener además una clave propia, creada en su navegador al decir que sí
// (targetOwnKey): esa no la tiene la instalación. Su contrafirma vale con cualquiera de las dos, y se dice con cuál.
const csMsg = (text, role) => Buffer.from(['wpp-countersign', text, role, 'fruit'].join('|'));
const countersignLegacy = (key, text, role) => key.pub + '.' + b64u(crypto.sign(null, csMsg(text, role), crypto.createPrivateKey(key.priv)));
const withCountersigsLegacy = (text, cs) => text + (cs && cs.s ? ';s=' + cs.s : '') + (cs && cs.t ? ';t=' + cs.t : '');
function splitReceiptLegacy(full) {
  const [text, ...rest] = String(full || '').trim().split(';'); const out = { text };
  rest.forEach((x) => { const m = /^([st])=([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{86})$/.exec(x); if (m && !out[m[1]]) out[m[1]] = { pub: m[2], sig: m[3], raw: m[2] + '.' + m[3] }; });
  return out;
}
// payload: el recibo ya comprobado → quién lo contrafirmó de verdad (null si es un recibo de antes, sin huellas)
function countersignedLegacy(payload, full) {
  if (!payload || payload.type !== RECEIPT_TYPE || !(payload.seekerKey || payload.targetKey || payload.targetOwnKey)) return null;
  const p = splitReceiptLegacy(full); const ok = (c, role, fp) => { try { return !!c && !!fp && keyId(c.pub) === fp && crypto.verify(null, csMsg(p.text, role), pemOfRaw(c.pub), Buffer.from(c.sig, 'base64url')); } catch (_) { return false; } };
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
function signAskLegacy(agent, { need, name, aud, salt }, now = Date.now()) {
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
function verifyAskLegacy(s, need, now = Date.now()) {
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
function presentLegacy(agent, cred, aud, now = Date.now()) {
  const exp = Math.floor((now + PRESENT_MS) / 1000).toString(36);
  return [cred, agent.pub, exp, b64u(crypto.sign(null, Buffer.from([cred, aud, exp].join('|')), crypto.createPrivateKey(agent.priv)))].join('~');
}
// → el contenido de la credencial si la firmó esa instalación, es de quien la muestra, es para mí y no venció; o null
function checkPresentationLegacy(issuerPem, text, aud, now = Date.now()) {
  const parts = String(text || '').split('~'); if (parts.length !== 4) return null; const [cred, pub, exp, sig] = parts;
  const p = verifyDocLegacy(issuerPem, cred); if (!p || p.type !== CRED_TYPE || !credFresh(p, now)) return null;
  try {
    if (keyId(pub) !== p.holder || !(parseInt(exp, 36) * 1000 > now)) return null;
    return crypto.verify(null, Buffer.from([cred, aud, exp].join('|')), pemOfRaw(pub), Buffer.from(sig, 'base64url')) ? p : null;
  } catch (_) { return null; }
}
const normAud = (u) => String(u || '').trim().toLowerCase().replace(/\/+$/, '');
const oneLine = (v, max) => String(v || '').trim().replace(/\s+/g, ' ').slice(0, max);
const WPP_VERSION = '1.0';
const CRED_MONTHS = 24, PRESENT_MS = 3600e3;

// ---------- 1.0 formats: JOSE, and W3C Verifiable Credentials ----------
// From 1.0 every signed document is a JWS (RFC 7515, compact form) signed with Ed25519, and what an installation
// issues (receipt, credential, reference) is a W3C Verifiable Credential secured with JOSE (VC-JOSE-COSE: `vc+jwt`).
// The formats of 0.2 to 0.7 above keep verifying: each function below looks at what it was given and uses the old
// path for an old document, so a receipt issued years ago checks exactly as it did.
//
//   keys          JWK, {"kty":"OKP","crv":"Ed25519","x":…} (RFC 8037). A key is named by its JWK thumbprint (RFC 7638).
//   alg           "Ed25519" (RFC 9864). "EdDSA", which it deprecates, is accepted.
//   receipt       vc+jwt; type WppIntroReceipt; credentialSubject carries the fields of §10.1
//   credential    vc+jwt; type WppIntroCredential; bound to its holder with cnf.jkt (RFC 7800, RFC 9449)
//   presentation  <credential>~<key binding JWT>, as in SD-JWT (RFC 9901 §4.3): typ kb+jwt, iat, aud, nonce, sd_hash
//   countersign   JWS, typ wpp-countersign+jwt, the signer's key in `jwk`; appended to the receipt with `~`
//   signed ask    JWS, typ wpp-ask+jwt, the seeker's key in `jwk`
const jwkOf = (raw) => ({ kty: 'OKP', crv: 'Ed25519', x: raw });
const rawOfJwk = (j) => (j && typeof j === 'object' && j.kty === 'OKP' && j.crv === 'Ed25519' && RAW_KEY.test(String(j.x || '')) ? j.x : '');
const sha256u = (text) => b64u(crypto.createHash('sha256').update(String(text), 'utf8').digest());
const thumbprint = (raw) => sha256u(`{"crv":"Ed25519","kty":"OKP","x":"${raw}"}`);
const JWS_ALGS = ['Ed25519', 'EdDSA'];
const enc = (o) => b64u(JSON.stringify(o));
const isJws = (t) => typeof t === 'string' && /^[A-Za-z0-9_-]{4,2000}\.[A-Za-z0-9_-]{2,12000}\.[A-Za-z0-9_-]{86}$/.test(t);
function signJws(privPem, header, payload) {
  const signed = enc({ alg: 'Ed25519', ...header }) + '.' + enc(payload);
  return signed + '.' + b64u(crypto.sign(null, Buffer.from(signed), crypto.createPrivateKey(privPem)));
}
// → { header, payload }, not verified; null if it is not a JWS this protocol reads
function readJws(text) {
  if (!isJws(text)) return null;
  try {
    const [h, p] = text.split('.'); const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')); const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
    const obj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
    return obj(header) && obj(payload) && JWS_ALGS.includes(header.alg) ? { header, payload } : null;
  } catch (_) { return null; }
}
// key: a PEM public key or a raw one (base64url). Left out: the key in the header's `jwk`.
// → { header, payload, key (raw) } if the signature is that key's; else null
function verifyJws(text, key) {
  const j = readJws(text); if (!j) return null;
  try {
    const raw = key == null ? rawOfJwk(j.header.jwk) : RAW_KEY.test(String(key)) ? String(key) : b64u(rawPub(key)); if (!raw) return null;
    const i = text.lastIndexOf('.');
    return crypto.verify(null, Buffer.from(text.slice(0, i)), pemOfRaw(raw), Buffer.from(text.slice(i + 1), 'base64url')) ? { ...j, key: raw } : null;
  } catch (_) { return null; }
}
// A document's keys are named by thumbprint from 1.0 (v 4), and by the short fingerprint of 0.x before
const DOC_V = 4;
const fingerprint = (doc, raw) => (doc && doc.v >= DOC_V ? thumbprint(raw) : keyId(raw));

// What an installation issues. In this file a document is handled in one flat shape, the one of 0.x:
// { type, v, id, issuer, …fields, holder? }. On the wire, from 1.0, it is a Verifiable Credential.
const VC_CONTEXT = ['https://www.w3.org/ns/credentials/v2', 'https://www.w3.org/ns/credentials/undefined-terms/v2'];
const VC_TYPE = { [RECEIPT_TYPE]: 'WppIntroReceipt', [CRED_TYPE]: 'WppIntroCredential', [VOUCH_TYPE]: 'WppReference' };
const FLAT_TYPE = Object.fromEntries(Object.entries(VC_TYPE).map(([k, v]) => [v, k]));
const NO_ORIGIN = 'urn:wpp:installation:'; // the issuer of an installation that has no address configured: named by its key
const dayStamp = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) ? d + 'T00:00:00Z' : '');
// issuer: { priv (PEM), pub (raw) }. flat: the document, in the flat shape. → the credential, signed
function signDoc(issuer, flat, now = Date.now()) {
  const { type, v, id, issuer: origin, holder, ...subject } = flat; const T = VC_TYPE[type]; if (!T) throw new Error('unknown document type');
  const tp = thumbprint(issuer.pub); const iss = origin || NO_ORIGIN + tp;
  // a credential says only its month: its validFrom is the first day of that month, not the day it happened
  const validFrom = (type === CRED_TYPE && /^\d{4}-\d{2}$/.test(String(flat.month || '')) ? flat.month + '-01T00:00:00Z' : dayStamp(flat.confirmedOn) || dayStamp(flat.date)) || new Date(now).toISOString().slice(0, 10) + 'T00:00:00Z';
  const vc = { '@context': VC_CONTEXT, type: ['VerifiableCredential', T], id: 'urn:wpp:' + id, issuer: iss, validFrom, ...(dayStamp(flat.validUntil) ? { validUntil: dayStamp(flat.validUntil) } : {}), credentialSubject: subject, iss, ...(holder ? { cnf: { jkt: holder } } : {}) };
  return signJws(issuer.priv, { typ: 'vc+jwt', cty: 'vc', kid: (origin ? origin.replace(/\/+$/, '') + '/.well-known/jwks.json#' : '') + 'urn:ietf:params:oauth:jwk-thumbprint:sha-256:' + tp }, vc);
}
// a verified credential → the flat shape; null if it is not one of this protocol's
function flatDoc(j) {
  const vc = j.payload; const types = Array.isArray(vc.type) ? vc.type : []; const T = types.find((t) => FLAT_TYPE[t]);
  if (j.header.typ !== 'vc+jwt' || !Array.isArray(vc['@context']) || vc['@context'][0] !== VC_CONTEXT[0] || !types.includes('VerifiableCredential') || !T) return null;
  const sub = vc.credentialSubject; if (!sub || typeof sub !== 'object' || Array.isArray(sub) || typeof vc.issuer !== 'string' || (vc.iss != null && vc.iss !== vc.issuer)) return null;
  const jkt = vc.cnf && typeof vc.cnf === 'object' && RAW_KEY.test(String(vc.cnf.jkt || '')) ? vc.cnf.jkt : '';
  return { ...sub, type: FLAT_TYPE[T], v: DOC_V, id: String(vc.id || '').replace(/^urn:wpp:/, ''), issuer: vc.issuer.startsWith(NO_ORIGIN) ? '' : vc.issuer, ...(jkt ? { holder: jkt } : {}) };
}
// → the document (flat) if that key signed it; null otherwise. Reads a 1.0 credential or a 0.x document.
function verifyReceipt(pubPem, text) {
  const t = String(text || '').trim(); if (!isJws(t)) return verifyDocLegacy(pubPem, t);
  const j = verifyJws(t, pubPem); return j ? flatDoc(j) : null;
}
// the issuer a document names, without checking anything (to know whose key to ask for)
function peekIssuer(text) {
  try {
    const t = String(text || '').trim().split(/[~;]/)[0]; const j = readJws(t);
    if (j) return typeof j.payload.issuer === 'string' && !j.payload.issuer.startsWith(NO_ORIGIN) ? j.payload.issuer : '';
    return String(JSON.parse(Buffer.from(t.split('.')[0], 'base64url').toString('utf8')).issuer || '');
  } catch (_) { return ''; }
}

// Countersignatures. The signer's statement is "this receipt, in this role, bore fruit": the receipt is named by the
// hash of its text. key: { pub (raw), priv (PEM) }.
const CS_TYP = 'wpp-countersign+jwt';
const countersign = (key, text, role, now = Date.now()) => (isJws(text) ? signJws(key.priv, { typ: CS_TYP, jwk: jwkOf(key.pub) }, { receipt: sha256u(text), role, outcome: 'fruit', iat: Math.floor(now / 1000) }) : countersignLegacy(key, text, role));
// cs: { s, t }, each as `countersign` returned it → the receipt with them appended
const withCountersigs = (text, cs) => (isJws(text) ? [text, cs && cs.s, cs && cs.t].filter(Boolean).join('~') : withCountersigsLegacy(text, cs));
// → { text, s?, t? }; each countersignature as { raw, pub }
function splitReceipt(full) {
  const all = String(full || '').trim(); const [text, ...rest] = all.split('~'); if (!isJws(text)) return splitReceiptLegacy(all);
  const out = { text };
  rest.forEach((x) => { const j = readJws(x); const k = j && j.header.typ === CS_TYP ? { seeker: 's', target: 't' }[j.payload.role] : ''; if (k && !out[k]) out[k] = { raw: x, pub: rawOfJwk(j.header.jwk) }; });
  return out;
}
// payload: the receipt, already verified → who really countersigned it (null for a receipt that names no keys)
function countersigned(payload, full) {
  if (!payload || !(payload.v >= DOC_V)) return countersignedLegacy(payload, full);
  if (payload.type !== RECEIPT_TYPE || !(payload.seekerKey || payload.targetKey || payload.targetOwnKey)) return null;
  const p = splitReceipt(full); const hash = sha256u(p.text);
  const ok = (c, role, fp) => { if (!c || !fp) return false; const v = verifyJws(c.raw); return !!v && v.header.typ === CS_TYP && v.payload.role === role && v.payload.outcome === 'fruit' && v.payload.receipt === hash && thumbprint(v.key) === fp; };
  const own = ok(p.t, 'target', payload.targetOwnKey);
  return { seeker: ok(p.s, 'seeker', payload.seekerKey), target: own || ok(p.t, 'target', payload.targetKey), ...(payload.targetOwnKey ? { targetOwn: own } : {}) };
}

// Showing a credential: the holder signs "this credential, for this audience, now" with the key the credential is
// bound to. agent: { pub (raw), priv (PEM) }; aud: who it is for.
function present(agent, cred, aud, now = Date.now()) {
  if (!isJws(cred)) return presentLegacy(agent, cred, aud, now);
  return cred + '~' + signJws(agent.priv, { typ: 'kb+jwt', jwk: jwkOf(agent.pub) }, { iat: Math.floor(now / 1000), aud, nonce: b64u(crypto.randomBytes(12)), sd_hash: sha256u(cred + '~') });
}
// → the credential (flat) if that installation issued it, whoever shows it holds it, it is for me and it is recent
function checkPresentation(issuerPem, text, aud, now = Date.now()) {
  const parts = String(text || '').split('~'); if (!(parts.length === 2 && isJws(parts[0]))) return checkPresentationLegacy(issuerPem, text, aud, now);
  const p = verifyReceipt(issuerPem, parts[0]); if (!p || p.type !== CRED_TYPE || !credFresh(p, now)) return null;
  const kb = verifyJws(parts[1]); if (!kb || kb.header.typ !== 'kb+jwt' || thumbprint(kb.key) !== p.holder) return null;
  const c = kb.payload; const at = c.iat * 1000;
  return c.aud === aud && typeof c.nonce === 'string' && c.nonce && c.sd_hash === sha256u(parts[0] + '~') && Number.isInteger(c.iat) && at <= now + 300e3 && now - at < PRESENT_MS ? p : null;
}

// The signed ask (§5.7). → a JWS; salt: when given, the name does not travel (its hash does)
const ASK_TYP = 'wpp-ask+jwt';
function signAsk(agent, { need, name, aud, salt }, now = Date.now()) {
  return signJws(agent.priv, { typ: ASK_TYP, jwk: jwkOf(agent.pub) }, { aud: normAud(aud), iat: Math.floor(now / 1000), jti: b64u(crypto.randomBytes(12)), need: normNeed(need), ...(salt ? { name_hash: nameHashOf(salt, name) } : { name: oneLine(name, 80) }) });
}
// s: the JWS (or the object of 0.7) → { key, name | nameHash, aud, nonce, created, raw } if it is valid and recent
function verifyAsk(s, need, now = Date.now()) {
  if (typeof s !== 'string') return verifyAskLegacy(s, need, now);
  const v = verifyJws(s); if (!v || v.header.typ !== ASK_TYP) return null; const c = v.payload;
  const hidden = c.name_hash != null; // the name or its hash: one of the two, never both
  if (hidden ? c.name != null || !RAW_KEY.test(String(c.name_hash)) : typeof c.name !== 'string' || !c.name || c.name !== oneLine(c.name, 80)) return null;
  if (typeof c.aud !== 'string' || !c.aud || c.aud.length > 200 || c.aud !== normAud(c.aud) || !/^[A-Za-z0-9_-]{8,64}$/.test(String(c.jti || ''))) return null;
  if (!Number.isInteger(c.iat) || Math.abs(now / 1000 - c.iat) > ASK_SIG_S || c.need !== normNeed(need)) return null;
  return { key: v.key, ...(hidden ? { nameHash: c.name_hash } : { name: c.name }), aud: c.aud, nonce: c.jti, created: c.iat, raw: s };
}
// The keys of an installation as a JWK Set (RFC 7517): each one named by its thumbprint. keys: [{ raw, use? }]
const jwks = (keys) => ({ keys: (keys || []).filter((k) => k && RAW_KEY.test(String(k.raw || ''))).map((k) => ({ ...jwkOf(k.raw), kid: thumbprint(k.raw), alg: 'Ed25519', use: 'sig' })) });
// the 0.x signers, for documents and peers of before (and to produce test vectors for them)
const legacy = { signDoc: signReceipt, verifyDoc: verifyDocLegacy, countersign: countersignLegacy, countersigned: countersignedLegacy, splitReceipt: splitReceiptLegacy, withCountersigs: withCountersigsLegacy, signAsk: signAskLegacy, verifyAsk: verifyAskLegacy, present: presentLegacy, checkPresentation: checkPresentationLegacy };

// ---------- wire values ----------
// The reference installation was written in Spanish and its first drafts sent Spanish values on the wire. From 1.0 the
// wire values are the English ones below. A receiver MUST accept both; a sender uses the English ones with a peer
// that speaks 1.0 (its card lists `neutral-wire`, or its request carries `WPP-Version: 1.0` or later).
const WIRE = {
  state: { preguntando: 'asking', oculta: 'hidden', disponible: 'available', elegida: 'picked', aceptada: 'accepted', hecha: 'done', fruto: 'fruit', sin_fruto: 'no_fruit', rechazada: 'declined', vencida: 'expired' },
  strength: { cercano: 'close', conocido: 'acquaintance' },
  intent: { consejo: 'advice', servicio: 'service', trabajo: 'job', inversion: 'investment', socio: 'partner', venta: 'sales' },
  urgency: { ya: 'now', normal: 'normal', sin_apuro: 'no_rush' },
};
const BACK = Object.fromEntries(Object.entries(WIRE).map(([k, m]) => [k, Object.fromEntries(Object.entries(m).map(([es, en]) => [en, es]))]));
const own = (m, v) => typeof v === 'string' && Object.prototype.hasOwnProperty.call(m, v);
// legacy (stored) value → wire value; anything unknown passes through untouched
const toWire = (kind, v) => (own(WIRE[kind], v) ? WIRE[kind][v] : v);
// wire value (either spelling) → legacy value
const fromWire = (kind, v) => (own(BACK[kind], v) ? BACK[kind][v] : v);
const mapOffer = (f) => (o) => (o && typeof o === 'object' && !Array.isArray(o) ? { ...o, ...('state' in o ? { state: f('state', o.state) } : {}), ...('strength' in o ? { strength: f('strength', o.strength) } : {}) } : o);
// A response of the HTTP binding: an offer, or an object with `offers` and/or `state`
const mapResponse = (f) => (j) => { if (!j || typeof j !== 'object' || Array.isArray(j)) return j; const out = mapOffer(f)(j); return Array.isArray(j.offers) ? { ...out, offers: j.offers.map(mapOffer(f)) } : out; };
const responseToWire = mapResponse(toWire), responseFromWire = mapResponse(fromWire);
const mapBrief = (f) => (b) => (b && typeof b === 'object' ? { ...b, ...('intent' in b ? { intent: f('intent', b.intent) } : {}), ...('urgency' in b ? { urgency: f('urgency', b.urgency) } : {}) } : b);
const briefToWire = mapBrief(toWire), briefFromWire = mapBrief(fromWire);
// does a `WPP-Version` header value mean 1.0 or later?
const speaksNeutral = (version) => verNum(version) >= 1000;

module.exports = { jwkOf, rawOfJwk, thumbprint, isJws, signJws, readJws, verifyJws, fingerprint, DOC_V, VC_CONTEXT, VC_TYPE, signDoc, peekIssuer, jwks, legacy, thumbprintUri: (raw) => 'urn:ietf:params:oauth:jwk-thumbprint:sha-256:' + thumbprint(raw), WIRE, toWire, fromWire, responseToWire, responseFromWire, briefToWire, briefFromWire, speaksNeutral, RECEIPT_TYPE, CRED_TYPE, VOUCH_TYPE, SIGNED_TYPES, canonical, signReceipt, verifyReceipt, b64u, rawPub, pemOfRaw, keyId, deep, signCard, verifyCard, SIG_WINDOW_S, SIG_COMPS, digestOf, sigBase, signRequest, verifyRequest, RAW_KEY, HANDLE, SINCE, verNum, supportsIn, FEATURES, csMsg, countersign, withCountersigs, splitReceipt, countersigned, ASK_SIG_S, normNeed, nameHashOf, SALT, revealedName, askMsg, signAsk, derivedKey, verifyAsk, newKeyPair, monthsAgo, credFresh, present, checkPresentation, normAud, oneLine, WPP_VERSION, CRED_MONTHS, PRESENT_MS };

// ---------- blind opt-out lookups (SPEC §5.11) ----------
// A person who asked not to be proposed is kept, by the installation they asked, as the output of a keyed function of
// their contact keys ('q:' + the last 10 digits of a phone, 'e:' + an email in lower case). Only that installation can
// compute it, with an RSA key used for nothing else. Another installation that is about to introduce someone learns
// whether that person opted out there without saying who it is asking about: it blinds the contact key, the owner of
// the key evaluates the blinded value, and the asker unblinds it and compares it with the published set. This is an
// RSA blind signature (RFC 9474) over a full-domain hash, so the output is deterministic and the asker can check it.
const OPTOUT_BITS = 2048, OPTOUT_MAX = 10;
const bnOf = (buf) => BigInt('0x' + (Buffer.from(buf).toString('hex') || '0'));
const bufOf = (bn, len) => { const h = bn.toString(16).padStart(len * 2, '0'); return Buffer.from(h.length > len * 2 ? h.slice(-len * 2) : h, 'hex'); };
function modPow(b, e, m) { let r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; } return r; }
function modInv(a, m) { let [r0, r1, s0, s1] = [a % m, m, 1n, 0n]; while (r1) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [s0, s1] = [s1, s0 - q * s1]; } return r0 === 1n ? ((s0 % m) + m) % m : null; }
const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
// the public half as a JWK, from a PEM or a JWK; null if it is not a usable RSA key
function optoutJwk(key) {
  try {
    const jwk = typeof key === 'string' ? crypto.createPublicKey(key).export({ format: 'jwk' }) : key;
    if (!jwk || jwk.kty !== 'RSA' || typeof jwk.n !== 'string' || typeof jwk.e !== 'string') return null;
    const bits = Buffer.from(jwk.n, 'base64url').length * 8; if (bits < OPTOUT_BITS || bits > 4096) return null;
    const pub = { kty: 'RSA', n: jwk.n, e: jwk.e };
    return { ...pub, kid: b64u(crypto.createHash('sha256').update(JSON.stringify({ e: pub.e, kty: 'RSA', n: pub.n })).digest()) }; // RFC 7638
  } catch (_) { return null; }
}
const optoutParams = (jwk) => { const nb = Buffer.from(jwk.n, 'base64url'); return { n: bnOf(nb), e: bnOf(Buffer.from(jwk.e, 'base64url')), k: nb.length }; };
function newOptoutKey() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: OPTOUT_BITS, publicExponent: 65537 });
  return { pub: optoutJwk(publicKey.export({ type: 'spki', format: 'pem' })), priv: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}
// full-domain hash of a contact key onto [0, n): MGF1 with SHA-256 over the domain-separated key
function optoutHash(jwk, x) {
  const { n, k } = optoutParams(jwk); const seed = Buffer.from('wpp-optout\n' + String(x)); const out = [];
  for (let i = 0; Buffer.concat(out).length < k + 16; i++) { const c = Buffer.alloc(4); c.writeUInt32BE(i); out.push(crypto.createHash('sha256').update(seed).update(c).digest()); }
  return bnOf(Buffer.concat(out).subarray(0, k + 16)) % n; // 16 more bytes than the modulus, so the reduction has no useful bias
}
const optoutOut = (jwk, s) => b64u(crypto.createHash('sha256').update('wpp-optout-out\n').update(bufOf(s, optoutParams(jwk).k)).digest());
// the raw RSA operation with the private key: m^d mod n, done by OpenSSL
const optoutRaw = (privPem, m, k) => bnOf(crypto.privateDecrypt({ key: privPem, padding: crypto.constants.RSA_NO_PADDING }, bufOf(m, k)));
// the asker: blind a contact key. Keep the state; send `b`.
function optoutBlind(jwk, x) {
  const { n, e, k } = optoutParams(jwk); const h = optoutHash(jwk, x); let r;
  do { r = bnOf(crypto.randomBytes(k + 8)) % n; } while (r < 2n || gcd(r, n) !== 1n);
  return { b: b64u(bufOf((h * modPow(r, e, n)) % n, k)), r, h };
}
// the owner of the key: evaluate blinded values it cannot read. → base64url strings, or null for one that is not valid
function optoutEval(privPem, list) {
  const jwk = optoutJwk(crypto.createPublicKey(privPem).export({ type: 'spki', format: 'pem' })); const { n, k } = optoutParams(jwk);
  return (Array.isArray(list) ? list : []).slice(0, OPTOUT_MAX).map((b) => {
    if (typeof b !== 'string' || !/^[A-Za-z0-9_-]+$/.test(b)) return null; const buf = Buffer.from(b, 'base64url'); if (buf.length !== k) return null;
    const m = bnOf(buf); if (m < 2n || m >= n) return null;
    return b64u(bufOf(optoutRaw(privPem, m, k), k));
  });
}
// the asker: unblind, check it is the key's own answer, and turn it into the value that is compared. null if not.
function optoutFinish(jwk, state, s1) {
  try {
    const { n, e, k } = optoutParams(jwk); if (typeof s1 !== 'string') return null; const buf = Buffer.from(s1, 'base64url'); if (buf.length !== k) return null;
    const inv = modInv(state.r, n); if (inv === null) return null; const s = (bnOf(buf) * inv) % n;
    return modPow(s, e, n) === state.h ? optoutOut(jwk, s) : null; // a wrong answer (another key, made up) does not verify
  } catch (_) { return null; }
}
// the owner of the key, for its own contacts and for what it publishes: the value directly
function optoutOf(privPem, x) {
  const jwk = optoutJwk(crypto.createPublicKey(privPem).export({ type: 'spki', format: 'pem' })); const { k } = optoutParams(jwk);
  return optoutOut(jwk, optoutRaw(privPem, optoutHash(jwk, x), k));
}
// the same as optoutOf, with the key read once: for many contact keys in a row (a daily sweep, a registry check)
function optoutFn(privPem) {
  const jwk = optoutJwk(crypto.createPublicKey(privPem).export({ type: 'spki', format: 'pem' })); const { k } = optoutParams(jwk);
  return (x) => optoutOut(jwk, optoutRaw(privPem, optoutHash(jwk, x), k));
}
// the contact keys of a person, as every installation must compute them for this to match: a phone counts by its last
// 10 digits (8 repeat across countries and cities) and only with at least 10; an email, whole and in lower case
function claimKeysOf({ phones = [], emails = [] } = {}) {
  const ph = phones.map((p) => String(p || '').replace(/\D/g, '')).filter((d) => d.length >= 10).map((d) => 'q:' + d.slice(-10));
  const em = emails.map((e) => String(e || '').trim().toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)).map((e) => 'e:' + e);
  return [...new Set([...ph, ...em])];
}
Object.assign(module.exports, { OPTOUT_BITS, OPTOUT_MAX, newOptoutKey, optoutJwk, optoutHash, optoutBlind, optoutEval, optoutFinish, optoutOf, optoutFn, claimKeysOf });
