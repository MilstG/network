'use strict';
// Rebuilds ../vectors from fixed keys, so every implementation can check its signing and verifying against the
// same bytes. Ed25519 signatures are deterministic: running this again writes the same files.
const fs = require('fs');
const path = require('path');
const C = require('./lib/crypto');

const out = path.join(__dirname, '..', 'vectors');
const seed = (n) => C.b64u(Buffer.alloc(32, n)); // test keys: 32 bytes of 0x01, 0x02, 0x03. Never use them for anything real.
const issuer = C.keyPair(seed(1)), node = C.keyPair(seed(2)), other = C.keyPair(seed(3));
const now = Date.parse('2026-11-13T12:00:00Z');
const audience = 'https://b.example';

const payload = { type: 'wpp.credential', v: 1, id: 'cr_vector0001', issuer: 'https://a.example', role: 'connector', topic: 'logistics', month: '2026-10', holder: C.keyId(node.pub) };
const credential = C.signObject(issuer.seed, payload);
const presentation = C.present(node, credential, audience, now);
const [, , exp, sig] = presentation.split('~');
const old = C.signObject(issuer.seed, { ...payload, id: 'cr_vector0002', month: '2024-09' });
const rejected = [
  { why: 'shown to another audience', presentation, audience: 'https://c.example' },
  { why: 'expired', presentation, now: now + 3601e3 },
  { why: 'presented by a key that is not the holder', presentation: C.present(other, credential, audience, now) },
  { why: 'credential signed by another issuer', presentation: C.present(node, C.signObject(other.seed, payload), audience, now) },
  { why: 'credential altered after signing', presentation: [C.b64u(C.canonical({ ...payload, role: 'seeker' })) + '.' + credential.split('.')[1], node.pub, exp, sig].join('~') },
  { why: 'expiry changed after signing', presentation: [credential, node.pub, String(+exp + 60), sig].join('~') },
  { why: 'older than 24 months', presentation: C.present(node, old, audience, now) },
  { why: 'not a presentation', presentation: credential },
];
fs.writeFileSync(path.join(out, 'credential.json'), JSON.stringify({
  about: 'Spec §14. Keys are base64url of 32 raw bytes. "now" is the verifier\'s clock in milliseconds. The valid presentation must verify; each entry of "rejected" must not (with the audience, clock or issuer key it gives, else the ones above).',
  issuer: { seed: issuer.seed, public: issuer.pub }, node: { seed: node.seed, public: node.pub, keyId: C.keyId(node.pub) },
  payload, body: C.canonical(payload), credential, audience, now, signedText: [credential, audience, exp].join('|'), presentation, rejected }, null, 2) + '\n');

const card = C.signCard(issuer.seed, { type: 'wpp.agent-card', wpp: '1.0-draft.1', agent: 'Ada Example', for: 'Grace Example', installation: 'https://a.example', api: 'https://a.example/wpp', key: node.pub, installationKey: issuer.pub,
  tools: ['find_path', 'list_paths', 'pick_path', 'report_outcome'], limits: { questsPerMonth: 3, hops: 2, needChars: [8, 300], decisionHours: 48 },
  rules: ['Answers are coarse: whether a path exists and how close it is. Never who.', 'A human decides every introduction.'] });
const { sig: cardSig, ...unsigned } = card;
fs.writeFileSync(path.join(out, 'agent-card.json'), JSON.stringify({
  about: 'Spec §15.1. "canonical" is the RFC 8785 form of the card without "sig": the exact bytes that are signed.',
  issuer: { seed: issuer.seed, public: issuer.pub }, card, canonical: C.canonical(unsigned) }, null, 2) + '\n');
console.log('vectors written');
