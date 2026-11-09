/* Red — lógica pura compartida (navegador: window.RedCore; Node: require('./public/core.js')). */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.RedCore = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- texto ----------
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  // Palabras que no sirven para cruzar gente (demasiado generales)
  const STOP = new Set(('para pero como este esta estos estas tiene tienen sobre entre desde hasta todo toda todos todas cosa cosas algo alguien porque cuando donde quien quienes mucho muchos mucha muchas poco poca otro otra otros otras mismo misma bien solo tambien muy mas menos hace hacer tener puede pueden quiere quieren busca buscan buscando necesita necesitan anda andan algun alguna algunos algunas nuevo nueva nuevos nuevas gente persona personas sabe saber cerca ' +
    'tema temas mundo general varios varias tipo cualquier buen buena buenos buenas mejor ayuda ayudar ayudo contacto contactos conocer conoce conocido gusta gustan interesa ahora siempre veces vez proyecto proyectos negocio negocios empresa empresas trabajo trabajar laburo cosa idea ideas parte area areas sector sectores rubro algo nada mucho').split(' '));
  // Raíz liviana en castellano: saca plurales y la vocal final (abogado/abogada/abogados → abogad) y se queda con 6 letras.
  // Antes se cortaba a 5 letras y se mezclaban palabras distintas ("comercial" con "comer", "construcción" con "constante").
  function stem(w) {
    let s = w;
    if (s.length > 6 && /(ciones|siones)$/.test(s)) s = s.slice(0, -2);
    else if (s.length > 4 && /[^aeiou]es$/.test(s)) s = s.slice(0, -2);
    else if (s.length > 4 && /s$/.test(s)) s = s.slice(0, -1);
    if (s.length > 4 && /[aeo]$/.test(s)) s = s.slice(0, -1);
    return s.length > 6 ? s.slice(0, 6) : s;
  }
  function tokens(s) {
    const out = new Set();
    norm(s).split(/[^a-z0-9ñ]+/).forEach((w) => { if (w.length < 4 || STOP.has(w)) return; const t = stem(w); if (t.length >= 4 && !STOP.has(t)) out.add(t); });
    return out;
  }
  // Palabras por frase, separando la principal (la primera: "LOCAL comercial", "SOCIO comercial") de las que la acompañan.
  // Así "socio comercial" y "arquitectura comercial" no coinciden por el adjetivo.
  function phraseTokens(text) {
    const all = new Set(), head = new Set();
    String(text || '').split(/[,;\n|/]+|\s+y\s+|\s+o\s+/i).forEach((ph) => {
      let first = true;
      norm(ph).split(/[^a-z0-9ñ]+/).forEach((w) => { if (w.length < 4 || STOP.has(w)) return; const t = stem(w); if (t.length < 4 || STOP.has(t)) return; all.add(t); if (first) { head.add(t); first = false; } });
    });
    return { all, head };
  }
  const overlap = (A, B) => { const r = []; A.forEach((t) => B.has(t) && r.push(t)); return r; };

  // ---------- medios de contacto ----------
  const digits = (s) => String(s || '').replace(/\D/g, '');
  const handle = (s) => String(s || '').trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?[^/]+\//i, '').replace(/\/+$/, '');
  const url = (s) => { const v = String(s || '').trim(); return /^https?:\/\//i.test(v) ? v : 'https://' + v; };
  const METHODS = {
    phone: { label: 'Teléfono', input: 'tel', ph: '+54 9 11 5555 5555', href: (v) => (digits(v) ? 'tel:' + String(v).replace(/[^0-9+]/g, '') : null) },
    whatsapp: { label: 'WhatsApp', input: 'tel', ph: '+54 9 11 5555 5555', href: (v) => (digits(v) ? 'https://wa.me/' + digits(v) : null) },
    email: { label: 'Email', input: 'email', ph: 'nombre@mail.com', href: (v) => (/@/.test(v) ? 'mailto:' + String(v).trim() : null) },
    instagram: { label: 'Instagram', input: 'text', ph: '@usuario', href: (v) => (handle(v) ? 'https://instagram.com/' + handle(v) : null) },
    linkedin: { label: 'LinkedIn', input: 'url', ph: 'linkedin.com/in/usuario', href: (v) => (/linkedin\./i.test(v) ? url(v) : handle(v) ? 'https://www.linkedin.com/in/' + handle(v) : null) },
    telegram: { label: 'Telegram', input: 'text', ph: '@usuario', href: (v) => (handle(v) ? 'https://t.me/' + handle(v) : null) },
    x: { label: 'X / Twitter', input: 'text', ph: '@usuario', href: (v) => (handle(v) ? 'https://x.com/' + handle(v) : null) },
    web: { label: 'Web', input: 'url', ph: 'sitio.com', href: (v) => (String(v || '').trim() ? url(v) : null) },
    other: { label: 'Otro', input: 'text', ph: 'Dirección, Signal, etc.', href: () => null },
  };
  // Lista de medios de un contacto. Los contactos viejos solo tienen phone/email.
  function methodsOf(c) {
    if (!c) return [];
    if (Array.isArray(c.methods)) return c.methods.filter((m) => m && String(m.value || '').trim() && METHODS[m.type]);
    const out = [];
    if (c.phone) out.push({ type: 'phone', value: c.phone });
    if (c.email) out.push({ type: 'email', value: c.email });
    return out;
  }
  const methodHref = (m) => (METHODS[m.type] ? METHODS[m.type].href(m.value) : null);
  const firstOf = (c, types) => (methodsOf(c).find((m) => types.includes(m.type)) || {}).value || '';
  const emailsOf = (c) => methodsOf(c).filter((m) => m.type === 'email').map((m) => String(m.value).trim().toLowerCase());
  const phonesOf = (c) => methodsOf(c).filter((m) => m.type === 'phone' || m.type === 'whatsapp').map((m) => digits(m.value)).filter(Boolean);
  // Campos phone/email "principales" que siguen usando el servidor y los mensajes de intro
  const legacyFields = (methods) => ({ phone: firstOf({ methods }, ['whatsapp', 'phone']), email: firstOf({ methods }, ['email']) });
  function mergeMethods(a, b) {
    const seen = new Set(); const out = [];
    [...a, ...b].forEach((m) => { const k = m.type + '|' + (m.type === 'phone' || m.type === 'whatsapp' ? digits(m.value).slice(-8) : norm(m.value).trim()); if (seen.has(k)) return; seen.add(k); out.push(m); });
    return out;
  }

  // ---------- cumpleaños ----------
  // Guardamos "YYYY-MM-DD" o "--MM-DD" (sin año). Acepta dd/mm, dd/mm/aaaa, aaaa-mm-dd, --mmdd.
  // monthFirst: fechas M/D/AAAA (Outlook). Años de 2 dígitos: los que todavía no pasaron son del siglo anterior.
  function parseBirthday(s, monthFirst = false) {
    const v = String(s || '').trim(); if (!v) return '';
    let m = v.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
    let y, mo, d;
    if (m) {
      [d, mo] = monthFirst ? [+m[2], +m[1]] : [+m[1], +m[2]]; y = m[3] ? +m[3] : null;
      if (y === 0 && d === 0) return ''; // Outlook usa 0/0/00 para "sin fecha"
      if (y != null && y < 100) y += y > new Date().getFullYear() % 100 ? 1900 : 2000;
    }
    else if ((m = v.match(/^(\d{4})(?:-(\d{1,2})-(\d{1,2})|(\d{2})(\d{2}))/))) { y = +m[1]; mo = +(m[2] || m[4]); d = +(m[3] || m[5]); }
    else if ((m = v.match(/^--(\d{2})-?(\d{2})$/))) { mo = +m[1]; d = +m[2]; y = null; }
    else return null;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const mm = String(mo).padStart(2, '0'), dd = String(d).padStart(2, '0');
    return y ? `${y}-${mm}-${dd}` : `--${mm}-${dd}`;
  }
  const fmtBirthday = (b) => { if (!b) return ''; const [, y, m, d] = b.match(/^(\d{4}|-)-?(\d{2})-(\d{2})$/) || []; return m ? `${+d}/${+m}${y && y !== '-' ? '/' + y : ''}` : ''; };
  // Próximos cumpleaños en `days` días (incluye hoy). todayStr: YYYY-MM-DD
  function upcomingBirthdays(contacts, todayStr, days = 14) {
    const [ty, tm, td] = todayStr.split('-').map(Number); const t0 = Date.UTC(ty, tm - 1, td);
    const out = [];
    contacts.forEach((c) => {
      const m = String(c.birthday || '').match(/^(\d{4}|-)-?(\d{2})-(\d{2})$/); if (!m) return;
      const mo = +m[2], d = +m[3];
      let when = Date.UTC(ty, mo - 1, d); if (when < t0) when = Date.UTC(ty + 1, mo - 1, d);
      const inDays = Math.round((when - t0) / 864e5);
      if (inDays <= days) out.push({ c, inDays, age: m[1] !== '-' ? new Date(when).getUTCFullYear() - +m[1] : null });
    });
    return out.sort((a, b) => a.inDays - b.inDays);
  }

  // ---------- importar ----------
  function unfoldVcf(text) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n'); const out = [];
    // vCard 2.1 (Android): los valores QUOTED-PRINTABLE siguen en la línea siguiente si terminan en "="
    for (let i = 0; i < lines.length; i++) {
      let l = lines[i];
      if (/;ENCODING=QUOTED-PRINTABLE[;:]/i.test(l.slice(0, l.indexOf(':') + 1))) while (l.endsWith('=') && i + 1 < lines.length) l = l.slice(0, -1) + lines[++i];
      out.push(l);
    }
    return out;
  }
  function decodeQP(v, charset) {
    const bytes = []; for (let i = 0; i < v.length; i++) { if (v[i] === '=' && /^[0-9A-F]{2}$/i.test(v.substr(i + 1, 2))) { bytes.push(parseInt(v.substr(i + 1, 2), 16)); i += 2; } else bytes.push(v.charCodeAt(i) & 255); }
    try { return new TextDecoder(charset || 'utf-8').decode(new Uint8Array(bytes)); } catch (_) { return new TextDecoder('utf-8').decode(new Uint8Array(bytes)); }
  }
  const vUnesc = (s) => String(s || '').replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
  function parseVcf(text) {
    const out = []; let cur = null;
    unfoldVcf(text).forEach((line) => {
      const L = line.trim(); if (!L) return;
      if (/^BEGIN:VCARD$/i.test(L)) { cur = { name: '', methods: [], rubros: [], notes: '', birthday: '' }; return; }
      if (/^END:VCARD$/i.test(L)) { if (cur && (cur.name || cur.methods.length)) { if (!cur.name) cur.name = cur.methods[0].value; out.push(cur); } cur = null; return; }
      if (!cur) return;
      const i = L.indexOf(':'); if (i < 0) return;
      const head = L.slice(0, i); let val = L.slice(i + 1);
      if (/ENCODING=QUOTED-PRINTABLE/i.test(head)) val = decodeQP(val, (head.match(/CHARSET=([^;:]+)/i) || [])[1]);
      const key = head.split(';')[0].replace(/^item\d+\./i, '').toUpperCase(); const params = head.toUpperCase();
      if (key === 'FN') cur.name = vUnesc(val);
      else if (key === 'N' && !cur.name) { const [last, first, middle] = val.split(';').map(vUnesc); cur.name = [first, middle, last].filter(Boolean).join(' '); }
      else if (key === 'TEL') cur.methods.push({ type: 'phone', value: vUnesc(val).replace(/^tel:/i, ''), label: /WORK/.test(params) ? 'trabajo' : /HOME/.test(params) ? 'casa' : '' });
      else if (key === 'EMAIL') cur.methods.push({ type: 'email', value: vUnesc(val).replace(/^mailto:/i, '') });
      else if (key === 'URL' || key === 'X-SOCIALPROFILE') {
        const v = vUnesc(val); const t = /linkedin/i.test(v + params) ? 'linkedin' : /instagram/i.test(v + params) ? 'instagram' : /t\.me|telegram/i.test(v + params) ? 'telegram' : /twitter|x\.com/i.test(v + params) ? 'x' : 'web';
        cur.methods.push({ type: t, value: v });
      }
      else if (key === 'ORG') { const o = vUnesc(val.split(';')[0]); if (o) cur.rubros.push({ name: o, role: '' }); }
      else if (key === 'TITLE') { if (cur.rubros[0]) cur.rubros[0].role = vUnesc(val); else cur.rubros.push({ name: '', role: vUnesc(val) }); }
      else if (key === 'BDAY') cur.birthday = parseBirthday(val.replace(/T.*$/, '')) || '';
      else if (key === 'ADR' && !cur.city && !cur.country) { const a = val.split(';').map(vUnesc); cur.city = (a[3] || '').trim(); cur.country = (a[6] || '').trim(); }
      else if (key === 'NOTE') cur.notes = vUnesc(val);
    });
    return out.map((c) => ({ ...c, rubros: c.rubros.filter((r) => r.name) }));
  }
  function csvRows(text) {
    const rows = []; let row = [], f = '', q = false; const s = String(text || '').replace(/^\uFEFF/, '');
    const first = s.split(/\r?\n/, 1)[0] || ''; const sep = !first.includes(',') && first.includes(';') ? ';' : ',';
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (q) { if (ch === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
      else if (ch === '"') q = true;
      else if (ch === sep) { row.push(f); f = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
      else f += ch;
    }
    if (f || row.length) { row.push(f); rows.push(row); }
    return rows.filter((r) => r.some((x) => String(x).trim()));
  }
  // CSV de Google Contacts, Outlook o genérico (nombre, email, teléfono, empresa, cargo, cumpleaños, notas)
  function parseCsv(text) {
    const rows = csvRows(text); if (rows.length < 2) return [];
    const H = rows[0].map((h) => norm(h).trim());
    const find = (re) => H.map((h, i) => (re.test(h) && !/(label|type|tipo|display|phonetic|fonetic|yomi)/.test(h) ? i : -1)).filter((i) => i >= 0);
    const outlook = H.includes('e-mail address');
    const col = { first: find(/^(first name|given name|nombre)$/), middle: find(/^(middle name|additional name)$/), last: find(/^(last name|family name|apellido)$/), full: find(/^(name|full name|display name|nombre completo|contacto)$/),
      email: find(/(e-?mail|correo)/), phone: find(/(phone|tel|celular|movil|mobile|whatsapp)/).filter((i) => !/fax|pager/.test(H[i])),
      org: find(/^(organization( 1)? ?-? ?name|organization name|company|empresa|organizacion)$/), title: find(/^(organization( 1)? ?-? ?title|organization title|job title|cargo|puesto|title)$/),
      bday: find(/^(birthday|cumpleanos|fecha de nacimiento)$/), notes: find(/^(notes|notas)$/), web: find(/(website|web|url)/),
      city: find(/^((address \d+|home|business|other) ?-? ?)?(city|ciudad|localidad)$/), country: find(/^((address \d+|home|business|other) ?-? ?)?(country|country\/region|pais)$/) };
    const get = (r, is) => is.map((i) => String(r[i] || '').trim()).filter(Boolean);
    return rows.slice(1).map((r) => {
      const name = get(r, col.full)[0] || [get(r, col.first)[0], get(r, col.middle)[0], get(r, col.last)[0]].filter(Boolean).join(' ');
      const methods = [];
      get(r, col.phone).forEach((v) => v.split(/\s*:::\s*/).forEach((p) => p && methods.push({ type: 'phone', value: p })));
      get(r, col.email).forEach((v) => v.split(/\s*:::\s*/).forEach((e) => e && methods.push({ type: 'email', value: e })));
      get(r, col.web).forEach((v) => methods.push({ type: /linkedin/i.test(v) ? 'linkedin' : 'web', value: v }));
      const org = get(r, col.org)[0], title = get(r, col.title)[0];
      return { name: name || (methods[0] && methods[0].value) || '', methods, rubros: org ? [{ name: org, role: title || '' }] : [], birthday: parseBirthday(get(r, col.bday)[0], outlook) || '', notes: get(r, col.notes)[0] || '', city: get(r, col.city)[0] || '', country: get(r, col.country)[0] || '' };
    }).filter((c) => c.name);
  }

  // ---------- duplicados ----------
  // Devuelve pares [a, b, motivo] de posibles duplicados (mismo nombre, teléfono o email).
  function findDuplicates(contacts, candidates) {
    const pool = candidates || contacts; const out = []; const seen = new Set();
    const keyName = (c) => norm(c.name).replace(/[^a-z0-9ñ ]/g, '').replace(/\s+/g, ' ').trim();
    const idx = { name: new Map(), phone: new Map(), email: new Map() };
    contacts.forEach((c) => {
      const n = keyName(c); if (n.length > 2) (idx.name.get(n) || idx.name.set(n, []).get(n)).push(c);
      phonesOf(c).forEach((p) => { if (p.length >= 8) { const k = p.slice(-8); (idx.phone.get(k) || idx.phone.set(k, []).get(k)).push(c); } });
      emailsOf(c).forEach((e) => (idx.email.get(e) || idx.email.set(e, []).get(e)).push(c));
    });
    pool.forEach((c) => {
      const hits = [];
      (idx.name.get(keyName(c)) || []).forEach((x) => hits.push([x, 'mismo nombre']));
      phonesOf(c).forEach((p) => p.length >= 8 && (idx.phone.get(p.slice(-8)) || []).forEach((x) => hits.push([x, 'mismo teléfono'])));
      emailsOf(c).forEach((e) => (idx.email.get(e) || []).forEach((x) => hits.push([x, 'mismo email'])));
      hits.forEach(([x, why]) => {
        if (x === c || (x.id != null && x.id === c.id)) return;
        const k = candidates ? (c.name + '|' + x.id) : [x.id, c.id].sort((p, q) => p - q).join('-');
        if (seen.has(k)) return; seen.add(k); out.push([c, x, why]);
      });
    });
    return out;
  }

  // ---------- grafo ----------
  function betweenness(adj) {
    const V = [...adj.keys()]; const CB = new Map(V.map((v) => [v, 0]));
    V.forEach((s) => {
      const St = [], P = new Map(V.map((v) => [v, []])), sig = new Map(V.map((v) => [v, 0])), d = new Map(V.map((v) => [v, -1]));
      sig.set(s, 1); d.set(s, 0); const Q = [s]; let h = 0;
      while (h < Q.length) { const v = Q[h++]; St.push(v); adj.get(v).forEach((w) => { if (d.get(w) < 0) { Q.push(w); d.set(w, d.get(v) + 1); } if (d.get(w) === d.get(v) + 1) { sig.set(w, sig.get(w) + sig.get(v)); P.get(w).push(v); } }); }
      const dl = new Map(V.map((v) => [v, 0]));
      while (St.length) { const w = St.pop(); P.get(w).forEach((v) => dl.set(v, dl.get(v) + (sig.get(v) / sig.get(w)) * (1 + dl.get(w)))); if (w !== s) CB.set(w, CB.get(w) + dl.get(w)); }
    });
    return CB;
  }
  // Camino más cálido desde vos (id 0). Vos→c cuesta 6-cercanía; vínculo entre contactos cuesta 2.
  function warmPath(contacts, adj, targetId) {
    const dist = new Map([[0, 0]]), prev = new Map(), done = new Set();
    const neighbors = (v) => (v === 0 ? contacts.map((c) => [c.id, 6 - (c.closeness || 2)]) : [...(adj.get(v) || [])].map((w) => [w, 2]));
    for (;;) {
      let u = null, best = Infinity; dist.forEach((d, v) => { if (!done.has(v) && d < best) { best = d; u = v; } });
      if (u === null || u === +targetId) break; done.add(u);
      neighbors(u).forEach(([w, cost]) => { const nd = best + cost; if (nd < (dist.get(w) ?? Infinity)) { dist.set(w, nd); prev.set(w, u); } });
    }
    if (!dist.has(+targetId)) return null;
    const path = [+targetId]; while (path[0] !== 0) path.unshift(prev.get(path[0]));
    return { path, cost: dist.get(+targetId) };
  }

  // ---------- geometría del mapa ----------
  const r1 = (v) => Math.round(v * 10) / 10;
  // Curva suave entre dos puntos que se dobla hacia (cx, cy); cuanto más lejos están, más se dobla.
  function quad(x1, y1, x2, y2, cx, cy, fmax = 0.55) {
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2; const f = Math.min(fmax, Math.hypot(x2 - x1, y2 - y1) / 420);
    const qx = mx + (cx - mx) * f, qy = my + (cy - my) * f;
    return { d: `M${r1(x1)} ${r1(y1)} Q${r1(qx)} ${r1(qy)} ${r1(x2)} ${r1(y2)}`, mx: r1(0.25 * x1 + 0.5 * qx + 0.25 * x2), my: r1(0.25 * y1 + 0.5 * qy + 0.25 * y2) };
  }
  // Sector de corona circular (para teñir cada rubro en los anillos)
  function annular(cx, cy, ri, ro, a1, a2) {
    const p = (r, a) => `${r1(cx + r * Math.cos(a))} ${r1(cy + r * Math.sin(a))}`; const lg = a2 - a1 > Math.PI ? 1 : 0;
    return `M${p(ro, a1)} A${ro} ${ro} 0 ${lg} 1 ${p(ro, a2)} L${p(ri, a2)} A${ri} ${ri} 0 ${lg} 0 ${p(ri, a1)} Z`;
  }
  // Ubica etiquetas sin que se pisen entre sí ni con los nodos. items: {id,x,y,r,text,size,force}, ordenados por prioridad.
  // Prueba abajo, arriba, derecha e izquierda; si no entra y no es obligatoria, la oculta.
  function placeLabels(items, bounds, reserved = []) {
    const placed = reserved.slice(); const out = new Map();
    const hitBox = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const hitCircle = (n, b) => { const dx = n.x - Math.max(b.x, Math.min(n.x, b.x + b.w)), dy = n.y - Math.max(b.y, Math.min(n.y, b.y + b.h)); return dx * dx + dy * dy < n.r * n.r; };
    for (const it of items) {
      const w = String(it.text).length * it.size * 0.56 + 2, h = it.size + 1;
      const cands = [[it.x, it.y + it.r + it.size + 1, 'middle'], [it.x, it.y - it.r - 3, 'middle'], [it.x + it.r + 3, it.y + it.size / 2 - 1, 'start'], [it.x - it.r - 3, it.y + it.size / 2 - 1, 'end']];
      let got = null;
      for (const [x, y, anchor] of cands) {
        const box = { x: anchor === 'middle' ? x - w / 2 : anchor === 'start' ? x : x - w, y: y - it.size, w, h };
        if (bounds && (box.x < bounds[0] || box.y < bounds[1] || box.x + box.w > bounds[2] || box.y + box.h > bounds[3])) continue;
        if (placed.some((p) => hitBox(p, box)) || items.some((n) => n !== it && hitCircle(n, box))) continue;
        got = { x: r1(x), y: r1(y), anchor, box }; break;
      }
      if (!got && it.force) { const y = it.y + it.r + it.size + 1; got = { x: r1(it.x), y: r1(y), anchor: 'middle', box: { x: it.x - w / 2, y: y - it.size, w, h } }; }
      if (got) { placed.push(got.box); out.set(it.id, got); }
    }
    return out;
  }
  // Burbujas alrededor de un centro, con espacio proporcional a su tamaño. sizes: radios. Devuelve [{x,y,r}].
  function bubbleRing(sizes, cx, cy, R, gap = 14) {
    const need = sizes.reduce((s, r) => s + 2 * r + gap, 0); const k = Math.min(1, (2 * Math.PI * R) / (need || 1));
    let a = -Math.PI / 2; const tot = sizes.reduce((s, r) => s + 2 * r * k + gap, 0);
    return sizes.map((r) => { const span = (2 * Math.PI * (2 * r * k + gap)) / (tot || 1); const m = a + span / 2; a += span; return { x: r1(cx + R * Math.cos(m)), y: r1(cy + R * Math.sin(m)), r: r1(r * k), a: m }; });
  }
  // Contactos acumulados por mes (para la curva de evolución). months: ['2025-01', …]
  const cumulative = (dates, months) => months.map((m) => dates.filter((d) => String(d).slice(0, 7) <= m).length);

  // Pares que vale la pena evaluar para una intro: comparten alguna palabra entre lo que uno ofrece y el otro busca
  // o le interesa, o intereses en común. items: [{id, o:Set, s:Set, i:Set}] → [[idA, idB], …]
  function candidatePairs(items) {
    const idx = { s: new Map(), i: new Map() }; const add = (m, t, id) => { if (!m.has(t)) m.set(t, []); m.get(t).push(id); };
    items.forEach((x) => { x.s.forEach((t) => add(idx.s, t, x.id)); x.i.forEach((t) => add(idx.i, t, x.id)); });
    const seen = new Set(); const out = [];
    const pair = (a, b) => { if (a === b) return; const k = a < b ? a + '-' + b : b + '-' + a; if (seen.has(k)) return; seen.add(k); out.push(a < b ? [a, b] : [b, a]); };
    items.forEach((x) => {
      x.o.forEach((t) => { (idx.s.get(t) || []).forEach((y) => pair(x.id, y)); (idx.i.get(t) || []).forEach((y) => pair(x.id, y)); });
      x.i.forEach((t) => (idx.i.get(t) || []).forEach((y) => pair(x.id, y)));
    });
    return out;
  }

  // ---------- qué tan buena es una intro ----------
  // Exigencia de las sugerencias: cuánto tiene que coincidir para proponer una intro.
  const SUG_LEVELS = {
    // biz: puntaje mínimo de "ofrece ↔ busca"; soft: de intereses/"le interesa", con al menos `minSoft` coincidencias distintas
    estricta: { biz: 4.5, soft: 4.5, minSoft: 2, need: 1.6, ai: 7 },
    normal: { biz: 2.4, soft: 3, minSoft: 2, need: 1.1, ai: 6 },
    amplia: { biz: 1.2, soft: 0.8, minSoft: 1, need: 0.5, ai: 4 },
  };
  // Peso de una palabra según cuánta gente la tiene: rara = específica = vale más; la tiene media red = vale poco.
  function tokenWeights(items) {
    const df = new Map(); items.forEach((x) => new Set([...x.o, ...x.s, ...x.i]).forEach((t) => df.set(t, (df.get(t) || 0) + 1)));
    const N = items.length;
    return (t) => Math.min(2.5, Math.max(0.4, Math.log((N + 1) / ((df.get(t) || 0) + 0.5))));
  }
  // Coincidencias entre dos personas (ta, tb: {o, s, i} = ofrece, busca, le interesa) y si alcanzan para sugerir la intro.
  // Lo que uno ofrece y el otro busca es lo que más pesa; "le interesa" o intereses en común piden al menos 2 coincidencias.
  function matchPair(ta, tb, w, level = 'normal') {
    const L = SUG_LEVELS[level] || SUG_LEVELS.normal;
    // palabra principal en las dos frases: vale entero; en una sola: 0,6; solo como acompañante en ambas: 0,35
    const isHead = (H, t) => (H ? H.has(t) : true);
    const sum = (arr, H1, H2) => arr.reduce((acc, t) => acc + w(t) * (isHead(H1, t) && isHead(H2, t) ? 1 : isHead(H1, t) || isHead(H2, t) ? 0.6 : 0.35), 0);
    const ab = overlap(ta.o, tb.s), ba = overlap(tb.o, ta.s), ai = overlap(ta.o, tb.i), bi = overlap(tb.o, ta.i), shared = overlap(ta.i, tb.i);
    const biz = 3 * (sum(ab, ta.oh, tb.sh) + sum(ba, tb.oh, ta.sh)), help = sum(ai, ta.oh, tb.ih) + sum(bi, tb.oh, ta.ih), aff = 0.8 * sum(shared, ta.ih, tb.ih);
    const distinct = new Set([...ab, ...ba, ...ai, ...bi, ...shared]).size;
    const ok = biz >= L.biz || (help + aff >= L.soft && distinct >= L.minSoft);
    return { ab, ba, ai, bi, shared, score: biz + help + aff, ok };
  }

  // Palabras que hicieron coincidir a dos personas (para aprender de lo que descartás o de lo que funcionó)
  const matchTokens = (m) => [...new Set([...(m.ab || []), ...(m.ba || []), ...(m.ai || []), ...(m.bi || []), ...(m.shared || [])])].slice(0, 20);
  // Aprendizaje: cada sugerencia descartada por "no tiene sentido" baja el peso de sus palabras (×0.6, mínimo 0.2);
  // cada intro que dio fruto lo sube (×1.15, máximo 1.5)
  function learnedWeights(intros) {
    const f = new Map();
    (intros || []).forEach((i) => {
      const k = i.status === 'descartada' && i.why === 'sin-sentido' ? 0.6 : i.status === 'dio_fruto' ? 1.15 : 0;
      if (!k || !Array.isArray(i.tokens)) return;
      i.tokens.forEach((t) => f.set(t, Math.min(1.5, Math.max(0.2, (f.get(t) || 1) * k))));
    });
    const fn = (t) => f.get(t) || 1;
    fn.entries = [...f.entries()]; // para mostrar qué aprendió
    return fn;
  }
  // vCard 3.0 para pasar un contacto (sin notas: solo nombre, rubro y medios de contacto)
  function buildVcard(c) {
    const e = (v) => String(v || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
    const name = String(c.name || '').trim(); const parts = name.split(/\s+/);
    const last = parts.length > 1 ? parts.slice(-1)[0] : ''; const first = parts.length > 1 ? parts.slice(0, -1).join(' ') : name;
    const L = ['BEGIN:VCARD', 'VERSION:3.0', 'FN:' + e(name), `N:${e(last)};${e(first)};;;`];
    const r = (c.rubros || []).find((x) => x && x.name);
    if (r) { L.push('ORG:' + e(r.name)); if (r.role) L.push('TITLE:' + e(r.role)); }
    methodsOf(c).forEach((m) => {
      if (m.type === 'phone' || m.type === 'whatsapp') L.push(`TEL;TYPE=${m.type === 'whatsapp' ? 'CELL' : 'VOICE'}:${e(m.value)}`);
      else if (m.type === 'email') L.push('EMAIL;TYPE=INTERNET:' + e(m.value));
      else { const h = methodHref(m); if (h) L.push('URL:' + e(h)); }
    });
    if (c.city || c.country) L.push(`ADR:;;;${e(c.city)};;;${e(c.country)}`);
    L.push('END:VCARD');
    return L.join('\r\n') + '\r\n';
  }
  // Dónde vive un contacto: "Madrid, España"; y si dos comparten ciudad o solo país
  const placeOf = (c) => [c && c.city, c && c.country].map((x) => String(x || '').trim()).filter(Boolean).join(', ');
  function samePlace(a, b) {
    const n = (x) => norm(String(x || '')).trim();
    if (n(a.city) && n(a.city) === n(b.city) && (!n(a.country) || !n(b.country) || n(a.country) === n(b.country))) return 'city';
    if (n(a.country) && n(a.country) === n(b.country)) return 'country';
    return '';
  }
  return { placeOf, samePlace, matchTokens, learnedWeights, buildVcard, phraseTokens, stem, SUG_LEVELS, tokenWeights, matchPair, candidatePairs, quad, annular, placeLabels, bubbleRing, cumulative, norm, tokens, overlap, digits, METHODS, methodsOf, methodHref, emailsOf, phonesOf, legacyFields, mergeMethods, parseBirthday, fmtBirthday, upcomingBirthdays, parseVcf, parseCsv, csvRows, findDuplicates, betweenness, warmPath };
});
