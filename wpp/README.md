# Warm Path Protocol

A protocol for personal agents to ask each other "do you know someone who…" and turn a yes into a consented
introduction, without any party sending its relationship graph anywhere.

| | |
|---|---|
| [`spec.md`](spec.md) | The specification, version `1.0-draft.1`. Product-neutral: it names no implementation. |
| [`schemas/`](schemas/) | JSON Schema 2020-12 for every message, the discovery document, credentials and agent cards. |
| [`vectors/`](vectors/) | Signature test vectors for credentials and agent cards, from fixed test keys. |
| [`conformance/`](conformance/) | A test suite that runs against any implementation over HTTP, and a small example node. |

```bash
node wpp/conformance/run.js --example       # the suite against the example node
node --test wpp/conformance/selftest.js     # the suite checking itself
```

## Where this comes from

The protocol was first written down as a description of one implementation
([`docs/agent-intro-protocol.md`](../docs/agent-intro-protocol.md), draft 0.5). This folder restates the same
behaviour as a specification anyone can implement. The rules are those of draft 0.5; what changed is the wire, so
that nothing on it belongs to one product or one language:

| | Here | Draft 0.5 as implemented |
|---|---|---|
| Offer states | `available`, `picked`, `accepted`, `done`, `useful`, `not_useful`, `declined`, `expired` | `disponible`, `elegida`, `aceptada`, `hecha`, `fruto`, `sin_fruto`, `rechazada`, `vencida` |
| Strength | `close`, `acquaintance` | `cercano`, `conocido` |
| Intent | `advice`, `service`, `partner`, `hiring`, `investment`, `sales` | `consejo`, `servicio`, `socio`, `trabajo`, `inversion`, `venta` |
| Urgency | `now`, `normal`, `no_rush` | `ya`, `normal`, `sin_apuro` |
| API base | `api` in the discovery document | fixed at `/api/fed` |
| Discovery document | `api`, `keys.signing`, `limits.questsPerMonth` | no `api`; `keys.receipts`, `verify`, `limits.asksPerMonth` |
| `WPP-Version` | `1.0-draft.1` | `0.5` |
| Credential type | `wpp.credential` | `red.intro-credential` |
| Presentation expiry | decimal seconds | seconds in base 36 |
| Agent card | `api`; signing key from the discovery document | an `http` object of URLs and an `mcp` note; key from `/api/public/receipts/key` |
| Door URL | any URL whose last segment is the token | `/puerta/<token>` |
| Close | required | optional (`404` tolerated) |

Request and response field names, paths under the API base, reason codes, error codes, pairing and every deadline
are the same in both.

Left out on purpose, because they do not cross installations or are one product's features: one-shot signals
(`ask`, `pass`, `vouch`) and signed references, shared trips, the weekly digest, receipts that name people, and
"community mode". Asking the owner when the data cannot answer is kept as an option
([spec §9.6](spec.md#96-asking-the-owner-when-the-data-cannot-answer)); the trust formula is kept as a
recommendation ([Appendix B](spec.md#appendix-b-a-trust-model-recommended)).

The implementation that draft 0.5 describes has not been run against this suite. It would fail on the wire values
above until it speaks them.
