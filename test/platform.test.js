// Tests para la plataforma 10x: Slack, Impact Report, Branding, Hybrid Rerank,
// Contact Enrichment, Intro Handoff Card, Peering Directory, Stripe/Planes, GDPR y WPP JSON-LD.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const I = require('../integrations.js');
const P = require('../platform.js');

// ---------- 1. Slack ----------
test('Slack: verifySlack valida HMAC-SHA256 y rechaza replay o cuerpo alterado', () => {
  const secret = 'slack_test_secret_123';
  const now = 1700000100;
  const body = Buffer.from('token=x&command=%2Fred&text=match&user_id=U1');
  const sig = 'v0=' + crypto.createHmac('sha256', secret).update(`v0:${now}:${body}`).digest('hex');
  assert.equal(I.verifySlack(secret, String(now), sig, body, now + 10), true);
  assert.equal(I.verifySlack(secret, String(now), sig, Buffer.from('tampered'), now + 10), false);
  assert.equal(I.verifySlack(secret, String(now), sig, body, now + 400), false, 'replay > 5m');
  assert.equal(I.verifySlack(secret, String(now), 'v0=bad', body, now), false);
  assert.equal(I.verifySlack('', String(now), sig, body, now), false);
});

test('Slack: parseSlackCommand soporta español, inglés y subcomandos', () => {
  assert.deepEqual(I.parseSlackCommand('perfil ofrezco: legal startups | busco: CTO fintech | intereses: surf'), {
    sub: 'perfil', rest: 'ofrezco: legal startups | busco: CTO fintech | intereses: surf',
    fields: { canHelp: 'legal startups', seeks: 'CTO fintech', interests: 'surf' },
  });
  assert.deepEqual(I.parseSlackCommand('profile offer: VC intros | seek: tax lawyer'), {
    sub: 'perfil', rest: 'offer: VC intros | seek: tax lawyer',
    fields: { canHelp: 'VC intros', seeks: 'tax lawyer' },
  });
  assert.equal(I.parseSlackCommand('match').sub, 'match');
  assert.equal(I.parseSlackCommand('delete').sub, 'baja');
  assert.equal(I.parseSlackCommand('').sub, 'ayuda');
  const msg = I.slackMsg('Hola', [['Sí', 'red:ask:1:2', 'primary']]);
  assert.equal(msg.response_type, 'ephemeral');
  assert.equal(msg.blocks[1].elements[0].action_id, 'red:ask:1:2');
});

// ---------- 2. Planes SaaS y Stripe ----------
test('Billing: resolvePlan respeta modo self_hosted por defecto y checkPlanLimit evalúa topes', () => {
  assert.equal(P.resolvePlan(null, false).id, 'self_hosted');
  assert.equal(P.resolvePlan(null, true).id, 'free');
  assert.equal(P.resolvePlan({ plan: 'community', status: 'active' }, true).id, 'community');
  assert.equal(P.resolvePlan({ plan: 'community', status: 'canceled' }, true).id, 'free');

  assert.equal(P.checkPlanLimit('free', 'customBranding').ok, false);
  assert.equal(P.checkPlanLimit('free', 'customBranding').upgradeTo, 'community');
  assert.equal(P.checkPlanLimit('community', 'customBranding').ok, true);
  assert.equal(P.checkPlanLimit('free', 'maxMembers', 15).ok, false);
  assert.equal(P.checkPlanLimit('free', 'maxMembers', 10).ok, true);
  assert.equal(P.checkPlanLimit('self_hosted', 'maxMembers', 9999).ok, true);
});

test('Stripe: verifyStripeSignature y applyStripeEvent', () => {
  const secret = 'whsec_test_999';
  const now = 1700000500;
  const payload = JSON.stringify({ type: 'checkout.session.completed', data: { object: { customer: 'cus_1', subscription: 'sub_1', metadata: { plan: 'community' } } } });
  const v1 = crypto.createHmac('sha256', secret).update(`${now}.${payload}`).digest('hex');
  const header = `t=${now},v1=${v1}`;
  assert.equal(P.verifyStripeSignature(secret, header, Buffer.from(payload), now + 5), true);
  assert.equal(P.verifyStripeSignature(secret, header, Buffer.from('other'), now + 5), false);
  assert.equal(P.verifyStripeSignature(secret, header, Buffer.from(payload), now + 500), false);

  const s1 = P.applyStripeEvent({}, JSON.parse(payload));
  assert.equal(s1.plan, 'community');
  assert.equal(s1.status, 'active');
  const s2 = P.applyStripeEvent(s1, { type: 'customer.subscription.deleted', data: { object: { id: 'sub_1' } } });
  assert.equal(s2.plan, 'free');
  assert.equal(s2.status, 'canceled');
});

