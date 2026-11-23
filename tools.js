// Red — herramientas para que Claude lea y actúe sobre la red. Las usan el copiloto de la app (donde lo que
// cambia algo queda como propuesta hasta que lo confirmás) y el conector MCP (donde confirma la app de Claude).
// No tocan la base directamente: reciben un "env" con lo que hace falta, así se prueban sin Postgres.
//   env.data()            → la red tal como la puede ver Claude (sin privados; ver aiView en server.js)
//   env.insert(kind, d)   → fila creada · env.patch(kind, id, fn) → fila cambiada (fn recibe los datos actuales) o null
//   env.today             → fecha local YYYY-MM-DD · env.cadences → ritmos por cercanía que eligió el usuario
//   env.dry               → solo validar (propuesta) · env.refs → Map de referencias ("a1") a ids reales
//   env.pending           → en modo dry, referencias de contactos que todavía no existen
const core = require('./public/core.js');
const i18n = require('./public/i18n.js');
// Lo que lee el usuario (el renglón de cada acción) va en su idioma: env.__ lo traduce; sin él queda en español
const ES = i18n.to('es'); const T = (env) => (env && env.__) || ES;

const fail = (msg) => Object.assign(new Error(msg), { tool: true });
const str = (v, max = 500) => String(v == null ? '' : v).trim().slice(0, max);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v + 'T12:00:00Z'));
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(String(a).slice(0, 10) + 'T12:00:00Z')) / 864e5);
const CLOSE = ['lo vio una vez', 'conocido', 'colega', 'cercano', 'íntimo'];
const first = (n) => String(n || '').trim().split(/\s+/)[0];
const pairKey = (a, b) => [+a, +b].sort((x, y) => x - y).join('-');

const P = { // piezas de esquema
  id: (d) => ({ type: ['integer', 'string'], description: d }),
  s: (d) => ({ type: 'string', description: d }),
  n: (d) => ({ type: 'integer', description: d }),
  b: (d) => ({ type: 'boolean', description: d }),
  date: (d) => ({ type: 'string', description: d + ' (YYYY-MM-DD)' }),
};
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const CONTACT_ID = 'id del contacto (el número después de #)';
// Lo que se puede cargar de una persona nueva (crear_contacto y crear_contactos). Teléfono y mail entran, pero
// ninguna herramienta los devuelve.
const NEW_CONTACT = { nombre: P.s('Nombre y apellido'), rubro: P.s('Rubro o sector, ej: "Legal"'), rol: P.s('Qué hace ahí, ej: "abogada societaria"'), empresa: P.s('Empresa'), ofrece: P.s('En qué puede ayudar a otros'), busca: P.s('Qué necesita o busca ahora'), intereses: P.s('Qué le interesa'), ciudad: P.s('Ciudad'), pais: P.s('País'), cercania: P.n('De 1 (lo vio una vez) a 5 (íntimo). Por defecto 2'), presentado_por: P.id('id de quien se lo presentó'), telefono: P.s('Teléfono, con código de país si se sabe'), whatsapp: P.s('WhatsApp, si es otro número que el teléfono'), email: P.s('Mail'), linkedin: P.s('LinkedIn (usuario o link)'), lista: P.s('Lista donde agregarlo, ej: "evento fintech"'), notas: P.s('Notas') };
const BULK_MAX = 100;
const methodsFrom = (a) => [['phone', a.telefono], ['whatsapp', a.whatsapp], ['email', a.email], ['linkedin', a.linkedin]]
  .map(([type, v]) => ({ type, value: str(v, type === 'linkedin' ? 200 : 120) }))
  .filter((m) => m.value && (m.type === 'email' ? /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.value) : m.type === 'linkedin' || core.digits(m.value).length >= 6));
function contactData(a, name, by, env) {
  const tag = str(a.lista, 40);
  const data = { name, rubros: a.rubro || a.rol ? [{ name: str(a.rubro, 60) || 'Otros', role: str(a.rol, 80) }] : [], company: str(a.empresa, 80), canHelp: str(a.ofrece), seeks: str(a.busca), interests: str(a.intereses), city: str(a.ciudad, 80), country: str(a.pais, 80), closeness: clamp(a.cercania, 1, 5, 2), introducedBy: by && !by.stub ? by.id : null, notes: str(a.notas, 2000), metAt: env.today, methods: methodsFrom(a), tags: tag ? [tag] : [], source: 'copiloto' };
  if (data.seeks) data.seeksAt = env.today;
  return data;
}

// ---------- vistas ----------
function view(d, env) {
  const byId = new Map(d.contact.map((c) => [c.id, c]));
  const last = new Map();
  d.interaction.forEach((i) => (i.contactIds || []).forEach((x) => { if (i.date && (!last.has(+x) || i.date > last.get(+x))) last.set(+x, i.date); }));
  const cad = (c) => core.cadenceOf(c, env.cadences);
  // 1 = justo en el ritmo; más = se enfría. null si nunca hablaron o si pidió no seguirla.
  const temp = (c) => (c.quiet || !last.has(c.id) ? null : daysBetween(last.get(c.id), env.today) / cad(c));
  // vigencia: qué tan al día están el vínculo y los datos (core.vigencia)
  const vig = (c) => core.vigencia(c, { today: env.today, last: last.get(c.id), cadence: cad(c) });
  const name = (id) => (byId.get(+id) || {}).name || '';
  const rubros = (c) => core.jobsOf(c).map((r) => (r.name ? r.name + (r.role ? ` (${r.role})` : '') : r.role)).join(', ');
  const line = (c) => {
    const ai = c.ai || {}; const p = [`#${c.id} ${c.name}`];
    if (rubros(c)) p.push(rubros(c)); if (c.company) p.push(c.company);
    if (core.placeOf(c)) p.push(core.placeOf(c));
    p.push(CLOSE[(c.closeness || 2) - 1]);
    const off = c.canHelp || (ai.offers || []).join(', '); if (off) p.push('ofrece: ' + str(off, 90));
    const sk = c.seeks || (ai.seeks || []).join(', '); if (sk) p.push('busca: ' + str(sk, 90));
    const vn = core.vigenciaNotes(vig(c)); if (vn.length) p.push(vn.join(', '));
    const t = temp(c);
    if (last.has(c.id)) p.push(`hablaron hace ${daysBetween(last.get(c.id), env.today)} días${t != null && t >= 1 ? ' (se enfría)' : ''}`);
    return p.join(' · ');
  };
  return { byId, last, cad, temp, vig, name, rubros, line };
}
const taskTitle = (t, v, __ = ES) => (t.type === 'escribir' && v.name(t.contactId) ? __('Escribirle a {0}{1}', first(v.name(t.contactId)), t.reason ? ': ' + t.reason : '') : t.title || __('(sin título)'));
const visibleTask = (t, v) => !t.contactId || v.byId.has(+t.contactId);

