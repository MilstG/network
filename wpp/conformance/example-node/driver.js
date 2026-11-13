'use strict';
// The driver for the example node: how the suite reaches its owner and its clock (../README.md).
const { createNode } = require('./node');

async function start(opts = {}) {
  // silence: 0 — a fixture must not stay silent on the fixture's needs (README.md)
  const node = createNode({ silence: 0, ...opts });
  const origin = await node.listen();
  return { origin, bearer: node.link('Conformance Suite'), door: node.door('Conformance Guest'),
    driver: { pending: async () => node.pending(), say: async (qid, yes) => node.say(qid, yes), accept: async (qid, o) => node.accept(qid, o), decline: async (qid, o) => node.decline(qid, o),
      target: async (qid, o, yes) => node.target(qid, o, yes), complete: async (qid, o) => node.complete(qid, o), advance: async (ms) => node.advance(ms),
      pairingCode: async () => node.pairingCode(), confirm: (yes) => node.confirm(yes) },
    stop: () => node.close() };
}
module.exports = { start };
