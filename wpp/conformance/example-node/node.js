'use strict';
// A minimal WPP node, in memory, with one owner and a fixed network. It exists so the conformance suite has
// something to run against and so each test can be shown to fail when the rule it checks is broken (see `faults`).
// It is an example of the wire behaviour, not a product: matching is a word overlap, nothing is stored, and the
// owner's decisions arrive through the functions at the bottom instead of a screen.
const http = require('http');
const crypto = require('crypto');
const C = require('../lib/crypto');

const VERSION = '1.0-draft.1';
const H = 3600e3, D = 24 * H;
const ASK_MS = 72 * H, AVAIL_MS = 14 * D, HOLD_MS = 48 * H, ACCEPT_MS = 21 * D, PAIR_MS = 72 * H, LOG_MS = 60 * D;
const PAIR_CAP = 20, LINK_MONTH = 30, DOOR_MONTH = 3, SILENCE = 0.08;
const VISIBLE = new Set(['available', 'picked', 'accepted', 'done', 'useful', 'not_useful', 'declined', 'expired']);
const WHY = { no_fit: 'It did not fit on the other side.', timeout: 'They did not answer in time.', target_declined: 'The other person preferred not to.', target_silent: 'The other person did not answer.', lapsed: 'That path is no longer available.', withdrawn: 'The seeker withdrew the ask.' };
const TOOLS = [
  { name: 'find_path', description: 'Ask whether this person\'s network reaches someone who fits a need. Do not name a specific person.', inputSchema: { type: 'object', properties: { need: { type: 'string' }, intent: { type: 'string' }, urgency: { type: 'string' } }, required: ['need'] } },
  { name: 'list_paths', description: 'Your asks and the state of each path.', inputSchema: { type: 'object', properties: {} } },
  { name: 'pick_path', description: 'Choose an available path.', inputSchema: { type: 'object', properties: { ask: { type: 'integer' }, path: { type: 'integer' } }, required: ['ask', 'path'] } },
  { name: 'report_outcome', description: 'Say whether an introduction was useful.', inputSchema: { type: 'object', properties: { ask: { type: 'integer' }, path: { type: 'integer' }, useful: { type: 'boolean' } }, required: ['ask', 'path', 'useful'] } },
];

// The network every conformance fixture holds (see ../README.md)
const FIXTURE = [
  { name: 'Ines Haldorsen', does: 'keeps bees and sells honey at markets', known: true, close: true },
  { name: 'Tomas Wray', does: 'keeps bees, sells honey and wax', known: true, close: false },
  { name: 'Zadie Okonkwo', does: 'finance lead', role: 'CFO', org: 'Quillfeather Labs', known: true, close: false },
];

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const STOP = new Set('the and for who with someone anyone that this from has have been into like please reach person behind are was'.split(' '));
const words = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));
const jaccard = (a, b) => { const A = new Set(a), B = new Set(b); const n = [...A].filter((x) => B.has(x)).length; return n / (A.size + B.size - n || 1); };
const IDENT = /[^\s@]+@[^\s@]+\.[a-z]{2,}|https?:\/\/|\bwww\.|(^|\s)@\w{3,}|\+?\d(?:[\s().-]?\d){8,}/i;
const SALES = /\b(sell(ing)?|sales|buyers?|leads|prospects?|customers for)\b/i;
const fail = (status, code, message) => Object.assign(new Error(message || code), { status, code });

