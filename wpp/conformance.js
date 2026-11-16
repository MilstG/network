// Conformance runner: points at any installation's address and reports what it gets right and wrong.
//
// Without a pairing code it checks what an installation publishes and how it refuses strangers. With a code created
// on the target (its owner then confirms the connection), it pairs as a sandbox peer and exercises the HTTP binding:
// signed requests, asks, refusals, idempotency, status, errors. With `full`, and a need the target can answer, it
// goes all the way: pick, introduction, outcome, receipt and countersignature.
//
// Each check names the section of docs/agent-intro-protocol.md it comes from. A check is `skip` when the target's
// card says it does not have that feature, or when the step needs something the run was not given.
'use strict';
const W = require('./index.js');
const { validate } = require('./validate.js');
const { createPeer } = require('./peer.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// opts: { target, code?, origin?, port?, allowLocal?, full?: { need }, waitMs?, onStep?(text) }
async function runConformance(opts) {
  const target = W.normAud(opts.target); const results = []; const say = opts.onStep || (() => {});
  const add = (id, section, title, status, detail = '') => { results.push({ id, section, title, status, detail }); say(`${status === 'pass' ? '✓' : status === 'skip' ? '·' : '✗'} ${id} ${title}${detail ? ' — ' + detail : ''}`); };
  // run one check: fn returns nothing (pass), a string (the reason it is skipped) or throws (fail)
  const check = async (id, section, title, fn) => { try { const r = await fn(); add(id, section, title, typeof r === 'string' ? 'skip' : 'pass', typeof r === 'string' ? r : ''); } catch (e) { add(id, section, title, 'fail', e.message); } };
  const must = (cond, msg) => { if (!cond) throw new Error(msg); };
  const valid = (schema, v) => { const errs = validate(schema, v); must(!errs.length, errs.slice(0, 3).join('; ')); };
  const http = async (method, path, { headers = {}, body } = {}) => {
    const r = await fetch(target + path, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), 'wpp-version': W.WPP_VERSION, ...headers }, body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined, redirect: 'manual', signal: AbortSignal.timeout(8000) });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (_) { /* not JSON */ }
    return { status: r.status, json, headers: r.headers };
  };

  // ---------- what the installation publishes ----------
  let card = null;
  await check('card', '§5.6', 'publishes a well-formed card at /.well-known/wpp.json', async () => {
    const r = await http('GET', '/.well-known/wpp.json'); must(r.status === 200 && r.json, 'answered ' + r.status); valid('card', r.json); card = r.json;
    must(/no-cache|no-store/.test(String(r.headers.get('cache-control') || '')), 'the card must not be cached: it is where the current key is read');
    must(W.normAud(card.installation) === target, `the card says its address is ${card.installation}, not ${target}`);
  });
  const has = (f) => W.supportsIn(card, f);
  await check('card-keys', '§5.5', 'its keys are consistent wherever they appear', async () => {
    must(card, 'no card'); const k = card.keys.requests;
    if (k.jwk) must(W.rawOfJwk(k.jwk) === k.key, 'requests.jwk is not the same key as requests.key');
    if (k.kid) must(k.kid === W.keyId(k.key) || k.kid === W.thumbprint(k.key), 'requests.kid is not a fingerprint of requests.key');
    const d = card.keys.receipts; if (d) { if (d.jwk) must(W.rawOfJwk(d.jwk) === d.key, 'receipts.jwk is not the same key as receipts.key'); if (d.thumbprint) must(d.thumbprint === W.thumbprint(d.key), 'receipts.thumbprint is not the RFC 7638 thumbprint'); if (d.pem) must(W.b64u(W.rawPub(d.pem)) === d.key, 'receipts.pem is not the same key'); }
  });
  await check('jwks', '§5.6', 'publishes its keys as a JWK Set', async () => {
    if (!card || !card.keys.jwks) return 'the card names no JWK Set';
    const r = await http('GET', new URL(card.keys.jwks).pathname); must(r.status === 200 && r.json, 'answered ' + r.status); valid('jwks', r.json);
    for (const raw of [card.keys.requests.key, card.keys.receipts && card.keys.receipts.key].filter(Boolean)) must(r.json.keys.some((k) => k.x === raw && k.kid === W.thumbprint(raw)), 'a key of the card is missing from the set, or its kid is not its thumbprint');
  });
  await check('stranger', '§5.4', 'refuses a caller it has no link with: 401, code invalid_link', async () => {
    const r = await http('POST', '/api/fed/ask', { headers: { authorization: 'Bearer ' + 'a'.repeat(48) }, body: { need: 'someone who knows about conformance testing' } });
    must(r.status === 401, 'answered ' + r.status); valid('error', r.json); must(r.json.code === 'invalid_link', 'code is ' + r.json.code);
    must(!!r.headers.get('wpp-version'), 'the response carries no WPP-Version');
  });
  await check('bad-signature', '§5.5', 'refuses a signature it cannot check', async () => {
    const r = await http('GET', '/api/fed/quest/1', { headers: { 'wpp-link': 'x'.repeat(22), 'signature-input': `sig1=("@method" "@target-uri" "wpp-link");created=${Math.floor(Date.now() / 1000)};nonce="abcdefgh1234";keyid="x";alg="ed25519"`, signature: 'sig1=:' + Buffer.alloc(64).toString('base64') + ':' } });
    must(r.status === 401, 'answered ' + r.status);
  });
  await check('bad-code', '§5.1', 'refuses a pairing code it did not issue', async () => {
    const r = await http('POST', '/api/fed/join', { body: { token: 'not-a-real-token-0123456', url: 'https://example.com', secret: 'a'.repeat(48), name: 'Conformance' } });
    must(r.status === 404 || r.status === 400, 'answered ' + r.status); must(r.json && typeof r.json.error === 'string', 'no error body');
  });
  await check('verify-garbage', '§10.1', 'its verifier says a made-up receipt is not valid', async () => {
    if (!card || !card.verify) return 'the card names no verifier';
    const r = await http('POST', new URL(card.verify).pathname, { body: { receipt: 'bm90LWEtcmVjZWlwdA.' + 'A'.repeat(86) } }); must(r.status === 200 && r.json && r.json.valid === false, 'answered ' + r.status + ' ' + JSON.stringify(r.json));
  });

  // ---------- as a linked peer ----------
  if (!opts.code) { add('pairing', '§5.1', 'pairs with a one-time code', 'skip', 'no pairing code given: create one on the target and pass it'); return summary(results); }
  const peer = createPeer({ name: opts.name || 'WPP conformance runner', origin: opts.origin, port: opts.port, allowLocal: !!opts.allowLocal, sandbox: true, noise: 0, contacts: [{ name: 'Test Contact One', what: 'conformance testing of protocols', close: true }, { name: 'Test Contact Two', what: 'conformance testing and interoperability' }] });
  await peer.listen(opts.port);
  try {
    let link = null;
    await check('pairing', '§5.1', 'pairs with a one-time code, and waits for its owner to confirm', async () => {
      const j = await peer.join(opts.code); link = peer.links().find((l) => l.id === j.id); must(link, 'no link');
      if (j.pending) {
        say('  waiting for the owner of the target to confirm the connection…');
        for (let t = 0; link.status !== 'active' && t < (opts.waitMs || 120e3); t += 250) await sleep(250);
        must(link.status === 'active', 'nobody confirmed the connection in time');
      }
    });
    if (!link || link.status !== 'active') return summary(results);
    await check('code-once', '§5.1', 'a pairing code works once', async () => { let ok = false; try { await peer.join(opts.code); } catch (_) { ok = true; } must(ok, 'the same code was accepted twice'); });
    const need = 'someone who knows about conformance testing of protocols'; let qid = 0;
    await check('signed-requests', '§5.5', 'moves the link to signed requests, with the key its address publishes', async () => {
      if (!has('signatures')) return 'the card does not list signatures';
      await peer.call(link, 'POST', '/ask', { idem: 'conformance-warmup-01', need: 'someone who can warm up this link please' });
      must(link.sig && !link.sig.pending && !link.out, 'the link is still on its pairing secret'); must(link.sig.peerKey === card.keys.requests.key, 'the key it gave is not the one in its card');
    });
    const signedFetch = (method, path, body, headers) => { const url = link.url + '/api/fed' + path; const text = body ? JSON.stringify(body) : undefined; const h = headers || (link.sig && !link.sig.pending ? W.signRequest({ kid: W.keyId(peer.keys().req.pub), priv: peer.keys().req.priv }, { method, url, body: text, link: link.sig.out }) : { authorization: 'Bearer ' + link.out }); return http(method, '/api/fed' + path, { headers: h, body: text }).then((r) => ({ ...r, sent: h })); };
    await check('ask', '§5.2', 'answers an ask with coarse offers and nothing else', async () => {
      const r = await signedFetch('POST', '/ask', { idem: 'conformance-ask-0001', need, hop: 1, behalf: '', brief: { intent: 'advice', urgency: 'normal' } });
      must(r.status === 200, 'answered ' + r.status + ' ' + JSON.stringify(r.json)); valid('askResponse', r.json); qid = r.json.qid;
      for (const o of r.json.offers) { must(o.revealed == null, 'an offer names someone before the introduction is done'); const extra = Object.keys(o).filter((k) => !['id', 'state', 'strength', 'hops', 'deadline', 'revealed', 'why', 'whyCode', 'receipt'].includes(k)); must(!extra.length, 'an offer carries more than the protocol allows: ' + extra.join(', ')); }
    });
    await check('ids-random', '§5.2', 'ask ids are not sequential', async () => {
      const r = await signedFetch('POST', '/ask', { idem: 'conformance-ask-0002', need: 'someone who knows about interoperability between agents' }); must(r.status === 200, 'answered ' + r.status);
      must(Math.abs(r.json.qid - qid) > 1, `two asks in a row got ${qid} and ${r.json.qid}`);
    });
    await check('idempotency', '§5.2', 'a repeat of an ask with the same key returns the same ask', async () => {
      if (!has('idempotency')) return 'the card does not list idempotency';
      const r = await signedFetch('POST', '/ask', { idem: 'conformance-ask-0001', need, hop: 1 }); must(r.status === 200 && r.json.qid === qid, `got ${r.json && r.json.qid}, expected ${qid}`);
    });
    await check('unknown-members', '§5', 'ignores request members it does not know', async () => {
      const r = await signedFetch('POST', '/ask', { idem: 'conformance-ask-0003', need: 'someone who knows about unknown members in requests', somethingNew: { a: 1 } }); must(r.status === 200, 'answered ' + r.status);
    });
    await check('identifier', '§6.1', 'gives no answer to an ask that carries an identifier', async () => {
      const r = await signedFetch('POST', '/ask', { idem: 'conformance-ask-0004', need: 'the person whose email is someone@example.com' }); must(r.status === 200, 'answered ' + r.status); must(r.json.offers.length === 0, 'it offered a path');
    });
    await check('signed-ask', '§5.7', 'rejects an ask whose seeker signature does not verify', async () => {
      if (!has('signed-asks')) return 'the card does not list signed-asks';
      const k = W.newKeyPair(); const good = W.signAsk(k, { need, name: 'Someone Else', aud: target }); const bad = good.slice(0, -4) + (good.endsWith('AAAA') ? 'BBBB' : 'AAAA');
      const r = await signedFetch('POST', '/ask', { idem: 'conformance-ask-0005', need, seeker: bad }); must(r.status === 400, 'answered ' + r.status); valid('error', r.json);
    });
    await check('replay', '§5.5', 'refuses the same signed request a second time', async () => {
      if (!(link.sig && !link.sig.pending)) return 'the link is not on signed requests';
      const first = await signedFetch('GET', `/quest/${qid}`); must(first.status === 200, 'answered ' + first.status);
      const again = await signedFetch('GET', `/quest/${qid}`, undefined, first.sent); must(again.status === 401, 'the replay was answered with ' + again.status);
    });
    await check('status', '§5.2', 'reports the state of an ask, and 404 for one it does not know', async () => {
      const r = await signedFetch('GET', `/quest/${qid}`); must(r.status === 200, 'answered ' + r.status); valid('questResponse', r.json);
      const no = await signedFetch('GET', '/quest/999999999'); must(no.status === 404, 'an unknown ask was answered with ' + no.status); valid('error', no.json); must(no.json.code === 'not_found', 'code is ' + no.json.code);
    });
    await check('wrong-state', '§5.4', 'refuses to pick a path that is not there, with a code', async () => {
      const r = await signedFetch('POST', `/quest/${qid}/pick`, { o: 1 }); must(r.status === 409 || r.status === 404, 'answered ' + r.status); valid('error', r.json);
    });
    await check('legacy-values', '§5.3', 'answers a caller of before 1.0 with the values of before', async () => {
      if (!has('neutral-wire')) return 'the card does not list neutral-wire';
      const url = link.url + `/api/fed/quest/${qid}`; const h = { ...W.signRequest({ kid: W.keyId(peer.keys().req.pub), priv: peer.keys().req.priv }, { method: 'GET', url, link: link.sig.out }), 'wpp-version': '0.6' };
      const r = await http('GET', `/api/fed/quest/${qid}`, { headers: h }); must(r.status === 200, 'answered ' + r.status);
      for (const o of r.json.offers) must(validate('offerLegacy', o).length === 0 || validate('offer', o).length === 0, 'an offer is in neither spelling');
    });

    // ---------- the whole path, when the target can answer the need ----------
    if (opts.full && opts.full.need) {
      let a = null; let o = null; const until = async (fn, what) => { for (let t = 0; t < (opts.waitMs || 120e3); t += 500) { await peer.sync(); a = peer.asks().find((x) => x.id === a.id); o = a.offers.find((x) => !o || x.id === o.id) || o; if (fn()) return; await sleep(500); } throw new Error('timed out waiting for ' + what); };
      await check('full-offer', '§4', 'offers a path for a need it can answer, without naming anyone', async () => {
        a = await peer.ask(opts.full.need); o = null; say('  waiting for a path (the owner of the target may be asked first)…');
        await until(() => a.offers.some((x) => x.state === 'available'), 'a path'); o = a.offers.find((x) => x.state === 'available'); must(!o.revealed, 'the offer names someone');
      });
      if (o) {
        await check('full-pick', '§7', 'reveals names only once the introduction is done', async () => {
          await peer.pick(a.id, o.id); say('  waiting for the introduction (holder accepts, the third person says yes)…');
          await until(() => { must(o.state === 'done' || !o.revealed, 'names were revealed before the introduction was done'); return ['done', 'declined', 'expired'].includes(o.state); }, 'the introduction');
          must(o.state === 'done', 'the path ended as ' + o.state + ' ' + (o.whyCode || '')); must(o.revealed && o.revealed.holder && o.revealed.target, 'done, but no names');
        });
        await check('full-receipt', '§10.2', 'issues a receipt that verifies, names no target, and takes the seeker\'s countersignature', async () => {
          if (!has('remote-receipts')) return 'the card does not list remote-receipts';
          must(o.state === 'done', 'the introduction was not done'); const target0 = o.revealed.target;
          a = await peer.outcome(a.id, o.id, true); o = a.offers.find((x) => x.id === o.id); must(o.receipt, 'no receipt came back, or it did not pass the checks of §10.2');
          const sp = W.splitReceipt(o.receipt); const j = W.readJws(sp.text); must(j, 'the receipt is not a JWS'); valid('jwsHeader', j.header); must(j.header.typ === 'vc+jwt', 'typ is ' + j.header.typ); valid('receipt', j.payload);
          must(!JSON.stringify(j.payload).includes(target0), 'the receipt names the person introduced'); must(o.signed && o.signed.seeker, 'the seeker countersignature does not verify');
          await peer.sync(); const v = await http('POST', new URL(card.verify).pathname, { body: { receipt: o.receipt } }); must(v.json && v.json.valid === true, 'its own verifier rejects it'); must(v.json.countersigned && v.json.countersigned.seeker === true, 'its verifier does not see the seeker countersignature it was sent');
        });
      }
    } else add('full-path', '§4', 'the whole path: pick, introduction, outcome, receipt', 'skip', 'not asked for: pass a need the target can answer');

    await check('close', '§5.2', 'closes an ask', async () => { if (!has('close')) return 'the card does not list close'; const r = await signedFetch('POST', `/quest/${qid}/close`); must(r.status === 200 && r.json && r.json.ok === true, 'answered ' + r.status); });
    await check('unlink', '§5.2', 'drops the link when told', async () => {
      if (!has('unlink')) return 'the card does not list unlink';
      const r = await signedFetch('POST', '/unlink'); must(r.status === 200 && r.json && r.json.ok === true, 'answered ' + r.status);
      const after = await signedFetch('GET', `/quest/${qid}`); must(after.status === 401, 'the link still works after unlink: ' + after.status);
    });
  } finally { await peer.close(); }
  return summary(results);
}
const summary = (results) => ({ results, passed: results.filter((r) => r.status === 'pass').length, failed: results.filter((r) => r.status === 'fail').length, skipped: results.filter((r) => r.status === 'skip').length });
module.exports = { runConformance };
