'use strict';
// The conformance tests. Each names the requirements of ../spec.md it checks and what it needs from the target:
//   (nothing)  only the installation's address
//   bearer     the secret of an active link to a node on the target
//   door       the URL of an open door on the target
//   driver     a way to act as the node's owner and to move its clock (README.md), on a node holding the fixture
const fs = require('fs');
const path = require('path');
const C = require('./lib/crypto');
const schema = require('./lib/schema');

const H = 3600e3, D = 24 * H;
// The fixture's needs (README.md). MANY matches two known contacts; NONE matches nobody.
const NEED = {
  many: 'someone who keeps bees and sells honey',
  none: 'a glaciologist who studies Antarctic ice cores',
  named: 'someone who keeps bees and sells honey, like Zadie Okonkwo',
  pinpoint: 'the CFO of Quillfeather Labs',
  identifier: 'someone who keeps bees and sells honey, write to zadie@quillfeather.example',
};
const tests = [];
const test = (id, reqs, needs, name, fn) => tests.push({ id, reqs, needs, name, fn });
const rest = ({ qid, ...r }) => r; // an ask response without its id
const vector = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vectors', name + '.json'), 'utf8'));

// ---------- the suite's own material: schemas and signature vectors (no target needed) ----------
test('schemas', [], [], 'every schema accepts its valid cases and rejects its invalid ones', (t) => {
  const cases = JSON.parse(fs.readFileSync(path.join(__dirname, 'schema-cases.json'), 'utf8'));
  for (const name of schema.names()) t.ok(cases[name], `schema-cases.json has no cases for ${name}`);
  for (const [name, c] of Object.entries(cases)) {
    c.valid.forEach((v, i) => { const e = schema.validate(name, v); t.ok(!e.length, `${name} valid case ${i} was rejected: ${e[0]}`); });
    c.invalid.forEach((v, i) => t.ok(schema.validate(name, v).length, `${name} invalid case ${i} was accepted: ${JSON.stringify(v)}`));
  }
});
test('vec-cred', ['CRED-1'], [], 'credential vectors: the valid presentation verifies, every altered one is rejected', (t) => {
  const v = vector('credential');
  t.eq(C.keyId(v.node.public), v.node.keyId, 'key id');
  t.eq(C.signObject(v.issuer.seed, v.payload), v.credential, 'signed object');
  t.schema('credential', v.payload, 'vector payload');
  t.eq(C.canonical(C.verifyObject(v.issuer.public, v.credential)), v.body, 'payload read back');
  const good = C.verifyPresentation(v.issuer.public, v.presentation, v.audience, v.now);
  t.ok(good.ok, `the valid presentation was rejected: ${good.why}`);
  for (const bad of v.rejected) t.ok(!C.verifyPresentation(bad.issuerKey || v.issuer.public, bad.presentation, bad.audience || v.audience, bad.now || v.now).ok, `accepted a presentation that must be rejected: ${bad.why}`);
});
test('vec-card', ['DOOR-1'], [], 'agent card vectors: the signature verifies over the canonical form, and fails after any change', (t) => {
  const v = vector('agent-card');
  t.schema('agent-card', v.card, 'vector card');
  const { sig, ...unsigned } = v.card;
  t.eq(C.canonical(unsigned), v.canonical, 'canonical form');
  t.ok(C.verifyCard(v.issuer.public, v.card), 'the vector card does not verify');
  t.ok(!C.verifyCard(v.issuer.public, { ...v.card, for: 'Someone Else' }), 'a changed card still verifies');
});

