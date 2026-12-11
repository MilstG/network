// A minimal Warm Path Protocol node: one person, one file, no database.
//
// It is a second implementation of the protocol, written against the specification and sharing only the signed
// formats (index.js) with the reference installation. It is used three ways:
//   - as a one-person node: your contacts in a JSON file, your decisions through the admin API (or `wpp` on the
//     command line);
//   - as a sandbox peer: with `sandbox: true` it answers, introduces and completes on its own, so that another
//     implementation can be exercised end to end without a person on this side. Never use that with real contacts;
//   - as the engine of the conformance runner (conformance.js).
//
// What it keeps of the protocol's invariants: nothing about a contact leaves this process except "there is a path"
// and its strength; a contact is named only after the owner chose them and they said yes; asks that name or pinpoint
// someone get no answer; silence is sometimes random, and the same for the same candidates.
'use strict';
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const nodePath = require('path');
const dns = require('dns').promises;
const net = require('net');
const W = require('./index.js');

const HOLD_MS = 48 * 3600e3, AVAIL_MS = 14 * 864e5, ASK_MS = 72 * 3600e3, PAIR_MS = 72 * 3600e3;
const LINK_MONTH = 30, PAIR_CAP = 20, MAX_BODY = 100e3;
const JOIN_HOUR = 20, LINK_HOUR = 600, CODE_HOUR = 10; // attempts to pair per address, calls per link, sandbox codes per address
const MAX_LINKS = 500, SANDBOX_DAYS = 7; // a public sandbox forgets: the oldest links past the cap, and anything older than a week
// what a node that is also the protocol's public home serves besides the protocol: the page and the reference files
const SITE = { '/': ['site/index.html', 'text/html; charset=utf-8'], '/SPEC.md': ['SPEC.md', 'text/markdown; charset=utf-8'], '/schemas.json': ['schemas.json', 'application/json'], '/vectors.json': ['vectors.json', 'application/json'], '/context-v1.jsonld': ['context-v1.jsonld', 'application/ld+json'], '/LICENSE': ['LICENSE', 'text/plain; charset=utf-8'] };
const VISIBLE = ['available', 'picked', 'accepted', 'done', 'fruit', 'no_fruit', 'declined', 'expired'];
const LIVE = ['picked', 'accepted'];
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const rnd = (n) => crypto.randomBytes(n).toString('base64url');
const fail = (status, message) => Object.assign(new Error(message), { status });
const CODE = { 400: 'bad_request', 401: 'invalid_link', 403: 'network_off', 404: 'not_found', 409: 'wrong_state', 429: 'rate_limited' };
const STOP = new Set('alguien algun alguna persona personas someone somebody anyone people person that with from para como quien haya sepa sobre este esta those have know about into what which their there'.split(' '));
// words that carry meaning, without accents; a crude stem (the first six letters) so plurals and conjugations meet
const words = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 4 && !STOP.has(w)).map((w) => w.slice(0, 6));
const identifies = (need) => /[^\s@]+@[^\s@]+\.[a-z]{2,}|https?:\/\/|\bwww\.|(^|\s)@\w{3,}|\+?\d(?:[\s().-]?\d){8,}/i.test(String(need || ''));
const jaccard = (a, b) => { const A = new Set(a), B = new Set(b); let i = 0; A.forEach((x) => { if (B.has(x)) i++; }); const u = A.size + B.size - i; return u ? i / u : 0; };
const privateAddr = (ip) => (net.isIPv4(ip) ? /^(10\.|127\.|169\.254\.|192\.168\.|0\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip) : /^(::1$|::$|f[cd]|fe[89ab])/i.test(ip) || /^::ffff:(10\.|127\.|192\.168\.)/i.test(ip));
const pemOf = (raw) => W.pemOfRaw(raw).export({ type: 'spki', format: 'pem' });

