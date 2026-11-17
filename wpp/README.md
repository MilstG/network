# Warm Path Protocol: library and tools

Everything needed to implement, check or try the Warm Path Protocol (WPP) without the reference application.
The protocol itself is specified in [`SPEC.md`](SPEC.md) (1.0 release candidate 2).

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
| `docs/` | [Implementing the protocol](docs/implementing.md); [for people who run a community](docs/for-communities.md); [for people who run an installation](docs/for-operators.md). |
| `bin/wpp.js` | The command line for all of the above. |

## Where this stands

- **1.0 release candidate 2.** The wire format is frozen for 1.0 unless an implementer finds a defect. Release
  candidate 2 changed nothing in it; it added two optional features, blind opt-out lookups (`optout-lookup`) and
  the poke (`poke`), and changed local rules (SPEC §18).
- **Two implementations, by the same author.** The reference application and `peer.js`. They share the signing
  code in `index.js`; a fully independent implementation would write its own against `vectors.json`.
- **Three bindings.** HTTP between installations; MCP, for an outside assistant through a door and for a node's
  own owner (`mcp.js`); and A2A 1.0 at every door.
- **Not reviewed from outside.** The signed formats were checked against the published specifications, not by a
  cryptographer.
- **Still to do for a 1.0 final:** an implementation by someone else, and a JSON-LD context for the credential
  terms (SPEC §5.10).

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

### On a host that builds from the repository (Railway and similar)

The host's screens change, so take the names as approximate.

1. Add a new service from this repository, separate from the application's.
2. Set its root directory to `wpp`, so that it builds from `wpp/Dockerfile`.
3. Set `WPP_ORIGIN` to the public https address the service will have. The node refuses to start without it.
4. Give the service that address (a generated domain or your own). It has to match `WPP_ORIGIN` exactly.
5. Open the address: the page should load, and "Get a pairing code" should return a code.

The repository's `railway.json` belongs to the application: it sets `npm start` and a health check on `/api/me`.
If the new service picks those up, override them: no start command (the Dockerfile has it), and
`/.well-known/wpp.json` as the health check. No database and no other variable is needed.

## Publish the package

The package is `warm-path-protocol` (`package.json`), and its MCP registry name is
`io.github.MilstG/warm-path-protocol` (`server.json` and `mcpName`). Publishing is two steps, in this order,
because the registry confirms ownership by reading `mcpName` from the npm package.

Before the first release, check that the npm name is free (an error saying it was not found means it is):

```bash
npm view warm-path-protocol name
```

Everything listed under `files` in `package.json` becomes public on npm, whether or not the repository is.
From `wpp/`, see exactly what would be published:

```bash
npm pack --dry-run
```

```bash
npm login
```

```bash
npm publish --access public
```

Then the MCP registry, still from `wpp/`, with the registry's `mcp-publisher` tool (install it as the registry's
quickstart says; the registry is in preview and its commands may have changed):

```bash
mcp-publisher validate
```

```bash
mcp-publisher login github
```

```bash
mcp-publisher publish
```

With GitHub login the registry only accepts names under your own GitHub user, so the name has to match it.
For a later release, bump the version in both `package.json` and `server.json` (a unit test in the repository
fails if they differ), publish to npm, then publish to the registry again. `server.json` has no link to the
source while the repository is private; add one and republish once it is public.

Until the package is on npm, every `npx -p warm-path-protocol wpp …` command in these pages is
`node wpp/bin/wpp.js …` from a checkout, and `npx warm-path-protocol` is `node wpp/bin/mcp.js`.

## What the node does not do

It is a minimal implementation, on purpose. It has one hop only (it never forwards), no trust ledger, no standing
asks, no communities, no doors and no rate limit on pairing attempts. It does not implement the poke or blind
opt-out lookups and does not list them in its card: a peer polls it and does not ask it about opt-outs, and it
does not ask its peers before it introduces someone. Its matching is plain word overlap. State is one JSON file,
written with owner-only permissions; keys are in it.

## Licence

The code in this directory is licensed under the [Apache License 2.0](LICENSE). The specification is licensed
under [CC BY 4.0](LICENSE-SPEC.md).