// ---------- 3. Custom Branding ----------
test('Branding: normalizeBrand valida color hex y bloquea URLs inseguras', () => {
  const clean = P.normalizeBrand({ name: 'LatAm Founders', tagline: 'Private warm intros', accent: '#1a73e8', logoUrl: 'https://cdn.example/logo.png', hidePoweredBy: true });
  assert.equal(clean.accent, '#1A73E8');
  assert.equal(clean.logoUrl, 'https://cdn.example/logo.png');
  assert.equal(clean.hidePoweredBy, true);

  const unsafe = P.normalizeBrand({ name: '  ', accent: 'red;background:url(x)', logoUrl: 'javascript:alert(1)' });
  assert.equal(unsafe.name, 'Red');
  assert.equal(unsafe.accent, P.DEFAULT_BRAND.accent);
  assert.equal(unsafe.logoUrl, '');
});

// ---------- 4. Organizer Impact Report ----------
test('Impact Report: solo agregados sin PII, calcula tendencia y renderiza HTML seguro', () => {
  const report = P.buildImpactReport({
    communityName: 'VC <Portfolio>',
    users: [{ status: 'active', community: true }, { status: 'active', community: true }, { status: 'disabled', community: true }],
    pulse: {
      weeks: [{ week: '2026-W40', fruit: 1 }, { week: '2026-W41', fruit: 1 }, { week: '2026-W42', fruit: 1 }, { week: '2026-W43', fruit: 1 }, { week: '2026-W44', fruit: 2 }, { week: '2026-W45', fruit: 2 }, { week: '2026-W46', fruit: 3 }, { week: '2026-W47', fruit: 3 }],
      weekFruit: 3, medianHours: 18.4, onTimeRate: 0.85, pathRate: 0.72, joinRate: 0.4, asks30: 25, intros30: 14, fruit30: 10,
    },
    peeringCount: 2,
  });
  assert.equal(report.members.totalActive, 2);
  assert.equal(report.intros.fruitfulLast9Weeks, 14);
  assert.equal(report.intros.trend4wPct, 150);
  assert.equal(report.health.grade, 'A');
  const html = P.renderImpactReportHtml(report, { name: 'VC <Portfolio>', accent: '#123456' });
  assert.ok(html.includes('VC &lt;Portfolio&gt;'), 'escapa HTML');
  assert.ok(!html.includes('VC <Portfolio>'));
  assert.ok(html.includes('<svg'));
});

// ---------- 5. Hybrid Semantic Reranker (Holder-Private) ----------
test('Hybrid Rerank: encuentra afinidad conceptual ES/EN y respeta privados/noOffer', async () => {
  const contacts = [
    { id: 1, name: 'Ana Tax', company: 'Lex', canHelp: 'cross-border tax counsel and corporate structuring', city: 'Madrid', closeness: 3 },
    { id: 2, name: 'Beto Private', canHelp: 'abogado fiscal', private: true, closeness: 4 },
    { id: 3, name: 'Caro NoOffer', canHelp: 'abogado fiscal', noOffer: true, closeness: 4 },
    { id: 4, name: 'Diego Design', canHelp: 'branding and figma prototypes', city: 'Buenos Aires', closeness: 2 },
  ];
  const res = await P.hybridRerank('busco abogado de impuestos en Madrid', contacts);
  assert.equal(res.length, 1);
  assert.equal(res[0].id, 1);
  assert.ok(res[0].sharedClusters.includes('legal'));
  assert.ok(res[0].reasons.some((r) => r.includes('location')));

  // Fallback silencioso si claudeRerank falla
  const res2 = await P.hybridRerank('busco abogado', contacts, { useAi: true, claudeRerank: async () => { throw new Error('offline'); } });
  assert.equal(res2.length, 1);
});

// ---------- 6. Smart Contact Enrichment ----------
test('Enrichment: extrae firma, infiere temas de reuniones y prioriza contactos incompletos', () => {
  const sig = P.parseEmailSignature('Best,\nSofía Ruiz\nManaging Partner @ Andes Ventures\n+54 9 11 5555-4321\nhttps://www.linkedin.com/in/sofiaruiz');
  assert.equal(sig.role, 'Managing Partner');
  assert.equal(sig.company, 'Andes Ventures');
  assert.equal(sig.linkedin, 'https://www.linkedin.com/in/sofiaruiz');
  assert.ok(sig.phone.includes('5555'));

  const plan = P.buildEnrichmentPlan(
    [
      { id: 1, name: 'Sofía', closeness: 3, notes: 'Managing Partner @ Andes Ventures https://linkedin.com/in/sofiaruiz' },
      { id: 2, name: 'Lucas', closeness: 1, canHelp: 'software', rubros: [{ name: 'Tech' }] },
      { id: 3, name: 'Secreto', closeness: 4, private: true },
    ],
    [{ contactIds: [1], summary: 'Coffee w/ Sofía - Series A fundraising deck' }],
  );
  assert.equal(plan.totalSparse, 1);
  assert.equal(plan.autoEnrichable, 1);
  assert.equal(plan.proposals[0].contactId, 1);
  assert.equal(plan.proposals[0].suggestions.company, 'Andes Ventures');
  assert.ok(plan.proposals[0].suggestions.inferredTopics.includes('fundraising'));
});