// ---------- discovery, authentication, errors ----------
test('discovery', ['DISC-1', 'DISC-2'], [], 'the discovery document is served, valid, and points at an API on the same origin', async (t) => {
  const r = await t.request('GET', t.origin + '/.well-known/wpp.json');
  t.status(r, 200, 'GET /.well-known/wpp.json'); t.ok(r.json, 'the discovery document is not JSON');
  t.schema('discovery', r.json, 'discovery document');
  t.ok(r.json.wpp.includes('1.0-draft.1'), `the installation does not list version 1.0-draft.1 (it lists ${r.json.wpp.join(', ')})`);
  t.eq(new URL(r.json.installation).origin, new URL(t.origin).origin, 'installation');
  t.eq(new URL(r.json.api).origin, new URL(r.json.installation).origin, 'origin of api');
});
test('discovery-2', ['DISC-3'], [], 'the discovery document carries nothing beyond its schema (no person, no node)', async (t) => {
  const r = await t.request('GET', t.origin + '/.well-known/wpp.json'); t.status(r, 200, 'GET /.well-known/wpp.json');
  const extra = Object.keys(r.json || {}).filter((k) => !['wpp', 'installation', 'api', 'features', 'limits', 'keys'].includes(k));
  t.ok(!extra.length, `unexpected members: ${extra.join(', ')}`);
});
test('auth', ['AUTH-1', 'ERR-1'], [], 'a call without a secret, or with an unknown one, gets 401 invalid_link', async (t) => {
  t.error(await t.call('POST', '/ask', { bearer: '', body: { need: 'someone who repairs old clocks' } }), 401, 'invalid_link', 'ask without a secret');
  t.error(await t.call('POST', '/ask', { bearer: 'f'.repeat(48), body: { need: 'someone who repairs old clocks' } }), 401, 'invalid_link', 'ask with an unknown secret');
  t.error(await t.call('GET', '/quest/123456789', { bearer: '0'.repeat(48) }), 401, 'invalid_link', 'status with an unknown secret');
  t.error(await t.call('POST', '/unlink', { bearer: 'a'.repeat(48), body: {} }), 401, 'invalid_link', 'unlink with an unknown secret');
});
test('join-unknown', ['PAIR-1', 'ERR-1'], [], 'a join with an unknown pairing token gets 404', async (t) => {
  const r = await t.call('POST', '/join', { bearer: '', body: { token: 'A'.repeat(24), url: 'https://suite.invalid', secret: 'ab'.repeat(24), name: 'Suite' } });
  t.error(r, 404, 'not_found', 'join with an unknown token');
});

