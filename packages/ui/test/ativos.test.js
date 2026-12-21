'use strict';
// Incremento 11: fontes PACO empacotadas (IBM Plex Sans e Mono), sem JetBrains Mono.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FONTS = path.join(__dirname, '..', 'media', 'fonts');

test('fontes PACO empacotadas', () => {
  const nomes = [400, 500, 600, 700].map((w) => `ibm-plex-sans-${w}.woff2`).concat([400, 500].map((w) => `ibm-plex-mono-${w}.woff2`));
  for (const n of nomes) {
    const f = path.join(FONTS, n);
    assert.ok(fs.existsSync(f), `falta ${n}`);
    const buf = fs.readFileSync(f);
    assert.ok(buf.length > 10 * 1024, `${n} pequeno demais`);
    assert.equal(buf.subarray(0, 4).toString('latin1'), 'wOF2', `${n} não é woff2`);
  }
});

test('sem JetBrains Mono', () => {
  assert.deepEqual(fs.readdirSync(FONTS).filter((n) => /jetbrains/i.test(n)), []);
});
