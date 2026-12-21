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

test('read com diretório no caminho (EISDIR) lança e não mexe no diretório', () => {
  fs.mkdirSync(arquivo);
  fs.writeFileSync(path.join(arquivo, 'x'), 'y');
  assert.throws(() => createJsonStore(arquivo).read(), (e) => e.code === 'EISDIR');
  assert.ok(fs.statSync(arquivo).isDirectory());
  assert.equal(fs.readFileSync(path.join(arquivo, 'x'), 'utf8'), 'y');
});

test('quarantine move o arquivo e sobrescreve a anterior', () => {
  const s = createJsonStore(arquivo);
  fs.writeFileSync(arquivo, '{"a":1}');
  fs.writeFileSync(arquivo + '.invalido', 'velho');
  assert.equal(s.quarantine('.invalido'), true);
  assert.equal(fs.readFileSync(arquivo + '.invalido', 'utf8'), '{"a":1}');
  assert.equal(fs.existsSync(arquivo), false);
  assert.equal(s.quarantine('.invalido'), false);
});

function renomeadorQueFalha(vezes, code) {
  let n = 0;
  const f = (de, para) => {
    n += 1;
    if (n <= vezes) { const e = new Error('x'); e.code = code; throw e; }
    return fs.renameSync(de, para);
  };
  return { sync: f, async: async (de, para) => f(de, para), vezes: () => n };
}

test('win32: write tenta de novo após 2 EPERM e grava', async () => {
  const r = renomeadorQueFalha(2, 'EPERM');
  const s = createJsonStore(arquivo, { platform: 'win32', rename: r.async });
  await s.write({ a: 1 });
  assert.equal(r.vezes(), 3);
  assert.deepEqual(s.read(), { a: 1 });
});

test('win32: writeSync tenta de novo após 2 EBUSY e grava', () => {
  const r = renomeadorQueFalha(2, 'EBUSY');
  const s = createJsonStore(arquivo, { platform: 'win32', renameSync: r.sync });
  s.writeSync({ a: 2 });
  assert.equal(r.vezes(), 3);
  assert.deepEqual(s.read(), { a: 2 });
});

test('win32: write falha sempre rejeita após 10 tentativas e não deixa .tmp', async () => {
  const r = renomeadorQueFalha(Infinity, 'EACCES');
  const s = createJsonStore(arquivo, { platform: 'win32', rename: r.async });
  await assert.rejects(s.write({ a: 1 }), (e) => e.code === 'EACCES');
  assert.equal(r.vezes(), 10);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('win32: writeSync falha sempre lança após 10 tentativas', () => {
  const r = renomeadorQueFalha(Infinity, 'EPERM');
  const s = createJsonStore(arquivo, { platform: 'win32', renameSync: r.sync });
  assert.throws(() => s.writeSync({ a: 1 }), (e) => e.code === 'EPERM');
  assert.equal(r.vezes(), 10);
});

test('fora do win32 não há retry', async () => {
  const r = renomeadorQueFalha(1, 'EPERM');
  const s = createJsonStore(arquivo, { platform: 'darwin', rename: r.async, renameSync: r.sync });
  await assert.rejects(s.write({ a: 1 }), (e) => e.code === 'EPERM');
  assert.equal(r.vezes(), 1);
});

test('copyTo: copia na mesma pasta e não sobrescreve a cópia anterior', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-copy-'));
  const store = createJsonStore(path.join(dir, 'state.json'));
  assert.equal(store.copyTo('copia.json'), false); // sem arquivo
  fs.writeFileSync(path.join(dir, 'state.json'), '{"a":1}');
  assert.equal(store.copyTo('copia.json'), true);
  fs.writeFileSync(path.join(dir, 'state.json'), '{"a":2}');
  assert.equal(store.copyTo('copia.json'), false);
  assert.equal(fs.readFileSync(path.join(dir, 'copia.json'), 'utf8'), '{"a":1}');
});

// ---------- Incremento 6, T7: flushChecked ----------
test('flushChecked propaga a falha da última gravação real até uma nova gravação dar certo; flush() segue resolvendo', async () => {
  const bloqueio = path.join(raiz, 'pasta bloqueada'); // um arquivo no lugar da pasta: mkdir falha (ENOTDIR/EEXIST)
  fs.writeFileSync(bloqueio, 'não é pasta');
  const s = createJsonStore(path.join(bloqueio, 'state.json'));
  await assert.rejects(s.write({ a: 1 }));
  await assert.rejects(s.flushChecked());
  await assert.rejects(s.flushChecked(), 'a falha continua até uma gravação nova dar certo');
  await s.flush(); // compatível: nunca rejeita
  fs.rmSync(bloqueio);
  await s.write({ a: 2 });
  await s.flushChecked();
  assert.deepEqual(s.read(), { a: 2 });
});

test('flushChecked espera a fila: a falha de uma gravação ainda pendente aparece', async () => {
  const bloqueio = path.join(raiz, 'outra pasta bloqueada');
  fs.writeFileSync(bloqueio, 'x');
  const s = createJsonStore(path.join(bloqueio, 'prefs.json'));
  const p = s.write({ b: 1 }).catch(() => {});
  await assert.rejects(s.flushChecked());
  await p;
});

test('flushChecked sem gravações resolve', async () => {
  await createJsonStore(arquivo).flushChecked();
});

test('retryFailed: falha passageira some ao regravar o valor atual; falha que continua segue aparecendo', async () => {
  const bloqueio = path.join(raiz, 'disco cheio');
  fs.writeFileSync(bloqueio, 'x');
  const s = createJsonStore(path.join(bloqueio, 'prefs.json'));
  await assert.rejects(s.write({ v: 1 }));
  await assert.rejects(s.write({ v: 2 }));
  // persistente: regravar não resolve
  await s.retryFailed();
  await assert.rejects(s.flushChecked());
  // passageira: o problema some e a regravação grava o último valor pedido
  fs.rmSync(bloqueio);
  await s.retryFailed();
  await s.flushChecked();
  assert.deepEqual(s.read(), { v: 2 });
});

test('retryFailed sem falha não grava nada', async () => {
  const s = createJsonStore(arquivo);
  await s.write({ a: 1 });
  fs.writeFileSync(arquivo, '{"mudou":true}');
  await s.retryFailed();
  assert.deepEqual(s.read(), { mudou: true });
});