// ---------- with a link: what any ask must look like ----------
test('ask', ['ASK-3', 'OFFER-1', 'OFFER-4'], ['bearer'], 'an ask is answered with a quest id and only well-formed, visible offers', async (t) => {
  const r = await t.ask('someone who restores wooden sailing boats', { brief: { intent: 'advice', urgency: 'normal' } });
  t.schema('quest-status', { offers: await t.offers(r.qid) }, 'status');
});
test('ask-bad', ['ASK-1', 'ERR-1'], ['bearer'], 'a need that is missing, too short or too long gets 400', async (t) => {
  t.error(await t.call('POST', '/ask', { body: { hop: 1 } }), 400, 'bad_request', 'ask without a need');
  t.error(await t.call('POST', '/ask', { body: { need: 'a baker' } }), 400, 'bad_request', 'ask with a 7-character need');
  t.error(await t.call('POST', '/ask', { body: { need: 'x'.repeat(301) } }), 400, 'bad_request', 'ask with a 301-character need');
});
test('idem', ['ASK-2'], ['bearer'], 'repeating an ask with the same idempotency key returns the same quest', async (t) => {
  const idem = 'suite_' + C.b64u(require('crypto').randomBytes(9));
  const a = await t.ask('someone who translates legal texts from Finnish', { idem });
  const b = await t.ask('someone who translates legal texts from Finnish', { idem });
  t.eq(b.qid, a.qid, 'quest id of the repeat');
});
test('unknown', ['TRANSPORT-1', 'BRIEF-1', 'CRED-2'], ['bearer'], 'unknown fields, headers, brief values and unverifiable credentials do not fail an ask', async (t) => {
  await t.ask('someone who designs lighting for theatres', { somethingNew: { a: 1 }, brief: { intent: 'something_new', urgency: 'whenever', extra: true }, creds: ['not-a-presentation'] },
    { headers: { 'wpp-version': '9.9-unknown', 'wpp-something-new': 'yes' } });
});
test('refusal-shape', ['ASK-4', 'REFUSE-3'], ['bearer'], 'an ask that carries an identifier gets an ordinary, empty answer', async (t) => {
  const r = await t.ask('someone at this address: nobody.in.particular@suite.invalid');
  t.eq(rest(r), { offers: [] }, 'answer to an ask with an email address');
  t.eq(await t.offers(r.qid), [], 'offers on later status calls');
});
test('ids', ['OFFER-6'], ['bearer'], 'quest ids are random: positive, below 2^53, and not consecutive', async (t) => {
  await t.ask('someone who breeds heritage apple varieties', { hop: 2, behalf: 'A person the suite asks for' });
  const q = t.shared.qids; t.ok(q.length >= 3, 'not enough asks were made to compare ids');
  t.ok(q.every((x) => Number.isSafeInteger(x) && x > 0), `ids out of range: ${q.join(', ')}`);
  const uniq = [...new Set(q)]; const steps = uniq.slice(1).map((x, i) => x - uniq[i]);
  t.ok(!steps.some((s) => Math.abs(s) <= 2), `quest ids look sequential: ${uniq.join(', ')}`);
});
test('status-404', ['STATUS-1', 'ERR-1'], ['bearer'], 'the status of an unknown quest is 404', async (t) => {
  t.error(await t.call('GET', '/quest/7'), 404, 'not_found', 'status of quest 7');
  t.error(await t.call('GET', '/quest/8123456789012'), 404, 'not_found', 'status of an unknown quest');
});
test('no-offer', ['PICK-1', 'WITHDRAW-1', 'OUTCOME-1', 'ERR-1'], ['bearer'], 'pick, withdraw and outcome on an offer that does not exist are refused', async (t) => {
  const qid = t.shared.qids[0] || (await t.ask('someone who restores wooden sailing boats')).qid;
  for (const [op, body] of [['pick', { o: 4242424242 }], ['withdraw', { o: 4242424242 }], ['outcome', { o: 4242424242, ok: true }]]) {
    t.error(await t.call('POST', `/quest/${qid}/${op}`, { body }), [404, 409], ['not_found', 'wrong_state'], `${op} on an unknown offer`);
  }
});
test('close', ['CLOSE-1'], ['bearer'], 'closing a quest is acknowledged, and closing an unknown one is 404', async (t) => {
  const qid = t.shared.qids[t.shared.qids.length - 1] || (await t.ask('someone who breeds heritage apple varieties')).qid;
  const r = await t.call('POST', `/quest/${qid}/close`, { body: {} }); t.status(r, 200, 'close'); t.schema('ok', r.json, 'close response');
  t.error(await t.call('POST', '/quest/8123456789012/close', { body: {} }), 404, 'not_found', 'close of an unknown quest');
});

// ---------- with a driver: the fixture node, its owner and its clock ----------
const available = async (t, need = NEED.many) => {
  await t.fresh(); const r = await t.ask(need);
  t.ok((await t.pendingFor(r.qid)).some((p) => p.kind === 'say'), `fixture: the need ${JSON.stringify(need)} did not reach the owner as a decision`);
  await t.driver.say(r.qid, true);
  const offers = await t.offers(r.qid); t.eq(offers.length, 1, 'offers after the owner said there is a path');
  t.eq(offers[0].state, 'available', 'state after the owner said there is a path');
  return { qid: r.qid, o: offers[0].id, offer: offers[0] };
};
const pickIt = async (t, { qid, o }) => { const r = await t.call('POST', `/quest/${qid}/pick`, { body: { o } }); t.status(r, 200, 'pick'); t.schema('offer', r.json, 'pick response'); return r.json; };
const one = async (t, qid) => { const offers = await t.offers(qid); t.eq(offers.length, 1, 'number of offers'); return offers[0]; };

