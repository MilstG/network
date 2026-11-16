# Implementing the Warm Path Protocol

This is the order that gets a new implementation talking soonest. The specification is [SPEC.md](../SPEC.md);
section numbers below refer to it.

The commands below use the published package (`npx -p warm-path-protocol wpp …`). From a checkout of the
repository, or before the package is on npm, the same commands are `node wpp/bin/wpp.js …`.

## 1. The signed formats

Start here, because everything else can be faked with a stub and this cannot.

- Implement Ed25519 keys as JWKs and the RFC 7638 thumbprint (§5.10).
- Verify a receipt, its countersignatures, a credential presentation and a signed ask.
- Run your code against [`vectors.json`](../vectors.json). Each entry says what to verify, with which key, at
  which time, and what the answer must be. Accepting what must be refused counts as a failure.

If you are writing in JavaScript you can use `index.js` directly. If you want to be an independent
implementation, write your own and use the vectors.

## 2. What you publish

- `GET /.well-known/wpp.json`: the card (§5.6). List only the features you really have.
- `GET /.well-known/jwks.json`: your keys.

```bash
npx -p warm-path-protocol wpp conformance https://your-installation.example
```

Without a pairing code the runner checks these and how you refuse strangers.

## 3. Pairing and signed requests

- Pairing by one-time code, with the owner confirming the other side (§5.1).
- HTTP Message Signatures on every call, and the move from the pairing secret to signatures (§5.5).

A sandbox node gives you something to pair with. Ask it for a code at `/sandbox/code`, or run one yourself:

```bash
WPP_ORIGIN=http://localhost:8787 npx -p warm-path-protocol wpp peer node_modules/warm-path-protocol/sandbox/node.json
```

## 4. Asking

Being a seeker is the smaller half: send an ask, poll its state, pick, report the outcome, keep and countersign
the receipt (§5.2, §10.2). The sandbox answers on its own, so you can go end to end alone.

## 5. Answering

This is where the invariants live (§2, §6). The parts people get wrong:

- **An answer says nothing but "there is a path".** No candidate count, no topic, no dates, no extra members on
  the offer. The runner checks this.
- **Ids are random.** A gap between sequential ids tells the seeker that paths it cannot see exist.
- **A seeker cannot tell whether an owner is being asked.** While nothing is visible, every ask looks the same.
- **Asks that name, pinpoint or identify someone get silence**, and so does a rephrased repeat of an ask that
  got no answer.
- **Silence is sometimes random, and the same for the same candidates.**
- **A person decides.** Your code may say "there is a path" by itself under conditions (§6.3). It never chooses
  whom to introduce, and nobody is named before they said yes.

## 6. Run the whole thing

```bash
npx -p warm-path-protocol wpp conformance https://your-installation.example --code '<pairing code>' --origin https://runner.example --port 8787 --full "<a need you can answer>"
```

## What the runner cannot check

That contacts never leave, that a person really makes each decision, that trust is never shared, and that
silence is really random. Those are yours to hold to. If you publish an implementation, say how you do.

## Other ways in

The HTTP binding above is the one between installations. Two more reach the same rules:

- **MCP.** A door gives one outside assistant five tools (§17.5). `mcp.js` is a separate server for a node's own
  owner: it can look for a path, pick one and report the outcome, and it can see pending decisions but not make
  them.
- **A2A 1.0.** Every door also has an A2A agent card and a JSON-RPC endpoint, where an ask is a task (§17.5).
  A caller must send `A2A-Version: 1.0`.

Neither changes what an answer may say. If you implement a door, the invariants of §2 apply through it as they do
between installations.

## Telling others

Say which version you implement and which features your card lists. If you found the specification ambiguous
somewhere, that is a defect in the specification: report it.
