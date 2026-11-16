// Códigos QR (public/qr.js): los módulos tienen que ser los de la norma. Las huellas salen de una implementación de
// referencia (la biblioteca qrcode de npm, modo byte) con la misma máscara.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const QR = require('../public/qr.js');
const lib = require('../lib.js');

const fingerprint = (q) => { let s = ''; for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) s += q.dark(x, y) ? '1' : '0'; return crypto.createHash('sha256').update(s).digest('hex').slice(0, 16); };

test('qr: mismos módulos que la referencia, de la versión 1 a la 29 y con los cuatro niveles', () => {
  const cases = [
    ['https://red.example.app/conoceme/AbCdEfGhIjKlMnOp?e=12', 'M', 2, 4, 'dbfba2602fa4504c'],
    ['hola', 'L', 2, 1, '9ed4c908ff438949'],
    ['Señor ñandú — https://a.b/c?d=e', 'Q', 5, 4, 'aeea9a465ad2b956'], // UTF-8
    ['x'.repeat(400), 'H', 7, 21, 'a91177d8c3af1203'], // con bloques de dos largos y la versión escrita
    ['y'.repeat(1200), 'M', 0, 29, '313b52d17a2e80f9'],
  ];
  for (const [text, ecl, mask, ver, fp] of cases) {
    const q = QR.encode(text, ecl, mask);
    assert.strictEqual(q.version, ver, text.slice(0, 20));
    assert.strictEqual(q.size, ver * 4 + 17);
    assert.strictEqual(fingerprint(q), fp, `${text.slice(0, 20)} ${ecl}`);
  }
});

test('qr: elige la máscara con menos penalidad y la escribe en el formato', () => {
  const text = 'https://red.example.app/conoceme/AbCdEfGhIjKlMnOp?e=12';
  const q = QR.encode(text);
  const scores = [0, 1, 2, 3, 4, 5, 6, 7].map((m) => QR.penalty(QR.encode(text, 'M', m).rows, q.size));
  assert.strictEqual(scores[q.mask], Math.min(...scores));
  assert.strictEqual(fingerprint(q), fingerprint(QR.encode(text, 'M', q.mask)));
});

test('qr: el SVG es negro sobre blanco, con margen, y se le puede poner nombre', () => {
  const s = QR.svg('hola', { label: 'Mi <QR>' });
  assert.match(s, /^<svg [^>]*viewBox="0 0 29 29"/); // 21 módulos + 4 de margen a cada lado
  assert.match(s, /<rect width="29" height="29" fill="#fff"\/><path d="M4 4h1v1h-1z/);
  assert.match(s, /aria-label="Mi QR"/);
  assert.throws(() => QR.encode('z'.repeat(3000)), /demasiado largo/);
  assert.throws(() => QR.encode('a', 'X'), /inválido/);
});

test('estilo: los ejemplos para Claude van sin nombres, links, teléfonos ni mails', () => {
  const s = lib.styleScrub('Hola Paula! Te presento a Juan Pérez, mirá https://red.app/si/abc123 o escribime a paula@mail.com o al +54 9 11 5555-1234. Paulita no, Paula sí.', ['Paula Ríos', 'Juan Pérez']);
  assert.strictEqual(s, 'Hola [nombre]! Te presento a [nombre], mirá [link] o escribime a [mail] o al [teléfono]. Paulita no, [nombre] sí.');
  assert.strictEqual(lib.styleScrub('¡ana! Análisis con Ana Abre', ['Ana Abre']), '¡[nombre]! Análisis con [nombre]'); // sin importar mayúsculas, y solo palabras enteras
  assert.strictEqual(lib.styleScrub('Hola (Dr.) mañana', ['Dr. Who']), 'Hola (Dr.) mañana'); // partes de menos de 3 letras no cuentan
  assert.ok(lib.styleScrub('a'.repeat(2000), []).length <= 600);
});
