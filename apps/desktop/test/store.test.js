'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createJsonStore } = require('../src/store');

let raiz, dir, arquivo;
beforeEach(() => {
  raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-store-'));
  dir = path.join(raiz, 'Área de Teste');
  fs.mkdirSync(dir);
  arquivo = path.join(dir, 'state.json');
});
afterEach(() => fs.rmSync(raiz, { recursive: true, force: true }));

test('read sem arquivo devolve undefined', () => {
  assert.equal(createJsonStore(arquivo).read(), undefined);
});

test('write e depois read devolve o valor', async () => {
  const s = createJsonStore(arquivo);
  await s.write({ a: 1 });
  assert.deepEqual(s.read(), { a: 1 });
});

test('após write não sobra arquivo .tmp', async () => {
  const s = createJsonStore(arquivo);
  await s.write({ a: 1 });
  s.writeSync({ a: 2 });
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), []);
});

test('JSON inválido vira .corrompido e read devolve undefined', () => {
  fs.writeFileSync(arquivo, '{"a": 1, "b"');
  const s = createJsonStore(arquivo);
  assert.equal(s.read(), undefined);
  assert.equal(fs.existsSync(arquivo), false);
  assert.equal(fs.readFileSync(arquivo + '.corrompido', 'utf8'), '{"a": 1, "b"');
});

test('dois write concorrentes deixam um valor inteiro', async () => {
  const s = createJsonStore(arquivo);
  const A = { n: 'a', xs: new Array(500).fill('a') };
  const B = { n: 'b', xs: new Array(500).fill('b') };
  await Promise.all([s.write(A), s.write(B)]);
  const lido = s.read();
  assert.ok(JSON.stringify(lido) === JSON.stringify(A) || JSON.stringify(lido) === JSON.stringify(B));
});

test('write sem await e flush gravam o valor', async () => {
  const s = createJsonStore(arquivo);
  s.write({ x: 'ok' });
  await s.flush();
  assert.deepEqual(s.read(), { x: 'ok' });
});

test('writeSync grava de forma atômica', () => {
  const s = createJsonStore(arquivo);
  s.writeSync({ b: 2 });
  assert.deepEqual(s.read(), { b: 2 });
  assert.deepEqual(fs.readdirSync(dir), ['state.json']);
});
