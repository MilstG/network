# Warm Path Protocol (WPP)

**Version `1.0-draft.1` · November 2026 · Status: working draft, not stable**

This document specifies how personal agents ask each other "do you know someone who…" and turn a yes into a
consented introduction, without any party sending its relationship graph anywhere.

It describes a protocol, not a product. It names no implementation, and nothing in it depends on one. Machine-readable
schemas for every message are in [`schemas/`](schemas/), signature test vectors in [`vectors/`](vectors/), and a
conformance test suite in [`conformance/`](conformance/).

The key words MUST, MUST NOT, SHOULD, SHOULD NOT and MAY are to be read as in RFC 2119 and RFC 8174. Requirements
that the conformance suite checks carry an identifier such as **[ASK-3]**; [§20](#20-conformance) lists them.

---

## 1. Scope

In scope:

- how two installations pair, and how one asks the other for a path ([§7](#7-pairing), [§8](#8-operations));
- what a node may and may not answer ([§9](#9-answering-rules)), and what it may reveal and when ([§10](#10-consent-and-reveal));
- two optional features: nameless credentials ([§14](#14-credentials-optional)) and doors for outside agents
  ([§15](#15-doors-optional)).

Out of scope: how an implementation stores contacts, matches a need against them, presents decisions to its owner,
or computes trust. Those are local. Where this document gives an algorithm for one of them, it says whether the
algorithm is required or only recommended.

---

## 2. Goals and non-goals

**Goals**

1. Let a person reach someone outside their own network through people they trust, in at most two hops.
2. Keep each relationship graph on the node that owns it. Only coarse answers leave a node.
3. Never reveal a third party's identity until that third party has said yes to that specific introduction.
4. Let trust between nodes be learned from outcomes, kept privately by each node.
5. Make probing the network (to learn who is in it) expensive and unreliable.
6. Work without AI. An AI agent MAY act as a client of a node; nothing requires one.

**Non-goals**

- A global directory, search index or reputation score.
- Automatic introductions. A human approves every reveal.
- Prospecting at scale. Sales asks are opt-in per node and all asks are quota-limited.
- Anonymity of the seeker towards the person who introduces them.

---

## 3. Invariants

A conforming implementation MUST preserve all of these. They are the protocol; the rest is mechanics.

| # | Invariant |
|---|---|
| I1 | **The graph stays home.** No message carries a contact list, a contact's name, a contact's attributes, or any date or recency figure about a relationship. |
| I2 | **Coarse answers only.** A node answers an ask with at most: that there is a path, its strength (two values), its hop count, a state and, for a path that ended, a reason code. Identifiers and deadlines are bookkeeping and MUST NOT carry information. |
| I3 | **Consent before identity.** A target's name crosses a node boundary only after the target accepted that introduction and the introduction was completed. |
| I4 | **Humans decide.** An agent MAY say "there is a path" on its own ([§9.3](#93-answer-modes)). Choosing whom to introduce, and introducing, are always human actions. No protocol operation performs them. |
| I5 | **Trust is local.** Trust is one node's private opinion of another. It is never transmitted, aggregated or published. |
| I6 | **Deniability.** "No answer" never proves "nobody". Nodes stay silent at random, deterministically per ask. |
| I7 | **Bounded reach.** At most two hops from the seeker. Newcomers get one. |

---

## 4. Terms

| Term | Meaning |
|---|---|
| **Node** | One person's agent, together with that person's private network of contacts. The person is the node's **owner**. |
| **Installation** | A server that hosts one or more nodes and is identified by an HTTPS origin. |
| **Link** | A pairwise, authenticated connection between two nodes on different installations ([§7](#7-pairing)). |
| **Peer** | A node that a node is willing to ask. Which nodes are peers is local policy. |
| **Seeker** | The node that wants to reach someone. |
| **Need** | Free text describing who the seeker wants to reach. 8 to 300 characters. |
| **Quest** | One search by a seeker: the need plus the offers it collected. |
| **Holder** | A node that has candidates for the need in its own network. |
| **Voucher** | At two hops, the node between seeker and holder that forwarded the ask and answers for the seeker. |
| **Candidate** | A contact in the holder's network who matches the need. Never leaves the holder. |
| **Target** | The candidate the holder's owner chooses to introduce. |
| **Offer** | One path returned to the seeker: "through this peer there is someone". |
| **Caller / receiver** | The installation that sends a request, and the one that gets it. |

---

## 5. Offers

```
Seeker            Voucher (hop 2 only)        Holder                    Target
  │  ask(need) ──────────┬─────────────────────▶ match locally
  │                      │  forward(need) ─────▶ match locally
  │                      │                       │ (owner says whether to say there is a path)
  │◀───────────── offers: {strength, hops, state}   (no names)
  │  pick(offer) ───────▶│ vouch? ──────────────▶│ owner chooses a candidate
  │                      │                       │  introduction + one-time link ──▶ yes / no
  │                      │                       │◀──────────────────────────────── yes
  │◀───────────── state = done, revealed {holder, target}
  │  outcome(useful | not useful)                │◀── target: outcome through its link
```

### 5.1 States

| State | Visible to the seeker | Meaning |
|---|---|---|
| `asking` | no | The holder has candidates and its owner has not yet decided whether to say so. |
| `hidden` | no | The owner declined to say there is a path, or did not decide in time. |
| `available` | yes | There is a path. The seeker may pick it. |
| `picked` | yes | The seeker picked it. The voucher (if any), then the holder, have a deadline. |
| `accepted` | yes | The holder's owner chose a target and created the introduction. Waiting on the target. |
| `done` | yes | The introduction was made. Names are revealed to the seeker. |
| `useful` | yes | The seeker reported that it was useful. Terminal. |
| `not_useful` | yes | The seeker reported that it was not. Terminal. |
| `declined` | yes | The voucher or holder declined, the target said no, the seeker withdrew, or the introduction was cancelled. Terminal. |
| `expired` | yes | A deadline passed ([§5.2](#52-deadlines)). Terminal, except for a *late yes*. |

```
asking ──▶ available ──▶ picked ──▶ accepted ──▶ done ──▶ useful | not_useful
   │           │            ├──▶ declined   ├──▶ declined
   └──▶ hidden └──▶ expired └──▶ expired    └──▶ expired ··▶ accepted (late yes)
```

- **[OFFER-1]** `asking` and `hidden` MUST NOT appear in any response.
- **[OFFER-2]** An implementation MUST NOT reveal to the seeker, in any form (a flag, a count, a different message,
  a different set of fields), whether an offer in a non-visible state exists. While no offer is visible, the
  responses for a quest are the same as for a quest that matched nobody.
- **[OFFER-3]** A quest has at most one offer in `picked` or `accepted` at a time.
- **Late yes.** An offer that expired while waiting on the target keeps its introduction. If the target says yes
  afterwards and the holder completes it, the offer returns to `accepted` and then `done`. No other terminal state
  is ever left.

### 5.2 Deadlines

| Waiting for | Limit | On expiry |
|---|---|---|
| Owner to decide whether to say there is a path (`asking`) | 72 h | `hidden`, silently, like a no. |
| Seeker to pick an `available` offer | 14 days | `expired`, reason `lapsed`. |
| Voucher, then holder, after a pick (`picked`) | 48 h each | `expired`, reason `timeout`. |
| Target to answer, and holder to complete (`accepted`) | 21 days from acceptance | `expired`. Reason `target_silent` if the target never answered; `timeout` if the target said yes and the holder did not complete it. |

**[DEADLINE-1]** An offer whose limit has passed is in the state, and carries the reason, that this table gives.

A seeker MAY close a quest at any time ([§8.7](#87-close)). **[CLOSE-2]** Offers of a closed quest that are still
`asking` become `hidden`, so no owner is asked about a search that ended.

### 5.3 Offer object

Schema: [`offer.schema.json`](schemas/offer.schema.json).

| Field | Type | Notes |
|---|---|---|
| `id` | integer | Random, unique within the quest. |
| `state` | string | A visible state of [§5.1](#51-states). |
| `strength` | `"close"` \| `"acquaintance"` | See [§9.4](#94-strength). |
| `hops` | integer | 1 or 2. |
| `deadline` | RFC 3339 timestamp \| null | Set only while `picked`. |
| `revealed` | `{holder, target}` \| null | Display names. Set only from `done` on. |
| `why` | string | Human-readable reason for `declined` or `expired`, in the receiver's language. For display only. |
| `whyCode` | string | Reason code for `declined` or `expired`; empty otherwise. |

- **[OFFER-4]** An offer carries these fields and no others. In particular it carries no trust value, candidate
  count, topic, or date of contact.
- **[OFFER-5]** `revealed` MUST be null before `done`. At two hops this includes the holder's name.
- **[OFFER-6]** Quest and offer identifiers are random positive integers below 2^53 and MUST NOT be sequential. A
  gap between two visible offer ids would show that hidden offers exist, and a counter would show how busy an
  installation is.

### 5.4 Reason codes

| `whyCode` | Meaning | Fault |
|---|---|---|
| `no_fit` | The holder said there was a path and then declined as "doesn't fit". | first hop: a broken promise |
| `timeout` | The voucher or holder did not answer in time, or the holder did not complete an introduction the target accepted. | first hop: late |
| `voucher_declined` | The voucher preferred not to pass the ask. | none |
| `not_worth_passing` | The holder judged the ask not worth passing. | none |
| `target_declined` | The target said no. | none |
| `target_silent` | The target never answered. | none |
| `no_candidates` | The candidates stopped being offerable before the introduction. | none |
| `lapsed` | Nobody picked the offer within 14 days. | none |
| `cancelled` | The introduction was cancelled. | none |
| `gone` | The holder no longer uses the installation. | none |
| `withdrawn` | The seeker withdrew the pick. | none |

A reason code names the kind of ending, and with it a role, never a person. A caller MUST decide on `whyCode`, never
on the text of `why`, and MUST treat a code it does not know as no code. Only `no_fit` and `timeout` may lower the
seeker's trust in the first hop.

---

## 6. Transport and discovery

### 6.1 Transport

- All calls are HTTPS requests with UTF-8 JSON bodies and JSON responses.
- A caller MUST refuse to call a non-public address, MUST NOT follow redirects, and MUST resolve the receiver's host
  name once, check that every address is public, and connect to those same addresses.
- A caller SHOULD time out after 8 s and MUST drop a response larger than 1 MB. A slow peer MUST NOT delay the
  answers of other peers.
- Every request carries `WPP-Version: <version>`. **[TRANSPORT-1]** A receiver MUST ignore request fields and
  headers it does not know, and MUST NOT fail a request because of the value of `WPP-Version`.
- Authenticated calls carry `Authorization: Bearer <secret>` ([§7](#7-pairing)).

### 6.2 Discovery document

**[DISC-1]** An installation that takes part in the protocol serves `GET /.well-known/wpp.json` without
authentication. Schema: [`discovery.schema.json`](schemas/discovery.schema.json).

```json
{ "wpp": ["1.0-draft.1"],
  "installation": "https://a.example",
  "api": "https://a.example/wpp",
  "features": ["brief", "credentials", "doors"],
  "limits": { "hops": 2, "needChars": [8, 300], "questsPerMonth": 3, "pairAsksPer30Days": 20, "linkQuestsPerMonth": 30 },
  "keys": { "signing": { "alg": "Ed25519", "key": "<base64url of the 32-byte public key>" } } }
```

- `api` is the base URL of the operations of [§8](#8-operations). **[DISC-2]** It MUST have the same origin as
  `installation`. Paths in this document are relative to it.
- `features` lists the optional features the installation supports: `brief`, `credentials`, `doors`.
- `keys.signing` is the key that signs credentials and agent cards. It is REQUIRED when `credentials` or `doors`
  is listed.
- **[DISC-3]** The document names no person and lists no node.
- An installation whose owner turned the network off answers `404`.

### 6.3 Errors

Schema: [`error.schema.json`](schemas/error.schema.json). **[ERR-1]** Every error response has a JSON body
`{ "error": "<message>", "code": "<code>" }`. The message is for a person and is not stable. The code is one of:

| Status | `code` | When |
|---|---|---|
| 400 | `bad_request` | Malformed request. |
| 401 | `invalid_link` | Missing, unknown or not yet confirmed bearer secret. |
| 403 | `network_off` | The receiver has the network turned off. |
| 404 | `not_found` | Unknown quest, offer or pairing token. |
| 409 | `wrong_state` | The offer is not in a state that allows the operation. |
| 429 | `rate_limited` | Rate or quota limit. Carries `Retry-After`. |
| 500 | `error` | Anything else. |

### 6.4 Rate limits

A receiver SHOULD limit calls to 600 per hour per link, and to 3000 per hour per client address before
authentication, and pairing attempts to 20 per hour per client address.

---

## 7. Pairing

Person A creates a code on installation **X**; person B enters it on installation **Y**.

1. X generates a random `token` (at least 18 bytes, base64url) and stores only its SHA-256.
   The **pairing code** is `base64url(JSON {"u": "<X origin>", "t": "<token>"})`
   ([`pairing-code.schema.json`](schemas/pairing-code.schema.json)). It is single use and valid for 72 hours.
2. Y reads X's discovery document, generates `secretY` (24 random bytes as 48 lowercase hex characters), and calls
   `POST {api}/join` ([`join-request.schema.json`](schemas/join-request.schema.json)):

   ```json
   { "token": "<t>", "url": "<Y origin>", "secret": "<secretY>", "name": "<B's display name>" }
   ```
3. X checks the token, generates `secretX`, stores `SHA-256(secretX)` and `secretY`, and replies
   ([`join-response.schema.json`](schemas/join-response.schema.json)):

   ```json
   { "secret": "<secretX>", "name": "<A's display name>", "pending": true }
   ```
4. Y stores `secretX` and `SHA-256(secretY)`. Both sides now hold a link that is **awaiting confirmation** and
   carries nothing.
5. A is shown B's display name and Y's origin, and confirms or rejects. The name is whatever the joiner sent and the
   code may have reached someone else: this is the step where a person checks who is on the other end. On confirm, X
   activates its link and calls `POST {Y api}/confirm`. Y activates its link on the first call that arrives with the
   right secret. On reject, X calls `POST {Y api}/unlink` and deletes its side. A join that nobody confirms is deleted
   after 72 hours on both sides.

From then on each side calls the other with `Authorization: Bearer <the secret the other side gave it>` and checks
incoming calls against the hash it holds.

- **[PAIR-1]** A pairing token works once. A second join with the same token, or a join with an unknown or expired
  token, gets `404`.
- **[PAIR-2]** The join response has `pending: true`, and until the code's creator confirms, calls with the secret
  from that response get `401`.
- **[PAIR-3]** After confirming, X calls `POST {Y api}/confirm` with the secret Y sent in the join request.
- **[PAIR-4]** A join with a malformed `secret` or `url` gets `400`.

---

## 8. Operations

All operations below require the link's bearer secret. **[AUTH-1]** A call with no secret, or one that matches no
active link, gets `401` with code `invalid_link`. `qid` and offer ids are the receiver's.

| Operation | Request | Response |
|---|---|---|
| Ask | `POST {api}/ask` | quest id and visible offers |
| Status | `GET {api}/quest/{qid}` | visible offers |
| Pick | `POST {api}/quest/{qid}/pick` | the offer |
| Withdraw | `POST {api}/quest/{qid}/withdraw` | the offer |
| Outcome | `POST {api}/quest/{qid}/outcome` | `{ok, state}` |
| Close | `POST {api}/quest/{qid}/close` | `{ok}` |
| Confirm | `POST {api}/confirm` | `{ok}` |
| Unlink | `POST {api}/unlink` | `{ok}` |

### 8.1 Ask

Schemas: [`ask-request.schema.json`](schemas/ask-request.schema.json),
[`ask-response.schema.json`](schemas/ask-response.schema.json).

```http
POST {api}/ask
{ "idem": "k3J9aXq0Zb1Tn5Ld", "need": "someone who opened operations in Mexico", "hop": 1, "behalf": "",
  "brief": { "intent": "advice", "urgency": "normal" }, "creds": ["<presentation>"] }

→ { "qid": 96318220417745,
    "offers": [ { "id": 1804417263, "state": "available", "strength": "close", "hops": 1,
                  "deadline": null, "revealed": null, "why": "", "whyCode": "" } ] }
```

- `need` is REQUIRED. **[ASK-1]** A need shorter than 8 or longer than 300 characters, or a missing need, gets `400`.
- `idem` (optional, 8 to 64 characters of `A-Z a-z 0-9 _ -`) is an idempotency key chosen by the caller.
  **[ASK-2]** A repeat of an ask with the same key on the same link returns the quest already created and asks
  nobody again.
- `hop` is 1 when the caller is the seeker's own node, 2 when the caller forwards for someone else. A receiver that
  gets `hop: 1` MAY forward one more hop; one that gets `hop: 2` MUST NOT forward (I7).
- `behalf` is the seeker's display name (at most 80 characters) when the caller is not the seeker. Empty means "the
  person on the other end of this link is asking".
- `brief` is the ask brief of [§12](#12-ask-brief). `creds` (at most 5) are credential presentations
  ([§14](#14-credentials-optional)), sent only when the caller is the seeker's own node.
- The receiver asks only the node that owns the link, under the rules of [§9](#9-answering-rules).
- **[ASK-3]** The response validates against the schema and contains only offers in visible states.
- **[ASK-4]** An ask that is silently refused ([§9.1](#91-refusals)) gets the same response as one that matched
  nobody: status `200`, a fresh `qid`, and no offers.

**Validating answers.** The caller MUST treat the response as untrusted. It keeps only offers whose `id` is a
positive integer and whose `state` is a visible state, at most 10 per remote quest; coerces `strength` to the two
known values, `deadline` to a timestamp, `revealed.holder` and `revealed.target` to one line of at most 80
characters, `why` to at most 200 and `whyCode` to a known code or empty. A remote `done` on an offer the seeker
never picked MUST NOT earn trust, and a remote `declined` or `expired` on such an offer MUST NOT cost any.

### 8.2 Status

```http
GET {api}/quest/{qid}
→ { "offers": [ <offer>, … ] }
```

Schema: [`quest-status.schema.json`](schemas/quest-status.schema.json). Callers SHOULD poll at most once per minute
per quest. **[STATUS-1]** A `qid` that is unknown, or that belongs to another link, gets `404`.

### 8.3 Pick

```http
POST {api}/quest/{qid}/pick
{ "o": 1804417263 }
→ { "id": 1804417263, "state": "picked", "deadline": "2026-11-15T10:00:00.000Z", … }
```

Request schema: [`offer-ref.schema.json`](schemas/offer-ref.schema.json). **[PICK-1]** Valid only when the offer is
`available` and the quest has no other offer in `picked` or `accepted`; otherwise `409`. An unknown offer gets `404`
or `409`. **[PICK-2]** The response is the offer, in state `picked`, with a `deadline`.

### 8.4 Withdraw

```http
POST {api}/quest/{qid}/withdraw
{ "o": 1804417263 }
→ { "id": 1804417263, "state": "declined", "whyCode": "withdrawn", … }
```

The seeker takes back a pick. **[WITHDRAW-1]** Valid while the offer is `picked`, or `accepted` and the target has
not said yes; otherwise `409`. **[WITHDRAW-2]** The offer becomes `declined` with reason `withdrawn`. Whoever was
being waited on is told, the target's link stops working, and nobody loses trust.

### 8.5 Outcome

```http
POST {api}/quest/{qid}/outcome
{ "o": 1804417263, "ok": true }
→ { "ok": true, "state": "useful" }
```

Schemas: [`outcome-request.schema.json`](schemas/outcome-request.schema.json),
[`outcome-response.schema.json`](schemas/outcome-response.schema.json). **[OUTCOME-1]** Valid only when the offer
is `done`; otherwise `409`. The offer becomes `useful` or `not_useful`.

### 8.6 Confirm and unlink

`POST {api}/confirm` carries nothing. It is sent once by the installation that issued a pairing code, after its
owner confirmed the joiner; arriving with the link's secret is what activates the waiting link.

`POST {api}/unlink` tells the receiver that the caller is removing the link. **[UNLINK-1]** The receiver deletes
its side, and later calls with that secret get `401`. A caller sends it best-effort before deleting its own side.

Both answer `{ "ok": true }` ([`ok.schema.json`](schemas/ok.schema.json)).

### 8.7 Close

`POST {api}/quest/{qid}/close` tells the receiver that the seeker stopped looking. **[CLOSE-1]** The receiver
closes the quest and answers `{ "ok": true }`. See [CLOSE-2] in [§5.2](#52-deadlines).

---

## 9. Answering rules

What a node does when it is asked. These keep I1, I2 and I6 true in practice.

### 9.1 Refusals

A refusal is silent: the node creates no offer, asks its owner nothing, and the asker cannot tell it from "nobody
matches" ([ASK-4]). A node MUST refuse when any of these hold:

1. Its owner turned the agent **off**.
2. The ask has an intent its owner does not accept ([§12](#12-ask-brief)).
3. The same asker already sent this node **20 asks in the last 30 days**.
4. The need is **essentially the same** as one this asker already sent in the last 60 days and got no answer for.
   Sameness is judged on meaning, not wording, so rephrasing does not change the answer. Two needs that name
   different places or organisations are not the same ask.
5. **[REFUSE-1]** The need **names** a contact in the node's network.
6. **[REFUSE-2]** The need **pinpoints** a contact without naming them: exactly one contact matches both an
   organisation and a role mentioned in the need ("the CFO of Acme"). "Someone at Acme" is a normal ask.
7. **[REFUSE-3]** The need carries an **identifier**: an email address, a phone number, a URL or an `@handle`. It
   is refused whether or not it matches anyone: it asks about one person, not about a kind of person.
8. **Random silence.** With a fixed probability (recommended: 0.08) the node stays silent even with candidates. The
   draw MUST be a deterministic function of a secret known only to the installation, the holder, the asker and the
   meaning of the need (for example `HMAC-SHA256(secret, holder | asker | sorted concept tokens)`), so that
   repeating or rephrasing the ask gives the same result and the silence cannot be averaged away. It is not drawn
   again when the same asker already got an answer to essentially the same need.

A node keeps a log of the asks it received (asker, meaning of the need, whether it answered) for 60 days to enforce
rules 3 and 4.

### 9.2 Candidates

A contact is **offerable** only if the owner has not marked it private or "do not offer", it has not asked to be
left out ([§10](#10-consent-and-reveal)), and it is not itself a node. The asker and the voucher are never
candidates in their own ask.

A contact is **known** when the owner has real history with it (for example a recorded meeting, a completed
introduction, or an explicit statement of closeness). What counts is local policy.

An offerable contact that is not known MAY count as a candidate, but the agent MUST NOT vouch for it on its own:
the offer starts `asking` whatever the answer mode, and such a contact never makes an offer `close`.

**[CAND-1]** An answer MUST NOT depend on the seeker's own contacts. A holder that skipped candidates the seeker
already has would let a seeker add a person to its own contacts and watch whether a path disappears.

Matching, ranking and the number of candidates kept are local. None of it leaves the holder.

### 9.3 Answer modes

Each owner picks one:

| Mode | Behaviour |
|---|---|
| **off** | Never answers. |
| **ask first** (default) | The offer starts `asking`. The owner sees the need, who asks, and their own candidates, and decides whether to say there is a path. Until then the seeker sees nothing. |
| **auto** | The offer starts `available` only if all of these hold, and otherwise falls back to `asking`: (a) the holder trusts the ask enough by its own measure; (b) at least **two** candidates match, so a need narrow enough to fit one person is always decided by the owner; (c) at least one *known* candidate is a live relationship; (d) if the asker is on another installation or comes through a door, at least one introduction with that asker has already been completed. |

### 9.4 Strength

Strength has two values on purpose, and is the only relationship quality that leaves a node. `close` means the owner
is close to at least one known candidate and still in touch with them; anything else is `acquaintance`. The exact
test is local.

### 9.5 Forwarding

A node asked at hop 1 MAY forward the ask to its own peers when the seeker is not a newcomer
([§11](#11-quotas-and-newcomers)), its owner allows forwarding, and it would itself answer for the seeker. It MUST
NOT forward to the seeker or to a peer the seeker already asked directly. The forwarding node becomes the
**voucher**: if the seeker later picks that path, the voucher's owner must approve first, then the holder's.

### 9.6 Asking the owner when the data cannot answer

A node whose contacts are mostly undocumented MAY, when nothing matched, ask its owner "do you know someone?" and
create an offer from the owner's answer. If it does: the ask MUST come directly from the asker (hop 1, not on
someone's behalf) and MUST NOT have been refused; the owner MUST be prompted rarely (recommended: at most 2 such
prompts per owner per week); and until the owner names someone the seeker sees nothing ([OFFER-2]).

---

## 10. Consent and reveal

1. After a pick, the voucher (if any) and then the holder each have 48 hours ([§5.2](#52-deadlines)).
2. The holder's owner chooses one of its own candidates. The introduction is created inside the holder's network.
3. The target receives a **one-time link** (at least 128 random bits) that says who is asking and why, and lets
   them answer yes or no. The target needs no account.
4. If the target says no, the offer becomes `declined` with reason `target_declined`. Nothing about the target is
   revealed.
5. **[REVEAL-1]** Only when the holder's owner marks the introduction completed does the offer become `done` and
   carry `revealed: {holder, target}`.
6. From the same link the target MAY ask not to be proposed again, which makes them not offerable in that network.
   An installation SHOULD also offer this to anyone, by email address or phone number, on a public page that never
   says whether the person is listed.
7. After the introduction, the target MAY say whether it was useful, through the same link.

---

## 11. Quotas and newcomers

- A seeker gets a monthly allowance of quests (recommended: 3, plus one per introduction it helped complete as
  holder or voucher, up to 10). Helping is how reach is earned.
- A **newcomer** is a node with no completed introduction, as seeker or helper, with the receiving side. A newcomer
  reaches one hop only. A node on another installation is a newcomer until it completes an introduction, or shows a
  credential issued by the receiving installation ([§14](#14-credentials-optional)).
- A link is limited to 30 quests per month, counting those forwarded for others. The per-pair cap of
  [§9.1](#91-refusals) rule 3 applies on top.
- Quota checks and writes for one seeker, and answers on one quest, MUST be serialised so that concurrent requests
  cannot exceed a cap or overwrite each other.

Over quota, an ask gets `429` with `Retry-After`.

---

## 12. Ask brief

Feature `brief`. An ask MAY carry `brief`: `{ "intent": "…", "urgency": "…" }`
([`brief.schema.json`](schemas/brief.schema.json)).

| `intent` | Meaning | Default at the receiver |
|---|---|---|
| `advice` | Looking for advice or a conversation. | accepted |
| `service` | Looking to hire a service. | accepted |
| `partner` | Looking for a partner. | accepted |
| `hiring` | Hiring, or looking for a job. | owner's choice |
| `investment` | Raising money. | owner's choice |
| `sales` | Selling something. | refused unless the owner opted in |
| `""` | Not stated. | accepted |

`urgency` is `now`, `normal` or `no_rush`.

- A brief holds facts about the ask only, never about a candidate (I1, I3).
- A node silently refuses asks whose intent its owner does not accept ([§9.1](#91-refusals) rule 2).
- A node MUST detect restricted intents from the need text regardless of the declared intent, so declaring
  `advice` does not carry a sales ask through.
- `urgency` is for display only. It changes no deadline, quota or ranking.
- **[BRIEF-1]** A receiver ignores an `intent` or `urgency` value it does not know; it does not fail the ask.

---

## 13. Standing asks

A seeker's node MAY keep a quest *standing* and re-ask its peers on the seeker's behalf. This is behaviour of the
seeker's node; holders see ordinary asks. In this version re-asks are defined between nodes of one installation
only; a node on another installation is asked once, when the quest is created.

If an implementation offers standing asks:

- A quest stands for at most 180 days in total, and stops standing when one of its offers reaches `done`.
- A re-ask MUST NOT be triggered by a change in any holder's network, only by the seeker's clock, and that clock
  MUST NOT be regular (recommended: a random 24 to 36 hours between rounds).
- A new path found by a re-ask MUST be held back for a random period (recommended: 2 to 6 days, drawn once per path)
  during which it is neither shown nor put to its owner, and is dropped if it stops matching. The seeker cannot see
  that anything is waiting.
- Random silence ([§9.1](#91-refusals) rule 8) is unchanged: a holder that stayed silent stays silent.

Together these mean that a path that appears says "someone has fitted for some days", not on which day a person was
added to or edited in somebody's network (I1).

---

## 14. Credentials (optional)

Feature `credentials`. A credential says that an introduction its holder took part in was reported useful. It
carries no name, no counterpart and no exact date.

### 14.1 Signed objects

A **signed object** is `base64url(body) "." base64url(signature)`, where `body` is the UTF-8 JSON of the payload
and `signature` is the installation's Ed25519 signature over the bytes of `body`. A verifier checks the signature
over the bytes as received and then parses them; no canonical form is needed to verify. An issuer SHOULD serialise
the payload with its keys sorted.

### 14.2 Credential

Payload schema: [`credential.schema.json`](schemas/credential.schema.json).

```json
{ "type": "wpp.credential", "v": 1, "id": "cr_…", "issuer": "https://a.example",
  "role": "seeker", "topic": "logistics", "month": "2026-11", "holder": "<key id>" }
```

- `role` is `seeker`, `connector` (the holder of the path) or `voucher`.
- `topic` comes from the need. An attribute of a contact that the need did not mention MUST NOT appear (I1).
- `holder` is the **key id** of the node's own Ed25519 key: the first 22 characters of
  `base64url(SHA-256(public key))`, taken over the 32 raw bytes of the key.
- An installation issues one when a seeker reports `useful`, to each of its own nodes that took part.

### 14.3 Presentation

To show a credential, the node signs it for one audience and a short time:

```
presentation = credential "~" pubkey "~" exp "~" base64url(sig)
sig          = Ed25519(node key, credential "|" audience "|" exp)
```

`credential` is the signed object, `pubkey` the node's public key (base64url of 32 bytes), `exp` the expiry in
seconds since the Unix epoch as a decimal string (at most one hour ahead), and `audience` the receiving
installation's origin in lower case without a trailing slash.

**[CRED-1]** A verifier accepts a presentation only if all of these hold: the credential's signature verifies
against the issuer's signing key; the key id of `pubkey` equals `holder`; `sig` verifies; `audience` is the
verifier; `exp` is in the future; and `month` is at most 24 months old. Test vectors:
[`vectors/credential.json`](vectors/credential.json).

- Showing is opt-in. Up to 5 presentations travel in `creds` on an ask.
- **[CRED-2]** A presentation that does not verify is ignored. It does not fail the ask.
- A receiver accepts credentials issued by itself or by the calling installation (key from that installation's
  discovery document).
- A credential is evidence, not a score (I5). The recommended weight is small and capped, and less than any real
  history between the two nodes. Only a credential **issued by the receiving installation** lifts the newcomer rule
  ([§11](#11-quotas-and-newcomers)); one issued by the caller's installation does not, since an installation could
  otherwise mint its own.

---

## 15. Doors (optional)

Feature `doors`. A node MAY open a *door* for one named person: an unguessable capability URL whose last path
segment is a token of at least 192 random bits. A door is shown once, is revocable, and is never listed anywhere.
Through it, that person's agent (any software that speaks the Model Context Protocol, or the HTTP binding of
[§8](#8-operations)) can ask the node for paths.

### 15.1 Agent card

`GET <door>` returns a signed agent card. Schema: [`agent-card.schema.json`](schemas/agent-card.schema.json).

```json
{ "type": "wpp.agent-card", "wpp": "1.0-draft.1", "agent": "<owner's display name>", "for": "<guest's name>",
  "installation": "https://a.example", "api": "https://a.example/wpp",
  "key": "<node public key>", "installationKey": "<installation signing key>",
  "tools": ["find_path", "list_paths", "pick_path", "report_outcome"],
  "limits": { "questsPerMonth": 3, "hops": 2, "needChars": [8, 300], "decisionHours": 48 },
  "rules": ["…"], "sig": "<base64url signature>" }
```

- **[DOOR-1]** `sig` is the installation's Ed25519 signature over the card without `sig`, serialised with RFC 8785
  (JSON Canonicalization Scheme). `installationKey` equals the signing key in the discovery document. Test vectors:
  [`vectors/agent-card.json`](vectors/agent-card.json).
- **[DOOR-2]** The token never appears in the card.
- An unknown or revoked door answers `404`.

### 15.2 Tools

`POST <door>` speaks the Model Context Protocol (JSON-RPC over stateless HTTP) with these tools:

| Tool | Arguments | Effect |
|---|---|---|
| `find_path` | `need`, `intent?`, `urgency?` | An ask ([§8.1](#81-ask)) with `hop: 1`. |
| `list_paths` | none | The guest's asks and their visible offers. |
| `pick_path` | `ask`, `path` | Pick ([§8.3](#83-pick)). |
| `report_outcome` | `ask`, `path`, `useful` | Outcome ([§8.5](#85-outcome)). |
| `withdraw_path` (optional) | `ask`, `path` | Withdraw ([§8.4](#84-withdraw)). |
| `close_ask` (optional) | `ask` | Close ([§8.7](#87-close)). |

- **[DOOR-3]** A door exposes the first four tools and no tool outside this table. In particular no tool answers a
  decision that belongs to the owner (I4).
- **[DOOR-4]** While an ask has no visible path, the result of `find_path` is the same for every ask apart from the
  ask's id. Whether the owner is being asked is never disclosed (I2, [OFFER-2]).
- A tool result SHOULD carry `structuredContent` with the ask response or quest status of [§8](#8-operations) next
  to its text.
- **[DOOR-5]** The door's token also works as the bearer secret for ask, status, pick, withdraw, outcome and close.
  `unlink` is not available to a door and gets `404`.
- A door is one-way: asks come in, none go out. The guest is treated as a node on another installation, under every
  rule of [§9](#9-answering-rules), with the allowance of a single local seeker ([§11](#11-quotas-and-newcomers)).
  `behalf` is ignored: one door speaks for one person.

---

## 16. Trust

Trust never travels (I5), so each implementation MAY use any model. Three things are required:

- A node uses only its own opinion. It MUST NOT read, request or infer another node's opinion of a third. At two
  hops, that the voucher forwarded the ask is the voucher's whole statement.
- Outcomes on offers the seeker never picked change nothing ([§8.1](#81-ask)).
- Trust is shown to its owner as reasons ("4 introductions arrived; 2 were useful"), and to nobody else in any form.

A simple, explainable model is given in [Appendix B](#appendix-b-a-trust-model-recommended).

---

## 17. What each party learns

| Party | Learns | Never learns |
|---|---|---|
| **Seeker** | That a path exists through a named first hop; strength; hops; state. After `done`: holder and target names. | Who the candidates are; how many; whether a silent node had someone; whether anyone is still deciding; at two hops, who the holder is before `done`; which person declined. |
| **Voucher** | The seeker's name and need; that the seeker picked a path through them. | The holder's candidates, or the target before `done`. |
| **Holder** | The seeker's name and need (directly, or as "a contact of the voucher"). | The seeker's network; other offers in the quest. |
| **Target** | Who is asking, through whom, and why. | Anything about other candidates. |
| **Other installation** | The need text, the seeker's display name, and coarse answers. | Any contact list, trust value or relationship date. |

---

## 18. Security and privacy considerations

| Attack | Mitigation | Residual risk |
|---|---|---|
| **Membership probing** ("is X in your network?") | Name, pinpoint and identifier refusals; deterministic random silence; ask-first default; auto mode needs two matches. | An attacker with many links and distinctive descriptions can still narrow down. Quotas bound the rate. |
| **Rephrasing to defeat the repeat rule** | Sameness is judged on meaning. | Different concepts with the same intent are new asks. A different place or organisation is a new ask by design; it still spends the per-pair cap. |
| **Averaging out silence** | The draw is deterministic per holder, asker and meaning. | Many Sybil askers each get an independent draw. |
| **Sybil nodes** | Pairing needs two people; the code's creator confirms the joiner; newcomers get one hop. | An installation operator can mint local nodes. Trust across installations is per link. |
| **Spam and sales** | Sales refused by default; intent detected from the text; quotas. | Sales intent phrased neutrally passes detection. |
| **Lying about outcomes** | The target's outcome is recorded separately from the seeker's. | Outcomes are self-reported and unsigned. A colluding seeker can inflate a holder's record. |
| **Malicious installation** | It only receives coarse answers; it cannot enumerate; it can be unlinked. | It sees the need texts and seeker names that pass through it. |
| **Malicious answers** | Allow-listed states and reason codes, capped offers, bounded one-line strings, no trust change for offers never picked. | A peer can claim `done`, with invented names, for a path the seeker did pick. |
| **Transport** | HTTPS; public addresses only; no redirects; name resolved once and the connection pinned; timeouts; size cap. | Bearer secrets are long-lived and not rotated. The joiner's display name is self-asserted. |
| **Guessing hidden offers from ids** | Random identifiers ([OFFER-6]). | None known. |
| **"Already known" filter as an oracle** | [CAND-1]. | A path may end at someone the seeker already knows; they learn it at `done`. |
| **Standing asks as free probes** | Irregular clock; holding period; 180 days in total; ends on `done`; deterministic silence. | A standing ask samples a holder's network for its lifetime, and dates a change to within a few days. The hold runs on the seeker's installation, so it does not protect against that installation's operator. |
| **Self-minted credentials** | Only credentials issued by the receiver lift the newcomer rule. | A linked installation can still mint the small prior bonus. |
| **Credential key custody** | A presentation is bound to one audience for one hour. | A hosting operator holds its nodes' keys. The `holder` key id is the same in every presentation, so presentations to different receivers can be linked. On an installation with few introductions, role, topic and month may identify the counterpart. |
| **Door token in a URL** | At least 192 random bits; shown once; revocable; never in the card. | URLs are written to logs and client configuration. |
| **Origin spoofing** | An installation takes its own origin from configuration, never from request headers of an unauthenticated caller. | A misconfigured proxy changes what signed objects claim. |

Each installation is responsible, under the law that applies to it, for the personal data of the contacts it holds.
The protocol minimises what moves between installations; it does not change who is responsible for what stays.

---

## 19. Versioning and extensibility

- The version is a string. This document specifies `1.0-draft.1`. An installation lists the versions it speaks in
  `wpp` in its discovery document.
- New optional request fields, response codes for new reason codes, and new `features` values may be added in a
  minor version. Receivers ignore what they do not know ([TRANSPORT-1]); callers treat unknown reason codes as no
  code and drop offers in unknown states.
- A change that removes a field, changes its meaning or weakens an invariant needs a new major version.

---

## 20. Conformance

An implementation conforms to a class when it meets every requirement of this document that applies to that class.

| Class | Covers |
|---|---|
| **Core** | §3 to §11, §16. Every implementation. |
| **Brief** | §12. |
| **Credentials** | §14. |
| **Doors** | §15. |

The suite in [`conformance/`](conformance/) checks the identified requirements below, except [OFFER-3] and [CAND-1],
which need more than one holder or a second network to observe. Passing it is necessary, not
sufficient: requirements about what a node does inside itself (the refusals of [§9.1](#91-refusals) rules 3, 4 and
8, serialisation, forwarding, standing asks, what a caller does with an untrusted answer) cannot be observed from
outside, and [`conformance/README.md`](conformance/README.md) lists what is not covered.

| Id | Section | Id | Section |
|---|---|---|---|
| DISC-1…3 | [§6.2](#62-discovery-document) | PICK-1…2 | [§8.3](#83-pick) |
| TRANSPORT-1 | [§6.1](#61-transport) | WITHDRAW-1…2 | [§8.4](#84-withdraw) |
| ERR-1 | [§6.3](#63-errors) | OUTCOME-1 | [§8.5](#85-outcome) |
| PAIR-1…4 | [§7](#7-pairing) | UNLINK-1 | [§8.6](#86-confirm-and-unlink) |
| AUTH-1 | [§8](#8-operations) | CLOSE-1 | [§8.7](#87-close) |
| ASK-1…4 | [§8.1](#81-ask) | REFUSE-1…3 | [§9.1](#91-refusals) |
| STATUS-1 | [§8.2](#82-status) | REVEAL-1 | [§10](#10-consent-and-reveal) |
| OFFER-1…6 | [§5](#5-offers) | BRIEF-1 | [§12](#12-ask-brief) |
| CAND-1 | [§9.2](#92-candidates) | CLOSE-2 | [§5.2](#52-deadlines) |
| DEADLINE-1 | [§5.2](#52-deadlines) | DOOR-1…5 | [§15](#15-doors-optional) |
| CRED-1…2 | [§14.3](#143-presentation) | | |

---

## Appendix A. Parameters

Values marked *fixed* are part of the protocol. The others are recommended defaults; an implementation MAY be
stricter.

| Parameter | Value | |
|---|---|---|
| Hops | 2 (1 for newcomers) | fixed |
| Need length | 8 to 300 characters | fixed |
| Idempotency key | 8 to 64 characters of `A-Z a-z 0-9 _ -` | fixed |
| Link secret | 24 random bytes, as 48 lowercase hex characters | fixed |
| Pairing code lifetime, and time to confirm a join | 72 h | fixed |
| Owner's window to say there is a path | 72 h | fixed |
| Lifetime of an `available` offer | 14 days | fixed |
| Decision window after a pick | 48 h per step | fixed |
| Target's window, and holder's window to complete | 21 days | fixed |
| Picks in progress per quest | 1 | fixed |
| Offers a caller keeps per remote quest | 10 | fixed |
| Credentials per ask | 5 | fixed |
| Presentation lifetime | at most 1 h | fixed |
| Credential age that still counts | 24 months | fixed |
| Standing ask, total lifetime | 180 days | fixed |
| Ask log, and repeat memory | 60 days | fixed |
| Auto mode: candidates needed | 2 | fixed |
| Asks per pair per 30 days | 20 | recommended |
| Quests per link per month | 30 | recommended |
| Quests per seeker per month | 3, plus 1 per introduction helped, up to 10 | recommended |
| Random silence | 0.08 | recommended |
| Status polling | at most once per minute per quest | recommended |
| Call timeout / largest response | 8 s / 1 MB | recommended / fixed |
| Calls per link / per address | 600 / 3000 per hour | recommended |
| Target link lifetime | 45 days | recommended |
| Standing re-ask interval / holding period | 24 to 36 h / 2 to 6 days | recommended |
| Doors per node | 10 | recommended |

## Appendix B. A trust model (recommended)

Per ordered pair (A's opinion of B), and per topic, A keeps counters:

| Counter | Recorded when |
|---|---|
| `kept` | A path through B led to a completed introduction; or B's asks turned out worth passing. |
| `useful` / `not_useful` | The seeker or the target reported so. |
| `broken` | B said there was a path and then declined as `no_fit`. |
| `late` | B let a deadline pass (`timeout`). |
| `spam` | A's owner marked B's ask as not worth passing. |
| `vouch_bad` | A's owner marked an ask as spam and B had vouched for it. |

```
good  = kept + 2·useful
bad   = broken + 0.5·late + 3·spam + 2·vouch_bad + 0.5·not_useful
trust = (4·prior + good) / (4 + good + bad)          counters decay with a half-life of one year
prior = 0.6, plus a little for real history between A and B, plus at most 0.15 for credentials shown
```

A seeker ranks an offer by its own trust in the first hop, times a fixed discount (0.8 · 0.6) for a second hop. A
holder two hops out uses its trust in the voucher times the same discount. Suggested floors: 0.35 to answer in auto
mode, 0.4 to forward. Both sit below the prior on purpose: between people who chose each other as peers they only
stop someone with a bad record. Strangers are stopped by the newcomer rule, the conditions on auto mode, and a
human deciding everything else.

## Appendix C. Not in this version

- Signed requests and key rotation (HTTP Message Signatures in place of bearer secrets).
- Push of state changes in place of polling.
- Outcomes countersigned by seeker and target.
- A shared, language-independent vocabulary for the meaning of a need, so that installations in different languages
  judge sameness alike.
- Hiding the seeker's name from a holder two hops out until the holder accepts.
- Propagating "do not propose me" between installations.
- Standing re-asks, and one-shot messages other than the path ask, across installations.
- Credentials presented through a door.

## Appendix D. Schemas

| Schema | Describes |
|---|---|
| [`discovery.schema.json`](schemas/discovery.schema.json) | `/.well-known/wpp.json` |
| [`error.schema.json`](schemas/error.schema.json) | every error body |
| [`pairing-code.schema.json`](schemas/pairing-code.schema.json) | the decoded pairing code |
| [`join-request.schema.json`](schemas/join-request.schema.json), [`join-response.schema.json`](schemas/join-response.schema.json) | join |
| [`ask-request.schema.json`](schemas/ask-request.schema.json), [`ask-response.schema.json`](schemas/ask-response.schema.json) | ask |
| [`brief.schema.json`](schemas/brief.schema.json) | the ask brief |
| [`offer.schema.json`](schemas/offer.schema.json) | an offer |
| [`quest-status.schema.json`](schemas/quest-status.schema.json) | status |
| [`offer-ref.schema.json`](schemas/offer-ref.schema.json) | pick and withdraw requests |
| [`outcome-request.schema.json`](schemas/outcome-request.schema.json), [`outcome-response.schema.json`](schemas/outcome-response.schema.json) | outcome |
| [`ok.schema.json`](schemas/ok.schema.json) | confirm, unlink, close |
| [`credential.schema.json`](schemas/credential.schema.json) | a credential payload |
| [`agent-card.schema.json`](schemas/agent-card.schema.json) | a door's agent card |

All schemas are JSON Schema 2020-12. Response schemas are closed (`additionalProperties: false`), because I1 and I2
are statements about what is *not* sent. Request schemas are open, because receivers ignore what they do not know.