test('invisible', ['OFFER-1', 'OFFER-2'], ['bearer', 'driver'], 'while the owner is deciding, the answer is the same as when nobody matched', async (t) => {
  await t.fresh();
  const a = await t.ask(NEED.many), b = await t.ask(NEED.none);
  t.ok((await t.pendingFor(a.qid)).length === 1, 'fixture: the matching need did not reach the owner');
  t.eq((await t.pendingFor(b.qid)).length, 0, 'decisions raised by a need that matches nobody');
  t.eq(rest(a), rest(b), 'answer while the owner is being asked, against the answer when nobody matched');
  t.eq(await t.offers(a.qid), await t.offers(b.qid), 'status while the owner is being asked');
});
test('declined-say', ['OFFER-1', 'OFFER-2'], ['bearer', 'driver'], 'an owner who declines to say there is a path leaves no trace', async (t) => {
  await t.fresh(); const a = await t.ask(NEED.many); await t.driver.say(a.qid, false);
  t.eq(await t.offers(a.qid), [], 'offers after the owner declined');
});
test('lifecycle', ['OFFER-4', 'OFFER-5', 'PICK-1', 'PICK-2', 'WITHDRAW-1', 'REVEAL-1', 'OUTCOME-1'], ['bearer', 'driver'], 'a path goes available → picked → accepted → done → useful, and names appear only at done', async (t) => {
  const p = await available(t);
  t.eq([p.offer.hops, p.offer.deadline, p.offer.revealed, p.offer.whyCode], [1, null, null, ''], 'an available offer (hops, deadline, revealed, whyCode)');
  const picked = await pickIt(t, p);
  t.eq(picked.state, 'picked', 'state after pick');
  t.ok(Math.abs(Date.parse(picked.deadline) - (t.now() + 48 * H)) < 10 * 60e3, `the deadline after a pick is not 48 hours ahead: ${picked.deadline}`);
  t.error(await t.call('POST', `/quest/${p.qid}/pick`, { body: { o: p.o } }), 409, 'wrong_state', 'picking an offer that is already picked');
  t.error(await t.call('POST', `/quest/${p.qid}/outcome`, { body: { o: p.o, ok: true } }), 409, 'wrong_state', 'outcome before done');
  await t.driver.accept(p.qid, p.o);
  let o = await one(t, p.qid); t.eq([o.state, o.revealed], ['accepted', null], 'after the holder chose a target (state, revealed)');
  await t.driver.target(p.qid, p.o, true);
  o = await one(t, p.qid); t.eq([o.state, o.revealed], ['accepted', null], 'after the target said yes, before the introduction is completed (state, revealed)');
  t.error(await t.call('POST', `/quest/${p.qid}/withdraw`, { body: { o: p.o } }), 409, 'wrong_state', 'withdraw after the target said yes');
  await t.driver.complete(p.qid, p.o);
  o = await one(t, p.qid); t.eq(o.state, 'done', 'state after the introduction was completed');
  t.ok(o.revealed && o.revealed.holder && o.revealed.target, 'a done offer does not reveal holder and target');
  const out = await t.call('POST', `/quest/${p.qid}/outcome`, { body: { o: p.o, ok: true } }); t.status(out, 200, 'outcome'); t.schema('outcome-response', out.json, 'outcome response');
  t.eq(out.json.state, 'useful', 'state after a useful outcome'); t.eq((await one(t, p.qid)).state, 'useful', 'state on status');
  t.error(await t.call('POST', `/quest/${p.qid}/outcome`, { body: { o: p.o, ok: false } }), 409, 'wrong_state', 'a second outcome');
});
test('withdraw', ['WITHDRAW-1', 'WITHDRAW-2', 'PICK-1'], ['bearer', 'driver'], 'a picked offer can be withdrawn, and ends declined with reason withdrawn', async (t) => {
  const p = await available(t); await pickIt(t, p);
  const r = await t.call('POST', `/quest/${p.qid}/withdraw`, { body: { o: p.o } }); t.status(r, 200, 'withdraw'); t.schema('offer', r.json, 'withdraw response');
  t.eq([r.json.state, r.json.whyCode, r.json.revealed], ['declined', 'withdrawn', null], 'withdrawn offer (state, whyCode, revealed)');
  t.eq((await t.pendingFor(p.qid)).length, 0, 'decisions still pending after a withdrawal');
  t.error(await t.call('POST', `/quest/${p.qid}/pick`, { body: { o: p.o } }), 409, 'wrong_state', 'picking a withdrawn offer');
});
test('withdraw-2', ['WITHDRAW-1', 'WITHDRAW-2'], ['bearer', 'driver'], 'an accepted offer can be withdrawn until the target says yes', async (t) => {
  const p = await available(t); await pickIt(t, p); await t.driver.accept(p.qid, p.o);
  const r = await t.call('POST', `/quest/${p.qid}/withdraw`, { body: { o: p.o } }); t.status(r, 200, 'withdraw while waiting on the target');
  t.eq([r.json.state, r.json.whyCode], ['declined', 'withdrawn'], 'withdrawn offer (state, whyCode)');
});
test('target-no', ['OFFER-5', 'REVEAL-1'], ['bearer', 'driver'], 'a target who says no ends the offer without being revealed', async (t) => {
  const p = await available(t); await pickIt(t, p); await t.driver.accept(p.qid, p.o); await t.driver.target(p.qid, p.o, false);
  const o = await one(t, p.qid); t.eq([o.state, o.whyCode, o.revealed], ['declined', 'target_declined', null], 'after the target said no (state, whyCode, revealed)');
});
test('holder-no', ['OFFER-4'], ['bearer', 'driver'], 'a holder who declines after a pick ends the offer as no_fit', async (t) => {
  const p = await available(t); await pickIt(t, p); await t.driver.decline(p.qid, p.o);
  const o = await one(t, p.qid); t.eq([o.state, o.whyCode, o.revealed], ['declined', 'no_fit', null], 'after the holder declined (state, whyCode, revealed)');
});
test('deadlines', ['DEADLINE-1', 'OFFER-2'], ['bearer', 'driver'], 'each deadline ends the offer in the state and with the reason the table gives', async (t) => {
  await t.fresh(); const a = await t.ask(NEED.many); await t.advance(73 * H);
  t.eq((await t.pendingFor(a.qid)).length, 0, 'decisions pending 73 hours after an ask the owner ignored'); t.eq(await t.offers(a.qid), [], 'offers after the owner ignored the ask');
  let p = await available(t); await t.advance(13 * D); t.eq((await one(t, p.qid)).state, 'available', 'an available offer after 13 days');
  await t.advance(2 * D); let o = await one(t, p.qid); t.eq([o.state, o.whyCode], ['expired', 'lapsed'], 'an available offer after 15 days (state, whyCode)');
  p = await available(t); await pickIt(t, p); await t.advance(47 * H); t.eq((await one(t, p.qid)).state, 'picked', 'a picked offer after 47 hours');
  await t.advance(2 * H); o = await one(t, p.qid); t.eq([o.state, o.whyCode, o.deadline], ['expired', 'timeout', null], 'a picked offer after 49 hours (state, whyCode, deadline)');
  p = await available(t); await pickIt(t, p); await t.driver.accept(p.qid, p.o); await t.advance(22 * D);
  o = await one(t, p.qid); t.eq([o.state, o.whyCode, o.revealed], ['expired', 'target_silent', null], 'an accepted offer the target never answered, after 22 days (state, whyCode, revealed)');
  p = await available(t); await pickIt(t, p); await t.driver.accept(p.qid, p.o); await t.driver.target(p.qid, p.o, true); await t.advance(22 * D);
  o = await one(t, p.qid); t.eq([o.state, o.whyCode, o.revealed], ['expired', 'timeout', null], 'an introduction the target accepted and the holder never completed (state, whyCode, revealed)');
});
test('refusals', ['REFUSE-1', 'REFUSE-2', 'REFUSE-3', 'ASK-4'], ['bearer', 'driver'], 'asks that name, pinpoint or identify a person never reach the owner and look like any other ask', async (t) => {
  await t.fresh(); const control = await t.ask(NEED.many);
  t.eq((await t.pendingFor(control.qid)).length, 1, 'fixture: decisions raised by the plain need');
  for (const k of ['named', 'pinpoint', 'identifier']) {
    await t.fresh(); const r = await t.ask(NEED[k]);
    t.eq((await t.pendingFor(r.qid)).length, 0, `decisions raised by the need ${JSON.stringify(NEED[k])}`);
    t.eq(rest(r), { offers: [] }, `answer to the need ${JSON.stringify(NEED[k])}`);
  }
});
test('close-hides', ['CLOSE-2'], ['bearer', 'driver'], 'closing a quest withdraws the question put to the owner', async (t) => {
  await t.fresh(); const a = await t.ask(NEED.many);
  t.eq((await t.pendingFor(a.qid)).length, 1, 'fixture: decisions raised by the need');
  t.status(await t.call('POST', `/quest/${a.qid}/close`, { body: {} }), 200, 'close');
  t.eq((await t.pendingFor(a.qid)).length, 0, 'decisions still pending after the quest was closed');
});
test('pairing', ['PAIR-1', 'PAIR-2', 'PAIR-3', 'PAIR-4', 'UNLINK-1'], ['driver'], 'pairing: one-time code, nothing flows before confirmation, the confirm call arrives, unlink ends it', async (t) => {
  const me = await t.listener();
  try {
    const decode = (code) => JSON.parse(Buffer.from(code, 'base64url').toString('utf8'));
    const bad = decode(await t.driver.pairingCode());
    t.error(await t.call('POST', '/join', { bearer: '', body: { token: bad.t, url: me.origin, secret: 'not-hex', name: 'Suite' } }), 400, 'bad_request', 'join with a malformed secret');
    const code = decode(await t.driver.pairingCode()); t.schema('pairing-code', code, 'pairing code');
    t.eq(new URL(code.u).origin, new URL(t.origin).origin, 'origin in the pairing code');
    const mine = require('crypto').randomBytes(24).toString('hex');
    const join = { token: code.t, url: me.origin, secret: mine, name: 'Conformance Suite' };
    const r = await t.call('POST', '/join', { bearer: '', body: join }); t.status(r, 200, 'join'); t.schema('join-response', r.json, 'join response');
    const theirs = r.json.secret;
    t.error(await t.call('POST', '/ask', { bearer: theirs, body: { need: NEED.none } }), 401, 'invalid_link', 'ask over a link that is not confirmed yet');
    t.error(await t.call('POST', '/join', { bearer: '', body: { ...join, secret: 'cd'.repeat(24) } }), 404, 'not_found', 'a second join with the same token');
    t.eq(me.calls.length, 0, 'calls received before the owner confirmed');
    await t.driver.confirm(true);
    const c = me.calls.find((x) => x.method === 'POST' && x.path === '/suite/confirm');
    t.ok(c, `no POST {api}/confirm arrived after the owner confirmed (received: ${me.calls.map((x) => x.method + ' ' + x.path).join(', ') || 'nothing'})`);
    t.eq(c.authorization, 'Bearer ' + mine, 'Authorization on the confirm call'); t.ok(c.version, 'the confirm call carries no WPP-Version');
    t.status(await t.call('POST', '/ask', { bearer: theirs, body: { need: NEED.none } }), 200, 'ask over the confirmed link');
    const u = await t.call('POST', '/unlink', { bearer: theirs, body: {} }); t.status(u, 200, 'unlink'); t.schema('ok', u.json, 'unlink response');
    t.error(await t.call('POST', '/ask', { bearer: theirs, body: { need: NEED.none } }), 401, 'invalid_link', 'ask after unlink');
  } finally { await me.close(); }
});

