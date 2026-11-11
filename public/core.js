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
    phone: { label: 'Teléfono', input: 'tel', ph: 'Ej: +54 9 11 5555 5555', href: (v) => (digits(v) ? 'tel:' + String(v).replace(/[^0-9+]/g, '') : null) },
    whatsapp: { label: 'WhatsApp', input: 'tel', ph: 'Ej: +54 9 11 5555 5555', href: (v) => (digits(v) ? 'https://wa.me/' + digits(v) : null) },
    email: { label: 'Email', input: 'email', ph: 'Ej: nombre@mail.com', href: (v) => (/@/.test(v) ? 'mailto:' + String(v).trim() : null) },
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
      else if (key === 'ORG') { const o = vUnesc(val.split(';')[0]); if (o) { cur.rubros.push({ name: o, role: '' }); cur.company = o; } }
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
      return { name: name || (methods[0] && methods[0].value) || '', methods, company: org || '', rubros: org ? [{ name: org, role: title || '' }] : [], birthday: parseBirthday(get(r, col.bday)[0], outlook) || '', notes: get(r, col.notes)[0] || '', city: get(r, col.city)[0] || '', country: get(r, col.country)[0] || '' };
    }).filter((c) => c.name);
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
    const idx = new Map(); const meta = new Map();
    list.forEach((it) => { const parts = nameParts(nameOf(it)); if (!parts.length) return; meta.set(it, parts); blocksOf(parts).forEach((b) => (idx.get(b) || idx.set(b, []).get(b)).push(it)); });
    const near = (name) => {
      const parts = nameParts(name); const cnt = new Map();
      blocksOf(parts).forEach((b) => (idx.get(b) || []).forEach((it) => cnt.set(it, (cnt.get(it) || 0) + 1)));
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
    if (fuzzy) {
      const ni = nameIndex(contacts); const fld = (c) => ({ name: c.name, company: c.company, city: c.city, rubro: (c.rubros || []).map((r) => r && r.name).join(' ') });
      pool.forEach((c) => {
        const { parts, list } = ni.near(c.name);
        list.forEach(([x, p2]) => {
          if (x === c || (x.id != null && x.id === c.id)) return;
          const k = candidates ? (c.name + '|' + x.id) : [x.id, c.id].sort((p, q) => p - q).join('-');
          if (seen.has(k)) return;
          const sim = nameSim(parts, p2); if (sim < 0.8) return;
          seen.add(k); out.push([c, x, `nombre parecido · ${samePct(fld(c), fld(x), sim)}%`]);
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
  function warmPath(contacts, adj, targetId, linkCost = null, meCost = null) {
    const dist = new Map([[0, 0]]), prev = new Map(), done = new Set();
    const neighbors = (v) => (v === 0 ? contacts.map((c) => [c.id, 6 - (c.closeness || 2) + (meCost ? meCost(c) : 0)]) : [...(adj.get(v) || [])].map((w) => [w, linkCost ? linkCost(v, w) : 2]));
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
  const VIG_LINK_LABEL = { vigente: 'hablaron hace poco', tibia: 'hace meses que no hablan', vieja: 'hace más de un año que no hablan', sin_registro: 'sin encuentros registrados' };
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
    if (v && (v.seeks === 'tibia' || v.seeks === 'vieja')) out.push(v.seeks === 'vieja' ? 'lo que busca puede ya no estar vigente' : 'lo que busca no se confirma hace meses');
    if (v && v.profile === 'vieja') out.push('su perfil puede estar desactualizado');
    return out;
  }

  // ---------- ritmo: cada cuánto querés hablar con cada persona ----------
  // Sale de la cercanía (ajustable en Resumen) salvo que la persona tenga el suyo. quiet = no avisar por ella.
  const DEFAULT_CADENCE = { 1: 365, 2: 120, 3: 60, 4: 30, 5: 14 };
  const CADENCE_PRESETS = [[7, 'Cada semana'], [14, 'Cada 2 semanas'], [30, 'Una vez por mes'], [60, 'Cada 2 meses'], [90, 'Cada 3 meses'], [180, 'Cada 6 meses'], [365, 'Una vez al año']];
  const cadenceDays = (v) => { const n = Math.round(+v); return n >= 1 && n <= 3650 ? n : null; };
  function cadenceDefaults(custom) {
    const out = { ...DEFAULT_CADENCE };
    if (custom && typeof custom === 'object') for (const k of [1, 2, 3, 4, 5]) { const n = cadenceDays(custom[k]); if (n) out[k] = n; }
    return out;
  }
  const cadenceOf = (c, custom) => cadenceDays(c && c.cadence) || cadenceDefaults(custom)[Math.min(5, Math.max(1, Math.round(+(c && c.closeness) || 2)))];
  function cadenceLabel(days) {
    const n = cadenceDays(days); if (!n) return '';
    const p = CADENCE_PRESETS.find((x) => x[0] === n); if (p) return p[1].toLowerCase();
    return n % 30 === 0 ? `cada ${n / 30} meses` : n % 7 === 0 ? `cada ${n / 7} semanas` : `cada ${n} días`;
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
  // intros: [{a, b, status}], groupOf(id) → rubro. Devuelve (ga, gb) → factor entre 0.7 y 1.4 para las sugerencias.
  function outcomeBoost(intros, groupOf) {
    const m = new Map(); const key = (x, y) => [x || '', y || ''].sort().join('|');
    intros.forEach((i) => { const ok = i.status === 'dio_fruto' ? 1 : i.status === 'descartada' || i.status === 'no_funciono' ? 0 : null; if (ok == null) return;
      const k = key(groupOf(i.a), groupOf(i.b)); const x = m.get(k) || { ok: 0, n: 0 }; x.ok += ok; x.n += 1; m.set(k, x); });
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
  function peerMatches(people, q) {
    const qt = q instanceof Set ? q : tokens(q); if (!qt.size) return [];
    return (people || []).map((p) => { const f = (v, w) => overlap(qt, tokens(v || '')).length * w; const s = f(p.co, 3) + f(p.r, 2.5) + f(p.ro, 2.5) + f(p.o, 1.5) + f(p.ci, 1) + f(p.n, 3);
      return { p, s: s ? s + (+p.cl || 2) / 10 : 0 }; }).filter((x) => x.s).sort((a, b) => b.s - a.s).map((x) => x.p);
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
    adj.forEach((nb) => { const L = [...nb]; for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) add(L[i], L[j], 1, 'amigos en común'); });
    S.forEach((x) => { const n = [...adj.get(x.a)].filter((y) => adj.get(x.b).has(y)).length; x.common = n; x.score = n >= 2 ? n * 1.5 : 0; if (n < 2) x.why = []; });
    const byIntro = new Map(); contacts.forEach((c) => { if (c.introducedBy) { if (!byIntro.has(+c.introducedBy)) byIntro.set(+c.introducedBy, []); byIntro.get(+c.introducedBy).push(c.id); } });
    byIntro.forEach((L) => { for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) add(L[i], L[j], 2, 'los presentó la misma persona'); });
    gatherings.forEach((e) => { const L = [...new Set([...(e.met || []), ...(e.attendees || []).filter((x) => typeof x === 'number')])]; if (L.length > 12) return; for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) add(L[i], L[j], 2, `estuvieron en ${e.title || 'el mismo evento'}`); });
    interactions.forEach((it) => { const L = [...new Set(it.contactIds || [])]; if (L.length < 2 || L.length > 8) return; for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) add(L[i], L[j], it.pts || 3, it.why || 'los viste juntos'); });
    const rub = (c) => norm((c.rubros || [])[0]?.name || ''); const byRub = new Map(); contacts.forEach((c) => { const r = rub(c); if (!r) return; if (!byRub.has(r)) byRub.set(r, []); byRub.get(r).push(c.id); });
    S.forEach((x) => { if (x.score <= 0) return; const ca = contacts.find((c) => c.id === x.a), cb = contacts.find((c) => c.id === x.b); if (rub(ca) && rub(ca) === rub(cb)) { x.score += 0.5; x.why.push('mismo rubro'); } });
    return [...S.values()].filter((x) => x.score >= 2).map((x) => ({ a: x.a, b: x.b, score: x.score, why: (x.common >= 2 ? [`${x.common} amigos en común`] : []).concat(x.why.filter((w) => w !== 'amigos en común')) })).sort((p, q) => q.score - p.score || p.a - q.a || p.b - q.b);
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
    if (c.company || r) { L.push('ORG:' + e(c.company || r.name)); if (r && r.role) L.push('TITLE:' + e(r.role)); }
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
  // Qué dice cada contacto de sí, por campo. "hace": a qué se dedica; "afín": lo que le interesa o se menciona en notas.
  const WHO_FIELDS = [['rubro', 3, 'hace'], ['empresa', 3, 'hace'], ['ofrece', 2.5, 'hace'], ['sector', 1.5, 'hace'], ['interes', 1, 'afin'], ['notas', 0.7, 'afin']];
  function whoText(c) {
    const ai = c.ai || {}; const j = (...xs) => xs.flat().filter(Boolean).join(', ');
    return {
      rubro: (c.rubros || []).filter((r) => r && r.name).map((r) => r.name + (r.role ? ' · ' + r.role : '')).join(', '),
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
      ...old, rubros: [...(old.rubros || []).filter((r) => r && r.name), ...(n.rubros || []).filter((r) => !(old.rubros || []).some((o) => o && o.name && rk(o) === rk(r)))],
      canHelp: add(old.canHelp, n.canHelp), seeks: add(old.seeks, n.seeks), interests: add(old.interests, n.interests),
      notes: [old.notes, n.notes].filter(Boolean).join(old.notes && n.notes ? '\n' : ''),
      city: old.city || n.city || '', country: old.country || n.country || '', birthday: old.birthday || n.birthday || '',
      company: n.company || old.company || '', pastCompanies: add(add(old.pastCompanies, n.pastCompanies), n.company && old.company && norm(n.company) !== norm(old.company) ? old.company : ''), // cambió de trabajo: la anterior pasa a 'antes'
      introducedBy: old.introducedBy || n.introducedBy || null, methods, ...legacyFields(methods),
    };
  }

  return { voiceContact, mergeVoice, whoQuery, whoDoes, placeOf, samePlace, matchTokens, learnedWeights, buildVcard, phraseTokens, stem, SUG_LEVELS, tokenWeights, matchPair, candidatePairs, quad, relaxPolar, communities, forceStep, hull, likelyPairs, outcomeBoost, ledger, nameSim, samePct, nameIndex, bestSame, SAME_HIGH, SAME_MID, peerMatches, linkCost, chatParticipants, chatSummary, matchNames, staleSeeks, annular, placeLabels, bubbleRing, cumulative, norm, tokens, overlap, digits, METHODS, methodsOf, methodHref, emailsOf, phonesOf, legacyFields, mergeMethods, parseBirthday, fmtBirthday, upcomingBirthdays, parseVcf, parseCsv, csvRows, findDuplicates, betweenness, warmPath, vigencia, vigenciaCost, vigenciaNotes, VIG_LEVELS, VIG_LINK_LABEL, DEFAULT_CADENCE, CADENCE_PRESETS, cadenceDays, cadenceDefaults, cadenceOf, cadenceLabel, suggestCadence };
});
