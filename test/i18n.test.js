// Idioma: detección (español si el sistema está en español, inglés en cualquier otro caso) y diccionario inglés completo.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const i18n = require('../public/i18n.js');
const en = require('../public/en.js');

const PUB = path.join(__dirname, '..', 'public');
const placeholders = (s) => [...new Set([...s.matchAll(/\{(\d+)(?:\?[^:{}]*:[^{}]*)?\}/g)].map((m) => m[1]))].sort().join(',');

test('español si el sistema está en español; cualquier otro idioma, inglés', () => {
  for (const l of ['es', 'es-AR', 'es-419', 'ES-es']) assert.strictEqual(i18n.fromLocale(l), 'es', l);
  for (const l of ['en', 'en-US', 'pt-BR', 'fr', 'de-DE', 'it', 'ja', 'est', '', undefined]) assert.strictEqual(i18n.fromLocale(l), 'en', String(l));
});

test('Accept-Language: manda el primer idioma; sin encabezado queda en español', () => {
  assert.strictEqual(i18n.fromHeader('es-AR,es;q=0.9,en;q=0.8'), 'es');
  assert.strictEqual(i18n.fromHeader('en-US,en;q=0.9,es;q=0.8'), 'en');
  assert.strictEqual(i18n.fromHeader('pt-BR,pt;q=0.9'), 'en');
  assert.strictEqual(i18n.fromHeader(''), 'es');
  assert.strictEqual(i18n.fromHeader(undefined), 'es');
});

test('traduce, completa los {n} y elige plurales', () => {
  i18n.load('en', en);
  const t = i18n.to('en'), es = i18n.to('es');
  assert.strictEqual(es('Guardar'), 'Guardar');
  assert.strictEqual(t('Guardar'), 'Save');
  assert.strictEqual(t('texto que no está en el diccionario'), 'texto que no está en el diccionario');
  assert.strictEqual(es('{0} contacto{1}', 3, 's'), '3 contactos');
  assert.strictEqual(i18n.fill('{0} {1?people:person}', [1, '']), '1 person');
  assert.strictEqual(i18n.fill('{0} {1?people:person}', [4, 's']), '4 people');
  assert.strictEqual(i18n.fill('{1} antes que {0}', ['a', 'b']), 'b antes que a');
});

test('los avisos se traducen al idioma de quien los recibe', () => {
  i18n.load('en', en);
  const m = i18n.tx('Pedido de {0}', 'Ana');
  assert.strictEqual(String(m), 'Pedido de Ana');
  assert.strictEqual(i18n.resolve(m, 'es'), 'Pedido de Ana');
  assert.strictEqual(i18n.resolve(m, 'en'), 'Request from Ana');
  assert.strictEqual(i18n.resolve('texto suelto', 'en'), 'texto suelto');
});

test('todo texto de la interfaz tiene traducción (o es igual en inglés)', () => {
  const missing = [];
  for (const f of fs.readdirSync(PUB).filter((x) => /\.(js|html)$/.test(x) && !['en.js', 'i18n.js'].includes(x))) {
    const src = fs.readFileSync(path.join(PUB, f), 'utf8');
    for (const m of src.matchAll(/__\(\s*'((?:[^'\\]|\\.)*)'/g)) {
      const key = (0, eval)("'" + m[1] + "'");
      if (!(key in en)) missing.push(f + ': ' + key);
    }
  }
  assert.deepStrictEqual([...new Set(missing)], []);
});

test('cada traducción conserva los {n} de su clave', () => {
  const bad = Object.entries(en).filter(([k, v]) => placeholders(k) !== placeholders(v)).map(([k]) => k);
  assert.deepStrictEqual(bad, []);
});