function createPeer(opts = {}) {
  const me = { name: W.oneLine(opts.name || 'Sandbox', 80), origin: W.normAud(opts.origin || ''), mode: opts.mode === 'auto' ? 'auto' : 'ask', sandbox: !!opts.sandbox, noise: opts.noise == null ? 0.08 : +opts.noise };
  const now = () => (opts.now ? opts.now() : Date.now());
  let st = { keys: { req: W.newKeyPair(), doc: W.newKeyPair(), agent: W.newKeyPair() }, secret: rnd(24), links: [], quests: [], asks: [], log: [], n: 0 };
  if (opts.file && fs.existsSync(opts.file)) st = { ...st, ...JSON.parse(fs.readFileSync(opts.file, 'utf8')) };
  // If the state cannot be written (a volume this user may not write to), the node keeps working from memory and says so once
  let saveFailed = false;
  const save = () => { if (!opts.file || saveFailed) return; try { const dir = nodePath.dirname(opts.file); if (!fs.existsSync(dir)) fs.mkdirSync(dir); fs.writeFileSync(opts.file, JSON.stringify(st), { mode: 0o600 }); } catch (e) { saveFailed = true; if (opts.log) opts.log('state not saved (' + e.message + '): this node will forget everything when it restarts'); } };
  const contacts = () => (opts.contacts || []).filter((c) => c && c.name && !c.private);
  const newId = (used) => { let id; do { id = crypto.randomInt(1e6, 2 ** 31 - 1); } while (used.includes(id)); return id; };
  const seen = new Map(); // signatures already used, so a request cannot be sent twice
  // a counter per key and hour: who tries too often waits
  const hits = new Map();
  const limited = (key, max) => { const t = now(); for (const [k, v] of hits) if (v.until < t) hits.delete(k); const h = hits.get(key) || { n: 0, until: t + 3600e3 }; h.n++; hits.set(key, h); return h.n > max; };
  const addrOf = (req) => (opts.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';
  // a sandbox open to anyone keeps little and for a short time
  function prune() {
    const old = now() - SANDBOX_DAYS * 864e5;
    st.links = st.links.filter((l) => !(l.status === 'pending' && now() - l.at > PAIR_MS));
    if (me.sandbox) { st.quests = st.quests.filter((q) => q.at > old); st.asks = st.asks.filter((a) => a.at > old); st.links = st.links.filter((l) => l.at > old || l.keep); }
    if (st.links.length > MAX_LINKS) { const drop = new Set(st.links.slice().sort((a, b) => a.at - b.at).slice(0, st.links.length - MAX_LINKS).map((l) => l.id)); st.links = st.links.filter((l) => !drop.has(l.id)); st.quests = st.quests.filter((q) => !drop.has(q.link)); }
  }

  // ---------- calling another installation ----------
  async function request(url, o = {}) {
    const u = new URL(url);
    if (!opts.allowLocal) { if (u.protocol !== 'https:') throw new Error('only https'); const addrs = await dns.lookup(u.hostname, { all: true }); if (!addrs.length || addrs.some((a) => privateAddr(a.address))) throw new Error('not a public address'); }
    const r = await fetch(url, { method: o.method || 'GET', headers: o.headers, body: o.body, redirect: 'error', signal: AbortSignal.timeout(8000) });
    const text = await r.text(); if (text.length > 1e6) throw new Error('response too large');
    let json = {}; try { json = JSON.parse(text); } catch (_) { /* not JSON */ }
    return { status: r.status, ok: r.ok, json, headers: r.headers };
  }
  const cards = new Map();
  async function cardOf(url, fresh = false) {
    const k = W.normAud(url); const hit = cards.get(k); if (!fresh && hit && now() - hit.at < 3600e3) return hit.card;
    let card = null; try { const r = await request(k + '/.well-known/wpp.json'); if (r.ok && Array.isArray(r.json.wpp)) card = r.json; } catch (_) { /* no card: an installation of before */ }
    cards.set(k, { card, at: now() }); return card;
  }
  const cardKey = (card) => (card && card.keys && card.keys.requests && W.RAW_KEY.test(String(card.keys.requests.key || '')) ? card.keys.requests.key : '');
  async function raw(link, method, path, body, bearer = false) {
    const url = link.url + '/api/fed' + path; const text = body ? JSON.stringify(body) : undefined;
    const headers = { 'content-type': 'application/json', 'wpp-version': W.WPP_VERSION };
    if (link.sig && !link.sig.pending && !bearer) Object.assign(headers, W.signRequest({ kid: W.keyId(st.keys.req.pub), priv: st.keys.req.priv }, { method, url, body: text, link: link.sig.out }));
    else headers.authorization = 'Bearer ' + link.out;
    const r = await request(url, { method, headers, body: text });
    if (!r.ok) throw Object.assign(new Error(r.json.error || 'the other installation answered ' + r.status), { status: r.status, code: r.json.code });
    return W.responseToWire(r.json); // a peer of before answers with the 0.x values: here everything is 1.0
  }
  // move a link from its pairing secret to signed requests, when the other side can (§5.5)
  async function ensureSigned(link) {
    if (link.sig && !link.sig.pending) return;
    const card = await cardOf(link.url); if (!W.supportsIn(card, 'signatures') || !cardKey(card) || !link.out) return;
    link.handle = link.handle || rnd(16);
    const r = await raw(link, 'POST', '/rotate', { key: st.keys.req.pub, link: link.handle }, true);
    if (r.key !== cardKey(card) || !W.HANDLE.test(String(r.link || ''))) throw new Error('the key the other installation gave is not the one its address publishes');
    link.sig = { peerKey: r.key, out: r.link, in: link.handle }; delete link.out; save();
  }
  async function call(link, method, path, body) {
    if (link.status !== 'active') throw new Error('link not active');
    await ensureSigned(link).catch((e) => log('signatures:', e.message));
    const out = await raw(link, method, path, body);
    if (link.sig && !link.sig.pending && link.inHash) { delete link.inHash; save(); } // our signed request got through: their secret is no longer needed here
    return out;
  }
  const log = (...a) => { if (opts.log) opts.log(...a); };

  // ---------- pairing (§5.1) ----------
  function newCode() {
    prune(); const token = rnd(18); const link = { id: ++st.n, status: 'pending', tokenHash: sha256(token), at: now() };
    st.links.push(link); save();
    return { id: link.id, code: Buffer.from(JSON.stringify({ u: me.origin, t: token })).toString('base64url') };
  }
  async function join(code) {
    let c; try { c = JSON.parse(Buffer.from(String(code || '').trim(), 'base64url').toString('utf8')); } catch (_) { throw fail(400, 'not a pairing code'); }
    if (!c || typeof c.u !== 'string' || typeof c.t !== 'string') throw fail(400, 'not a pairing code');
    const mine = crypto.randomBytes(24).toString('hex'); const url = W.normAud(c.u);
    const r = await request(url + '/api/fed/join', { method: 'POST', headers: { 'content-type': 'application/json', 'wpp-version': W.WPP_VERSION }, body: JSON.stringify({ token: c.t, url: me.origin, secret: mine, name: me.name, kind: 'person' }) });
    if (!r.ok || !r.json.secret) throw fail(400, r.json.error || 'the other installation did not accept the code');
    const link = { id: ++st.n, status: r.json.pending === true ? 'waiting' : 'active', url, out: String(r.json.secret), inHash: sha256(mine), name: W.oneLine(r.json.name, 80), peerComm: r.json.kind === 'community', at: now() };
    st.links.push(link); save(); return { id: link.id, name: link.name, pending: link.status === 'waiting' };
  }
  async function confirm(id, ok = true) {
    const link = st.links.find((l) => l.id === +id && l.status === 'confirm'); if (!link) throw fail(404, 'no such request');
    if (!ok) { await raw(link, 'POST', '/unlink', undefined, true).catch(() => {}); st.links = st.links.filter((l) => l !== link); save(); return { ok: true }; }
    link.status = 'active'; save(); await raw(link, 'POST', '/confirm', undefined, true).catch(() => {});
    return { ok: true, name: link.name };
  }

  // ---------- answering (§6) ----------
  function candidatesFor(need) {
    const nw = words(need); const cs = contacts();
    if (identifies(need) || cs.some((c) => { const w = words(c.name); return w.length >= 2 && w.every((x) => nw.includes(x)); })) return { probe: true, list: [] };
    const list = cs.map((c, i) => ({ i, score: nw.filter((w) => words(c.what).includes(w)).length, close: !!c.close })).filter((x) => x.score >= Math.min(2, nw.length)).sort((a, b) => b.close - a.close || b.score - a.score).slice(0, 6);
    return { probe: false, list };
  }
  const silent = (list) => me.noise > 0 && crypto.createHmac('sha256', st.secret).update(list.map((x) => x.i).sort((a, b) => a - b).join(',')).digest().readUInt32BE(0) / 0xffffffff < me.noise;
  function fedAsk(link, b) {
    const need = W.normNeed(b.need); const tks = words(need);
    if (need.length < 8 || !tks.length) throw fail(400, 'describe who you need to reach (8 to 300 characters)');
    let seeker = null; if (b.seeker != null) { seeker = W.verifyAsk(b.seeker, need, now()); if (!seeker) throw fail(400, 'the seeker signature is not valid'); }
    if (b.idem && /^[\w-]{8,64}$/.test(String(b.idem))) { const prev = st.quests.find((q) => q.link === link.id && q.idem === b.idem); if (prev) return { qid: prev.pid, offers: prev.offers.filter((o) => VISIBLE.includes(o.state)).map(wire) }; }
    const month = new Date(now()).toISOString().slice(0, 7);
    if (st.quests.filter((q) => q.link === link.id && new Date(q.at).toISOString().slice(0, 7) === month).length >= LINK_MONTH) throw fail(429, 'that installation already made its asks of this month');
    const anon = !!(seeker && seeker.nameHash);
    const direct = +b.hop === 1 && (!seeker || seeker.aud === me.origin);
    const behalf = anon ? '' : W.oneLine(seeker && (!direct || b.behalf) ? seeker.name : b.behalf, 80);
    const q = { pid: crypto.randomInt(2 ** 32, 2 ** 47), link: link.id, need, behalf, at: now(), offers: [], ...(anon ? { anon: true } : {}), ...(seeker ? { seeker: { key: seeker.key, ...(seeker.nameHash ? { nameHash: seeker.nameHash } : { name: seeker.name }) } } : {}), ...(b.idem ? { idem: String(b.idem) } : {}) };
    // memory of asks: the per-pair cap, and "already said no to something like this" (§6.1 rules 3 and 4)
    const since = now() - 30 * 864e5; const logs = st.log.filter((l) => l.link === link.id && l.at > since);
    const found = candidatesFor(need); const dup = logs.find((l) => jaccard(l.tokens, tks) >= 0.6);
    let answer = logs.length < PAIR_CAP && !(dup && !dup.answer) && !found.probe && found.list.length > 0;
    if (answer && !dup && silent(found.list)) answer = false;
    st.log.push({ link: link.id, tokens: tks, answer, at: now() }); st.log = st.log.filter((l) => l.at > now() - 60 * 864e5);
    if (answer) {
      const auto = me.sandbox || (me.mode === 'auto' && found.list.length >= 2);
      q.offers.push({ id: newId([]), state: auto ? 'available' : 'asking', strength: found.list.some((x) => x.close) ? 'close' : 'acquaintance', hops: 1, cands: found.list.map((x) => x.i), ...(auto ? { until: now() + AVAIL_MS } : { until: now() + ASK_MS }) });
    }
    st.quests.push(q); save();
    return { qid: q.pid, offers: q.offers.filter((o) => VISIBLE.includes(o.state)).map(wire) };
  }
  // what travels of an offer (§5.3): nothing about who the candidates are
  const wire = (o) => ({ id: o.id, state: o.state, strength: o.strength, hops: o.hops, deadline: o.deadline ? new Date(o.deadline).toISOString() : null, revealed: o.revealed || null, why: '', whyCode: o.whyCode || '', ...(o.state === 'fruit' && o.receipt ? { receipt: W.withCountersigs(o.receipt, o.cs) } : {}) });
  const questOf = (link, qid) => { const q = st.quests.find((x) => x.link === link.id && x.pid === +qid); if (!q) throw fail(404, 'no such ask'); return q; };
  function expire(q) {
    for (const o of q.offers) {
      if (o.state === 'asking' && now() > o.until) o.state = 'hidden';
      else if (o.state === 'available' && now() > o.until) Object.assign(o, { state: 'expired', whyCode: 'lapsed' });
      else if (o.state === 'picked' && now() > o.deadline) Object.assign(o, { state: 'expired', whyCode: 'timeout' });
    }
  }
  const fedQuest = (link, qid) => { const q = questOf(link, qid); expire(q); save(); return { offers: q.offers.filter((o) => VISIBLE.includes(o.state)).map(wire) }; };
  function fedPick(link, qid, b) {
    const q = questOf(link, qid); expire(q); const o = q.offers.find((x) => x.id === +(b || {}).o);
    if (!o || o.state !== 'available' || q.offers.some((x) => x !== o && LIVE.includes(x.state))) throw fail(409, 'that path cannot be picked now');
    if (q.anon && !q.behalf) { const name = W.revealedName(q.seeker, (b || {}).seeker); if (!name) throw fail(400, 'the name of the person looking is missing'); q.behalf = name; }
    Object.assign(o, { state: 'picked', deadline: now() + HOLD_MS, pickedAt: now() });
    if (me.sandbox) { introduce(q.pid, o.id, 0); targetAnswer(o.token, true); complete(q.pid, o.id); }
    save(); return wire(o);
  }
  function fedWithdraw(link, qid, b) {
    const q = questOf(link, qid); const o = q.offers.find((x) => x.id === +(b || {}).o);
    if (!o || !LIVE.includes(o.state) || o.targetYes) throw fail(409, 'that pick can no longer be withdrawn');
    Object.assign(o, { state: 'declined', whyCode: 'withdrawn' }); delete o.deadline; delete o.token; save(); return wire(o);
  }
  function fedOutcome(link, qid, b) {
    const q = questOf(link, qid); const o = q.offers.find((x) => x.id === +(b || {}).o); const ok = !!(b || {}).ok;
    const out = () => ({ ok: true, state: o.state, ...(o.receipt ? { receipt: W.withCountersigs(o.receipt, o.cs), ...(o.scred ? { cred: o.scred } : {}) } : {}) });
    if (o && o.state === (ok ? 'fruit' : 'no_fruit')) return out(); // a repeat gets the same answer
    if (!o || o.state !== 'done') throw fail(409, 'that introduction is not done yet');
    o.state = ok ? 'fruit' : 'no_fruit';
    if (ok) {
      // the receipt: signed here, where the introduction was made. It names no target (§10.1).
      const tkey = W.newKeyPair(); const day = new Date(now()).toISOString().slice(0, 10); const seekerPub = q.seeker && q.seeker.key;
      o.receipt = W.signDoc(st.keys.doc, { type: W.RECEIPT_TYPE, id: 'rc_' + rnd(9), issuer: me.origin, seekerAt: link.url, from: q.behalf || (q.seeker && q.seeker.name) || link.name || '', connector: me.name, via: [], topic: words(q.need)[0] || '', introducedOn: new Date(o.doneAt || now()).toISOString().slice(0, 10), confirmedOn: day, outcome: 'fruit', ...(seekerPub ? { seekerKey: W.thumbprint(seekerPub) } : {}), targetKey: W.thumbprint(tkey.pub) }, now());
      o.cs = {}; if (o.targetSaid) o.cs.t = W.countersign(tkey, o.receipt, 'target', now()); else o.tkey = tkey;
      if (seekerPub) o.scred = W.signDoc(st.keys.doc, { type: W.CRED_TYPE, id: 'cr_' + rnd(9), issuer: me.origin, role: 'seeker', topic: words(q.need)[0] || '', month: day.slice(0, 7), holder: W.thumbprint(seekerPub) }, now());
    }
    save(); return out();
  }
  function fedCountersign(link, qid, b) {
    const q = questOf(link, qid); const o = q.offers.find((x) => x.id === +(b || {}).o); if (!o || !o.receipt) throw fail(404, 'no receipt for that path');
    const s = String((b || {}).s || ''); const c = s.length < 1500 && W.countersigned(W.verifyReceipt(pemOf(st.keys.doc.pub), o.receipt), W.withCountersigs(o.receipt, { s }));
    if (!c || !c.seeker) throw fail(409, 'that signature is not from the person who was looking');
    if (!o.cs.s) { o.cs.s = s; save(); }
    return { ok: true, receipt: W.withCountersigs(o.receipt, o.cs) };
  }
  const fedClose = (link, qid) => { const q = questOf(link, qid); q.closed = true; q.offers.forEach((o) => { if (o.state === 'asking') o.state = 'hidden'; }); save(); return { ok: true }; };

  // ---------- the owner's decisions (I4: a person decides) ----------
  const mine = (pid, oid) => { const q = st.quests.find((x) => x.pid === +pid); const o = q && q.offers.find((x) => x.id === +oid); if (!o) throw fail(404, 'no such path'); return { q, o }; };
  const cardsOf = (o) => (o.cands || []).map((i, n) => ({ n, name: (contacts()[i] || {}).name || '', what: (contacts()[i] || {}).what || '' }));
  function inbox() {
    const out = [];
    for (const q of st.quests) { expire(q); const link = st.links.find((l) => l.id === q.link) || {}; const who = q.behalf || (q.anon ? (link.peerComm ? 'Someone from ' : 'A contact of ') + (link.name || '') : link.name || '');
      for (const o of q.offers) {
        if (o.state === 'asking') out.push({ kind: 'pre', q: q.pid, o: o.id, need: q.need, who, candidates: cardsOf(o) });
        else if (o.state === 'picked') out.push({ kind: 'hold', q: q.pid, o: o.id, need: q.need, who, candidates: cardsOf(o), deadline: new Date(o.deadline).toISOString() });
        else if (o.state === 'accepted') out.push({ kind: 'wait', q: q.pid, o: o.id, need: q.need, who, target: (contacts()[o.cand] || {}).name || '', link: '/t/' + o.token, said: o.targetYes ? 'yes' : '' });
      } }
    return out;
  }
  // say (or not) that there is a path
  function decide(pid, oid, ok) { const { o } = mine(pid, oid); if (o.state !== 'asking') throw fail(409, 'already decided'); Object.assign(o, ok ? { state: 'available', until: now() + AVAIL_MS } : { state: 'hidden' }); save(); return { ok: true, state: o.state }; }
  // choose whom to introduce (n: position among the candidates), or decline
  function introduce(pid, oid, n, why) {
    const { o } = mine(pid, oid); if (o.state !== 'picked') throw fail(409, 'nothing to answer there');
    if (n == null || n === false) { Object.assign(o, { state: 'declined', whyCode: why === 'spam' ? 'not_worth_passing' : 'no_fit' }); delete o.deadline; save(); return { ok: true, state: o.state }; }
    const cand = (o.cands || [])[+n]; if (cand == null || !contacts()[cand]) throw fail(400, 'choose whom to introduce');
    Object.assign(o, { state: 'accepted', cand, token: rnd(16), acceptedAt: now() }); delete o.deadline; save();
    return { ok: true, state: o.state, link: '/t/' + o.token };
  }
  // the target answers from their own link (I3: nobody is named before this)
  function byToken(token) { for (const q of st.quests) for (const o of q.offers) if (o.token && o.token === token) return { q, o }; return null; }
  function targetAnswer(token, yes) {
    const hit = byToken(token); if (!hit) throw fail(404, 'this link no longer exists'); const { o } = hit;
    if (o.state === 'accepted') { if (yes) o.targetYes = true; else { Object.assign(o, { state: 'declined', whyCode: 'target_declined' }); delete o.token; } }
    else if (['done', 'fruit', 'no_fruit'].includes(o.state) && yes === 'useful') { o.targetSaid = true; if (o.receipt && o.tkey && !o.cs.t) { o.cs.t = W.countersign(o.tkey, o.receipt, 'target', now()); delete o.tkey; } }
    save(); return { ok: true, state: o.state };
  }
  // the owner made the introduction: now, and only now, names are revealed
  function complete(pid, oid) {
    const { o } = mine(pid, oid); if (o.state !== 'accepted' || !o.targetYes) throw fail(409, 'the person has not said yes');
    Object.assign(o, { state: 'done', doneAt: now(), revealed: { holder: me.name, target: W.oneLine((contacts()[o.cand] || {}).name, 80) } }); save(); return { ok: true, state: o.state };
  }

  // ---------- looking for someone ----------
  async function ask(need0, brief = {}) {
    const need = W.normNeed(need0); if (need.length < 8) throw fail(400, 'describe who you need to reach');
    const a = { id: ++st.n, need, at: now(), remotes: [], offers: [] };
    await Promise.all(st.links.filter((l) => l.status === 'active' && l.url).map(async (link) => {
      try {
        await ensureSigned(link).catch(() => {});
        const seeker = W.signAsk(W.derivedKey(st.keys.agent, link.url), { need, name: me.name, aud: link.url }, now());
        const r = await call(link, 'POST', '/ask', { idem: rnd(12), need, hop: 1, behalf: '', brief: W.briefToWire(brief), seeker });
        if (!Number.isInteger(r.qid)) return; a.remotes.push({ link: link.id, qid: r.qid }); merge(a, link, r.qid, r.offers);
      } catch (e) { log('ask:', e.message); }
    }));
    st.asks.push(a); save(); return view(a);
  }
  function merge(a, link, qid, offers) {
    (Array.isArray(offers) ? offers : []).filter((ro) => ro && Number.isInteger(ro.id) && VISIBLE.includes(ro.state)).slice(0, 10).forEach((ro) => {
      let o = a.offers.find((x) => x.link === link.id && x.rq === qid && x.ro === ro.id);
      if (!o) { o = { id: newId(a.offers.map((x) => x.id)), link: link.id, rq: qid, ro: ro.id }; a.offers.push(o); }
      if (['fruit', 'no_fruit'].includes(o.state)) { if (o.receipt && typeof ro.receipt === 'string') adoptTarget(o, ro.receipt); return; }
      Object.assign(o, { state: ro.state, strength: ro.strength === 'close' ? 'close' : 'acquaintance', hops: ro.hops === 2 ? 2 : 1, whyCode: String(ro.whyCode || ''), revealed: ro.revealed && typeof ro.revealed === 'object' ? { holder: W.oneLine(ro.revealed.holder, 80), target: W.oneLine(ro.revealed.target, 80) } : null });
    });
  }
  const view = (a) => ({ id: a.id, need: a.need, offers: a.offers.map((o) => ({ id: o.id, by: (st.links.find((l) => l.id === o.link) || {}).name || '', state: o.state, strength: o.strength, hops: o.hops, revealed: o.revealed, whyCode: o.whyCode, ...(o.receipt ? { receipt: W.withCountersigs(o.receipt, o.cs), signed: W.countersigned(o.payload, W.withCountersigs(o.receipt, o.cs)) } : {}) })) });
  async function sync() {
    for (const a of st.asks) for (const r of a.remotes) { const link = st.links.find((l) => l.id === r.link); if (!link || link.status !== 'active') continue; try { merge(a, link, r.qid, (await call(link, 'GET', `/quest/${r.qid}`)).offers); } catch (e) { log('sync:', e.message); } }
    save(); return st.asks.map(view);
  }
  const offerOf = (aid, oid) => { const a = st.asks.find((x) => x.id === +aid); const o = a && a.offers.find((x) => x.id === +oid); if (!o) throw fail(404, 'no such path'); return { a, o, link: st.links.find((l) => l.id === o.link) }; };
  async function pick(aid, oid) { const { a, o, link } = offerOf(aid, oid); const r = await call(link, 'POST', `/quest/${o.rq}/pick`, { o: o.ro }); o.state = r.state || 'picked'; o.picked = true; save(); return view(a); }
  async function withdraw(aid, oid) { const { a, o, link } = offerOf(aid, oid); await call(link, 'POST', `/quest/${o.rq}/withdraw`, { o: o.ro }); Object.assign(o, { state: 'declined', whyCode: 'withdrawn' }); save(); return view(a); }
  async function issuerKey(link) { const r = await request(link.url + '/api/public/receipts/key'); if (!r.ok || typeof r.json.key !== 'string') throw new Error('could not read the issuer key'); crypto.createPublicKey(r.json.key); return r.json.key; }
  // say whether it was useful; if it was, keep the receipt the other installation signs and countersign it (§10.2)
  async function outcome(aid, oid, ok) {
    const { a, o, link } = offerOf(aid, oid); if (o.state !== 'done') throw fail(409, 'that introduction is not done yet');
    const r = await call(link, 'POST', `/quest/${o.rq}/outcome`, { o: o.ro, ok: !!ok }); o.state = ok ? 'fruit' : 'no_fruit';
    if (ok && typeof r.receipt === 'string' && r.receipt.length < 8000) {
      const sp = W.splitReceipt(r.receipt); const p = W.verifyReceipt(await issuerKey(link), sp.text); const key = W.derivedKey(st.keys.agent, link.url);
      if (p && p.type === W.RECEIPT_TYPE && p.seekerKey === W.fingerprint(p, key.pub) && (!p.issuer || W.normAud(p.issuer) === link.url) && p.from === me.name && (!o.revealed || p.connector === o.revealed.holder) && !st.asks.some((x) => x.offers.some((y) => y.payload && y.payload.id === p.id))) {
        Object.assign(o, { receipt: sp.text, payload: p, cs: { s: W.countersign(key, sp.text, 'seeker', now()) } }); if (sp.t) adoptTarget(o, r.receipt);
        if (typeof r.cred === 'string') o.cred = r.cred;
        await call(link, 'POST', `/quest/${o.rq}/countersign`, { o: o.ro, s: o.cs.s }).catch((e) => log('countersign:', e.message));
      }
    }
    save(); return view(a);
  }
  function adoptTarget(o, full) { const sp = W.splitReceipt(full); if (!sp.t || sp.text !== o.receipt || o.cs.t === sp.t.raw) return; const c = W.countersigned(o.payload, W.withCountersigs(o.receipt, { t: sp.t.raw })); if (c && c.target && (!o.cs.t || c.targetOwn)) o.cs.t = sp.t.raw; }

  // ---------- the HTTP binding (§5) ----------
  const card = () => ({ wpp: ['1.0'], installation: me.origin, features: ['reason-codes', 'idempotency', 'close', 'unlink', 'withdraw', 'confirm', 'signatures', 'signed-asks', 'remote-receipts', 'countersigned-receipts', 'late-name', 'neutral-wire', 'jose', 'receipts', 'credentials'],
    limits: { hops: 1, asksPerMonth: LINK_MONTH, pairAsksPer30Days: PAIR_CAP, needChars: [8, 300] },
    keys: { requests: { alg: 'Ed25519', key: st.keys.req.pub, kid: W.keyId(st.keys.req.pub), jwk: W.jwkOf(st.keys.req.pub) }, receipts: { alg: 'Ed25519', key: st.keys.doc.pub, pem: pemOf(st.keys.doc.pub), jwk: W.jwkOf(st.keys.doc.pub), thumbprint: W.thumbprint(st.keys.doc.pub) }, jwks: me.origin + '/.well-known/jwks.json' }, verify: me.origin + '/api/public/receipts/verify' });
  async function linkFor(req, rawBody) {
    const h = req.headers;
    if (h['signature-input']) {
      const link = st.links.find((l) => ['active', 'waiting'].includes(l.status) && l.sig && l.sig.in === h['wpp-link']); if (!link) return null;
      const v = W.verifyRequest(link.sig.peerKey, { method: req.method, urls: [me.origin + req.url], body: rawBody, headers: h }, now()) || (link.sig.prevKey && W.verifyRequest(link.sig.prevKey, { method: req.method, urls: [me.origin + req.url], body: rawBody, headers: h }, now()));
      if (!v) return null;
      for (const [k, t] of seen) if (t < now()) seen.delete(k);
      if (seen.has(v.sig)) return null; seen.set(v.sig, now() + 2 * W.SIG_WINDOW_S * 1000);
      if (link.sig.pending || link.inHash || link.out || link.status === 'waiting') { delete link.sig.pending; delete link.inHash; delete link.out; link.status = 'active'; save(); } // a signed request arrived: the secrets are done
      return Object.assign(Object.create(link), { signed: true, row: link });
    }
    const tok = (String(h.authorization || '').match(/^Bearer\s+(\S+)/i) || [])[1]; if (!tok) return null;
    const link = st.links.find((l) => ['active', 'waiting'].includes(l.status) && l.inHash && l.inHash === sha256(tok)); if (!link) return null;
    if (link.status === 'waiting') { link.status = 'active'; save(); } // the other side only calls after confirming
    return Object.assign(Object.create(link), { row: link });
  }
  async function fedJoin(b) {
    const link = st.links.find((l) => l.status === 'pending' && l.tokenHash === sha256(String(b.token || '')) && now() - l.at < PAIR_MS); if (!link) throw fail(404, 'that code was already used or does not exist');
    let url; try { url = new URL(String(b.url)); } catch (_) { throw fail(400, 'not an address'); }
    if (!/^[0-9a-f]{32,200}$/.test(String(b.secret || ''))) throw fail(400, 'bad request');
    const secret = crypto.randomBytes(24).toString('hex');
    Object.assign(link, { status: 'confirm', url: W.normAud(url.origin), out: String(b.secret), inHash: sha256(secret), name: W.oneLine(b.name, 80), peerComm: b.kind === 'community' }); delete link.tokenHash; save();
    if (opts.autoConfirm || me.sandbox) setTimeout(() => confirm(link.id, true).catch((e) => log('confirm:', e.message)), 50);
    return { secret, name: me.name, pending: true, kind: 'person' };
  }
  async function fedRotate(link, b) {
    const key = String((b || {}).key || ''); if (!W.RAW_KEY.test(key)) throw fail(400, 'bad request');
    const published = cardKey(await cardOf(link.url, true)); const row = link.row;
    if (link.signed) { if (published && published !== key) throw fail(409, 'that key is not the one that address publishes'); if (row.sig.peerKey !== key) { row.sig.prevKey = row.sig.peerKey; row.sig.peerKey = key; save(); } return { ok: true }; }
    if (published !== key) throw fail(409, 'that key is not the one that address publishes');
    const out = String((b || {}).link || ''); if (!W.HANDLE.test(out)) throw fail(400, 'bad request');
    row.handle = row.handle || rnd(16); row.sig = { peerKey: key, out, in: row.handle, ...(row.sig && !row.sig.pending ? {} : { pending: true }) }; save();
    return { key: st.keys.req.pub, link: row.handle };
  }
  const page = (title, body) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><body style="font:16px system-ui;max-width:480px;margin:40px auto;padding:0 20px"><h1 style="font-size:22px">${title}</h1>${body}`;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  async function handle(req, res) {
    const send = (status, body, type = 'application/json') => { res.writeHead(status, { 'content-type': type, ...(opts.site ? { 'access-control-allow-origin': '*' } : {}), 'wpp-version': W.WPP_VERSION, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
    try {
      const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size > MAX_BODY) throw fail(400, 'too large'); chunks.push(c); }
      const rawBody = Buffer.concat(chunks); const pathname = req.url.split('?')[0]; let body = {};
      if (rawBody.length && /json/.test(String(req.headers['content-type'] || ''))) { try { body = JSON.parse(rawBody.toString('utf8')); } catch (_) { throw fail(400, 'not JSON'); } if (!body || typeof body !== 'object') body = {}; }
      const is = (m, p) => req.method === m && path === p; let m; const path = pathname;
      if (is('GET', '/.well-known/wpp.json')) return send(200, card());
      // the public home: the page and the reference files (only when this node was asked to serve them)
      if (opts.site && req.method === 'GET' && SITE[path]) { const [file, type] = SITE[path]; return send(200, fs.readFileSync(nodePath.join(__dirname, file), 'utf8'), type); }
      // a sandbox anyone can try: a pairing code on request, since there is no owner here to hand one out
      if (is('GET', '/sandbox/code')) {
        if (!(me.sandbox && opts.openPairing)) throw fail(404, 'not found');
        if (limited('code|' + addrOf(req), CODE_HOUR)) throw fail(429, 'too many codes for one address: try again in an hour');
        return send(200, { ...newCode(), origin: me.origin, expiresInHours: PAIR_MS / 3600e3, note: 'A sandbox: it answers and introduces on its own, with made-up contacts. Do not send it real needs or names.' });
      }
      if (is('GET', '/.well-known/jwks.json')) return send(200, W.jwks([{ raw: st.keys.doc.pub }, { raw: st.keys.req.pub }]));
      if (is('GET', '/api/public/receipts/key')) return send(200, { alg: 'Ed25519', key: pemOf(st.keys.doc.pub) });
      if (is('POST', '/api/public/receipts/verify')) { const text = String(body.receipt || ''); const p = W.verifyReceipt(pemOf(st.keys.doc.pub), W.splitReceipt(text).text); const cs = p && W.countersigned(p, text); return send(200, p ? { valid: true, receipt: p, ...(cs ? { countersigned: cs } : {}) } : { valid: false }); }
      // the target's own link: who is asking and why, and two buttons. No account, no name shared before a yes.
      if ((m = /^\/t\/([\w-]{16,40})$/.exec(path))) {
        const hit = byToken(m[1]); if (!hit) return send(404, page('This link no longer exists', ''), 'text/html');
        if (req.method === 'POST') { const a = new URLSearchParams(rawBody.toString('utf8')).get('a'); targetAnswer(m[1], a === 'useful' ? 'useful' : a === 'yes'); return send(200, page('Thank you', '<p>Noted.</p>'), 'text/html'); }
        const { q, o } = hit; const who = esc(q.behalf || (q.seeker && q.seeker.name) || (st.links.find((l) => l.id === q.link) || {}).name || 'Someone'); const btn = (a, t) => `<button name="a" value="${a}" style="font:inherit;padding:12px 16px;margin:6px 6px 0 0">${t}</button>`;
        const form = o.state === 'accepted' ? btn('yes', 'Yes, introduce me') + btn('no', 'Not now') : ['done', 'fruit', 'no_fruit'].includes(o.state) && !o.targetSaid ? '<p>Was this introduction useful?</p>' + btn('useful', 'Yes, it was') : '';
        return send(200, page(`${esc(me.name)} would like to introduce you to someone`, `<p><b>${who}</b> is looking for: ${esc(q.need)}</p><p>Your name has not been shared. It is only shared if you say yes.</p><form method="post">${form}</form>`), 'text/html');
      }
      if (path.startsWith('/admin/')) {
        if (!opts.adminToken || req.headers.authorization !== 'Bearer ' + opts.adminToken) throw fail(401, 'not allowed');
        const A = { state: () => ({ name: me.name, origin: me.origin, links: st.links.map((l) => ({ id: l.id, name: l.name || '', url: l.url || '', status: l.status })), inbox: inbox(), asks: st.asks.map(view) }), code: () => newCode(), join: () => join(body.code), confirm: () => confirm(body.link, body.ok !== false), ask: () => ask(body.need, body.brief), sync: () => sync(), pick: () => pick(body.ask, body.path), withdraw: () => withdraw(body.ask, body.path), outcome: () => outcome(body.ask, body.path, body.useful === true), decide: () => decide(body.q, body.o, body.ok === true), introduce: () => introduce(body.q, body.o, body.decline ? null : body.candidate, body.why), complete: () => complete(body.q, body.o) };
        const fn = A[path.slice(7)]; if (!fn) throw fail(404, 'no such command'); return send(200, await fn());
      }
      if (is('POST', '/api/fed/join')) { if (limited('join|' + addrOf(req), JOIN_HOUR)) throw fail(429, 'too many attempts'); return send(200, await fedJoin(body)); }
      if (path.startsWith('/api/fed/')) {
        const link = await linkFor(req, rawBody); if (!link) throw fail(401, 'invalid link');
        if (limited('link|' + link.id, LINK_HOUR)) throw fail(429, 'too many requests over this link');
        if (is('POST', '/api/fed/confirm')) return send(200, { ok: true });
        if (is('POST', '/api/fed/unlink')) { st.links = st.links.filter((l) => l !== link.row); save(); return send(200, { ok: true }); }
        if (is('POST', '/api/fed/rotate')) return send(200, await fedRotate(link, body));
        if (is('POST', '/api/fed/ask')) return send(200, fedAsk(link, body));
        if ((m = /^\/api\/fed\/quest\/(\d{1,16})(?:\/(pick|outcome|withdraw|countersign|close))?$/.exec(path))) {
          if (!m[2] && req.method === 'GET') return send(200, fedQuest(link, m[1]));
          if (req.method === 'POST' && m[2]) return send(200, { pick: fedPick, outcome: fedOutcome, withdraw: fedWithdraw, countersign: fedCountersign, close: fedClose }[m[2]](link, m[1], body));
        }
      }
      throw fail(404, 'not found');
    } catch (e) { const s = e.status || 500; if (!e.status) log('error:', e.stack || e.message); if (s === 429) res.setHeader('retry-after', '3600'); send(s, { error: e.status ? e.message : 'error', code: CODE[s] || 'error' }); }
  }
  const server = http.createServer(handle);
  const listen = (port = opts.port || 0) => new Promise((ok, no) => { server.once('error', no); server.listen(port, opts.host || '127.0.0.1', () => { if (!me.origin) me.origin = 'http://localhost:' + server.address().port; ok(server.address().port); }); });
  const close = () => new Promise((ok) => { server.closeAllConnections && server.closeAllConnections(); server.close(() => ok()); });
  return { listen, close, card, newCode, join, confirm, inbox, decide, introduce, complete, targetAnswer, ask, sync, pick, withdraw, outcome, call, links: () => st.links, quests: () => st.quests, asks: () => st.asks.map(view), keys: () => st.keys, get origin() { return me.origin; }, get name() { return me.name; } };
}
module.exports = { createPeer, words };
