'use strict';
// Checks the suite itself: the example node passes everything, and for each rule broken on purpose in the example
// node, the test that is meant to catch it fails. Run with: node --test wpp/conformance/selftest.js
const { test } = require('node:test');
const assert = require('node:assert');
const { run } = require('./lib/harness');
const { tests } = require('./tests');
const { start } = require('./example-node/driver');

const suite = async (opts, pick = (target) => target) => { const s = await start(opts); try { return await run(pick(s), tests); } finally { await s.stop(); } };
const failed = (results) => results.filter((r) => r.status === 'fail').map((r) => `${r.id}: ${r.detail}`);

test('the example node passes every test', async () => {
  const results = await suite();
  assert.deepStrictEqual(failed(results), []);
  assert.strictEqual(results.filter((r) => r.status === 'skipped').length, 0);
});
test('without a driver the suite still runs what it can, and passes', async () => {
  const results = await suite({}, ({ origin, bearer, door }) => ({ origin, bearer, door }));
  assert.deepStrictEqual(failed(results), []);
  assert.ok(results.some((r) => r.status === 'skipped'));
});
test('with only an address the suite runs discovery and authentication', async () => {
  const results = await suite({}, ({ origin }) => ({ origin }));
  assert.deepStrictEqual(failed(results), []);
  assert.ok(results.filter((r) => r.status === 'pass').length >= 6);
});

// rule broken in the example node → the test that must fail
const FAULTS = {
  'sequential-ids': 'ids', 'leak-asking': 'invisible', 'extra-field': 'lifecycle', 'early-reveal': 'lifecycle', 'no-idem': 'idem', 'answer-named': 'refusals', 'answer-identifier': 'refusals',
  'withdraw-after-yes': 'lifecycle', 'outcome-twice': 'lifecycle', 'close-keeps-asking': 'close-hides', 'reuse-token': 'pairing', 'active-before-confirm': 'pairing', 'no-confirm-call': 'pairing',
  'token-in-card': 'door-card', 'bad-card-sig': 'door-card', 'door-leak': 'door-constant', 'door-decides': 'door-tools', 'discovery-names': 'discovery-2', 'no-auth': 'auth', 'bare-errors': 'ask-bad',
};
for (const [fault, id] of Object.entries(FAULTS)) {
  test(`a node with the fault "${fault}" fails "${id}"`, async () => {
    const results = await suite({ faults: [fault] });
    const r = results.find((x) => x.id === id);
    assert.strictEqual(r.status, 'fail', `"${id}" did not catch "${fault}"`);
  });
}
