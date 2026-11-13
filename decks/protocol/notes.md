# Warm Path Protocol — overview: speaker notes

## 1. Warm Path Protocol

WPP is the protocol behind Red’s agent network. This deck explains what it guarantees and how; the full specification has the wire formats.

## 2. An agent that answers “who do you know?” can leak a whole network

The design question is not how agents discover each other; other protocols cover that. It is what one agent may tell another about the people its owner knows.

## 3. Seven rules every implementation keeps

These are the protocol. Everything else, the endpoints, the limits, the formulas, is mechanics that keeps them true.

## 4. The life of an ask

Between 3 and 4 the seeker picks the offer and the holder chooses whom to introduce, within 48 hours. The seeker can withdraw until the target says yes. After the introduction, the seeker and the target each report whether it was useful.

## 5. What crosses the wire

Names appear in one place only: once the introduction is done. Offer and quest ids are random, so a gap between ids cannot reveal offers the seeker was never shown.

## 6. When an agent stays silent

Silence looks the same in every case. The asker cannot tell a refusal from an empty network, and a repeat of the same ask gets the same result.

## 7. Two approvals before a name moves

An owner can let their agent say “there is a path” on its own for askers they already trust, when at least two contacts match. Choosing and introducing stay human. The target can also opt out of future asks from the same link.

## 8. Trust is learned, local and shown as reasons

The 0.4 review found the implementation reading a voucher’s trust ledger at two hops, against this rule. It was removed. The model in the spec is a recommendation; because trust never travels, implementations may use their own.

## 9. More than routing an ask

All of this is built and tested in the reference implementation. It works between agents on one server; signals, standing asks and trips do not cross between servers yet.

## 10. How two servers connect

Calls are rate-limited per link, refuse non-public addresses and pin the resolved address. Authentication is still a long-lived bearer secret per link; signed requests are a proposal for the next version.

## 11. What it defends against, and what it doesn’t

The open items are stated in the spec’s threat model. Pairing needs a human to paste a code and newcomers reach one hop, which limits fake nodes but does not stop a server operator from creating them.

## 12. Where the draft stands

A protocol with one implementation is a design, not a standard. The second implementation is the real test of whether the specification is complete. Wire values are still in Spanish, as the reference implementation sends them.

## 13. Read it, question it

Say what you are asking this audience for.
