// An MCP server for a Warm Path Protocol node, over stdio: lets an assistant look for a path, pick one and say how it
// went, on behalf of the node's owner. It talks to a running node (peer.js) through its admin API.
//
// What it deliberately leaves out: saying that there is a path, choosing whom to introduce, completing an
// introduction, pairing with another network. Those are the owner's decisions (invariant I4); the assistant can see
// that they are waiting, and nothing more.
//
//   WPP_ADMIN_URL=https://my-node.example WPP_ADMIN_TOKEN=… npx warm-path-protocol
'use strict';
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const INTENTS = ['advice', 'service', 'job', 'investment', 'partner', 'sales'], URGENCY = ['now', 'normal', 'no_rush'];
const TOOLS = [
  { name: 'find_path', title: 'Find a warm path', write: true, description: 'Ask the networks your node is connected to whether they reach someone who fits a need. Describe who you need in one sentence, without naming a specific person (asks that name or pinpoint someone are never answered). The answer is coarse: whether a path exists and how close it is, never who. Owners are often asked first, so paths can appear hours later: check list_paths.',
    inputSchema: { type: 'object', properties: { need: { type: 'string', description: 'Who you need to reach, e.g. "someone who has opened operations in Mexico". 8 to 300 characters.' }, intent: { type: 'string', enum: INTENTS, description: 'What it is for, if clear.' }, urgency: { type: 'string', enum: URGENCY } }, required: ['need'], additionalProperties: false } },
  { name: 'list_paths', title: 'List your asks and their paths', write: false, description: 'Your asks and the state of each path: available (you can pick it), picked, accepted (the third person is being asked), done (introduced: names are revealed), fruit / no_fruit (how it went), declined, expired. A name only appears after that person said yes.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'pick_path', title: 'Pick a path', write: true, description: 'Choose an available path. The person at the other end then decides whom to introduce, and that third person decides for themselves.',
    inputSchema: { type: 'object', properties: { ask: { type: 'integer' }, path: { type: 'integer' } }, required: ['ask', 'path'], additionalProperties: false } },
  { name: 'withdraw_path', title: 'Withdraw a picked path', write: true, description: 'Take back a path you picked, while the third person has not said yes. Nobody loses trust.',
    inputSchema: { type: 'object', properties: { ask: { type: 'integer' }, path: { type: 'integer' } }, required: ['ask', 'path'], additionalProperties: false } },
  { name: 'report_outcome', title: 'Say whether an introduction was useful', write: true, description: 'After an introduction is done, say whether it was useful. If it was, the other network signs a receipt and your node countersigns it.',
    inputSchema: { type: 'object', properties: { ask: { type: 'integer' }, path: { type: 'integer' }, useful: { type: 'boolean' } }, required: ['ask', 'path', 'useful'], additionalProperties: false } },
  { name: 'pending_decisions', title: 'See what is waiting for the owner', write: false, description: 'What other people asked of this node and is waiting for its owner to decide. Read only: you cannot decide for the owner. Tell them, and they decide on their node.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
];
const line = (o) => `  - path ${o.id} via ${o.by || 'a connected network'}: ${o.hops} hop${o.hops > 1 ? 's' : ''}, ${o.strength === 'close' ? 'close relationship' : 'acquaintance'}, ${o.state}${o.revealed ? ` — introduced to ${o.revealed.target} by ${o.revealed.holder}` : ''}${o.signed ? ` (receipt: seeker ${o.signed.seeker ? 'signed' : 'not signed'}, person introduced ${o.signed.target ? 'signed' : 'not signed'})` : ''}`;
const show = (a) => `[ask ${a.id}] "${a.need}"\n` + (a.offers.length ? a.offers.map(line).join('\n') : '  - no paths yet');
const NO_PATH = 'No paths yet. Owners are usually asked before anything is answered, so one may appear later: check list_paths. No answer never means nobody.';

// admin(command, body) → what the node answered; throws an Error with `status` when the node refuses
function createServer({ admin, info = { name: 'warm-path-protocol', title: 'Warm Path Protocol', version: require('./package.json').version } }) {
  async function call(name, a = {}) {
    try {
      if (name === 'find_path') { const r = await admin('ask', { need: a.need, brief: { intent: a.intent, urgency: a.urgency } }); return { text: `Ask ${r.id} sent.\n` + (r.offers.length ? r.offers.map(line).join('\n') + '\nUse pick_path on an available path.' : NO_PATH) }; }
      if (name === 'list_paths') { const all = await admin('sync'); return { text: all.length ? all.map(show).join('\n') : 'No asks yet. Use find_path.' }; }
      if (name === 'pick_path') { await admin('pick', { ask: a.ask, path: a.path }); return { text: 'Picked. The person at the other end decides whom to introduce, and that third person decides for themselves. Check list_paths.' }; }
      if (name === 'withdraw_path') { await admin('withdraw', { ask: a.ask, path: a.path }); return { text: 'Withdrawn. Nobody loses trust.' }; }
      if (name === 'report_outcome') { const r = await admin('outcome', { ask: a.ask, path: a.path, useful: a.useful === true }); const o = (r.offers || []).find((x) => x.id === a.path) || {}; return { text: 'Thanks: noted.' + (o.receipt ? ' The other network signed a receipt and your node countersigned it.' : '') }; }
      if (name === 'pending_decisions') { const s = await admin('state'); const inbox = s.inbox || []; return { text: inbox.length ? inbox.map((x) => `  - ${x.who} is looking for: "${x.need}" (${x.kind === 'pre' ? 'say whether there is a path' : x.kind === 'hold' ? 'choose whom to introduce' : 'waiting for the person introduced'})`).join('\n') + '\nThese are the owner\'s to decide, on their node.' : 'Nothing is waiting for the owner.' }; }
      return { error: 'Unknown tool' };
    } catch (e) { if (!e.status) throw e; return { error: e.status === 429 ? 'The quota for this month is used.' : e.status === 404 ? 'That ask or path does not exist.' : e.status === 409 ? 'That path is not in a state that allows this.' : e.status === 401 ? 'The node refused the admin token.' : e.message || 'The node refused the request.' }; }
  }
  const err = (id, code, message) => ({ jsonrpc: '2.0', id: id == null ? null : id, error: { code, message } });
  // one JSON-RPC message in → one out, or null when nothing is to be answered
  async function serve(m) {
    if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0') return err(null, -32600, 'Invalid request');
    if (typeof m.method !== 'string') return null; const note = m.id === undefined || m.id === null; const ok = (result) => (note ? null : { jsonrpc: '2.0', id: m.id, result });
    if (m.method.startsWith('notifications/')) return null;
    if (m.method === 'initialize') { const want = m.params && m.params.protocolVersion; return ok({ protocolVersion: VERSIONS.includes(want) ? want : VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: info, instructions: 'This is a node of the Warm Path Protocol: it asks the networks its owner trusts whether they reach someone who fits a need. Answers are coarse (a path exists, how close), a person is named only after agreeing to that introduction, and a human decides every introduction, so paths may take hours. Do not name specific people in an ask.' }); }
    if (m.method === 'ping') return ok({});
    if (m.method === 'tools/list') return ok({ tools: TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: { title: t.title, readOnlyHint: !t.write, destructiveHint: false, idempotentHint: !t.write, openWorldHint: true } })) });
    if (m.method === 'tools/call') {
      const name = m.params && m.params.name; if (!TOOLS.some((t) => t.name === name)) return note ? null : err(m.id, -32602, 'Unknown tool: ' + String(name).slice(0, 60));
      try { const r = await call(name, (m.params && m.params.arguments) || {}); return ok({ content: [{ type: 'text', text: String(r.error || r.text) }], isError: !!r.error }); }
      catch (e) { return ok({ content: [{ type: 'text', text: 'Could not reach the node: ' + (e.message || e) }], isError: true }); }
    }
    return note ? null : err(m.id, -32601, 'Method not supported: ' + m.method.slice(0, 60));
  }
  return { serve, call, tools: TOOLS };
}
// the admin API of a node, by address and token
const httpAdmin = (url, token) => async (command, body) => {
  const r = await fetch(String(url).replace(/\/+$/, '') + '/admin/' + command, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || 'the node answered ' + r.status), { status: r.status }); return j;
};
// stdio transport: one JSON-RPC message per line in, one per line out, and nothing else on stdout
function runStdio(server, input = process.stdin, output = process.stdout) {
  let buf = ''; let chain = Promise.resolve();
  input.setEncoding('utf8');
  input.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const text = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!text) continue;
    chain = chain.then(async () => { let m; try { m = JSON.parse(text); } catch (_) { output.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n'); return; }
      const out = Array.isArray(m) ? (await Promise.all(m.map((x) => server.serve(x)))).filter(Boolean) : await server.serve(m); if (out && !(Array.isArray(out) && !out.length)) output.write(JSON.stringify(out) + '\n'); }).catch((e) => process.stderr.write('wpp mcp: ' + (e.stack || e) + '\n')); } });
  return new Promise((done) => input.on('end', () => chain.then(done)));
}
function main() {
  const url = process.env.WPP_ADMIN_URL, token = process.env.WPP_ADMIN_TOKEN;
  if (!url || !token) { process.stderr.write('Set WPP_ADMIN_URL (the address of your node) and WPP_ADMIN_TOKEN (its admin token).\n'); process.exit(2); }
  return runStdio(createServer({ admin: httpAdmin(url, token) }));
}
module.exports = { createServer, httpAdmin, runStdio, main, TOOLS };
