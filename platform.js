// Plataforma 10x: Impact Report, Branding, Hybrid Semantic Rerank (local al holder),
// Enriquecimiento de contactos, Intro Handoff Card, Directorio de Peering de Comunidades,
// Planes/Stripe y herramienta GDPR de acceso y borrado.
//
// Invariantes preservados:
// - I1/I2 (WPP): el rerank semántico corre 100% local en el nodo del holder; nunca salen contactos.
// - I3 (WPP): la Intro Card solo se entrega si ambos lados aceptaron la presentación.
// - Privacidad de comunidad: el Impact Report y el Peering Directory solo exponen agregados, nunca nombres ni PII.
const crypto = require('crypto');
const core = require('./public/core.js');

// ---------- 1. Planes y cuotas SaaS ----------
const PLANS = {
  self_hosted: {
    id: 'self_hosted', name: 'Self-Hosted', priceMonthlyUsd: 0,
    limits: { maxMembers: Infinity, maxCommunities: Infinity, maxDoors: Infinity, aiMonthly: Infinity },
    features: { customBranding: true, slackBot: true, peeringExchange: true, impactReport: true, gdprTools: true, hybridRerank: true },
  },
  free: {
    id: 'free', name: 'Free', priceMonthlyUsd: 0,
    limits: { maxMembers: 15, maxCommunities: 1, maxDoors: 2, aiMonthly: 20 },
    features: { customBranding: false, slackBot: false, peeringExchange: false, impactReport: true, gdprTools: true, hybridRerank: true },
  },
  pro: {
    id: 'pro', name: 'Pro Superconnector', priceMonthlyUsd: 25,
    limits: { maxMembers: 50, maxCommunities: 3, maxDoors: 10, aiMonthly: 300 },
    features: { customBranding: false, slackBot: false, peeringExchange: true, impactReport: true, gdprTools: true, hybridRerank: true },
  },
  community: {
    id: 'community', name: 'Community', priceMonthlyUsd: 299,
    limits: { maxMembers: 250, maxCommunities: 10, maxDoors: 50, aiMonthly: 2000 },
    features: { customBranding: true, slackBot: true, peeringExchange: true, impactReport: true, gdprTools: true, hybridRerank: true },
  },
  enterprise: {
    id: 'enterprise', name: 'Fund & Enterprise', priceMonthlyUsd: 1499,
    limits: { maxMembers: 5000, maxCommunities: 100, maxDoors: 500, aiMonthly: 25000 },
    features: { customBranding: true, slackBot: true, peeringExchange: true, impactReport: true, gdprTools: true, hybridRerank: true },
  },
};

function resolvePlan(billingState, billingEnabled = process.env.BILLING_ENABLED === '1') {
  if (!billingEnabled && (!billingState || !billingState.plan)) return PLANS.self_hosted;
  const id = (billingState && billingState.status !== 'canceled' && PLANS[billingState.plan]) ? billingState.plan : 'free';
  return PLANS[id] || PLANS.free;
}

function checkPlanLimit(plan, metric, current) {
  const p = typeof plan === 'string' ? (PLANS[plan] || PLANS.free) : (plan || PLANS.self_hosted);
  if (metric in p.features) {
    const ok = !!p.features[metric];
    return { ok, feature: metric, plan: p.id, upgradeTo: ok ? null : (metric === 'customBranding' || metric === 'slackBot' ? 'community' : 'pro') };
  }
  const limit = p.limits[metric];
  if (limit === undefined || limit === Infinity) return { ok: true, limit: null, current, plan: p.id, upgradeTo: null };
  const ok = Number(current || 0) < limit;
  const order = ['free', 'pro', 'community', 'enterprise'];
  const next = order[Math.min(order.length - 1, order.indexOf(p.id) + 1)] || 'enterprise';
  return { ok, limit, current: Number(current || 0), plan: p.id, upgradeTo: ok ? null : next };
}

// Verificación HMAC-SHA256 de webhooks de Stripe (header "t=...,v1=...")
function verifyStripeSignature(secret, header, rawBody, nowSec = Math.floor(Date.now() / 1000)) {
  try {
    const sec = String(secret || ''), hdr = String(header || '');
    if (!sec || !hdr) return false;
    const parts = Object.fromEntries(hdr.split(',').map((kv) => kv.trim().split('=')));
    const ts = Number(parts.t);
    const sigs = hdr.split(',').map((kv) => kv.trim()).filter((kv) => kv.startsWith('v1=')).map((kv) => kv.slice(3));
    if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > 300 || !sigs.length) return false;
    const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
    const expected = crypto.createHmac('sha256', sec).update(`${parts.t}.${body}`).digest('hex');
    const expBuf = Buffer.from(expected, 'utf8');
    return sigs.some((s) => {
      if (!/^[0-9a-f]{64}$/i.test(s)) return false;
      const b = Buffer.from(s.toLowerCase(), 'utf8');
      return b.length === expBuf.length && crypto.timingSafeEqual(b, expBuf);
    });
  } catch (_) { return false; }
}

function applyStripeEvent(currentState, event) {
  const st = { ...(currentState || {}) };
  if (!event || !event.type || !event.data || !event.data.object) return st;
  const obj = event.data.object;
  if (event.type === 'checkout.session.completed') {
    const plan = (obj.metadata && PLANS[obj.metadata.plan]) ? obj.metadata.plan : (st.plan || 'community');
    return { ...st, plan, status: 'active', customerId: obj.customer || st.customerId || '', subscriptionId: obj.subscription || st.subscriptionId || '', updatedAt: new Date().toISOString() };
  }
  if (event.type === 'customer.subscription.updated') {
    const plan = (obj.metadata && PLANS[obj.metadata.plan]) ? obj.metadata.plan : (st.plan || 'community');
    const active = ['active', 'trialing'].includes(obj.status);
    return { ...st, plan: active ? plan : 'free', status: String(obj.status || 'active'), customerId: obj.customer || st.customerId || '', subscriptionId: obj.id || st.subscriptionId || '', currentPeriodEnd: obj.current_period_end ? new Date(obj.current_period_end * 1000).toISOString() : st.currentPeriodEnd || null, updatedAt: new Date().toISOString() };
  }
  if (event.type === 'customer.subscription.deleted') {
    return { ...st, plan: 'free', status: 'canceled', updatedAt: new Date().toISOString() };
  }
  return st;
}