// ---------- 7. Reversible Intro Handoff Card (Invariante I3) ----------
test('Intro Card: bloquea antes del doble opt-in y arma acciones seguras después', () => {
  const me = { id: 1, name: 'Ana García' };
  const other = {
    id: 2, name: 'Beto López', company: 'FinCo', prefer: 'whatsapp',
    rubros: [{ name: 'Fintech', role: 'CTO' }],
    methods: [
      { type: 'email', value: 'beto@finco.com' },
      { type: 'whatsapp', value: '+54 9 11 2233-4455' },
      { type: 'web', value: 'javascript:alert(1)' },
    ],
  };
  assert.equal(P.buildIntroCard({ intro: { status: 'consultando', aOk: true, bOk: false }, me, other, fromName: 'Caro' }), null, 'Invariante I3: nunca antes de ambos OK');

  const card = P.buildIntroCard({ intro: { status: 'hecha', aOk: true, bOk: true, reason: 'Expansion LatAm' }, me, other, fromName: 'Caro', origin: 'https://red.example', token: 'tok123' });
  assert.equal(card.ready, true);
  assert.equal(card.person.actions[0].type, 'whatsapp', 'canal preferido primero');
  assert.equal(card.person.actions[0].href, 'https://wa.me/5491122334455');
  assert.ok(card.person.actions.every((a) => !a.href.startsWith('javascript:')));
  assert.equal(card.feedbackUrl, 'https://red.example/si/tok123');
});

// ---------- 8. Peering Directory ----------
test('Peering Directory: valida listing de comunidad y rechaza http sin TLS', () => {
  const ok = P.normalizePeeringListing({ name: 'LatAm Angels', topics: 'fintech, ai, fintech', region: 'LatAm', sizeTier: '100-500', origin: 'https://angels.example/' });
  assert.deepEqual(ok.topics, ['fintech', 'ai']);
  assert.equal(ok.origin, 'https://angels.example');
  const noTls = P.normalizePeeringListing({ name: 'Test', origin: 'http://insecure.example' });
  assert.equal(noTls.origin, '');
  assert.throws(() => P.normalizePeeringListing({ name: '' }));
});

// ---------- 9. GDPR Search & Erasure ----------
test('GDPR: matchPiiContact encuentra por email o últimos 10 dígitos y scrubbedContactData limpia PII', () => {
  const c = { id: 9, name: 'Laura', notes: 'confidencial', methods: [{ type: 'email', value: 'Laura@Example.com' }, { type: 'whatsapp', value: '+54 9 11 4455-6677' }] };
  assert.equal(P.matchPiiContact(c, { email: 'laura@example.com' }), true);
  assert.equal(P.matchPiiContact(c, { phone: '1144556677' }), true);
  assert.equal(P.matchPiiContact(c, { phone: '44556677' }), false, 'menos de 10 dígitos no matchea');

  const scrubbed = P.scrubbedContactData(c, '2026-12-11T00:00:00Z');
  assert.equal(scrubbed.name, '[erased]');
  assert.equal(scrubbed.notes, '');
  assert.deepEqual(scrubbed.methods, []);
  assert.equal(scrubbed.noOffer, true);
  assert.equal(scrubbed.erasedAt, '2026-12-11T00:00:00Z');
});

// ---------- 10. WPP 1.0 JSON-LD Context ----------
test('WPP: context-v1.jsonld define todos los tipos y términos de credenciales verificables', () => {
  const ctx = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'wpp', 'context-v1.jsonld'), 'utf8'));
  assert.equal(ctx['@context']['@version'], 1.1);
  assert.equal(ctx['@context']['@protected'], true);
  for (const term of ['WppIntroReceipt', 'WppIntroCredential', 'WppReference', 'seeker', 'connector', 'voucher', 'targetKey', 'topic', 'role', 'month']) {
    assert.ok(term in ctx['@context'], `falta término ${term}`);
  }
});
