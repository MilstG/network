// Test vectors for the signed formats: fixed keys, the exact strings an implementation must accept, and strings it
// must refuse. `node wpp/tools/vectors.js make` writes vectors.json; `check` (the default) verifies the file that is
// there. Ed25519 signatures are deterministic, so an implementation that signs the same bytes with the same key must
// produce the same signature; the random parts (nonce, jti) are fixed inside each vector.
'use strict';
const crypto = require('crypto'); const fs = require('fs'); const path = require('path');
const W = require('../index.js');
const FILE = path.join(__dirname, '..', 'vectors.json');
const NOW = Date.parse('2026-11-15T12:00:00Z');
// a key pair from a 32-byte seed written as text, so anyone can rebuild it
const keyOf = (label) => { const seed = crypto.createHash('sha256').update('wpp-test-vector|' + label).digest(); const priv = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' }); return { seed: seed.toString('base64url'), pub: W.b64u(W.rawPub(crypto.createPublicKey(priv).export({ type: 'spki', format: 'pem' }))), priv: priv.export({ type: 'pkcs8', format: 'pem' }) }; };
const pem = (raw) => W.pemOfRaw(raw).export({ type: 'spki', format: 'pem' });
const flip = (jws) => { const i = jws.lastIndexOf('.') + 5; return jws.slice(0, i) + (jws[i] === 'A' ? 'B' : 'A') + jws.slice(i + 1); }; // a signature with one character changed

function make() {
  const K = Object.fromEntries(['installation', 'seeker', 'target', 'targetOwn', 'holder', 'other'].map((n) => [n, keyOf(n)]));
  const receiptFlat = { type: W.RECEIPT_TYPE, id: 'rc_vector0001', issuer: 'https://holder.example', seekerAt: 'https://seeker.example', from: 'Ana Pérez', connector: 'Beto Díaz', via: [], topic: 'derecho', introducedOn: '2026-11-01', confirmedOn: '2026-11-15', outcome: 'fruit', seekerKey: W.thumbprint(K.seeker.pub), targetKey: W.thumbprint(K.target.pub), targetOwnKey: W.thumbprint(K.targetOwn.pub) };
  const receipt = W.signDoc(K.installation, receiptFlat, NOW);
  const s = W.countersign(K.seeker, receipt, 'seeker', NOW), t = W.countersign(K.target, receipt, 'target', NOW), tOwn = W.countersign(K.targetOwn, receipt, 'target', NOW);
  const credFlat = { type: W.CRED_TYPE, id: 'cr_vector0001', issuer: 'https://holder.example', role: 'seeker', topic: 'derecho', month: '2026-11', holder: W.thumbprint(K.holder.pub) };
  const cred = W.signDoc(K.installation, credFlat, NOW);
  const need = 'alguien que sepa de derecho marítimo';
  const salt = 'c2FsdC1mb3ItdGVzdC12ZWN0b3Jz';
  const legacyFlat = { type: W.RECEIPT_TYPE, v: 3, id: 'rc_legacy0001', issuer: 'https://holder.example', from: 'Ana Pérez', connector: 'Beto Díaz', via: [], topic: 'derecho', introducedOn: '2026-11-01', confirmedOn: '2026-11-15', outcome: 'dio fruto', seekerKey: W.keyId(K.seeker.pub), targetKey: W.keyId(K.target.pub) };
  const legacyReceipt = W.legacy.signDoc(K.installation.priv, legacyFlat);
  const url = 'https://holder.example/api/fed/ask'; const body = JSON.stringify({ idem: 'vector-idem-0001', need, hop: 1 });
  return {
    about: 'Warm Path Protocol 1.0 test vectors. Keys are Ed25519; each private key is the PKCS#8 key whose seed is SHA-256("wpp-test-vector|" + name). Times are checked against `now` (Unix ms).',
    now: NOW,
    keys: Object.fromEntries(Object.entries(K).map(([n, k]) => [n, { seed: k.seed, public: k.pub, jwk: W.jwkOf(k.pub), thumbprint: W.thumbprint(k.pub), fingerprint0x: W.keyId(k.pub) }])),
    thumbprint: [{ note: 'RFC 8037 appendix A.3', public: '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo', thumbprint: 'kPrK_qmxVWaYVA9wwBF6Iuo3vVzz7TxHCTwXBygrS4k' }],
    receipt: { jws: receipt, issuerKey: 'installation', document: { ...receiptFlat, v: 4 }, countersignatures: { seeker: s, target: t, targetOwn: tOwn },
      bundles: [
        { note: 'no countersignature', text: receipt, expect: { seeker: false, target: false, targetOwn: false } },
        { note: 'seeker and the installation-made target key', text: W.withCountersigs(receipt, { s, t }), expect: { seeker: true, target: true, targetOwn: false } },
        { note: 'seeker and the target\'s own key', text: W.withCountersigs(receipt, { s, t: tOwn }), expect: { seeker: true, target: true, targetOwn: true } },
        { note: 'a key the receipt does not name', text: W.withCountersigs(receipt, { s, t: W.countersign(K.other, receipt, 'target', NOW) }), expect: { seeker: true, target: false, targetOwn: false } },
        { note: 'the seeker\'s signature in the target\'s place', text: receipt + '~' + s + '~' + s, expect: { seeker: true, target: false, targetOwn: false } },
      ],
      reject: [{ note: 'signature changed', jws: flip(receipt) }, { note: 'signed by another key', jws: W.signDoc(K.other, receiptFlat, NOW) }] },
    credential: { jws: cred, issuerKey: 'installation', document: { ...credFlat, v: 4 },
      presentations: [
        { note: 'shown by its holder to the right audience', text: W.present(K.holder, cred, 'https://verifier.example', NOW), aud: 'https://verifier.example', valid: true },
        { note: 'the same, checked by another audience', text: W.present(K.holder, cred, 'https://verifier.example', NOW), aud: 'https://someone-else.example', valid: false },
        { note: 'shown by someone who does not hold it', text: W.present(K.other, cred, 'https://verifier.example', NOW), aud: 'https://verifier.example', valid: false },
        { note: 'shown two hours ago', text: W.present(K.holder, cred, 'https://verifier.example', NOW - 2 * 3600e3), aud: 'https://verifier.example', valid: false },
      ] },
    ask: [
      { note: 'with the name', need, jws: W.signAsk(K.seeker, { need, name: 'Ana Pérez', aud: 'https://holder.example' }, NOW), expect: { key: K.seeker.pub, name: 'Ana Pérez', aud: 'https://holder.example' } },
      { note: 'late name: the hash travels, the name comes with the pick', need, jws: W.signAsk(K.seeker, { need, name: 'Ana Pérez', aud: 'https://holder.example', salt }, NOW), expect: { key: K.seeker.pub, nameHash: W.nameHashOf(salt, 'Ana Pérez'), aud: 'https://holder.example' }, reveal: { name: 'Ana Pérez', salt } },
      { note: 'checked against another need', need: need + ' en Chile', jws: W.signAsk(K.seeker, { need, name: 'Ana Pérez', aud: 'https://holder.example' }, NOW), expect: null },
      { note: 'signature changed', need, jws: flip(W.signAsk(K.seeker, { need, name: 'Ana Pérez', aud: 'https://holder.example' }, NOW)), expect: null },
      { note: 'six minutes old', need, jws: W.signAsk(K.seeker, { need, name: 'Ana Pérez', aud: 'https://holder.example' }, NOW - 6 * 60e3), expect: null },
    ],
    derivedKey: [{ note: 'the key a seeker signs with for one installation (§5.7)', agent: 'seeker', aud: 'https://holder.example', public: W.derivedKey(K.seeker, 'https://holder.example').pub }, { agent: 'seeker', aud: 'https://another.example', public: W.derivedKey(K.seeker, 'https://another.example').pub }],
    request: (() => { const headers = W.signRequest({ kid: W.keyId(K.installation.pub), priv: K.installation.priv }, { method: 'POST', url, body, link: 'link-handle-0000000001' }, NOW); return { note: 'a signed request between installations (RFC 9421, §5.5)', key: 'installation', method: 'POST', url, body, headers, valid: true, alsoReject: [{ note: 'another address', url: 'https://other.example/api/fed/ask' }, { note: 'another body', body: body.replace('hop":1', 'hop":2') }] }; })(),
    legacy: { note: 'documents of 0.6 and 0.7, which a 1.0 verifier still accepts', receipt: legacyReceipt, issuerKey: 'installation', document: legacyFlat, bundle: W.withCountersigs(legacyReceipt, { s: W.countersign(K.seeker, legacyReceipt, 'seeker'), t: W.countersign(K.target, legacyReceipt, 'target') }), expect: { seeker: true, target: true } },
  };
}
// → the list of vectors this implementation gets wrong (empty when all pass)
function check(V = JSON.parse(fs.readFileSync(FILE, 'utf8')), impl = W) {
  const bad = []; const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).sort().reduce((o, n) => ((o[n] = x[n]), o), {}) : x)); const eq = (a, b) => stable(a) === stable(b); const t = (name, cond) => { if (!cond) bad.push(name); };
  const key = (n) => pem(V.keys[n].public); const now = V.now;
  for (const [n, k] of Object.entries(V.keys)) { t(`keys.${n}.thumbprint`, impl.thumbprint(k.public) === k.thumbprint); t(`keys.${n}.seed`, keyOf(n).pub === k.public); }
  V.thumbprint.forEach((x, i) => t(`thumbprint[${i}]`, impl.thumbprint(x.public) === x.thumbprint));
  const doc = impl.verifyReceipt(key(V.receipt.issuerKey), V.receipt.jws); t('receipt.document', eq(doc, V.receipt.document));
  V.receipt.bundles.forEach((b, i) => t(`receipt.bundles[${i}] (${b.note})`, eq(impl.countersigned(doc, b.text), b.expect)));
  V.receipt.reject.forEach((r, i) => t(`receipt.reject[${i}] (${r.note})`, impl.verifyReceipt(key(V.receipt.issuerKey), r.jws) === null));
  t('credential.document', eq(impl.verifyReceipt(key(V.credential.issuerKey), V.credential.jws), V.credential.document));
  V.credential.presentations.forEach((p, i) => t(`credential.presentations[${i}] (${p.note})`, !!impl.checkPresentation(key(V.credential.issuerKey), p.text, p.aud, now) === p.valid));
  V.ask.forEach((a, i) => { const v = impl.verifyAsk(a.jws, a.need, now); t(`ask[${i}] (${a.note})`, a.expect ? !!v && Object.keys(a.expect).every((k) => v[k] === a.expect[k]) : v === null); if (a.reveal) t(`ask[${i}].reveal`, impl.revealedName(v, a.reveal) === a.reveal.name && impl.revealedName(v, { ...a.reveal, name: 'Someone Else' }) === ''); });
  V.derivedKey.forEach((d, i) => t(`derivedKey[${i}]`, impl.derivedKey(keyOf(d.agent), d.aud).pub === d.public));
  const r = V.request; const vr = (o) => !!impl.verifyRequest(V.keys[r.key].public, { method: r.method, urls: [o.url || r.url], body: Buffer.from(o.body || r.body), headers: r.headers }, now);
  t('request', vr({}) === r.valid); r.alsoReject.forEach((x, i) => t(`request.alsoReject[${i}] (${x.note})`, vr(x) === false));
  t('legacy.document', eq(impl.verifyReceipt(key(V.legacy.issuerKey), V.legacy.receipt), V.legacy.document)); t('legacy.bundle', eq(impl.countersigned(V.legacy.document, V.legacy.bundle), V.legacy.expect));
  return bad;
}
module.exports = { make, check, keyOf, FILE };
if (require.main === module) {
  if (process.argv[2] === 'make') { fs.writeFileSync(FILE, JSON.stringify(make(), null, 2) + '\n'); console.log('wrote', FILE); }
  const bad = check(); console.log(bad.length ? 'FAILED:\n  ' + bad.join('\n  ') : 'all vectors pass'); process.exit(bad.length ? 1 : 0);
}