// ---------- herramientas ----------
const TOOLS = [
  {
    name: 'buscar_contactos', write: false, title: 'Buscar contactos',
    description: 'Busca en la red por nombre o por lo que la persona hace, ofrece, busca o le interesa (entiende sinónimos: abogado ≈ legal). Se puede filtrar por ciudad o país, lista, cercanía mínima o solo quienes se enfrían. Sin consulta, lista según los filtros. Devuelve un renglón por persona con su id.',
    input_schema: schema({ consulta: P.s('Nombre, rubro, rol, empresa o necesidad. Ej: "Paula", "abogado societario", "alguien de UX"'), lugar: P.s('Ciudad o país'), lista: P.s('Nombre de una lista del usuario, ej: "inversores"'), cercania_minima: P.n('De 1 (lo vio una vez) a 5 (íntimo)'), solo_se_enfrian: P.b('Solo quienes pasaron su ritmo de contacto'), limite: P.n('Cuántos devolver (por defecto 15, máximo 40)') }),
    run(a, d, env) {
      const v = view(d, env); const q = str(a.consulta, 200); const nq = core.norm(q);
      let found = d.contact.map((c) => ({ c, why: '' }));
      if (q) {
        const by = new Map();
        d.contact.forEach((c) => { if (core.norm(c.name).includes(nq) || core.norm(c.company).includes(nq)) by.set(c.id, { c, why: 'por nombre', s: 100 }); });
        try {
          const places = [...new Set(d.contact.flatMap((c) => [c.city, c.country]).filter(Boolean))];
          const r = core.whoDoes(q, d.contact, { relations: d.relation, places });
          r.hace.forEach((x, i) => { const c = v.byId.get(+x.id); if (c && !by.has(c.id)) by.set(c.id, { c, why: 'lo hace', s: 60 - i * 0.1 }); });
          r.afines.forEach((x, i) => { const c = v.byId.get(+x.id); if (c && !by.has(c.id)) by.set(c.id, { c, why: 'algo afín', s: 30 - i * 0.1 }); });
          (r.seekers || []).forEach((x, i) => { const c = v.byId.get(+x.id); if (c && !by.has(c.id)) by.set(c.id, { c, why: 'lo busca', s: 20 - i * 0.1 }); });
        } catch (_) { /* consulta rara: queda la búsqueda por nombre */ }
        found = [...by.values()].sort((x, y) => y.s - x.s);
      } else found.sort((x, y) => (y.c.closeness || 2) - (x.c.closeness || 2));
      const lugar = core.norm(str(a.lugar, 80)); const lista = core.norm(str(a.lista, 60));
      if (lugar) found = found.filter(({ c }) => core.norm(c.city) === lugar || core.norm(c.country) === lugar || core.norm(core.placeOf(c)).includes(lugar));
      if (lista) found = found.filter(({ c }) => (c.tags || []).some((t) => core.norm(t) === lista));
      if (a.cercania_minima) found = found.filter(({ c }) => (c.closeness || 2) >= +a.cercania_minima);
      if (a.solo_se_enfrian) found = found.filter(({ c }) => (v.temp(c) ?? 0) >= 1).sort((x, y) => v.temp(y.c) - v.temp(x.c));
      const n = Math.min(40, Math.max(1, +a.limite || 15));
      if (!found.length) return { text: `No encontré a nadie${q ? ` para "${q}"` : ''} con esos filtros. La red tiene ${d.contact.length} contactos.` };
      return { text: `${found.length} resultado${found.length === 1 ? '' : 's'}${found.length > n ? ` (muestro ${n})` : ''}:\n` + found.slice(0, n).map(({ c, why }) => `- ${v.line(c)}${why ? ` [${why}]` : ''}`).join('\n') };
    },
  },
  {
    name: 'ver_contacto', write: false, title: 'Ver la ficha de un contacto',
    description: 'La ficha completa de una persona: qué hace, ofrece y busca, a quiénes conoce, quién la presentó, últimos encuentros, pendientes, pedidos, favores, intros y cada cuánto hablan. No incluye teléfonos ni mails (están en la app).',
    input_schema: schema({ id: P.id(CONTACT_ID) }, ['id']),
    run(a, d, env) {
      const v = view(d, env); const c = person(a.id, d, env); if (c.stub) throw fail('Ese contacto todavía no existe: falta confirmar la acción que lo crea.');
      const out = [v.line(c)];
      if (c.interests || (c.ai?.interests || []).length) out.push('Le interesa: ' + (c.interests || c.ai.interests.join(', ')));
      if ((c.tags || []).length) out.push('Listas: ' + c.tags.join(', '));
      if (c.birthday) out.push('Cumpleaños: ' + core.fmtBirthday(c.birthday));
      if (c.introducedBy && v.name(c.introducedBy)) out.push(`Te lo presentó ${v.name(c.introducedBy)} (#${c.introducedBy})`);
      const brought = d.contact.filter((x) => +x.introducedBy === c.id); if (brought.length) out.push('Te presentó a: ' + brought.map((x) => `${x.name} (#${x.id})`).join(', '));
      const chan = [...new Set(core.methodsOf(c).map((m) => (core.METHODS[m.type] || {}).label || m.type))]; if (chan.length) out.push('Medios de contacto cargados: ' + chan.join(', '));
      out.push(c.quiet ? 'Ritmo: sin seguimiento (no se avisa por esta persona)' : `Ritmo: ${core.cadenceLabel(v.cad(c))}${core.cadenceDays(c.cadence) ? ' (elegido para esta persona)' : ' (por su cercanía)'}`);
      const ev = (c.events || []).slice(-3); if (ev.length) out.push('Novedades: ' + ev.map((e) => `${e.text}${e.date ? ' (' + e.date + ')' : ''}`).join('; '));
      if (c.notes) out.push('Notas: ' + str(c.notes, 600));
      const known = d.relation.filter((r) => +r.a === c.id || +r.b === c.id).map((r) => (+r.a === c.id ? +r.b : +r.a)).filter((x) => v.byId.has(x));
      if (known.length) out.push(`Conoce a ${known.length}: ` + known.slice(0, 25).map((x) => `${v.name(x)} (#${x})`).join(', '));
      const ints = d.interaction.filter((i) => (i.contactIds || []).map(Number).includes(c.id)).sort((x, y) => String(y.date).localeCompare(String(x.date))).slice(0, 6);
      if (ints.length) out.push('Últimos encuentros:\n' + ints.map((i) => `  - ${i.date}: ${str(i.summary, 240) || '(sin detalle)'}${i.pending ? ` · pendiente: ${str(i.pending, 120)}` : ''}`).join('\n'));
      const tasks = d.task.filter((t) => !t.done && +t.contactId === c.id); if (tasks.length) out.push('Pendientes:\n' + tasks.map((t) => `  - [pendiente ${t.id}] ${taskTitle(t, v)}${t.due ? ' · ' + t.due : ''}`).join('\n'));
      const reqs = d.request.filter((r) => +r.fromId === c.id && r.status !== 'resuelto'); if (reqs.length) out.push('Pedidos abiertos suyos:\n' + reqs.map((r) => `  - [pedido ${r.id}] ${r.need}`).join('\n'));
      const fav = d.favor.filter((f) => +f.contactId === c.id); if (fav.length) out.push(`Favores: le hiciste ${fav.filter((f) => f.dir === 'di').length}, te hizo ${fav.filter((f) => f.dir === 'recibi').length}. ` + fav.slice(-4).map((f) => `${f.dir === 'di' ? 'le hiciste' : 'te hizo'}: ${str(f.desc, 80)}`).join('; '));
      const intros = d.intro.filter((i) => (+i.a === c.id || +i.b === c.id) && !['descartada', 'pospuesta'].includes(i.status)); if (intros.length) out.push('Intros:\n' + intros.slice(-8).map((i) => `  - [intro ${i.id}] con ${v.name(+i.a === c.id ? i.b : i.a)} · ${i.status}${i.reason ? ' · ' + str(i.reason, 100) : ''}`).join('\n'));
      const noted = d.intro.filter((i) => (+i.a === c.id || +i.b === c.id) && ['descartada', 'pospuesta'].includes(i.status) && i.note); if (noted.length) out.push('Intros que descartaste, con tu motivo:\n' + noted.slice(-5).map((i) => `  - con ${v.name(+i.a === c.id ? i.b : i.a)}: ${str(i.note, 200)}`).join('\n'));
      return { text: out.join('\n') };
    },
  },
  {
    name: 'agenda_de_hoy', write: false, title: 'Qué conviene hacer hoy',
    description: 'Lo que hay para hacer: pendientes vencidos y de los próximos días, cumpleaños cercanos, quiénes se enfrían, intros esperando respuesta, pedidos abiertos, viajes y eventos próximos y cuánto hay en la bandeja.',
    input_schema: schema({}),
    run(a, d, env) {
      const v = view(d, env); const out = [`Hoy es ${env.today}.`];
      const tasks = d.task.filter((t) => !t.done && visibleTask(t, v)).sort((x, y) => String(x.due || '9').localeCompare(String(y.due || '9')));
      const due = tasks.filter((t) => t.due && daysBetween(env.today, t.due) <= 7);
      out.push(due.length ? 'Pendientes (vencidos y próximos 7 días):\n' + due.slice(0, 15).map((t) => `- [pendiente ${t.id}] ${t.due < env.today ? 'VENCIDO ' : ''}${t.due}${t.time ? ' ' + t.time : ''}: ${taskTitle(t, v)}`).join('\n') : 'Sin pendientes con fecha en los próximos 7 días.');
      if (tasks.length > due.length) out.push(`Otros ${tasks.length - due.length} pendientes sin fecha o más adelante.`);
      const bd = core.upcomingBirthdays(d.contact, env.today, 7); if (bd.length) out.push('Cumpleaños: ' + bd.map((x) => `${x.c.name} (#${x.c.id}) ${x.inDays === 0 ? 'hoy' : x.inDays === 1 ? 'mañana' : 'en ' + x.inDays + ' días'}`).join(', '));
      const cold = d.contact.filter((c) => (c.closeness || 2) >= 3 && (v.temp(c) ?? 0) >= 1).sort((x, y) => v.temp(y) - v.temp(x));
      if (cold.length) out.push(`Se enfrían (${cold.length}):\n` + cold.slice(0, 8).map((c) => `- ${c.name} (#${c.id}): ${daysBetween(v.last.get(c.id), env.today)} días sin hablar, ritmo ${core.cadenceLabel(v.cad(c))}`).join('\n'));
      const wait = d.intro.filter((i) => i.status === 'consultando'); if (wait.length) out.push('Intros en curso:\n' + wait.slice(0, 8).map((i) => `- [intro ${i.id}] ${v.name(i.a)} × ${v.name(i.b)}${i.aOk == null && i.aAsked ? ` · falta ${first(v.name(i.a))}` : ''}${i.bOk == null && i.bAsked ? ` · falta ${first(v.name(i.b))}` : ''}`).join('\n'));
      const open = d.request.filter((r) => r.status !== 'resuelto'); if (open.length) out.push(`Pedidos abiertos (${open.length}):\n` + open.slice(0, 8).map((r) => `- [pedido ${r.id}] ${r.fromId && v.name(r.fromId) ? v.name(r.fromId) : 'vos'}: ${str(r.need, 140)}`).join('\n'));
      const soon = (x) => x && daysBetween(env.today, x) >= 0 && daysBetween(env.today, x) <= 14;
      d.trip.filter((t) => soon(t.from)).forEach((t) => out.push(`Viaje a ${t.city || t.country} del ${t.from}${t.to ? ' al ' + t.to : ''}.`));
      d.gathering.filter((e) => soon(e.date)).forEach((e) => out.push(`Evento: ${e.title} el ${e.date}${e.place ? ' en ' + e.place : ''}.`));
      if ((d.inbox || []).length) out.push(`${d.inbox.length} cosa${d.inbox.length === 1 ? '' : 's'} en la bandeja para registrar.`);
      return { text: out.join('\n\n') };
    },
  },
  {
    name: 'listar', write: false, title: 'Listar pendientes, pedidos, intros y más',
    description: 'Lista un tipo de cosa de la red: pendientes abiertos, pedidos abiertos, intros (todas menos las descartadas), ideas, encuentros recientes, objetivos, viajes o eventos. Con contacto_id, solo lo de esa persona.',
    input_schema: schema({ que: { type: 'string', enum: ['pendientes', 'pedidos', 'intros', 'ideas', 'encuentros', 'objetivos', 'viajes', 'eventos'], description: 'Qué listar' }, contacto_id: P.id('Opcional: ' + CONTACT_ID), limite: P.n('Cuántos devolver (por defecto 20, máximo 50)') }, ['que']),
    run(a, d, env) {
      const v = view(d, env); const n = Math.min(50, Math.max(1, +a.limite || 20)); const cid = a.contacto_id != null && a.contacto_id !== '' ? person(a.contacto_id, d, env).id : null;
      const who = (id) => (id && v.name(id) ? `${v.name(id)} (#${id})` : '');
      let rows = [];
      if (a.que === 'pendientes') rows = d.task.filter((t) => !t.done && visibleTask(t, v) && (!cid || +t.contactId === cid)).sort((x, y) => String(x.due || '9').localeCompare(String(y.due || '9'))).map((t) => `[pendiente ${t.id}] ${t.due ? (t.due < env.today ? 'VENCIDO ' : '') + t.due + (t.time ? ' ' + t.time : '') + ': ' : ''}${taskTitle(t, v)}${t.contactId && t.type !== 'escribir' && who(t.contactId) ? ' · con ' + who(t.contactId) : ''}`);
      else if (a.que === 'pedidos') rows = d.request.filter((r) => r.status !== 'resuelto' && (!cid || +r.fromId === cid)).map((r) => `[pedido ${r.id}] ${who(r.fromId) || 'vos'} necesita: ${str(r.need, 200)}${r.date ? ' · desde ' + r.date : ''}`);
      else if (a.que === 'intros') rows = d.intro.filter((i) => i.status !== 'descartada' && (!cid || +i.a === cid || +i.b === cid)).sort((x, y) => String(y.date).localeCompare(String(x.date))).map((i) => `[intro ${i.id}] ${who(i.a)} × ${who(i.b)} · ${i.status}${i.date ? ' · ' + i.date : ''}${i.reason ? ' · ' + str(i.reason, 120) : ''}`);
      else if (a.que === 'ideas') rows = d.idea.filter((i) => !cid || +i.fromId === cid || (i.needs || []).some((x) => +x.contactId === cid)).map((i) => `[idea ${i.id}] ${i.title}${(i.needs || []).length ? ' · necesita: ' + i.needs.map((x) => x.label + (x.contactId && v.name(x.contactId) ? ` (${v.name(x.contactId)})` : ' (falta)')).join(', ') : ''}`);
      else if (a.que === 'encuentros') rows = d.interaction.filter((i) => (i.contactIds || []).some((x) => v.byId.has(+x)) && (!cid || (i.contactIds || []).map(Number).includes(cid))).sort((x, y) => String(y.date).localeCompare(String(x.date))).map((i) => `${i.date} con ${(i.contactIds || []).map((x) => who(+x)).filter(Boolean).join(', ')}: ${str(i.summary, 200) || '(sin detalle)'}${i.pending ? ' · pendiente: ' + str(i.pending, 100) : ''}`);
      else if (a.que === 'objetivos') rows = (d.goal || []).map((g) => `[objetivo ${g.id}] ${g.title} · ${g.status || 'activa'}${g.due ? ' · para ' + g.due : ''}${g.query ? ' · busca: ' + g.query : ''}`);
      else if (a.que === 'viajes') rows = d.trip.slice().sort((x, y) => String(y.from).localeCompare(String(x.from))).map((t) => `[viaje ${t.id}] ${[t.city, t.country].filter(Boolean).join(', ')} · ${t.from || '?'}${t.to ? ' al ' + t.to : ''}`);
      else if (a.que === 'eventos') rows = d.gathering.slice().sort((x, y) => String(y.date).localeCompare(String(x.date))).map((e) => `[evento ${e.id}] ${e.title} · ${e.date || '?'}${e.place ? ' · ' + e.place : ''} · van ${(e.attendees || []).filter((x) => v.byId.has(+x)).map((x) => v.name(x)).join(', ') || 'nadie cargado'}`);
      else throw fail('No sé listar eso. Opciones: pendientes, pedidos, intros, ideas, encuentros, objetivos, viajes, eventos.');
      return { text: rows.length ? `${rows.length} en total${rows.length > n ? ` (muestro ${n})` : ''}:\n` + rows.slice(0, n).map((r) => '- ' + r).join('\n') : 'No hay nada de eso' + (cid ? ' para esa persona.' : '.') };
    },
  },
  {
    name: 'camino_hasta', write: false, title: 'Cómo llegar a alguien',
    description: 'La cadena de presentaciones más cálida desde el usuario hasta un contacto: por quién conviene pedir la intro cuando lo conoce poco, y hasta dos caminos alternativos por otra gente.',
    input_schema: schema({ id: P.id(CONTACT_ID) }, ['id']),
    run(a, d, env) {
      const v = view(d, env); const c = person(a.id, d, env); if (c.stub) throw fail('Ese contacto todavía no existe.');
      const adj = new Map(); const rel = new Map();
      d.relation.forEach((r) => { if (!v.byId.has(+r.a) || !v.byId.has(+r.b)) return; [[+r.a, +r.b], [+r.b, +r.a]].forEach(([x, y]) => { if (!adj.has(x)) adj.set(x, new Set()); adj.get(x).add(y); }); rel.set(pairKey(r.a, r.b), r); });
      // los mismos costos que la app (public/app.js pathCosts): vigencia del vínculo y lo que cuesta pedirle a cada uno
      const ask = core.askCosts(d.favor, d.intro, env.today);
      const paths = core.warmPaths(d.contact, adj, c.id, (x, y) => core.linkCost(rel.get(pairKey(x, y)), env.today), (x) => core.startCost(v.vig(x), ask.get(x.id)), 3); const p = paths[0];
      const link = (x) => core.VIG_LINK_LABEL[v.vig(v.byId.get(+x)).link];
      const notes = core.vigenciaNotes(v.vig(c)); const warn = notes.length ? ` Ojo: ${notes.join(' y ')}; conviene confirmarlo antes.` : '';
      const chain = (q, full) => `vos → ${q.path.slice(1).map((x) => (full ? `${v.name(x)} (#${x}, ${CLOSE[(v.byId.get(x).closeness || 2) - 1]})` : `${v.name(x)} (#${x})`)).join(' → ')}`;
      const others = paths.filter((q) => q !== p && q.path.length > 2);
      if (!p || p.path.length <= 2) return { text: `A ${c.name} llegás directo: es ${CLOSE[(c.closeness || 2) - 1]} tuyo (${link(c.id)}).${others.length ? ` Si preferís que te lo presenten: ${chain(others[0], true)}; la intro se le pide a ${v.name(others[0].path[1])} (${link(others[0].path[1])}).` : ''}${warn}` };
      return { text: `Camino más cálido hasta ${c.name}: ${chain(p, true)}. Conviene pedirle la intro a ${v.name(p.path[1])} (${link(p.path[1])}).${others.map((q) => ` Si no puede, otro camino: ${chain(q)} (${link(q.path[1])}).`).join('')}${warn}` };
    },
  },

  // ----- cambian algo -----
  {
    name: 'crear_contacto', write: true, title: 'Crear un contacto',
    description: 'Agrega una persona nueva a la red. Si ya hay alguien con ese nombre, avisa en vez de duplicar. Para varias personas de una vez, crear_contactos.',
    input_schema: schema({ ...NEW_CONTACT, crear_aunque_exista: P.b('Crear aunque haya otro contacto con el mismo nombre') }, ['nombre']),
    label: (a, d, env) => T(env)('Crear el contacto {0}{1}', str(a.nombre, 80), a.rol || a.rubro ? ` (${str(a.rol || a.rubro, 60)})` : ''),
    async run(a, d, env) {
      const name = str(a.nombre, 120); if (!name) throw fail('Falta el nombre.');
      const dup = d.contact.find((c) => core.norm(c.name) === core.norm(name));
      if (dup && !a.crear_aunque_exista) throw fail(`Ya existe ${dup.name} (#${dup.id}). Usá actualizar_contacto, o crear_aunque_exista si es otra persona.`);
      const by = a.presentado_por != null && a.presentado_por !== '' ? person(a.presentado_por, d, env) : null;
      const data = contactData(a, name, by, env);
      if (env.dry) return { text: `Listo para crear a ${name}.`, name };
      const row = await env.insert('contact', data);
      if (by && !by.stub) await link(row.id, by.id, d, env);
      return { text: `Creado: ${name} (#${row.id}).`, id: row.id, kind: 'contact', name };
    },
  },
  {
    name: 'crear_contactos', write: true, title: 'Crear varios contactos',
    description: `Agrega hasta ${BULK_MAX} personas de una vez (una lista de un evento, una planilla, una agenda pegada). Cada una lleva los mismos campos que crear_contacto. No frena por una que falle: crea las que puede y devuelve, una por una, cuáles creó (con su id) y cuáles salteó y por qué (sin nombre, repetida en la lista, o ya existe alguien con ese nombre, teléfono o mail). Las que ya existen se completan con actualizar_contacto.`,
    input_schema: schema({ contactos: { type: 'array', minItems: 1, maxItems: BULK_MAX, description: 'Las personas a crear', items: schema(NEW_CONTACT, ['nombre']) }, crear_aunque_exista: P.b('Crear también las que coinciden por nombre con un contacto que ya está (si son otras personas). Las que coinciden por teléfono o mail se saltean igual.') }, ['contactos']),
    label(a, d, env) {
      const list = Array.isArray(a.contactos) ? a.contactos : []; const ns = list.map((c) => str(c && c.nombre, 40)).filter(Boolean);
      return T(env)('Crear {0} contactos: {1}', ns.length, ns.slice(0, 4).join(', ') + (ns.length > 4 ? '…' : ''));
    },
    async run(a, d, env) {
      const list = Array.isArray(a.contactos) ? a.contactos : [];
      if (!list.length) throw fail('Mandá al menos una persona en contactos.');
      if (list.length > BULK_MAX) throw fail(`Son ${list.length}: el máximo es ${BULK_MAX} por llamada. Partilas en tandas.`);
      // índices de lo que ya hay (sin los privados: Claude no los ve) y de lo que se va creando en esta misma lista
      const byName = new Map(), byPhone = new Map(), byMail = new Map();
      const index = (c) => {
        byName.set(core.norm(c.name), c);
        core.phonesOf(c).forEach((p) => p.length >= 8 && byPhone.set(p.slice(-8), c));
        core.emailsOf(c).forEach((m) => byMail.set(m, c));
      };
      d.contact.forEach(index);
      const made = [], skipped = [], batch = new Set();
      for (let i = 0; i < list.length; i++) {
        const it = list[i] && typeof list[i] === 'object' && !Array.isArray(list[i]) ? list[i] : {};
        const name = str(it.nombre, 120); const tag = name || `#${i + 1} de la lista`;
        if (!name) { skipped.push(`${tag}: sin nombre`); continue; }
        const probe = { name, methods: methodsFrom(it) };
        const key = core.norm(name);
        const same = core.phonesOf(probe).map((p) => byPhone.get(p.slice(-8))).find(Boolean) || core.emailsOf(probe).map((m) => byMail.get(m)).find(Boolean)
          || (!a.crear_aunque_exista || batch.has(key) ? byName.get(key) : null);
        if (same) { skipped.push(same.batch ? `${name}: repetido en la lista` : `${name}: ya existe ${same.name} (#${same.id})`); continue; }
        let by = null;
        if (it.presentado_por != null && it.presentado_por !== '') { try { by = person(it.presentado_por, d, env); } catch (e) { if (!e.tool) throw e; skipped.push(`${name}: ${e.message}`); continue; } }
        const data = contactData(it, name, by, env);
        batch.add(key);
        if (env.dry) { index({ ...data, batch: true }); made.push(name); continue; }
        const row = await env.insert('contact', data);
        index({ ...row, batch: true });
        if (by && !by.stub) await link(row.id, by.id, d, env);
        made.push(`${name} (#${row.id})`);
      }
      if (!made.length) throw fail(`No se creó ninguno. ${skipped.join('; ')}.`);
      const tail = skipped.length ? ` Salteados ${skipped.length}: ${skipped.join('; ')}.` : '';
      if (env.dry) return { text: `Listos para crear ${made.length}: ${made.join(', ')}.${tail}` };
      return { text: `Creados ${made.length}: ${made.join(', ')}.${tail}`, kind: 'contact' };
    },
  },
  {
    name: 'actualizar_contacto', write: true, title: 'Actualizar un contacto',
    description: 'Cambia datos de una persona. Solo se tocan los campos que mandes. ofrece, busca e intereses reemplazan lo que había (para sumar, mandá el texto completo); las notas y las listas se agregan. ritmo_dias fija cada cuánto quiere hablarle el usuario (0 vuelve al ritmo de su cercanía).',
    input_schema: schema({ id: P.id(CONTACT_ID), ofrece: P.s('En qué puede ayudar (reemplaza)'), busca: P.s('Qué busca ahora (reemplaza; vacío = ya no busca nada)'), intereses: P.s('Qué le interesa (reemplaza)'), rubro: P.s('Rubro principal'), rol: P.s('Rol en ese rubro'), empresa: P.s('Empresa'), ciudad: P.s('Ciudad'), pais: P.s('País'), cercania: P.n('De 1 a 5'), ritmo_dias: P.n('Cada cuántos días hablarle: 7, 14, 30, 60, 90, 180, 365 u otro. 0 = según su cercanía'), sin_seguimiento: P.b('true = no avisar nunca que se enfría; false = volver a avisar'), agregar_a_notas: P.s('Texto para sumar al final de las notas'), agregar_a_lista: P.s('Nombre de una lista a la que sumarlo') }, ['id']),
    label(a, d, env) {
      const c = safePerson(a.id, d, env); const ch = []; const __ = T(env);
      if (a.ritmo_dias != null) ch.push(+a.ritmo_dias > 0 ? __('hablarle {0}', core.cadenceLabel(a.ritmo_dias, __)) : __('ritmo según su cercanía'));
      if (a.sin_seguimiento != null) ch.push(a.sin_seguimiento ? __('sin seguimiento') : __('volver a seguirlo'));
      if (a.cercania != null) ch.push(__('cercanía: {0}', __(CLOSE[clamp(a.cercania, 1, 5, 2) - 1])));
      [['busca', 'busca'], ['ofrece', 'ofrece'], ['intereses', 'le interesa'], ['rubro', 'rubro'], ['rol', 'rol'], ['empresa', 'empresa'], ['ciudad', 'ciudad'], ['pais', 'país']].forEach(([k, l]) => { if (a[k] != null) ch.push(__(l + ': {0}', str(a[k], 60) || __('(vacío)'))); });
      if (a.agregar_a_lista) ch.push(__('a la lista "{0}"', str(a.agregar_a_lista, 40)));
      if (a.agregar_a_notas) ch.push(__('nota: {0}', str(a.agregar_a_notas, 70)));
      return `${c ? c.name : __('Contacto')}: ${ch.join(' · ') || __('sin cambios')}`;
    },
    async run(a, d, env) {
      const c = person(a.id, d, env);
      const keys = ['ofrece', 'busca', 'intereses', 'rubro', 'rol', 'empresa', 'ciudad', 'pais', 'cercania', 'ritmo_dias', 'sin_seguimiento', 'agregar_a_notas', 'agregar_a_lista'].filter((k) => a[k] != null);
      if (!keys.length) throw fail('No mandaste ningún campo para cambiar.');
      if (a.ritmo_dias != null && +a.ritmo_dias !== 0 && !core.cadenceDays(a.ritmo_dias)) throw fail('ritmo_dias tiene que ser un número de días entre 1 y 3650 (o 0 para volver al ritmo de su cercanía).');
      if (env.dry || c.stub) { if (!env.dry) throw fail('Ese contacto todavía no existe.'); return { text: `Listo para actualizar a ${c.name}.` }; }
      const row = await env.patch('contact', c.id, (o) => {
        const n = { ...o };
        if (a.ofrece != null) n.canHelp = str(a.ofrece);
        if (a.busca != null) { const s = str(a.busca); if (s !== (o.seeks || '')) n.seeksAt = env.today; n.seeks = s; }
        if (a.intereses != null) n.interests = str(a.intereses);
        if (a.rubro != null || a.rol != null) { const rs = core.jobsOf(o).map((r) => ({ ...r })); if (!rs.length) rs.push({ name: str(a.rubro, 60) || 'Otros', role: '' }); if (a.rubro != null && str(a.rubro, 60)) rs[0].name = str(a.rubro, 60); else if (!rs[0].name) rs[0].name = 'Otros'; if (a.rol != null) rs[0].role = str(a.rol, 80); n.rubros = rs; }
        if (a.empresa != null) n.company = str(a.empresa, 80);
        if (a.ciudad != null) n.city = str(a.ciudad, 80);
        if (a.pais != null) n.country = str(a.pais, 80);
        if (a.cercania != null) n.closeness = clamp(a.cercania, 1, 5, o.closeness || 2);
        if (a.ritmo_dias != null) n.cadence = core.cadenceDays(a.ritmo_dias);
        if (a.sin_seguimiento != null) n.quiet = !!a.sin_seguimiento;
        if (a.ritmo_dias != null && +a.ritmo_dias > 0 && a.sin_seguimiento == null) n.quiet = false;
        if (a.agregar_a_notas) n.notes = [o.notes, str(a.agregar_a_notas, 1000)].filter(Boolean).join('\n');
        if (a.agregar_a_lista) { const t = str(a.agregar_a_lista, 40); if (t && !(o.tags || []).includes(t)) n.tags = [...(o.tags || []), t]; }
        return n;
      });
      if (!row) throw fail('Ese contacto ya no existe.');
      return { text: `Actualizado ${c.name} (#${c.id}): ${keys.join(', ')}.`, id: c.id, kind: 'contact' };
    },
  },
  {
    name: 'registrar_encuentro', write: true, title: 'Registrar un encuentro',
    description: 'Anota que el usuario habló o se vio con una o más personas (cuenta como último contacto: deja de enfriarse). Si quedó algo por hacer, creá además un pendiente con crear_pendiente.',
    input_schema: schema({ contactos: { type: 'array', items: P.id(CONTACT_ID), description: 'Con quiénes fue' }, resumen: P.s('Qué pasó o de qué hablaron'), fecha: P.date('Cuándo fue. Por defecto hoy'), pendiente: P.s('Lo que quedó por hacer, en una línea') }, ['contactos', 'resumen']),
    label: (a, d, env) => T(env)('Registrar encuentro con {0}{1}: {2}', names(a.contactos, d, env), a.fecha ? T(env)(' el {0}', a.fecha) : '', str(a.resumen, 90)),
    async run(a, d, env) {
      const ps = [].concat(a.contactos || []).map((x) => person(x, d, env)); if (!ps.length) throw fail('Falta con quién fue el encuentro.');
      const date = a.fecha ? (isDate(a.fecha) ? a.fecha : null) : env.today; if (!date) throw fail('La fecha tiene que ser YYYY-MM-DD.');
      if (date > env.today) throw fail('Un encuentro no puede ser en el futuro: para algo que va a pasar usá crear_pendiente.');
      if (env.dry) return { text: `Listo para registrar el encuentro con ${ps.map((p) => p.name).join(', ')}.` };
      const row = await env.insert('interaction', { date, contactIds: [...new Set(ps.map((p) => p.id))], summary: str(a.resumen, 2000), pending: str(a.pendiente, 300), source: 'copiloto' });
      return { text: `Encuentro registrado (${date}) con ${ps.map((p) => p.name).join(', ')}.`, id: row.id, kind: 'interaction' };
    },
  },
  {
    name: 'crear_pendiente', write: true, title: 'Crear un pendiente',
    description: 'Anota algo que el usuario quedó en hacer, con fecha y hora opcionales (a esa hora le llega un aviso). Para "escribirle a alguien tal día" poné el contacto y la fecha.',
    input_schema: schema({ titulo: P.s('Qué hay que hacer'), contacto_id: P.id('Opcional: con quién es'), fecha: P.date('Opcional: para cuándo'), hora: P.s('Opcional: hora del aviso, HH:MM (necesita fecha)') }, ['titulo']),
    label: (a, d, env) => `${T(env)('Pendiente: {0}', str(a.titulo, 90))}${a.contacto_id != null && a.contacto_id !== '' ? T(env)(' (con {0})', names([a.contacto_id], d, env)) : ''}${a.fecha ? ' · ' + a.fecha : ''}${a.hora ? ' ' + a.hora : ''}`,
    async run(a, d, env) {
      const title = str(a.titulo, 200); if (!title) throw fail('Falta el título.');
      const c = a.contacto_id != null && a.contacto_id !== '' ? person(a.contacto_id, d, env) : null;
      if (a.fecha && !isDate(a.fecha)) throw fail('La fecha tiene que ser YYYY-MM-DD.');
      if (a.hora && !/^([01]\d|2[0-3]):[0-5]\d$/.test(a.hora)) throw fail('La hora tiene que ser HH:MM.');
      if (a.hora && !a.fecha) throw fail('Para poner hora hace falta la fecha.');
      if (env.dry) return { text: `Listo para crear el pendiente "${title}".` };
      const row = await env.insert('task', { title, contactId: c ? c.id : null, due: a.fecha || '', time: a.hora || '', done: false, source: 'copiloto' });
      return { text: `Pendiente creado: "${title}"${a.fecha ? ' para el ' + a.fecha : ''}.`, id: row.id, kind: 'task' };
    },
  },
  {
    name: 'completar_pendiente', write: true, title: 'Marcar un pendiente como hecho',
    description: 'Marca como hecho un pendiente (su id sale de listar o de agenda_de_hoy).',
    input_schema: schema({ id: P.n('id del pendiente') }, ['id']),
    label: (a, d, env) => { const t = d.task.find((x) => x.id === +a.id); return T(env)('Marcar como hecho: {0}', t ? taskTitle(t, view(d, env), T(env)) : T(env)('pendiente {0}', a.id)); },
    async run(a, d, env) {
      const v = view(d, env); const t = d.task.find((x) => x.id === +a.id && visibleTask(x, v)); if (!t) throw fail(`No hay ningún pendiente con id ${a.id}.`);
      if (t.done) return { text: 'Ese pendiente ya estaba hecho.' };
      if (env.dry) return { text: `Listo para marcar como hecho "${taskTitle(t, v)}".` };
      await env.patch('task', t.id, (o) => ({ ...o, done: true, doneAt: env.today }));
      return { text: `Hecho: "${taskTitle(t, v)}".`, id: t.id, kind: 'task' };
    },
  },
  {
    name: 'crear_pedido', write: true, title: 'Anotar un pedido',
    description: 'Anota algo que alguien de la red (o el propio usuario) necesita, para que la app busque quién lo resuelve.',
    input_schema: schema({ necesidad: P.s('Qué necesita, ej: "un contador que entienda de exportación de servicios"'), de_contacto_id: P.id('Quién lo necesita. Sin esto, el pedido es del usuario') }, ['necesidad']),
    label: (a, d, env) => T(env)('Pedido de {0}: {1}', a.de_contacto_id != null && a.de_contacto_id !== '' ? names([a.de_contacto_id], d, env) : T(env)('vos'), str(a.necesidad, 100)),
    async run(a, d, env) {
      const need = str(a.necesidad, 400); if (!need) throw fail('Falta qué se necesita.');
      const c = a.de_contacto_id != null && a.de_contacto_id !== '' ? person(a.de_contacto_id, d, env) : null;
      if (env.dry) return { text: 'Listo para anotar el pedido.' };
      const row = await env.insert('request', { fromId: c ? c.id : null, need, status: 'abierto', date: env.today });
      return { text: `Pedido anotado: ${need}.`, id: row.id, kind: 'request' };
    },
  },
  {
    name: 'cerrar_pedido', write: true, title: 'Cerrar un pedido',
    description: 'Marca un pedido como resuelto, opcionalmente con quién lo resolvió.',
    input_schema: schema({ id: P.n('id del pedido'), resuelto_por: P.id('Opcional: id del contacto que lo resolvió') }, ['id']),
    label: (a, d, env) => { const r = d.request.find((x) => x.id === +a.id); return T(env)('Cerrar el pedido: {0}{1}', r ? str(r.need, 80) : a.id, a.resuelto_por != null && a.resuelto_por !== '' ? T(env)(' (lo resolvió {0})', names([a.resuelto_por], d, env)) : ''); },
    async run(a, d, env) {
      const r = d.request.find((x) => x.id === +a.id); if (!r) throw fail(`No hay ningún pedido con id ${a.id}.`);
      const by = a.resuelto_por != null && a.resuelto_por !== '' ? person(a.resuelto_por, d, env) : null;
      if (env.dry) return { text: 'Listo para cerrar el pedido.' };
      await env.patch('request', r.id, (o) => ({ ...o, status: 'resuelto', resolvedAt: env.today, ...(by ? { resolvedBy: by.id } : {}) }));
      return { text: `Pedido cerrado: ${str(r.need, 100)}.`, id: r.id, kind: 'request' };
    },
  },
  {
    name: 'registrar_intro', write: true, title: 'Anotar una intro',
    description: 'Anota una presentación entre dos contactos. estado "consultando" (por defecto): el usuario la está armando y les va a preguntar a los dos si quieren (doble opt-in); la app le hace el seguimiento. "hecha": ya los presentó. No manda ningún mensaje: los textos se los das vos al usuario para que los envíe.',
    input_schema: schema({ a: P.id('id de una persona'), b: P.id('id de la otra'), motivo: P.s('Por qué conviene que se conozcan'), tipo: { type: 'string', enum: ['negocio', 'puntual', 'afinidad'], description: 'negocio, puntual (un favor o necesidad concreta) o afinidad. Por defecto negocio' }, estado: { type: 'string', enum: ['consultando', 'hecha'], description: 'Por defecto consultando' } , reintentar: P.b('Solo si el usuario pide explícitamente volver a intentar una intro que ya descartó, pospuso o que no funcionó')}, ['a', 'b', 'motivo']),
    label: (a, d, env) => `${a.estado === 'hecha' ? T(env)('Anotar la intro hecha') : T(env)('Empezar la intro')}: ${names([a.a, a.b], d, env, ' × ')} · ${str(a.motivo, 90)}`,
    async run(a, d, env) {
      const x = person(a.a, d, env), y = person(a.b, d, env); if (x.id === y.id) throw fail('Una intro es entre dos personas distintas.');
      const same = d.intro.filter((i) => pairKey(i.a, i.b) === pairKey(x.id, y.id));
      const prev = same.find((i) => ['propuesta', 'consultando', 'hecha', 'dio_fruto'].includes(i.status));
      if (prev && !x.stub && !y.stub) throw fail(`Ya hay una intro entre ${x.name} y ${y.name} (${prev.status}, intro ${prev.id}).`);
      // lo que el usuario ya descartó, pospuso o probó sin suerte no se vuelve a proponer, salvo que lo pida (reintentar)
      const past = same.find((i) => (i.status === 'pospuesta' && (i.until || '') > env.today) || i.status === 'descartada' || i.status === 'no_funciono');
      if (past && !a.reintentar) throw fail(past.status === 'pospuesta' ? `El usuario pospuso la intro entre ${x.name} y ${y.name} hasta ${past.until}: no la propongas antes, salvo que la pida.` : past.status === 'no_funciono' ? `La intro entre ${x.name} y ${y.name} ya se hizo y no funcionó: no la propongas otra vez, salvo que el usuario lo pida (reintentar).` : `El usuario descartó la intro entre ${x.name} y ${y.name}${past.why === 'sin-sentido' ? ' porque no tenía sentido' : ''}${past.note ? ` (su motivo: "${str(past.note, 200)}")` : ''}: no la propongas otra vez, salvo que lo pida (reintentar).`);
      const status = a.estado === 'hecha' ? 'hecha' : 'consultando';
      if (env.dry) return { text: `Lista para anotar la intro entre ${x.name} y ${y.name}.` };
      const row = await env.insert('intro', { a: x.id, b: y.id, type: ['negocio', 'puntual', 'afinidad'].includes(a.tipo) ? a.tipo : 'negocio', reason: str(a.motivo, 400), date: env.today, status, source: 'copiloto' });
      if (status === 'hecha') await link(x.id, y.id, d, env);
      return { text: `Intro anotada (${status}): ${x.name} × ${y.name}.`, id: row.id, kind: 'intro' };
    },
  },
  {
    name: 'vincular_contactos', write: true, title: 'Anotar que dos personas se conocen',
    description: 'Deja anotado que dos contactos ya se conocen entre sí (aparece como vínculo en el mapa y la app deja de sugerir presentarlos).',
    input_schema: schema({ a: P.id('id de una persona'), b: P.id('id de la otra') }, ['a', 'b']),
    label: (a, d, env) => T(env)('Anotar que se conocen: {0}', names([a.a, a.b], d, env, ' ' + T(env)('y') + ' ')),
    async run(a, d, env) {
      const x = person(a.a, d, env), y = person(a.b, d, env); if (x.id === y.id) throw fail('Tienen que ser dos personas distintas.');
      if (!x.stub && !y.stub && d.relation.some((r) => pairKey(r.a, r.b) === pairKey(x.id, y.id))) return { text: `${x.name} y ${y.name} ya figuraban como conocidos.` };
      if (env.dry) return { text: `Listo para vincular a ${x.name} y ${y.name}.` };
      const row = await link(x.id, y.id, d, env);
      return { text: `Anotado: ${x.name} y ${y.name} se conocen.`, id: row && row.id, kind: 'relation' };
    },
  },
  {
    name: 'anotar_favor', write: true, title: 'Anotar un favor',
    description: 'Anota un favor entre el usuario y un contacto: "di" si el usuario se lo hizo, "recibi" si el contacto se lo hizo al usuario.',
    input_schema: schema({ contacto_id: P.id(CONTACT_ID), direccion: { type: 'string', enum: ['di', 'recibi'], description: 'di = el usuario lo hizo; recibi = se lo hicieron al usuario' }, descripcion: P.s('Qué fue') }, ['contacto_id', 'direccion', 'descripcion']),
    label: (a, d, env) => T(env)(a.direccion === 'recibi' ? 'Favor que te hizo {0}: {1}' : 'Favor que le hiciste a {0}: {1}', names([a.contacto_id], d, env), str(a.descripcion, 90)),
    async run(a, d, env) {
      const c = person(a.contacto_id, d, env); const desc = str(a.descripcion, 300); if (!desc) throw fail('Falta qué favor fue.');
      if (!['di', 'recibi'].includes(a.direccion)) throw fail('direccion tiene que ser "di" o "recibi".');
      if (env.dry) return { text: 'Listo para anotar el favor.' };
      const row = await env.insert('favor', { contactId: c.id, dir: a.direccion, desc, date: env.today });
      return { text: `Favor anotado con ${c.name}.`, id: row.id, kind: 'favor' };
    },
  },
  // ----- Red PRO: la red de agentes (solo si está prendida) -----
  {
    name: 'ver_caminos', write: false, pro: true, title: 'Ver búsquedas en la red de agentes',
    description: 'Red PRO. Las búsquedas del usuario en la red de agentes: qué caminos encontró su agente para llegar a alguien fuera de su red (por quién pasa cada uno, a cuántos saltos, en qué estado está) y cuántos pedidos de otros esperan su respuesta. La persona final no se conoce hasta que todos en el camino aceptan.',
    input_schema: schema({}),
    async run(a, d, env) {
      const st = await env.pro.state(); const lab = { disponible: 'disponible para pedir', elegida: 'pedido, esperando respuesta', aceptada: 'aceptado, le están preguntando a la persona', hecha: 'presentados', fruto: 'dio fruto', sin_fruto: 'no sirvió', rechazada: 'no salió', vencida: 'venció' };
      const out = [`Búsquedas usadas este mes: ${st.quota.used} de ${st.quota.max}.`];
      if (st.inbox.length) out.push(`${st.inbox.length} pedido(s) de otros esperan la respuesta del usuario (se contestan en la app, en Red de agentes).`);
      st.quests.forEach((q) => out.push(`[búsqueda ${q.id}] "${q.need}"${q.standing ? ` (en pie hasta el ${q.standing.until}: el agente vuelve a preguntar una vez por día)` : ''}\n` + (q.offers.length ? q.offers.map((o) => `  - camino ${o.id}: por ${o.by}${o.hops > 1 ? ' y un contacto suyo' : ''} · ${lab[o.state] || o.state}${o.revealed ? ` · es ${o.revealed.target}, presentado por ${o.revealed.holder}` : ''} · ${o.reason}`).join('\n') : '  - todavía sin caminos (si aparece uno, se ve acá)')));
      if (!st.quests.length) out.push('No hay búsquedas abiertas.');
      return { text: out.join('\n') };
    },
  },
  {
    name: 'buscar_camino', write: true, pro: true, title: 'Buscar un camino en la red de agentes',
    description: 'Red PRO. Cuando en la red del usuario no hay nadie que sirva, su agente les pregunta a los agentes de su gente de confianza si llegan a alguien así. Gasta una de sus búsquedas del mes. Usalo solo después de buscar en su propia red con buscar_contactos. Describí a quién se busca en una frase, sin nombres propios.',
    input_schema: schema({ a_quien: P.s('A quién necesita llegar, ej: "alguien que haya abierto operación en México, idealmente fintech"'), para_que: { type: 'string', enum: ['consejo', 'servicio', 'trabajo', 'inversion', 'socio', 'venta'], description: 'Para qué es el pedido, si está claro: pedir un consejo, contratar un servicio, una búsqueda laboral, levantar inversión, encontrar un socio o vender algo. Cada agente descarta solo los tipos de pedido que su dueño no acepta.' }, apuro: { type: 'string', enum: ['ya', 'normal', 'sin_apuro'], description: 'Si apura: "ya" (esta semana), "normal" o "sin_apuro".' }, dejar_en_pie: P.b('Si hoy no hay camino, dejar la búsqueda en pie: el agente vuelve a preguntar una vez por día, hasta 90 días, y avisa si aparece uno. Usalo cuando el usuario no tiene apuro.') }, ['a_quien']),
    label: (a, d, env) => T(env)('Buscar un camino en la red de agentes: {0}', str(a.a_quien, 110)),
    async run(a, d, env) {
      const need = str(a.a_quien, 300); if (need.length < 8) throw fail('Contá un poco más a quién se busca.');
      if (env.dry) return { text: 'Lista para lanzar la búsqueda.' };
      let q; try { q = await env.pro.quest(need, { intent: a.para_que, urgency: a.apuro }); } catch (e) { if (e.status) throw fail(e.message); throw e; }
      let stood = ''; if (a.dejar_en_pie === true) { try { const r = await env.pro.stand(q.id); stood = ` Queda en pie hasta el ${r.standing.until}.`; } catch (e) { if (!e.status) throw e; stood = ' No quedó en pie: ' + e.message; } }
      const mine = (await env.pro.state()).quests.find((x) => x.id === q.id);
      const n = mine ? mine.offers.length : 0;
      const pre = q.existing ? 'Ya había una búsqueda parecida abierta: es esa (no se gastó otra del cupo ni se volvió a preguntar). ' : '';
      return { text: pre + (n ? `Búsqueda lanzada: ${n} camino(s). ${mine.offers.map((o) => `Por ${o.by}${o.hops > 1 ? ' y un contacto suyo' : ''} (${o.reason})`).join(' ')} Se eligen en la app, en Red de agentes.` : 'Búsqueda lanzada. Todavía no hay caminos: algunos agentes le preguntan a su dueño antes de contestar. Aparecen en Red de agentes.') + stood, id: q.id, kind: 'quest' };
    },
  },
];

const clamp = (v, lo, hi, def) => { const n = Math.round(+v); return Number.isFinite(n) && v != null && v !== '' ? Math.min(hi, Math.max(lo, n)) : def; };
// Un contacto por id, o por la referencia de una acción propuesta que todavía no se confirmó ("a1")
function person(v, d, env) {
  if (typeof v === 'string' && /^a\d+$/.test(v.trim())) {
    const ref = v.trim();
    if (env.refs && env.refs.has(ref)) v = env.refs.get(ref);
    else if (env.dry && env.pending && env.pending.has(ref)) return { id: ref, name: env.pending.get(ref), stub: true };
    else throw fail(`"${ref}" no es un contacto: es una acción que todavía no se confirmó (o que no crea un contacto).`);
  }
  const id = Math.trunc(+String(v).replace(/^#/, ''));
  const c = Number.isFinite(id) ? d.contact.find((x) => x.id === id) : null;
  if (!c) throw fail(`No hay ningún contacto con id ${String(v).slice(0, 20)} (o está marcado como privado). Buscalo con buscar_contactos.`);
  return c;
}
const safePerson = (v, d, env) => { try { return person(v, d, env); } catch (_) { return null; } };
const names = (ids, d, env, sep = ', ') => [].concat(ids || []).map((x) => (safePerson(x, d, env) || {}).name || '¿?').join(sep);
async function link(a, b, d, env) {
  if (d.relation.some((r) => pairKey(r.a, r.b) === pairKey(a, b))) return null;
  const row = await env.insert('relation', { a: +a, b: +b, source: 'copiloto', date: env.today });
  d.relation.push(row); return row;
}

const byName = new Map(TOOLS.map((t) => [t.name, t]));
const isWrite = (name) => !!(byName.get(name) || {}).write;
// Corre una herramienta. Devuelve { text, id?, kind?, name? }; los errores "de uso" llegan como { error }.
async function runTool(name, input, env) {
  const t = byName.get(name); if (!t || (t.pro && !env.pro)) return { error: `No existe la herramienta "${name}".` };
  const a = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const missing = (t.input_schema.required || []).filter((k) => a[k] == null || a[k] === '');
  if (missing.length) return { error: `Falta: ${missing.join(', ')}.` };
  try { return await t.run(a, await env.data(), env); } catch (e) { if (e.tool) return { error: e.message }; throw e; }
}
// Renglón que ve el usuario antes de confirmar una acción
async function describe(name, input, env) {
  const t = byName.get(name); if (!t || !t.label) return name;
  try { return t.label(input || {}, await env.data(), env); } catch (_) { return T(env)(t.title); }
}
const forClaude = (pro = false) => TOOLS.filter((t) => pro || !t.pro).map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema }));
const forMcp = (pro = false) => TOOLS.filter((t) => pro || !t.pro).map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.input_schema, annotations: { title: t.title, readOnlyHint: !t.write, destructiveHint: false, idempotentHint: !t.write, openWorldHint: false } }));

module.exports = { TOOLS, runTool, describe, isWrite, forClaude, forMcp };