// ---------- 2. Custom Community Branding ----------
const DEFAULT_BRAND = { name: 'Red', tagline: '', accent: '#B5651D', logoUrl: '', hidePoweredBy: false };

function normalizeBrand(input) {
  const b = input || {};
  const name = String(b.name || 'Red').trim().slice(0, 80) || 'Red';
  const tagline = String(b.tagline || '').trim().slice(0, 160);
  const rawAcc = String(b.accent || DEFAULT_BRAND.accent).trim();
  const accent = /^#[0-9a-fA-F]{6}$/.test(rawAcc) ? rawAcc.toUpperCase() : DEFAULT_BRAND.accent;
  const rawLogo = String(b.logoUrl || '').trim().slice(0, 300);
  const logoUrl = (/^https:\/\/[^\s"'<>]+$/i.test(rawLogo) || /^\/[a-zA-Z0-9._/-]+$/.test(rawLogo)) ? rawLogo : '';
  return { name, tagline, accent, logoUrl, hidePoweredBy: !!b.hidePoweredBy };
}

// ---------- 3. Organizer Privacy-Preserving Impact Report ----------
function buildImpactReport({ pulse, users = [], retention = null, communityName = 'Red', peeringCount = 0, generatedAt = new Date().toISOString() }) {
  const activeUsers = users.filter((u) => u && u.status === 'active');
  const communityMembers = activeUsers.filter((u) => u.community);
  const totalMembers = Math.max(activeUsers.length, communityMembers.length);
  const p = pulse || { weeks: [], weekFruit: 0, medianHours: null, onTimeRate: null, pathRate: null, joinRate: null, asks30: 0, intros30: 0, fruit30: 0 };
  const weeks = Array.isArray(p.weeks) ? p.weeks : [];
  const totalFruit9w = weeks.reduce((s, w) => s + (+w.fruit || 0), 0);
  const prev4 = weeks.slice(-8, -4).reduce((s, w) => s + (+w.fruit || 0), 0);
  const last4 = weeks.slice(-4).reduce((s, w) => s + (+w.fruit || 0), 0);
  const trendPct = prev4 > 0 ? Math.round(((last4 - prev4) / prev4) * 100) : (last4 > 0 ? 100 : 0);

  // Calificación simple de salud de la comunidad basada en métricas agregadas
  let score = 0;
  if (p.pathRate != null) score += p.pathRate >= 0.6 ? 30 : p.pathRate >= 0.35 ? 20 : 10;
  if (p.onTimeRate != null) score += p.onTimeRate >= 0.75 ? 25 : p.onTimeRate >= 0.5 ? 15 : 5;
  if (p.medianHours != null) score += p.medianHours <= 24 ? 25 : p.medianHours <= 48 ? 18 : 8;
  if (last4 > 0) score += Math.min(20, last4 * 4);
  const grade = score >= 80 ? 'A' : score >= 60 ? 'B' : score >= 40 ? 'C' : 'D';

  return {
    privacyNotice: 'Aggregate counts only. Zero personal names, contacts, or search topics included.',
    communityName: String(communityName || 'Red'),
    generatedAt,
    health: { grade, score },
    members: {
      totalActive: totalMembers,
      communityCohort: communityMembers.length,
      weeklyActive: retention ? (+retention.wau || 0) : null,
      monthlyActive: retention ? (+retention.mau || 0) : null,
      week1RetentionRate: retention && retention.w1Rate != null ? retention.w1Rate : null,
      week4RetentionRate: retention && retention.w4Rate != null ? retention.w4Rate : null,
    },
    intros: {
      fruitfulThisWeek: +p.weekFruit || 0,
      fruitfulLast9Weeks: totalFruit9w,
      trend4wPct: trendPct,
      asks30d: +p.asks30 || 0,
      intros30d: +p.intros30 || 0,
      fruitful30d: +p.fruit30 || 0,
      medianHoursToIntro: p.medianHours != null ? Math.round(p.medianHours * 10) / 10 : null,
      onTimeDecisionRate: p.onTimeRate != null ? Math.round(p.onTimeRate * 100) : null,
      pathHitRate: p.pathRate != null ? Math.round(p.pathRate * 100) : null,
      viralJoinRate: p.joinRate != null ? Math.round(p.joinRate * 100) : null,
    },
    federation: { linkedCommunities: +peeringCount || 0 },
    weeklySeries: weeks.map((w) => ({ week: w.week || w.label || '', fruit: +w.fruit || 0 })),
  };
}

const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function renderImpactReportHtml(report, brand = DEFAULT_BRAND) {
  const b = normalizeBrand(brand);
  const r = report;
  const maxW = Math.max(1, ...r.weeklySeries.map((x) => x.fruit));
  const bars = r.weeklySeries.map((w, idx) => {
    const h = Math.max(4, Math.round((w.fruit / maxW) * 90));
    const x = idx * 44 + 12;
    return `<g><rect x="${x}" y="${100 - h}" width="28" height="${h}" rx="5" fill="${escHtml(b.accent)}"/><text x="${x + 14}" y="${95 - h}" text-anchor="middle" font-size="11" fill="#555">${w.fruit}</text><text x="${x + 14}" y="116" text-anchor="middle" font-size="10" fill="#777">${escHtml(String(w.week).slice(-5))}</text></g>`;
  }).join('');
  const pct = (v) => (v == null ? '—' : v + '%');
  const hrs = (v) => (v == null ? '—' : v + 'h');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(r.communityName)} — Warm Intro Impact Report</title>
<style>:root{--acc:${escHtml(b.accent)}}body{font:15px/1.55 system-ui,-apple-system,sans-serif;max-width:860px;margin:0 auto;padding:36px 20px;color:#181a1f;background:#faf9f6}
header{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid var(--acc);padding-bottom:16px;margin-bottom:24px}
h1{margin:0;font-size:26px} .sub{color:#5c6370;font-size:13px}
.badge{background:var(--acc);color:#fff;font-weight:700;border-radius:10px;padding:8px 16px;font-size:20px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:18px 0}
.card{background:#fff;border:1px solid #e2dfd7;border-radius:12px;padding:16px}.card .k{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#5c6370}.card .v{font-size:28px;font-weight:700;margin-top:4px}
.panel{background:#fff;border:1px solid #e2dfd7;border-radius:12px;padding:18px;margin-top:16px}
footer{margin-top:28px;font-size:12px;color:#6c727f;display:flex;justify-content:space-between}
@media print{body{background:#fff;padding:0}.card,.panel{break-inside:avoid}}</style></head><body>
<header><div>${b.logoUrl ? `<img src="${escHtml(b.logoUrl)}" alt="" style="height:28px;margin-bottom:6px;display:block">` : ''}<h1>${escHtml(r.communityName)} · Impact Report</h1><div class="sub">Generated ${escHtml(r.generatedAt.slice(0, 10))} · ${escHtml(r.privacyNotice)}</div></div><div class="badge">Grade ${escHtml(r.health.grade)}</div></header>
<div class="grid">
  <div class="card"><div class="k">Active Members</div><div class="v">${r.members.totalActive}</div></div>
  <div class="card"><div class="k">Fruitful Intros (9w)</div><div class="v">${r.intros.fruitfulLast9Weeks}</div></div>
  <div class="card"><div class="k">Median Time to Intro</div><div class="v">${hrs(r.intros.medianHoursToIntro)}</div></div>
  <div class="card"><div class="k">Path Hit Rate</div><div class="v">${pct(r.intros.pathHitRate)}</div></div>
  <div class="card"><div class="k">On-Time Decisions</div><div class="v">${pct(r.intros.onTimeDecisionRate)}</div></div>
  <div class="card"><div class="k">Viral Join Rate</div><div class="v">${pct(r.intros.viralJoinRate)}</div></div>
</div>
<div class="panel"><h2 style="margin:0 0 10px;font-size:16px">Weekly Fruitful Introductions (4w trend: ${r.intros.trend4wPct >= 0 ? '+' : ''}${r.intros.trend4wPct}%)</h2>
<svg width="100%" viewBox="0 0 ${Math.max(320, r.weeklySeries.length * 44 + 24)} 126" role="img" aria-label="Weekly fruitful introductions">${bars}</svg></div>
<footer><span>${escHtml(r.privacyNotice)}</span>${b.hidePoweredBy ? '' : `<span>Powered by ${escHtml(b.name)} · Warm Path Protocol</span>`}</footer>
</body></html>`;
}

// ---------- 4. Hybrid Semantic + Deterministic Reranker (Holder-Private) ----------
// Clústeres conceptuales bilingües (ES/EN) para descubrir afinidad semántica sin enviar datos a terceros
const CONCEPT_CLUSTERS = {
  fundraising: ['fundraising', 'vc', 'venture', 'angel', 'seed', 'series', 'investor', 'inversor', 'inversion', 'capital', 'pitch', 'deck', 'term', 'sheet', 'ronda', 'equity', 'fondo'],
  fintech: ['fintech', 'payments', 'pagos', 'banking', 'banca', 'banco', 'crypto', 'stablecoin', 'defi', 'lending', 'credito', 'treasury', 'tesoreria', 'psp', 'compliance', 'aml', 'kyc'],
  legal: ['legal', 'lawyer', 'abogado', 'abogada', 'abogacia', 'counsel', 'attorney', 'societario', 'corporate', 'tax', 'impuestos', 'fiscal', 'tributario', 'contract', 'contratos', 'ip', 'patentes', 'ma', 'litigio'],
  engineering: ['engineer', 'engineering', 'cto', 'developer', 'desarrollador', 'software', 'backend', 'frontend', 'fullstack', 'infra', 'devops', 'cloud', 'architecture', 'arquitectura', 'ai', 'ml', 'llm', 'data', 'security', 'ciberseguridad'],
  product_design: ['product', 'producto', 'pm', 'ux', 'ui', 'design', 'diseno', 'branding', 'marca', 'figma', 'research', 'prototipo'],
  growth_sales: ['growth', 'sales', 'ventas', 'b2b', 'gtm', 'marketing', 'seo', 'sem', 'performance', 'partnerships', 'alianzas', 'bd', 'revenue', 'cro', 'enterprise', 'comercial'],
  operations_expansion: ['operations', 'operaciones', 'coo', 'expansion', 'country', 'manager', 'latam', 'mexico', 'cdmx', 'brasil', 'colombia', 'argentina', 'madrid', 'espana', 'spain', 'us', 'softlanding', 'logistics', 'logistica', 'supply'],
  talent_hr: ['recruiter', 'recruiting', 'talent', 'talento', 'hr', 'rrhh', 'people', 'hiring', 'headhunter', 'executive', 'search', 'coaching', 'cultura'],
  finance_accounting: ['cfo', 'finance', 'finanzas', 'contador', 'contadora', 'contabilidad', 'accounting', 'audit', 'auditoria', 'controller', 'fp', 'valuation', 'valuacion', 'm&a'],
  health_bio: ['health', 'salud', 'healthtech', 'biotech', 'pharma', 'farma', 'medicina', 'medico', 'clinica', 'hospital', 'diagnostics'],
};

const normWord = (w) => String(w || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
const wordSet = (text) => new Set(String(text || '').split(/[^a-zA-Z0-9áéíóúñÁÉÍÓÚÑ]+/).map(normWord).filter((w) => w.length >= 2));

function clustersOf(text) {
  const ws = wordSet(text);
  const hits = new Map();
  for (const [cluster, terms] of Object.entries(CONCEPT_CLUSTERS)) {
    const matched = terms.filter((t) => ws.has(t));
    if (matched.length) hits.set(cluster, matched);
  }
  return hits;
}

function contactText(c) {
  const rubros = (c.rubros || []).map((r) => `${r.name || ''} ${r.role || ''}`).join(' ');
  return [c.company, c.role, rubros, c.canHelp, c.interests, c.city, c.country].filter(Boolean).join(' ');
}

function hybridScoreCandidate(need, contact, opts = {}) {
  const needToks = core.tokens(need || '');
  const text = contactText(contact);
  const candToks = core.tokens(text);
  const exactHits = core.overlap(needToks, candToks);
  const needClusters = clustersOf(need);
  const candClusters = clustersOf(text);
  const sharedClusters = [];
  for (const [cl] of needClusters) if (candClusters.has(cl)) sharedClusters.push(cl);

  const exactScore = exactHits.length * 3.0;
  const semanticBoost = sharedClusters.length * 2.2;
  const closenessBoost = Math.max(0, Number(contact.closeness || 0)) * 0.45;
  const placeText = normWord(`${contact.city || ''} ${contact.country || ''}`);
  const needWords = wordSet(need);
  const placeHit = placeText && [...needWords].some((w) => w.length >= 3 && placeText.includes(w));
  const placeBoost = placeHit ? 1.5 : 0;
  const freshnessBoost = opts.recentDays != null ? (opts.recentDays <= 60 ? 1.2 : opts.recentDays <= 180 ? 0.6 : 0) : 0;
  const totalScore = Math.round((exactScore + semanticBoost + closenessBoost + placeBoost + freshnessBoost) * 100) / 100;

  const reasons = [];
  if (exactHits.length) reasons.push(`exact: ${exactHits.slice(0, 3).join(', ')}`);
  if (sharedClusters.length) reasons.push(`domain: ${sharedClusters.join(', ')}`);
  if (placeHit) reasons.push(`location: ${contact.city || contact.country}`);

  return { id: contact.id, totalScore, exactScore, semanticBoost, sharedClusters, exactHits, reasons };
}

async function hybridRerank(need, contacts, opts = {}) {
  const eligible = (contacts || []).filter((c) => c && !c.deletedAt && !c.private && !c.noOffer);
  const scored = eligible.map((c) => ({ contact: c, ...hybridScoreCandidate(need, c, opts) }))
    .filter((x) => x.exactScore > 0 || x.semanticBoost > 0)
    .sort((a, b) => b.totalScore - a.totalScore)
    .slice(0, opts.limit || 20);

  if (opts.useAi && typeof opts.claudeRerank === 'function' && scored.length > 1) {
    try {
      const aiRanks = await opts.claudeRerank(need, scored.slice(0, 15));
      if (Array.isArray(aiRanks) && aiRanks.length) {
        const byId = new Map(aiRanks.map((r, i) => [Number(r.id), { rank: i, why: String(r.why || '').slice(0, 160) }]));
        scored.forEach((s) => {
          const hit = byId.get(Number(s.id));
          if (hit) {
            s.aiWhy = hit.why;
            s.totalScore = Math.round((s.totalScore + Math.max(0.5, 5 - hit.rank * 0.35)) * 100) / 100;
          }
        });
        scored.sort((a, b) => b.totalScore - a.totalScore);
      }
    } catch (_) { /* fallback silencioso al ranking determinístico híbrido */ }
  }
  return scored.map(({ contact, ...rest }) => ({ ...rest, name: contact.name, company: contact.company || '', city: contact.city || '', closeness: contact.closeness || 0 }));
}

// ---------- 5. Smart Contact Enrichment Pipeline ----------
function parseEmailSignature(text) {
  const raw = String(text || '');
  const out = {};
  const li = raw.match(/https?:\/\/(?:www\.)?linkedin\.com\/in\/[a-zA-Z0-9_-]+/i);
  if (li) out.linkedin = li[0];
  const phone = raw.match(/(?:\+\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)\d{3,4}[\s.-]?\d{4}/);
  if (phone && phone[0].replace(/\D/g, '').length >= 8) out.phone = phone[0].trim();
  const clean = raw.replace(/https?:\/\/\S+/gi, ' ');
  const roleAt = clean.match(/\b((?:Co-)?Founder|CEO|CTO|CFO|COO|CMO|CPO|VP(?:\s+of\s+[A-Za-z &]+)?|Head\s+of\s+[A-Za-z &]+|Director(?:\s+of\s+[A-Za-z &]+)?|Partner|Managing\s+Partner|General\s+Counsel|Principal|Advisor)\s*(?:@|at|en|,)\s*([A-Z][A-Za-z0-9&.\- ]{1,40})/);
  if (roleAt) { out.role = roleAt[1].trim(); out.company = roleAt[2].trim().replace(/[.,;]+$/, ''); }
  return out;
}

function inferTopicsFromMeetings(interactions) {
  const counts = new Map();
  for (const it of (interactions || [])) {
    const cls = clustersOf(`${it.summary || ''} ${it.notes || ''}`);
    for (const [k] of cls) counts.set(k, (counts.get(k) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k);
}

function buildEnrichmentPlan(contacts, interactions = [], inbox = [], limit = 15) {
  const byContact = new Map();
  for (const it of (interactions || [])) {
    for (const cid of (it.contactIds || [])) {
      if (!byContact.has(cid)) byContact.set(cid, []);
      byContact.get(cid).push(it);
    }
  }
  const proposals = [];
  for (const c of (contacts || [])) {
    if (!c || c.deletedAt || c.private) continue;
    const isSparse = !String(c.canHelp || '').trim() || !(c.rubros && c.rubros.length);
    const its = byContact.get(c.id) || [];
    const sigSource = [c.notes || '', ...its.map((x) => x.summary || '')].join('\n');
    const sig = parseEmailSignature(sigSource);
    const meetingTopics = inferTopicsFromMeetings(its);
    const suggestions = {};
    if (!c.company && sig.company) suggestions.company = sig.company;
    if (!c.role && sig.role) suggestions.role = sig.role;
    if (sig.linkedin && !(c.methods || []).some((m) => m.type === 'linkedin')) suggestions.linkedin = sig.linkedin;
    if (sig.phone && !(c.methods || []).some((m) => m.type === 'phone' || m.type === 'whatsapp')) suggestions.phone = sig.phone;
    if (!String(c.canHelp || '').trim() && meetingTopics.length) suggestions.inferredTopics = meetingTopics;

    const hasSuggestions = Object.keys(suggestions).length > 0;
    if (!isSparse && !hasSuggestions) continue;
    const priority = (Number(c.closeness || 0) * 10) + Math.min(20, its.length * 3) + (hasSuggestions ? 8 : 0);
    proposals.push({
      contactId: c.id, name: c.name, closeness: c.closeness || 0, interactionsCount: its.length,
      sparse: isSparse, suggestions, needsSelfClaim: isSparse && !hasSuggestions, priority,
    });
  }
  proposals.sort((a, b) => b.priority - a.priority);
  return {
    totalSparse: proposals.filter((p) => p.sparse).length,
    autoEnrichable: proposals.filter((p) => Object.keys(p.suggestions).length > 0).length,
    proposals: proposals.slice(0, limit),
  };
}

// ---------- 6. Reversible Intro Card / Handoff Dossier ----------
function safeContactActions(contact) {
  const actions = [];
  const methods = Array.isArray(contact.methods) ? contact.methods : [];
  for (const m of methods) {
    const val = String(m.value || '').trim();
    if (!val) continue;
    if (m.type === 'email' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) actions.push({ type: 'email', label: val, href: 'mailto:' + encodeURIComponent(val) });
    else if (m.type === 'whatsapp') { const d = val.replace(/\D/g, ''); if (d.length >= 7) actions.push({ type: 'whatsapp', label: val, href: 'https://wa.me/' + d }); }
    else if (m.type === 'phone') { const d = val.replace(/[^\d+]/g, ''); if (d.length >= 7) actions.push({ type: 'phone', label: val, href: 'tel:' + d }); }
    else if (m.type === 'linkedin') { const href = /^https?:\/\//i.test(val) ? val : 'https://linkedin.com/in/' + encodeURIComponent(val.replace(/^@/, '')); actions.push({ type: 'linkedin', label: 'LinkedIn', href }); }
    else if (m.type === 'web' && /^https?:\/\//i.test(val)) actions.push({ type: 'web', label: val, href: val });
  }
  // Si el contacto tiene canal preferido, lo ponemos primero
  const pref = String(contact.prefer || '').toLowerCase();
  if (pref) actions.sort((x, y) => (pref.includes(y.type) ? 1 : 0) - (pref.includes(x.type) ? 1 : 0));
  return actions;
}

function buildIntroCard({ intro, me, other, fromName, origin = '', token = '' }) {
  const consented = intro && (intro.status === 'hecha' || (intro.aOk === true && intro.bOk === true));
  if (!consented) return null; // Invariante I3: nunca revelar datos de contacto antes del doble opt-in
  const r0 = (other.rubros || [])[0];
  return {
    ready: true,
    introducedBy: String(fromName || ''),
    date: intro.date || new Date().toISOString().slice(0, 10),
    why: String(intro.reason || ''),
    person: {
      name: other.name,
      what: r0 ? [r0.role, r0.name].filter(Boolean).join(' · ') : (other.company || ''),
      company: other.company || '',
      place: core.placeOf ? core.placeOf(other) : [other.city, other.country].filter(Boolean).join(', '),
      canHelp: other.canHelp || '',
      seeks: other.seeks || '',
      prefer: other.prefer || '',
      actions: safeContactActions(other),
    },
    forYou: me ? String(me.name || '').split(/\s+/)[0] : '',
    feedbackUrl: origin && token ? `${origin}/si/${encodeURIComponent(token)}` : '',
  };
}

// ---------- 7. Opt-In Community Peering Directory ----------
const SIZE_TIERS = new Set(['<25', '25-100', '100-500', '500+']);

function normalizePeeringListing(input, defaultOrigin = '') {
  const d = input || {};
  const name = String(d.name || '').trim().slice(0, 80);
  if (!name) throw Object.assign(new Error('Falta el nombre de la comunidad'), { status: 400 });
  const description = String(d.description || '').trim().slice(0, 280);
  const topics = [...new Set((Array.isArray(d.topics) ? d.topics : String(d.topics || '').split(',')).map((t) => String(t || '').trim().slice(0, 40)).filter(Boolean))].slice(0, 10);
  const region = String(d.region || '').trim().slice(0, 60);
  const sizeTier = SIZE_TIERS.has(d.sizeTier) ? d.sizeTier : '25-100';
  const rawOrigin = String(d.origin || defaultOrigin || '').trim().replace(/\/+$/, '');
  const origin = /^https:\/\/[^\s"'<>]+$/i.test(rawOrigin) ? rawOrigin : '';
  return { name, description, topics, region, sizeTier, origin, accepting: d.accepting !== false, updatedAt: new Date().toISOString() };
}

// ---------- 8. GDPR / Privacy Search & Erasure Helpers ----------
const normEmail = (e) => String(e || '').trim().toLowerCase();
const phoneTail = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; };

function matchPiiContact(contact, { email = '', phone = '' }) {
  if (!contact) return false;
  const targetEmail = normEmail(email);
  const targetTail = phoneTail(phone);
  if (!targetEmail && !targetTail) return false;
  if (targetEmail && core.emailsOf(contact).some((e) => normEmail(e) === targetEmail)) return true;
  if (targetTail) {
    const phones = [contact.phone, contact.whatsapp, ...(contact.methods || []).filter((m) => m.type === 'phone' || m.type === 'whatsapp').map((m) => m.value)].filter(Boolean);
    if (phones.some((p) => phoneTail(p) === targetTail)) return true;
  }
  return false;
}

function scrubbedContactData(data, at = new Date().toISOString()) {
  return {
    ...data,
    name: '[erased]', company: '', role: '', canHelp: '', seeks: '', interests: '', notes: '',
    prefer: '', city: '', country: '', birthday: '', phone: '', email: '', whatsapp: '',
    methods: [], tags: [], rubros: [], noOffer: true, deletedAt: at, erasedAt: at,
  };
}

// ---------- Motor Express ----------
module.exports = function makePlatform(d) {
  const { app, gq, runAs, pool, loadAll, insert, getSetting, setSetting, adminSetting, isAdmin, uidNow, allUsers, origin, agents, optinByToken, claudeRerank, tenantIds } = d;
  const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });

  // ----- Branding (brandHandler se monta antes de auth en server.js) -----
  const brandHandler = async (req, res, next) => {
    try {
      const saved = await adminSetting('brand');
      res.set('cache-control', 'public, max-age=60').json(normalizeBrand(saved));
    } catch (e) { next(e); }
  };
  app.get('/api/admin/brand', async (req, res, next) => {
    try {
      if (!isAdmin()) throw fail('Solo quien administra puede verlo', 403);
      const billing = await adminSetting('billing');
      const plan = resolvePlan(billing);
      res.json({ brand: normalizeBrand(await adminSetting('brand')), allowed: !!plan.features.customBranding, plan: plan.id });
    } catch (e) { next(e); }
  });
  app.put('/api/admin/brand', async (req, res, next) => {
    try {
      if (!isAdmin()) throw fail('Solo quien administra puede cambiarlo', 403);
      const plan = resolvePlan(await adminSetting('billing'));
      const check = checkPlanLimit(plan, 'customBranding');
      if (!check.ok) throw fail(`Tu plan (${plan.name}) no incluye marca propia. Pasá al plan ${check.upgradeTo}.`, 402);
      const brand = normalizeBrand(req.body);
      await runAs(0, () => setSetting('brand', brand));
      res.json({ ok: true, brand });
    } catch (e) { next(e); }
  });

  // ----- Organizer Impact Report -----
  async function computeImpact() {
    const [users, proState, brand, peering] = await Promise.all([
      allUsers(),
      agents && agents.stateFor ? runAs(0, () => agents.stateFor(0)).catch(() => null) : Promise.resolve(null),
      adminSetting('brand'),
      adminSetting('peering_requests'),
    ]);
    const pulse = proState && proState.pulse ? proState.pulse : null;
    const linked = Array.isArray(peering) ? peering.filter((x) => x.status === 'approved').length : 0;
    const communityName = (brand && brand.name) || 'Red';
    return { report: buildImpactReport({ pulse, users, communityName, peeringCount: linked }), brand: normalizeBrand(brand) };
  }
  app.get('/api/admin/impact-report', async (req, res, next) => {
    try {
      if (!isAdmin()) throw fail('Solo quien administra puede verlo', 403);
      const { report } = await computeImpact();
      res.json(report);
    } catch (e) { next(e); }
  });
  app.get('/api/admin/impact-report.html', async (req, res, next) => {
    try {
      if (!isAdmin()) throw fail('Solo quien administra puede verlo', 403);
      const { report, brand } = await computeImpact();
      res.set('content-type', 'text/html; charset=utf-8').send(renderImpactReportHtml(report, brand));
    } catch (e) { next(e); }
  });

  // ----- Hybrid Semantic Reranker (Holder-Private) -----
  app.post('/api/pro/rerank', async (req, res, next) => {
    try {
      const need = String((req.body && req.body.need) || '').trim();
      if (need.length < 4 || need.length > 300) throw fail('Contá en 4 a 300 caracteres a quién buscás');
      const { contact } = await loadAll();
      const useAi = !!(req.body && req.body.useAi);
      const results = await hybridRerank(need, contact, { limit: Math.min(30, +(req.body && req.body.limit) || 15), useAi, claudeRerank });
      res.json({ need, count: results.length, localOnly: true, results });
    } catch (e) { next(e); }
  });

  // ----- Smart Contact Enrichment -----
  app.post('/api/enrichment/scan', async (req, res, next) => {
    try {
      const { contact, interaction, inbox } = await loadAll();
      const plan = buildEnrichmentPlan(contact, interaction, inbox, Math.min(50, +(req.body && req.body.limit) || 15));
      res.json(plan);
    } catch (e) { next(e); }
  });
  app.post('/api/enrichment/apply', async (req, res, next) => {
    try {
      const updates = Array.isArray(req.body && req.body.updates) ? req.body.updates.slice(0, 50) : [];
      let applied = 0;
      for (const u of updates) {
        const id = Number(u && u.contactId);
        if (!Number.isInteger(id) || id <= 0) continue;
        const row = (await pool.query(`SELECT id, data FROM items WHERE kind='contact' AND id=$1 AND NOT (data ? 'deletedAt')`, [id])).rows[0];
        if (!row) continue;
        const cur = row.data || {};
        const patch = {};
        if (u.company && !cur.company) patch.company = String(u.company).trim().slice(0, 120);
        if (u.role && !cur.role) patch.role = String(u.role).trim().slice(0, 120);
        if (u.canHelp && !cur.canHelp) patch.canHelp = String(u.canHelp).trim().slice(0, 300);
        const methods = Array.isArray(cur.methods) ? [...cur.methods] : [];
        if (u.linkedin && !methods.some((m) => m.type === 'linkedin')) { methods.push({ type: 'linkedin', value: String(u.linkedin).trim().slice(0, 200) }); patch.methods = methods; }
        if (u.phone && !methods.some((m) => m.type === 'phone' || m.type === 'whatsapp')) { methods.push({ type: 'phone', value: String(u.phone).trim().slice(0, 60) }); patch.methods = methods; }
        if (Object.keys(patch).length) {
          await pool.query(`UPDATE items SET data = data || $2::jsonb, updated_at=now() WHERE id=$1`, [id, patch]);
          applied++;
        }
      }
      res.json({ ok: true, applied });
    } catch (e) { next(e); }
  });

  // ----- Reversible Intro Handoff Card -----
  const introCardHandler = async (req, res, next) => {
    try {
      const o = await optinByToken(req.params.token);
      if (!o) return res.status(404).json({ error: 'Link no encontrado' });
      const otherId = o.side === 'a' ? o.d.b : o.d.a;
      const myId = o.side === 'a' ? o.d.a : o.d.b;
      const rows = (await pool.query(`SELECT id, data FROM items WHERE kind='contact' AND id = ANY($1::int[])`, [[myId, otherId]])).rows;
      const byId = new Map(rows.map((r) => [r.id, { id: r.id, ...r.data }]));
      const fromName = (await getSetting('myName')) || '';
      const card = buildIntroCard({ intro: o.d, me: byId.get(myId), other: byId.get(otherId), fromName, origin: origin(req), token: req.params.token });
      if (!card) return res.status(409).json({ error: 'La tarjeta se habilita recién cuando ambas personas aceptan la presentación.' });
      res.json(card);
    } catch (e) { next(e); }
  };

  // ----- Opt-In Community Peering Directory -----
  app.get('/api/peering/directory', async (req, res, next) => {
    try {
      const listing = await adminSetting('peering_listing');
      const requests = (await adminSetting('peering_requests')) || [];
      res.json({ own: listing || null, requests: isAdmin() ? requests : requests.filter((r) => r.status === 'approved').map((r) => ({ id: r.id, name: r.name, region: r.region, topics: r.topics, status: r.status })) });
    } catch (e) { next(e); }
  });
  app.put('/api/peering/listing', async (req, res, next) => {
    try {
      if (!isAdmin()) throw fail('Solo quien administra puede publicar la comunidad', 403);
      const plan = resolvePlan(await adminSetting('billing'));
      const check = checkPlanLimit(plan, 'peeringExchange');
      if (!check.ok) throw fail(`Tu plan (${plan.name}) no incluye directorio de peering.`, 402);
      const listing = normalizePeeringListing(req.body, origin(req));
      await runAs(0, () => setSetting('peering_listing', listing));
      res.json({ ok: true, listing });
    } catch (e) { next(e); }
  });
  app.delete('/api/peering/listing', async (req, res, next) => {
    try {
      if (!isAdmin()) throw fail('Solo quien administra puede hacerlo', 403);
      await runAs(0, () => setSetting('peering_listing', null));
      res.json({ ok: true });
    } catch (e) { next(e); }
  });
  app.post('/api/peering/requests', async (req, res, next) => {
    try {
      if (!isAdmin()) throw fail('Solo quien administra puede proponer un enlace', 403);
      const listing = normalizePeeringListing(req.body);
      const list = ((await adminSetting('peering_requests')) || []).slice(-99);
      const entry = { id: crypto.randomBytes(6).toString('hex'), ...listing, status: 'pending', createdAt: new Date().toISOString() };
      list.push(entry);
      await runAs(0, () => setSetting('peering_requests', list));
      res.status(201).json(entry);
    } catch (e) { next(e); }
  });
  app.post('/api/peering/requests/:id/decide', async (req, res, next) => {
    try {
      if (!isAdmin()) throw fail('Solo quien administra puede decidirlo', 403);
      const decision = req.body && req.body.decision;
      if (!['approved', 'rejected'].includes(decision)) throw fail('Decisión inválida');
      const list = (await adminSetting('peering_requests')) || [];
      const item = list.find((x) => x.id === req.params.id);
      if (!item) throw fail('Solicitud no encontrada', 404);
      item.status = decision;
      item.decidedAt = new Date().toISOString();
      await runAs(0, () => setSetting('peering_requests', list));
      res.json({ ok: true, request: item });
    } catch (e) { next(e); }
  });

  // ----- SaaS Plans & Stripe Billing -----
  app.get('/api/billing/plans', (req, res) => {
    res.json({ billingEnabled: process.env.BILLING_ENABLED === '1', plans: Object.values(PLANS).filter((p) => p.id !== 'self_hosted') });
  });
  app.get('/api/billing/status', async (req, res, next) => {
    try {
      if (!isAdmin()) throw fail('Solo quien administra puede ver el plan', 403);
      const billing = (await adminSetting('billing')) || {};
      const plan = resolvePlan(billing);
      const users = await allUsers();
      const activeMembers = users.filter((u) => u.status === 'active').length;
      res.json({ billingEnabled: process.env.BILLING_ENABLED === '1', plan, subscription: { status: billing.status || (plan.id === 'self_hosted' ? 'self_hosted' : 'free'), currentPeriodEnd: billing.currentPeriodEnd || null }, usage: { activeMembers, limitMembers: plan.limits.maxMembers === Infinity ? null : plan.limits.maxMembers } });
    } catch (e) { next(e); }
  });
  app.post('/api/billing/checkout', async (req, res, next) => {
    try {
      if (!isAdmin()) throw fail('Solo quien administra puede gestionar la suscripción', 403);
      const planId = String((req.body && req.body.plan) || '');
      if (!PLANS[planId] || ['self_hosted', 'free'].includes(planId)) throw fail('Plan inválido');
      const key = process.env.STRIPE_SECRET_KEY || '';
      const priceId = process.env['STRIPE_PRICE_' + planId.toUpperCase()] || '';
      if (!key || !priceId) throw fail('Stripe no está configurado en este servidor (faltan STRIPE_SECRET_KEY o STRIPE_PRICE_*)', 503);
      const body = new URLSearchParams({
        mode: 'subscription',
        'line_items[0][price]': priceId, 'line_items[0][quantity]': '1',
        success_url: origin(req) + '/#/ajustes?billing=ok',
        cancel_url: origin(req) + '/#/ajustes?billing=cancel',
        'metadata[plan]': planId, 'subscription_data[metadata][plan]': planId,
      });
      const r = await fetch('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
      const j = await r.json();
      if (!r.ok) throw fail(j.error ? j.error.message : 'Error de Stripe', 502);
      res.json({ url: j.url, id: j.id });
    } catch (e) { next(e); }
  });
  const stripeWebhookHandler = async (req, res) => {
    try {
      const secret = process.env.STRIPE_WEBHOOK_SECRET || '';
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
      if (!secret || !verifyStripeSignature(secret, req.get('stripe-signature'), raw)) return res.status(401).json({ error: 'invalid stripe signature' });
      let event; try { event = JSON.parse(raw.toString('utf8')); } catch (_) { return res.status(400).json({ error: 'bad json' }); }
      const cur = await adminSetting('billing');
      const nextState = applyStripeEvent(cur, event);
      await runAs(0, () => setSetting('billing', nextState));
      res.json({ received: true, plan: nextState.plan || 'free' });
    } catch (e) { console.error('stripe webhook', e.message); res.status(500).json({ error: 'webhook error' }); }
  };

  // ----- Automated GDPR / Privacy Access & Erasure Tool -----
  app.post('/api/admin/gdpr/search', async (req, res, next) => {
    try {
      if (!isAdmin()) throw fail('Solo quien administra puede usar esta herramienta', 403);
      const email = normEmail(req.body && req.body.email);
      const phone = String((req.body && req.body.phone) || '').trim();
      if (!email && !phoneTail(phone)) throw fail('Ingresá un email o un teléfono válido (al menos 10 dígitos)');
      const uids = await tenantIds();
      const matches = [];
      for (const uid of uids) {
        const rows = await runAs(uid, async () => (await pool.query(`SELECT id, data FROM items WHERE kind='contact'`)).rows);
        const hits = rows.filter((r) => matchPiiContact(r.data, { email, phone }));
        if (hits.length) matches.push({ tenant: uid, count: hits.length, contactIds: hits.map((h) => h.id) });
      }
      res.json({ schemasChecked: uids.length, schemasMatched: matches.length, totalContacts: matches.reduce((s, m) => s + m.count, 0), matches });
    } catch (e) { next(e); }
  });
  app.post('/api/admin/gdpr/erase', async (req, res, next) => {
    try {
      if (!isAdmin()) throw fail('Solo quien administra puede ejecutar un borrado', 403);
      if (String((req.body && req.body.confirm) || '') !== 'ERASE') throw fail('Confirmá enviando confirm: "ERASE"');
      const email = normEmail(req.body && req.body.email);
      const phone = String((req.body && req.body.phone) || '').trim();
      if (!email && !phoneTail(phone)) throw fail('Ingresá un email o un teléfono válido (al menos 10 dígitos)');
      const uids = await tenantIds();
      const at = new Date().toISOString();
      let schemasAffected = 0, contactsErased = 0;
      for (const uid of uids) {
        const count = await runAs(uid, async () => {
          const rows = (await pool.query(`SELECT id, data FROM items WHERE kind='contact'`)).rows;
          const hits = rows.filter((r) => matchPiiContact(r.data, { email, phone }));
          for (const h of hits) {
            await pool.query(`UPDATE items SET data = $2::jsonb, updated_at=now() WHERE id=$1`, [h.id, scrubbedContactData(h.data, at)]);
          }
          return hits.length;
        });
        if (count > 0) { schemasAffected++; contactsErased += count; }
      }
      if (agents && typeof agents.optoutAdd === 'function' && typeof agents.keysOfContact === 'function') {
        const methods = [email && { type: 'email', value: email }, phone && { type: 'phone', value: phone }].filter(Boolean);
        const keys = agents.keysOfContact({ methods });
        if (keys.length) await runAs(0, () => agents.optoutAdd(keys, 'gdpr'));
      }
      const keyHash = crypto.createHash('sha256').update(`${email}|${phoneTail(phone)}`).digest('hex').slice(0, 16);
      const log = ((await adminSetting('gdpr_audit')) || []).slice(-199);
      log.push({ at, action: 'gdpr_erase', keyHash, schemasAffected, contactsErased });
      await runAs(0, () => setSetting('gdpr_audit', log));
      res.json({ ok: true, at, schemasAffected, contactsErased, optOutRecorded: true });
    } catch (e) { next(e); }
  });
  app.get('/api/admin/gdpr/audit', async (req, res, next) => {
    try {
      if (!isAdmin()) throw fail('Solo quien administra puede ver la auditoría', 403);
      res.json({ entries: (await adminSetting('gdpr_audit')) || [] });
    } catch (e) { next(e); }
  });

  return { brandHandler, stripeWebhookHandler, introCardHandler, computeImpact };
};

Object.assign(module.exports, {
  PLANS, resolvePlan, checkPlanLimit, verifyStripeSignature, applyStripeEvent,
  DEFAULT_BRAND, normalizeBrand,
  buildImpactReport, renderImpactReportHtml,
  CONCEPT_CLUSTERS, clustersOf, hybridScoreCandidate, hybridRerank,
  parseEmailSignature, inferTopicsFromMeetings, buildEnrichmentPlan,
  safeContactActions, buildIntroCard,
  normalizePeeringListing,
  matchPiiContact, scrubbedContactData,
});
