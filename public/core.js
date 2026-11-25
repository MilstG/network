/* Red — lógica pura compartida (navegador: window.RedCore; Node: require('./public/core.js')). */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const m = factory(node ? require('./i18n.js').__ : root.__);
  if (node) module.exports = m;
  else root.RedCore = m;
})(typeof self !== 'undefined' ? self : this, function (__) {
  'use strict';

  // ---------- texto ----------
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  // Palabras que no sirven para cruzar gente (demasiado generales)
  const STOP = new Set(('para pero como este esta estos estas tiene tienen sobre entre desde hasta todo toda todos todas cosa cosas algo alguien porque cuando donde quien quienes mucho muchos mucha muchas poco poca otro otra otros otras mismo misma bien solo tambien muy mas menos hace hacer tener puede pueden quiere quieren busca buscan buscando necesita necesitan anda andan algun alguna algunos algunas nuevo nueva nuevos nuevas gente persona personas sabe saber cerca ' +
    'tema temas mundo general varios varias tipo cualquier buen buena buenos buenas mejor ayuda ayudar ayudo contacto contactos conocer conoce conocido gusta gustan interesa ahora siempre veces vez proyecto proyectos negocio negocios empresa empresas trabajo trabajar laburo cosa idea ideas parte area areas sector sectores rubro algo nada mucho' +
    // y las del inglés, para quien carga su red en inglés
    ' with that this these those from have been were will would could should about into over under after before when where what which while their there they them your yours need needs needing looking look want wants help helps helping some more most very just also only other others work works working business businesses company companies people person thing things good great well know knows like likes interested interest anything something someone anyone everything').split(' '));
  // Raíz liviana en castellano: saca plurales y la vocal final (abogado/abogada/abogados → abogad) y se queda con 6 letras.
  // Antes se cortaba a 5 letras y se mezclaban palabras distintas ("comercial" con "comer", "construcción" con "constante").
  // Palabras que al cortarlas chocaban con otra distinta ("marketplace" quedaba igual que "marketing")
  const STEM_FIX = { marketplace: 'mktplc', marketplaces: 'mktplc' };
  function stem(w) {
    if (STEM_FIX[w]) return STEM_FIX[w];
    let s = w;
    if (s.length > 6 && /(ciones|siones)$/.test(s)) s = s.slice(0, -2);
    else if (s.length > 4 && /[^aeiou]es$/.test(s)) s = s.slice(0, -2);
    else if (s.length > 4 && /s$/.test(s)) s = s.slice(0, -1);
    if (s.length > 4 && /[aeo]$/.test(s)) s = s.slice(0, -1);
    return s.length > 6 ? s.slice(0, 6) : s;
  }
  // Frases hechas que nombran otra cosa que sus palabras sueltas: "atención al cliente" es un oficio (soporte), no
  // tener ni conseguir clientes. Se llevan a una sola palabra para que no crucen con quien "busca clientes".
  const PHRASE_FIX = [
    [/\b(atencion|servicios?|soporte|asistencia|experiencia|trato)\s+(al?|del?|con|para)\s+(el\s+|los\s+)?(clientes?|publico|usuarios?|consumidor(es)?)\b/g, ' atclient '],
    [/\bcustomer\s+(service|support|success|care|experience)\b/g, ' atclient '],
  ];
  const phrased = (n) => PHRASE_FIX.reduce((t, [re, to]) => t.replace(re, to), n);
  function tokens(s) {
    const out = new Set();
    phrased(norm(s)).split(/[^a-z0-9ñ]+/).forEach((w) => { if (w.length < 4 || STOP.has(w)) return; const t = stem(w); if (t.length >= 4 && !STOP.has(t)) out.add(t); });
    return out;
  }
  // Palabras por frase, separando la principal (la primera: "LOCAL comercial", "SOCIO comercial") de las que la acompañan.
  // Así "socio comercial" y "arquitectura comercial" no coinciden por el adjetivo.
  // Lo que viene después de una negación no cuenta: "ya no busca socio" no es buscar socio.
  const NEG = /(^|\s)(ya no|no|nunca|tampoco|ni|dejo de|dejaron de)\s/;
  const affirmed = (p) => { const m = p.search(NEG); return m < 0 ? p : p.slice(0, m); };
  function phraseTokens(text) {
    const all = new Set(), head = new Set();
    String(text || '').split(/[,;\n|/]+|\s+y\s+|\s+o\s+/i).forEach((ph) => {
      let first = true;
      affirmed(phrased(norm(ph))).split(/[^a-z0-9ñ]+/).forEach((w) => { if (w.length < 4 || STOP.has(w)) return; const t = stem(w); if (t.length < 4 || STOP.has(t)) return; all.add(t); if (first) { head.add(t); first = false; } });
    });
    return { all, head };
  }
  const overlap = (A, B) => { const r = []; A.forEach((t) => B.has(t) && r.push(t)); return r; };

  // ---------- medios de contacto ----------
  const digits = (s) => String(s || '').replace(/\D/g, '');
  const handle = (s) => String(s || '').trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?[^/]+\//i, '').replace(/\/+$/, '');
  const url = (s) => { const v = String(s || '').trim(); return /^https?:\/\//i.test(v) ? v : 'https://' + v; };
  const METHODS = {
    phone: { label: __('Teléfono'), input: 'tel', ph: __('Ej: +54 9 11 5555 5555'), href: (v) => (digits(v) ? 'tel:' + String(v).replace(/[^0-9+]/g, '') : null) },
    whatsapp: { label: 'WhatsApp', input: 'tel', ph: __('Ej: +54 9 11 5555 5555'), href: (v) => (digits(v) ? 'https://wa.me/' + digits(v) : null) },
    email: { label: 'Email', input: 'email', ph: __('Ej: nombre@mail.com'), href: (v) => (/@/.test(v) ? 'mailto:' + String(v).trim() : null) },
    instagram: { label: 'Instagram', input: 'text', ph: '@usuario', href: (v) => (handle(v) ? 'https://instagram.com/' + handle(v) : null) },
    linkedin: { label: 'LinkedIn', input: 'url', ph: 'linkedin.com/in/usuario', href: (v) => (/linkedin\./i.test(v) ? url(v) : handle(v) ? 'https://www.linkedin.com/in/' + handle(v) : null) },
    telegram: { label: 'Telegram', input: 'text', ph: '@usuario', href: (v) => (handle(v) ? 'https://t.me/' + handle(v) : null) },
    x: { label: 'X / Twitter', input: 'text', ph: '@usuario', href: (v) => (handle(v) ? 'https://x.com/' + handle(v) : null) },
    web: { label: 'Web', input: 'url', ph: 'sitio.com', href: (v) => (String(v || '').trim() ? url(v) : null) },
    other: { label: __('Otro'), input: 'text', ph: __('Dirección, Signal, etc.'), href: () => null },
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
  // Por dónde prefiere que le escriban (texto libre: "WhatsApp", "mail, después de las 18") → el medio al que apunta, o ''
  const PREF_RE = [['whatsapp', /whats\s?app|\bwh?a(pp)?\b|\bwpp\b|\bwsp\b/], ['email', /mail|correo/], ['linkedin', /linkedin/], ['telegram', /telegram/], ['instagram', /instagram|\big\b/], ['x', /twitter|\bx\b/], ['phone', /llam|telefono|\btel\b|celular|phone|call/]];
  const PREF_OPTIONS = ['WhatsApp', __('Llamada'), 'Mail', 'LinkedIn', 'Telegram', 'Instagram'];
  const prefType = (s) => { const t = norm(s); const hit = t.trim() && PREF_RE.find(([, re]) => re.test(t)); return hit ? hit[0] : ''; };
  // El medio preferido de un contacto, si lo tiene cargado (WhatsApp y teléfono valen uno por el otro)
  const prefMethod = (c) => { const t = prefType(c && c.contactPref); if (!t) return null; const ms = methodsOf(c); const alt = t === 'whatsapp' ? 'phone' : t === 'phone' ? 'whatsapp' : ''; return ms.find((m) => m.type === t) || (alt && ms.find((m) => m.type === alt)) || null; };
  const methodHref = (m) => (METHODS[m.type] ? METHODS[m.type].href(m.value) : null);
  const firstOf = (c, types) => (methodsOf(c).find((m) => types.includes(m.type)) || {}).value || '';
  const emailsOf = (c) => methodsOf(c).filter((m) => m.type === 'email').map((m) => String(m.value).trim().toLowerCase());
  const phonesOf = (c) => methodsOf(c).filter((m) => m.type === 'phone' || m.type === 'whatsapp').map((m) => digits(m.value)).filter(Boolean);
  // Campos phone/email "principales" que siguen usando el servidor y los mensajes de intro
  const legacyFields = (methods) => ({ phone: firstOf({ methods }, ['whatsapp', 'phone']), email: firstOf({ methods }, ['email']) });
  function mergeMethods(a, b) {
    const seen = new Set(); const out = [];
    [...a, ...b].forEach((m) => { const k = m.type + '|' + (m.type === 'phone' || m.type === 'whatsapp' ? digits(m.value).slice(-8) : (m.type === 'linkedin' && linkedinKey(m.value)) || norm(m.value).trim()); if (seen.has(k)) return; seen.add(k); out.push(m); });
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
  // Rubros con algo adentro: un rubro (sector) o, aunque sea, un rol. Un cargo sin empresa ("CFO" en un vCard o CSV
  // importado) queda como { name: '', role: 'CFO' }: no arma un sector en el mapa, pero se busca, se muestra y se edita.
  const jobsOf = (c) => (Array.isArray(c && c.rubros) ? c.rubros : []).filter((r) => r && (String(r.name || '').trim() || String(r.role || '').trim()));
  const jobLabel = (r, sep = ' · ') => [String(r.name || '').trim(), String(r.role || '').trim()].filter(Boolean).join(sep);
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
      // La empresa es la empresa, no el rubro (el rubro lo pone la app con inferRubro, en tus palabras). ORG puede traer
      // el área después de un ";" ("Acme;Ventas"): ayuda a saber el rubro.
      else if (key === 'ORG') { const [o, dept] = val.split(';').map(vUnesc); if (o && !cur.company) cur.company = o; if (dept && !cur.dept) cur.dept = dept; }
      else if (key === 'TITLE') { const t = vUnesc(val); if (t && !cur.rubros.length) cur.rubros.push({ name: '', role: t }); }
      else if (key === 'BDAY') cur.birthday = parseBirthday(val.replace(/T.*$/, '')) || '';
      else if (key === 'ADR' && !cur.city && !cur.country) { const a = val.split(';').map(vUnesc); cur.city = (a[3] || '').trim(); cur.country = (a[6] || '').trim(); }
      else if (key === 'NOTE') cur.notes = vUnesc(val);
      else if (key === 'CATEGORIES') { if (STARRED.test(val)) cur.starred = true; }
    });
    return out.map((c) => ({ ...c, rubros: jobsOf(c) }));
  }
  // Separador: el que parte la fila de encabezados en columnas que conocemos (la de LinkedIn arranca con "Notes:" y un
  // párrafo, y un CSV de Excel en castellano usa ";" con comas sueltas en las notas). Si no se reconoce ninguna fila: si
  // la primera línea no tiene comas y sí ";", ";"; si no, el que más aparece fuera de comillas.
  function csvSep(s) {
    const lines = s.split(/\r?\n/, 25);
    for (const l of lines) for (const sep of [',', ';', '\t']) if (l.includes(sep) && l.split(sep).filter((h) => HEAD_RE.test(norm(h.replace(/"/g, '')).trim())).length >= 2) return sep;
    const first = lines.find((l) => l.trim()) || '';
    if (!first.includes(',') && first.includes(';')) return ';';
    if (!first.includes(',') && first.includes('\t')) return '\t';
    const cnt = { ',': 0, ';': 0, '\t': 0 }; let q = false, n = 0;
    for (let i = 0; i < s.length && n < 12; i++) { const ch = s[i]; if (ch === '"') q = !q; else if (!q && ch in cnt) cnt[ch]++; else if (!q && ch === '\n') n++; }
    return cnt[';'] > cnt[','] && cnt[';'] >= cnt['\t'] ? ';' : cnt['\t'] > cnt[','] ? '\t' : ',';
  }
  function csvRows(text) {
    const rows = []; let row = [], f = '', q = false; const s = String(text || '').replace(/^\uFEFF/, '');
    const sep = csvSep(s);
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
  // El perfil de LinkedIn como clave: "https://www.linkedin.com/in/Juan-Perez-1a2b/?x" y "linkedin.com/in/juan-perez-1a2b" son el mismo
  function linkedinKey(v) {
    const u = String(v || ''); const id = u.match(/linkedin\.com\/profile\/view\?(?:[^#\s]*&)?id=([^&#\s]+)/i); if (id) return 'li:id:' + norm(id[1]);
    const m = u.match(/linkedin\.com\/(?:mwlite\/)?(in|pub)\/+([^/?#\s][^?#\s]*)/i); if (!m) return '';
    let slug = m[1].toLowerCase() === 'pub' ? m[2] : m[2].split('/')[0]; // los /pub/ viejos llevan el id en el resto del camino: /pub/juan-perez/1/23/456
    try { slug = decodeURIComponent(slug); } catch (_) { /* queda como vino */ }
    const k = norm(slug).trim().replace(/\/+$/, ''); return k ? 'li:' + (m[1].toLowerCase() === 'pub' ? 'pub:' : '') + k : '';
  }
  // Nombres como vienen de LinkedIn: "Juan Pérez, MBA", "Ana Gómez 🚀", "Pau Ruiz (ella)". Queda la persona.
  // Solo títulos conocidos: "García López, Ana" o "Juan Pérez, Abogado" quedan como están.
  const CRED_SET = new Set(('mba emba cpa cfa cfp caia frm pmp pmi-acp capm phr sphr shrm shrm-cp shrm-scp cissp cisa cism ceh oscp ccna ccnp itil csm cspo psm safe '
    + 'phd dds dmd dvm pa-c jd llm lld esq msc mfa mph mpa edd bsc bba llb acca cima icf pcc mcc cpc ceo cto cfo coo cmo '
    + 'mrics fcca cga crisc gphr chrp cphr').split(' ')); // sin los cortos que también son nombres (Ma., Pe, Md, Ba)
  const isCred = (x) => { const k = String(x || '').replace(/[.\s]/g, '').toLowerCase(); return CRED_SET.has(k); };
  function cleanPersonName(s) {
    let v = String(s || '').replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}\u{2122}\u{00AE}\u{00A9}]/gu, ' ');
    v = v.replace(/\((?:\s*(?:he|him|his|she|her|hers|they|them|el|él|ella|elle|ellos|ellas)\s*\/?\s*)+\)/gi, ' '); // pronombres
    v = v.replace(/[|•·]+.*$/, ' ').replace(/\s+/g, ' ').trim().replace(/^[\s,.\-–—]+|[\s,\-–—]+$/g, '');
    const parts = v.split(/\s*,\s*/);
    if (parts.length > 1) {
      let k = parts.length; while (k > 1 && isCred(parts[k - 1])) k--;
      if (k < parts.length && parts.slice(0, k).join(', ').split(' ').length >= 2) v = parts.slice(0, k).join(', ');
    }
    return v;
  }
  // "15 Mar 2023", "Mar 15, 2023", "15-mar-23", "2023-03-15", "03/15/2023" (LinkedIn y Outlook van mes primero) → YYYY-MM-DD
  const MONTHS = { jan: 1, ene: 1, feb: 2, mar: 3, apr: 4, abr: 4, may: 5, jun: 6, jul: 7, aug: 8, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dec: 12, dic: 12 };
  const realDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };
  function parseLooseDate(s, monthFirst = true) {
    const v = norm(s).trim(); if (!v) return '';
    let m = v.match(/^(\d{1,2})[\s.\-/]+([a-z]{3})[a-z]*\.?[\s.\-/,]+(\d{2,4})/) || null; let d, mo, y;
    if (m) { d = +m[1]; mo = MONTHS[m[2]]; y = +m[3]; }
    else if ((m = v.match(/^([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/))) { mo = MONTHS[m[1]]; d = +m[2]; y = +m[3]; }
    else { const t = v.split(/[\sT,]/)[0]; const b = parseBirthday(t, monthFirst) || parseBirthday(t, !monthFirst); return b && /^\d{4}/.test(b) && realDate(b) ? b : ''; } // 15/03/2023 también
    if (!mo || !d) return '';
    if (y < 100) y += y > new Date().getFullYear() % 100 ? 1900 : 2000;
    const out = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return realDate(out) ? out : ''; // 31 Feb no existe
  }
  // Encabezados que reconocemos: sirven para encontrar la fila de encabezados aunque haya texto antes
  const HEAD_RE = /^(first ?name|given name|nombre|nombres|last ?name|family name|surname|apellido|name|full ?name|display name|nombre completo|e-?mail( address)?|email address|emails|correo|correo electronico|mail|phone|phone numbers?|mobile phone|telefono|celular|movil|whatsapp|notas|notes|ciudad|city|company|companies|empresa|organization( 1)? ?-? ?name|position|job title|title|cargo|puesto|url|profile url|connected on)$/;
  // CSV de Google Contacts, Outlook, LinkedIn (Connections.csv y Contacts.csv) o genérico (nombre, email, teléfono,
  // empresa, cargo, cumpleaños, notas)
  function parseCsv(text) {
    const all = csvRows(text);
    let hi = 0; for (let i = 0; i < Math.min(all.length, 20); i++) if (all[i].filter((h) => HEAD_RE.test(norm(h).trim())).length >= 2) { hi = i; break; }
    const rows = all.slice(hi); if (rows.length < 2) return [];
    const H = rows[0].map((h) => norm(h).trim());
    const find = (re) => H.map((h, i) => (re.test(h) && !/(label|type|tipo|display|phonetic|fonetic|yomi)/.test(h) ? i : -1)).filter((i) => i >= 0);
    const outlook = H.includes('e-mail address');
    const col = { first: find(/^(first ?name|given name|nombre)$/), middle: find(/^(middle ?name|additional name)$/), last: find(/^(last ?name|family name|surname|apellido)$/), full: find(/^(name|full ?name|display name|nombre completo|contacto)$/),
      email: find(/(e-?mail|correo)/), phone: find(/(phone|tel|celular|movil|mobile|whatsapp)/).filter((i) => !/fax|pager/.test(H[i])),
      org: find(/^(organization( 1)? ?-? ?name|organization name|company|companies|empresa|organizacion)$/), title: find(/^(organization( 1)? ?-? ?title|organization title|job title|cargo|puesto|title|position)$/),
      bday: find(/^(birthday|cumpleanos|fecha de nacimiento)$/), notes: find(/^(notes|notas)$/), web: find(/(website|web|url|sites|profiles)/),
      city: find(/^((address \d+|home|business|other) ?-? ?)?(city|ciudad|localidad)$/), country: find(/^((address \d+|home|business|other) ?-? ?)?(country|country\/region|pais)$/),
      met: find(/^(connected on|conectado el|fecha de conexion)$/), dept: find(/^((organization( 1)? ?-? ?)?department|departamento|area|sector)$/) };
    const linkedin = col.met.length > 0 || H.includes('profiles') && H.includes('source');
    const get = (r, is) => is.map((i) => String(r[i] || '').trim()).filter(Boolean);
    const labels = H.findIndex((h) => /^(labels|group membership|etiquetas|grupos|categories|categorias)$/.test(h)); // find() descarta las que dicen "label"
    const many = (v, re) => v.split(re).map((x) => x.trim()).filter(Boolean);
    return rows.slice(1).map((r) => {
      const raw = get(r, col.full)[0] || [get(r, col.first)[0], get(r, col.middle)[0], get(r, col.last)[0]].filter(Boolean).join(' ');
      const name = cleanPersonName(raw) || raw.trim();
      const methods = []; const seenM = new Set(); const add = (type, value) => { const k = type + '|' + (type === 'linkedin' ? linkedinKey(value) || norm(value) : type === 'phone' ? digits(value) : norm(value)); if (!value || seenM.has(k)) return; seenM.add(k); methods.push({ type, value }); };
      get(r, col.phone).forEach((v) => many(v, /\s*(?::::|;|,)\s*/).forEach((p) => digits(p) && add('phone', p.replace(/\s*\((mobile|home|work|other|cell|celular|casa|trabajo)\)\s*$/i, ''))));
      get(r, col.email).forEach((v) => many(v, /\s*(?::::|;|,|\s)\s*/).forEach((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e.replace(/^mailto:/i, '')) && add('email', e.replace(/^mailto:/i, ''))));
      get(r, col.web).forEach((v) => many(v, /\s*(?::::|;)\s*|[\s,]+(?=https?:|www\.)/).forEach((w) => add(/linkedin\./i.test(w) ? 'linkedin' : 'web', w)));
      const org = get(r, col.org)[0], title = get(r, col.title)[0];
      const met = parseLooseDate(get(r, col.met)[0]);
      // La empresa es la empresa, no el rubro: el rubro lo pone la app (inferRubro), en tus palabras. Una columna de
      // área ("Department", "Organization Department") ayuda a saberlo.
      const rubros = title ? [{ name: '', role: title }] : []; const dept = get(r, col.dept)[0] || '';
      return { name: name || (!linkedin && methods[0] && methods[0].value) || '', methods, company: org || '', rubros, birthday: parseBirthday(get(r, col.bday)[0], outlook) || '', notes: get(r, col.notes)[0] || '', city: get(r, col.city)[0] || '', country: get(r, col.country)[0] || '',
        ...(met ? { metAt: met } : {}), ...(dept ? { dept } : {}), ...(linkedin ? { from: 'linkedin' } : {}), ...(labels >= 0 && STARRED.test(r[labels] || '') ? { starred: true } : {}) };
    }).filter((c) => c.name);
  }
  // ---------- archivos: texto en cualquier codificación y .zip (el export de LinkedIn llega en un .zip) ----------
  // UTF-8 si lo es; si no, Windows-1252 (los CSV de Outlook y de Excel en Windows)
  function decodeText(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch (_) { /* no es UTF-8 */ }
    if (u8[0] === 0xFF && u8[1] === 0xFE) return new TextDecoder('utf-16le').decode(u8);
    try { return new TextDecoder('windows-1252').decode(u8); } catch (_) { return new TextDecoder('utf-8').decode(u8); }
  }
  const isZip = (bytes) => { const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); return u8[0] === 0x50 && u8[1] === 0x4B && (u8[2] === 3 || u8[2] === 5) ; };
  // Los archivos de un .zip: [{ name, size, bytes() }]. Lee el índice del final y descomprime solo lo que se pide.
  function zipEntries(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let e = -1; for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('zip');
    let n = dv.getUint16(e + 10, true), off = dv.getUint32(e + 16, true);
    if (off === 0xFFFFFFFF || n === 0xFFFF) { const l = e - 20; if (l >= 0 && dv.getUint32(l, true) === 0x07064b50) { const z = Number(dv.getBigUint64(l + 8, true)); if (dv.getUint32(z, true) === 0x06064b50) { n = Number(dv.getBigUint64(z + 32, true)); off = Number(dv.getBigUint64(z + 48, true)); } } }
    const out = [];
    for (let i = 0, p = off; i < n && p + 46 <= u8.length && dv.getUint32(p, true) === 0x02014b50; i++) {
      const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true); let csize = dv.getUint32(p + 20, true), size = dv.getUint32(p + 24, true);
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true); let lho = dv.getUint32(p + 42, true);
      const name = new TextDecoder('utf-8').decode(u8.subarray(p + 46, p + 46 + nl));
      for (let x = p + 46 + nl, end = x + xl; x + 4 <= end;) { const id = dv.getUint16(x, true), len = dv.getUint16(x + 2, true); if (id === 1) { let q = x + 4; if (size === 0xFFFFFFFF) { size = Number(dv.getBigUint64(q, true)); q += 8; } if (csize === 0xFFFFFFFF) { csize = Number(dv.getBigUint64(q, true)); q += 8; } if (lho === 0xFFFFFFFF) lho = Number(dv.getBigUint64(q, true)); } x += 4 + len; }
      p += 46 + nl + xl + cl;
      if (name.endsWith('/')) continue;
      const at = lho;
      out.push({ name, size, async bytes() {
        if (dv.getUint32(at, true) !== 0x04034b50) throw new Error('zip');
        const start = at + 30 + dv.getUint16(at + 26, true) + dv.getUint16(at + 28, true); const raw = u8.subarray(start, start + csize);
        if (method === 0) return raw;
        if (method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('zip-method');
        const ds = new DecompressionStream('deflate-raw'); const w = ds.writable.getWriter(); w.write(raw).catch(() => {}); w.close().catch(() => {});
        return new Uint8Array(await new Response(ds.readable).arrayBuffer());
      } });
    }
    return out;
  }
  // De un export (LinkedIn u otro .zip), qué archivo traer: Connections.csv primero (tus contactos de LinkedIn); si
  // no, el .vcf o .csv más grande. Los de mensajes, invitaciones y demás de LinkedIn no son contactos.
  function pickContactsFile(entries) {
    const base = (e) => e.name.split('/').pop().toLowerCase();
    const conn = entries.find((e) => base(e) === 'connections.csv'); if (conn) return conn;
    const ok = entries.filter((e) => /\.(vcf|vcard|csv)$/i.test(e.name) && !/^(__macosx\/|\.)/i.test(e.name) && !/^(messages|invitations|reactions|comments|shares|ad_targeting|inferences|learning|job applications|saved_jobs|skills|positions|education|endorsement|recommendations|rich_media|registration|email addresses|phonenumbers|profile|languages|certifications|courses|projects|member_follows|company follows|events|votes|logins|security challenges|receipts|search queries|savedjobalerts|guide_messages)/i.test(base(e)));
    return ok.find((e) => base(e) === 'contacts.csv') || ok.sort((a, b) => b.size - a.size)[0] || null;
  }
  // Un archivo elegido por el usuario → contactos. name: el nombre del archivo; bytes: su contenido.
  async function parseContactsFile(name, bytes) {
    let u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); let fname = String(name || '');
    if (isZip(u8)) { const f = pickContactsFile(zipEntries(u8)); if (!f) return { contacts: [], file: '', zip: true }; u8 = await f.bytes(); fname = f.name; }
    const text = decodeText(u8);
    const vcf = /^\s*BEGIN:VCARD/i.test(text) || /\.(vcf|vcard)$/i.test(fname);
    const contacts = vcf ? parseVcf(text) : parseCsv(text);
    return { contacts, file: fname.split('/').pop(), linkedin: contacts.some((c) => c.from === 'linkedin') };
  }

  // ---------- quién parece cercano en una agenda recién importada ----------
  // Sin encuentros todavía, la agenda igual dice algo: a quién marcaste como favorito (Google), de quién guardaste el
  // cumpleaños o una nota, a quién tenés con más de un medio de contacto. Lo que es un servicio (plomero, taxi,
  // pizzería…) o solo un número va al fondo. Es un puntaje para ordenar a quién completar primero, no una cercanía.
  // Palabras enteras (así "Pizzi" o "Vetere" no cuentan) y comienzos de palabra para las que tienen variantes.
  const SERVICE_EQ = new Set(('taxi taxis remis remiseria uber cabify cab pizza pizzeria resto delivery dentista gimnasio gym vet hs 24hs info ventas sales '
    + 'soporte support reservas turnos emergencias flete fletes hotel hospital clinica clinic sanatorio oficina office kiosco farmacia pharmacy '
    + 'plumber electrician locksmith salon barber reception insurance garage garaje cochera estacionamiento portero consorcio').split(' '));
  const SERVICE_STEM = ['plomer', 'electricist', 'gasist', 'cerrajer', 'rotiser', 'restaurant', 'odontolog', 'veterinari', 'peluquer', 'barberi', 'lavader',
    'lavanderi', 'ferreteri', 'verduler', 'carnicer', 'panaderi', 'heladeri', 'mecanic', 'mudanz', 'seguros', 'inmobiliari', 'administracion'];
  const STARRED = /(^|[\s,:*])(starred|favorit[oa]s?|destacad[oa]s?)([\s,:]|$)/i;
  function serviceName(name) {
    const raw = String(name || ''); if (/@/.test(raw) || digits(raw).length >= 7) return true; // quedó guardado solo el teléfono o el mail
    return norm(raw).split(/[^a-z0-9ñ]+/).some((w) => w && (SERVICE_EQ.has(w) || SERVICE_STEM.some((st) => w.startsWith(st))));
  }
  function agendaScore(c) {
    let s = 0;
    if (c.starred) s += 3;
    if (c.birthday) s += 2;
    if (String(c.notes || '').trim()) s += 1;
    if (methodsOf(c).length >= 2) s += 1;
    if (serviceName(c.name)) s -= 4;
    return s;
  }

  // ---------- ¿es la misma persona? ----------
  // Parecido entre dos nombres, de 0 a 1: sin acentos ni mayúsculas, en cualquier orden, con apodos (Pancho = Francisco),
  // segundo nombre de más o de menos y errores de tipeo. Martín y Martina (o Julio y Julia) son personas distintas.
  const NICK = {}; ('francisco:pancho,paco,fran,panchito,pancha|jose:pepe,pepito|ignacio:nacho,nachito|manuel:manu,manolo|luis:lucho,luchito|martin:tincho|santiago:santi|sebastian:seba,sebas|nicolas:nico|federico:fede|gonzalo:gonza|maximiliano:maxi,max|rodrigo:rodri|agustin:agus|guillermo:guille,guillo,memo|matias:mati|tomas:tomi,tommy|daniel:dani|gabriel:gabi,gaby|alejandro:ale,alex|carolina:caro|florencia:flor,flori|soledad:sole|victoria:vicky,vicki,viky|maria:mary|lucia:lu,luli|camila:cami|sofia:sofi|micaela:mica|gustavo:gus,gusti|eduardo:edu,lalo|fernando:fer,fercho|carlos:charly,charlie,carlitos|alberto:beto|roberto:rober,tito|enrique:quique,kike|marcelo:chelo|rafael:rafa|javier:javi|andres:andy|cristian:cris,christian|leonardo:leo|ricardo:ricky,richard,riki|belen:bel,belu|eugenia:euge|constanza:coni,connie,cony|macarena:maca|milagros:mili|laura:lau|natalia:nati,naty|cecilia:ceci|veronica:vero|monica:moni|silvia:sil|claudia:clau|patricio:pato|joaquin:joaco|facundo:facu|ezequiel:eze|esteban:teban|emiliano:emi|hernan:herni|bernardo:berni|benjamin:benja|franco:franquito|juan:juancho,juani|mariano:marian|alejandra:aleja|gabriela:gabriella|josefina:jose,jopi|magdalena:magda,maggie|agustina:agustinita|guadalupe:guada,lupe|mercedes:mechi,mecha|dolores:lola,loli|pilar:pili|rosario:rochi,charo|antonella:anto|valentina:valen|catalina:cata|jimena:jime,ximena|julieta:juli|pablo:pablito|diego:dieguito|alfredo:fredy,freddy|osvaldo:ova|horacio:hora|jorge:george,coco|miguel:migue|angel:angelito|ramiro:rami|lautaro:lauta|bautista:bauti|felipe:feli,pipe|ines:ine|teresa:tere|susana:susi,susy|graciela:gra,grace|patricia:pato,patri|beatriz:bea|mariana:marian|daniela:dani|gisela:gise|romina:romi|rocio:ro,rochi|paula:pau|pedro:peter|ana:anita,anna|elizabeth:eli,liz|cristina:cris|marcela:marce|marcelo:marce')
    .split('|').forEach((g) => { const [full, ns] = g.split(':'); ns.split(',').forEach((n) => { (NICK[n] = NICK[n] || []).push(full); }); });
  const NAME_SKIP = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'da', 'do', 'dos', 'van', 'von', 'di', 'dr', 'dra', 'lic', 'ing', 'sr', 'sra']);
  const nameParts = (s) => norm(s).replace(/\([^)]*\)/g, ' ').split(/[^a-z0-9ñ]+/).filter((w) => w && !NAME_SKIP.has(w));
  // distancia de edición (con letras cruzadas: "Gonzlaez"), cortada en 3
  function editDist(a, b) {
    if (Math.abs(a.length - b.length) > 2) return 3;
    let prev2 = null, prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
      }
      prev2 = prev; prev = cur;
    }
    return prev[b.length];
  }
  const nickOf = (w) => NICK[w] || [];
  function wordSim(a, b) {
    if (a === b) return 1;
    if (nickOf(a).includes(b) || nickOf(b).includes(a) || nickOf(a).some((x) => nickOf(b).includes(x))) return 0.95;
    const [s, l] = a.length <= b.length ? [a, b] : [b, a];
    if (s.length === 1) return l[0] === s ? 0.6 : 0; // inicial: "Juan M. Pérez"
    // Martín/Martina, Julio/Julia, Mariano/Mariana: otra persona
    if (l === s + 'a' || (s.length === l.length && s.slice(0, -1) === l.slice(0, -1) && /[ao]/.test(s.slice(-1)) && /[ao]/.test(l.slice(-1)))) return 0.2;
    if (s.length >= 3 && l.startsWith(s)) return 0.7; // "Nico" de un Nicolás que no está en la lista de apodos
    const d = editDist(s, l);
    if (d === 1 && s.length >= 4) return 0.85;
    if (d === 2 && s.length >= 7) return 0.75;
    return 0;
  }
  function nameSim(x, y) {
    let A = Array.isArray(x) ? x : nameParts(x), B = Array.isArray(y) ? y : nameParts(y);
    if (!A.length || !B.length) return 0;
    if (A.length > B.length) [A, B] = [B, A];
    const used = new Set(); let sum = 0, weak = false;
    A.forEach((w) => { let best = 0, bi = -1; B.forEach((v, i) => { if (used.has(i)) return; const s = wordSim(w, v); if (s > best) { best = s; bi = i; } }); if (bi >= 0) used.add(bi); if (best < 0.5) weak = true; sum += best; });
    let s = sum / A.length;
    if (weak) return Math.min(0.3, s * 0.5); // una palabra que no coincide con nada: Juan Pérez no es Juan Gómez
    s *= 1 - 0.08 * Math.min(3, B.length - A.length); // segundo nombre o apellido de más
    if (A.length === 1) s = Math.min(s, B.length === 1 ? 0.7 : 0.5); // un nombre solo dice poco
    return s;
  }
  // Certeza (0-100) de que dos fichas son la misma persona, sin teléfono ni mail que lo confirme: el nombre manda, y la
  // misma empresa, ciudad o rubro suman. Un nombre idéntico solo llega a 90: dos personas pueden llamarse igual.
  const SAME_HIGH = 88, SAME_MID = 60;
  const sameField = (a, b) => { const x = norm(a).trim(), y = norm(b).trim(); return !!x && x === y; };
  function samePct(a, b, sim) {
    const s = sim == null ? nameSim(a.name, b.name) : sim; if (s < 0.5) return 0;
    let p = s * 90;
    if (sameField(a.company, b.company)) p += 8;
    if (sameField(a.city, b.city)) p += 4;
    if (overlap(tokens(a.rubro), tokens(b.rubro)).length) p += 4;
    return Math.round(Math.min(97, p));
  }
  // Para no comparar todos contra todos: cada nombre se guarda por las 3 primeras letras de cada palabra (y de su nombre
  // completo si es un apodo). near(nombre) devuelve los que comparten esos comienzos: todos, si los dos tienen 2+ palabras.
  function nameIndex(list, nameOf = (x) => x.name) {
    const blocksOf = (parts) => [...new Set(parts.flatMap((w) => [w, ...nickOf(w)]).map((w) => w.slice(0, 3)))];
    const idx = new Map(); const one = new Map(); const meta = new Map(); const sets = new Map();
    list.forEach((it) => { const parts = nameParts(nameOf(it)); if (!parts.length) return; meta.set(it, parts); blocksOf(parts).forEach((b) => { (idx.get(b) || idx.set(b, []).get(b)).push(it); if (parts.length === 1) (one.get(b) || one.set(b, []).get(b)).push(it); }); });
    const posOf = (b) => { let x = sets.get(b); if (!x) { x = new Map(); (idx.get(b) || []).forEach((it, j) => { if (!x.has(it)) x.set(it, j); }); sets.set(b, x); } return x; };
    const near = (name) => {
      const parts = nameParts(name); const cnt = new Map(); const bs = blocksOf(parts);
      if (parts.length >= 2 && bs.length >= 2) {
        // Con 2+ palabras, a cada uno le hacen falta 2 comienzos en común (1 si su nombre es de una palabra). El bloque más
        // grande ("jua" de todos los Juan) no se recorre: solo se mira si ya está en otro. En una red de 30.000, de 8 s a
        // menos de 2. Sale en el mismo orden que si se recorrieran todos (bestSame se queda con el primero si empatan).
        const bi = bs.reduce((m, b, i) => ((idx.get(b) || []).length > (idx.get(bs[m]) || []).length ? i : m), 0); const big = bs[bi]; const P = posOf(big);
        const first = new Map(); // dónde aparecía primero cada uno: [bloque, posición]
        bs.forEach((b, i) => { if (i !== bi) (idx.get(b) || []).forEach((it, j) => { cnt.set(it, (cnt.get(it) || 0) + 1); if (!first.has(it)) first.set(it, [i, j]); }); });
        cnt.forEach((n, it) => { const j = P.get(it); if (j != null) { cnt.set(it, n + 1); if (bi < first.get(it)[0]) first.set(it, [bi, j]); } });
        (one.get(big) || []).forEach((it) => { if (!cnt.has(it)) { cnt.set(it, 1); first.set(it, [bi, P.get(it)]); } });
        const out = [];
        cnt.forEach((n, it) => { const need = Math.min(2, parts.length, meta.get(it).length); if (n >= need) out.push([it, meta.get(it)]); });
        out.sort((x, y) => { const a = first.get(x[0]), b = first.get(y[0]); return a[0] - b[0] || a[1] - b[1]; });
        return { parts, list: out };
      }
      bs.forEach((b) => (idx.get(b) || []).forEach((it) => cnt.set(it, (cnt.get(it) || 0) + 1)));
      const out = [];
      cnt.forEach((n, it) => { const need = Math.min(2, parts.length, meta.get(it).length); if (n >= need) out.push([it, meta.get(it)]); });
      return { parts, list: out };
    };
    return { near };
  }
  // El más parecido de una lista indexada: { item, pct } o null si ninguno llega a `min`
  function bestSame(index, person, min = SAME_MID, fields = (x) => x) {
    const { parts, list } = index.near(person.name); let best = null;
    list.forEach(([it, p2]) => { const s = nameSim(parts, p2); if (s < 0.5) return; const pct = samePct(person, fields(it), s); if (pct >= min && (!best || pct > best.pct)) best = { item: it, pct }; });
    return best;
  }

  // ---------- duplicados ----------
  // Devuelve pares [a, b, motivo] de posibles duplicados (mismo nombre, teléfono o email). Con fuzzy, además los de nombre
  // parecido ("Juan Pérez" y "Juan M. Pérez", "Pancho" y "Francisco"), con el % de certeza en el motivo.
  function findDuplicates(contacts, candidates, { fuzzy = false } = {}) {
    const pool = candidates || contacts; const out = []; const seen = new Set();
    const keyName = (c) => norm(c.name).replace(/[^a-z0-9ñ ]/g, '').replace(/\s+/g, ' ').trim();
    const idx = { name: new Map(), phone: new Map(), email: new Map(), li: new Map() };
    const liMemo = new Map(); const lisOf = (c) => { let v = liMemo.get(c); if (!v) { v = methodsOf(c).filter((m) => m.type === 'linkedin').map((m) => linkedinKey(m.value)).filter(Boolean); liMemo.set(c, v); } return v; };
    contacts.forEach((c) => {
      const n = keyName(c); if (n.length > 2) (idx.name.get(n) || idx.name.set(n, []).get(n)).push(c);
      lisOf(c).forEach((k) => (idx.li.get(k) || idx.li.set(k, []).get(k)).push(c));
      phonesOf(c).forEach((p) => { if (p.length >= 8) { const k = p.slice(-8); (idx.phone.get(k) || idx.phone.set(k, []).get(k)).push(c); } });
      emailsOf(c).forEach((e) => (idx.email.get(e) || idx.email.set(e, []).get(e)).push(c));
    });
    // dos perfiles de LinkedIn distintos son dos personas, aunque se llamen igual
    const otherLi = (c, x) => { const a = lisOf(c); if (!a.length) return false; const b = lisOf(x); return b.length > 0 && !a.some((k) => b.includes(k)); };
    pool.forEach((c, ci) => {
      const hits = [];
      lisOf(c).forEach((k) => (idx.li.get(k) || []).forEach((x) => hits.push([x, __('mismo LinkedIn')]))); // lo más seguro primero: el primero de cada uno es el que vale
      emailsOf(c).forEach((e) => (idx.email.get(e) || []).forEach((x) => hits.push([x, __('mismo email')])));
      phonesOf(c).forEach((p) => p.length >= 8 && (idx.phone.get(p.slice(-8)) || []).forEach((x) => hits.push([x, __('mismo teléfono')])));
      (idx.name.get(keyName(c)) || []).forEach((x) => { if (!otherLi(c, x)) hits.push([x, __('mismo nombre')]); });
      hits.forEach(([x, why]) => {
        if (x === c || (x.id != null && x.id === c.id)) return;
        const k = candidates ? (ci + '|' + x.id) : [x.id, c.id].sort((p, q) => p - q).join('-'); // por candidato: dos "Juan Pérez" del archivo se miran los dos
        if (seen.has(k)) return; seen.add(k); out.push([c, x, why]);
      });
    });
    if (fuzzy) {
      const ni = nameIndex(contacts); const fld = (c) => ({ name: c.name, company: c.company, city: c.city, rubro: (c.rubros || []).map((r) => r && r.name).join(' ') });
      pool.forEach((c, ci) => {
        const { parts, list } = ni.near(c.name);
        list.forEach(([x, p2]) => {
          if (x === c || (x.id != null && x.id === c.id)) return;
          const k = candidates ? (ci + '|' + x.id) : [x.id, c.id].sort((p, q) => p - q).join('-');
          if (seen.has(k) || otherLi(c, x)) return;
          const sim = nameSim(parts, p2); if (sim < 0.8) return;
          seen.add(k); out.push([c, x, __('nombre parecido · {0}%', samePct(fld(c), fld(x), sim))]);
        });
      });
    }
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
  // linkCost(a, b): costo de pasar por el vínculo a-b (por defecto 2; un vínculo fuerte cuesta menos).
  // meCost(c): costo extra de arrancar por c (por ejemplo, si hace mucho que no hablan: ver vigencia).
  // skip: personas por las que no se puede pasar (para buscar otro camino).
  // opt.direct = false: no vale escribirle directo a quien buscás (para encontrar quién te lo presenta aunque escribirle
  // directo salga más barato).
  // Dijkstra con un montículo; con costos iguales gana a quien se llegó primero, así el resultado no depende del orden
  // en que salen del montículo.
  const firstCost = (c, meCost) => 6 - (c.closeness || 2) + (meCost ? meCost(c) : 0);
  function dijkstra(contacts, adj, linkCost, meCost, skip, targetId = null, opt = {}) {
    const t = targetId == null ? null : +targetId; const no = (v) => skip && v !== t && skip.has(v);
    const dist = new Map([[0, 0]]), prev = new Map(), seq = new Map([[0, 0]]), done = new Set(); let n = 1;
    const H = [];
    const less = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
    const push = (x) => { H.push(x); let i = H.length - 1; while (i) { const j = (i - 1) >> 1; if (!less(H[i], H[j])) break; [H[i], H[j]] = [H[j], H[i]]; i = j; } };
    const pop = () => { const top = H[0]; const last = H.pop(); if (H.length) { H[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < H.length && less(H[l], H[m])) m = l; if (r < H.length && less(H[r], H[m])) m = r; if (m === i) break; [H[i], H[m]] = [H[m], H[i]]; i = m; } } return top; };
    const relax = (u, w, nd) => { if (nd < (dist.get(w) ?? Infinity)) { dist.set(w, nd); prev.set(w, u); if (!seq.has(w)) seq.set(w, n++); push([nd, seq.get(w), w]); } };
    push([0, 0, 0]);
    while (H.length) {
      const [d, , u] = pop(); if (done.has(u) || d > dist.get(u)) continue; done.add(u);
      if (u === t) break;
      if (u === 0) contacts.forEach((c) => { if (!no(c.id) && !(opt.direct === false && c.id === t)) relax(0, c.id, d + firstCost(c, meCost)); });
      else (adj.get(u) || []).forEach((w) => { if (!no(w)) relax(u, w, d + (linkCost ? linkCost(u, w) : 2)); });
    }
    return { dist, prev };
  }
  // El camino hasta targetId dentro de un árbol ya calculado (ver warmTree), o null.
  function pathIn(tree, targetId) {
    const t = +targetId; if (!t || !tree.dist.has(t)) return null;
    const path = [t]; while (path[0] !== 0) path.unshift(tree.prev.get(path[0]));
    return { path, cost: tree.dist.get(t) };
  }
  function warmPath(contacts, adj, targetId, linkCost = null, meCost = null, skip = null, opt = {}) {
    return pathIn(dijkstra(contacts, adj, linkCost, meCost, skip, targetId, opt), targetId);
  }
  // Todos los caminos más cálidos desde vos de una vez: el origen es siempre el mismo, así que alcanza con calcularlo una
  // vez por cambio en los datos y después pedirle cada destino con pathIn (o con .path(id)).
  function warmTree(contacts, adj, linkCost = null, meCost = null) {
    const tree = dijkstra(contacts, adj, linkCost, meCost, null);
    return { ...tree, path: (id) => pathIn(tree, id) };
  }
  // Hasta k caminos, del más cálido al menos: por si el primero no puede o no contesta. Cada camino que pasa por alguien
  // arranca por una persona distinta (a quién le pedís la intro) y no vuelve a pasar por quienes ya abrieron un camino
  // antes; los del medio sí se pueden repetir. Escribirle directo, sin nadie en el medio, aparece una sola vez, y aunque
  // salga más barato no tapa a quién te lo puede presentar.
  function warmPaths(contacts, adj, targetId, linkCost = null, meCost = null, k = 3) {
    const t = +targetId; const c = contacts.find((x) => x.id === t);
    const out = c ? [{ path: [0, t], cost: firstCost(c, meCost) }] : [];
    const skip = new Set();
    for (let i = 0; i < k; i++) {
      const p = warmPath(contacts, adj, t, linkCost, meCost, skip, { direct: false }); if (!p) break;
      out.push(p); skip.add(p.path[1]);
    }
    return out.map((p, i) => [p, i]).sort((a, b) => a[0].cost - b[0].cost || a[1] - b[1]).map((x) => x[0]).slice(0, k);
  }
  // Cuánto cuesta pedirle algo a alguien, además de la cercanía: si ya le debés favores cuesta más; si las intros que
  // pasaron por esa persona dieron fruto, menos. owe: favores que recibiste menos los que diste; fruits/failed: intros.
  // recent: cuántas intros le pediste o le hiciste en los últimos 30 días (la primera no cuesta; después, cada una suma).
  const askCost = ({ owe = 0, fruits = 0, failed = 0, recent = 0 } = {}) => Math.round((Math.min(1, Math.max(0, owe - 1) * 0.35) - Math.min(0.8, fruits * 0.3) + Math.min(0.6, failed * 0.2) + Math.min(0.9, Math.max(0, recent - 1) * 0.3)) * 100) / 100;
  // askCost de cada persona a partir de los favores y las intros (lo mismo para la app, el copiloto y la red extendida).
  // today: 'aaaa-mm-dd' para contar las intros de los últimos 30 días. → Map id → costo (solo quien tiene algo)
  function askCosts(favors, intros, today) {
    const m = new Map(); const at = (x) => m.get(+x) || m.set(+x, { owe: 0, fruits: 0, failed: 0, recent: 0 }).get(+x);
    const t = Date.parse(String(today || '').slice(0, 10)) || Date.now();
    (favors || []).forEach((f) => { if (f && f.contactId != null) at(f.contactId).owe += f.dir === 'recibi' ? 1 : -1; });
    (intros || []).forEach((i) => {
      if (!i) return;
      const k = i.status === 'dio_fruto' ? 'fruits' : i.status === 'no_funciono' || (i.status === 'descartada' && !i.why) ? 'failed' : null;
      const d = Date.parse(String(i.date || '').slice(0, 10));
      const recent = !['descartada', 'pospuesta'].includes(i.status) && !isNaN(d) && (t - d) / 864e5 <= 30;
      [i.a, i.b].forEach((x) => { if (x == null) return; if (k) at(x)[k]++; if (recent) at(x).recent++; });
    });
    const out = new Map(); m.forEach((v, id) => { const c = askCost(v); if (c) out.set(id, c); });
    return out;
  }
  // Costo extra de arrancar un camino por alguien: la vigencia del vínculo más lo que cuesta pedirle (askCost).
  // Nunca baja de -1, así que arrancar por alguien nunca sale gratis.
  const startCost = (v, ask = 0) => Math.max(-1, vigenciaCost(v) + (+ask || 0));

  // ---------- geometría del mapa ----------
  const r1 = (v) => Math.round(v * 10) / 10;
  // Curva suave entre dos puntos que se dobla hacia (cx, cy); cuanto más lejos están, más se dobla.
  function quad(x1, y1, x2, y2, cx, cy, fmax = 0.55) {
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2; const f = Math.min(fmax, Math.hypot(x2 - x1, y2 - y1) / 420);
    const qx = mx + (cx - mx) * f, qy = my + (cy - my) * f;
    const at = (t) => { const u = 1 - t; return [r1(u * u * x1 + 2 * u * t * qx + t * t * x2), r1(u * u * y1 + 2 * u * t * qy + t * t * y2)]; };
    return { d: `M${r1(x1)} ${r1(y1)} Q${r1(qx)} ${r1(qy)} ${r1(x2)} ${r1(y2)}`, mx: r1(0.25 * x1 + 0.5 * qx + 0.25 * x2), my: r1(0.25 * y1 + 0.5 * qy + 0.25 * y2), at };
  }
  // Separa nodos que se pisan sin sacarlos de su anillo (±slack) ni de su sector [a1, a2].
  // nodes: [{id, a, r, size, a1, a2}] (ángulo, radio del anillo, radio del nodo) → Map id → [x, y]
  // Si el sector es angosto y no hay lugar al costado, el empujón se pasa a la dirección radial.
  function relaxPolar(nodes, cx, cy, opt = {}) {
    const gap = opt.gap ?? 3, slack = opt.slack ?? 12, minR = opt.minR ?? 0;
    const iters = opt.iters ?? (nodes.length > 150 ? 30 : 120);
    const P = nodes.map((n) => ({ id: n.id, a: n.a, r: n.r, r0: n.r, s: n.size, a1: n.a1 ?? -Infinity, a2: n.a2 ?? Infinity }));
    const xy = (p) => [cx + p.r * Math.cos(p.a), cy + p.r * Math.sin(p.a)];
    const move = (p, dx, dy, side) => {
      let dr = dx * Math.cos(p.a) + dy * Math.sin(p.a); const dt = -dx * Math.sin(p.a) + dy * Math.cos(p.a);
      const pad = Math.min((p.s + gap / 2) / p.r, (p.a2 - p.a1) / 2);
      const na = Math.min(p.a2 - pad, Math.max(p.a1 + pad, p.a + dt / p.r));
      const lost = Math.abs(dt) - Math.abs((na - p.a) * p.r);
      if (lost > 0.01) dr += (Math.abs(dr) > 0.01 ? Math.sign(dr) : side) * lost;
      p.a = na; p.r = Math.min(p.r0 + slack, Math.max(Math.max(p.r0 - slack, minR + p.s + gap), p.r + dr));
    };
    for (let k = 0; k < iters; k++) {
      let worst = 0;
      for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
        const pi = P[i], pj = P[j]; const [xi, yi] = xy(pi), [xj, yj] = xy(pj);
        let dx = xj - xi, dy = yj - yi, d = Math.hypot(dx, dy); const need = pi.s + pj.s + gap; if (d >= need) continue;
        worst = Math.max(worst, need - d);
        if (d < 1e-6) { dx = -Math.sin(pi.a); dy = Math.cos(pi.a); d = 1; }
        const f = (need - d) / 2 / d; move(pi, -dx * f, -dy * f, -1); move(pj, dx * f, dy * f, 1);
      }
      if (worst < 0.1) break;
    }
    return new Map(P.map((p) => [p.id, xy(p).map(r1)]));
  }


  // ---------- datos: vínculos y necesidades ----------
  // Fuerza de un vínculo (1 apenas · 2 normal · 3 mucho) → costo para el camino más cálido; los viejos sin
  // novedad pesan un poco más. rel: {strength, date|createdAt}
  function linkCost(rel, today) {
    const st = Math.min(3, Math.max(1, +rel?.strength || 2)); const base = { 1: 3.2, 2: 2, 3: 1.2 }[st];
    const d = rel?.date || String(rel?.createdAt || '').slice(0, 10); if (!d || !today) return base;
    const yrs = (Date.parse(today) - Date.parse(d)) / (365 * 864e5); return Math.round((base + Math.max(0, Math.min(1, (yrs - 2) / 4)) * 0.8) * 100) / 100;
  }
  // Participantes de un chat de grupo exportado de WhatsApp (iOS "[d/m/aa, hh:mm:ss] Nombre: …" o
  // Android "d/m/aa hh:mm - Nombre: …"). Sin mensajes del sistema; en orden de aparición.
  function chatParticipants(text) {
    const out = []; const seen = new Set();
    String(text || '').split(/\r?\n/).forEach((line) => {
      const m = line.replace(/^[‎‏﻿]+/, '').match(/^\[?\d{1,4}[\/.-]\d{1,2}[\/.-]\d{1,4},?\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s?[ap]\.?\s?m\.?)?\]?\s*(?:-\s*)?([^:]{1,60}?):\s/i);
      if (!m) return; const name = m[1].replace(/[‎‏‪-‮~]/g, '').trim();
      if (!name || /^(tú|tu|you|vos)$/i.test(name) || seen.has(norm(name))) return; seen.add(norm(name)); out.push(name);
    });
    return out;
  }
  // Resumen de un chat exportado: quiénes hablan, cuántos mensajes y la fecha del último de cada uno.
  // Fechas d/m/a (las de Argentina) salvo que alguna línea solo tenga sentido como m/d/a. → {people:[{name,count,last}], first, last, count}
  function chatSummary(text) {
    const re = /^\[?(\d{1,4})[\/.-](\d{1,2})[\/.-](\d{1,4}),?\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s?[ap]\.?\s?m\.?)?\]?\s*(?:-\s*)?([^:]{1,60}?):\s/i;
    const rows = []; String(text || '').split(/\r?\n/).forEach((line) => { const m = line.replace(/^[‎‏﻿]+/, '').match(re); if (m) rows.push(m); });
    const md = rows.some((m) => +m[2] > 12 && +m[1] <= 12); // "3/25/24": mes primero
    const day = (m) => { let [a, b, y] = [+m[1], +m[2], +m[3]]; if (a > 31) [y, b, a] = [a, b, y]; else if (md) [a, b] = [b, a]; if (y < 100) y += 2000;
      return y > 1990 && b >= 1 && b <= 12 && a >= 1 && a <= 31 ? `${y}-${String(b).padStart(2, '0')}-${String(a).padStart(2, '0')}` : null; };
    const by = new Map(); let first = null, last = null, count = 0;
    rows.forEach((m) => { const d = day(m); if (!d) return; const name = m[4].replace(/[‎‏‪-‮~]/g, '').trim(); if (!name) return;
      count++; if (!first || d < first) first = d; if (!last || d > last) last = d;
      const k = norm(name); const x = by.get(k) || { name, count: 0, last: null }; x.count++; if (!x.last || d > x.last) x.last = d; by.set(k, x); });
    return { people: [...by.values()].sort((a, b) => b.count - a.count), first, last, count };
  }
  // Empareja nombres sueltos con contactos: exacto, o nombre + inicial del apellido, o un solo contacto con ese nombre.
  // También reconoce teléfonos (+54 9 11 …) contra los teléfonos guardados. → [{name, id|null}]
  function matchNames(names, contacts) {
    const full = new Map(); const first = new Map(); const phones = new Map();
    contacts.forEach((c) => { const n = norm(c.name).trim(); full.set(n, c.id); const f = n.split(/\s+/)[0]; if (!first.has(f)) first.set(f, []); first.get(f).push(c);
      (c.methods || []).forEach((m) => { if (m.type === 'phone' || m.type === 'whatsapp') { const d = digits(m.value).slice(-8); if (d.length === 8) phones.set(d, c.id); } }); });
    return names.map((name) => {
      const n = norm(name).trim(); const dg = digits(name); if (dg.length >= 8 && phones.has(dg.slice(-8))) return { name, id: phones.get(dg.slice(-8)) };
      if (full.has(n)) return { name, id: full.get(n) };
      const [f, ...rest] = n.split(/\s+/); const cands = first.get(f) || [];
      const ini = rest[0]?.[0]; const byIni = ini ? cands.filter((c) => norm(c.name).split(/\s+/)[1]?.[0] === ini) : [];
      if (byIni.length === 1) return { name, id: byIni[0].id };
      if (!rest.length && cands.length === 1) return { name, id: cands[0].id };
      return { name, id: null };
    });
  }
  // Necesidades viejas: gente cercana (3+) con algo que busca y que no se revisó en `days` días.
  function staleSeeks(contacts, today, days = 90) {
    const t = Date.parse(today);
    return contacts.filter((c) => (c.closeness || 2) >= 3 && String(c.seeks || '').trim() && (t - Date.parse(c.seeksAt || String(c.createdAt || today).slice(0, 10))) / 864e5 >= days)
      .sort((a, b) => (b.closeness || 2) - (a.closeness || 2) || String(a.seeksAt || '').localeCompare(String(b.seeksAt || '')));
  }


  // ---------- vigencia: qué tan al día está lo que sabés de alguien ----------
  // Dos cosas por separado:
  //  link (el vínculo): cuánto hace que hablaron. Vigente hasta 3 meses, o hasta 6 si su ritmo es más largo;
  //    tibia hasta un año; vieja después. Sin encuentros registrados, cuenta haberse conocido hace poco.
  //  datos: lo que busca envejece rápido (se confirma en el repaso o al cambiarlo) y el perfil (rubro, empresa,
  //    ciudad) lento; un repaso o un encuentro lo refrescan.
  // Niveles: 'vigente' · 'tibia' · 'vieja' · 'sin_registro'. Para mostrarle algo a otra persona se usan solo los
  // niveles, nunca los días: no le cuentan a nadie cuándo ve alguien a su gente.
  // opt: { today, last (fecha del último encuentro), cadence (días de su ritmo) }
  const VIG_LEVELS = ['vigente', 'tibia', 'vieja', 'sin_registro'];
  const VIG_COST = { vigente: 0, tibia: 0.8, vieja: 2, sin_registro: 0.6 };
  const VIG_LINK_LABEL = { vigente: __('hablaron hace poco'), tibia: __('hace meses que no hablan'), vieja: __('hace más de un año que no hablan'), sin_registro: __('sin encuentros registrados') };
  function vigencia(c, opt = {}) {
    const day = (d) => { const s = String(d || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) ? s : null; };
    const today = day(opt.today) || new Date().toISOString().slice(0, 10);
    const since = (d) => (d ? Math.max(0, Math.round((Date.parse(today) - Date.parse(d)) / 864e5)) : null);
    const newest = (...ds) => ds.map(day).filter(Boolean).sort().pop() || null;
    const band = (n, fresh, warm) => (n == null ? 'sin_registro' : n <= fresh ? 'vigente' : n <= warm ? 'tibia' : 'vieja');
    const cad = cadenceDays(opt.cadence) || cadenceOf(c);
    const last = day(opt.last); const met = day(c.metAt) || day(c.createdAt);
    let linkDays = since(last); let link;
    if (linkDays != null) link = linkDays <= 90 || (linkDays <= cad && linkDays <= 180) ? 'vigente' : linkDays <= 365 ? 'tibia' : 'vieja';
    else if (met && since(met) <= 90) { link = 'vigente'; linkDays = since(met); } // se conocieron hace poco
    else link = 'sin_registro';
    const hasSeeks = !!String(c.seeks || '').trim();
    const seeksDays = hasSeeks ? since(newest(c.seeksAt, c.reviewedAt) || met) : null;
    const seeks = hasSeeks ? band(seeksDays, 90, 180) : null;
    const profileDays = since(newest(c.reviewedAt, c.seeksAt, last, met));
    const profile = band(profileDays, 365, 730);
    const worst = (...ls) => ls.filter(Boolean).sort((a, b) => VIG_LEVELS.indexOf(b) - VIG_LEVELS.indexOf(a))[0];
    return { link, linkDays, seeks, seeksDays, profile, profileDays, data: worst(seeks, profile) };
  }
  // Costo extra de pedir algo a través de alguien según qué tan vigente está el vínculo (para warmPath).
  const vigenciaCost = (v) => VIG_COST[typeof v === 'string' ? v : v && v.link] ?? VIG_COST.sin_registro;
  // Avisos cortos sobre los datos que pueden estar viejos (nada si están al día).
  function vigenciaNotes(v) {
    const out = [];
    if (v && (v.seeks === 'tibia' || v.seeks === 'vieja')) out.push(v.seeks === 'vieja' ? __('lo que busca puede ya no estar vigente') : __('lo que busca no se confirma hace meses'));
    if (v && v.profile === 'vieja') out.push(__('su perfil puede estar desactualizado'));
    return out;
  }

  // ---------- ritmo: cada cuánto querés hablar con cada persona ----------
  // Sale de la cercanía (ajustable en Resumen) salvo que la persona tenga el suyo. quiet = no avisar por ella.
  const DEFAULT_CADENCE = { 1: 365, 2: 120, 3: 60, 4: 30, 5: 14 };
  const CADENCE_PRESETS = [[7, __('Cada semana')], [14, __('Cada 2 semanas')], [30, __('Una vez por mes')], [60, __('Cada 2 meses')], [90, __('Cada 3 meses')], [180, __('Cada 6 meses')], [365, __('Una vez al año')]];
  const cadenceDays = (v) => { const n = Math.round(+v); return n >= 1 && n <= 3650 ? n : null; };
  function cadenceDefaults(custom) {
    const out = { ...DEFAULT_CADENCE };
    if (custom && typeof custom === 'object') for (const k of [1, 2, 3, 4, 5]) { const n = cadenceDays(custom[k]); if (n) out[k] = n; }
    return out;
  }
  const cadenceOf = (c, custom) => cadenceDays(c && c.cadence) || cadenceDefaults(custom)[Math.min(5, Math.max(1, Math.round(+(c && c.closeness) || 2)))];
  // tr: traductor a otro idioma (el servidor lo pasa para escribirle a cada uno en el suyo)
  function cadenceLabel(days, tr = __) {
    const n = cadenceDays(days); if (!n) return '';
    const p = CADENCE_PRESETS.find((x) => x[0] === n); if (p) return tr(p[1]).toLowerCase();
    return n % 30 === 0 ? tr('cada {0} meses', n / 30) : n % 7 === 0 ? tr('cada {0} semanas', n / 7) : tr('cada {0} días', n);
  }
  // Cada cuánto se hablan de verdad: la mediana de los días entre encuentros (hacen falta 3 o más), llevada al ritmo más parecido.
  function suggestCadence(dates) {
    const ds = [...new Set((dates || []).map((d) => String(d || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
    if (ds.length < 3) return null;
    const gaps = ds.slice(1).map((d, i) => Math.round((Date.parse(d) - Date.parse(ds[i])) / 864e5)).sort((a, b) => a - b);
    const med = gaps[Math.floor(gaps.length / 2)]; if (!(med >= 1)) return null;
    const near = CADENCE_PRESETS.map((x) => x[0]).reduce((a, b) => (Math.abs(Math.log(b / med)) < Math.abs(Math.log(a / med)) ? b : a));
    return { median: med, days: near, count: ds.length };
  }

  // Qué intros te funcionaron: por cada par de rubros, cuántas dieron fruto contra cuántas no (con suavizado).
  // intros: [{a, b, status, why}], groupOf(id) → rubro. Devuelve (ga, gb) → factor entre 0.7 y 1.4 para las sugerencias.
  // Cuenta como fracaso lo que habla del cruce: "no tiene sentido" o "no funcionó". Que alguno haya dicho que no vale la
  // mitad. "No me animo" y "ya se conocen" no dicen nada del cruce: antes bajaban igual ese par de rubros.
  function outcomeBoost(intros, groupOf, today) {
    const m = new Map(); const key = (x, y) => [x || '', y || ''].sort().join('|');
    intros.forEach((i) => {
      const ok = i.status === 'dio_fruto' ? 1 : i.status === 'no_funciono' || (i.status === 'descartada' && (!i.why || i.why === 'sin-sentido')) ? 0 : null; if (ok == null) return;
      const wt = (i.status === 'descartada' && !i.why ? 0.5 : ok ? valueWeight(i) : 1) * decay(today ? daysBetween(i.fruitAt || i.date, today) : 0, 730);
      const k = key(groupOf(i.a), groupOf(i.b)); const x = m.get(k) || { ok: 0, n: 0 }; x.ok += ok * wt; x.n += wt; m.set(k, x); });
    // neutro = 1; se aleja de 1 según la tasa de éxito y cuántas hubo (con 4 o más pesa del todo)
    return (ga, gb) => { const x = m.get(key(ga, gb)); if (!x) return 1; const rate = (x.ok + 1) / (x.n + 2); return Math.round(Math.min(1.4, Math.max(0.7, 1 + (rate - 0.5) * 0.8 * Math.min(1, x.n / 4))) * 100) / 100; };
  }
  // Lo que mueve tu red, por trimestre (últimos n), y quién te abrió más puertas en el último año.
  // Una intro cuenta cuando la hiciste (status hecha/dio_fruto); dio fruto, por la fecha en que lo marcaste.
  function ledger({ intros = [], favors = [], requests = [], contacts = [] }, todayStr, n = 4) {
    const q = (d) => { const [y, m] = String(d || '').split('-').map(Number); return y && m ? `${y}-T${Math.ceil(m / 3)}` : null; };
    const keys = []; let [y, t] = q(todayStr).split('-T').map(Number); for (let i = 0; i < n; i++) { keys.unshift(`${y}-T${t}`); t--; if (!t) { t = 4; y--; } }
    const Q = new Map(keys.map((k) => [k, { key: k, intros: 0, fruits: 0, given: 0, received: 0, solved: 0, met: 0, referred: 0 }]));
    const bump = (d, f) => { const x = Q.get(q(d)); if (x) x[f]++; };
    intros.forEach((i) => { if (i.status === 'hecha' || i.status === 'dio_fruto') bump(i.date, 'intros'); if (i.status === 'dio_fruto') bump(i.fruitAt || i.date, 'fruits'); });
    favors.forEach((f) => bump(f.date, f.dir === 'recibi' ? 'received' : 'given'));
    requests.forEach((r) => { if (r.status === 'resuelto') bump(r.resolvedAt || r.date, 'solved'); });
    contacts.forEach((c) => { bump(c.metAt, 'met'); if (c.introducedBy) bump(c.metAt, 'referred'); });
    // quién te abrió puertas (último año): te presentó gente, esa gente dio fruto, te hizo favores, resolvió pedidos
    const since = `${+todayStr.slice(0, 4) - 1}${todayStr.slice(4)}`; const O = new Map(); const o = (id) => { if (!O.has(id)) O.set(id, { id, brought: 0, fruits: 0, favors: 0, solved: 0, score: 0 }); return O.get(id); };
    const by = new Map(contacts.map((c) => [c.id, c]));
    contacts.forEach((c) => { if (c.introducedBy && by.has(+c.introducedBy) && (c.metAt || '') >= since) o(+c.introducedBy).brought++; });
    intros.forEach((i) => { if (i.status !== 'dio_fruto' || (i.fruitAt || i.date || '') < since) return; new Set([i.a, i.b].map((x) => by.get(+x)?.introducedBy).filter((x) => x && by.has(+x))).forEach((x) => o(+x).fruits++); });
    favors.forEach((f) => { if (f.dir === 'recibi' && by.has(+f.contactId) && (f.date || '') >= since) o(+f.contactId).favors++; });
    requests.forEach((r) => { if (r.status === 'resuelto' && by.has(+r.resolvedBy) && (r.resolvedAt || r.date || '') >= since) o(+r.resolvedBy).solved++; });
    const openers = [...O.values()].map((x) => ({ ...x, score: x.brought * 2 + x.fruits * 3 + x.favors + x.solved * 2 })).filter((x) => x.score).sort((a, b) => b.score - a.score || a.id - b.id);
    return { quarters: [...Q.values()], openers };
  }
  // Red de un socio (archivo compartido): quiénes de su red sirven para una búsqueda. people: [{n, co, r, ro, o, ci, cl}]
  // Pesa más la empresa, el rubro y el rol que lo que ofrece; a igual coincidencia, primero los que tu socio conoce mejor.
  // Gente de otra red (de un invitado o un socio) que encaja con una búsqueda o un pedido. Entiende sinónimos (abogado ≈
  // legal ≈ abogacía, valen un poco menos) e ignora lo negado ("ya no hace contabilidad"). Tiene que coincidir en lo que
  // la persona hace (nombre, empresa, rubro, rol, qué ofrece): el lugar solo suma, salvo que la búsqueda sea solo un lugar
  // ("Madrid"). people: [{n, co, r, ro, o, ci, cl}]
  const _pt = new WeakMap();
  const PEER_F = [['n', 3], ['co', 3], ['r', 2.5], ['ro', 2.5], ['o', 1.5]];
  function peerTokens(p) {
    let t = _pt.get(p); if (t) return t;
    t = {}; [...PEER_F.map((f) => f[0]), 'ci'].forEach((f) => { const set = phraseTokens(f === 'r' && p.rx ? (p.r || '') + ', ' + p.rx : p[f] || '').all; t[f] = { set, c: conceptsOf(set) }; }); // rx: su rubro dicho como el tuyo
    _pt.set(p, t); return t;
  }
  function peerMatches(people, q) {
    const qt = q instanceof Set ? q : phraseTokens(q).all; if (!qt.size) return [];
    const qc = conceptsOf(qt);
    // coincidencias de la búsqueda con un campo: las palabras iguales valen 1, un sinónimo (mismo concepto) 0,85
    const hits = (F) => {
      let n = overlap(qt, F.set).length; if (!qc.size || !F.c.size) return n;
      qc.forEach((ws, g) => { if (ws.some((w) => F.set.has(w))) return; if (F.c.has(g)) n += SYN_K; });
      return n;
    };
    return (people || []).map((p) => {
      const t = peerTokens(p); const what = PEER_F.reduce((a, [f, w]) => a + hits(t[f]) * w, 0); const place = hits(t.ci);
      const placeOnly = !what && place && [...qt].every((w) => t.ci.set.has(w));
      const s = what ? what + place : placeOnly ? place : 0;
      return { p, s: s ? s + (+p.cl || 2) / 10 : 0 };
    }).filter((x) => x.s).sort((a, b) => b.s - a.s).map((x) => x.p);
  }
  // ¿Dos nombres de rubro son lo mismo? Iguales, o del mismo grupo de sinónimos ("Abogacía" y "Legal").
  const _rt = new Map(); // nombre de rubro → sus palabras y conceptos (hay pocos nombres distintos y se comparan mucho)
  const rubroTok = (x) => { const k = String(x || ''); let t = _rt.get(k); if (!t) { const set = phraseTokens(k).all; t = { set, c: conceptsOf(set) }; if (_rt.size < 5000) _rt.set(k, t); } return t; };
  function sameRubro(a, b) {
    const A = rubroTok(a), B = rubroTok(b); if (!A.set.size || !B.set.size) return norm(a).trim() === norm(b).trim();
    if (overlap(A.set, B.set).length) return true;
    for (const g of A.c.keys()) if (B.c.has(g)) return true;
    return false;
  }
  // ¿Es el mismo rubro, no solo parecido? sameRubro sirve para buscar ("Derecho marítimo" aparece si buscás "legal");
  // para decidir dónde va alguien hace falta más: cada palabra de b tiene que ser de a o un sinónimo de a. "Abogacía" es
  // "Legal"; "Derecho marítimo" es una especialidad (marítimo no es legal): no se traga a todos los abogados.
  function rubroEquiv(a, b) {
    if (rubKey(a) === rubKey(b)) return true;
    const A = rubroTok(a), B = rubroTok(b); if (!A.set.size || !B.set.size) return false;
    const covered = new Set([...B.set].filter((t) => A.set.has(t)));
    A.c.forEach((_, g) => (B.c.get(g) || []).forEach((t) => covered.add(t)));
    return [...B.set].every((t) => covered.has(t)) && (covered.size > 0);
  }
  // ---------- nombres de rubro: el mismo rubro escrito distinto ----------
  // Clave de un rubro: sin tildes, mayúsculas, signos ni espacios de más. "Música", "musica" y " MÚSICA." son el mismo.
  const rubKey = (s) => norm(s).replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 80);
  // Rubros genéricos que se sugieren al escribir, además de los que ya usás.
  const RUBRO_SUGGESTIONS = [__('Tecnología'), __('Software'), __('Diseño'), __('Marketing'), __('Publicidad'), __('Comunicación'), __('Ventas'), __('Comercio'),
    __('Finanzas'), __('Inversiones'), __('Banca'), __('Seguros'), __('Contabilidad'), __('Legal'), __('Recursos humanos'), __('Consultoría'),
    __('Educación'), __('Salud'), __('Psicología'), __('Farmacéutica'), __('Belleza y bienestar'), __('Deportes'), __('Gastronomía'), __('Turismo'),
    __('Hotelería'), __('Eventos'), __('Inmobiliario'), __('Construcción'), __('Arquitectura'), __('Ingeniería'), __('Industria'), __('Logística'),
    __('Transporte'), __('Automotor'), __('Agro'), __('Energía'), __('Minería'), __('Medio ambiente'), __('Telecomunicaciones'), __('Ciencia e investigación'),
    __('Música'), __('Arte'), __('Cine y audiovisual'), __('Fotografía'), __('Moda'), __('Medios y periodismo'), __('Editorial'), __('Videojuegos'),
    __('Emprendimientos'), __('ONG'), __('Gobierno'), __('Política')];
  // Sugerencias para lo que se va escribiendo: primero los rubros que ya usás (existing: [[nombre, cantidad]] o [nombre]),
  // después los genéricos. Sin tildes ni mayúsculas ("musi" → "Música"), por el principio del nombre o de una palabra.
  function rubroSuggest(q, existing = [], { generic = RUBRO_SUGGESTIONS, limit = 8 } = {}) {
    const k = rubKey(q); if (!k) return [];
    const rank = (name) => { const n = rubKey(name); if (!n) return -1; if (n === k) return 0; if (n.startsWith(k)) return 1; if (n.split(' ').some((w) => w.startsWith(k))) return 2; return k.length >= 4 && n.includes(k) ? 3 : -1; };
    const seen = new Set(); const out = [];
    [...existing.map((x) => (Array.isArray(x) ? x : [x, 1])).map(([name, n]) => ({ name: String(name || '').trim(), n: +n || 1, mine: 1 })), ...generic.map((name) => ({ name, n: 0, mine: 0 }))]
      .forEach((x) => { const key = rubKey(x.name); if (!key || seen.has(key)) return; seen.add(key); const r = rank(x.name); if (r >= 0) out.push({ ...x, r }); });
    const list = out.sort((a, b) => a.r - b.r || b.mine - a.mine || b.n - a.n || a.name.localeCompare(b.name)).slice(0, limit);
    return list.length === 1 && list[0].name === String(q).trim() ? [] : list.map((x) => ({ name: x.name, mine: !!x.mine, n: x.mine ? x.n : 0 })); // ya está escrito tal cual: no hay nada que sugerir
  }
  // Lo que devolvió Claude al agrupar rubros ({groups: [{name, variants}]}) → { clave de cada variante: nombre canónico }.
  // Solo junta nombres que el usuario usa de verdad (known) y grupos de dos claves o más: nada inventado.
  function rubroAliasClean(out, known) {
    const ks = new Set((known || []).map(rubKey).filter(Boolean)); const map = {};
    ((out && Array.isArray(out.groups) && out.groups) || []).slice(0, 200).forEach((g) => {
      const name = String((g && g.name) || '').replace(/\s+/g, ' ').trim().slice(0, 60); if (!name) return;
      const keys = [...new Set([name, ...((Array.isArray(g.variants) && g.variants) || [])].map((v) => rubKey(String(v || ''))))].filter((x) => ks.has(x) && !(x in map));
      if (keys.length < 2) return;
      keys.forEach((x) => { map[x] = name; });
    });
    return map;
  }
  // Familias de rubros que Claude propone juntar bajo uno más amplio ({families: [{name, members, why}]}): "Pintura" y
  // "Música" → "Arte". Los miembros tienen que ser rubros que usás (por su nombre canónico, alias: { clave: canónico }),
  // distintos de la familia y sin repetirse entre familias. Hacen falta dos, o uno si la familia ya es un rubro tuyo.
  function rubroFamiliesClean(out, known, alias = {}) {
    const s = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
    const canon = (n) => alias[rubKey(n)] || n;
    const byKey = new Map(); (known || []).forEach((n) => { const c = s(canon(n), 60); const k = rubKey(c); if (k && !byKey.has(k)) byKey.set(k, c); });
    const used = new Set(); const fams = [];
    ((out && Array.isArray(out.families) && out.families) || []).slice(0, 20).forEach((f) => {
      const name = s(f && f.name, 60); const nk = rubKey(name); if (!nk || used.has(nk)) return;
      const ms = [...new Set(((Array.isArray(f.members) && f.members) || []).map((m) => rubKey(canon(String(m || '')))))].filter((k) => byKey.has(k) && k !== nk && !used.has(k));
      if (ms.length < (byKey.has(nk) ? 1 : 2)) return;
      [nk, ...ms].forEach((k) => used.add(k));
      fams.push({ name: byKey.get(nk) || name, members: ms.map((k) => byKey.get(k)), why: s(f.why, 160) });
    });
    return fams.slice(0, 8);
  }
  // De las formas en que escribiste un rubro, la que se muestra: la mejor escrita (con tildes y mayúscula inicial, sin
  // gritar) y, entre esas, la más usada. Si es un genérico conocido, también cuenta su forma: "musica" se ve "Música".
  // forms: Map forma → cantidad (todas de la misma clave).
  let _gk = null;
  const _nice = (s) => (s.match(/[^\x00-\x7f]/g) || []).length + (/^\p{Lu}/u.test(s) ? 1 : 0) - (s.length > 3 && s === s.toUpperCase() ? 2 : 0);
  function rubroSpell(forms) {
    const all = [...forms.entries()]; if (!all.length) return '';
    if (!_gk) _gk = new Map(RUBRO_SUGGESTIONS.map((g) => [rubKey(g), g]));
    const g = _gk.get(rubKey(all[0][0])); if (g && !forms.has(g)) all.push([g, 0]);
    return all.sort((a, b) => _nice(b[0]) - _nice(a[0]) || b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
  }
  // Nombre con el que se muestra (y agrupa) un rubro: el canónico que eligió Claude, si no la forma más usada de esa clave.
  // alias: { clave: canónico }; spell: Map clave → forma más usada.
  function rubroCanon(name, alias, spell) {
    const v = String(name || '').trim(); const k = rubKey(v); if (!k) return v;
    return (alias && alias[k]) || (spell && spell.get(k)) || v;
  }
  // ---------- el rubro de alguien a partir de su cargo y su empresa (LinkedIn) ----------
  // LinkedIn dice dónde trabaja y qué hace ("Globant", "Head of Sales"), no el rubro. La empresa no es un rubro: 30.000
  // contactos serían miles de "rubros". El rubro sale del cargo (y si no alcanza, de la empresa), en tus palabras: si ya
  // usás "Abogacía", una "Lawyer" va ahí y no a un "Legal" nuevo. Si no se puede saber ("Founder" en "Acme"), queda sin
  // rubro, con su rol: lo completa el etiquetado (Claude) o vos.
  const RUBRO_RULES = [
    ['Salud', /\b(obras? social(?:es)?|prepaga)/], // antes que Banca: "Obra Social Bancaria" es salud
    ['Software', /\b(software|developer|desarrollador(?:a|es|as)?\b(?! inmobiliari| de negocios| comercial)|desarrollo (?:de )?(?:software|web|apps?|aplicaciones|mobile|sistemas)|programad|devops|front ?end|back ?end|full ?stack|data (scien|engineer)|machine learning|\bml\b|inteligencia artificial|\bai engineer|qa (engineer|analyst)|\bsre\b|\bcto\b|(solutions?|cloud|data|enterprise|software) architect|ingenier[oa] de software|android|\bios\b|mobile engineer)/],
    ['Legal', /\b(abogad|lawyer|attorney|legal|counsel|jurid|paralegal|law firm|estudio juridico)/],
    ['Contabilidad', /\b(contador|accountant|accounting|contab|auditor|audit|\btax\b|impuest|bookkeep)/],
    ['Inversiones', /\b(investor|inversor|inversion|venture|private equity|\bvc\b|asset management|portfolio manager|fund manager|family office|capital partners)/],
    ['Banca', /\b(bank|banco|banca|banking)/],
    ['Seguros', /\b(insurance|seguros?\b|asegurador|reinsur|broker de seguros)/],
    ['Finanzas', /\b(\bcfo\b|financ|finanz|treasur|tesorer|controller|fp&a|trader|trading|fintech|credit analyst|riesgo crediticio)/],
    ['Recursos humanos', /\b(recruit|talent|desarrollo organizacional|desarrollo de talento|human resources|\bhr\b|\bhrbp\b|rrhh|recursos humanos|people (ops|operations|partner|manager|lead)|headhunt|seleccion de personal|capital humano)/],
    ['Marketing', /\b(marketing|growth|brand|\bseo\b|\bsem\b|community manager|social media|mercadotecnia|\bcmo\b)/],
    ['Publicidad', /\b(advertising|publicidad|publicista|creative director|director creativ|copywriter|redactor creativ)/],
    ['Comunicación', /\b(communications|comunicacion|public relations|relaciones publicas|\bpr (manager|lead|specialist)|vocero|spokes)/],
    ['Ventas', /\b(sales|ventas|desarrollo de negocios|desarrollador(?:a|es|as)? de negocios|desarrollo comercial|vendedor|account executive|account manager|business development|\bbdr\b|\bsdr\b|comercial|key account|desarrollo de negocios)/],
    ['Diseño', /\b(design|disen|\bux\b|\bui\b|graphic|grafic|ilustrad|illustrat)/],
    ['Psicología', /\b(psicolog|psycholog|therap|terapeut|psicoanal)/],
    ['Farmacéutica', /\b(pharma|farmac|laboratorio farmac)/],
    ['Salud', /\b(obras? social(?:es)?|prepaga|doctor|medic|physician|nurse|enfermer|salud|health|hospital|clinic|dentist|odontolog|kinesiol|nutricion|cirujan|surgeon|pediatr|cardiolog)/],
    ['Educación', /\b(teacher|profesor|docente|educa|universi|professor|lecturer|school|escuela|colegio|tutor|maestr[oa]\b|rector|decano)/],
    ['Ciencia e investigación', /\b(research|investigador|scientist|cientific|postdoc|conicet|laborator)/],
    ['Inmobiliario', /\b(real estate|inmobiliari|realtor|corredor inmobiliario|propiedades|bienes raices|desarrollador inmobiliario)/],
    ['Arquitectura', /\b(architect|arquitect)/],
    ['Construcción', /\b(construc|\bobras?\b(?! social)|civil engineer|ingenier[oa] civil)/],
    ['Logística', /\b(logist|supply chain|cadena de suministro|warehouse|deposito|shipping|freight|comercio exterior|import|export|aduan)/],
    ['Transporte', /\b(transport|airline|aerolinea|aviation|aviacion|piloto|pilot\b)/],
    ['Energía', /\b(energy|energia|\boil\b|petrol|\bgas\b|solar|renewable|renovable|electric)/],
    ['Minería', /\b(mining|mineria|minera)/],
    ['Agro', /\b(agro|agri|farm|ganad|campo|cosecha|semillas)/],
    ['Industria', /\b(manufactur|industri|plant manager|jefe de planta|fabrica|factory|produccion industrial)/],
    ['Telecomunicaciones', /\b(telecom)/],
    ['Automotor', /\b(automotive|automotr|car dealer|concesionari)/],
    ['Videojuegos', /\b(videojueg|video ?games?|gaming|game (designer|developer|studio))/],
    ['Gastronomía', /\b(chef|cocin|restaurant|gastronom|sommelier|enolog|food|bodega|vinos?\b|wine|cervec|brewer|barista)/],
    ['Hotelería', /\b(hotel|hospitality|hoteler)/],
    ['Turismo', /\b(travel|turism|tourism|viajes)/],
    ['Eventos', /\b(event|evento)/],
    ['Medios y periodismo', /\b(journalist|periodist|reporter|newsroom|\bmedia\b|medios|noticias|news\b|editor)/],
    ['Editorial', /\b(publishing|editorial|libros|books)/],
    ['Cine y audiovisual', /\b(film|cine|audiovisual|filmmak|cineasta)/],
    ['Música', /\b(music|musica|musico|\bdj\b)/],
    ['Fotografía', /\b(photograph|fotograf)/],
    ['Arte', /\b(artist|artista|galeria|gallery|curador|curator)/],
    ['Moda', /\b(fashion|moda|textil|apparel|indumentaria)/],
    ['Belleza y bienestar', /\b(beauty|belleza|\bspa\b|estetica|wellness|bienestar|yoga|cosmet)/],
    ['Deportes', /\b(sport|deport|athlete|atleta|fitness|personal trainer|entrenador)/],
    ['Gobierno', /\b(government|gobierno|ministerio|ministry|municipal|municipio|public sector|sector publico|secretari[oa] de|senado|congreso|legislatura|diputad|senador)/],
    ['ONG', /\b(\bngo\b|\bong\b|non-?profit|sin fines de lucro|fundacion|foundation|united nations|naciones unidas|unicef)/],
    ['Consultoría', /\b(consult|advisory|asesor)/],
    ['Comercio', /\b(retail|e-?commerce|comercio|tienda|store manager|supermercad)/],
    ['Tecnología', /\b(tech|tecnolog|it (?:manager|support|director|specialist|analyst|consultant|lead|admin)|(?:de|of|en) it\b|help ?desk|sistemas|informatic|cloud|cyber|ciberseg|\bdata\b|product manager|product owner|producto digital|saas)/],
    ['Ingeniería', /\b(engineer|ingenier)/],
  ];
  // mine: los rubros que ya usás ([nombre] o [[nombre, cantidad]], ya en su forma canónica). Devuelve un nombre o ''.
  function rubroIndex(mine = []) {
    const list = mine.map((x) => (Array.isArray(x) ? x : [x, 1])).map(([n, c]) => ({ name: String(n || '').trim(), n: +c || 1 })).filter((x) => x.name).sort((a, b) => b.n - a.n)
      .map((x, i) => ({ ...x, i, k: rubKey(x.name), t: [...phraseTokens(x.name).all] }));
    const byKey = new Map(); list.forEach((x) => { if (!byKey.has(x.k)) byKey.set(x.k, x); });
    const byTok = new Map(); list.forEach((x) => x.t.forEach((w) => (byTok.get(w) || byTok.set(w, []).get(w)).push(x))); // palabra → rubros tuyos que la tienen
    const memo = new Map(), memoG = new Map();
    // un rubro genérico (de las reglas) → el tuyo que es lo mismo, si lo hay (de los más usados primero)
    const yours = (g) => { if (memoG.has(g)) return memoG.get(g); const ex = byKey.get(rubKey(g)); const m = ex || list.find((x) => rubroEquiv(g, x.name)); const out = m ? m.name : g; memoG.set(g, out); return out; };
    // un rubro tuyo que aparece entero en el texto ("Fintech" en "Head of Fintech Partnerships"). skip: un "rubro" que es
    // el nombre mismo de la empresa (importaciones viejas guardaban la empresa como rubro) no se repite.
    const named = (txt, skip = '') => {
      if (!txt) return ''; const T = phraseTokens(txt).all; const sk = rubKey(skip); let best = null;
      T.forEach((w) => (byTok.get(w) || []).forEach((x) => { if ((!best || x.i < best.i) && x.k !== sk && x.t.every((y) => T.has(y))) best = x; }));
      return best ? best.name : '';
    };
    const rule = (txt) => { const v = norm(txt); const r = v && RUBRO_RULES.find(([, re]) => re.test(v)); return r ? __(r[0]) : ''; };
    function infer(role, company) {
      const key = norm(role) + '|' + norm(company); if (memo.has(key)) return memo.get(key);
      let out = named(role); if (!out) { const g = rule(role); if (g) out = yours(g); }
      if (!out) out = named(company, company); if (!out) { const g = rule(company); if (g) out = yours(g); }
      if (memo.size < 20000) memo.set(key, out); return out;
    }
    return { infer, yours };
  }
  const inferRubro = (role, company, mine) => rubroIndex(mine).infer(role, company);
  // ---------- ordenar rubros viejos: la empresa guardada como rubro ----------
  // Antes, importar una agenda guardaba la empresa como rubro ("Globant" como si fuera un sector). Esto arma, de una vez,
  // el arreglo: solo a los importados (source 'import') y solo el rubro que es el nombre de su propia empresa (o de una
  // anterior). No se toca un nombre que usás como rubro de verdad en otra ficha (donde no es su empresa, o en una cargada a
  // mano), ni uno genérico ("Legal"). El rubro nuevo sale del cargo o la empresa, en tus palabras (rubroIndex); si no se
  // sabe, queda el cargo solo. Devuelve [{ id, rubros }] con lo que cambia.
  function companyRubroFixes(contacts) {
    const cos = (c) => new Set([c.company, ...String(c.pastCompanies || '').split(/\s*[,;]\s*/)].map(rubKey).filter(Boolean));
    const gen = new Set(RUBRO_SUGGESTIONS.map(rubKey));
    const real = new Map(); // rubros que usás como rubro de verdad: clave → cantidad
    const legacy = (c, r) => c.source === 'import' && !!r && !!rubKey(r.name) && cos(c).has(rubKey(r.name));
    contacts.forEach((c) => (Array.isArray(c.rubros) ? c.rubros : []).forEach((r) => { const k = r && rubKey(r.name); if (k && !legacy(c, r)) real.set(k, (real.get(k) || 0) + 1); }));
    const names = new Map(); contacts.forEach((c) => (Array.isArray(c.rubros) ? c.rubros : []).forEach((r) => { const k = r && rubKey(r.name); if (k && real.has(k) && !names.has(k)) names.set(k, String(r.name).trim()); }));
    const R = rubroIndex([...real.entries()].map(([k, n]) => [names.get(k) || k, n]));
    const out = [];
    contacts.forEach((c) => {
      const rs = Array.isArray(c.rubros) ? c.rubros : []; if (!rs.some((r) => legacy(c, r) && !real.has(rubKey(r.name)) && !gen.has(rubKey(r.name)))) return;
      const next = []; const seen = new Set();
      rs.forEach((r) => {
        if (!r) return;
        let x = { name: String(r.name || '').trim(), role: String(r.role || '').trim() };
        if (legacy(c, r) && !real.has(rubKey(x.name)) && !gen.has(rubKey(x.name))) {
          x = { name: R.infer(x.role, x.name), role: x.role }; // x.name es la empresa (la actual o una anterior)
          if (!x.name && rs.some((y) => y && y !== r && rubKey(y.name) && norm(y.role).trim() === norm(x.role).trim())) return; // ese cargo ya está con su rubro
        }
        if (!x.name && !x.role) return;
        const k = rubKey(x.name) + '|' + norm(x.role); if (seen.has(k) || (x.name && !x.role && next.some((y) => rubKey(y.name) === rubKey(x.name)))) return;
        seen.add(k); next.push(x);
      });
      out.push({ id: c.id, rubros: next.slice(0, 8) });
    });
    return out;
  }

  // ---------- grafo: círculos reales, dibujo estable, contornos y vínculos que faltan ----------
  // Círculos por quién conoce a quién (Louvain: mueve cada nodo a la comunidad vecina que más sube la
  // modularidad y después agrupa; determinista). ids: [id], edges: [[a, b]] → Map id → índice de círculo
  // (0 = el más grande) o -1 si no tiene vínculos cargados.
  function communities(ids, edges) {
    const idx = new Map(ids.map((id, i) => [id, i])); let n = ids.length;
    let adj = Array.from({ length: n }, () => new Map()); let deg = new Array(n).fill(0); let m2 = 0;
    edges.forEach(([a, b]) => { const i = idx.get(a), j = idx.get(b); if (i == null || j == null || i === j || adj[i].has(j)) return; adj[i].set(j, 1); adj[j].set(i, 1); deg[i]++; deg[j]++; m2 += 2; });
    const lone = deg.map((d) => d === 0); let member = ids.map((_, i) => i);
    if (m2) for (let level = 0; level < 12; level++) {
      const c = Array.from({ length: n }, (_, i) => i); const tot = deg.slice(); let movedAny = false;
      for (let pass = 0; pass < 30; pass++) {
        let moved = false;
        for (let i = 0; i < n; i++) {
          const ci = c[i]; tot[ci] -= deg[i];
          const w = new Map(); adj[i].forEach((wt, j) => { if (j !== i) w.set(c[j], (w.get(c[j]) || 0) + wt); });
          let best = ci, bestG = (w.get(ci) || 0) - (tot[ci] * deg[i]) / m2;
          w.forEach((wc, cc) => { const g = wc - (tot[cc] * deg[i]) / m2; if (g > bestG + 1e-9) { bestG = g; best = cc; } });
          c[i] = best; tot[best] += deg[i]; if (best !== ci) { moved = true; movedAny = true; }
        }
        if (!moved) break;
      }
      if (!movedAny) break;
      const ren = new Map(); c.forEach((x) => { if (!ren.has(x)) ren.set(x, ren.size); });
      const nadj = Array.from({ length: ren.size }, () => new Map()); const ndeg = new Array(ren.size).fill(0);
      for (let i = 0; i < n; i++) { const a = ren.get(c[i]); ndeg[a] += deg[i]; adj[i].forEach((wt, j) => { const b = ren.get(c[j]); if (a !== b) nadj[a].set(b, (nadj[a].get(b) || 0) + wt); }); }
      member = member.map((s) => ren.get(c[s])); adj = nadj; deg = ndeg; n = ren.size;
    }
    const size = new Map(); member.forEach((g, i) => { if (!lone[i]) size.set(g, (size.get(g) || 0) + 1); });
    const first = new Map(); member.forEach((g, i) => { if (!lone[i] && !first.has(g)) first.set(g, i); });
    const order = [...size.keys()].sort((a, b) => size.get(b) - size.get(a) || first.get(a) - first.get(b));
    const rank = new Map(order.map((g, i) => [g, i]));
    return new Map(ids.map((id, i) => [id, lone[i] ? -1 : rank.get(member[i])]));
  }
  // Azar con semilla: el mismo dibujo cada vez
  const seeded = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  // Fuerzas: repulsión, un resorte por vínculo, atracción suave al centro de su círculo y choque (nadie se pisa).
  // nodes: [{x, y, r, cx?, cy?, fixed?, drag?}] (se modifican), edges: [{s, t, w}] índices. alpha0: energía inicial.
  function forceStep(nodes, edges, steps, { w = 360, h = 400, gap = 4, alpha0 = 1, len = 46, seed = 7 } = {}) {
    const rnd = seeded(seed); const N = nodes; const rep = 520 * Math.min(1, Math.sqrt(50 / Math.max(N.length, 1)));
    N.forEach((n) => { n.vx = n.vx || 0; n.vy = n.vy || 0; });
    // choque: se separan de verdad, no solo se empujan; repite hasta que no quede nada encimado (o se acaben las vueltas)
    const collide = (passes) => { for (let k = 0; k < passes; k++) { let worst = 0; for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) {
      const a = N[i], b = N[j]; let dx = b.x - a.x, dy = b.y - a.y; let d = Math.hypot(dx, dy); const need = a.r + b.r + gap; if (d >= need) continue;
      if (d < 0.01) { dx = rnd() - 0.5; dy = rnd() - 0.5; d = Math.hypot(dx, dy); }
      const ma = a.fixed || a.drag ? 0 : 1, mb = b.fixed || b.drag ? 0 : 1; if (!ma && !mb) continue; const push = (need - d) / (ma + mb) / d; worst = Math.max(worst, need - d);
      a.x -= dx * push * ma; a.y -= dy * push * ma; b.x += dx * push * mb; b.y += dy * push * mb;
    } if (worst < 0.3) return; } };
    for (let it = 0; it < steps; it++) {
      const alpha = alpha0 * (1 - it / Math.max(steps, 1)) + 0.02;
      for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) {
        const a = N[i], b = N[j]; let dx = a.x - b.x, dy = a.y - b.y; let d2 = dx * dx + dy * dy; if (d2 > 25000) continue;
        if (d2 < 0.01) { dx = rnd() - 0.5; dy = rnd() - 0.5; d2 = dx * dx + dy * dy; }
        const d = Math.sqrt(d2), f = (rep * alpha) / d2; dx /= d; dy /= d; a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
      }
      edges.forEach((e) => { const a = N[e.s], b = N[e.t]; const dx = b.x - a.x, dy = b.y - a.y; const d = Math.hypot(dx, dy) || 1; const f = (d - len - a.r - b.r) * 0.05 * (e.w || 1) * alpha; a.vx += (dx / d) * f; a.vy += (dy / d) * f; b.vx -= (dx / d) * f; b.vy -= (dy / d) * f; });
      N.forEach((n) => {
        if (n.fixed || n.drag) { n.vx = n.vy = 0; return; }
        if (n.cx != null) { n.vx += (n.cx - n.x) * 0.025 * alpha; n.vy += (n.cy - n.y) * 0.025 * alpha; }
        n.vx += (w / 2 - n.x) * 0.002 * alpha; n.vy += (h / 2 - n.y) * 0.002 * alpha;
        n.x += Math.max(-10, Math.min(10, n.vx)); n.y += Math.max(-10, Math.min(10, n.vy)); n.vx *= 0.55; n.vy *= 0.55;
      });
      collide(2);
    }
    collide(60); // al final, que no quede nadie encimado (en grupos apretados hace falta más de una vuelta)
    N.forEach((n) => { n.x = r1(n.x); n.y = r1(n.y); });
    return N;
  }
  // Envolvente convexa (cadena monótona). points: [[x, y]] → [[x, y]] en orden
  function hull(points) {
    const P = [...new Map(points.map((p) => [p.join(','), p])).values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (P.length < 3) return P;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    P.forEach((p) => { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); });
    P.slice().reverse().forEach((p) => { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); });
    return lo.slice(0, -1).concat(up.slice(0, -1));
  }
  // Parejas que probablemente se conocen y no están cargadas: amigos en común, mismo presentador,
  // mismo evento o encuentro, mismo rubro. → [{a, b, score, why}] de mayor a menor
  function likelyPairs({ contacts, relations = [], gatherings = [], interactions = [], no = [] }) {
    const ids = new Set(contacts.map((c) => c.id)); const key = (a, b) => [+a, +b].sort((x, y) => x - y).join('-');
    const have = new Set(relations.map((r) => key(r.a, r.b))); const skip = new Set(no.map(String));
    const adj = new Map([...ids].map((id) => [id, new Set()])); relations.forEach((r) => { if (ids.has(r.a) && ids.has(r.b)) { adj.get(r.a).add(r.b); adj.get(r.b).add(r.a); } });
    const S = new Map(); const add = (a, b, pts, why) => { a = +a; b = +b; if (a === b || !ids.has(a) || !ids.has(b)) return; const k = key(a, b); if (have.has(k) || skip.has(k)) return; if (!S.has(k)) S.set(k, { a: Math.min(a, b), b: Math.max(a, b), score: 0, why: [] }); const x = S.get(k); x.score += pts; if (why && !x.why.includes(why)) x.why.push(why); };
    // amigos en común (cierre de triángulos)
    adj.forEach((nb) => { const L = [...nb]; for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) add(L[i], L[j], 1, __('amigos en común')); });
    // un amigo en común que conoce a medio mundo dice poco; uno que conoce a pocos, mucho (Adamic-Adar, tope 1,3 c/u)
    const aa = (y) => Math.min(1.3, Math.log(4) / Math.log(Math.max(2, adj.get(y).size)));
    S.forEach((x) => { const cm = [...adj.get(x.a)].filter((y) => adj.get(x.b).has(y)); const n = cm.length; x.common = n; x.score = n >= 2 ? Math.round(cm.reduce((a, y) => a + aa(y), 0) * 150) / 100 : 0; if (n < 2) x.why = []; });
    const byIntro = new Map(); contacts.forEach((c) => { if (c.introducedBy) { if (!byIntro.has(+c.introducedBy)) byIntro.set(+c.introducedBy, []); byIntro.get(+c.introducedBy).push(c.id); } });
    byIntro.forEach((L) => { for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) add(L[i], L[j], 2, __('los presentó la misma persona')); });
    gatherings.forEach((e) => { const L = [...new Set([...(e.met || []), ...(e.attendees || []).filter((x) => typeof x === 'number')])]; if (L.length > 12) return; for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) add(L[i], L[j], 2, __('estuvieron en {0}', e.title || __('el mismo evento'))); });
    interactions.forEach((it) => { const L = [...new Set(it.contactIds || [])]; if (L.length < 2 || L.length > 8) return; for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) add(L[i], L[j], it.pts || 3, it.why || __('los viste juntos')); });
    const rub = (c) => norm((c.rubros || [])[0]?.name || ''); const byRub = new Map(); contacts.forEach((c) => { const r = rub(c); if (!r) return; if (!byRub.has(r)) byRub.set(r, []); byRub.get(r).push(c.id); });
    const byC = new Map(contacts.map((c) => [c.id, c]));
    S.forEach((x) => { if (x.score <= 0) return; const ca = byC.get(x.a), cb = byC.get(x.b); if (rub(ca) && rub(ca) === rub(cb)) { x.score += 0.5; x.why.push(__('mismo rubro')); } });
    return [...S.values()].filter((x) => x.score >= 2).map((x) => ({ a: x.a, b: x.b, score: x.score, why: (x.common >= 2 ? [__('{0} amigos en común', x.common)] : []).concat(x.why.filter((w) => w !== 'amigos en común')) })).sort((p, q) => q.score - p.score || p.a - q.a || p.b - q.b);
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
    // además de las palabras, cada concepto (grupo de sinónimos) cuenta como una palabra más: "abogado" ↔ "legal"
    const keys = (set) => { const c = conceptsOf(set); return c.size ? [...set, ...[...c.keys()].map((g) => '=' + g)] : set; };
    const idx = { s: new Map(), i: new Map() }; const add = (m, t, id) => { if (!m.has(t)) m.set(t, []); m.get(t).push(id); };
    const K3 = items.map((x) => ({ id: x.id, o: keys(x.o), s: keys(x.s), i: keys(x.i) }));
    K3.forEach((x) => { x.s.forEach((t) => add(idx.s, t, x.id)); x.i.forEach((t) => add(idx.i, t, x.id)); });
    const seen = new Set(); const out = [];
    const pair = (a, b) => { if (a === b) return; const k = a < b ? a + '-' + b : b + '-' + a; if (seen.has(k)) return; seen.add(k); out.push(a < b ? [a, b] : [b, a]); };
    K3.forEach((x) => {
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
  // Coincidencias entre dos listas de palabras: las iguales y, además, las que nombran el mismo concepto con otra
  // palabra (un sinónimo vale 0,85). → [{a, b, k}] con la palabra de cada lado.
  // HA / HB (opcional): las palabras principales de cada frase. Si en un concepto ya coincidió una palabra igual pero
  // acompañante ("gráfico" en "diseño gráfico" ↔ "diseñadora gráfica"), eso no tapa al sinónimo entre las principales
  // (diseño ↔ diseñadora): se suma si vale más. Si las principales ya coincidieron iguales, no se cuenta dos veces.
  const SYN_K = 0.85;
  const headK = (HA, HB, a, b) => { const x = !HA || HA.has(a), y = !HB || HB.has(b); return x && y ? 1 : x || y ? 0.6 : 0.35; };
  function hits(A, B, HA, HB) {
    const out = overlap(A, B).map((t) => ({ a: t, b: t, k: 1 }));
    const ca = conceptsOf(A); if (!ca.size) return out; const cb = conceptsOf(B); if (!cb.size) return out;
    const used = new Set(out.map((h) => h.a));
    ca.forEach((as, g) => {
      const bs = cb.get(g); if (!bs) return;
      const fa = as.filter((t) => !used.has(t)), fb = bs.filter((t) => !used.has(t)); if (!fa.length || !fb.length) return;
      const exact = out.filter((h) => as.includes(h.a)).reduce((m, h) => Math.max(m, h.k * headK(HA, HB, h.a, h.b)), 0);
      let best = null; fa.forEach((a) => fb.forEach((b) => { const v = SYN_K * headK(HA, HB, a, b); if (!best || v > best.v) best = { a, b, v }; }));
      if (best.v <= exact) return;
      out.push({ a: best.a, b: best.b, k: SYN_K }); as.forEach((t) => used.add(t)); bs.forEach((t) => used.add(t));
    });
    return out;
  }
  // Cuánto vale hoy lo que alguien busca, según hace cuánto se confirmó (ver vigencia): viejo pesa menos de la mitad.
  const SEEKS_FRESH = { vigente: 1, tibia: 0.7, vieja: 0.4, sin_registro: 0.7 };
  const seeksFactor = (v) => (v && v.seeks ? SEEKS_FRESH[v.seeks] ?? 1 : 1);
  // Coincidencias entre dos personas (ta, tb: {o, s, i} = ofrece, busca, le interesa) y si alcanzan para sugerir la intro.
  // Lo que uno ofrece y el otro busca es lo que más pesa; "le interesa" o intereses en común piden al menos 2 coincidencias.
  // ta.sf / tb.sf (opcional): cuánto vale lo que busca cada uno según qué tan al día está (seeksFactor).
  // ¿Alcanza para sugerir la intro en ese nivel? (lo mismo que matchPair(...).ok, sin volver a calcular las coincidencias)
  const matchOk = (m, level = 'normal') => { const L = SUG_LEVELS[level] || SUG_LEVELS.normal; return !!m && (m.biz >= L.biz || (m.soft >= L.soft && m.distinct >= L.minSoft)); };
  function matchPair(ta, tb, w, level = 'normal') {
    // palabra principal en las dos frases: vale entero; en una sola: 0,6; solo como acompañante en ambas: 0,35
    const isHead = (H, t) => (H ? H.has(t) : true);
    const sum = (arr, H1, H2) => arr.reduce((acc, h) => acc + h.k * ((w(h.a) + w(h.b)) / 2) * (isHead(H1, h.a) && isHead(H2, h.b) ? 1 : isHead(H1, h.a) || isHead(H2, h.b) ? 0.6 : 0.35), 0);
    // cada palabra cuenta una vez por par: si B busca "contador" y además le interesa, lo que ofrece A no suma dos veces;
    // y un interés de B que ya cruzó con lo que ofrece A no vuelve a contar como interés en común
    const hab = hits(ta.o, tb.s, ta.oh, tb.sh), hba = hits(tb.o, ta.s, tb.oh, ta.sh);
    const oA = new Set(hab.map((h) => h.a)), oB = new Set(hba.map((h) => h.a));
    const hai = hits(ta.o, tb.i, ta.oh, tb.ih).filter((h) => !oA.has(h.a)), hbi = hits(tb.o, ta.i, tb.oh, ta.ih).filter((h) => !oB.has(h.a));
    const iB = new Set(hai.map((h) => h.b)), iA = new Set(hbi.map((h) => h.b));
    const hsh = hits(ta.i, tb.i, ta.ih, tb.ih).filter((h) => !iA.has(h.a) && !iB.has(h.b));
    const side = (hs) => hs.map((h) => h.a);
    const ab = side(hab), ba = side(hba), ai = side(hai), bi = side(hbi), shared = side(hsh);
    const biz = 3 * (sum(hab, ta.oh, tb.sh) * (tb.sf ?? 1) + sum(hba, tb.oh, ta.sh) * (ta.sf ?? 1)), help = sum(hai, ta.oh, tb.ih) + sum(hbi, tb.oh, ta.ih), aff = 0.8 * sum(hsh, ta.ih, tb.ih);
    const distinct = new Set([...ab, ...ba, ...ai, ...bi, ...shared]).size;
    const ok = matchOk({ biz, soft: help + aff, distinct }, level);
    // lo que se guarda para aprender: las palabras de los dos lados
    const both = [...new Set([hab, hba, hai, hbi, hsh].flat().flatMap((h) => [h.a, h.b]))];
    return { ab, ba, ai, bi, shared, score: biz + help + aff, ok, biz, soft: help + aff, distinct, both, stale: !!((hab.length && (tb.sf ?? 1) < 1) || (hba.length && (ta.sf ?? 1) < 1)) };
  }

  // Palabras que hicieron coincidir a dos personas (para aprender de lo que descartás o de lo que funcionó)
  const matchTokens = (m) => [...new Set(m.both || [...(m.ab || []), ...(m.ba || []), ...(m.ai || []), ...(m.bi || []), ...(m.shared || [])])].slice(0, 20);
  // Cuánto pesa hoy algo que pasó hace `days` días: a los `half` días vale la mitad (lo viejo enseña menos).
  const decay = (days, half = 365) => (days > 0 ? Math.pow(0.5, days / half) : 1);
  const daysBetween = (from, to) => { const a = Date.parse(String(from || '').slice(0, 10)), b = Date.parse(String(to || '').slice(0, 10)); return isNaN(a) || isNaN(b) ? 0 : Math.max(0, (b - a) / 864e5); };
  // Aprendizaje por palabra: cuántas veces estuvo en un cruce descartado por "no tiene sentido" y cuántas en una intro
  // que dio fruto. Antes cada descarte multiplicaba ×0,6 todas las palabras del par, para siempre y según el orden.
  // Ahora es una cuenta con suavizado: la culpa de un descarte se reparte entre las palabras del par (1/√n), lo viejo
  // pesa menos (mitad por año) y no depende del orden. Devuelve un factor entre 0,2 y 1,5 (1 = no aprendió nada).
  // Una intro que se hizo y "no funcionó" también baja esas palabras, a la mitad: puede haber sido por las personas y
  // no por el cruce (lo mismo que ya cuentan el cruce de rubros y el predictor).
  function learnedWeights(intros, today) {
    const st = new Map();
    (intros || []).forEach((i) => {
      const good = i.status === 'dio_fruto', nope = i.status === 'no_funciono', bad = nope || (i.status === 'descartada' && i.why === 'sin-sentido');
      if ((!good && !bad) || !Array.isArray(i.tokens) || !i.tokens.length) return;
      const k = (good ? valueWeight(i) : nope ? 0.5 : 1) * decay(today ? daysBetween(good ? i.fruitAt || i.date : i.date, today) : 0) / Math.sqrt(i.tokens.length);
      i.tokens.forEach((t) => { const x = st.get(t) || { g: 0, b: 0 }; if (good) x.g += k; else x.b += k; st.set(t, x); });
    });
    const f = new Map();
    st.forEach((x, t) => { const rate = (x.g + 1) / (x.g + x.b + 2); const v = rate < 0.5 ? 0.2 + 1.6 * rate : 1 + (rate - 0.5) * 1.5; if (Math.abs(v - 1) > 0.01) f.set(t, Math.round(Math.min(1.5, Math.max(0.2, v)) * 100) / 100); });
    const fn = (t) => f.get(t) || 1;
    fn.entries = [...f.entries()]; // para mostrar qué aprendió
    return fn;
  }

  // Huella corta de lo que alguien ofrece y busca (lo que escribió quien lo cargó o la persona misma): para saber si
  // cambió desde que Claude analizó la red. Igual con mayúsculas, tildes o espacios de más.
  function profileKey(c) {
    const t = [c && c.seeks, c && c.canHelp].map((x) => norm(x).replace(/\s+/g, ' ').trim()).join('|');
    let h = 2166136261; for (let k = 0; k < t.length; k++) { h ^= t.charCodeAt(k); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }

  // ---------- variedad: que una sola persona no ocupe media lista ----------
  // items: [{a, b, <key>}] → los mismos, reordenados: cada vez que alguien ya apareció, su próxima sugerencia vale ×rep.
  function diversify(items, { key = 'score', rep = 0.75, max = 40 } = {}) {
    const pool = items.slice().sort((x, y) => y[key] - x[key]); const out = []; const seen = new Map(); const n = (id) => seen.get(id) || 0;
    while (pool.length && out.length < max) {
      let bi = 0, bv = -Infinity;
      for (let i = 0; i < pool.length; i++) { const x = pool[i]; if (x[key] <= bv) break; const v = x[key] * Math.pow(rep, n(x.a) + n(x.b)); if (v > bv) { bv = v; bi = i; } }
      const [x] = pool.splice(bi, 1); out.push(x); seen.set(x.a, n(x.a) + 1); seen.set(x.b, n(x.b) + 1);
    }
    return out;
  }

  // ---------- predictor de fruto ----------
  // Para un par A×B, la chance de que la intro se acepte y sirva. Junta en una sola escala todo lo que se sabe en el
  // momento de sugerirla (las "señales") y aprende de lo que pasó después con las tuyas.
  // Señales (sig), tal como se guardan en la intro: biz (ofrece↔busca), soft (le interesa / intereses), ai (puntaje de
  // Claude 0-10), cl (cercanía promedio 1-5), fr (qué tan al día está tu vínculo con ambos, 0-1), cm (amigos en común),
  // sg (mismo grupo), sc (misma ciudad), ob (cómo te fue con ese cruce de rubros, 0,7-1,4), co (tasa colectiva 0-1 o null).
  const FRUIT_FEATS = [
    ['biz', __('lo que uno ofrece y el otro busca'), (s) => Math.min(1, (+s.biz || 0) / 8), 2.2],
    ['soft', __('intereses en común'), (s) => Math.min(1, (+s.soft || 0) / 6), 0.9],
    ['ai', __('la lectura de Claude'), (s) => Math.min(1, (+s.ai || 0) / 10), 2.0],
    ['cl', __('qué tan cerca los tenés'), (s) => (Math.min(5, Math.max(1, +s.cl || 2)) - 1) / 4, 0.8],
    ['fr', __('vínculos al día'), (s) => Math.min(1, Math.max(0, s.fr == null ? 0.4 : +s.fr)), 0.6],
    ['cm', __('amigos en común'), (s) => Math.min(1, (+s.cm || 0) / 3), 0.5],
    ['sg', __('ser del mismo grupo'), (s) => (s.sg ? 1 : 0), -0.2],
    ['sc', __('vivir en la misma ciudad'), (s) => (s.sc ? 1 : 0), 0.3],
    ['ob', __('cómo te fue con ese cruce de rubros'), (s) => (Math.min(1.4, Math.max(0.7, +s.ob || 1)) - 1) / 0.4, 0.8],
    ['co', __('lo que les funciona a otros'), (s) => (s.co == null ? 0 : (Math.min(1, Math.max(0, +s.co)) - 0.3) / 0.3), 0.6],
    ['mo', __('que sea el momento'), (s) => Math.min(1, Math.max(0, +s.mo || 0)), 0.7],
    ['fa', __('haberlos presentado mucho este mes'), (s) => Math.min(1, (+s.fa || 0) / 3), -0.5],
  ];
  // ¿Van a decir que sí? Es otra pregunta que "¿va a servir?": hay gente que acepta casi siempre y gente que casi nunca.
  // ac: cuántas veces dijeron que sí los dos cuando les preguntaste (tasa suavizada, 0-1; null = sin historia).
  const ACCEPT_FEATS = [
    ['ac', __('que suelan decir que sí'), (s) => (s.ac == null ? 0 : (Math.min(1, Math.max(0, +s.ac)) - 0.67) / 0.33), 1.4],
    ['cl', __('qué tan cerca los tenés'), (s) => (Math.min(5, Math.max(1, +s.cl || 2)) - 1) / 4, 0.7],
    ['fr', __('vínculos al día'), (s) => Math.min(1, Math.max(0, s.fr == null ? 0.4 : +s.fr)), 0.7],
    ['cm', __('amigos en común'), (s) => Math.min(1, (+s.cm || 0) / 3), 0.5],
    ['biz', __('lo que uno ofrece y el otro busca'), (s) => Math.min(1, (+s.biz || 0) / 8), 0.5],
    ['fa', __('haberlos presentado mucho este mes'), (s) => Math.min(1, (+s.fa || 0) / 3), -0.6],
  ];
  const ACCEPT_BIAS = 0.2;
  const FRUIT_BIAS = -2.2;
  const fruitVector = (sig) => FRUIT_FEATS.map((f) => f[2](sig || {}));
  const sigmoid = (z) => 1 / (1 + Math.exp(-z));
  // Una intro que trajo un cliente enseña más que una que quedó en un café: pesa según qué generó y cuánto (1 a 2).
  const VALUE_BONUS = { cliente: 0.5, inversion: 0.5, socio: 0.5, trabajo: 0.4, negocio: 0.4, proveedor: 0.3 };
  function valueWeight(i) {
    const v = i && i.value; if (!v || !v.kind) return 1;
    return Math.round(Math.min(2, 1 + (VALUE_BONUS[v.kind] ?? 0.2) + Math.min(0.5, Math.log10(1 + Math.max(0, +v.amount || 0)) / 10)) * 100) / 100;
  }
  // Qué enseña cada intro sobre si sirve: {y: 0-1, w: cuánto pesa} o null si todavía no se sabe.
  // Que alguno haya dicho que no ya no entra acá: eso lo aprende el modelo de aceptación (acceptLabel).
  function fruitLabel(i, today) {
    if (!i) return null;
    if (i.status === 'dio_fruto') return { y: 1, w: valueWeight(i) };
    if (i.status === 'no_funciono') return { y: 0.1, w: 1 };
    if (i.status === 'descartada') return i.why === 'sin-sentido' ? { y: 0, w: 1 } : null;
    if (i.status === 'hecha') {
      // lo que contaron los presentados desde su link ("¿te sirvió?"), mientras no la marques vos: enseña, pero menos
      const said = ['a', 'b'].map((s) => i.optin && i.optin[s] && i.optin[s].outcome).filter(Boolean);
      if (said.length) return said.every((x) => x === 'si') ? { y: 1, w: said.length === 2 ? 0.7 : 0.5 } : said.every((x) => x === 'no') ? { y: 0.1, w: 0.5 } : { y: 0.6, w: 0.4 };
      return today && daysBetween(i.date, today) >= 90 ? { y: 0.4, w: 0.5 } : null; // se hizo y no se supo más
    }
    if (i.status === 'ignorada') return { y: 0.2, w: 0.3 }; // la viste varios días y no hiciste nada
    return null;
  }
  // Lo que dijo cada lado de una intro: 'si', 'no' o null (no se le preguntó o no contestó)
  const sideSaid = (i, s) => { const o = i.optin && i.optin[s]; return i[s + 'Ok'] === true || (o && o.answer === 'si') ? 'si' : i[s + 'Ok'] === false || (o && o.answer === 'no') ? 'no' : null; };
  const INTRO_DONE = ['hecha', 'dio_fruto', 'no_funciono'];
  // Qué enseña cada intro sobre si aceptan: se hizo (1), alguno dijo que no (0), o todavía no se sabe (null)
  function acceptLabel(i) {
    if (!i) return null;
    if (sideSaid(i, 'a') === 'no' || sideSaid(i, 'b') === 'no') return { y: 0, w: 1 };
    if (INTRO_DONE.includes(i.status)) return { y: 1, w: 1 };
    if (i.status === 'descartada' && !i.why) return { y: 0, w: 0.7 }; // archivada sin motivo: alguno no quiso
    return null;
  }
  // Cuántas veces dijo que sí y que no cada persona cuando le preguntaste → Map id → {yes, no}
  function acceptStats(intros) {
    const m = new Map(); const at = (id) => m.get(+id) || m.set(+id, { yes: 0, no: 0 }).get(+id);
    (intros || []).forEach((i) => ['a', 'b'].forEach((s) => { const said = sideSaid(i, s) || (INTRO_DONE.includes(i.status) ? 'si' : null); if (said) at(i[s])[said === 'si' ? 'yes' : 'no']++; }));
    return m;
  }
  // Tasa suavizada (sin historia: 0,67). Para un par, la más baja de los dos: alcanza con que uno diga que no.
  const acceptRate = (x) => (x ? Math.round(((x.yes + 2) / (x.yes + x.no + 3)) * 100) / 100 : null);
  // Regresión logística que arranca en los pesos de fábrica y se aleja de ellos solo cuando hay evidencia (con pocos
  // ejemplos casi no se mueve). Determinista. ex: [{x, y, w}]
  function logit(FEATS, BIAS, ex, strength = 3) {
    const w0 = FEATS.map((f) => f[3]); const w = w0.slice(); let b = BIAS; const n = ex.reduce((a, e) => a + e.w, 0);
    if (ex.length) for (let it = 0; it < 400; it++) {
      const g = w.map((v, k) => strength * (v - w0[k])); let gb = strength * (b - BIAS);
      ex.forEach((e) => { const d = (sigmoid(b + e.x.reduce((a, v, k) => a + v * w[k], 0)) - e.y) * e.w; e.x.forEach((v, k) => { g[k] += d * v; }); gb += d; });
      const lr = 0.5 / (n + strength); for (let k = 0; k < w.length; k++) w[k] -= lr * g[k]; b -= lr * gb;
    }
    const predict = (sig) => { const x = FEATS.map((f) => f[2](sig || {})); return Math.round(sigmoid(b + x.reduce((a, v, k) => a + v * w[k], 0)) * 1000) / 1000; };
    // qué señales pesan más o menos que de fábrica (para mostrar qué aprendió)
    const learned = FEATS.map((f, k) => ({ key: f[0], label: f[1], w: Math.round(w[k] * 100) / 100, base: f[3], delta: Math.round((w[k] - f[3]) * 100) / 100 })).filter((x) => Math.abs(x.delta) >= 0.05).sort((p, q) => Math.abs(q.delta) - Math.abs(p.delta));
    return { predict, n: ex.length, weights: w, bias: b, learned };
  }
  const examplesOf = (FEATS, examples, label, today) => (examples || []).map((e) => { if (!e || !e.sig) return null; const l = e.y != null ? { y: +e.y, w: e.w == null ? 1 : +e.w } : label(e, today); return l ? { x: FEATS.map((f) => f[2](e.sig)), y: l.y, w: l.w * decay(today ? daysBetween(e.fruitAt || e.date, today) : 0, 730) } : null; }).filter(Boolean);
  // examples: [{sig, y, w}] (o intros con sig: se etiquetan con fruitLabel / acceptLabel).
  const fruitModel = (examples, { today, strength = 3 } = {}) => logit(FRUIT_FEATS, FRUIT_BIAS, examplesOf(FRUIT_FEATS, examples, fruitLabel, today), strength);
  const acceptModel = (examples, { today, strength = 3 } = {}) => logit(ACCEPT_FEATS, ACCEPT_BIAS, examplesOf(ACCEPT_FEATS, examples, acceptLabel, today), strength);
  const fruitBand = (p) => (p >= 0.6 ? 'alta' : p >= 0.4 ? 'media' : 'baja');
  const acceptBand = (p) => (p >= 0.72 ? 'probable' : p >= 0.5 ? 'puede' : 'dificil');
  // ¿Acierta? De las intros que ya tienen resultado, cuántas dieron fruto según la chance que se les había dado.
  // Cuenta las que se hicieron o se descartaron por no tener sentido, y mira la chance guardada en ese momento (sig.pf).
  // → { n, bands: {alta: {n, ok}, media, baja}, verdict: 'bien' | 'mal' | null (todavía no se puede decir) }
  function calibration(intros, today) {
    const bands = { alta: { n: 0, ok: 0 }, media: { n: 0, ok: 0 }, baja: { n: 0, ok: 0 } }; let n = 0;
    (intros || []).forEach((i) => {
      const pf = i && i.sig && i.sig.pf; if (pf == null) return;
      const y = i.status === 'dio_fruto' ? 1 : i.status === 'no_funciono' || (i.status === 'descartada' && i.why === 'sin-sentido') || (i.status === 'hecha' && today && daysBetween(i.date, today) >= 90) ? 0 : null; if (y == null) return;
      const b = bands[fruitBand(+pf)]; b.n++; b.ok += y; n++;
    });
    const rate = (b) => (b.n ? b.ok / b.n : null); const hi = rate(bands.alta), lo = bands.baja.n + bands.media.n ? (bands.baja.ok + bands.media.ok) / (bands.baja.n + bands.media.n) : null;
    const verdict = bands.alta.n >= 3 && bands.baja.n + bands.media.n >= 3 ? (hi > lo ? 'bien' : 'mal') : null;
    return { n, bands, verdict };
  }
  // Para aprender de lo que hoy no se sugeriría: de los cruces que no llegan al nivel elegido, elige hasta n para mostrar
  // marcados como "para probar". Los mejores de esos, rotando con la fecha (seed), así no son siempre los mismos ni
  // cambian cada vez que abrís la pantalla. items: [{a, b, p}]
  // boost(x) (opcional): cuánto más vale probar ese cruce (por ejemplo, gente con la que todavía no hay intros: es de
  // lo que menos se sabe).
  function pickExplore(items, n = 2, seed = '', boost = null) {
    const v = (x) => x.p * (boost ? boost(x) : 1);
    const pool = (items || []).slice().sort((x, y) => v(y) - v(x) || x.a - y.a || x.b - y.b).slice(0, 8); if (!pool.length) return [];
    let h = 2166136261; for (const ch of String(seed)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } h >>>= 0;
    const out = []; const used = new Set();
    for (let k = 0; k < pool.length && out.length < n; k++) { const x = pool[(h + k * 3) % pool.length]; if (used.has(x)) continue; if (out.some((y) => y.a === x.a || y.b === x.b || y.a === x.b || y.b === x.a)) continue; used.add(x); out.push(x); }
    return out;
  }

  // ---------- lo que les funciona a otros (capa colectiva) ----------
  // Solo viajan cuentas por cruce de rubros y tipo de intro: nunca personas, nombres ni fechas. Y un cruce se comparte
  // recién cuando lo aportan al menos `minUsers` personas distintas, así no se puede deducir lo que hizo una sola.
  const rubroKey = (c) => norm(((c && c.rubros) || []).filter((r) => r && r.name).map((r) => r.name)[0] || '').trim().slice(0, 40);
  const collectiveKey = (ga, gb, type) => [ga || '', gb || ''].sort().join('|') + '#' + (type || 'negocio');
  // Las cuentas de una persona: por cada cruce, cuántas intros terminaron (n) y cuántas dieron fruto (ok)
  function collectiveCounts(intros, contacts) {
    const by = new Map((contacts || []).map((c) => [c.id, c])); const out = {};
    (intros || []).forEach((i) => {
      const ok = i.status === 'dio_fruto' ? 1 : i.status === 'no_funciono' || (i.status === 'descartada' && i.why === 'sin-sentido') ? 0 : null; if (ok == null) return;
      const ga = rubroKey(by.get(+i.a)), gb = rubroKey(by.get(+i.b)); if (!ga || !gb) return;
      const k = collectiveKey(ga, gb, i.type); const x = out[k] || (out[k] = { n: 0, ok: 0 }); x.n++; x.ok += ok;
    });
    return out;
  }
  // Junta las cuentas de varias personas y deja solo los cruces que aportaron al menos minUsers
  function collectiveMerge(list, minUsers = 2) {
    const m = {}; (list || []).forEach((c) => Object.entries(c || {}).forEach(([k, x]) => { const y = m[k] || (m[k] = { n: 0, ok: 0, u: 0 }); y.n += +x.n || 0; y.ok += +x.ok || 0; y.u++; }));
    const out = {}; Object.entries(m).forEach(([k, x]) => { if (x.u >= minUsers) out[k] = { n: x.n, ok: x.ok }; });
    return out;
  }
  // (ga, gb, type) → tasa de fruto suavizada (0-1) o null si de ese cruce no hay datos
  function collectiveRate(stats) {
    return (ga, gb, type) => { const x = stats && stats[collectiveKey(ga, gb, type)]; return x && x.n >= 3 ? Math.round(((x.ok + 1) / (x.n + 3)) * 100) / 100 : null; };
  }

  // vCard 3.0 para pasar un contacto (sin notas: solo nombre, rubro y medios de contacto)
  function buildVcard(c) {
    const e = (v) => String(v || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
    const name = String(c.name || '').trim(); const parts = name.split(/\s+/);
    const last = parts.length > 1 ? parts.slice(-1)[0] : ''; const first = parts.length > 1 ? parts.slice(0, -1).join(' ') : name;
    const L = ['BEGIN:VCARD', 'VERSION:3.0', 'FN:' + e(name), `N:${e(last)};${e(first)};;;`];
    const r = (c.rubros || []).find((x) => x && x.name) || jobsOf(c)[0];
    if (c.company || (r && r.name)) L.push('ORG:' + e(c.company || r.name));
    if (r && r.role) L.push('TITLE:' + e(r.role));
    methodsOf(c).forEach((m) => {
      if (m.type === 'phone' || m.type === 'whatsapp') L.push(`TEL;TYPE=${m.type === 'whatsapp' ? 'CELL' : 'VOICE'}:${e(m.value)}`);
      else if (m.type === 'email') L.push('EMAIL;TYPE=INTERNET:' + e(m.value));
      else { const h = methodHref(m); if (h) L.push('URL:' + e(h)); }
    });
    if (c.city || c.country) L.push(`ADR:;;;${e(c.city)};;;${e(c.country)}`);
    if (c.contactPref) L.push('NOTE:' + e(__('Prefiere que le escriban por: {0}', c.contactPref)));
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
  // ---------- ¿quién hace X? ----------
  // Palabras de la pregunta que no dicen QUÉ se busca ("¿qué contactos tengo que hagan…?", "o algo afín")
  const WHO_STOP = new Set(['tengo', 'tenga', 'tengan', 'hagan', 'haga', 'hacen', 'trabaja', 'trabajan', 'trabaje', 'trabajen', 'dedica', 'dedican', 'dedique', 'dediquen', 'sepan', 'sepa', 'pueda', 'puedan', 'conozco', 'conozca', 'conozcan', 'afin', 'afines', 'similar', 'similares', 'parecido', 'parecida', 'parecidos', 'relacionado', 'relacionada', 'relacionados', 'vinculado', 'vinculados', 'metido', 'metidos', 'esten', 'estan', 'algun', 'ningun', 'ninguno', 'alguno', 'sean', 'cualquiera', 'onda', 'estilo', 'mios', 'tiene', 'cuales', 'cual', 'dame', 'decime', 'mostrame', 'lista', 'listado', 'gente', 'quienes', 'quien', 'nadie', 'conocidos', 'amigos', 'contactos', 'contacto', 'personas', 'alguien', 'temas', 'tema', 'rubro', 'rubros', 'area', 'mundo', 'sector']
    .map((w) => stem(w)));
  // Siglas de 2-3 letras que sí dicen algo (las demás palabras cortas se ignoran)
  const SHORT_STOP = new Set('que con los las del una uno unos hay mas sus por sin son soy muy ser ver dar tal mis tus les nos ese esa eso oye che sea fue era van voy hoy ahi tan vos el la lo le se te me al de en un es si no ni ya yo mi tu su'.split(' '));
  // Sinónimos y oficios afines: si preguntás por uno, también cuentan los otros (valen un poco menos)
  const SYN = [
    'abogado abogada abogacia legal derecho juridico juridica estudio-juridico',
    'escribano escribania notario notarial',
    'contador contadora contable contabilidad impuestos impositivo tributario',
    'inversor inversora inversion inversiones capital fondos financiamiento venture',
    'arquitecto arquitecta arquitectura',
    'construccion constructora obra obras albanil',
    'medico medica medicina doctor doctora clinica salud',
    'marketing publicidad branding growth agencia-digital',
    'programador programadora desarrollador desarrolladora software programacion developer sistemas',
    'disenador disenadora diseno grafico grafica',
    'inmobiliaria inmobiliario inmuebles propiedades bienes-raices real-estate',
    'gastronomia gastronomico restaurante restaurantes cocina chef cocinero',
    'seguros aseguradora productor-de-seguros',
    'reclutamiento recruiting headhunter seleccion talento recursos-humanos rrhh',
    'periodista periodismo prensa',
    'fotografo fotografa fotografia',
    'psicologo psicologa psicologia terapia terapeuta',
    'logistica transporte envios distribucion fletes',
    'importacion importador exportacion exportador comercio-exterior aduana',
    'docente profesor profesora educacion ensenanza',
    'crypto cripto blockchain web3',
    'igaming casino casinos apuestas betting',
    'ecommerce e-commerce tienda-online marketplace',
    'dentista odontologo odontologa odontologia',
    'pediatra pediatria',
    'nutricionista nutricion',
    'entrenador entrenadora fitness gimnasio personal-trainer',
    'veterinario veterinaria',
    'traductor traductora traduccion',
    'musico musica productor-musical',
    'audiovisual video filmmaker productora cine',
    'eventos organizador-de-eventos productora-de-eventos',
    'banco bancos bancario finanzas financiero',
  ].map((g) => g.split(' ').map((w) => [...tokens(w.replace(/-/g, ' '))]).filter((x) => x.length));
  // Para cada palabra (raíz), los grupos de palabras afines
  const synOf = (t) => { const out = []; SYN.forEach((g) => { if (g.some((ws) => ws.length === 1 && ws[0] === t)) g.forEach((ws) => { if (!(ws.length === 1 && ws[0] === t)) out.push(ws); }); }); return out; };
  // Conceptos: cada grupo de sinónimos es uno. Sirve para cruzar "abogado" con "legal" también en las intros y en los
  // pedidos repetidos, no solo en "¿Quién hace…?". conceptsOf(set) → Map grupo → palabras de ese set que lo nombran.
  const CONCEPT_ONE = new Map(); const CONCEPT_MULTI = [];
  SYN.forEach((g, gi) => g.forEach((ws) => { if (ws.length === 1) { if (!CONCEPT_ONE.has(ws[0])) CONCEPT_ONE.set(ws[0], []); CONCEPT_ONE.get(ws[0]).push(gi); } else CONCEPT_MULTI.push({ ws, gi }); }));
  const _cc = new WeakMap();
  function conceptsOf(set) {
    if (_cc.has(set)) return _cc.get(set);
    const m = new Map(); const add = (gi, t) => { if (!m.has(gi)) m.set(gi, []); if (!m.get(gi).includes(t)) m.get(gi).push(t); };
    set.forEach((t) => (CONCEPT_ONE.get(t) || []).forEach((gi) => add(gi, t)));
    CONCEPT_MULTI.forEach(({ ws, gi }) => { if (ws.every((t) => set.has(t))) ws.forEach((t) => add(gi, t)); });
    _cc.set(set, m); return m;
  }
  // Las mismas palabras, con los sinónimos llevados a una sola (para comparar pedidos: "abogado" y "legal" son lo mismo)
  function canon(list) {
    const out = new Set(); [...list].forEach((t) => { const g = CONCEPT_ONE.get(t); out.add(g ? '=' + SYN[g[0]][0].join('+') : t); });
    return [...out];
  }
  // Lugar mencionado en la pregunta ("en Madrid", "de Uruguay"), de entre los lugares que ya tenés cargados
  function whoQuery(q, places = []) {
    let s = ' ' + norm(q).replace(/[¿?¡!.]/g, ' ') + ' '; let place = '';
    [...new Set(places.filter(Boolean))].sort((a, b) => b.length - a.length).some((p) => {
      const np = norm(p).trim(); if (np.length < 3) return false;
      const re = new RegExp(`\\s(en|de|desde|por|para)\\s+${np.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s)`);
      if (!re.test(s)) return false; place = p; s = s.replace(re, ' '); return true;
    });
    const terms = [...tokens(s)].filter((t) => !WHO_STOP.has(t));
    const short = [...new Set(s.split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 2 && w.length <= 3 && !SHORT_STOP.has(w) && !/^\d+$/.test(w)))];
    return { terms, short, place };
  }
  // ---------- pistas: a qué se dedica alguien que solo tiene nombre y teléfono ----------
  // Mucha gente agenda "Juan Plomero", "Marta (abogada)", "Arq. Pérez" o "Laura - Globant", y un mail de trabajo dice la
  // empresa (ana@globant.com). De ahí sale una pista para buscar. No se guarda ni cambia lo que cargaste: se lee al buscar.
  const TITLE_HINT = { arq: 'arquitecto', ing: 'ingeniero', cdor: 'contador', cdora: 'contadora', cr: 'contador', cra: 'contadora', ctdor: 'contador', esc: 'escribano', escr: 'escribano', prof: 'profesor', profe: 'profesor', odont: 'odontologo', kine: 'kinesiologo', nutri: 'nutricionista', psico: 'psicologo', vet: 'veterinario', abog: 'abogado' };
  // oficios que la gente pone al lado del nombre (además de los de los sinónimos)
  const TRADES = new Set(('plomero plomera electricista gasista cerrajero pintor pintora mecanico mecanica jardinero jardinera peluquero peluquera manicura ' +
    'kinesiologo kinesiologa fonoaudiologo fonoaudiologa carpintero carpintera herrero tornero sastre costurera modista ninera chofer remis remisero taxi taxista ' +
    'flete fletero mudanzas fumigador vidriero techista albanil durlero tapicero zapatero relojero joyero florista panadero carnicero verdulero masajista ' +
    'podologo podologa cosmetologa estilista barbero tatuador fotografo fotografa contador contadora abogado abogada escribano escribana arquitecto arquitecta ' +
    'ingeniero ingeniera medico medica dentista odontologo odontologa veterinario veterinaria psicologo psicologa nutricionista pediatra traductor traductora ' +
    'disenador disenadora programador programadora profesor profesora docente maestra maestro inmobiliaria seguros productor productora periodista chef cocinero cocinera ' +
    'personal trainer entrenador entrenadora profe niñera ninera').split(' ').map((w) => norm(w)));
  // apellidos que también son oficios: "Pedro Herrero" es un apellido, "Pedro herrero" o "Pedro (herrero)" no
  const SURNAME_TOO = new Set(['herrero', 'sastre', 'pastor', 'molinero', 'carpintero', 'pintor', 'zapatero', 'tornero', 'florista', 'barbero', 'maestro', 'medina']);
  const WEBMAIL = new Set(('gmail googlemail hotmail outlook live msn yahoo ymail icloud me mac aol proton protonmail gmx yandex mail zoho fibertel speedy arnet ' +
    'ciudad uol bol terra hotmail live movistar telecentro personal claro tutanota hey fastmail qq').split(' '));
  const TLD_PART = /^(com|net|org|gob|gov|edu|co|io|ar|es|mx|br|uy|cl|pe|py|bo|ec|ve|us|uk|de|fr|it|pt|ai|app|info|biz|tech|dev)$/;
  function hintsOf(c) {
    const out = { role: [], company: [] }; const raw = String((c && c.name) || '').trim();
    // lo que va entre paréntesis o después de un separador ("Marta (abogada)", "Laura - Globant", "Pedro | contador")
    const paren = [...raw.matchAll(/\(([^)]{2,40})\)/g)].map((m) => m[1]);
    const base = raw.replace(/\([^)]*\)/g, ' ');
    const sep = base.split(/\s+[-–—|\/·]\s+|\s*[|\/·]\s*/); const tail = sep.slice(1).filter((x) => x.trim().length >= 2);
    // con coma solo si lo de después es un oficio o va en minúscula ("Ana, contadora"): "Gómez, Pedro" es apellido y nombre
    const [head, ...after] = sep[0].split(/,\s+/);
    after.forEach((t) => { const w = t.trim(); if (w.length >= 2 && (/^[a-zñáéíóú]/.test(w) || norm(w).split(/\s+/).some((x) => TRADES.has(x)))) tail.push(w); });
    [...paren, ...tail].forEach((t) => out.role.push(t.trim()));
    // títulos ("Arq. Pérez", "Cdora Gómez") y oficios al lado del nombre ("Juan Plomero", "Ana contadora")
    const ws = head.split(/\s+/).filter(Boolean);
    ws.forEach((w, i) => {
      const k = norm(w).replace(/[^a-z0-9ñ]/g, '');
      if (i === 0 && TITLE_HINT[k] && ws.length > 1) return out.role.push(TITLE_HINT[k]);
      if (i === 0 || !TRADES.has(k)) return;
      if (SURNAME_TOO.has(k) && /^[A-ZÁÉÍÓÚÑ]/.test(w)) return;
      out.role.push(w.toLowerCase());
    });
    // la empresa, por el dominio de un mail que no es de correo gratuito
    emailsOf(c || {}).forEach((e) => {
      const parts = String(e).split('@')[1]; if (!parts) return; const labels = parts.split('.').filter((x) => x && !TLD_PART.test(x));
      const lab = labels[labels.length - 1]; if (lab && lab.length >= 3 && !WEBMAIL.has(lab)) out.company.push(lab.replace(/[-_]+/g, ' '));
    });
    return { role: [...new Set(out.role)].join(', '), company: [...new Set(out.company)].join(', ') };
  }

  // Qué dice cada contacto de sí, por campo. "hace": a qué se dedica; "afín": lo que le interesa o se menciona en notas.
  // "pista": lo que se deduce de cómo lo agendaste (hintsOf), pesa menos que lo que cargaste.
  const WHO_FIELDS = [['rubro', 3, 'hace'], ['empresa', 3, 'hace'], ['ofrece', 2.5, 'hace'], ['pista', 2, 'hace'], ['sector', 1.5, 'hace'], ['interes', 1, 'afin'], ['notas', 0.7, 'afin']];
  function whoText(c) {
    const ai = c.ai || {}; const j = (...xs) => xs.flat().filter(Boolean).join(', '); const h = hintsOf(c);
    return {
      pista: j(h.role, c.company ? '' : h.company),
      rubro: jobsOf(c).map((r) => jobLabel(r)).join(', '),
      ofrece: j(c.canHelp, ai.offers || []), sector: j(ai.sectors || []), interes: j(c.interests, ai.interests || []),
      notas: j(c.notes, (c.events || []).map((e) => e && e.text)), busca: j(c.seeks, ai.seeks || []),
      empresa: j(c.company, c.pastCompanies), // dónde trabaja y dónde trabajó: "¿quién me mete en X?"
    };
  }
  // Quién de tu red hace algo (o algo afín), y lo que rodea a esa búsqueda: quién lo busca y quién te puede presentar a alguien.
  // contacts: los contactos; relations: [{a, b}] quiénes se conocen; places: ciudades y países cargados (para leer "en Madrid").
  function whoDoes(q, contacts, { relations = [], places = [] } = {}) {
    const W = whoQuery(q, places);
    const res = { ...W, hace: [], afines: [], seekers: [], connectors: [], placeMiss: false };
    if (!W.terms.length && !W.short.length) return res;
    const byId = new Map(contacts.map((c) => [c.id, c]));
    const info = contacts.map((c) => { const tx = whoText(c); const tk = {}; const nt = {}; Object.keys(tx).forEach((k) => { tk[k] = tokens(tx[k]); nt[k] = ' ' + norm(tx[k]).replace(/[^a-z0-9ñ]+/g, ' ') + ' '; }); return { c, tx, tk, nt }; });
    // peso de cada palabra: rara en tu red = específica = vale más
    const df = new Map(); info.forEach((x) => new Set([...x.tk.rubro, ...x.tk.ofrece, ...x.tk.sector, ...x.tk.interes]).forEach((t) => df.set(t, (df.get(t) || 0) + 1)));
    const N = contacts.length; const idf = (t) => Math.min(2, Math.max(0.5, Math.log((N + 1) / ((df.get(t) || 0) + 0.5))));
    // cada término de la pregunta: sus variantes (la palabra, sus sinónimos —que pueden ser de varias palabras— o la sigla entera)
    const asks = [...W.terms.map((t) => ({ key: t, alts: [{ ws: [t], k: 1 }, ...synOf(t).map((ws) => ({ ws, k: 0.75 }))] })), ...W.short.map((w) => ({ key: w, short: true, alts: [{ ws: [w], k: 1 }] }))];
    const has = (x, f, ws, short) => (short ? x.nt[f].includes(' ' + ws[0] + ' ') : ws.every((t) => x.tk[f].has(t)));
    const phrases = (x, f, hitWords) => String(x.tx[f] || '').split(/[,;|\n]+/).map((p) => p.trim()).filter((p) => { const pt = tokens(p); const pn = ' ' + norm(p).replace(/[^a-z0-9ñ]+/g, ' ') + ' '; return hitWords.some((h) => (h.short ? pn.includes(' ' + h.ws[0] + ' ') : h.ws.every((t) => pt.has(t)))); }).map((p) => (p.length > 90 ? p.slice(0, 88) + '…' : p));
    const scoreFields = (x, fields) => {
      let score = 0, matched = 0, hace = false; const hits = new Map();
      asks.forEach((a) => {
        let best = null;
        fields.forEach(([f, fw, kind]) => a.alts.forEach((alt) => { if (!has(x, f, alt.ws, a.short)) return; const s = fw * alt.k * (a.short ? 1.5 : alt.ws.reduce((m, t) => Math.max(m, idf(t)), 0)); if (!best || s > best.s) best = { s, f, kind, alt }; }));
        if (!best) return;
        score += best.s; matched++; if (best.kind === 'hace') hace = true;
        if (!hits.has(best.f)) hits.set(best.f, []); hits.get(best.f).push({ ws: best.alt.ws, short: a.short });
      });
      const out = []; hits.forEach((hw, f) => phrases(x, f, hw).slice(0, 2).forEach((p) => out.push({ f, text: p })));
      return { score, matched, hace, hits: [...new Map(out.map((h) => [norm(h.text), h])).values()].slice(0, 3) };
    };
    const need = asks.length <= 2 ? 1 : Math.ceil(asks.length / 2); // con preguntas largas alcanza con la mitad de las palabras
    const found = [];
    info.forEach((x) => {
      const m = scoreFields(x, WHO_FIELDS); if (m.matched < need) return;
      found.push({ id: x.c.id, score: m.score * (m.matched / asks.length) + (x.c.closeness || 2) / 20, kind: m.hace && m.matched / asks.length >= 0.5 ? 'hace' : 'afin', hits: m.hits });
    });
    // afines: mismo rubro o mismo sector que alguien que lo hace (ej: preguntás por abogados y aparece la escribana del mismo estudio)
    const hace = found.filter((x) => x.kind === 'hace'); const seen = new Set(found.map((x) => x.id));
    const key = (s) => norm(s).trim();
    const rubrosH = new Map(), sectorsH = new Map();
    hace.forEach((h) => { const c = byId.get(h.id); (c.rubros || []).forEach((r) => r && r.name && !rubrosH.has(key(r.name)) && rubrosH.set(key(r.name), c)); ((c.ai && c.ai.sectors) || []).forEach((s) => !sectorsH.has(key(s)) && sectorsH.set(key(s), c)); });
    const near = [];
    info.forEach((x) => {
      if (seen.has(x.c.id)) return;
      const r = (x.c.rubros || []).find((y) => y && y.name && rubrosH.has(key(y.name)));
      const s = !r && ((x.c.ai && x.c.ai.sectors) || []).find((y) => sectorsH.has(key(y)));
      if (!r && !s) return;
      const like = r ? rubrosH.get(key(r.name)) : sectorsH.get(key(s));
      near.push({ id: x.c.id, score: 0.5 + (x.c.closeness || 2) / 20, kind: 'afin', like: like.id, hits: [{ f: r ? 'rubro' : 'sector', text: r ? r.name + (r.role ? ' · ' + r.role : '') : s }] });
    });
    found.push(...near.sort((a, b) => b.score - a.score).slice(0, 8)); // pocos: son los menos seguros
    // lugar: primero los que están ahí; si no hay nadie, se muestran todos y se avisa
    let list = found;
    if (W.place) { const inP = found.filter((x) => { const c = byId.get(x.id); return [c.city, c.country].some((v) => v && key(v) === key(W.place)); }); if (inP.length) list = inP; else res.placeMiss = !!found.length; }
    list.sort((a, b) => b.score - a.score);
    res.hace = list.filter((x) => x.kind === 'hace'); res.afines = list.filter((x) => x.kind === 'afin');
    // quiénes lo buscan hoy (para presentarlos con quien lo hace)
    const mids = new Set(list.map((x) => x.id));
    info.forEach((x) => { const m = scoreFields(x, [['busca', 1, 'busca']]); if (m.matched >= need) res.seekers.push({ id: x.c.id, score: m.score, hits: m.hits }); });
    res.seekers.sort((a, b) => b.score - a.score);
    // quiénes te pueden presentar a alguien de la lista: conocen a varios, y vos los tenés cerca
    const adj = new Map(); relations.forEach((r) => { const a = +r.a, b = +r.b; if (!byId.has(a) || !byId.has(b)) return; (adj.get(a) || adj.set(a, new Set()).get(a)).add(b); (adj.get(b) || adj.set(b, new Set()).get(b)).add(a); });
    const close = (id) => (byId.get(id).closeness || 2);
    [...res.hace, ...res.afines].forEach((x) => {
      x.knows = [...(adj.get(x.id) || [])].filter((n) => mids.has(n));
      if (close(x.id) < 3) { let via = null; (adj.get(x.id) || new Set()).forEach((n) => { if (close(n) >= 3 && (!via || close(n) > close(via))) via = n; }); x.via = via; }
    });
    const cn = new Map(); list.forEach((x) => (adj.get(x.id) || new Set()).forEach((n) => { if (mids.has(n)) return; if (!cn.has(n)) cn.set(n, []); cn.get(n).push(x.id); }));
    res.connectors = [...cn.entries()].map(([id, ids]) => ({ id, ids, score: ids.length + close(id) / 10 })).filter((x) => close(x.id) >= 2).sort((a, b) => b.score - a.score).slice(0, 5);
    return res;
  }

  // ---------- contacto dictado ----------
  // Lo que entendió Claude de "conocí a…" → contacto listo para guardar
  function voiceContact(p, todayStr) {
    const s = (v) => String(v || '').trim();
    const methods = (p.methods || []).filter((m) => m && s(m.value) && METHODS[m.type]).map((m) => ({ type: m.type, value: s(m.value) }));
    const bday = parseBirthday(p.birthday);
    return {
      name: s(p.name), rubros: (p.rubros || []).filter((r) => r && s(r.name)).map((r) => ({ name: s(r.name), role: s(r.role) })),
      closeness: Math.min(5, Math.max(1, +p.closeness || 2)), canHelp: s(p.canHelp), seeks: s(p.seeks), interests: s(p.interests),
      city: s(p.city), country: s(p.country), company: s(p.company), pastCompanies: s(p.pastCompanies), introducedBy: +p.introducedById || null, metAt: /^\d{4}-\d{2}-\d{2}$/.test(p.metAt || '') ? p.metAt : todayStr,
      methods: mergeMethods(methods, []), ...legacyFields(methods), birthday: bday || '', notes: s(p.notes), source: 'voz',
    };
  }
  // Sumar lo dictado a alguien que ya estaba: completa lo vacío, agrega lo nuevo a los textos y a los medios, no pisa nada
  function mergeVoice(old, n) {
    const add = (a, b) => { if (!b) return a || ''; if (!a) return b; return norm(a).includes(norm(b)) ? a : a + ', ' + b; };
    const rk = (r) => norm(r.name).trim();
    const methods = mergeMethods(methodsOf(old), n.methods || []);
    return {
      ...old, rubros: [...jobsOf(old), ...(n.rubros || []).filter((r) => !(old.rubros || []).some((o) => o && o.name && rk(o) === rk(r)))],
      canHelp: add(old.canHelp, n.canHelp), seeks: add(old.seeks, n.seeks), interests: add(old.interests, n.interests),
      notes: [old.notes, n.notes].filter(Boolean).join(old.notes && n.notes ? '\n' : ''),
      city: old.city || n.city || '', country: old.country || n.country || '', birthday: old.birthday || n.birthday || '',
      company: n.company || old.company || '', pastCompanies: add(add(old.pastCompanies, n.pastCompanies), n.company && old.company && norm(n.company) !== norm(old.company) ? old.company : ''), // cambió de trabajo: la anterior pasa a 'antes'
      introducedBy: old.introducedBy || n.introducedBy || null, methods, ...legacyFields(methods),
    };
  }

  // Contactos de ejemplo (los que carga "red de ejemplo" o el recorrido): son para mirar la app y no son gente de verdad,
  // así que nunca salen de la red de quien los cargó (red extendida, agentes, cuentas colectivas, archivo compartido).
  const SAMPLE_TAG = 'ejemplo';
  const isSample = (c) => !!c && Array.isArray(c.tags) && c.tags.includes(SAMPLE_TAG);

  // ---------- tu agente desde el primer día ----------
  // A quién puede ofrecer un agente: con nombre, no privado, que no pidió quedar afuera, y con historia real con el dueño
  // (un encuentro, que incluye los mails que anota la conexión con Gmail/Outlook, o cercanía de colega para arriba).
  // Lo usan el agente (agents.js) y la app, para mostrarte cuántos de los tuyos puede ofrecer.
  const offerable = (c, encounters) => !!c && !!c.name && !c.deletedAt && !c.private && !c.noOffer && !isSample(c) && !c.host && !c.memberId && !c.peerNode && (encounters >= 1 || (c.closeness || 2) >= 3);
  // ¿Se sabe qué hace? Sin rubro, rol, empresa ni lo que ofrece, ningún pedido puede encajar con esa persona.
  // Una pista en cómo lo agendaste ("Juan Plomero", un mail de trabajo) también dice qué hace (hintsOf).
  const knowsWhat = (c) => !!(c && (String(c.canHelp || '').trim() || String(c.company || '').trim() || (c.rubros || []).some((r) => r && (String(r.name || '').trim() || String(r.role || '').trim())) || (() => { const h = hintsOf(c); return h.role || h.company; })()));
  // Cuánto de tu red puede usar tu agente hoy: total, ofrecibles y, de esos, cuántos no dicen qué hacen.
  function agentReadiness(contacts, interactions) {
    const n = new Map(); (interactions || []).forEach((i) => ((i && i.contactIds) || []).forEach((x) => n.set(+x, (n.get(+x) || 0) + 1)));
    const mine = (contacts || []).filter((c) => c && c.name && !c.deletedAt && !isSample(c) && !c.host && !c.memberId && !c.peerNode);
    const ok = mine.filter((c) => offerable(c, n.get(c.id) || 0));
    return { total: mine.length, offerable: ok.length, noWhat: ok.filter((c) => !knowsWhat(c)).length, ready: ok.filter(knowsWhat).length };
  }
  // Cercanía sugerida: la agenda importada arranca toda en "Conocido" (2), así que el agente casi no tiene a quién ofrecer
  // y el mapa no distingue a tu gente. Con lo que la app ya sabe (encuentros, mails que anota la conexión de mail,
  // reuniones del calendario y chats que quedaron en la bandeja) propone subir a quien claramente conocés más.
  // Nunca baja a nadie, nunca propone "Íntimo" y no vuelve a preguntar por quien ya revisaste en los últimos 6 meses.
  // → [{ id, from, to, meet, cal, mails, months, last, pts }] ordenado de más a menos evidencia
  const CLOSE_REVIEW_DAYS = 180, CLOSE_BIG_GROUP = 8;
  function closenessSuggestions(contacts, interactions, inbox, opt = {}) {
    const today = /^\d{4}-\d{2}-\d{2}$/.test(String(opt.today || '')) ? opt.today : new Date().toISOString().slice(0, 10);
    const ago = (d) => Math.max(0, Math.round((Date.parse(today) - Date.parse(String(d).slice(0, 10))) / 864e5));
    const ok = (d) => /^\d{4}-\d{2}-\d{2}/.test(String(d || '')) && !isNaN(Date.parse(String(d).slice(0, 10))) && ago(d) <= 365;
    const sig = new Map(); const at = (id) => { if (!sig.has(id)) sig.set(id, { meet: 0, cal: 0, mails: 0, months: new Set(), last: '' }); return sig.get(id); };
    const seen = (x, d) => { const day = String(d).slice(0, 10); if (day > x.last) x.last = day; };
    (interactions || []).forEach((i) => {
      if (!i || !ok(i.date)) return; const ids = [...new Set((i.contactIds || []).map(Number))];
      ids.forEach((id) => {
        const x = at(id); seen(x, i.date);
        if (i.auto && /^(gmail|outlook)$/.test(String(i.source || ''))) { x.mails += Math.max(1, +i.count || 1); x.months.add(String(i.month || i.date).slice(0, 7)); }
        else if (ids.length <= CLOSE_BIG_GROUP) x.meet++;
      });
    });
    // lo que todavía está en la bandeja: reuniones del calendario, chats y mails compartidos que no registraste
    (inbox || []).forEach((it) => { const ids = [...new Set(((it && it.contactIds) || []).map(Number))]; if (!ids.length || ids.length > CLOSE_BIG_GROUP || !ok(it.date)) return; ids.forEach((id) => { const x = at(id); x.cal++; seen(x, it.date); }); });
    const out = [];
    (contacts || []).forEach((c) => {
      if (!c || !c.name || c.deletedAt || isSample(c) || c.host || c.memberId || c.peerNode) return;
      if (c.closenessAt && ago(c.closenessAt) < CLOSE_REVIEW_DAYS) return;
      const from = c.closeness || 2; const x = sig.get(c.id); if (!x || from >= 4) return;
      const months = x.months.size; const touch = x.meet + x.cal; const pts = touch + months + (x.mails >= 10 ? 1 : 0); const days = ago(x.last);
      const to = pts >= 5 && days <= 120 && (touch >= 2 || months >= 4) ? 4 : pts >= 2 ? 3 : 0;
      if (to > from) out.push({ id: c.id, from, to, meet: x.meet, cal: x.cal, mails: x.mails, months, last: x.last, pts });
    });
    return out.sort((a, b) => b.to - a.to || b.pts - a.pts || (b.last > a.last ? 1 : b.last < a.last ? -1 : 0) || a.id - b.id);
  }

  return { PREF_OPTIONS, prefType, prefMethod, hintsOf, sameRubro, rubKey, RUBRO_SUGGESTIONS, rubroSuggest, rubroAliasClean, rubroFamiliesClean, rubroCanon, rubroSpell, SAMPLE_TAG, isSample, offerable, knowsWhat, agentReadiness, closenessSuggestions, CLOSE_REVIEW_DAYS, serviceName, agendaScore, voiceContact, mergeVoice, whoQuery, whoDoes, jobsOf, jobLabel, placeOf, samePlace, matchTokens, matchOk, profileKey, learnedWeights, diversify, conceptsOf, canon, seeksFactor, fruitModel, fruitLabel, fruitVector, fruitBand, FRUIT_FEATS, ACCEPT_FEATS, acceptModel, acceptLabel, acceptStats, acceptRate, acceptBand, valueWeight, calibration, pickExplore, rubroKey, collectiveKey, collectiveCounts, collectiveMerge, collectiveRate, warmPaths, warmTree, pathIn, askCost, askCosts, startCost, decay, buildVcard, phraseTokens, stem, SUG_LEVELS, tokenWeights, matchPair, candidatePairs, quad, relaxPolar, communities, forceStep, hull, likelyPairs, outcomeBoost, ledger, nameSim, samePct, nameIndex, bestSame, SAME_HIGH, SAME_MID, peerMatches, linkCost, chatParticipants, chatSummary, matchNames, staleSeeks, annular, placeLabels, bubbleRing, cumulative, norm, tokens, overlap, digits, METHODS, methodsOf, methodHref, emailsOf, phonesOf, legacyFields, mergeMethods, parseBirthday, fmtBirthday, upcomingBirthdays, parseVcf, parseCsv, csvRows, linkedinKey, cleanPersonName, parseLooseDate, decodeText, isZip, zipEntries, pickContactsFile, parseContactsFile, inferRubro, rubroIndex, rubroEquiv, companyRubroFixes, RUBRO_RULES, findDuplicates, betweenness, warmPath, vigencia, vigenciaCost, vigenciaNotes, VIG_LEVELS, VIG_LINK_LABEL, DEFAULT_CADENCE, CADENCE_PRESETS, cadenceDays, cadenceDefaults, cadenceOf, cadenceLabel, suggestCadence };
});
