/* Red — idioma. La interfaz está escrita en español y __('texto') la devuelve en inglés cuando hace falta.
   El español es la clave: lo que no tenga traducción en en.js se ve en español.
   Navegador: window.RedI18n y window.__ ; Node: require('./public/i18n.js'). */
(function (root, factory) {
  const m = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = m;
  else { root.RedI18n = m; root.__ = m.__; }
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';
  const LANGS = ['es', 'en'];
  // Español si el sistema está en español; cualquier otro idioma, inglés
  const fromLocale = (l) => (/^es\b/i.test(String(l || '').trim()) ? 'es' : 'en');
  // Lo mismo desde el encabezado Accept-Language (el primer idioma es el del sistema). Sin dato: español.
  const fromHeader = (h) => { const first = String(h || '').split(',')[0].split(';')[0].trim(); return first && first !== '*' ? fromLocale(first) : 'es'; };
  // {0}, {1}… se reemplazan por los argumentos. {1?varios:uno} elige según si el argumento está vacío (plurales).
  const fill = (s, a) => (a.length ? s.replace(/\{(\d+)(?:\?([^:{}]*):([^{}]*))?\}/g, (m, i, yes, no) => (yes === undefined ? (a[i] == null ? '' : a[i]) : a[i] ? yes : no)) : s);
  const dicts = { es: null, en: null };
  // Traductor a un idioma fijo (el servidor arma uno por pedido)
  const to = (lang) => (key, ...a) => { const d = dicts[lang]; return fill((d && d[key]) || key, a); };

  // Texto que se traduce más tarde, cuando se sabe el idioma de quien lo va a leer (avisos del servidor).
  // Se comporta como el texto en español; resolve(x, lang) lo pasa al idioma pedido.
  class Tx extends String { constructor(k, a) { super(fill(k, a)); this.k = k; this.a = a; } }
  const tx = (k, ...a) => new Tx(k, a);
  const resolve = (v, lang) => (v instanceof Tx ? to(lang)(v.k, ...v.a.map((x) => resolve(x, lang))) : v);

  // Lo mismo para una respuesta entera (objetos y listas): cada texto pendiente queda en el idioma pedido
  const resolveAll = (v, lang) => (v instanceof Tx ? String(resolve(v, lang)) : Array.isArray(v) ? v.map((x) => resolveAll(x, lang)) : v && Object.getPrototypeOf(v) === Object.prototype ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolveAll(x, lang)])) : v);

  let stored = null;
  try { stored = root.localStorage && root.localStorage.getItem('red.lang'); } catch (_) { /* sin almacenamiento */ }
  const nav = root.navigator;
  const system = nav ? fromLocale((nav.languages && nav.languages[0]) || nav.language) : 'es';
  const m = {
    LANGS, fromLocale, fromHeader, fill, to, tx, resolve, resolveAll, system,
    lang: LANGS.includes(stored) ? stored : system,
    chosen: LANGS.includes(stored) ? stored : null, // null: sigue al sistema
    locale: 'es-AR', // para fechas y números
    load(lang, dict) { dicts[lang] = dict; },
    // Elegir idioma a mano (null vuelve a seguir al sistema). Hay que recargar para que se vea.
    choose(lang) { try { if (LANGS.includes(lang)) root.localStorage.setItem('red.lang', lang); else root.localStorage.removeItem('red.lang'); } catch (_) { /* sin almacenamiento */ } },
    __(key, ...a) { const d = dicts[m.lang]; return fill((d && d[key]) || key, a); },
    // Páginas sueltas (links públicos): traduce el texto fijo del HTML que ya está en la página
    page() {
      const d = dicts[m.lang], doc = root.document; if (!d || !doc) return;
      const one = (s) => { const k = String(s).replace(/\s+/g, ' ').trim(); return k && d[k] ? String(s).replace(/^(\s*)[\s\S]*?(\s*)$/, (x, a, b) => a + d[k] + b) : null; };
      if (one(doc.title)) doc.title = one(doc.title);
      const meta = doc.querySelector('meta[name=description]'); if (meta && one(meta.content)) meta.content = one(meta.content);
      const w = doc.createTreeWalker(doc.body, 4); const nodes = []; while (w.nextNode()) nodes.push(w.currentNode);
      nodes.forEach((n) => { if (n.parentNode && /^(SCRIPT|STYLE)$/.test(n.parentNode.nodeName)) return; const t = one(n.nodeValue); if (t) n.nodeValue = t; });
      doc.querySelectorAll('[placeholder],[aria-label],[title]').forEach((el) => ['placeholder', 'aria-label', 'title'].forEach((at) => { const t = el.hasAttribute(at) && one(el.getAttribute(at)); if (t) el.setAttribute(at, t); }));
    },
  };
  m.locale = m.lang === 'en' ? ((nav && /^en\b/i.test(nav.language || '') && nav.language) || 'en-US') : 'es-AR';
  if (root.document && root.document.documentElement) root.document.documentElement.lang = m.lang;
  // El servidor lee esta cookie para contestar (errores, avisos, Claude) en el mismo idioma
  try { if (root.document) root.document.cookie = 'red_lang=' + m.lang + '; path=/; max-age=31536000; samesite=lax'; } catch (_) { /* sin cookies */ }
  return m;
});
