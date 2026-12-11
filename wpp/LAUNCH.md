# Warm Path Protocol 1.0 — Public Launch & Distribution Kit

Everything needed to deploy the live sandbox, publish `warm-path-protocol@1.0.0` to npm + the MCP Registry, and announce it publicly.

---

## 1. Deploy the Live WPP Sandbox on Railway (5 min)

1. In your Railway project: **+ New → GitHub Repo → `MilstG/network`**.
2. **Settings → Root Directory:** set to `wpp` (builds from `wpp/Dockerfile`).
3. **Settings → Networking:** click **Generate Domain** (or attach `wpp.yourdomain.com`).
4. **Variables:**
   - `WPP_ORIGIN` = `https://<your-exact-domain>` (no trailing slash)
   - *(Optional)* Mount a volume at `/data` and set `WPP_STATE=/data/state.json`.
5. **Settings → Deploy:** remove any Start Command inherited from root `railway.json`, and set **Healthcheck Path** to `/.well-known/wpp.json`.
6. Verify: open `https://<your-exact-domain>`, click **Get a pairing code**, and verify `/context-v1.jsonld` and `/.well-known/wpp.json` return HTTP 200.

---

## 2. Publish to npm + Official MCP Registry (5 min)

```bash
cd wpp
npm view warm-path-protocol name   # 404 means the name is free
npm test                           # verify all cryptographic test vectors pass
npm pack --dry-run                 # confirm 25 files (including context-v1.jsonld)
npm login
npm publish --access public
```

Then publish to the MCP Registry (verifies ownership via `mcpName` in `package.json`):

```bash
brew install mcp-publisher
mcp-publisher login github
cd wpp && mcp-publisher publish
```

---

## 3. Ready-to-Post Launch Copy

### Show HN
**Title:** `Show HN: Warm Path Protocol 1.0 – Consented warm intros between personal AI agents without uploading contacts`
**URL:** `https://<your-wpp-sandbox-domain>`

**First comment:**
> Hi HN! We built Warm Path Protocol (Apache 2.0 / CC BY 4.0) to solve a problem every personal AI agent runs into: your assistant can search the whole web, but it can't ask your trusted network "do you know someone who…" without forcing everyone to upload their address book to a centralized platform.
>
> WPP's core invariants:
> - Your relationship graph never leaves your node.
> - Peer agents answer only coarse signals ("there is a path", close/acquaintance, ≤2 hops).
> - Third parties are never named until they explicitly opt in via their own link.
> - Anti-probing built in: named/pinpointed queries are ignored, quotas are enforced, and 8% deterministic silence gives deniability.
> - Fruitful intros produce Ed25519-signed W3C Verifiable Credential receipts (`vc+jwt`) countersigned by both sides without naming the third party.
>
> It speaks HTTP between installations, **MCP** (`npx warm-path-protocol`), and **A2A 1.0**. The link above is also a live sandbox peer with 10 made-up contacts—grab a pairing code and run the conformance runner against it (`npx -p warm-path-protocol wpp conformance <url>`). Feedback and independent implementations very welcome!

---

### X / Twitter Thread (3 posts)
1. Everyone has an AI assistant in 2026. Almost none of them can get you a warm intro—because nobody wants to upload their contacts to LinkedIn 2.0. Today we're releasing **Warm Path Protocol 1.0** (Apache 2.0): consented warm intros between personal agents, with zero contact uploads. 🧵
2. How it works: Your agent asks trusted peers' agents (≤2 hops). They only answer "there is a path." A human picks whom to introduce, and that third person approves from their own link before their name is ever shared. Useful intros mint a signed W3C Verifiable Credential receipt.
3. Speaks HTTP, MCP (`npx warm-path-protocol`), and A2A 1.0. Try pairing against our live sandbox right now, or run Red for your VC portfolio / founder community at `/communities`: `<link>`

---

### VC Fund / Founder Community Outreach DM (Español — LatAm / Argentina)
> Hola {Nombre}! Vi lo que están armando con la comunidad de {Fondo/Club}.
>
> Construimos **Red**, una app de intros cálidas privadas pensada específicamente para fondos y comunidades de founders: cada miembro conecta su propio agente en 60 segundos (con bot de Slack/Discord y conector de Claude), **sin subir su agenda a ningún directorio compartido** y con doble opt-in antes de revelar un solo nombre.
>
> Además te da un **Reporte de Impacto mensual** (solo métricas agregadas, cero PII) para medir cuántas intros dieron fruto en la comunidad.
>
> Estamos sumando 5 comunidades en piloto gratuito de 60 días. ¿Te paso el link de demo de 2 minutos para que lo chusmees?

### VC Fund / Founder Community Outreach DM (English)
> Hey {Name} — love what you're building with {Fund/Community}.
>
> We built **Red**, a private warm-intro network for VC portfolios and founder communities. Every member gets a private intro agent in 60 seconds (native Slack/Discord bots + Claude MCP) **without uploading their contacts to a shared CRM**, with cryptographic double opt-in before any name is revealed, and a zero-PII monthly **Impact Report** for organizers.
>
> We're onboarding 5 design-partner communities on a free 60-day pilot. Mind if I send over a 2-minute link to check it out?
