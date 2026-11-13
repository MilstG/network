'use strict';
// Runs the tests of ../tests.js against one target and reports, per test, pass / fail / skipped.
//   target = { origin, bearer?, door?, driver? }   (see ../README.md)
const http = require('http');
const { validate } = require('./schema');

const VERSION = '1.0-draft.1';
const DAY = 24 * 3600e3;
class Failure extends Error {}

// Replaces one string by another everywhere in a JSON value
const swap = (v, from, to) => (typeof v === 'string' ? v.split(from).join(to) : Array.isArray(v) ? v.map((x) => swap(x, from, to)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x, from, to)])) : v);

async function request(method, url, { body, bearer, headers } = {}) {
  const res = await fetch(url, { method, redirect: 'manual', signal: AbortSignal.timeout(10000),
    headers: { 'wpp-version': VERSION, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(bearer ? { authorization: 'Bearer ' + bearer } : {}), ...(headers || {}) },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await res.text(); let json; try { json = text ? JSON.parse(text) : undefined; } catch (_) { json = undefined; }
  return { status: res.status, json, text, headers: res.headers };
}

// A listener that plays the suite's own installation, so the target can call it back (pairing, §7)
async function listener() {
  const calls = []; let origin = '';
  const server = http.createServer((req, res) => {
    let s = ''; req.on('data', (c) => { s += c; }); req.on('end', () => {
      const send = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url === '/.well-known/wpp.json') return send({ wpp: [VERSION], installation: origin, api: origin + '/suite', features: [], limits: { hops: 2, needChars: [8, 300] } });
      calls.push({ method: req.method, path: req.url, authorization: req.headers.authorization || '', version: req.headers['wpp-version'] || '' });
      send({ ok: true });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  origin = 'http://127.0.0.1:' + server.address().port;
  return { origin, calls, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

async function run(target, tests, { only } = {}) {
  const origin = String(target.origin || '').replace(/\/+$/, '');
  const local = /^http:\/\//.test(origin); // a fixture on this machine: the schemas still ask for https
  const shared = { api: null, qids: [], advanced: 0 };
  const results = [];
  for (const test of tests) {
    if (only && !only.some((o) => test.id === o || test.reqs.includes(o))) continue;
    const missing = (test.needs || []).filter((n) => !target[n]);
    if (missing.length) { results.push({ id: test.id, reqs: test.reqs, name: test.name, status: 'skipped', detail: 'needs ' + missing.join(', ') }); continue; }
    const t = {
      origin, target, shared, driver: target.driver, bearer: target.bearer, door: target.door, request, listener,
      fail(msg) { throw new Failure(msg); },
      ok(cond, msg) { if (!cond) throw new Failure(msg); },
      eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Failure(`${msg}: got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`); },
      schema(name, value, what) { const v = local ? swap(value, origin, origin.replace(/^http:/, 'https:')) : value; const errs = validate(name, v); if (errs.length) throw new Failure(`${what || name} does not match ${name}.schema.json: ${errs.slice(0, 3).join('; ')}`); },
      status(r, want, what) { const w = [].concat(want); if (!w.includes(r.status)) throw new Failure(`${what}: status ${r.status}, expected ${w.join(' or ')}${r.text ? ` (${r.text.slice(0, 120)})` : ''}`); },
      error(r, status, code, what) { t.status(r, status, what); t.ok(r.json && typeof r.json === 'object', `${what}: the error body is not JSON`); t.schema('error', r.json, `${what}: error body`); if (code) t.ok([].concat(code).includes(r.json.code), `${what}: code ${JSON.stringify(r.json.code)}, expected ${[].concat(code).join(' or ')}`); },
      async api() {
        if (!shared.api) { const r = await request('GET', origin + '/.well-known/wpp.json'); t.ok(r.status === 200 && r.json && typeof r.json.api === 'string', 'no discovery document, so the API base is unknown'); shared.api = r.json.api.replace(/\/+$/, ''); shared.discovery = r.json; }
        return shared.api;
      },
      async call(method, path, opts = {}) { return request(method, (await t.api()) + path, { bearer: target.bearer, ...opts }); },
      async ask(need, extra = {}, opts = {}) { const r = await t.call('POST', '/ask', { body: { need, hop: 1, ...extra }, ...opts }); t.status(r, 200, `ask ${JSON.stringify(need)}`); t.schema('ask-response', r.json, 'ask response'); shared.qids.push(r.json.qid); return r.json; },
      async offers(qid) { const r = await t.call('GET', '/quest/' + qid); t.status(r, 200, 'status'); t.schema('quest-status', r.json, 'status response'); return r.json.offers; },
      // the target's clock, which the driver may have moved
      now: () => Date.now() + shared.advanced,
      async advance(ms) { await target.driver.advance(ms); shared.advanced += ms; },
      // a clean window: past every rolling quota and the 60-day memory of earlier asks
      fresh() { return t.advance(61 * DAY); },
      async pendingFor(qid) { return (await target.driver.pending()).filter((p) => p.qid === qid); },
    };
    try { await test.fn(t); results.push({ id: test.id, reqs: test.reqs, name: test.name, status: 'pass' }); }
    catch (e) { results.push({ id: test.id, reqs: test.reqs, name: test.name, status: 'fail', detail: e instanceof Failure ? e.message : `${e.name}: ${e.message}` }); }
  }
  return results;
}

function report(results, write = (s) => process.stdout.write(s + '\n')) {
  const mark = { pass: 'PASS', fail: 'FAIL', skipped: 'skip' };
  for (const r of results) { write(`${mark[r.status]}  ${r.id.padEnd(12)} ${r.name}${r.reqs.length ? `  [${r.reqs.join(', ')}]` : ''}`); if (r.detail) write(`      ${r.status === 'fail' ? '→ ' : ''}${r.detail}`); }
  const n = (s) => results.filter((r) => r.status === s).length;
  write(`\n${n('pass')} passed, ${n('fail')} failed, ${n('skipped')} skipped`);
  return n('fail') === 0;
}

module.exports = { run, report, request, VERSION, DAY };