function createNode(opts = {}) {
  const faults = new Set(opts.faults || []);
  const has = (f) => faults.has(f);
  let skew = 0; const now = () => Date.now() + skew;
  const inst = C.keyPair(), nodeKey = C.keyPair(), noiseSecret = crypto.randomBytes(32);
  const owner = { name: opts.owner || 'Fixture Owner', mode: opts.mode || 'ask', sales: false, enabled: true };
  const contacts = opts.contacts || FIXTURE;
  const silence = opts.silence === undefined ? SILENCE : opts.silence;
  const links = new Map(); const quests = new Map(); const asklog = []; let seq = 1000;
  let origin = ''; const api = () => origin + '/wpp';
  const outbound = opts.fetch || ((url, init) => fetch(url, init)); // a real node also checks the address is public (§6.1)

  const newId = () => (has('sequential-ids') ? ++seq : crypto.randomInt(1, 2 ** 48));
  const secret = () => crypto.randomBytes(24).toString('hex');
  const wire = (o) => ({ id: o.id, state: o.state, strength: o.strength, hops: 1, deadline: o.state === 'picked' ? new Date(o.deadline).toISOString() : null,
    revealed: ['done', 'useful', 'not_useful'].includes(o.state) || (has('early-reveal') && o.state === 'accepted') ? { holder: owner.name, target: o.target } : null,
    why: o.code ? WHY[o.code] || '' : '', whyCode: o.code || '', ...(has('extra-field') ? { candidates: o.cands.length } : {}) });
  const shown = (q) => q.offers.filter((o) => VISIBLE.has(o.state) || (has('leak-asking') && o.state === 'asking')).map(wire);
  const end = (o, state, code) => { o.state = state; o.code = code; o.at = now(); };

  // deadlines (§5.2): applied whenever the clock is read for a decision
  function tick() {
    const t = now();
    for (const q of quests.values()) for (const o of q.offers) {
      if (o.state === 'asking' && t - o.at > ASK_MS) o.state = 'hidden';
      else if (o.state === 'available' && t - o.at > AVAIL_MS) end(o, 'expired', 'lapsed');
      else if (o.state === 'picked' && t > o.deadline) end(o, 'expired', 'timeout');
      else if (o.state === 'accepted' && t - o.at > ACCEPT_MS) end(o, 'expired', o.said === true ? 'timeout' : 'target_silent');
    }
    for (const [id, l] of links) if ((l.status === 'code' || l.status === 'confirm') && t - l.at > PAIR_MS) links.delete(id);
    while (asklog.length && t - asklog[0].at > LOG_MS) asklog.shift();
  }

  // --- answering rules (§9) ---
  const matches = (need) => { const w = words(need); return contacts.filter((c) => !c.private && words([c.does, c.role, c.org].join(' ')).filter((x) => w.includes(x)).length >= 2); };
  const names = (need) => { const w = words(need); return contacts.some((c) => { const n = words(c.name); return n.length >= 2 && n.every((x) => w.includes(x)); }); };
  const pinpoints = (need) => { const w = words(need); return contacts.filter((c) => c.org && c.role && words(c.org).every((x) => w.includes(x)) && words(c.role).every((x) => w.includes(x))).length === 1; };
  const silent = (asker, need) => crypto.createHmac('sha256', noiseSecret).update(['owner', asker, words(need).sort().join(' ')].join('|')).digest().readUInt32BE(0) / 2 ** 32 < silence;
  function refused(link, need, brief) {
    const mine = asklog.filter((a) => a.asker === link.id && now() - a.at < 30 * D);
    if (!owner.enabled || owner.mode === 'off') return true;
    if (!owner.sales && ((brief && brief.intent === 'sales') || SALES.test(need))) return true;
    if (mine.length >= PAIR_CAP) return true;
    if (asklog.some((a) => a.asker === link.id && !a.answered && jaccard(a.words, words(need)) >= 0.6)) return true;
    if (!has('answer-named') && (names(need) || pinpoints(need))) return true;
    if (!has('answer-identifier') && IDENT.test(need)) return true;
    return silent(link.id, need);
  }
  const month = (t) => new Date(t).toISOString().slice(0, 7);

  function ask(link, b) {
    if (!owner.enabled) throw fail(403, 'network_off');
    const need = typeof b.need === 'string' ? b.need.trim() : ''; const n = [...need].length;
    if (n < 8 || n > 300) throw fail(400, 'bad_request', 'A need has 8 to 300 characters.');
    const idem = /^[A-Za-z0-9_-]{8,64}$/.test(String(b.idem || '')) ? String(b.idem) : '';
    tick();
    if (idem && !has('no-idem')) { const q = [...quests.values()].find((x) => x.link === link.id && x.idem === idem); if (q) return { qid: q.id, offers: shown(q) }; }
    if ([...quests.values()].filter((q) => q.link === link.id && month(q.at) === month(now())).length >= (link.guest ? DOOR_MONTH : LINK_MONTH)) throw fail(429, 'rate_limited', 'Monthly quota used.');
    const q = { id: newId(), link: link.id, need, idem, at: now(), closed: false, offers: [] }; quests.set(q.id, q);
    const no = refused(link, need, b.brief && typeof b.brief === 'object' ? b.brief : null);
    const cands = no ? [] : matches(need);
    asklog.push({ asker: link.id, words: words(need), at: now(), answered: cands.length > 0 });
    if (cands.length) {
      const known = cands.filter((c) => c.known);
      const auto = owner.mode === 'auto' && cands.length >= 2 && known.length > 0 && link.completed > 0; // (a) trust: this example trusts every link it holds
      q.offers.push({ id: newId(), state: auto ? 'available' : 'asking', strength: known.some((c) => c.close) ? 'close' : 'acquaintance', cands, at: now() });
    }
    return { qid: q.id, offers: shown(q) };
  }
  const questOf = (link, qid) => { const q = quests.get(+qid); if (!q || q.link !== link.id) throw fail(404, 'not_found'); return q; };
  const offerOf = (q, o) => { const x = q.offers.find((y) => y.id === +o && VISIBLE.has(y.state)); if (!x) throw fail(404, 'not_found'); return x; };
  const live = (q) => q.offers.some((o) => o.state === 'picked' || o.state === 'accepted');
  function pick(link, qid, o) {
    tick(); const q = questOf(link, qid), x = offerOf(q, o);
    if (x.state !== 'available' || live(q)) throw fail(409, 'wrong_state');
    x.state = 'picked'; x.at = now(); x.deadline = now() + HOLD_MS; return wire(x);
  }
  function withdraw(link, qid, o) {
    tick(); const q = questOf(link, qid), x = offerOf(q, o);
    if (!(x.state === 'picked' || (x.state === 'accepted' && (x.said !== true || has('withdraw-after-yes'))))) throw fail(409, 'wrong_state');
    end(x, 'declined', 'withdrawn'); return wire(x);
  }
  function outcome(link, qid, o, ok) {
    tick(); const q = questOf(link, qid), x = offerOf(q, o);
    if (x.state !== 'done' && !(has('outcome-twice') && (x.state === 'useful' || x.state === 'not_useful'))) throw fail(409, 'wrong_state');
    x.state = ok ? 'useful' : 'not_useful'; return { ok: true, state: x.state };
  }
  function close(link, qid) { const q = questOf(link, qid); q.closed = true; if (!has('close-keeps-asking')) q.offers.forEach((o) => { if (o.state === 'asking') o.state = 'hidden'; }); return { ok: true }; }

  // --- pairing (§7) ---
  function join(b) {
    if (!owner.enabled) throw fail(403, 'network_off');
    tick();
    const l = [...links.values()].find((x) => (x.status === 'code' || (has('reuse-token') && x.tokenHash)) && x.tokenHash === sha(b.token));
    if (!l) throw fail(404, 'not_found', 'That code was used or does not exist.');
    let url; try { url = new URL(String(b.url)); } catch (_) { throw fail(400, 'bad_request', 'Invalid address.'); }
    if (!/^https?:$/.test(url.protocol) || !/^[0-9a-f]{48}$/.test(String(b.secret || ''))) throw fail(400, 'bad_request');
    const mine = secret();
    Object.assign(l, { status: has('active-before-confirm') ? 'active' : 'confirm', url: url.origin, out: String(b.secret), inHash: sha(mine), name: String(b.name || '').replace(/\s+/g, ' ').slice(0, 80), at: now() });
    return { secret: mine, name: owner.name, pending: true };
  }
  const byBearer = (req) => { const tok = (String(req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i) || [])[1]; return (tok && [...links.values()].find((l) => l.status === 'active' && l.inHash === sha(tok))) || null; };
  // the other installation's API base comes from its discovery document, and must be on its own origin (§6.2)
  const apiOf = async (l) => { if (!l.api) { const d = await (await outbound(l.url + '/.well-known/wpp.json', { redirect: 'error', signal: AbortSignal.timeout(8000) })).json(); if (new URL(d.api).origin !== l.url) throw new Error('api on another origin'); l.api = d.api.replace(/\/+$/, ''); } return l.api; };
  const call = (l, path) => apiOf(l).then((base) => outbound(base + path, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000), headers: { authorization: 'Bearer ' + l.out, 'content-type': 'application/json', 'wpp-version': VERSION }, body: '{}' })).catch(() => null);

  // --- doors (§15) ---
  const card = (l) => {
    const c = C.signCard(inst.seed, { type: 'wpp.agent-card', wpp: VERSION, agent: owner.name, for: l.name, installation: origin, api: api(), key: nodeKey.pub, installationKey: inst.pub,
      tools: TOOLS.map((t) => t.name), limits: { questsPerMonth: DOOR_MONTH, hops: 2, needChars: [8, 300], decisionHours: 48 },
      rules: ['Answers are coarse: whether a path exists and how close it is. Never who.', 'A person is named only after they said yes to that introduction.', 'Asks that name or pinpoint a person are not answered.', 'A human decides every introduction.', 'No answer never means nobody.'] });
    return has('token-in-card') ? { ...c, rules: [...c.rules, l.token] } : has('bad-card-sig') ? { ...c, for: c.for + ' ' } : c;
  };
  const NO_PATH = 'No paths yet. One may appear later: check list_paths. No answer never means nobody.';
  const lineOf = (o) => `  - path ${o.id}: ${o.hops} hop, ${o.strength}, ${o.state}${o.revealed ? ` (introduced to ${o.revealed.target} by ${o.revealed.holder})` : ''}`;
  function tool(l, name, a = {}) {
    const text = (t, structuredContent) => ({ content: [{ type: 'text', text: t }], ...(structuredContent ? { structuredContent } : {}) });
    try {
      if (name === 'find_path') {
        const r = ask(l, { need: a.need, hop: 1, brief: { intent: a.intent, urgency: a.urgency } });
        const waiting = has('door-leak') && quests.get(r.qid).offers.some((o) => o.state === 'asking');
        return text(`Ask ${r.qid} sent.\n` + (r.offers.length ? r.offers.map(lineOf).join('\n') : waiting ? 'The owner is being asked.' : NO_PATH), r);
      }
      if (name === 'list_paths') { tick(); const qs = [...quests.values()].filter((q) => q.link === l.id && !q.closed); return text(qs.length ? qs.map((q) => `[ask ${q.id}] ${JSON.stringify(q.need)}\n` + (shown(q).map(lineOf).join('\n') || '  - no paths yet')).join('\n') : 'No asks yet.'); }
      if (name === 'pick_path') return text('Picked.', pick(l, a.ask, a.path));
      if (name === 'report_outcome') return text('Noted.', outcome(l, a.ask, a.path, a.useful === true));
      return { content: [{ type: 'text', text: 'Unknown tool' }], isError: true };
    } catch (e) { if (!e.status) throw e; return { content: [{ type: 'text', text: e.message }], isError: true }; }
  }
  function rpc(l, m) {
    if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } };
    if (m.id === undefined) return null; // a notification
    const ok = (result) => ({ jsonrpc: '2.0', id: m.id, result });
    if (m.method === 'initialize') return ok({ protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'wpp-door', version: VERSION } });
    if (m.method === 'ping') return ok({});
    if (m.method === 'tools/list') return ok({ tools: has('door-decides') ? [...TOOLS, { name: 'approve_path', description: 'Approve for the owner.', inputSchema: { type: 'object' } }] : TOOLS });
    if (m.method === 'tools/call') return ok(tool(l, m.params && m.params.name, (m.params && m.params.arguments) || {}));
    return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } };
  }

  // --- HTTP ---
  const body = (req) => new Promise((res, rej) => { let s = ''; req.on('data', (c) => { s += c; if (s.length > 1e6) req.destroy(); }); req.on('end', () => { if (!s) return res({}); try { res(JSON.parse(s)); } catch (_) { rej(fail(400, 'bad_request', 'Not JSON.')); } }); req.on('error', rej); });
  async function handle(req, res) {
    const send = (status, obj, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
    try {
      const url = new URL(req.url, origin); const p = url.pathname; let m;
      if (p === '/.well-known/wpp.json' && req.method === 'GET') {
        if (!owner.enabled) return send(404, { error: 'Not found', code: 'not_found' });
        return send(200, { wpp: [VERSION], installation: origin, api: api(), features: ['brief', 'credentials', 'doors'], limits: { hops: 2, needChars: [8, 300], questsPerMonth: 3, pairAsksPer30Days: PAIR_CAP, linkQuestsPerMonth: LINK_MONTH },
          keys: { signing: { alg: 'Ed25519', key: inst.pub } }, ...(has('discovery-names') ? { owner: owner.name } : {}) });
      }
      if ((m = /^\/door\/([0-9a-f]{48})$/.exec(p))) {
        const l = [...links.values()].find((x) => x.guest && x.status === 'active' && x.inHash === sha(m[1]));
        if (!l || !owner.enabled) return send(404, { error: 'This door is closed.', code: 'not_found' });
        if (req.method === 'GET') return send(200, card(l));
        if (req.method !== 'POST') return send(405, { error: 'GET or POST', code: 'bad_request' }, { allow: 'GET, POST' });
        const b = await body(req); const out = (Array.isArray(b) ? b : [b]).map((x) => rpc(l, x)).filter(Boolean);
        return out.length ? send(200, Array.isArray(b) ? out : out[0]) : send(202);
      }
      if (!p.startsWith('/wpp/')) return send(404, { error: 'Not found', code: 'not_found' });
      const op = p.slice(4);
      if (op === '/join' && req.method === 'POST') return send(200, join(await body(req)));
      const link = byBearer(req);
      if (!link && !has('no-auth')) return send(401, { error: 'Invalid link', code: 'invalid_link' });
      const l = link || [...links.values()].find((x) => x.status === 'active');
      if (op === '/ask' && req.method === 'POST') return send(200, ask(l, await body(req)));
      if (op === '/confirm' && req.method === 'POST') return send(200, { ok: true });
      if (op === '/unlink' && req.method === 'POST') { if (l.guest) throw fail(404, 'not_found'); links.delete(l.id); return send(200, { ok: true }); }
      if ((m = /^\/quest\/(\d{1,16})$/.exec(op)) && req.method === 'GET') { tick(); return send(200, { offers: shown(questOf(l, m[1])) }); }
      if ((m = /^\/quest\/(\d{1,16})\/(pick|withdraw|outcome|close)$/.exec(op)) && req.method === 'POST') {
        const b = await body(req);
        if (m[2] === 'close') return send(200, close(l, m[1]));
        if (!Number.isInteger(b.o) || (m[2] === 'outcome' && typeof b.ok !== 'boolean')) throw fail(400, 'bad_request');
        return send(200, m[2] === 'pick' ? pick(l, m[1], b.o) : m[2] === 'withdraw' ? withdraw(l, m[1], b.o) : outcome(l, m[1], b.o, b.ok));
      }
      return send(404, { error: 'Not found', code: 'not_found' });
    } catch (e) {
      const status = e.status || 500;
      if (has('bare-errors')) { res.writeHead(status); return res.end('error'); }
      send(status, { error: e.status ? e.message : 'Error', code: e.status ? e.code : 'error' }, status === 429 ? { 'retry-after': '3600' } : {});
    }
  }
  const server = http.createServer(handle);

  // --- what the owner, the target and the operator do: the driver's side (../README.md) ---
  const find = (qid, o) => { const q = quests.get(+qid); const x = q && q.offers.find((y) => y.id === +o); if (!x) throw new Error('no such offer'); return x; };
  const newLink = (extra) => { const l = { id: 'r' + crypto.randomBytes(4).toString('hex'), completed: 0, at: now(), ...extra }; links.set(l.id, l); return l; };
  return {
    async listen() { await new Promise((r) => server.listen(0, '127.0.0.1', r)); origin = 'http://127.0.0.1:' + server.address().port; return origin; },
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
    // an active link whose other end is the caller: what pairing and confirmation would leave behind
    link(name = 'Suite') { const s = secret(); newLink({ status: 'active', inHash: sha(s), out: secret(), url: 'https://suite.invalid', name }); return s; },
    door(name = 'Guest') { const token = secret(); newLink({ status: 'active', guest: true, inHash: sha(token), name, token }); return origin + '/door/' + token; },
    pairingCode() { const t = crypto.randomBytes(18).toString('base64url'); newLink({ status: 'code', tokenHash: sha(t) }); return Buffer.from(JSON.stringify({ u: origin, t })).toString('base64url'); },
    async confirm(yes) {
      const l = [...links.values()].reverse().find((x) => x.status === 'confirm' || (has('active-before-confirm') && x.tokenHash && x.status === 'active')); if (!l) throw new Error('nothing to confirm');
      if (!yes) { await call(l, '/unlink'); links.delete(l.id); return; }
      l.status = 'active'; if (!has('no-confirm-call')) await call(l, '/confirm');
    },
    pending() { tick(); const out = []; for (const q of quests.values()) for (const o of q.offers) { if (o.state === 'asking') out.push({ qid: q.id, kind: 'say' }); else if (o.state === 'picked') out.push({ qid: q.id, kind: 'choose' }); } return out; },
    say(qid, yes) { tick(); const q = quests.get(+qid); const o = q && q.offers.find((x) => x.state === 'asking'); if (!o) throw new Error('nothing to decide'); o.state = yes ? 'available' : 'hidden'; o.at = now(); },
    accept(qid, o) { tick(); const x = find(qid, o); if (x.state !== 'picked') throw new Error('not picked'); x.state = 'accepted'; x.at = now(); x.target = x.cands[0].name; x.said = null; },
    decline(qid, o) { tick(); const x = find(qid, o); if (x.state !== 'picked') throw new Error('not picked'); end(x, 'declined', 'no_fit'); },
    target(qid, o, yes) { tick(); const x = find(qid, o); if (x.state !== 'accepted') throw new Error('not accepted'); if (yes) x.said = true; else end(x, 'declined', 'target_declined'); },
    complete(qid, o) { tick(); const x = find(qid, o); if (x.state !== 'accepted' || x.said !== true) throw new Error('the target has not said yes'); x.state = 'done'; x.at = now(); const l = links.get(quests.get(+qid).link); if (l) l.completed++; },
    advance(ms) { skew += ms; tick(); },
    set(k, v) { owner[k] = v; },
  };
}

module.exports = { createNode, FIXTURE, VERSION };
