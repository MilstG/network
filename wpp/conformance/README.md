# WPP conformance suite

Tests an implementation of the [Warm Path Protocol](../spec.md), version `1.0-draft.1`, from the outside: over HTTP,
as another installation would see it. It needs Node 20 or later and nothing else.

```bash
node wpp/conformance/run.js --example
```

runs it against the small example node in [`example-node/`](example-node/), which is there to show the suite
working and is not a product.

## What you give it decides what it can check

| You give | It checks |
|---|---|
| `--origin https://a.example` | The discovery document, authentication, error bodies, unknown pairing tokens. |
| `--bearer <secret>` as well | Asks, idempotency, identifiers, status, pick / withdraw / outcome / close on things that do not exist. The secret is that of an active link whose other end is the suite. |
| `--door <url>` as well | The agent card and its signature, the tools a door offers, the constant answer, the door token as a bearer secret. |
| `--driver ./driver.js` instead | Everything above, plus what needs the node's owner and clock: the whole life of an offer, what stays invisible, refusals, deadlines, pairing and unlink. |

Tests that need something you did not give are reported as `skip`, not as passed. `--only lifecycle,DOOR-1` runs
single tests or requirements; `--json` prints the results as JSON. The exit code is 0 only when nothing failed.

Without a driver the suite makes 5 quests on the link and 2 through the door, and never picks anything. Run it against
a node made for testing: its asks are real asks to that node's owner.

## The fixture

With a driver, the suite expects the node behind `bearer` to be set up like this:

- Answer mode **ask first**. Sales asks not accepted.
- Two contacts the owner knows who match the need *"someone who keeps bees and sells honey"*.
- One contact named **Zadie Okonkwo**, role **CFO**, organisation **Quillfeather Labs**, and no other contact at
  that organisation.
- Nobody who matches *"a glaciologist who studies Antarctic ice cores"*.
- Random silence ([spec §9.1](../spec.md#91-refusals), rule 8) must not fall on these needs for the suite's link.
  The draw is deterministic, so either check it once or turn the probability to zero for the fixture.
- The address rules of [spec §6.1](../spec.md#61-transport) relaxed for the suite only: the suite listens on
  `http://127.0.0.1` to receive the confirm call of pairing.

## The driver

A driver is a Node module that starts (or connects to) a fixture and lets the suite do what only people and time
can do. It exports one function:

```js
exports.start = async () => ({
  origin,            // the installation's address
  bearer,            // secret of an active link to the fixture node, whose other end is the suite
  door,              // optional: URL of an open door on the fixture node
  driver: {
    pending,         // () → [{ qid, kind }]: decisions waiting on the owner; kind is 'say' or 'choose'
    say,             // (qid, yes): the owner says, or declines to say, that there is a path
    accept,          // (qid, o): the owner chooses a candidate for a picked offer, creating the introduction
    decline,         // (qid, o): the owner declines a picked offer as "doesn't fit"
    target,          // (qid, o, yes): the target answers through its link
    complete,        // (qid, o): the owner marks the introduction completed
    advance,         // (ms): move the installation's clock forward and let its deadlines run
    pairingCode,     // () → a new pairing code created by the owner
    confirm,         // (yes): the owner confirms or rejects the latest join
  },
  stop,              // optional: shut the fixture down
});
```

`qid` and `o` are the ids the suite got on the wire. All functions may be async. The suite calls `advance` by 61
days before each scenario, so quotas and the memory of earlier asks never carry from one test to the next.
[`example-node/driver.js`](example-node/driver.js) is a complete driver in 15 lines.

## What is not covered

Passing the suite does not prove conformance. These requirements cannot be seen from one link, or are about what a
caller does, and no test checks them:

- [OFFER-3]: one pick in progress per quest (needs two holders answering one quest).
- [CAND-1]: an answer does not depend on the seeker's own contacts.
- [§9.1](../spec.md#91-refusals) rules 3, 4 and 8: the per-pair cap, the repeat rule, and that random silence is
  deterministic and survives rephrasing.
- Auto mode, strength, forwarding and the second hop, newcomers and quotas (other than the shape of a `429`).
- Restricted intents detected from the need text.
- Everything a **caller** must do: refuse non-public addresses, pin the resolved address, drop oversized responses,
  validate an untrusted answer, poll no more than once a minute.
- Standing asks.
- That a credential is issued when an outcome is reported, and what a receiver does with a valid one. The suite
  checks the formats against [`../vectors/`](../vectors/) and that an invalid presentation does not fail an ask.
- *Late yes*.

## The suite checks itself

```bash
node --test wpp/conformance/selftest.js
```

runs the suite against the example node (everything must pass) and then against the example node with one rule
broken at a time, 20 in all, asserting that the test meant to catch it fails. `schema-cases.json` holds valid and
invalid examples for every schema; the first test of the suite runs them through the bundled validator
([`lib/schema.js`](lib/schema.js)). The schemas are plain JSON Schema 2020-12 and work with any validator.

`node wpp/conformance/make-vectors.js` rebuilds the signature vectors from fixed test keys.
