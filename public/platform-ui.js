/* Plataforma 10x UI: Hub de Administración (Impact Report, Branding, Billing/Stripe, Peering, GDPR)
   y Enriquecimiento de contactos ("Despertá a tu agente"). */
(function () {
  const { S, api, toast, openSheet, closeSheet, render, esc, reload } = window.RedApp;

  const PF = { loaded: false, busy: false, err: '', impact: null, brand: null, billing: null, plans: null, peering: null, gdpr: null, gdprAudit: null, enrich: null };

  async function loadPlatform() {
    if (PF.busy) return;
    PF.busy = true; PF.err = '';
    try {
      const [impact, brand, billing, plans, peering, gdprAudit] = await Promise.all([
        api('GET', '/api/admin/impact-report').catch(() => null),
        api('GET', '/api/admin/brand').catch(() => null),
        api('GET', '/api/billing/status').catch(() => null),
        api('GET', '/api/billing/plans').catch(() => null),
        api('GET', '/api/peering/directory').catch(() => null),
        api('GET', '/api/admin/gdpr/audit').catch(() => null),
      ]);
      PF.impact = impact; PF.brand = brand; PF.billing = billing; PF.plans = plans; PF.peering = peering; PF.gdprAudit = gdprAudit;
      PF.loaded = true;
    } catch (e) { PF.err = e.message || __('No se pudo cargar'); }
    finally { PF.busy = false; render(); }
  }

  function adminTab() {
    if (!PF.loaded && !PF.busy && !PF.err) loadPlatform();
    if (!PF.loaded) return PF.err ? `<div class="card small">${esc(PF.err)}</div><button class="btn full" data-act="pf-reload">${__('Reintentar')}</button>` : `<div class="card small muted">${__('Cargando…')}</div>`;
    let b = '';

    // 1. Organizer Impact Report
    const imp = PF.impact;
    b += `<div class="section">${__('Reporte de impacto')}</div><div class="card col">`;
    if (imp) {
      b += `<div class="row"><span class="grow small"><b>${esc(imp.communityName)}</b><div class="tiny muted">${__('Solo cuentas agregadas, sin nombres ni datos personales.')}</div></span><span class="tag" style="background:var(--ta-bg);color:var(--ta);font-weight:700">${__('Nota {0}', esc(imp.health.grade))}</span></div>
      <div class="statrow" style="grid-template-columns:repeat(3,minmax(0,1fr));margin:4px 0"><div class="card" style="margin:0"><div class="b">${imp.members.totalActive}</div><div class="tiny muted">${__('activos')}</div></div><div class="card" style="margin:0"><div class="b">${imp.intros.fruitfulLast9Weeks}</div><div class="tiny muted">${__('dieron fruto (9 sem)')}</div></div><div class="card" style="margin:0"><div class="b">${imp.intros.medianHoursToIntro != null ? imp.intros.medianHoursToIntro + 'h' : '—'}</div><div class="tiny muted">${__('mediana a intro')}</div></div></div>
      <div class="row"><a class="btn sm primary grow" href="/api/admin/impact-report.html" target="_blank" rel="noopener">${__('Abrir reporte imprimible')}</a><button class="btn sm" data-act="pf-reload">${__('Actualizar')}</button></div>`;
    } else b += `<div class="tiny muted">${__('No se pudo armar el reporte.')}</div>`;
    b += `</div>`;

    // 2. Custom Community Branding
    const br = PF.brand && PF.brand.brand ? PF.brand.brand : { name: 'Red', tagline: '', accent: '#B5651D', logoUrl: '', hidePoweredBy: false };
    const brandOk = !PF.brand || PF.brand.allowed !== false;
    b += `<div class="section">${__('Marca de la comunidad')}</div><div class="card col">
      <div class="tiny muted" style="line-height:1.45">${__('Personalizá el nombre, color y logo que ven quienes abren tus links públicos (/sumate, /si, /ok).')}</div>
      <label class="tiny muted" for="pf-bname">${__('Nombre de la comunidad')}</label><input id="pf-bname" value="${esc(br.name)}" placeholder="Red">
      <label class="tiny muted" for="pf-btag">${__('Bajada corta')}</label><input id="pf-btag" value="${esc(br.tagline)}" placeholder="${__('Ej: Intros privadas entre fundadores')}">
      <div class="row"><div class="grow"><label class="tiny muted" for="pf-bacc">${__('Color de acento')}</label><input id="pf-bacc" value="${esc(br.accent)}" placeholder="#B5651D"></div><input type="color" id="pf-bcol" value="${/^#[0-9a-fA-F]{6}$/.test(br.accent) ? esc(br.accent) : '#B5651D'}" style="width:48px;height:40px;padding:2px;margin-top:16px" aria-label="${__('Elegir color')}"></div>
      <label class="tiny muted" for="pf-blogo">${__('URL del logo (https://)')}</label><input id="pf-blogo" value="${esc(br.logoUrl)}" placeholder="https://…/logo.png">
      <label class="check" style="padding:0;margin:2px 0"><input type="checkbox" id="pf-bhide" ${br.hidePoweredBy ? 'checked' : ''}><span class="small">${__('Ocultar "Powered by Red" en el reporte')}</span></label>
      <button class="btn sm primary" data-act="pf-brand-save" ${brandOk ? '' : 'disabled'}>${brandOk ? __('Guardar marca') : __('Disponible en plan Community')}</button>
    </div>`;

    // 3. Plan & Stripe Billing
    const bil = PF.billing;
    b += `<div class="section">${__('Plan y facturación')}</div><div class="card col">`;
    if (bil) {
      b += `<div class="row"><span class="grow small"><b>${esc(bil.plan.name)}</b><div class="tiny muted">${bil.usage.limitMembers ? __('{0} de {1} miembros activos', bil.usage.activeMembers, bil.usage.limitMembers) : __('{0} miembros activos · sin tope', bil.usage.activeMembers)}</div></span><span class="tag">${esc(bil.subscription.status)}</span></div>`;
      if (PF.plans && PF.plans.plans) {
        const paid = PF.plans.plans.filter((p) => p.priceMonthlyUsd > 0);
        b += `<div class="row" style="flex-wrap:wrap">${paid.map((p) => `<button class="btn sm grow" data-act="pf-checkout" data-v="${esc(p.id)}">${esc(p.name)} · $${p.priceMonthlyUsd}/m</button>`).join('')}</div>`;
      }
      b += `<div class="tiny muted" style="line-height:1.45">${__('En instalaciones propias sin BILLING_ENABLED=1 todos los módulos quedan habilitados. Para cobrar con Stripe cargá STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET y STRIPE_PRICE_*.')}</div>`;
    } else b += `<div class="tiny muted">${__('No se pudo consultar el plan.')}</div>`;
    b += `</div>`;

    // 4. Community Peering Directory
    const peer = PF.peering || { own: null, requests: [] };
    const own = peer.own || { name: br.name || '', description: '', topics: [], region: '', sizeTier: '25-100' };
    b += `<div class="section">${__('Directorio de peering entre comunidades')}</div><div class="card col">
      <div class="tiny muted" style="line-height:1.45">${__('Publicá una ficha de tu comunidad (nunca individuos ni contactos) para enlazarla por WPP con otras comunidades afines.')}</div>
      <input id="pf-pname" value="${esc(own.name)}" placeholder="${__('Nombre de la comunidad')}">
      <input id="pf-pdesc" value="${esc(own.description || '')}" placeholder="${__('Descripción breve')}">
      <div class="row"><input id="pf-ptopics" class="grow" value="${esc((own.topics || []).join(', '))}" placeholder="${__('Temas (ej: fintech, ai, latam)')}"><input id="pf-pregion" style="width:120px" value="${esc(own.region || '')}" placeholder="${__('Región')}"></div>
      <div class="row"><button class="btn sm primary grow" data-act="pf-peer-save">${peer.own ? __('Actualizar ficha') : __('Publicar comunidad')}</button>${peer.own ? `<button class="btn sm danger" data-act="pf-peer-del">${__('Retirar')}</button>` : ''}</div>`;
    if (peer.requests && peer.requests.length) {
      b += `<div class="tiny muted" style="margin-top:6px">${__('Solicitudes de enlace ({0})', peer.requests.length)}</div>` + peer.requests.map((r) => `<div class="row small" style="border-top:1px solid var(--line);padding-top:6px"><span class="grow"><b>${esc(r.name)}</b> <span class="tiny muted">· ${esc(r.status)}</span></span>${r.status === 'pending' ? `<button class="btn sm primary" data-act="pf-peer-dec" data-id="${esc(r.id)}" data-v="approved">${__('Aprobar')}</button><button class="btn sm danger" data-act="pf-peer-dec" data-id="${esc(r.id)}" data-v="rejected">${__('Rechazar')}</button>` : ''}</div>`).join('');
    }
    b += `</div>`;

    // 5. GDPR Access & Erasure Tool
    const audit = (PF.gdprAudit && PF.gdprAudit.entries) || [];
    b += `<div class="section">${__('Privacidad y borrado (GDPR)')}</div><div class="card col">
      <div class="tiny muted" style="line-height:1.45">${__('Buscá o borrá un email o teléfono (10+ dígitos) en todos los esquemas de esta instalación y registralo en la lista ciega de no-ofrecer.')}</div>
      <div class="row"><input id="pf-gemail" class="grow" placeholder="${__('Email')}" type="email"><input id="pf-gphone" class="grow" placeholder="${__('Teléfono (10+ dígitos)')}"></div>
      <div class="row"><button class="btn sm grow" data-act="pf-gdpr-search">${__('Buscar en la base')}</button><button class="btn sm danger grow" data-act="pf-gdpr-erase">${__('Borrar y bloquear')}</button></div>
      ${PF.gdpr ? `<div class="tiny" style="padding:8px;background:var(--bg);border-radius:8px">${__('Esquemas revisados: {0} · coincidencias: {1} contactos en {2} redes.', PF.gdpr.schemasChecked, PF.gdpr.totalContacts, PF.gdpr.schemasMatched)}</div>` : ''}
      ${audit.length ? `<div class="tiny muted">${__('Último borrado registrado: {0} ({1} contactos)', esc(audit[audit.length - 1].at.slice(0, 10)), audit[audit.length - 1].contactsErased)}</div>` : ''}
    </div>`;

    return b;
  }

  async function openEnrichSheet() {
    openSheet(`<h2>${__('Despertá a tu agente')}</h2><div class="small muted">${__('Escaneando tu agenda, notas y encuentros…')}</div>`);
    try {
      const plan = await api('POST', '/api/enrichment/scan', { limit: 15 });
      PF.enrich = plan;
      const items = plan.proposals || [];
      if (!items.length) {
        openSheet(`<h2>${__('Despertá a tu agente')}</h2><div class="small" style="line-height:1.5">${__('Tu agenda ya está bien completa: no encontramos fichas incompletas con datos pendientes para sumar.')}</div><div class="row sheet-actions"><button class="btn primary full" data-act="close">${__('Cerrar')}</button></div>`);
        return;
      }
      const autoItems = items.filter((p) => Object.keys(p.suggestions || {}).length > 0);
      const listHtml = items.map((p) => {
        const s = p.suggestions || {};
        const pills = [
          s.role && __('Cargo: {0}', esc(s.role)),
          s.company && __('Empresa: {0}', esc(s.company)),
          s.linkedin && 'LinkedIn',
          s.phone && __('Teléfono'),
          s.inferredTopics && s.inferredTopics.length && __('Temas: {0}', esc(s.inferredTopics.join(', '))),
        ].filter(Boolean);
        return `<div class="row small" style="padding:8px 0;border-bottom:1px solid var(--line);align-items:flex-start"><div class="grow"><b>${esc(p.name)}</b><div class="tiny muted">${pills.length ? pills.join(' · ') : __('Sin pistas automáticas: podés pedirle que complete su ficha')}</div></div>${pills.length ? `<button class="btn sm primary" data-act="pf-enrich-one" data-id="${p.contactId}">${__('Aplicar')}</button>` : ''}</div>`;
      }).join('');
      openSheet(`<h2>${__('Despertá a tu agente')}</h2>
        <div class="small muted" style="margin:-4px 0 10px;line-height:1.45">${__('Detectamos {0} contactos incompletos ({1} con sugerencias automáticas de tus notas y reuniones). Nada se pisa sin tu OK.', plan.totalSparse, plan.autoEnrichable)}</div>
        <div style="max-height:48vh;overflow:auto">${listHtml}</div>
        <div class="row sheet-actions"><button class="btn grow" data-act="close">${__('Cerrar')}</button>${autoItems.length ? `<button class="btn primary grow" data-act="pf-enrich-all">${__('Aplicar las {0}', autoItems.length)}</button>` : ''}</div>`);
    } catch (e) {
      openSheet(`<h2>${__('Despertá a tu agente')}</h2><div class="small">${esc(e.message || __('No se pudo escanear'))}</div><div class="row sheet-actions"><button class="btn full" data-act="close">${__('Cerrar')}</button></div>`);
    }
  }

  function updatePayloadFor(p) {
    const s = p.suggestions || {};
    return {
      contactId: p.contactId,
      ...(s.company ? { company: s.company } : {}),
      ...(s.role ? { role: s.role } : {}),
      ...(s.linkedin ? { linkedin: s.linkedin } : {}),
      ...(s.phone ? { phone: s.phone } : {}),
      ...(s.inferredTopics && s.inferredTopics.length ? { canHelp: s.inferredTopics.join(', ') } : {}),
    };
  }

  document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'pf-bcol') {
      const tx = document.getElementById('pf-bacc');
      if (tx) tx.value = e.target.value.toUpperCase();
    }
  });

  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    const act = el.dataset.act; if (!act || !act.startsWith('pf-')) return;
    try {
      if (act === 'pf-reload') { PF.loaded = false; loadPlatform(); return; }
      if (act === 'pf-brand-save') {
        el.disabled = true;
        const body = {
          name: document.getElementById('pf-bname')?.value || 'Red',
          tagline: document.getElementById('pf-btag')?.value || '',
          accent: document.getElementById('pf-bacc')?.value || '#B5651D',
          logoUrl: document.getElementById('pf-blogo')?.value || '',
          hidePoweredBy: !!document.getElementById('pf-bhide')?.checked,
        };
        const r = await api('PUT', '/api/admin/brand', body);
        PF.brand = { ...(PF.brand || {}), brand: r.brand };
        toast(__('Marca guardada'));
        render(); return;
      }
      if (act === 'pf-checkout') {
        el.disabled = true;
        const r = await api('POST', '/api/billing/checkout', { plan: el.dataset.v });
        if (r && r.url) location.href = r.url;
        return;
      }
      if (act === 'pf-peer-save') {
        el.disabled = true;
        const r = await api('PUT', '/api/peering/listing', {
          name: document.getElementById('pf-pname')?.value || '',
          description: document.getElementById('pf-pdesc')?.value || '',
          topics: document.getElementById('pf-ptopics')?.value || '',
          region: document.getElementById('pf-pregion')?.value || '',
        });
        PF.peering = { ...(PF.peering || { requests: [] }), own: r.listing };
        toast(__('Comunidad publicada en el directorio'));
        render(); return;
      }
      if (act === 'pf-peer-del') {
        el.disabled = true;
        await api('DELETE', '/api/peering/listing');
        PF.peering = { ...(PF.peering || { requests: [] }), own: null };
        toast(__('Ficha retirada'));
        render(); return;
      }
      if (act === 'pf-peer-dec') {
        el.disabled = true;
        await api('POST', `/api/peering/requests/${encodeURIComponent(el.dataset.id)}/decide`, { decision: el.dataset.v });
        PF.loaded = false; loadPlatform();
        toast(__('Decisión guardada')); return;
      }
      if (act === 'pf-gdpr-search') {
        el.disabled = true;
        const email = document.getElementById('pf-gemail')?.value || '';
        const phone = document.getElementById('pf-gphone')?.value || '';
        PF.gdpr = await api('POST', '/api/admin/gdpr/search', { email, phone });
        render(); return;
      }
      if (act === 'pf-gdpr-erase') {
        const email = document.getElementById('pf-gemail')?.value || '';
        const phone = document.getElementById('pf-gphone')?.value || '';
        if (!email && !phone) { toast(__('Ingresá un email o teléfono')); return; }
        if (!confirm(__('Esto borra los datos personales de esa persona en todas las redes de este servidor y la bloquea en la lista de no-ofrecer. ¿Continuar?'))) return;
        el.disabled = true;
        const r = await api('POST', '/api/admin/gdpr/erase', { email, phone, confirm: 'ERASE' });
        PF.gdpr = null; PF.loaded = false; loadPlatform();
        toast(__('Borrados {0} contactos en {1} redes', r.contactsErased, r.schemasAffected));
        return;
      }
      if (act === 'pf-enrich') { openEnrichSheet(); return; }
      if (act === 'pf-enrich-one' || act === 'pf-enrich-all') {
        const list = (PF.enrich && PF.enrich.proposals) || [];
        const targets = act === 'pf-enrich-all' ? list.filter((p) => Object.keys(p.suggestions || {}).length > 0) : list.filter((p) => String(p.contactId) === String(el.dataset.id));
        if (!targets.length) return;
        el.disabled = true;
        const r = await api('POST', '/api/enrichment/apply', { updates: targets.map(updatePayloadFor) });
        await reload();
        toast(__('Actualizamos {0} fichas', r.applied));
        if (act === 'pf-enrich-all') closeSheet();
        else openEnrichSheet();
        return;
      }
    } catch (err) {
      el.disabled = false;
      toast(err.message || __('No se pudo completar'));
    }
  });

  window.RedPlatform = { adminTab, openEnrichSheet };
})();
