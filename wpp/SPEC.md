# Warm Path Protocol (WPP)

**1.0 release candidate 2 · November 2026 · Status: the wire format is frozen for 1.0 unless an implementer finds a defect**

This specification is licensed under [CC BY 4.0](LICENSE-SPEC.md); the code next to it, under the
[Apache License 2.0](LICENSE).

Changes since 0.7 are listed in [§18](#18-changelog). What an implementer needs besides this text is in this
directory (`wpp/` in the reference repository):
the signed formats as a library with no dependencies (`index.js`), every message as a JSON Schema (`schemas.json`),
test vectors (`vectors.json`), a second implementation in one file (`peer.js`) and a conformance runner
(`conformance.js`); see [§19](#19-conformance).

**1.0 in one paragraph.** Wire values are English ([§5.9](#59-wire-values)). Every signed document is a JWS signed
with Ed25519, and what an installation issues is a W3C Verifiable Credential
([§5.10](#510-signed-formats)). The sections below describe the fields and the rules, which did not change; where
they show the encoding of 0.x (a Spanish value, a `payload.signature` pair), §5.9 and §5.10 give the 1.0 encoding,
and a 1.0 implementation MUST still read the 0.x one.

This document describes how personal agents ask each other "do you know someone who…" and turn a yes into a real,
consented introduction, without any party uploading its relationship graph anywhere.

It is written in three layers:

- **v0 (as built):** what the Red PRO agent network does today (`agents.js`, `/api/fed/*` in `server.js`). Every
  normative statement marked *v0* is implemented and covered by `test/agents.test.js`.
- **v0.2 (as built):** what makes it a social layer and not only a router: standing asks, an ask brief, more verbs,
  nameless credentials, doors for outside agents and a private weekly digest. Collected in
  [§17](#17-v02-the-social-layer-as-built); every statement there is implemented and covered by
  `test/social.test.js` and `test/e2e/run.js`.
- **v1 (proposed):** what is missing to make this an open protocol that other implementations and AI agents can
  join. Marked *v1 proposal* throughout and collected in [§13](#13-from-v0-to-v1-proposals).

The key words MUST, SHOULD and MAY are used as in RFC 2119.

---

## 1. Goals and non-goals

**Goals**

1. Let a person reach someone outside their own network through people they trust, in at most two hops.
2. Keep each relationship graph on the node that owns it. Only coarse answers ever leave a node.
3. Never reveal a third party's identity until that third party has said yes to that specific introduction.
4. Let trust between nodes be learned from outcomes, kept privately by each node, and shown only as reasons.
5. Make probing the network (to learn who is in it) expensive and unreliable.
6. Work without AI. Matching is deterministic text matching; an AI agent MAY sit on top as a client.

**Non-goals**

- A global directory, search index or reputation score.
- Automatic introductions. A human approves every reveal.
- Sales prospecting at scale. Sales asks are opt-in per node and quota-limited.
- Anonymity of the seeker towards the person who introduces them. The introducer always knows who is asking (see [§11](#11-what-each-party-learns)).

---

## 2. Invariants

Any conforming implementation MUST preserve these. They are the protocol; the rest is mechanics.

| # | Invariant |
|---|---|
| I1 | **The graph stays home.** No message carries a contact list, a contact's name, a contact's attributes, or any date or recency figure about a relationship. |
| I2 | **Coarse answers only.** A node answers an ask with at most: "there is a path", its strength (`close` / `acquaintance`), its hop count, a state and, for a path that ended, a reason code ([§5.3](#53-offer-object-on-the-wire)). Ids and deadlines are bookkeeping and MUST NOT carry information: ids are random. |
| I3 | **Consent before identity.** A target's name crosses a node boundary only after the target accepted that introduction and it was marked done. |
| I4 | **Humans decide.** An agent MAY say "there is a path" on its own (auto mode), but choosing whom to introduce, and introducing, are always human actions. |
| I5 | **Trust is local.** Trust is one node's private opinion of another, per topic. It is never transmitted, aggregated or published. |
| I6 | **Deniability.** "No answer" never proves "nobody". Nodes stay silent at random, deterministically per holder and set of candidates. |
| I7 | **Bounded reach.** At most two hops from the seeker, and the second only through a first hop that can answer for them. |

---

## 3. Roles and terms

| Term | Meaning |
|---|---|
| **Node** | One person's agent. In v0, `u<id>` is a person on this installation (`u0` is its admin); `r<id>` is a person on another installation, reached over a *link*. |
| **Installation** | A server hosting one or more nodes. Nodes on the same installation talk in-process; across installations they use the HTTP binding ([§5](#5-http-binding-v0)). |
| **Link** | A pairwise, authenticated connection between two installations, created by a one-time pairing code. Each end is a person or, since 0.7, a **community** on that installation ([§5.8](#58-community-links)). |
| **Peers** | The nodes a node will ask. In v0: the admin asks all active members, a member asks the admin (and, in **community mode**, every other active member), and every node also asks its linked remote nodes, and those linked by a community it belongs to. Peer selection is local policy. |
| **Seeker** | The node that wants to reach someone. |
| **Need** | Free text describing who the seeker wants to reach ("someone who has opened operations in Mexico"). 8–300 characters. |
| **Quest** | One search by a seeker: the need plus the offers it collected. |
| **Holder** | A node that has candidates for the need in its own network. |
| **Voucher** | At two hops, the node between seeker and holder that forwarded the ask and answers for the seeker. |
| **Candidate** | A contact in the holder's network who matches the need. Never leaves the holder. |
| **Target** | The candidate the holder chooses to introduce. |
| **Offer** | One path returned to the seeker: "via X there is someone". |

---

## 4. Lifecycle

```
Seeker            Voucher (hop 2 only)        Holder                    Target
  │  ask(need) ──────────┬─────────────────────▶ match locally
  │                      │  forward(need) ─────▶ match locally
  │                      │                       │ (ask mode: owner OKs "say there is a path")
  │◀───────────── offers: {strength, hops, state} (no names)
  │  pick(offer) ───────▶│ vouch? (48 h) ───────▶│ choose candidate (48 h)
  │                      │                       │  create intro + one-time link ──▶ yes / no
  │                      │                       │◀──────────────────────────────── yes
  │◀───────────── state = done, revealed {holder, target}
  │  outcome(fruit | no fruit)                   │◀── target: outcome via its link
```

### 4.1 Offer states

The seeker only ever sees the states marked *visible*. The table gives the wire values of 0.x, which are Spanish;
the 1.0 values are the English names in the first column, in lower case with `_` for a space
([§5.9](#59-wire-values)).
An implementation MUST NOT expose to the seeker, in any form (a flag, a count, a different message), whether any
offer is in a non-visible state: while no offer is visible, every quest looks the same.

| State | v0 wire value | Visible | Meaning |
|---|---|---|---|
| asking | `preguntando` | no | Holder has candidates and owes its owner a decision whether to say so. |
| hidden | `oculta` | no | Owner declined to say there is a path. The seeker never learns this offer existed. |
| available | `disponible` | yes | There is a path. The seeker may pick it. |
| picked | `elegida` | yes | Seeker picked it. Voucher (if any) then holder have 48 h. A quest has at most one offer in `picked` or `accepted` at a time; the seeker MAY withdraw it ([§7](#7-consent-and-reveal)). At two hops the seeker is told only that the first hop is being waited on; the holder is not named before `done`. |
| accepted | `aceptada` | yes | Holder chose a target and created the intro. Waiting on the target. |
| done | `hecha` | yes | Intro made. Names are revealed to the seeker. |
| fruit | `fruto` | yes | Seeker reported it was useful. Terminal. |
| no fruit | `sin_fruto` | yes | Seeker reported it was not useful. Terminal. |
| declined | `rechazada` | yes | Voucher or holder declined, the target said no, the seeker withdrew, or the intro was cancelled. Terminal. Carries a neutral `why`. |
| expired | `vencida` | yes | A deadline passed ([§4.2](#42-deadlines)). Terminal, with one exception: see *late yes* below. |

```
asking ──▶ available ──▶ picked ──▶ accepted ──▶ done ──▶ fruit | no fruit
   │           │            ├──▶ declined   ├──▶ declined
   └──▶ hidden └──▶ expired └──▶ expired    └──▶ expired ··▶ accepted (late yes)
```

In **auto mode** a holder skips `asking` and goes straight to `available` (see [§6.3](#63-answer-modes)).

**Late yes.** An offer that expired while waiting on the target keeps its introduction. If the target says yes
afterwards and the holder completes it, the offer returns to `accepted` and then `done`. No other terminal state
is ever left.

### 4.2 Deadlines

| Waiting for | Limit | On expiry |
|---|---|---|
| Owner to decide whether to say there is a path (`asking`) | 72 h | The offer becomes `hidden`, silently, like a no. |
| Seeker to pick an `available` offer | 14 days | `expired`, reason `lapsed`. Nobody is at fault. |
| Voucher, then holder, after a pick (`picked`) | 48 h each | `expired`, reason `timeout`. Counts as `late` against whoever did not answer ([§8](#8-trust-local-recommended-algorithm)). |
| Target to answer, and holder to complete the introduction (`accepted`) | 21 days from acceptance | `expired`. If the target never answered: reason `target_silent`, nobody at fault. If the target said yes and the holder did not complete it: reason `timeout`, `late` against the holder. |

A seeker MAY close a quest at any time. Offers still in `asking` become `hidden`, so no owner is asked about a search
that ended; across installations this is the close call in [§5.2](#52-endpoints).

---

## 5. HTTP binding (v0)

All calls are HTTPS with JSON bodies. Installations MUST refuse to call non-public addresses and MUST NOT follow
redirects. Calls time out after 8 s; a slow installation never delays a quest, because remote peers are asked in
parallel with local ones. The caller MUST resolve the peer's host name once, check that every address is public, and
connect to those same addresses, so the name cannot move to an internal address between the check and the request.
Responses larger than 1 MB are dropped. Every request carries `WPP-Version: <version>` (`1.0` for this text); a
receiver MUST ignore request fields and headers it does not know.

### 5.1 Pairing

Person A creates a code on installation **X**; person B pastes it on installation **Y**.

1. X generates a random `token` (18 bytes, base64url) and stores only `sha256(token)`.
   The **pairing code** is `base64url(JSON {"u": "<X origin>", "t": "<token>"})`. It is single use and valid for
   **72 hours**; an unused code is deleted after that.
2. Y generates `secretY` (24 random bytes, hex) and calls:

   ```http
   POST <X>/api/fed/join
   { "token": "<t>", "url": "<Y origin>", "secret": "<secretY>", "name": "<B's display name>", "kind": "person" }
   ```
   `kind` is `person` or `community` (absent means `person`). For a community end, `name` is the community's name.
3. X checks the token hash, generates `secretX`, stores `sha256(secretX)` and `secretY`, and replies
   `{ "secret": "<secretX>", "name": "<A's display name>", "pending": true, "kind": "person" }`. The link on X is **awaiting
   confirmation**: X neither answers nor sends anything over it.
4. Y stores `secretX` and `sha256(secretY)`. Because the reply said `pending`, its link **waits**: Y sends nothing
   over it either.
5. A is shown B's display name, Y's origin and whether the other end is a community, and confirms or rejects. The name is whatever the joiner sent and
   the code may have reached someone else, so this is the step where a person checks who is on the other end.
   On confirm, X activates its link and calls `POST <Y>/api/fed/confirm`; Y activates its link on the first call
   that arrives with the right secret. On reject, X calls `POST <Y>/api/fed/unlink` and deletes its side.
   A request nobody confirms is deleted after 72 hours, on both sides.

A joiner on 0.4 or earlier ignores `pending` and treats the link as active; its calls get `401` until A confirms.
An X on 0.4 or earlier sends no `pending` and the link is active at once, as before.

From then on each side calls the other with `Authorization: Bearer <the secret the other side gave it>` and checks
incoming calls against the hash it holds. Join is rate-limited (20/h per client address). Federated calls are limited
to 600/h **per link**, so one busy installation cannot use up another's allowance, and to 3000/h per client address
before authentication.

### 5.2 Endpoints

All endpoints below are authenticated per link: by a signature ([§5.5](#55-signed-requests-and-keys)) once the
link has moved to signatures, by the link's bearer secret until then, and always by the bearer token for a door.
`qid` and `o` are the remote installation's ids. Every response carries `WPP-Version`.

**Ask**

```http
POST /api/fed/ask
{ "idem": "k3J9aXq0Zb1Tn5Ld", "need": "someone who opened operations in Mexico", "hop": 1, "behalf": "",
  "brief": { "intent": "consejo", "urgency": "normal" }, "creds": ["<presentation>", "…"],
  "seeker": { "key": "<seeker's agent key>", "name": "Ana Pérez", "aud": "https://y.example", "nonce": "…", "created": 1794600000, "sig": "…" } }
→ { "qid": 96318220417745, "offers": [ { "id": 1804417263, "state": "disponible", "strength": "cercano", "hops": 1,
                               "deadline": null, "revealed": null, "why": "", "whyCode": "" } ] }
```

- `idem` (optional, 8–64 characters of `A-Z a-z 0-9 _ -`) is an idempotency key chosen by the caller. A repeat of an
  ask with the same key on the same link returns the quest already created and asks nobody again, so a caller that
  timed out can retry safely.
- `qid` and offer `id` are random integers (below 2^53). They MUST NOT be sequential: a gap between two visible
  offer ids would tell the seeker that offers it cannot see exist, and a counter would show how busy an installation is.
- `hop` is 1 when the caller is the seeker's own node, 2 when the caller is forwarding for someone else.
  A remote installation receiving `hop: 1` MAY forward one more hop; receiving `hop: 2` it MUST NOT.
- `behalf` is the seeker's display name (≤ 80 chars) when the caller is not the seeker, and always when the
  caller's end of the link is a community. Empty means "the person on the other end of this link is asking".
- `seeker` (optional) is the seeker's signature over the ask ([§5.7](#57-signed-asks)). A receiver that knows it
  MUST reject an ask whose `seeker` does not verify, and MUST use the signed name in place of `behalf`.
- `brief` (optional) is the ask brief of [§17.2](#172-ask-brief-pre-qualification). `creds` (optional, ≤ 5) are
  credential presentations ([§17.4](#174-credentials)); they are only sent when the caller is the seeker's own node.
- The receiving installation asks only the node that owns the link, under the same rules as a local ask
  ([§6](#6-answering-rules)); if its end of the link is a community, it asks that community's members
  ([§5.8](#58-community-links)).
- A linked installation is limited to 30 quests per month per link, counting those it forwards for others. The
  per-pair cap of [§6.1](#61-refusals-silent-the-holder-returns-nothing) (20 asks per 30 days to one holder) applies
  on top, and is the one that binds for the link's owner, who is asked on every quest. A door
  ([§17.5](#175-doors-outside-agents)) has the local quota and its `behalf` is ignored: one door speaks for one person.
- **Validating answers.** The caller MUST treat the response as untrusted: keep only offers whose `id` is a positive
  integer and whose `state` is a visible state, at most 10 per remote quest; coerce `strength` to the two known
  values, `deadline` to a timestamp, `revealed.holder` / `revealed.target` to one line of ≤ 80 chars, `why` to
  ≤ 200 and `whyCode` to a known code or empty. A remote `done` on an offer the seeker never picked MUST NOT earn
  trust, and a remote `declined` or `expired` on an offer the seeker never picked MUST NOT cost any.

**Status (polling)**

```http
GET /api/fed/quest/:qid
→ { "offers": [ <offer>, … ] }
```

Callers SHOULD poll at most once per minute per quest. Toward a peer whose card lists `poke` (below), the reference
polls 15 times less often (every 15 minutes) and at once when a poke arrives.

**Poke**

```http
POST /api/fed/poke
{ "qid": 96318220417745 }
→ { "ok": true }
```

The holder's installation tells the seeker's that something it would see on `GET /api/fed/quest/:qid` changed.
`qid` is the public id the holder gave for that quest. The poke carries no state: the receiver reads the quest as
it would on a poll, at once. The answer is `{ "ok": true }` whatever the `qid`, also for a quest the receiver does
not know, so a poke cannot be used to learn which quests exist; a `qid` that is not a positive integer is `400`.

- A holder sends it only to a peer whose card lists `poke`, and only when the visible offers change: the reference
  hashes the offers as they would go on the wire and pokes when the hash differs from the last one sent. Changes
  within 1.5 s of each other go out as one poke.
- A holder MUST NOT poke for a change that is not visible, such as an offer that becomes `asking` or `hidden`: that
  is exactly what [§4.1](#41-offer-states) says the seeker must not learn, and a poke with nothing new to read would
  say it.
- When an introduction tied to a quest changes on the holder (the target answers or reports from their link, the
  owner marks it done), the holder brings that quest up to date at once, so that the poke goes out promptly.
- Polling stays the fallback. A lost poke costs at most one poll interval.

**Pick**

```http
POST /api/fed/quest/:qid/pick
{ "o": 1 }
→ { "id": 1, "state": "elegida", "deadline": "2026-11-14T10:00:00.000Z", … }
```

Only valid when the offer is `available` and the quest has no other offer in `picked` or `accepted`; otherwise `409`.
When the ask carried a late name ([§5.7](#57-signed-asks)), the body also carries `"seeker": { "name", "salt" }`;
without a name that matches the signed hash the pick is refused with `400`.

**Outcome**

```http
POST /api/fed/quest/:qid/outcome
{ "o": 1, "ok": true }
→ { "ok": true, "state": "fruto", "receipt": "<receipt>", "cred": "<credential>" }
```

Valid when the offer is `done`. A repeat with the same `ok` on an offer that already has that outcome returns the
same answer, so a caller whose call was lost can send it again. A caller SHOULD repeat it until it is answered,
backing off; the reference retries after 1 minute, 5 minutes, 30 minutes, 2 hours, 6 hours and then once a day,
for 90 days from the first try, whether or not anyone looks at the quest, and also after the quest ended or was
closed. `receipt` is present when the outcome is useful and the receiver issues receipts across installations
([§10.2](#102-receipts-across-installations)); `cred` too, when the seeker's credential is already issued, which
waits for the target's confirmation ([§17.4](#174-credentials)).

**Countersign**

```http
POST /api/fed/quest/:qid/countersign
{ "o": 1804417263, "s": "<seeker's countersignature>" }
→ { "ok": true, "receipt": "<receipt with the countersignatures it has>" }
```

The seeker's installation returns the seeker's countersignature of the receipt it was given. `404` if the offer
has no receipt, `409` if the signature is not by the key the receipt names. Repeating it changes nothing. It is
retried as the outcome is, with the same backoff and for the same 90 days.

**Withdraw**

```http
POST /api/fed/quest/:qid/withdraw
{ "o": 1804417263 }
→ { "id": 1804417263, "state": "rechazada", "whyCode": "withdrawn", … }
```

The seeker takes back a pick. Valid while the offer is `picked`, or `accepted` and the target has not said yes;
otherwise `409`. See [§7](#7-consent-and-reveal).

**Confirm**

```http
POST /api/fed/confirm
→ { "ok": true }
```

Sent once by the installation that issued a pairing code, after its owner confirmed the joiner
([§5.1](#51-pairing)). It carries nothing; arriving with the link's secret is what activates the waiting link.

**Close**

```http
POST /api/fed/quest/:qid/close
→ { "ok": true }
```

The seeker stopped looking. The receiver closes the quest and hides offers still in `asking`. A caller SHOULD send
it when its seeker closes a quest; a receiver that does not implement it answers `404`, which the caller ignores.
Close is best-effort: it is not retried.

**Unlink**

```http
POST /api/fed/unlink
→ { "ok": true }
```

The caller is removing the link. The receiver deletes its side, so it stops calling with a secret that no longer
works. Sent best-effort before the caller deletes its own side. Not available to a door.

**Opt-out set and evaluation**

```http
GET /api/fed/optout
→ { "key": <RSA public key as a JWK>, "set": ["<value>", …], "at": "2026-11-16T10:00:00.000Z" }
POST /api/fed/optout/eval
{ "b": ["<blinded value>", …] }
→ { "s": ["<evaluated value>" | null, …] }
```

Blind opt-out lookups; see [§5.11](#511-blind-opt-out-lookups). Not available to a door (`404`).

### 5.3 Offer object (on the wire)

| Field | Type | Notes |
|---|---|---|
| `id` | int | Random offer id, unique within the quest. Not sequential. |
| `state` | string | One of the visible states in [§4.1](#41-offer-states). |
| `strength` | `"cercano"` \| `"conocido"` | close / acquaintance. See [§6.4](#64-strength). |
| `hops` | int | 1 or 2. |
| `deadline` | ISO 8601 \| null | Only while `picked`. |
| `revealed` | `{holder, target}` \| null | Display names. Only once `done`. |
| `why` | string | Human-readable reason for `declined` / `expired`, in the answering installation's language. For display only. |
| `whyCode` | string | Machine-readable reason for `declined` / `expired`; empty otherwise. A receiver MUST decide on this, never on the text of `why`. |
| `receipt` | string | Only on `fruit`, when a receipt exists: the receipt with the countersignatures it has so far ([§10.2](#102-receipts-across-installations)). |
| `cred` | string | Only on `fruit`, next to `receipt`, once the holder's installation has issued the seeker's credential ([§17.4](#174-credentials)). Only to the seeker's own installation. |

Nothing else is sent. In particular: no trust value, no candidate count, no topic, no dates of contact.

**Reason codes**

| `whyCode` | Meaning | Trust effect at the seeker |
|---|---|---|
| `no_fit` | The holder said there was a path and then declined as "doesn't fit". | `broken` against the first hop |
| `timeout` | The voucher or holder did not answer in time, or the holder did not complete an introduction the target accepted. | `late` against the first hop |
| `voucher_declined` | The voucher preferred not to pass the ask. | none |
| `not_worth_passing` | The holder judged the ask not worth passing. | none |
| `target_declined` | The target said no. | none |
| `target_silent` | The target never answered. | none |
| `no_candidates` | The candidates stopped being offerable before the introduction. | none |
| `lapsed` | Nobody picked the offer within 14 days. | none |
| `cancelled` | The introduction was cancelled. | none |
| `gone` | The holder no longer uses the installation. | none |
| `withdrawn` | The seeker withdrew the pick. | none |

A reason code names the kind of ending, and with it the role involved (voucher, holder or target), never a person.
At two hops the holder is still not named before `done`. A receiver that gets no code (a peer on 0.3 or earlier)
MAY fall back to the text of `why`. Unknown codes MUST be treated as no code.

### 5.4 Errors

`401` invalid link · `403` the other installation has the agent network off · `404` unknown quest or code ·
`409` wrong state · `429` rate or quota limit. Bodies are `{ "error": "<message>", "code": "<code>" }`: the
message is for a person and is not stable; the code is one of `bad_request`, `invalid_link`, `network_off`,
`not_found`, `wrong_state`, `rate_limited`, `error`. A `429` carries `Retry-After`.

### 5.5 Signed requests and keys

Each installation has an Ed25519 **request key**, published in its card ([§5.6](#56-installation-card-and-features))
as `keys.requests: { alg, key, kid }` (`key` is the 32-byte public key, base64url; `kid` is the first 22 characters
of the base64url SHA-256 of that key).

**Signing.** A request is signed as in HTTP Message Signatures (RFC 9421) with the label `sig1`:

```http
POST /api/fed/ask
WPP-Link: Xo3k…                                   the handle the receiver gave this link
Content-Digest: sha-256=:…:                       RFC 9530, only when there is a body
Signature-Input: sig1=("@method" "@target-uri" "wpp-link" "content-digest");created=1794600000;nonce="…";keyid="…";alg="ed25519"
Signature: sig1=:…:
```

The covered components are `@method`, `@target-uri` and `wpp-link`, plus `content-digest` if and only if the
request has a body, in that order. A receiver MUST reject a signature that covers anything else, that omits one
of these, whose `created` is more than 300 seconds from its clock, whose digest does not match the bytes
received, or that it has already seen (compared as bytes, not as text). The parameters are `created`, a random
`nonce` (so two identical requests in the same second differ), `keyid` and `alg`, in that order. "Seen" means seen by
any process of the installation within twice the validity window: an installation that runs several processes, or
restarts, keeps seen signatures where every process reads them (the reference keeps a digest of each in a shared
table, `fed_seen`, for 600 seconds), so a replay is refused wherever it lands. `@target-uri` is the full address the caller used; a receiver behind a
proxy checks it against each address it is known by. The link is found by `WPP-Link`, and the signature is
checked with the key stored for that link, so one installation key can serve many links.

**Moving a link to signatures.** Pairing ([§5.1](#51-pairing)) still exchanges bearer secrets, so that either
side may be an older version. Before any call over a bearer link, a caller that finds `signatures` in the peer's
card sends:

```http
POST /api/fed/rotate                              authenticated with the bearer secret
{ "key": "<caller's request key>", "link": "<handle the caller wants to be addressed by>" }
→ { "key": "<receiver's request key>", "link": "<handle the receiver wants to be addressed by>" }
```

Each side MUST check that the key it was given is the one the other side's origin publishes in its card; this
ties the key to the address, which pairing alone did not. The caller then signs from that call on and deletes
the secret it used to call with. The receiver keeps calling and accepting with the bearer secret until the first
signed request from the caller arrives; only then does it sign its own calls and delete both secrets. So a lost
reply costs nothing: the caller repeats the same request, and the receiver answers with the same handle. Each
side stops accepting the other's secret when it first receives a signed request over that link, and the caller
also when its first signed request is answered. If both sides
start at the same time, each keeps the handle it already offered.

**Rotating a key.** An installation MAY replace its request key at any time. Before its next call over each
link it sends `POST /api/fed/rotate { "key": "<new key>" }` signed with the key that link still knows; the
receiver stores it, unless the caller's card is readable and publishes a different key. The receiver also keeps
the previous key until it sees a request signed with the new one, so a lost reply can be repeated; a notice that
verifies only with that previous key is accepted only if the caller's card is readable and publishes the new key. If the
notice fails, the caller goes on signing with the key that link knows. Old private keys are kept only while
some link still knows them. The card is served `no-cache`, since it is where the current key is read.

A door ([§17.5](#175-doors-outside-agents)) keeps its bearer token: it is one-way, and its guest may be any
assistant.

### 5.6 Installation card and features

`GET /.well-known/wpp.json` returns `{ wpp: [versions], installation, features: [names], limits, keys, verify }`.
It names no person. A caller SHOULD read the peer's card (the reference caches it for an hour) and MUST NOT send a
call the peer does not support when the card says so:

| Feature | Meaning | Assumed from version when not listed |
|---|---|---|
| `reason-codes`, `idempotency`, `close`, `unlink` | [§5.2](#52-endpoints), [§5.3](#53-offer-object-on-the-wire) | 0.4 |
| `withdraw`, `confirm` | [§5.2](#52-endpoints), [§5.1](#51-pairing) | 0.5 |
| `signatures`, `rotate` | [§5.5](#55-signed-requests-and-keys) | never: only when listed |
| `neutral-wire` | [§5.9](#59-wire-values) | 1.0 |
| `jose` | [§5.10](#510-signed-formats). A caller sends a 0.7 peer (one that does not list it) the signed ask as the object of 0.7. | never: only when listed |
| `countersigned-receipts` | [§10.1](#101-receipts-and-countersignatures) | never: only when listed |
| `receipts`, `credentials`, `doors`, `brief`, `standing` | [§17](#17-v02-the-social-layer-as-built) | never: only when listed |
| `signed-asks` | [§5.7](#57-signed-asks) | never: only when listed |
| `remote-receipts`, `target-keys` | [§10.2](#102-receipts-across-installations), [§10.3](#103-the-targets-own-key) | never: only when listed |
| `communities` | [§5.8](#58-community-links) | never: only when listed |
| `late-name` | [§5.7](#57-signed-asks) | never: only when listed |
| `optout-lookup` | [§5.11](#511-blind-opt-out-lookups) | never: only when listed |
| `poke` | [§5.2](#52-endpoints) | never: only when listed |

A peer whose card cannot be read is not assumed to lack anything: best-effort notices (`close`, `unlink`) are
still sent, and the link stays on whatever it uses now. A card that could not be read is asked for again after
a minute. Unknown feature names MUST be ignored.

### 5.7 Signed asks

The seeker's node signs each ask it sends to another installation with a key of the seeker's (Ed25519). The
`seeker` object is `{ key, name | nameHash, aud, nonce, created, sig }`:

- `key`: the public key, 32 bytes base64url. It SHOULD be different for each installation asked and stable for
  each one, so that installations cannot link one seeker's asks by key while receipts and credentials from one
  installation still bind to one key. The reference derives it from the agent key: the Ed25519 key whose seed is
  `HMAC-SHA256(agent private key, "wpp-seeker|" + aud)`.
- `name`: the seeker's display name, one line, ≤ 80 characters. Or, in its place, `nameHash`
  ([late name](#late-name) below). Exactly one of the two.
- `aud`: the origin of the installation this ask is addressed to, lower case, no trailing slash.
- `nonce`: 8–64 characters of `A-Z a-z 0-9 _ -`. `created`: Unix seconds.
- `sig`: the signature, base64url, over the bytes `wpp-ask\n` followed by the JSON object
  `{aud, created, name, need, nonce}` (`nameHash` in place of `name` when that is what is sent) with keys in
  alphabetical order and no spaces, where `need` is the need as sent:
  trimmed, runs of white space collapsed to one space, at most 300 characters.
  The object is serialized as `JSON.stringify` does: UTF-8, non-ASCII characters not escaped.

A receiver MUST reject (`400`) a `seeker` whose fields are malformed, whose `created` is more than 300 seconds
from its clock or whose signature does not verify. When it verifies:

- If `aud` is not the receiver's own origin, the ask was forwarded: the receiver MUST treat it as `hop: 2`
  whatever `hop` says, so it goes no further. The receiver's origin is the one it is configured with; an origin
  taken from the incoming request counts only when none is configured.
- The seeker's name is the signed `name`. `behalf` is ignored when it differs.
- The receiver records `key` with the quest. It is the key the receipt names for the seeker
  ([§10.2](#102-receipts-across-installations)).

A node that forwards a remote seeker's ask sends the `seeker` object it received, unchanged. An ask with no
`seeker` (a caller on 0.6 or earlier, or a door) is handled as before. So a forwarder can still strip the
signature and present the ask as its own person's; what it cannot do is keep the seeker's name while changing the
need, change the name, or pass a forwarded ask off as a direct one.

#### Late name

When the seeker is not "the person on the other end of the link" (the ask is forwarded, or the caller's end is a
community) and the receiver's card lists `late-name`, the caller SHOULD NOT send the seeker's name with the ask:

- `seeker` carries `nameHash` = base64url(SHA-256(`salt` + `|` + name)), with `salt` 16 random bytes in base64url
  kept by the caller, and `behalf` is empty.
- The receiver stores the quest with no name. Whoever decides whether to say there is a path sees only where the
  ask comes from ("someone from *community*", "a contact of *the link's person*").
- The name travels with the pick: `POST …/pick { "o": …, "seeker": { "name": "…", "salt": "…" } }`. The receiver
  MUST refuse the pick (`400`) unless the name hashes to the signed `nameHash`; from then on it is the quest's
  `behalf`, so the holder sees who is asking before choosing whom to introduce, and it is the `from` of a receipt.
- A node that forwards such an ask passes `seeker` unchanged and, at the pick, the same `name` and `salt`. It
  MUST NOT forward it to a peer that does not list `late-name`.
- Two asks over one link count as the same ask ([§6.1](#61-refusals-silent-the-holder-returns-nothing)) only when
  they carry the same seeker key.

So an installation with no path, or whose paths are never picked, learns the need and the link it came over, not
who asked.

In 1.0 the `seeker` member is one string, a JWS ([§5.10](#510-signed-formats)): the same statement, with the key
in the header and `aud`, `iat`, `jti`, `need` and `name` or `name_hash` in the payload. The object above is how
0.7 sent it; a receiver MUST accept both, and a node that forwards an ask passes on what it received.

### 5.8 Community links

Either end of a link MAY be a community of that installation instead of one person: the installation's own
community, or one created by a member. Only whoever organizes the community can connect it or cut the link.

- **Outgoing.** Every member's node counts the link among its peers. An ask over it always carries a `seeker`
  signature and the seeker's name: in `behalf`, or as a [late name](#late-name) when the peer supports it, since
  nobody in particular is "the person on the other end".
- **Incoming.** An ask over the link is put to the community's members as a local ask from one remote node, each
  under their own rules ([§6](#6-answering-rules)); the reference keeps the 8 most likely, as for any ask on an
  installation. It is never forwarded: a community link is one hop on both sides, and a node that is not a member
  does not reach the other community through a member (I7).
- **Trust** is each member's own opinion of the remote community as one node (I5). A `spam` mark by one member
  lowers only that member's trust in it. Each remote seeker, named by the key that signs their ask
  ([§5.7](#57-signed-asks)), also gets their own row at each holder, whose prior is the trust in the community. A
  `spam` mark counts against the community and against that seeker's row, so the seeker who sent the ask falls
  further than the rest. The seeker's row only lowers: trust in an ask is min(trust in the community, trust in
  that seeker). It is local, like every other row, and never sent.
- **Quotas.** The link has the quota of any link (30 quests per month, 20 asks per 30 days to each holder); the
  seeker's own monthly quota applies on its installation.
- The pairing `kind` tells each side what the other end is. It is display only: a receiver decides whom to ask
  from its own end of the link, never from what the peer says it is.

### 5.9 Wire values

From 1.0 these values travel in English. A receiver MUST accept both spellings wherever one appears. A sender uses
the English ones with a peer that speaks 1.0 (its card lists `neutral-wire`, or its request carries
`WPP-Version: 1.0` or later) and the 0.x ones otherwise; a response uses the spelling of the version the request
named, and the 0.x one when it named none.

| What | 1.0 | 0.x |
|---|---|---|
| Offer state | `available`, `picked`, `accepted`, `done`, `fruit`, `no_fruit`, `declined`, `expired` | `disponible`, `elegida`, `aceptada`, `hecha`, `fruto`, `sin_fruto`, `rechazada`, `vencida` |
| Strength | `close`, `acquaintance` | `cercano`, `conocido` |
| Brief intent | `advice`, `service`, `job`, `investment`, `partner`, `sales` | `consejo`, `servicio`, `trabajo`, `inversion`, `socio`, `venta` |
| Brief urgency | `now`, `normal`, `no_rush` | `ya`, `normal`, `sin_apuro` |
| Receipt outcome | `fruit` | `dio fruto` |

Reason codes, error codes and feature names were English from the start. `why` is free text for a person, in
whatever language the answering installation uses; nothing is ever decided on it.

### 5.10 Signed formats

From 1.0 every signed document uses published formats, so that it can be read and checked with ordinary tools.
Requests between installations already did (HTTP Message Signatures, [§5.5](#55-signed-requests-and-keys)).

**Keys and signatures.** A key is an Ed25519 public key, written as a JWK `{"kty":"OKP","crv":"Ed25519","x":…}`
(RFC 8037) and named by its JWK thumbprint (RFC 7638, SHA-256, base64url). A signature is a JWS in compact form
(RFC 7515) with `alg` `Ed25519` (RFC 9864); a verifier MUST also accept `EdDSA`, the name RFC 9864 deprecates.
An installation publishes its keys as a JWK Set at `/.well-known/jwks.json`, each with its thumbprint as `kid`,
and its card repeats them ([§5.6](#56-installation-card-and-features)).

**What an installation issues** (receipt, credential, reference) is a Verifiable Credential (W3C VC Data Model
2.0) secured with JOSE (W3C VC-JOSE-COSE): header `typ` `vc+jwt`, `cty` `vc`, and the payload is the credential
itself.

```json
{ "@context": ["https://www.w3.org/ns/credentials/v2", "https://www.w3.org/ns/credentials/undefined-terms/v2"],
  "type": ["VerifiableCredential", "WppIntroReceipt"],
  "id": "urn:wpp:rc_…", "issuer": "https://holder.example", "iss": "https://holder.example",
  "validFrom": "2026-11-15T00:00:00Z",
  "credentialSubject": { "from": "Ana Pérez", "connector": "Beto Díaz", "via": [], "topic": "…", "outcome": "fruit",
                         "introducedOn": "2026-11-01", "confirmedOn": "2026-11-15", "seekerAt": "https://seeker.example",
                         "seekerKey": "<thumbprint>", "targetKey": "<thumbprint>", "targetOwnKey": "<thumbprint>" } }
```

- `type` is `WppIntroReceipt` ([§10.1](#101-receipts-and-countersignatures)), `WppIntroCredential`
  ([§17.4](#174-credentials)) or `WppReference` ([§17.3](#173-more-verbs)). `credentialSubject` carries the
  fields those sections list, with the same names; keys are named by thumbprint.
- `issuer` is the installation's origin. An installation with no address configured uses
  `urn:wpp:installation:<thumbprint of its key>`.
- A credential's `validFrom` is the first day of its month, never the day of the introduction. It is bound to its
  holder with `cnf: { "jkt": "<thumbprint>" }` (RFC 7800, RFC 9449), and its `credentialSubject` has only `role`,
  `topic` and `month`.
- `kid` is `<issuer>/.well-known/jwks.json#urn:ietf:params:oauth:jwk-thumbprint:sha-256:<thumbprint>`.
  VC-JOSE-COSE defines no way to fetch an issuer's key; this protocol's is the JWK Set and the card.
- The terms of `credentialSubject` have no JSON-LD context of their own yet, which is why the second context is
  the W3C one for undefined terms. A context for them is part of what a 1.0 final needs.

**A countersignature** is a JWS with `typ` `wpp-countersign+jwt`, the signer's key in the header's `jwk`, and
payload `{ "receipt": "<SHA-256 of the receipt's text, base64url>", "role": "seeker" | "target", "outcome":
"fruit", "iat": … }`. Countersignatures follow the receipt, each after a `~`:
`<receipt>~<countersignature>~<countersignature>`. Which is whose is said by `role`, not by position.

**Showing a credential** follows the key binding of SD-JWT (RFC 9901 §4.3): `<credential>~<key binding JWT>`, the
second with `typ` `kb+jwt`, the holder's key in `jwk`, and payload `iat`, `aud`, `nonce` and `sd_hash` (the
SHA-256 of `<credential>~`). A verifier checks that the key's thumbprint is the credential's `cnf.jkt`, that `aud`
is itself and that `iat` is less than an hour old.

**A signed ask** ([§5.7](#57-signed-asks)) is a JWS with `typ` `wpp-ask+jwt`, the seeker's key in `jwk`, and
payload `{ "aud", "iat", "jti", "need", "name" | "name_hash" }`.

**Reading 0.x.** A document with two dot-separated parts is of 0.x and is checked as §10.1 and §17.4 describe,
with its short fingerprints. Countersigning and showing use the format of the document they are about, so a
receipt issued under 0.x keeps working exactly as it did. The agent card of a door
([§17.5](#175-doors-outside-agents)) is still a signed JSON object: changing it would break the assistants that
read it today.

### 5.11 Blind opt-out lookups

A person who asked not to be proposed ([§7](#7-consent-and-reveal)) should not be proposed through an installation
linked to the one they asked, and no installation should learn who opted out where. Each installation keeps those
people only as values of a function that only it can compute, publishes the values to its links, and evaluates the
function blind for a linked installation that is about to introduce someone. Feature `optout-lookup`.

**Contact keys.** A person's contact keys are `q:` followed by the last 10 digits of each phone number, and `e:`
followed by each email address, trimmed and in lower case. A phone with fewer than 10 digits gives no key: 8 digits
repeat across countries. Every installation MUST compute them the same way, or nothing matches (`claimKeysOf` in
`wpp/index.js`).

**The key.** Each installation has an RSA key of 2048 bits with e = 65537, used for nothing else. Its public half
is published as a JWK `{ "kty": "RSA", "n", "e", "kid" }`, where `kid` is the RFC 7638 thumbprint. `k` is the length
of `n` in bytes.

**The function.** For a contact key `x`:

```
T    = SHA-256("wpp-optout\n" || x || I2OSP(0, 4)) || SHA-256("wpp-optout\n" || x || I2OSP(1, 4)) || …
H(x) = OS2IP(first k + 16 bytes of T) mod n
F(x) = base64url(SHA-256("wpp-optout-out\n" || I2OSP(H(x)^d mod n, k)))
```

`H` is a full-domain hash in the manner of MGF1: SHA-256 over the domain-separated key (UTF-8) and a 4-byte
big-endian counter from 0, the outputs concatenated, cut to `k + 16` bytes (so the reduction has no useful bias),
read as a big-endian integer and reduced mod `n`. `d` is the private exponent.

**The registry.** An installation keeps the people who asked not to be proposed only as `F(x)`, one entry per
contact key, for every network on it. It MUST NOT store the phone or email with the entry. Without the private key,
an entry says nothing about whom it belongs to.

**Endpoints.** Both are signed calls over a link ([§5.5](#55-signed-requests-and-keys)); a door gets `404`.

```http
GET /api/fed/optout
→ { "key": { "kty": "RSA", "n": "…", "e": "AQAB", "kid": "…" }, "set": ["<F value>", …], "at": "2026-11-16T10:00:00.000Z" }
```

`set` is newest first, at most 20000 values.

```http
POST /api/fed/optout/eval
{ "b": ["<blinded value>", …] }
→ { "s": ["<evaluated value>", null, …] }
```

- At most 10 values per call; none, or more, is `400`. Each `b` is base64url of exactly `k` bytes, an integer in
  [2, n). The receiver answers `b^d mod n` for each, as `k` bytes in base64url, in the same order, and `null` for
  an entry that is not valid.
- A link has at most 200 values evaluated per day; past that, `429`.

**Asking.** For each contact key `x` of the person (at most 10), the asker:

1. picks a random `r` coprime to `n` and sends `b = H(x) · r^e mod n`;
2. unblinds the answer `s'` to `s = s' · r^-1 mod n`;
3. MUST check that `s^e mod n = H(x)`. An answer that does not verify (another key, or made up) counts as no answer;
4. computes `F(x)` from `s` and looks for it in the published set.

This is an RSA blind signature (RFC 9474) over a full-domain hash. The result is deterministic, so it can be
compared with the set, and verifiable, so a wrong answer is noticed. `b` is uniformly distributed and says nothing
about `x`.

**When.** A holder's installation checks the target at the moment its owner chooses whom to introduce
([§7](#7-consent-and-reveal)), before the introduction is created and before the target gets anything: first its
own registry, then every active linked installation whose card lists `optout-lookup` and whose published set is
not empty. It SHOULD cache each published set; the reference keeps it 6 hours, and 30 minutes after a failure. A
linked installation that does not answer does not block the introduction. If the target opted out anywhere, the
choice is refused (`409`, "choose someone else") and the contact is marked "do not offer" in the holder's network.

**Adding entries.** An entry is added only through something that reaches the person: a confirmed email, or one
of their own links. Typing a phone or an email is not enough.

- With an email at the public page `/no-ofrecer`. The installation mails a one-time confirmation link, valid
  48 hours; only opening it adds the entry. The answer to the request is the same whether or not the person is in
  any network. A phone typed there is refused (code `phone_needs_link`), because it cannot be checked. An
  installation that cannot send mail answers `503` (code `no_mail`).
- With "Don't propose me" from one of their own links: an introduction link (`/si/…`) or the link to fill in their
  profile (`/ficha/…`). This adds every contact key of that contact.

**Removing entries.** Only through a confirmed email, from the same page. Never from a link: whoever created a link
also holds it, and removing, unlike adding, is not a restriction. Contacts saved after an entry was added are swept
once a day and marked "do not offer".

**What each side learns.** The evaluating installation learns that a linked installation is about to introduce
someone, and how many contact keys that person has; not who. The asker learns only whether its own contact opted
out there. A linked installation could use the evaluation endpoint to test numbers it guesses. That is bounded by
200 values per link per day, and what it learns is that a number opted out on that installation, which is of low
sensitivity. The size of the published set says how many entries an installation has. See [§12](#12-threat-model).

---

## 6. Answering rules

What a holder does when asked. In v0 these are MUST; they are what keeps I1, I2 and I6 true in practice.

### 6.1 Refusals (silent: the holder returns nothing)

A holder MUST return no offer when any of these hold:

1. Its owner set the agent to **off**.
2. The need looks like a sales ask and the owner did not opt in to sales asks.
3. The same asker already sent this holder **20 asks in the last 30 days**.
4. The need is **essentially the same** as one this asker already sent and got no answer for. "Same" is compared by
   concept, not wording: Jaccard ≥ 0.6 over canonical concept tokens, so "lawyer" and "legal advice" count as the same.
   Rephrasing does not change the answer. Two needs that name different places or companies are **not** the same,
   however alike the rest is: "a labour lawyer in Madrid" and "…in Barcelona" are two asks. Which words are a place
   or a company is decided by the comparing node from its own contacts (their cities, countries and companies);
   a place the node has nobody in does not split asks.
5. The need **names someone** in the holder's network (every word of a ≥2-word contact name appears in the need).
6. The need **pinpoints someone** without naming them: exactly one contact matches both a company and a role
   mentioned in the need ("the CFO of Acme"). "Someone at Acme" is still a normal ask. A need that carries an
   **identifier** (an email address, a phone number, a URL or an `@handle`) is refused the same way, whether or not
   it matches anyone: it asks about one person, not about a kind of person.
7. **Random silence:** with probability 0.08 the holder stays silent even with candidates. The draw is
   `HMAC-SHA256(installation_secret, holder | sorted ids of the candidates found)`. It does not depend on who asks
   or on the wording, so repeating the ask, rewording it or asking from many nodes gives the same result and the
   silence cannot be averaged away. The draw changes only when the set of candidates does. Not drawn again when the same asker already got an answer to
   essentially the same need, so an answered ask does not turn silent when reworded.

Every ask, answered or not, is logged (asker, holder, canonical tokens, answer) for 60 days to enforce rules 3 and 4.

### 6.2 Eligible candidates

A contact is **offerable** if it has a name, is not deleted, not private, not marked "do not offer", is not
sample data, and is not itself another node (a member, the admin or a linked peer). The asker, and the voucher at
two hops, are excluded from their own results.

An offerable contact is **known** when the owner has real history with them: at least one recorded meeting (email
exchanges count when mail is connected), an introduction the owner made with them that was completed, or
closeness ≥ 3 (colleague or closer).

Offerable contacts who are not known (most of a freshly imported address book) still count as candidates, ranked
after known ones, but the agent MUST NOT vouch for them on its own:

- the offer always starts `asking`, even in auto mode, unless a known candidate also matches;
- the owner sees them flagged ("you have nothing logged with them: only introduce them if you know them");
- strength is computed from known candidates only, so an offer backed only by unconfirmed contacts is `acquaintance`.

This keeps the protection (nobody is offered without the owner saying they know them) while making a new node
useful from its first day.

Candidates are matched to the need locally (in v0, `core.whoDoes`: synonyms, negation, stemming) and ranked by
closeness minus a penalty for a cold relationship and for stale profile or stale "looking for". At most six are kept.
**None of this leaves the holder**; it only decides whether there is a path and its strength.

Matching also reads **hints** from how the owner saved a contact, for contacts that are only a name and a phone
number: a descriptor in the name ("Marta (abogada)", "Laura - Globant", "Juan Plomero", "Arq. Pérez") and the company
in a work email domain (`ana@globant.com`, never webmail). Hints are derived at match time and never stored. Rule 6
of [§6.1](#61-refusals-silent-the-holder-returns-nothing) (pinpointing) MUST consider hints too.

### 6.3 Answer modes

Each owner picks one:

| Mode | Behaviour |
|---|---|
| **off** | Never answers. |
| **ask first** (default) | The offer starts `asking`. The owner sees the need, who asks, why to trust them, and their own candidates, and decides whether to say there is a path. Until then the seeker sees nothing, not even that somebody is being asked. |
| **auto** | The offer starts `available` only if **all** of these hold; otherwise it falls back to `asking`: (a) the holder's effective trust in the ask ([§8](#8-trust-local-recommended-algorithm)) is ≥ 0.35; (b) at least **two** candidates match, so a need narrow enough to fit one person is always decided by the owner; (c) at least one *known* candidate is not a relationship colder than a year; (d) if the asker is on another installation or comes through a door, at least one introduction with that asker has already been completed. |

Further owner settings: whether to forward asks one hop further, and which kinds of ask to accept (sales, hiring,
fundraising; see [§17.2](#172-ask-brief-pre-qualification)).

### 6.4 Strength

`close` if any candidate has closeness ≥ 4 and the owner has not gone more than a year without talking to them (when
no meetings are recorded, closeness alone decides). Otherwise `acquaintance`. A member who did not opt in to sharing
whether they are in touch with people gets closeness-only strength. Strength is the only relationship quality that
leaves a node, and it has two values on purpose.

### 6.5 Asking the owner when the data can't answer

If no candidate matches, the holder's network may simply be undocumented: imported address books are mostly names and
phone numbers. Instead of staying silent, the holder MAY create a **blind** offer (`asking`, no candidates) that asks
its owner "do you know someone?". All of these MUST hold:

- nothing matched and the ask was not refused (§6.1);
- the ask comes directly from the asker (hop 1, not forwarded and not on someone's behalf);
- the holder's network has at least **5** offerable contacts with no profile data and no hints;
- the holder's trust in the asker is ≥ 0.4;
- the owner got fewer than **2** blind asks in the last 7 days, and the quest has produced fewer than **3** blind asks so far (peers are asked in random order in community mode, so the same owners are not always the ones prompted);
- the ask is not a repeat (§6.1 rule 4). It is logged as unanswered, so rephrasing it never prompts the owner again.

The owner may pick any offerable contact from their whole network (not the asker or the voucher) and optionally say
what that person does, which is saved to the contact if it had nothing, so the next ask matches without help. Only
then does the seeker see an offer. Its strength is `acquaintance` unless the picked contact is known, close and fresh.
If the owner declines, the offer becomes `hidden`, as in any ask.

This trades a little more exposure of the need (the owner reads asks their data couldn't match) for a network that
fills itself in as it is used.

### 6.6 Forwarding

A hop-1 node MAY forward the ask to its own peers when:

- the node can answer for the seeker ([§9](#9-quotas-and-newcomers)),
- the node's owner allows forwarding and is not off,
- the node's trust in the seeker is ≥ 0.4 (it only forwards for people it would answer for),
- the next peer is not the seeker and was not already asked directly in this quest (in community mode everyone on the installation is one hop away, so forwarding only adds remote links).

The forwarding node becomes the **voucher**. If the seeker later picks that path, the voucher must approve first
("answer for the seeker"), then the holder.

---

## 7. Consent and reveal

1. After a pick, the voucher (if any) and then the holder each have **48 hours**. Silence makes the offer `expired`.
   A quest has one pick in progress at a time, so several people are not set in motion for the same need. The
   seeker MAY **withdraw** the pick while it is `picked`, or `accepted` and the target has not said yes: the offer
   becomes `declined` with reason `withdrawn`, whoever was being waited on is told, the target's link stops
   working, and the introduction is archived in the holder's network. Withdrawing costs nobody any trust. Once the
   target has said yes it can no longer be withdrawn.
2. The holder chooses one of its own candidates. The introduction is created **inside the holder's network**, as an
   ordinary intro, with the seeker added as a contact if needed. The seeker's side is pre-approved.
3. The target receives a **one-time link** (16 random bytes, valid 45 days) that says who is asking and why, with
   *Yes, introduce me* / *Not now* and an optional note. The target needs no account.
4. If the target says no, the offer becomes `declined` with a neutral reason ("The other person preferred not to.
   Nobody looks bad."). Nothing about the target is revealed.
5. Only when the holder marks the intro done does the offer become `done` and carry `revealed: {holder, target}`.
   If the target said yes and the holder does not complete it within the window of [§4.2](#42-deadlines), the offer
   expires as `timeout`, not as the target's silence, and it counts against the holder.
6. From the same link the target MAY tick *don't propose me again*, which marks them "do not offer" in that network
   and adds them to the installation's opt-out registry, which linked installations consult before they introduce
   anyone ([§5.11](#511-blind-opt-out-lookups)). Anyone, with or without an account, can ask the same at a public
   page with their email, confirmed by a link mailed to it; the page never says whether they are listed. Until
   1.0 rc2 that page took a phone too, and marked anyone whose last 8 digits matched what was typed, whoever typed
   it.
7. After the intro, the target can say whether it was useful, from the same link. That outcome teaches the holder.

---

## 8. Trust (local, recommended algorithm)

Trust never travels (I5), so implementations MAY use any model. This is v0's, recommended because it is simple,
explainable and shown to users as reasons, not numbers.

**Per ordered pair (A's opinion of B), and per topic**, A keeps counters:

| Counter | Recorded when |
|---|---|
| `kept` | A path through B led to a done intro; or B's asks turned out worth passing. |
| `fruit` / `nofruit` | The seeker or the target said the intro was / was not useful. The seeker's word is weighted by what the target said (*evidence per introduction*, below). |
| `conf` | The target confirmed, from their link, that an introduction between the pair was useful. Opens the transitive route to a second hop ([§9](#9-quotas-and-newcomers)). |
| `broken` | B said there was a path and then declined as "doesn't fit". |
| `late` | B let a deadline pass: 48 h after a pick, or an accepted introduction it never completed. Half the weight of `broken`: being away is not the same as a false "there is a path". |
| `spam` | The holder marked the seeker's ask as not worth passing. |
| `vouchBad` | The holder marked an ask as spam and B had vouched for it (or forwarded it on someone's behalf). |
| `asked` | Bookkeeping: B brought an ask that ended in a done intro. |

**Score** (0–1), with exponential forgetting (half-life one year):

```
good  = kept + 2·fruit
bad   = broken + 0.5·late + 3·spam + 2·vouchBad + 0.5·nofruit
trust = (prior·4 + good) / (4 + good + bad)
prior = 0.6 + min(0.2, 0.05 · meetings A recorded with B)      (0.6 for remote nodes, lowered as below)
```

With two or more events on the need's topic, trust is the mean of general and topic trust.

**Evidence per introduction.** The seeker's opinion of whoever opened the path (the first hop, and also the holder
when it is another node on the seeker's installation) is credited once per introduction, with a weight that
depends on what the seeker and the target said:

| Seeker said | Target said | `fruit` | `nofruit` |
|---|---|---|---|
| useful | nothing yet | 1 | 0 |
| useful | useful | 1.5 | 0 |
| useful | useful, signed with a key from their own device ([§10.3](#103-the-targets-own-key)) | 2 | 0 |
| useful | not useful | 0 | 0.5 |
| not useful | anything | 0 | 1 |

- The weights apply to the aged counts that enter the score. The whole counts still count introductions, for the
  reasons shown to the owner.
- When the target's word arrives after the seeker's, the earlier credit is adjusted to the new weight, not added
  again. Each introduction counts once, in whatever order the two reports arrive.
- The own-key weight (2) is counted only when the holder is on the seeker's installation, which is the one that
  saw the signature.
- For a holder on another installation, the target's countersignature arriving with the receipt
  ([§10.2](#102-receipts-across-installations)) counts as the target's yes: 1.5, never 2, since it is that
  installation's word.

The seeker's and the target's reports feed different opinions: the seeker's, its opinion of the first hop; the
target's, the holder's opinion of whoever brought the ask (the seeker, or the voucher at two hops). They were never
counted twice within one opinion. What changed in 1.0 rc2 is that the seeker's credit depends on whether the
target agreed, so a seeker and a holder who agree with each other gain little from an introduction the real person
did not find useful.

**Installation default trust.** For B on another installation, A's prior is lowered by what A already saw of other
nodes of the same installation: the same origin, including nodes whose links have since been cut (a trust row
remembers the origin of its node, as `bAt`). Over A's rows on those other nodes i:

```
prior = min(base, (base·4 + Σ score_i · events_i) / (4 + Σ events_i))
```

where `base` is the prior above, `score_i` A's trust in node i computed with that base, and `events_i` the aged
count of events in that row. It never rises above the base: one good account does not vouch for another. So
cutting a link and pairing again, or opening another account on the same installation, does not restore the
starting point. It is computed locally and never sent (I5).

**Ranking offers at the seeker:** `rank = trust(seeker → first hop) · 0.8·0.6` per further hop. Only the seeker's
own opinion of the first hop is used. What one link thinks of the next is that node's private opinion (I5), so
every later link counts as the fixed 0.6, on the same installation or another. A direct path beats a similar
two-hop one.

**At the holder, two hops out:** the effective trust in an ask is `trust(holder → voucher) · 0.8 · 0.6`. The
voucher's opinion of the seeker is not read; that the voucher forwarded the ask (which needs its own trust ≥ 0.4,
[§6.6](#66-forwarding)) is its statement.

**Floors and the prior.** The floors of [§6.3](#63-answer-modes), [§6.5](#65-asking-the-owner-when-the-data-cant-answer)
and [§6.6](#66-forwarding) (0.35 and 0.4) sit below the prior (0.6) on purpose: between people who chose each other
as peers they only stop someone with a bad record, and one `spam` mark is enough to fall below both. They are not
what protects against strangers. That is done by the newcomer rule ([§9](#9-quotas-and-newcomers)), by the
conditions on auto mode, and by a human deciding everything else.

Reasons are always shown as facts ("With Ana: 4 intros arrived; 2 bore fruit"), never as a score to anyone but the
owner.

---

## 9. Quotas and newcomers

- A seeker gets **3 quests per month**, plus what they earned helping as holder or voucher, up to 10.
  Helping is how you earn reach. Each introduction helped counts 1, unless the target said it was not useful (then
  0). Help given to the same seeker is weighted 1, then ½, then ¼ and so on, the ones the target confirmed first.
  What no target confirmed adds at most **3** quests in total (`UNCONF_MAX`): enough for anyone who helps now and
  then, since most targets never say how it went. Beyond that, only introductions the target confirmed were useful
  earn more, which is what a fake account cannot produce on its own. The sum is rounded down: intros for one seeker
  never add more than one quest, intros for different seekers add one each.
- A seeker reaches a second hop only through a first hop that **can answer for them**. Each first hop decides this
  from what it has seen itself: it completed an intro with the seeker (in either role), or the seeker and this
  node each completed an intro with the same third node that the target confirmed was useful (`conf`, on both
  edges; [§8](#8-trust-local-recommended-algorithm)), or its owner has the seeker in its contacts at closeness *colleague* or closer, or recorded ≥ 3
  meetings with them (both for local seekers only). Imported contacts start one level below *colleague*, so that
  level is the owner's own choice, and no node can change how another has it recorded. An intro between two nodes says nothing to a node that has dealt with neither. A seeker who shows
  a credential issued by the receiving installation ([§17.4](#174-credentials)) is forwarded by any first hop.
  A **newcomer** (no completed intro, no such peer) therefore reaches only one hop; someone a peer already knows
  as a colleague reaches two through that peer from the first day.
- A linked installation gets 30 asks per month per link; a door gets the local 3.
- Quota checks and writes for one seeker, and answers on one quest, MUST be serialized so that concurrent requests
  cannot exceed a cap or overwrite each other, across every process of the installation. The reference queues
  them in process and, inside the queue, takes a Postgres advisory lock per key, on a small connection pool of its
  own, so that work holding a lock never waits for a connection another lock holds.
- With several processes the reference also shares: seen request signatures ([§5.5](#55-signed-requests-and-keys)),
  and the per-link limit (600 per hour, [§5.1](#51-pairing)), each in a table of its own. Background work runs in
  one process at a time (a try-lock: a process that does not get it skips that pass). Keys made once (the receipt
  key, request keys, agent keys, the opt-out key) are made under the lock, so two processes never make two.
  Per-address limits before authentication are still counted per process.
- Per pair: 20 asks per 30 days ([§6.1](#61-refusals-silent-the-holder-returns-nothing) rule 3).

---

## 10. Outcomes

- The seeker reports fruit / no fruit once the offer is `done`. Across installations this is `POST …/outcome`.
- The target reports usefulness through its own link.
- Both feed trust at the nodes that made the path ([§8](#8-trust-local-recommended-algorithm)).
- Outcomes are self-reported. Since 0.6 a useful outcome is signed by the people who report it (below).

### 10.1 Receipts and countersignatures

When the seeker reports that an introduction was useful, the installation issues a **receipt**, signed with the
installation's Ed25519 receipt key. In 1.0 it is a Verifiable Credential whose `credentialSubject` has the fields
below ([§5.10](#510-signed-formats)). In 0.x it was a JSON payload with sorted keys, as
`base64url(payload).base64url(signature)`, with `type` and `v` inside.

| Field | Content |
|---|---|
| `type`, `v` | `red.intro-receipt`, `3` (`2` up to 0.6: the same, without `seekerAt` and `targetOwnKey`) |
| `id`, `issuer` | `rc_…`; the installation's origin |
| `from`, `connector`, `via` | Display names of the seeker, the holder and any voucher. The target is not named. |
| `direct` | `true` when the holder was the match themselves. |
| `topic`, `introducedOn`, `confirmedOn`, `outcome` | Topic of the need; dates; the reported outcome. |
| `seekerKey` | Fingerprint (`kid` form) of the seeker's agent key. Absent when the installation never saw that key (a remote seeker whose ask was not signed). |
| `seekerAt` | Origin of the seeker's installation. Only when it is not the issuer. |
| `targetKey` | Fingerprint of a key the installation created for this one introduction. Absent on a `direct` receipt. |
| `targetOwnKey` | Fingerprint of a key the target's own device created ([§10.3](#103-the-targets-own-key)). Only when there is one. |

A **countersignature** in 1.0 is a JWS ([§5.10](#510-signed-formats)). In 0.x it is
`<public key, base64url>.<signature, base64url>` over the bytes
`wpp-countersign|<receipt text>|<role>|fruit`, where the role is `seeker` or `target`. Countersignatures are
appended to the receipt: `<receipt>;s=<seeker's>;t=<target's>`. Either may be missing.

- The seeker countersigns when it reports the outcome. On one installation the receipt therefore has `s` from
  the start; across installations `s` arrives a moment later ([§10.2](#102-receipts-across-installations)).
- The target countersigns when it says, from its own link, that the introduction was useful. Its key is used for
  nothing else and does not say who the target is.
- A verifier MUST check the installation's signature first, then count a countersignature only if its public key
  has the fingerprint the receipt names for that role and the signature verifies. The target's countersignature
  counts under either `targetKey` or `targetOwnKey`. A countersignature for another receipt, another role or
  another key counts for nothing. `POST /api/public/receipts/verify` returns
  `{ valid, receipt, countersigned: { seeker, target, targetOwn }, issuedBy }`: `targetOwn` (present when the
  receipt names a `targetOwnKey`) says the target signed with their own key, and `issuedBy` is the issuer's origin
  when the receipt was signed by a linked installation and checked with the key that origin publishes.

A receipt with both countersignatures says three parties agree the introduction happened and was useful. It
still names no target.

### 10.2 Receipts across installations

When the seeker is on another installation, the receipt is issued by the **holder's installation**, which is the
one that knows whom it introduced.

1. The seeker's installation sends the outcome ([§5.2](#52-endpoints)). If it is useful, the holder's installation
   issues the receipt: `seekerKey` is the fingerprint of the key that signed the ask ([§5.7](#57-signed-asks)),
   `seekerAt` the origin of the link, `from` the signed name (the one revealed at the pick, if it came late). If the ask came on someone's behalf over a person's
   link, that person is listed first in `via`. It returns the receipt and, if the target already confirmed, a
   `seeker` credential bound to the same key ([§17.4](#174-credentials)).
2. The seeker's installation MUST keep the receipt only if all of these hold: it verifies with the receipt key
   published by the link's origin; `issuer`, when present, is that origin; `seekerKey` is its seeker's key; `from`
   is its seeker's name; `connector` is the holder name it was shown at `done`; and no receipt with that `id` is
   already stored. It then countersigns as the seeker and sends the countersignature back (`/countersign`).
3. The target's countersignature, made on the holder's installation, reaches the seeker's in the offer's
   `receipt` field on the next poll (at once, after a poke). A countersignature under `targetOwnKey` replaces one
   under `targetKey`. The seeker's installation counts it as the target's yes
   ([§8](#8-trust-local-recommended-algorithm)).
4. The seeker's credential is issued once the target confirmed ([§17.4](#174-credentials)). If that is after the
   outcome, it reaches the seeker's installation in the offer's `cred` field on a later poll.

**Retries.** The outcome and the countersignature are notices the holder's installation needs and might miss: an
unreachable peer, a lost reply. The seeker's installation retries each until it is acknowledged, with backoff
(1 minute, 5 minutes, 30 minutes, 2 hours, 6 hours, then once a day), for 90 days from the first try, whether or
not anyone looks at the quest, and also after the quest ended or was closed. Both calls are idempotent, so a
retry changes nothing on the other side. **Repair:** if the receipt the holder returns on a poll lacks the
seeker's countersignature, the seeker's installation sends it again once, even if the holder had acknowledged it.
Close stays best-effort.

No receipt is issued for an ask that came through a door. When the ask was forwarded by a third installation, the
receipt is issued and the holder gets a credential, but it is not relayed to the seeker.

### 10.3 The target's own key

When the target says yes from their link ([§7](#7-consent-and-reveal)), their browser MAY create an Ed25519 key
pair whose private key cannot be exported and stays on that device, and send the public key with the answer
(`key`, 32 bytes base64url). The installation stores it with the introduction and names its fingerprint in the
receipt as `targetOwnKey`, next to the `targetKey` it creates itself.

- When the target later says the introduction was useful, from the same browser, the page signs the
  countersignature of [§10.1](#101-receipts-and-countersignatures) with that key and posts it; the installation
  accepts it only if the target said it was useful and the key has the fingerprint the receipt names.
- If the target answers from another device, or the browser cannot make such a key, the installation
  countersigns with the `targetKey` it holds, as in 0.6. If the target comes back with the browser that holds the
  key, its signature replaces that one.
- The installation deletes its own `targetKey` private key once either signature exists.

What this changes: neither the installation nor someone who copies its database can produce that signature.
What it does not change: a verifier still relies on the installation having recorded the right key for the target
([§12](#12-threat-model)).

---

## 11. What each party learns

| Party | Learns | Never learns |
|---|---|---|
| **Seeker** | That a path exists via a named first hop; strength; hops; state. After done: holder and target names. | Who the candidates are; how many; whether a silent node had someone; whether anyone is still deciding; at two hops, who the holder is before done; which person declined (only the kind of ending, as a reason code). |
| **Voucher** | The seeker's name and need; that the seeker picked a path through them. | The holder's candidates or target until done (and then only via the holder's own intro). |
| **Holder** | The seeker's name and need (directly, or "a contact of the voucher"); trust reasons for the asker. With a blind ask (§6.5), also needs its data couldn't match. | The seeker's network; other offers in the quest. |
| **Target** | Who is asking, through whom, and why. | Anything about other candidates; that they were matched by an agent network beyond what the link says. |
| **Other installation** | The need text, the seeker's display name, a public key of the seeker's that is specific to that installation, and coarse answers. With a late name ([§5.7](#57-signed-asks)), the display name only for a path the seeker picked. After a useful outcome, the holder's installation's receipt. From an opt-out lookup ([§5.11](#511-blind-opt-out-lookups)), that a linked installation is about to introduce someone, and how many contact keys that person has. | Any contact list, trust value, or relationship date. Whom an opt-out lookup is about. |

### 11.1 Third parties

Targets and candidates are people who never joined: someone else keeps them as contacts. The protocol is built so
that this costs them as little as possible, but an installation does hold data about them.

- **What an installation holds.** The contact data an owner entered or imported (a name, a phone, an email, what
  they do), in that owner's network, and the introductions made with them. The protocol never moves it: no message
  carries a contact (I1), only coarse answers leave a node (I2), and a name crosses a node boundary only after that
  person said yes to that introduction and it was done (I3).
- **What is not kept.** Candidate lists of ended offers are dropped after 30 days, and the need and names of a
  finished quest after a year ([§12](#12-threat-model), *A copy of the database*). The opt-out registry holds no
  phone or email ([§5.11](#511-blind-opt-out-lookups)).
- **What they are told.** The target's link page ([§7](#7-consent-and-reveal)) says why they got it (whoever sent
  it has them as a contact and uses an agent network to introduce people), that nobody learns about them through
  this introduction until they say yes, how to opt out everywhere (the link's option, or `/no-ofrecer`), and to
  write to whoever sent the link to see or delete what is kept about them.
- **Who answers for it.** Each installation is a data controller for its own contacts
  ([§16](#16-open-questions), question 4), and its operator handles requests for access and erasure. The reference
  does not automate erasure across the people who keep that contact in their own networks: each network belongs
  to whoever keeps it. What an operator has to do is in [`docs/for-operators.md`](docs/for-operators.md).

---

## 12. Threat model

| Attack | Mitigation in v0 | Residual risk |
|---|---|---|
| **Membership probing** ("is X in your network?") | Name and pinpoint refusals; random deterministic silence; ask-first default. | An attacker with many links and distinctive descriptions can still narrow down. Quotas bound the rate. |
| **Rephrasing to defeat dedupe** | Concept-level similarity (synonyms map to the same concept). | Different concepts with the same intent ("Mexico expansion" vs "LatAm ops") are new asks. Naming a different place or company is a new ask by design; it still spends the per-pair cap. |
| **Averaging out noise** | Noise is deterministic per (holder, candidates found). Every asker and every wording gets the same draw. | A need that matches a different set of candidates is a new draw; the per-pair cap bounds how many. With 8 % noise a single silence is weak cover in any case. |
| **Sybil nodes** | Pairing requires a human to paste a code; a second hop needs a first hop with its own history with the seeker, or with whom the seeker shares a third node through introductions the target confirmed, or whose owner has the seeker as a colleague; trust starts at 0.6 and drops fast on spam. A node of another installation starts no higher than what this node already saw of that installation, links since cut included ([§8](#8-trust-local-recommended-algorithm)), so pairing again or opening another account there does not reset it. Earned quota, credentials and the transitive second hop count what the target said. | An installation operator can still mint local nodes and fake targets: contacts whose links it answers itself. What changed is that each fake confirmation now needs someone answering a link, and a fresh node of an installation that behaved badly starts lower. Trust across installations is still per remote node; the installation only lowers its starting point. |
| **Spam and sales** | Sales asks off by default; quotas; `spam` and `vouchBad` penalties also hit whoever vouched. | Sales intent phrased neutrally passes the regex. |
| **Lying about outcomes** | Target's own outcome counts separately from the seeker's. The seeker's word on an introduction is weighted by the target's: 1.5 when both said useful (2 with the target's own key), nothing when the target said it was not ([§8](#8-trust-local-recommended-algorithm)). Earned quota counts unconfirmed help only up to 3 quests and nothing the target said was not useful, and repeated help to the same seeker earns at most one extra quest ([§9](#9-quotas-and-newcomers)). Credentials are issued only once the target confirmed ([§17.4](#174-credentials)). A receipt is countersigned by the seeker and, when they confirm, by the target ([§10.1](#101-receipts-and-countersignatures)). | Seeker and holder colluding still inflate each other's local trust, by the seeker's word alone while the target says nothing. An intro between them opens a second hop through a third node only once its target confirmed it. Several colluding seekers still earn up to one quest each. An operator who answers a target's link itself confirms for that target, and colluding installations can fabricate target confirmations for their own receipts; what changed is that each fake now needs a person answering a link, and what one issuer can buy with credentials is capped. The target's own key ([§10.3](#103-the-targets-own-key)) is not held by the installation, but the installation is still what says the key is the target's: a dishonest one can register a key it made. A signature under `targetKey` proves only that the target confirmed through their link on that installation. |
| **A forwarder altering an ask** | The seeker signs name, need and audience ([§5.7](#57-signed-asks)); a forwarded ask cannot be passed off as direct, and goes no further. | A forwarder can drop the signature and send the ask as its own. Peers on 0.6 or earlier accept an unsigned `behalf`. The seeker's key is per installation, so two installations cannot link a seeker by key; one installation still links that seeker's asks to it, and a seeker who shows credentials shows the agent key they are bound to. |
| **Learning who asks without having anyone** | With a late name the seeker's name reaches an installation only with a pick ([§5.7](#57-signed-asks)). | The need text still reaches every installation asked. A direct ask over a person's link is that person's by definition. A peer that does not list `late-name` gets the name with the ask. |
| **A copy of the database** | The reference encrypts at rest, when the operator sets a key: needs, offers (who matched, candidates, revealed names), receipt contents, signing keys, link secrets, and the target's link (stored as a hash plus ciphertext). It forgets candidate lists of ended offers after 30 days and the need and names of a finished quest after a year. | Who asked whom, when, and how each offer ended stay readable (they are queried). The introduction a holder creates lives in the holder's own network with its reason in clear. The running server holds the key. |
| **A receipt the seeker did not earn** | The seeker's installation countersigns only a receipt signed by the linked installation that names its seeker's key and name and the holder it was shown, once per reported outcome ([§10.2](#102-receipts-across-installations)). | Topic and dates are the issuer's word. Two installations that collude can issue each other receipts; a receipt always says which installation issued it and where the seeker is. |
| **A community link as a wide door** | One hop each way, never forwarded, members only; the link's monthly quota and the per-holder cap are shared by the whole remote community; each member answers by their own rules, and auto mode needs a completed introduction with that community by that member. | Members did not each choose the link: whoever organizes the community did. A member who wants none of it has to set the agent to off for everyone. One member's bad asks still cost the whole community trust with the holders who saw them, though the seeker who signed them falls further ([§5.8](#58-community-links)). |
| **Malicious installation** | It only ever receives coarse answers; it cannot enumerate; it can be unlinked. | It sees need texts and seeker names that pass through it. |
| **Transport** | HTTPS only, public addresses only, no redirects, 8 s timeouts. The host name is resolved once and the connection goes to the checked addresses (no rebinding). Pairing codes expire in 72 h, and the code's creator confirms the joiner's name and address before the link carries anything. Requests are signed, bound to the address called, time-limited and single-use; the key is checked against the one the peer's address publishes, and can be rotated ([§5.5](#55-signed-requests-and-keys)). A replay is refused by any process of the installation and after a restart, and the per-link limit is shared by all processes ([§9](#9-quotas-and-newcomers)). | Per-address limits before authentication are per process: an installation that runs several allows that many times the calls from one address. The first exchange after pairing still uses a bearer secret. Request keys are stored in the installation's database: whoever copies it can sign as that installation until the key is rotated. A link to a peer older than 0.6 stays on its bearer secret. The joiner's display name is still self-asserted: the confirmation is a person's check, not proof of identity. |
| **"Already known" filter as an oracle** | Removed in 0.4: an answer MUST NOT depend on the seeker's own contacts. Up to 0.3 a holder skipped candidates the seeker already had, so a seeker could add a person to its own contacts and watch whether a path disappeared. | A path may end at someone the seeker already knows; they learn it only at `done`. |
| **Standing asks as free probes** | Re-asks run on the seeker's clock, every 24 to 36 hours at random; a new path is held back 2 to 6 days at random before it is shown; 180 days total; ends on `done`; deterministic silence. | A standing ask still samples a holder's network for its lifetime. A new offer says a candidate started matching some days ago, to within about four days. The hold runs on the seeker's installation, so it protects against the seeker, not against that installation's operator. |
| **Self-minted credentials** | Peer-issued credentials add to the prior only, at most +0.05 in total, in proportion to the node's trust in that link, and nothing while that trust is below 0.5; they do not lift the newcomer rule ([§17.4](#174-credentials)). A credential is issued only once the target confirmed. | A linked installation can still mint credentials for its own seekers and buy up to +0.05 with each node that trusts it. Credentials issued by the receiving installation still add up to +0.15. |
| **Opt-out as a weapon** (keeping someone out of introductions) | `/no-ofrecer` adds an entry only from a confirmed email; a phone only from the person's own links ([§5.11](#511-blind-opt-out-lookups)). An entry is removed only from a confirmed email. Until 1.0 rc2 anyone who typed a phone marked everyone whose last 8 digits matched. | Whoever made a link (an introduction or a profile link) holds it too and can opt its person out. That only restricts, and they cannot undo it. An entry added from a phone can only be removed by the operator ([`docs/for-operators.md`](docs/for-operators.md)). |
| **Opt-out lookups as a probe** | The asker blinds each contact key, so the evaluator never sees it; the asker learns only about its own contact; only linked installations can ask, never doors, at most 200 values per link per day ([§5.11](#511-blind-opt-out-lookups)). | A linked installation can test guessed phone numbers, 200 a day, and learn that one opted out on that installation. The evaluator learns when a linked installation is about to introduce someone, and how many contact keys that person has. The size of the published set says how many entries there are. |
| **Malicious answers from a peer** | Whitelisted states and reason codes, capped offers, bounded one-line strings, no trust change for offers the seeker never picked. | A peer can still claim `done`, with invented names, for a path the seeker did pick. |
| **Identifiers in the need** | A need carrying an email, phone, URL or handle is refused silently. | Other unique descriptions (a rare title in a small town) still pinpoint; auto mode needs two matches, so a person decides those. |
| **Guessing hidden offers from ids** | Quest and offer ids are random. | None known. |
| **Credential key custody** | The holder's agent key signs each presentation for one audience and one hour. | In a hosted installation the operator holds every agent key and can present as any of its nodes. The `holder` fingerprint is the same in every presentation, so presentations to different receivers can be linked. On an installation with few introductions, role, topic and month may identify the counterpart. |
| **Door token in the URL** | 192 random bits, shown once, revocable, never in the card. | URLs are written to logs and client configuration. The same token is the bearer for the HTTP binding. |
| **Shared trips as a location probe** | Opt-in per trip; at most 5 shared trips at a time; community-only peers see a trip only on a same-city date overlap. | A community peer can still learn who shares a trip to a given city on given dates, five guesses at a time. |
| **Origin spoofing** | The installation's public origin comes from configuration or from its admin's own session, never from another account's request headers. | Signed artifacts carry whatever origin the admin's proxy reports if none is configured. |

---

## 13. From v0 to v1: proposals

This section keeps the proposals as they were written, each with a note of what was built since. Where they stand
today:

| Proposal | Status |
|---|---|
| Signed requests and key rotation (§13.1) | Built (0.6). Still proposed: pairing with no bearer secret at all; keeping request keys outside the database. |
| Push instead of polling (§13.2) | Built as a poke (1.0 rc2, §5.2): a signed notice with no state, after which the seeker's installation polls. |
| Intro receipts (§13.3) | Built: countersigned (0.6), across installations and with the target's own key (0.7), as Verifiable Credentials (1.0). Still proposed: relaying through a third installation; value classes. |
| Language-independent concepts (§13.4) | Wire values are language-neutral (1.0). Concept ids for the need: not built. |
| Seeker pseudonymity at hop 2 (§13.5) | Built as the late name (0.7, §5.7). |
| Agent card and versioning (§13.6) | Built. |
| MCP binding (§13.7) | Built: for outside agents through a door (0.2), and for a node's own owner (`wpp/mcp.js`, 1.0). |
| Opt-out across installations (§13.8) | Built (1.0 rc2) as blind lookups at introduction time (§5.11). |
| A2A binding (not in the original list) | Built for doors (1.0, §17.5). |

### 13.1 Signed requests and key rotation

*Built in 0.6 ([§5.5](#55-signed-requests-and-keys)): per-installation request keys, RFC 9421 signatures on every
call over a link, `POST /api/fed/rotate`, and keys checked against the peer's card.*

*Built in 0.7 ([§5.7](#57-signed-asks)): a signature by the seeker's own node over the ask.*

Still proposed: pairing that exchanges public keys from the start, with no bearer secret at all (it needs both
sides on 0.6 or later), and keeping request keys outside the database.

### 13.2 Push instead of polling

*Built in 1.0 rc2 as a poke ([§5.2](#52-endpoints), feature `poke`). There is no callback URL: the notice goes over
the link both installations already have, signed like any other call, and carries only the `qid`. The seeker's
installation then reads the quest as on any poll, so a poke can say nothing a poll would not. Polling stays as the
fallback, 15 times less often toward a peer that pokes.*

The original proposal, kept for reference:

Add an optional callback URL at ask time so the holder's installation can push state changes, with polling kept as a
fallback. v0 polls each remote quest at most once a minute.

### 13.3 Intro receipts

*Partly built: v0 issues an installation-signed receipt to the participants, naming the seeker, the holder and any
voucher. Since 0.5 it does not name the target, who agreed to an introduction and not to a signed, portable record
of it; a receipt for someone who helped directly carries `direct: true`. v0.2 adds a nameless, holder-bound
credential ([§17.4](#174-credentials)). Since 0.6 the seeker and the target countersign the receipt, the target
under a key made for that one introduction ([§10.1](#101-receipts-and-countersignatures)). Since 0.7 receipts are
issued across two installations ([§10.2](#102-receipts-across-installations)) and the target can sign with a key
only their device holds ([§10.3](#103-the-targets-own-key)). Still proposed: relaying a receipt through a third
installation, and value classes.*

The original proposal, kept for reference:

The piece that does not exist anywhere today. When an intro is done, the holder's installation issues a receipt:

```json
{ "v": 1, "intro": "<opaque id>", "topic": "<concept id>", "hops": 2, "doneAt": "2026-11",
  "holder": "<holder key>", "seeker": "<seeker key>", "target": "<target pseudonymous key>" }
```

Seeker and target each countersign their outcome (`fruit` / `no fruit`, optional value class). A receipt signed by
holder, seeker and target is evidence that this holder created value on this topic, verifiable by anyone the
holder chooses to show it to, without revealing who the target was (the target key is per-intro). Receipts make
outcome reports harder to fake ([§12](#12-threat-model)), and can later back finder's fees or a portable connector
reputation that each person controls.

### 13.4 Language-independent concepts

v0 matches and dedupes on Spanish/English stems and a built-in synonym table (`core.tokens`, `core.canon`). Two
installations in different languages would not dedupe each other's asks. v1 SHOULD send, next to the need text, a
list of concept ids from a shared, versioned vocabulary, and SHOULD dedupe on those.

*Partly addressed in 1.0: the protocol's own values no longer depend on a language
([§5.9](#59-wire-values)). Concept ids for the need are still proposed.*

### 13.5 Seeker pseudonymity at hop 2

At two hops the holder learns the seeker's name before anyone has agreed to anything. v1 MAY send only
"a contact of <voucher>" until the holder accepts, revealing the seeker's name together with the candidate choice.

### 13.6 Agent card and versioning

*Partly built in v0.2 ([§17.5](#175-doors-outside-agents)): `/.well-known/wpp.json` and a signed per-door agent card
exist, since 0.4 every federated request carries `WPP-Version`, and since 0.6 the card lists features and callers
follow it ([§5.6](#56-installation-card-and-features)).*

Each installation publishes `/.well-known/wpp.json` with protocol versions, supported features (`receipts`, `push`,
`concepts`), limits and public keys. Every request carries `WPP-Version`. This also makes the protocol describable as
an A2A agent card.

### 13.7 MCP binding

*Built in v0.2 for askers ([§17.5](#175-doors-outside-agents)), with `withdraw_path` since 0.6. `pending_decisions()`
is not exposed: a door's guest has no network and therefore no decisions.*

Expose `find_path(need)`, `list_paths()`, `pick_path(id)`, `report_outcome(id, ok)` and `pending_decisions()` as MCP
tools, so any AI assistant can act as a node's client. v0 already exposes `ver_caminos` and `buscar_camino` through
Red's MCP connector. The agent MUST NOT be able to answer `asking` / `picked` decisions on the owner's behalf (I4).

### 13.8 Opt-out across installations

*Built in 1.0 rc2 ([§5.11](#511-blind-opt-out-lookups), feature `optout-lookup`), not by propagating hashes but by
asking at introduction time. Each installation keeps its opt-outs as values of a function only it can compute;
a linked installation that is about to introduce someone asks blind, and learns only whether that one contact
opted out there. A plain hash of a phone could be reversed by trying every number; this cannot, without the
evaluating installation, which bounds the tries. Entries need proof of control: a confirmed email, or the person's
own link.*

The original proposal, kept for reference:

"Don't propose me" is per network in v0. v1 SHOULD let a person's opt-out (keyed by hashed email or phone, as Red
already does for self-updated profiles) propagate to linked installations, without revealing which networks hold
them.

---

## 14. Constants (v0)

| Constant | Value | Where |
|---|---|---|
| Closeness that opens a second hop | 3 (colleague) | `VOUCH_CLOSE` |
| Max hops | 2 (the second only through a first hop that can answer for the seeker) | `createQuest`, `knownTo` |
| Owner's window to say there is a path | 72 h | `ASK_MS` |
| Lifetime of an `available` offer | 14 days | `AVAIL_MS` |
| Decision window after pick | 48 h | `HOLD_MS` |
| Target's window / holder's window to complete | 21 days | `ACCEPT_MS` |
| Pairing code lifetime, and time to confirm a join | 72 h | `PAIR_MS`, `tick` |
| Picks in progress per quest | 1 | `LIVE_PICK` |
| Auto mode: candidates needed | 2 | `AUTO_K` |
| Target link lifetime | 45 days | `optinByToken` |
| Quests per month | 3 + help given (halving per seeker), max 10 | `QUEST_BASE`, `QUEST_MAX` |
| Asks per pair per 30 days | 20 | `PAIR_CAP` |
| Duplicate-ask threshold | Jaccard ≥ 0.6 on concepts | `DUP` |
| Random silence | 8 % | `PRO_NOISE` |
| Forwarding trust floor | 0.4 | `FORWARD_MIN` |
| Auto-answer trust floor | 0.35 | `AUTO_MIN` |
| Hop discount | 0.8 | `HOP` |
| Trust prior / unknown link | 0.6 | `score`, `LINK_PRIOR` |
| Trust half-life | 365 days | `TRUST_HALF_MS` |
| Candidates kept per holder | 6 | `candidates` |
| Blind ask: bare contacts needed | 5 | `BLIND_BLANKS` |
| Blind asks per owner per 7 days | 2 | `BLIND_WEEK` |
| Need length | 8–300 chars | `createQuest` |
| Ask log retention | 60 days | `tick` |
| Remote poll interval | ≥ 60 s; 15 × that toward a peer that lists `poke` | `PRO_SYNC_MS`, `POKE_SLOW` |
| Poke debounce per quest | 1.5 s | `POKE_DEBOUNCE_MS` |
| Federated call timeout / largest response | 8 s / 1 MB | `fed`, `publicFetch` |
| Signature validity window | ±300 s | `SIG_WINDOW_S` |
| Signed ask validity window | ±300 s | `ASK_SIG_S` |
| Outcome and countersignature retries | after 1 min, 5 min, 30 min, 2 h, 6 h, then daily | `NOTICE_BACKOFF_MS` |
| How long they are retried | 90 days from the first try | `NOTICE_LIFE_MS` |
| Candidate lists of ended offers kept | 30 days, or until the quest is closed | `PRUNE_CANDS_MS` |
| Need and names of a finished quest kept | 365 days | `PRUNE_MS` |
| Peer card cache | 1 h | `peerCard` |
| Federated calls per link / per address | 600 / 3000 per hour (per link: shared by all processes; per address: per process) | `fedAuth`, `rateHit` |
| Seen request signatures kept | 600 s (2 × the signature window), shared by all processes | `firstSeen`, `fed_seen` |
| Blinded values per opt-out evaluation | 10 | `OPTOUT_MAX` |
| Opt-out values evaluated per link per day | 200 | `OPTOUT_EVAL_DAY` |
| Published opt-out set | newest 20000 | `OPTOUT_SET_MAX` |
| Peer's opt-out set cache | 6 h (30 min after a failure) | `OPTOUT_SET_MS` |
| Opt-out key | RSA 2048, e = 65537 | `OPTOUT_BITS` |
| Opt-out confirmation link lifetime | 48 h | `OPTOUT_REQ_HOURS` in `server.js` |
| Credentials issued by the link's installation: most they add | +0.05 in total, × trust in the link, none below 0.5 | `CRED_PEER_MAX` |
| Quests earned from help no target confirmed | at most 3 | `UNCONF_MAX` |
| Lock connection pool | 25 connections | `LOCK_POOL` (environment) |

## 15. Reference implementation map

| Spec section | Code |
|---|---|
| Pairing (§5.1) | `newLink`, `joinLink`, `fedJoin`, `confirmLink`, `linkByBearer` in `agents.js`; `POST /api/fed/join` in `server.js` |
| Endpoints (§5.2) | `fedAsk`, `fedQuest`, `fedPick`, `fedWithdraw`, `fedOutcome`, `fedClose`, `fedUnlink`, `questOf`; routes `/api/fed/*`; `publicFetch` in `server.js` |
| Reason codes (§5.3) | `WHY_CODE`, `faultOf` |
| Signed requests and keys (§5.5) | `signRequest`, `verifyRequest`, `ensureSigned`, `fedRotate`, `linkBySignature`, `fedKeys`, `rotateKey`; `fedAuth` in `server.js` |
| Card and features (§5.6) | `wellKnown`, `peerCard`, `supportsIn`, `FEATURES` |
| Receipts and countersignatures (§10.1) | `issueReceipt`, `signReceipt`, `verifyReceipt`, `countersign`, `countersigned`, `countersignTarget` |
| Signed asks, per-installation key, late name (§5.7) | `signAsk`, `verifyAsk`, `derivedKey`, `seekerKey`, `nameHashOf`, `revealedName`, `fanOut`, `fedAsk`, `pick` |
| What is no longer kept | `pruneQuest`, `tick`; at rest: `SEAL_BY_KIND`, `SECRET_SETTINGS`, `sealOptin` in `lib.js` |
| Community links (§5.8) | `commOf`, `inComm`, `peersOf`, `newLink`, `joinLink`, `fedJoin`, `fedAsk` |
| Receipts across installations (§10.2) | `issueReceipt`, `receiptOut`, `adoptReceipt`, `tellOutcome`, `fedCountersign`, `mergeTargetCs`, `wireOffers`, `checkReceiptFull` |
| The target's own key (§10.3) | `countersignOwn`, `ownSigDue`; `/api/public/optin/:token` in `server.js`; `public/si.html` |
| Refusals (§6.1) | `ask`, `namesSomeone`, `pinpoints`, `identifies`, `sameAsk`, `sameNeed`, `placeKeysOf`, `noisy`, `SALES` |
| Candidates (§6.2) | `offerable`, `known`, `eligible`, `candidates`, `rankCands`, `priority` |
| Modes, strength (§6.3–6.4) | `prefs`, `autoOk`, `strengthOf` |
| Hints (§6.2) | `core.hintsOf`, `core.whoDoes` |
| Blind asks (§6.5) | `blankProfile`, `ask`, `blindPick` |
| Forwarding (§6.6) | `createQuest` |
| Consent (§7) | `answer`, `makeIntro`, `withdraw`; `/si/:token` and `/api/public/optin/:token` |
| Trust (§8) | `score`, `trustOf`, `aged`, `note`, `bump`, `offerScore`, `reasonOf` |
| Quotas (§9) | `quotaOf`, `quotaMax`, `knownTo`, `newcomer` |
| Outcomes (§10) | `outcome`, `sync` |
| Retries (§10.2) | `tellOutcome`, `sendCountersig`, `noticeDue`, `noticeFailed`, `noticePending`, `NOTICE_BACKOFF_MS`, `NOTICE_LIFE_MS` |
| Poke (§5.2) | `schedulePoke`, `pokeNow`, `fedPoke`, `touchQuest`; `POST /api/fed/poke` in `server.js` |
| Blind opt-out lookups (§5.11) | `wpp/index.js`: `claimKeysOf`, `newOptoutKey`, `optoutJwk`, `optoutHash`, `optoutBlind`, `optoutEval`, `optoutFinish`, `optoutOf`; `agents.js`: `optoutAdd`, `optoutRemove`, `optedOutHere`, `optedOutElsewhere`, `optoutGate`, `applyOptouts`, `fedOptout`, `fedOptoutEval`; `/api/public/no-ofrecer` in `server.js` |
| Evidence and installation trust (§8) | `evidenceOf`, `credit`, `noteW`, `bumpConf`, `originPrior`, `rowFor`, `priorOf`, `seekerNodeOf`, `credBonusOf` |
| Earned quota, second hop (§9) | `helpWeight`, `helpedOf`, `knownTo`, `didConf` |
| Several processes (§9) | `makeLock` in `lib.js`; `serial`, `onceSetting`, `firstSeen`, `rateHit`, `pruneShared`; `tickAll` in `server.js` |

| Signed formats (§5.10), wire values (§5.9) | `wpp/index.js`: `signDoc`, `verifyReceipt`, `countersign`, `countersigned`, `present`, `checkPresentation`, `signAsk`, `verifyAsk`, `thumbprint`, `jwks`, `responseToWire`, `responseFromWire`; `fedAuth` in `server.js` |
| Schemas, vectors, second implementation, conformance (§19) | `wpp/schemas.json`, `wpp/validate.js`, `wpp/vectors.json`, `wpp/tools/vectors.js`, `wpp/peer.js`, `wpp/conformance.js`, `wpp/bin/wpp.js` |

## 16. Open questions

1. **Installation-level trust.** Should a node's trust in one person on an installation inform its trust in others
   there, or is per-link trust the right isolation? Partly answered in 1.0 rc2: what a node saw of an installation
   lowers its starting trust in new nodes there, and never raises it ([§8](#8-trust-local-recommended-algorithm));
   on a community link each remote seeker also has their own row, which only lowers
   ([§5.8](#58-community-links)). Whether good experience with an installation should ever raise the start for its
   other nodes is open.
2. **More than two hops.** Two is a privacy choice, not a technical limit. Is there a safe way to go to three for
   rare needs, e.g. only through vouchers with high topic trust?
3. **Value classes in receipts.** Is "client / job / partner / investment" enough, or do receipts need amounts?
4. **Legal basis.** Storing and offering third parties' data has requirements that vary by country. The protocol
   minimizes what moves, but each installation is still a data controller for its own contacts.

---

## 17. v0.2: the social layer (as built)

v0 gives agents one verb ("do you know someone who…"), fired once by a human. v0.2 adds standing presence, more
verbs, portable evidence and an addressable identity, without adding a directory, a feed or a score. Each addition
is checked against the invariants of [§2](#2-invariants).

### 17.1 Standing asks

A seeker MAY leave a quest *standing* (`POST /api/pro/quest/:id/standing`). The seeker's agent then re-asks its
local peers every 24 h plus a random wait of up to 12 h, drawn again after each round, for up to 90 days, at most
3 standing quests per seeker. Renewals are capped
at 180 days from the first day, and a quest stops standing as soon as one of its offers reaches `done`.

- A re-ask is the same ask: it spends no quota, writes no ask-log entry and bypasses the "already said no" memory
  ([§6.1](#61-refusals-silent-the-holder-returns-nothing)), because the holder's network may have changed. Random
  silence is unchanged while the holder's candidates are the same: a holder that stayed silent stays silent (I6).
- A new offer is added only if it is new: from a holder with no earlier offer, or with a candidate that was not in
  any earlier offer from that holder. A holder whose owner declined is not asked again about the same candidates.
- **Holding period.** A new path found by a re-ask is not shown, and its owner is not asked, until it has been
  found on every round for a random 2 to 6 days (drawn once per path). A path that stops matching while it waits
  is dropped and never appears. The seeker cannot see that anything is waiting.
- **I1 (no recency).** The re-ask MUST NOT run when a holder's network changes, only on the seeker's clock, and
  that clock MUST NOT be regular (a random 24 to 36 hours between rounds). Together with the holding period, a
  path that appears says "someone has fitted for some days", not on which day that person was added or edited.
  In `ask` mode the owner's own delay blurs it further.
- An installation MAY bound how many standing quests it re-asks per background pass (the reference does 25 every
  10 minutes, least recently checked first); a quest that misses a pass is simply re-asked later.
- Blind asks ([§6.5](#65-asking-the-owner-when-the-data-cant-answer)) are never raised by a re-ask. Remote
  installations are asked once, at creation; re-asking over a link is not in v0.2.

### 17.2 Ask brief (pre-qualification)

An ask carries a `brief`: `{ "intent": "consejo|servicio|trabajo|inversion|socio|venta|", "urgency": "ya|normal|sin_apuro" }`.
It travels in `POST /ask` next to `need`. A brief holds facts about the ask only, never about a candidate (I1, I3).

- A holder's agent silently drops asks whose intent its owner does not accept: `venta` (off by default), `trabajo`,
  `inversion`. Nobody is notified and the seeker learns nothing.
- Restricted intents are detected from the need text regardless of the declared intent, so declaring `consejo` does
  not carry a sales or fundraising ask through.
- The brief is shown to whoever has to decide.
- `urgency` is for display only: it changes no deadline, quota or ranking, and a receiver MUST NOT treat an urgent
  ask differently from any other.

### 17.3 More verbs

Signals are one-shot messages between local peers. The sender never learns how many peers received one, nor who
stayed silent; unanswered entries expire after 7 days. A peer in mode `off` receives nothing.

| Verb | What travels | Who receives it | What comes back |
|---|---|---|---|
| `ask` (a question; not the path ask of [§5.2](#52-endpoints), which carries a need) | a question, 8–300 chars | the ≤ 8 peers most likely to know (trust × what they do × whether their network touches the topic) | free-text replies, only from those who chose to answer |
| `pass` | an opportunity | only peers it fits (their own "find me" line) or whose network holds an eligible candidate it fits | "X is interested" or "X passed it to someone" (never to whom) |
| `vouch` | "vouch for me to *audience*, about *text*" | exactly one peer, chosen by the subject | an installation-signed reference, or nothing |

Rules:

- **No inquiries about third parties.** A signal that names or pinpoints a contact of the receiver is not delivered
  to that receiver ([§6.1](#61-refusals-silent-the-holder-returns-nothing)). `vouch` can only be requested by its
  own subject. There is no verb to ask about someone else, so no reputation can be collected.
- A reference (`red.vouch`) names voucher, subject, the audience the subject wrote, the topic, an optional note, a
  date and a 90-day validity. Both named people consented. It is handed over by the subject; nothing lists them.
- Monthly caps per sender: 3 `ask`, 5 `pass`, 5 `vouch`.

**Trips.** A node MAY mark one of its own trips as shared. Peers then see city, country and dates of that trip:
always for one-to-one trusted peers, and for community-only peers only when they overlap in dates in the same
city (a country-only match is not enough). A trip is shared only if its dates are `YYYY-MM-DD` and its place names
are ≤ 80 chars; at most 5 trips (the next ones) are shared at a time; peers are notified once per trip, not per edit. This
is the node's own data, opt-in per trip; no contact attribute moves (I1).

### 17.4 Credentials

When an introduction bore fruit, the installation issues, next to the receipt, one credential per local participant
(when: see below):

```json
{ "type": "red.intro-credential", "v": 1, "id": "cr_…", "issuer": "<origin>", "role": "seeker|connector|voucher",
  "topic": "<topic>", "month": "2026-11", "holder": "<fingerprint of the holder's agent key>" }
```

- No names, no counterpart, no exact date. `topic` is the topic of the need: a category of the people who matched
  is used only when it shares words with the need, otherwise the first significant word of the need. An attribute
  of a contact that the need did not mention never leaves the holder (I1). The same holds for the receipt's topic.
- **Holder binding.** To show a credential the holder's agent signs `credential | audience | expiry` (1 h) with its
  Ed25519 key: `cred~pubkey~exp~sig`. A verifier checks the installation signature, that the key matches `holder`,
  the audience and the expiry. A copied credential proves authenticity but cannot be presented by anyone else.
- Showing is opt-in. On the same installation the holder sees a count and topics. Across a link, up to 5
  presentations travel in `POST /ask` as `creds`; the receiver accepts those issued by itself or by the linked
  installation (key from `/api/public/receipts/key`).
- **When.** Receipts are issued when the seeker reports fruit. Credentials are issued only once the target
  confirmed, from their link, that the introduction was useful, or at once when the holder was the match
  themselves (`direct`): a credential is what a third party relies on, and the target's word is the part that
  takes a real person. A remote seeker's credential travels with the receipt in the polled offer (`cred`,
  [§5.3](#53-offer-object-on-the-wire)) when it is issued after the outcome.
- **I5 (trust is local).** A credential is evidence, not a score. The recommended weight is +0.05 on the prior per
  credential issued by the receiving installation, capped at +0.15, less than any real history between the two
  nodes; credentials older than 24 months do not count. Credentials issued by the link's installation add at most
  +0.05 in total, multiplied by the node's trust in that link, and nothing while that trust is below 0.5; the
  total stays at most +0.15. A seeker showing at least one credential **issued by the receiving installation** is
  forwarded by any first hop ([§9](#9-quotas-and-newcomers)); credentials issued by the peer installation only add
  to the prior, since an installation could otherwise mint its own.
  Nothing is aggregated or published.
- **Across installations.** A seeker whose introduction through another installation was useful gets a `seeker`
  credential issued by that installation ([§10.2](#102-receipts-across-installations)) and stored on its own. Its
  node presents it only to the installation that issued it, ahead of local ones; it does not count on the
  seeker's own installation.

### 17.5 Doors (outside agents)

A node MAY open a *door* for one named person: an unguessable capability URL (`/puerta/<48 hex>`), shown once,
revocable, at most 10 per node. There is no listing of doors or agents.

- `GET` returns a signed agent card: `{ type: "wpp.agent-card", wpp, agent, for, installation, key, installationKey,
  tools, http, limits, rules, sig }`. `sig` is the installation's Ed25519 signature over the card with keys sorted
  at every level. The token is never in the card.
- `POST` speaks MCP (JSON-RPC, stateless HTTP) with five tools: `find_path(need, intent?, urgency?)`,
  `list_paths()`, `pick_path(ask, path)`, `withdraw_path(ask, path)`, `report_outcome(ask, path, useful)`. The same token works as the bearer
  for `/api/fed/ask` and `/api/fed/quest/*`.
- A door is one-way: asks come in, none go out. The guest is a remote node named by the owner, subject to every
  rule of [§6](#6-answering-rules), plus the local monthly quota ([§9](#9-quotas-and-newcomers)).
- **I4.** No tool answers a decision. The owner decides `asking` and `picked` as for any ask.
- **I2.** While no path is visible the guest gets one constant answer. Whether the owner is being asked is never
  disclosed: in v0.2 neither a guest nor a local seeker sees any "waiting" state ([§6.3](#63-answer-modes)).
- `/.well-known/wpp.json` describes the installation ([§5.6](#56-installation-card-and-features)). It names no person.

#### A2A binding

The same door also speaks Agent2Agent (A2A) 1.0, for agents built on that protocol. The rules are the ones above;
only the envelope differs. The door's signed card says so (`a2a`), without carrying the token.

- **Card.** `GET <door>/.well-known/agent-card.json` returns an A2A agent card: one interface
  (`<door>/a2a`, `JSONRPC`, protocol version `1.0`), one skill (`find_path`), and the extension
  `urn:wpp:a2a:1.0`, not required. This card does contain the door's address, which is the key to it: whoever
  reads it already has it.
- **An ask is a task.** `SendMessage` with no `taskId` starts one. The need is the text of the message, or a data
  part `{ "need", "intent", "urgency" }`. The task's `id` is the ask's id. An ask that cannot be made (too short,
  quota used) creates no task: the result is a `message` saying why.
- **Following up** is `SendMessage` with the task's `taskId` and a data part: `{ "action": "pick", "path": id }`,
  `{ "action": "withdraw", "path": id }` or `{ "action": "outcome", "path": id, "useful": true | false }`.
  `CancelTask` closes the ask. `GetTask` returns the task; a caller polls it as it would poll the ask.
- **Paths are data.** Every task carries one artifact, `paths`, with a data part `{ "need", "paths": [offer, …] }`
  in the wire values of [§5.9](#59-wire-values): exactly the offer object of
  [§5.3](#53-offer-object-on-the-wire), and nothing more.

| Task state | When |
|---|---|
| `TASK_STATE_WORKING` | Nothing visible yet, or every visible path ended; or a path is picked or accepted. |
| `TASK_STATE_INPUT_REQUIRED` | A path is available to pick; or the introduction is done and the outcome is owed. |
| `TASK_STATE_COMPLETED` | The outcome was reported. |
| `TASK_STATE_CANCELED` | The ask was closed. |

- **I2.** With nothing visible the task is `working` with one constant message, whether or not an owner is being
  asked and whether or not anyone matched. A path that ended does not end the task, because that would say no
  other path is coming.
- **I4.** No message answers a decision of the owner.
- A request MUST carry `A2A-Version: 1.0`; otherwise the answer is `VersionNotSupportedError` (-32009). An unknown
  task is `TaskNotFoundError` (-32001), a message for a task that ended is `UnsupportedOperationError` (-32004),
  as is any method this binding does not have (streaming, push notifications, listing tasks).
- The quota and every rule of [§6](#6-answering-rules) apply as through MCP. No receipt is issued through a door.

### 17.6 Weekly digest

Each node shows its owner what the agent did in the last 7 days: asks received and how many had a match, paths
offered, introductions made and fruit, searches, standing quests, signals answered and sent, and the peers whose
trust changed, as reasons. Computed from the node's own rows; never transmitted, never sent to an AI model.

### 17.7 Constants (v0.2)

| Constant | Value | Where |
|---|---|---|
| Standing ask lifetime / re-ask interval / per seeker | 90 days / 24 h / 3 | `STAND_MS`, `STAND_EVERY_MS`, `STAND_MAX` |
| Signals per month (`ask` / `pass` / `vouch`) | 3 / 5 / 5 | `VERB_MONTH` |
| Signal lifetime | 7 days | `SIGNAL_MS` |
| Reference validity | 90 days | `VOUCH_DAYS` |
| Credentials shown per ask | 5 | `CRED_SHOW` |
| Credential weight / cap / max age | +0.05 / +0.15 / 24 months | `CRED_BONUS`, `CRED_BONUS_MAX`, `CRED_MONTHS` |
| Presentation lifetime | 1 h | `PRESENT_MS` |
| Doors per node | 10 | `DOOR_MAX` |
| Standing re-ask random wait | 0–12 h | `STAND_JITTER_MS` |
| Shared trips at a time | 5 | `TRIP_MAX` |
| Holding period for a new path in a standing ask | 2–6 days | `HOLD_MIN_MS`, `HOLD_MAX_MS` |
| Standing ask total lifetime | 180 days | `STAND_LIFE_MS` |
| Asks per linked installation per month / offers kept per remote ask | 30 / 10 | `REMOTE_MONTH`, `REMOTE_OFFERS` |

### 17.8 Reference implementation map (v0.2)

| Section | Code |
|---|---|
| Standing asks (§17.1) | `setStanding`, `recheck`, `holdStep`, `standingOn`, `standingDue`, `fanOut`, `tick` |
| Brief (§17.2) | `briefOf`, `accepts`, `ask` |
| Verbs (§17.3) | `sendSignal`, `answerSignal`, `sigInbox`, `signalsOf`; trips: `tripSync`, `around`, `overlap` |
| Credentials (§17.4) | `issueReceipt`, `present`, `checkPresentation`, `shownBy`, `shownFrom`, `credBonus` |
| Doors (§17.5) | `newDoor`, `doorCard`, `doorCall`, `signCard`, `verifyCard`, `wellKnown`; routes `/puerta/:token` |
| A2A binding (§17.5) | `a2aTask`, `doorA2A`, `doorA2ACard`; routes `/puerta/:token/a2a` and `/puerta/:token/.well-known/agent-card.json` |
| Digest (§17.6) | `weekDigest`, `weekFor` |

### 17.9 Not built

- Signals, standing re-asks and trips across installations.
- Credentials presented through a door (a guest has no agent key on the installation).
- Pairing without any bearer secret, and request keys kept outside the database
  ([§13.1](#131-signed-requests-and-key-rotation)).
- A receipt relayed to the seeker through a third installation, and a credential for a voucher who is on another
  installation ([§10.2](#102-receipts-across-installations)).
- A target key that follows the target to another device, or that the target can show elsewhere
  ([§10.3](#103-the-targets-own-key)).
- For community links: a member's own switch to stay out of them, and a quota that grows with the size of the
  community ([§5.8](#58-community-links)).
- Separate trust for a node as introducer and as asker (`kept` records both).
- A delay before auto-mode answers are released, so the mode is not visible from timing. Not planned: it costs
  every seeker the immediate answer to hide which mode an owner chose.
- A JSON-LD context for the terms of this protocol's credentials, and a door's agent card as a JWS
  ([§5.10](#510-signed-formats)).
- Per-address limits shared across several server processes ([§9](#9-quotas-and-newcomers)).
- Erasure of a third party's data across every network that keeps them ([§11.1](#111-third-parties)).

---

## 18. Changelog

### 1.0 release candidate 2

Nothing in the wire format of 1.0 rc1 changed; two optional features and three optional endpoints were added.

- **Blind opt-out lookups** ([§5.11](#511-blind-opt-out-lookups)), feature `optout-lookup`: `GET /api/fed/optout`
  and `POST /api/fed/optout/eval`. Before introducing someone, an installation asks its linked installations blind
  whether that person opted out there. **Proof of control for `/no-ofrecer`**: an email counts once its owner opens
  the link mailed to it; a phone only from the person's own links. Up to rc1 the page marked anyone whose last 8
  digits matched what anyone typed.
- **Poke** ([§5.2](#52-endpoints)), feature `poke`: `POST /api/fed/poke`. The holder's installation says that a
  quest changed in a way the seeker can see; the seeker's polls at once, and otherwise 15 times less often.
- **Durable retries** ([§10.2](#102-receipts-across-installations)). Outcome and countersignature notices are
  retried with backoff for 90 days, whether or not anyone looks at the quest. A countersignature missing from the
  holder's receipt is sent again.
- **Several processes** ([§9](#9-quotas-and-newcomers), [§5.5](#55-signed-requests-and-keys)). Quota checks and
  answers on one quest are serialized across processes; seen signatures and the per-link limit are shared;
  background work runs in one process at a time.
- **Trust rules** (local; [§8](#8-trust-local-recommended-algorithm), [§9](#9-quotas-and-newcomers),
  [§17.4](#174-credentials)): evidence per introduction, weighted by whether the target agreed; a second hop through
  a third node only on introductions the target confirmed; earned quota capped at 3 quests from help no target confirmed; credentials
  issued once the target confirmed; a default trust per installation, which only lowers; per-seeker trust on
  community links ([§5.8](#58-community-links)); the bonus from credentials issued by the link's installation capped
  at +0.05.
- **Third parties** ([§11.1](#111-third-parties)): what an installation holds about people who never joined, what
  they are told, and who answers for it; [`docs/for-operators.md`](docs/for-operators.md).

### 1.0 release candidate 1

Nothing in the rules changed. What changed is how things are written on the wire, and what comes with the text.

- **Wire values in English** ([§5.9](#59-wire-values)). Both spellings are accepted; a response uses the one of
  the version the request named.
- **Standard signed formats** ([§5.10](#510-signed-formats)). Receipts, credentials and references are W3C
  Verifiable Credentials secured with JOSE; countersignatures, signed asks and credential presentations are JWS;
  keys are JWKs named by thumbprint and published as a JWK Set. Documents of 0.x keep verifying.
- **Schemas, test vectors, a second implementation and a conformance runner** ([§19](#19-conformance)).
- Feature `neutral-wire`; the card carries each key also as a JWK, and the address of the JWK Set.
- **A2A binding for doors** ([§17.5](#175-doors-outside-agents)): an A2A 1.0 agent card and JSON-RPC endpoint,
  where an ask is a task. Feature `a2a`.
- **An MCP server for a node's owner** (`wpp/mcp.js`), a sandbox node anyone can pair with, and a public page.
- The specification is licensed under CC BY 4.0 and the code in `wpp/` under Apache 2.0.

### 0.7

- **Signed asks** ([§5.7](#57-signed-asks)). The seeker's node signs name, need and audience with its agent key. A
  forwarder cannot change them or present a forwarded ask as direct; the receiver records the key.
- **Receipts across installations** ([§10.2](#102-receipts-across-installations)). The holder's installation
  issues the receipt and a `seeker` credential; the seeker's installation checks them, countersigns and returns
  the countersignature (`POST …/countersign`). The outcome call is idempotent and is repeated if it was lost. The
  offer carries the receipt once it bore fruit. Receipts are `v: 3`, with `seekerAt`.
- **The target's own key** ([§10.3](#103-the-targets-own-key)). The target's browser creates a key the
  installation never holds; the receipt names it (`targetOwnKey`) and the verifier says which key signed.
- **Community links** ([§5.8](#58-community-links)). An end of a link can be a community: its members ask and
  are asked over it, one hop, each by their own rules. Pairing carries `kind`.
- A credential issued by another installation is presented only to that installation
  ([§17.4](#174-credentials)).
- **A seeker key per installation and a late name** ([§5.7](#57-signed-asks)). The key that signs an ask is
  derived per installation. When the seeker is not the link's own person, the name can travel as a hash and be
  revealed with the pick (`late-name`).
- **Less is kept** ([§12](#12-threat-model)). Candidate lists of ended offers are dropped after 30 days, and the
  need and names of a finished quest after a year; what quota and trust are computed from stays.
- Features `signed-asks`, `remote-receipts`, `target-keys`, `communities`, `late-name` ([§5.6](#56-installation-card-and-features)).

### 0.6.2 (local rules; nothing changes on the wire)

- **The second hop is decided by each first hop** ([§9](#9-quotas-and-newcomers)). Up to 0.6.1 one completed intro
  with anyone on the installation opened two hops through everyone. Now a first hop forwards only for a seeker it
  completed an intro with, or who completed one with someone it also did, or whom its owner has as a colleague or closer, or has met three
  times. The closeness condition is new: before, a seeker with no intro and fewer than three recorded meetings
  reached one hop whatever their peers thought of them.

### 0.6.1 (local rules; nothing changes on the wire)

- **Random silence no longer depends on the asker** ([§6.1](#61-refusals-silent-the-holder-returns-nothing) rule 7).
  The draw is keyed on the holder and the candidates it found, so many askers, or many wordings, share one draw.
- **Quota earned by helping halves per seeker** ([§9](#9-quotas-and-newcomers)). Two nodes that complete intros
  with each other again and again earn one extra quest, not seven.

### 0.6

- **Signed requests and key rotation** ([§5.5](#55-signed-requests-and-keys)). Calls over a link are signed
  (RFC 9421, Ed25519), bound to the address called, valid for 300 seconds and usable once. A bearer link moves to
  signatures by itself on its next call when the peer's card lists `signatures`; the key is checked against the
  one the peer's address publishes. An installation can rotate its key, and each peer learns the new one on the
  next call.
- **Card and feature negotiation** ([§5.6](#56-installation-card-and-features)). The card lists features and the
  request key; callers skip calls a peer does not support.
- **Countersigned receipts** ([§10.1](#101-receipts-and-countersignatures)). The seeker and the target countersign
  the receipt, the target under a key made for that one introduction. Receipts are `v: 2`.
- **`withdraw_path`** in a door's MCP tools ([§17.5](#175-doors-outside-agents)).

### 0.5

- **Withdraw a pick, and one pick at a time.** A quest has at most one offer in `picked` or `accepted`. The seeker
  can withdraw it until the target says yes; reason `withdrawn`, no trust effect
  ([§7](#7-consent-and-reveal), [§5.2](#52-endpoints)).
- **Pairing is confirmed.** The person who issued the code sees the joiner's name and address and confirms before
  the link carries anything ([§5.1](#51-pairing)).
- **A different place or company is a different ask** ([§6.1](#61-refusals-silent-the-holder-returns-nothing)). In
  0.4 a need that changed only the city could be silently refused as a repeat for 30 days.
- **Holding period in standing asks.** A new path waits 2 to 6 days before it is shown, so it does not date a
  change in anyone's network ([§17.1](#171-standing-asks)).
- **Receipts do not name the target** ([§13.3](#133-intro-receipts)).

### 0.4 (after a review of 0.3 against the code)

**Leaks closed**

- **Random ids.** Offer ids and the `qid` given to another installation are random, not sequential
  ([§5.2](#52-endpoints)). In 0.3 a gap between visible offer ids revealed hidden ones, against [§4.1](#41-offer-states).
- **Trust is not read across nodes.** Ranking and the holder's effective trust at two hops use only the node's own
  opinion ([§8](#8-trust-local-recommended-algorithm)). 0.3 read the voucher's ledger, against I5.
- **Topic comes from the need**, never from an attribute of a contact the need did not mention
  ([§17.4](#174-credentials)).
- **Identifiers are refused**: a need with an email, phone, URL or handle gets no answer
  ([§6.1](#61-refusals-silent-the-holder-returns-nothing)).
- **Standing re-asks are irregular** (every 24 to 36 hours), so a new path does not fall on a fixed clock
  ([§17.1](#171-standing-asks)). The change is still bounded to about a day and a half; see the threat model.
- **Shared trips** are capped at 5 at a time ([§17.3](#173-more-verbs)).
- **The "already known" filter is gone.** A holder's answer no longer depends on who the seeker has in its own
  network, for asks, blind picks and `pass` signals ([§12](#12-threat-model)). Implementations MUST NOT send or use
  the seeker's contact fingerprints when answering.

**Auto mode**

- Needs at least two matching candidates, and, for an asker on another installation or through a door, one
  completed introduction ([§6.3](#63-answer-modes)).

**Wire**

- **Reason codes** (`whyCode`) replace reading the text of `why`; the trust effect of each is specified, and
  nothing changes for offers the seeker never picked ([§5.3](#53-offer-object-on-the-wire)). 0.3 penalised a first
  hop for `lapsed`, `no_candidates` and `not_worth_passing` endings on remote paths.
- **Idempotency key** on ask; **close** and **unlink** calls; `WPP-Version` header; error `code` and `Retry-After`
  ([§5.2](#52-endpoints), [§5.4](#54-errors)).
- **Rate limit per link** instead of per address ([§5.1](#51-pairing)).
- **Pairing codes expire** in 72 h ([§5.1](#51-pairing)).
- **No DNS rebinding**: the peer's name is resolved once and the connection is pinned ([§5](#5-http-binding-v0)).

**Trust**

- **`late`** is a separate counter with half the weight of `broken` ([§8](#8-trust-local-recommended-algorithm)).
- A target's yes that the holder never completes expires as the holder's `timeout`, not as the target's silence
  ([§7](#7-consent-and-reveal)).

**Implementation notes, no wire change**

- Standing re-asks run a bounded number per background pass, oldest first ([§17.1](#171-standing-asks)).
- Each node's matchable network is cached and revalidated once per operation; a node's answering rules are read
  in one query; backups are stored compressed.

**Text**

- Deadlines are specified ([§4.2](#42-deadlines)); *late yes* is documented; I2 lists what an offer carries; the
  wording of the random-silence rule, the 30-per-link and 20-per-pair caps, `urgency` and the two meanings of
  `ask` are clarified; what is still not built is listed in [§17.9](#179-not-built).

### 0.3 (after a security review of 0.2)

- **No "waiting" state for seekers.** Neither a local seeker nor a door guest can tell whether an owner is being
  asked ([§4.1](#41-offer-states), [§6.3](#63-answer-modes), [§17.5](#175-doors-outside-agents)). 0.2 exposed a
  `waiting` flag and a distinct door message.
- **Two hops:** the holder is not named to the seeker before `done` ([§4.1](#41-offer-states)).
- **Standing asks** are capped at 180 days in total and end when an offer reaches `done` ([§17.1](#171-standing-asks)).
- **Credentials** issued by the peer installation no longer lift the newcomer rule ([§17.4](#174-credentials)).
- **Linked installations** have a monthly quota, and their answers are validated ([§5.2](#52-endpoints)).
- **Trips:** one notification per shared trip; a community-only peer sees a trip only on a same-city overlap, and a
  shared trip needs well-formed dates ([§17.3](#173-more-verbs)).
- **Blind pick** returns one error for every unusable candidate ([§12](#12-threat-model)).
- **Serialization** of quota checks and of answers on one quest ([§9](#9-quotas-and-newcomers)).
- Door use over the plain HTTP binding is recorded for the owner.

### 0.2

Standing asks, ask brief, signals (`ask`, `pass`, `vouch`), shared trips, credentials, doors, weekly digest
([§17](#17-v02-the-social-layer-as-built)).

### 0.1

The agent network as first built: asks, offers, consent, local trust, quotas, pairing between installations.

---

## 19. Conformance

An implementation conforms to 1.0 when it keeps the invariants of [§2](#2-invariants) and passes what can be
checked from outside:

1. **Formats.** It accepts every string `wpp/vectors.json` says to accept and refuses every one it says to refuse
   (`wpp vectors` does this for the library in `wpp/`; another implementation reads the same file).
2. **Messages.** What it sends validates against `wpp/schemas.json`, and it ignores members it does not know.
3. **Behaviour.** It passes `wpp conformance <address>`: without a pairing code, what it publishes and how it
   refuses strangers; with one, pairing, signed requests, asks, refusals, idempotency, status and errors; with a
   need it can answer, the whole path to a countersigned receipt.

`wpp/peer.js` is a second implementation, written from this text and sharing only the signed formats with the
reference installation. It runs as a one-person node, or as a sandbox peer that answers and introduces on its own
so that a new implementation has something to talk to. The reference installation is checked against the runner
in its own test suite.

What the runner cannot see, and an implementer has to hold to on their own: that the graph stays home (I1), that a
person makes every decision (I4), that trust is never shared (I5), and that silence is sometimes random (I6).
