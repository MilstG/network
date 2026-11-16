# Warm Path Protocol: library and tools

Everything needed to implement, check or try the Warm Path Protocol (WPP) without the reference application.
The protocol itself is specified in [`SPEC.md`](SPEC.md) (1.0 release candidate 1).

WPP lets personal agents ask each other "do you know someone who…" and turn a yes into a consented
introduction, without anyone uploading their contacts. Nothing here needs a database or any dependency beyond
Node 20.

| File | What it is |
|---|---|
| `index.js` | The signed formats: keys, signed requests, signed asks, receipts and countersignatures, credentials and their presentations, wire values. Depends only on `crypto`. |
| `schemas.json`, `validate.js` | Every message and signed document as a JSON Schema, and a small validator for them. |
| `vectors.json`, `tools/vectors.js` | Test vectors: fixed keys, strings to accept and strings to refuse. |
| `peer.js` | A second implementation in one file: a one-person node, or a sandbox peer. |
| `conformance.js` | A runner that checks any installation, from its card to a countersigned receipt. |
| `mcp.js` | An MCP server, so an assistant can drive a node for its owner. |
| `site/`, `sandbox/`, `Dockerfile` | The public page, and a sandbox node anyone can pair with. |
| `docs/` | [Implementing the protocol](docs/implementing.md); [for people who run a community](docs/for-communities.md). |
| `bin/wpp.js` | The command line for all of the above. |

## Check a receipt

```bash
node wpp/bin/wpp.js verify '<receipt text>'
```

It reads who issued the receipt, fetches that installation's keys from `/.well-known/jwks.json` and says whether
the receipt is valid and who countersigned it. To check offline, pass the issuer's key:

```bash
node wpp/bin/wpp.js verify @receipt.txt --key issuer.pem
```

In code:

```js
const wpp = require('./wpp');
const doc = wpp.verifyReceipt(issuerPem, wpp.splitReceipt(text).text); // null if it is not valid
const who = wpp.countersigned(doc, text);                               // { seeker, target, targetOwn }
```

## Check an implementation

Without a pairing code, the runner checks what the installation publishes and how it refuses strangers:

```bash
node wpp/bin/wpp.js conformance https://red.example
```

With a code created on that installation, it pairs as a sandbox peer and exercises the HTTP binding. The target
has to be able to reach the runner, so give it a public address; the target's owner confirms the connection
when asked:

```bash
node wpp/bin/wpp.js conformance https://red.example --code '<pairing code>' --origin https://runner.example --port 8787
```

Add `--full "<a need the target can answer>"` to go all the way: pick, introduction, outcome, receipt and
countersignature. On the target, a person still decides each step. `--local` allows a target on this machine.

## Check your own code against the vectors

```bash
node wpp/bin/wpp.js vectors
```

Another implementation reads `vectors.json` directly: each entry says what to verify, with which key, at which
time, and what the answer must be.

## Run a node

A node is one person. Contacts are a JSON list; nothing about them leaves the process except "there is a path"
and how close it is.

```json
{ "name": "Ana Pérez", "origin": "https://ana.example", "port": 8787, "mode": "ask",
  "contacts": "contacts.json", "state": "state.json" }
```

```json
[ { "name": "Nora Naval", "what": "maritime law and marine insurance", "close": true },
  { "name": "Someone Private", "what": "…", "private": true } ]
```

```bash
WPP_ADMIN_TOKEN='<a long random string>' node wpp/bin/wpp.js peer node.json
```

The owner's decisions go through the admin commands (the same token, sent as a bearer):

```bash
export WPP_ADMIN_URL=http://localhost:8787 WPP_ADMIN_TOKEN='<the same string>'
node wpp/bin/wpp.js admin state
```

```bash
node wpp/bin/wpp.js admin code
```

```bash
node wpp/bin/wpp.js admin ask '{"need":"someone who has opened operations in Mexico"}'
```

`state` lists links, what is waiting for a decision and your own asks. The other commands are `join`, `confirm`,
`sync`, `pick`, `withdraw`, `outcome`, `decide` (say there is a path), `introduce` (choose whom) and `complete`
(the introduction was made). The person being introduced answers from their own link, `/t/<token>`, and is not
named to anyone before saying yes.

With `"sandbox": true` the node answers, introduces and completes on its own. That is for testing another
implementation against it. Never run it with real contacts.

## Drive a node from an assistant (MCP)

Any assistant that speaks the Model Context Protocol can look for a path, pick one and say how it went, through a
node you run. It can see what is waiting for you to decide; it cannot decide it.

```bash
WPP_ADMIN_URL=https://ana.example WPP_ADMIN_TOKEN='<the node admin token>' npx warm-path-protocol
```

The tools are `find_path`, `list_paths`, `pick_path`, `withdraw_path`, `report_outcome` and `pending_decisions`.
`server.json` is the manifest for the MCP registry.

## Host the public page and a sandbox

One container serves the page, the reference files and a sandbox node that hands a pairing code to anyone who
asks. Its contacts are made up, it answers and introduces on its own, and it forgets everything after a week.

```bash
docker build -t wpp-sandbox wpp
```

```bash
docker run -p 8787:8787 -e WPP_ORIGIN=https://sandbox.example wpp-sandbox
```

`WPP_ORIGIN` is the public https address people will reach it at; `PORT` is where it listens (8787 unless the
host sets it). By default nothing is written to disk, so a restart gives the node new keys and whoever had paired
pairs again. To keep keys and links, mount a volume and set `WPP_STATE` to a file in it:

```bash
docker run -p 8787:8787 -e WPP_ORIGIN=https://sandbox.example -e WPP_STATE=/data/state.json -v wpp-state:/data wpp-sandbox
```

The container runs as an unprivileged user. If the volume is not writable by it, the node says so in its log and
keeps working from memory.

## What the node does not do

It is a minimal implementation, on purpose. It has one hop only (it never forwards), no trust ledger, no standing
asks, no communities, no doors and no rate limit on pairing attempts. Its matching is plain word overlap. State
is one JSON file, written with owner-only permissions; keys are in it.

## Licence

The code in this directory is licensed under the [Apache License 2.0](LICENSE). The specification is licensed
under [CC BY 4.0](LICENSE-SPEC.md).
