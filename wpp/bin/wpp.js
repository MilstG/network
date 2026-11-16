#!/usr/bin/env node
// Command line for the Warm Path Protocol tools.
//   wpp verify <receipt | @file> [--key <file.pem | raw key>]   check a receipt, credential or reference
//   wpp conformance <address> [--code <pairing code>] [--origin <my address>] [--port <n>] [--local] [--full "<need>"]
//   wpp peer <config.json>                                       run a one-person node (or a sandbox peer)
//   wpp admin <command> ['<json>']                               talk to a running node (WPP_ADMIN_URL, WPP_ADMIN_TOKEN)
//   wpp vectors                                                  check this implementation against the test vectors
'use strict';
const fs = require('fs'); const path = require('path');
const W = require('../index.js');
const args = process.argv.slice(2); const cmd = args.shift();
const flag = (name, takesValue = true) => { const i = args.indexOf('--' + name); if (i < 0) return takesValue ? '' : false; const v = takesValue ? args[i + 1] : true; args.splice(i, takesValue ? 2 : 1); return v; };
const die = (msg) => { console.error(msg); process.exit(2); };
const pemOf = (raw) => W.pemOfRaw(raw).export({ type: 'spki', format: 'pem' });

async function verify() {
  const keyArg = flag('key'); let text = args[0] || die('usage: wpp verify <receipt | @file> [--key <file.pem | raw key>]');
  if (text.startsWith('@')) text = fs.readFileSync(text.slice(1), 'utf8'); text = text.trim();
  // the bare text, or the JSON a receipt is downloaded as ({ "receipt": "…" })
  if (text.startsWith('{')) { try { text = String(JSON.parse(text).receipt || ''); } catch (_) { /* not JSON: use as is */ } }
  let keys = [];
  if (keyArg) keys = [W.RAW_KEY.test(keyArg) ? pemOf(keyArg) : fs.readFileSync(keyArg, 'utf8')];
  else {
    const issuer = W.peekIssuer(text); if (!/^https?:\/\//.test(issuer)) die('This document does not say who issued it. Pass the issuer key with --key.');
    console.log('issuer: ' + issuer + ' (reading its keys)');
    const r = await fetch(issuer.replace(/\/+$/, '') + '/.well-known/jwks.json', { redirect: 'error', signal: AbortSignal.timeout(8000) }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    if (r && Array.isArray(r.keys)) keys = r.keys.map(W.rawOfJwk).filter(Boolean).map(pemOf);
    if (!keys.length) { const k = await fetch(issuer.replace(/\/+$/, '') + '/api/public/receipts/key', { redirect: 'error', signal: AbortSignal.timeout(8000) }).then((x) => (x.ok ? x.json() : null)).catch(() => null); if (k && typeof k.key === 'string') keys = [k.key]; }
    if (!keys.length) die('Could not read the issuer keys. Pass one with --key.');
  }
  const body = W.splitReceipt(text).text; const doc = keys.map((k) => W.verifyReceipt(k, body)).find(Boolean);
  if (!doc) { console.log('NOT VALID: the signature is not from that issuer, or the document was changed.'); process.exit(1); }
  console.log('VALID ' + ({ [W.RECEIPT_TYPE]: 'introduction receipt', [W.CRED_TYPE]: 'introduction credential', [W.VOUCH_TYPE]: 'reference' }[doc.type] || doc.type) + (doc.v >= W.DOC_V ? ' (1.0, verifiable credential)' : ' (0.x format)'));
  for (const [k, v] of Object.entries(doc)) if (!['type', 'v'].includes(k) && v !== '' && !(Array.isArray(v) && !v.length)) console.log('  ' + k + ': ' + (Array.isArray(v) ? v.join(', ') : v));
  const cs = W.countersigned(doc, text);
  if (cs) console.log('  countersigned by the seeker: ' + (cs.seeker ? 'yes' : 'no') + '\n  countersigned by the person introduced: ' + (cs.targetOwn ? 'yes, with their own key' : cs.target ? 'yes' : 'no'));
}
async function conformance() {
  const { runConformance } = require('../conformance.js');
  const code = flag('code'), origin = flag('origin'), port = +flag('port') || 0, local = flag('local', false), full = flag('full'); const target = args[0] || die('usage: wpp conformance <address> [--code <pairing code>] [--origin <my address>] [--port <n>] [--local] [--full "<need>"]');
  if (code && !origin && !local) die('To pair, the target has to reach this machine: pass --origin <the public https address of this runner> and --port, or --local for a target on this machine.');
  const r = await runConformance({ target, code, origin, port, allowLocal: local, full: full ? { need: full } : null, onStep: (s) => console.log(s) });
  console.log(`\n${r.passed} passed, ${r.failed} failed, ${r.skipped} skipped`); process.exit(r.failed ? 1 : 0);
}
async function peer() {
  const { createPeer } = require('../peer.js'); const file = args[0] || die('usage: wpp peer <config.json>'); const cfg = JSON.parse(fs.readFileSync(file, 'utf8')); const dir = path.dirname(path.resolve(file));
  const contacts = typeof cfg.contacts === 'string' ? JSON.parse(fs.readFileSync(path.resolve(dir, cfg.contacts), 'utf8')) : cfg.contacts || [];
  // where it is hosted decides the address, the port and where state is kept: WPP_ORIGIN, PORT and WPP_STATE win over the file
  const origin = process.env.WPP_ORIGIN || cfg.origin; if (cfg.openPairing && !origin) die('A node that hands out pairing codes needs its public address: set WPP_ORIGIN (or "origin" in the config).');
  const p = createPeer({ ...cfg, origin, contacts, file: process.env.WPP_STATE || (cfg.state ? path.resolve(dir, cfg.state) : undefined), adminToken: process.env.WPP_ADMIN_TOKEN || cfg.adminToken, log: (...a) => console.error(new Date().toISOString(), ...a) });
  const port = await p.listen(+process.env.PORT || cfg.port || 0);
  console.log(`${p.name}: listening on port ${port} as ${p.origin}${cfg.sandbox ? ' (SANDBOX: answers and introduces on its own; not for real contacts)' : ''}`);
}
async function admin() {
  const url = process.env.WPP_ADMIN_URL || die('set WPP_ADMIN_URL (for example http://localhost:8787) and WPP_ADMIN_TOKEN'); const c = args[0] || 'state';
  const r = await fetch(url.replace(/\/+$/, '') + '/admin/' + c, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (process.env.WPP_ADMIN_TOKEN || '') }, body: args[1] || '{}' });
  console.log(JSON.stringify(await r.json(), null, 2)); process.exit(r.ok ? 0 : 1);
}
function vectors() { const bad = require('../tools/vectors.js').check(); console.log(bad.length ? 'FAILED:\n  ' + bad.join('\n  ') : 'all vectors pass'); process.exit(bad.length ? 1 : 0); }
const mcp = () => require('../mcp.js').main(); //   wpp mcp   the MCP server for a node, over stdio (WPP_ADMIN_URL, WPP_ADMIN_TOKEN)
const run = { verify, conformance, peer, admin, vectors, mcp }[cmd];
if (!run) die('wpp verify | conformance | peer | admin | mcp | vectors   (see the top of this file, or wpp/README.md)');
Promise.resolve(run()).catch((e) => { console.error(e.message || e); process.exit(1); });