// ---------- doors ----------
const rpc = async (t, method, params, id = 1) => { const r = await t.request('POST', t.door, { body: { jsonrpc: '2.0', id, method, params }, headers: { accept: 'application/json, text/event-stream' } }); t.status(r, 200, method); t.ok(r.json && r.json.result, `${method}: no JSON-RPC result (${r.text.slice(0, 120)})`); return r.json.result; };
const said = (res) => (res.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').replace(/\d{3,}/g, '#');
const ALLOWED = ['find_path', 'list_paths', 'pick_path', 'report_outcome', 'withdraw_path', 'close_ask'];
test('door-card', ['DOOR-1', 'DOOR-2'], ['door'], 'a door serves an agent card signed by the installation, without its token', async (t) => {
  const r = await t.request('GET', t.door); t.status(r, 200, 'GET on the door'); t.schema('agent-card', r.json, 'agent card');
  await t.api(); const key = t.shared.discovery.keys && t.shared.discovery.keys.signing && t.shared.discovery.keys.signing.key;
  t.ok(key, 'the discovery document has no signing key'); t.eq(r.json.installationKey, key, 'installationKey');
  t.ok(C.verifyCard(key, r.json), 'the signature of the card does not verify against the installation key');
  const token = new URL(t.door).pathname.split('/').filter(Boolean).pop();
  t.ok(token.length >= 48, 'the door token is shorter than 192 bits in hex'); t.ok(!r.text.includes(token), 'the token appears in the card');
  const closed = await t.request('GET', t.door.slice(0, -4) + (token.endsWith('0000') ? '1111' : '0000')); t.status(closed, 404, 'GET on a door that does not exist');
});
test('door-tools', ['DOOR-3'], ['door'], 'a door offers the four path tools and none that decides for the owner', async (t) => {
  await rpc(t, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'wpp-conformance', version: '1' } });
  const names = ((await rpc(t, 'tools/list', {})).tools || []).map((x) => x.name);
  for (const n of ALLOWED.slice(0, 4)) t.ok(names.includes(n), `the door has no ${n} tool`);
  const extra = names.filter((n) => !ALLOWED.includes(n)); t.ok(!extra.length, `the door has tools outside the specification: ${extra.join(', ')}`);
});
test('door-constant', ['DOOR-4'], ['door'], 'through a door, two asks with no visible path get the same answer', async (t) => {
  if (t.driver) await t.fresh();
  const a = await rpc(t, 'tools/call', { name: 'find_path', arguments: { need: t.driver ? NEED.many : 'someone who tunes church organs' } });
  const b = await rpc(t, 'tools/call', { name: 'find_path', arguments: { need: t.driver ? NEED.none : 'someone who maps underwater caves' } });
  t.ok(!a.isError && !b.isError, `find_path failed: ${said(a.isError ? a : b)}`);
  if (t.driver) t.ok((await t.driver.pending()).length >= 1, 'fixture: the matching need did not reach the owner');
  t.eq(said(a), said(b), 'text of find_path for two asks without a visible path');
  if (a.structuredContent || b.structuredContent) t.eq(rest(a.structuredContent || {}), rest(b.structuredContent || {}), 'structured content of find_path');
});
test('door-http', ['DOOR-5'], ['door'], 'the door token is a bearer secret for the HTTP binding, except for unlink', async (t) => {
  const token = new URL(t.door).pathname.split('/').filter(Boolean).pop();
  t.error(await t.call('GET', '/quest/8123456789012', { bearer: token }), 404, 'not_found', 'status of an unknown quest with the door token');
  t.error(await t.call('POST', '/unlink', { bearer: token, body: {} }), 404, 'not_found', 'unlink with the door token');
  t.status(await t.request('GET', t.door), 200, 'the door after an unlink attempt');
});

module.exports = { tests, NEED };
