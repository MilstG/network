#!/usr/bin/env node
'use strict';
// Runs the WPP conformance suite.
//   node run.js --origin https://a.example [--bearer <secret>] [--door <url>]     against a running installation
//   node run.js --driver ./my-driver.js                                           against a fixture you can drive
//   node run.js --example                                                         against the bundled example node
// Options: --only <id,id>  run only these tests or requirements · --json  print the results as JSON
const path = require('path');
const { run, report } = require('./lib/harness');
const { tests } = require('./tests');

async function main(argv) {
  const arg = (k) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : undefined; };
  const flag = (k) => argv.includes('--' + k);
  if (flag('help') || argv.length === 0) { process.stdout.write(require('fs').readFileSync(__filename, 'utf8').split('\n').slice(2, 8).map((l) => l.replace(/^\/\/ ?/, '')).join('\n') + '\n'); return 0; }
  let target, stop = async () => {};
  if (flag('example') || arg('driver')) {
    const mod = require(flag('example') ? './example-node/driver' : path.resolve(arg('driver')));
    const started = await mod.start(); stop = started.stop || stop; target = started;
  } else {
    if (!arg('origin')) { process.stderr.write('Give --origin, --driver or --example.\n'); return 2; }
    target = { origin: arg('origin'), bearer: arg('bearer'), door: arg('door') };
  }
  try {
    const results = await run(target, tests, { only: arg('only') ? arg('only').split(',') : null });
    if (flag('json')) { process.stdout.write(JSON.stringify({ origin: target.origin, version: '1.0-draft.1', results }, null, 2) + '\n'); return results.some((r) => r.status === 'fail') ? 1 : 0; }
    process.stdout.write(`WPP 1.0-draft.1 conformance · ${target.origin}\n\n`);
    return report(results) ? 0 : 1;
  } finally { await stop(); }
}
main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { process.stderr.write(String(e && e.stack || e) + '\n'); process.exitCode = 2; });
