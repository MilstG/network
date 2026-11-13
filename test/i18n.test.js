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

test('los textos del servidor que se traducen al leerlos (tx) también tienen traducción', () => {
  const missing = [];
  for (const f of ['server.js', 'agents.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    for (const m of src.matchAll(/\btx\(\s*'((?:[^'\\]|\\.)*)'/g)) {
      const key = (0, eval)("'" + m[1] + "'");
      if (!(key in en)) missing.push(f + ': ' + key);
    }
  }
  assert.deepStrictEqual([...new Set(missing)], []);
});

test('red de agentes: los motivos de confianza salen en el idioma de quien los lee, con plurales', () => {
  i18n.load('en', en);
  const A = require('../agents.js');
  const both = (r) => [i18n.resolveAll(r, 'es'), i18n.resolveAll(r, 'en')];
  assert.deepStrictEqual(both(A.reasonOf(null, 'Ana Abre')), ['Todavía no hicieron nada juntos por acá.', "You haven't done anything together here yet."]);
  assert.deepStrictEqual(both(A.reasonOf({ kept: 1 }, 'Ana Abre')), ['Con Ana: 1 intro que llegó.', 'With Ana: 1 intro that went through.']);
  assert.deepStrictEqual(both(A.reasonOf({ kept: 1, fruit: 1 }, 'Ana Abre')), ['Con Ana: 2 intros que llegaron; 1 dio fruto.', 'With Ana: 2 intros that went through; 1 paid off.']);
  assert.deepStrictEqual(both(A.reasonOf({ kept: 2, fruit: 2, broken: 1, spam: 2 }, 'Ana')), ['Con Ana: 4 intros que llegaron; 2 dieron fruto · 1 pedido sin respuesta · 2 pedidos que no valían la pena.', "With Ana: 4 intros that went through; 2 paid off · 1 unanswered request · 2 requests that weren't worth passing on."]);
  assert.deepStrictEqual(both(A.reasonOf({ broken: 2, spam: 1 }, '')), ['Con esa persona: 2 pedidos sin respuesta · 1 pedido que no valía la pena.', "With that person: 2 unanswered requests · 1 request that wasn't worth passing on."]);
  assert.deepStrictEqual(both(A.reasonOf({ kept: 2, topics: { legal: { ...A.emptyStats(), kept: 2, broken: 1 } } }, 'Ana', { topic: 'legal' })), ['Con Ana: 2 intros que llegaron · en legal: 2 de 3 salieron bien.', 'With Ana: 2 intros that went through · in legal: 2 of 3 went well.']);
  assert.deepStrictEqual(both(A.reasonOf(null, 'Eva', { vouchedBy: 'Ana' })), ['Sin historial con vos: responde Ana.', 'No history with you: Ana vouches.']);
  assert.deepStrictEqual(both(A.reasonOf(null, 'Eva Luna', { history: 1 })), ['Sin intros todavía; registraste 1 encuentro con Eva.', 'No intros yet; you logged 1 meeting with Eva.']);
  assert.deepStrictEqual(both(A.reasonOf(null, 'Eva Luna', { history: 5 })), ['Sin intros todavía; registraste 5 encuentros con Eva.', 'No intros yet; you logged 5 meetings with Eva.']);
  // dentro de una respuesta entera: se resuelve todo y lo demás queda igual; sin resolver, viaja en español
  const body = { inbox: [{ q: 1, who: i18n.tx('Un contacto de {0}', 'Ana'), reason: A.reasonOf({ kept: 1 }, 'Ana'), deadline: null }], n: 2 };
  assert.deepStrictEqual(i18n.resolveAll(body, 'en'), { inbox: [{ q: 1, who: 'A contact of Ana', reason: 'With Ana: 1 intro that went through.', deadline: null }], n: 2 });
  assert.strictEqual(JSON.parse(JSON.stringify(body)).inbox[0].reason, 'Con Ana: 1 intro que llegó.');
});

test('red de agentes: el "Busca: …" guardado en la intro se lee en el idioma de quien abre el link', () => {
  i18n.load('en', en);
  const A = require('../agents.js');
  assert.strictEqual(A.introWhy('Busca: someone who knows logistics', i18n.to('en')), 'Looking for: someone who knows logistics');
  assert.strictEqual(A.introWhy('Busca: alguien de logística', i18n.to('es')), 'Busca: alguien de logística');
  assert.strictEqual(A.introWhy('Te va a servir conocerla', i18n.to('en')), 'Te va a servir conocerla');
  assert.strictEqual(A.introWhy(undefined, i18n.to('en')), '');
});

test('los porqués que se guardan (un camino o un pedido que no se hizo) tienen traducción y se leen en el idioma de quien mira', () => {
  i18n.load('en', en);
  const keys = [];
  for (const f of ['server.js', 'agents.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    for (const m of src.matchAll(/\bwhy(?::| =) (?:[^';\n]*\? '(?:[^'\\]|\\.)*' : )?'((?:[^'\\]|\\.)+)'/g)) keys.push([f, (0, eval)("'" + m[1] + "'")]);
    for (const m of src.matchAll(/\bwhy: [^';\n]*\? '((?:[^'\\]|\\.)+)' :/g)) keys.push([f, (0, eval)("'" + m[1] + "'")]);
  }
  assert.ok(keys.length >= 16, 'encuentra los porqués del código: ' + keys.length);
  assert.deepStrictEqual(keys.filter(([, k]) => !(k in en)).map(([f, k]) => f + ': ' + k), []);
  for (const [, k] of keys) assert.notStrictEqual(i18n.resolveAll(i18n.tx(k), 'en'), k, k);
  assert.strictEqual(i18n.resolveAll({ why: i18n.tx('No contestaron a tiempo.') }, 'en').why, "They didn't answer in time.");
  assert.strictEqual(i18n.resolveAll({ why: i18n.tx('No contestaron a tiempo.') }, 'es').why, 'No contestaron a tiempo.');
});
