'use strict';
// The signed formats of the spec (§14 credentials, §15.1 agent card), as a small reference: signing is used by the
// example node and to build the test vectors, verifying is what the suite runs against an implementation.
const crypto = require('crypto');

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const SPKI = Buffer.from('302a300506032b6570032100', 'hex'); // DER prefix of an Ed25519 public key
const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex'); // DER prefix of an Ed25519 private key (32-byte seed)
const publicKey = (raw) => crypto.createPublicKey({ key: Buffer.concat([SPKI, Buffer.from(raw, 'base64url')]), format: 'der', type: 'spki' });
const privateKey = (seed) => crypto.createPrivateKey({ key: Buffer.concat([PKCS8, Buffer.from(seed, 'base64url')]), format: 'der', type: 'pkcs8' });
const rawPublic = (priv) => b64u(crypto.createPublicKey(priv).export({ type: 'spki', format: 'der' }).subarray(-32));
// → { seed, pub }: both base64url of 32 bytes. With no seed, a new random key.
function keyPair(seed) { const s = seed || b64u(crypto.randomBytes(32)); return { seed: s, pub: rawPublic(privateKey(s)) }; }
// Key id (§14.2): first 22 characters of base64url(SHA-256(raw public key))
const keyId = (pub) => b64u(crypto.createHash('sha256').update(Buffer.from(pub, 'base64url')).digest()).slice(0, 22);
const sign = (seed, bytes) => b64u(crypto.sign(null, Buffer.from(bytes), privateKey(seed)));
const verify = (pub, bytes, sig) => { try { return crypto.verify(null, Buffer.from(bytes), publicKey(pub), Buffer.from(sig, 'base64url')); } catch (_) { return false; } };

// RFC 8785 for the values that appear in these objects (strings, integers, booleans, null, arrays, objects)
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.keys(v).sort().reduce((a, k) => ((a[k] = sorted(v[k])), a), {}) : v);
const canonical = (v) => JSON.stringify(sorted(v));

// Signed object (§14.1): base64url(body) "." base64url(signature over the bytes of body)
function signObject(seed, payload) { const body = canonical(payload); return b64u(body) + '.' + sign(seed, body); }
// → the payload, or null
function verifyObject(pub, text) {
  const m = /^([A-Za-z0-9_-]{2,8000})\.([A-Za-z0-9_-]{86})$/.exec(String(text || '')); if (!m) return null;
  const body = Buffer.from(m[1], 'base64url');
  if (!verify(pub, body, m[2])) return null;
  try { return JSON.parse(body.toString('utf8')); } catch (_) { return null; }
}

const audienceOf = (origin) => String(origin || '').trim().toLowerCase().replace(/\/+$/, '');
const MONTHS = 24, PRESENT_S = 3600;
// Presentation (§14.3): credential "~" pubkey "~" exp "~" sig over credential|audience|exp
function present(node, credential, audience, now = Date.now()) {
  const exp = String(Math.floor(now / 1000) + PRESENT_S);
  return [credential, node.pub, exp, sign(node.seed, [credential, audienceOf(audience), exp].join('|'))].join('~');
}
// → { ok: true, payload } or { ok: false, why }. Every condition of [CRED-1].
function verifyPresentation(issuerPub, text, audience, now = Date.now()) {
  const no = (why) => ({ ok: false, why });
  const parts = String(text || '').split('~'); if (parts.length !== 4) return no('not four parts');
  const [credential, pub, exp, sig] = parts;
  const p = verifyObject(issuerPub, credential); if (!p) return no('issuer signature');
  if (p.type !== 'wpp.credential') return no('type');
  if (!/^[A-Za-z0-9_-]{43}$/.test(pub) || keyId(pub) !== p.holder) return no('holder key');
  if (!/^\d{1,12}$/.test(exp) || !(+exp * 1000 > now)) return no('expired');
  if (+exp * 1000 > now + PRESENT_S * 1000 + 60e3) return no('expiry too far ahead');
  if (!verify(pub, [credential, audienceOf(audience), exp].join('|'), sig)) return no('holder signature or audience');
  const [y, m] = String(p.month || '').split('-').map(Number); const d = new Date(now);
  const age = (d.getUTCFullYear() - y) * 12 + (d.getUTCMonth() + 1 - m);
  if (!(age >= -1 && age <= MONTHS)) return no('too old');
  return { ok: true, payload: p };
}

// Agent card (§15.1): sig is over the card without "sig", canonicalised
function signCard(seed, card) { const { sig, ...rest } = card; return { ...rest, sig: sign(seed, canonical(rest)) }; }
function verifyCard(pub, card) { const { sig, ...rest } = card || {}; return typeof sig === 'string' && verify(pub, canonical(rest), sig); }

module.exports = { b64u, keyPair, keyId, sign, verify, canonical, signObject, verifyObject, audienceOf, present, verifyPresentation, signCard, verifyCard };
