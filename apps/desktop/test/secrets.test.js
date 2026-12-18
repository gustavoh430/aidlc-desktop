'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSecretStore } = require('../src/secrets');

const TOKEN = 'gho_falso123';
const falso = (extra = {}) => ({
  isEncryptionAvailable: () => true,
  encryptString: (t) => Buffer.from(`cifrado:${t}`.split('').reverse().join('')),
  decryptString: (b) => {
    const s = b.toString().split('').reverse().join('');
    if (!s.startsWith('cifrado:')) throw new Error('não decifra');
    return s.slice(8);
  },
  ...extra,
});
const pasta = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-secrets-'));

test('cofre: ida e volta, em claro nunca vai ao disco', () => {
  const dir = pasta();
  const file = path.join(dir, 'github.bin');
  const a = createSecretStore({ safeStorage: falso(), file });
  assert.equal(a.persistent, true);
  assert.equal(a.get(), null);
  a.set(TOKEN);
  assert.equal(a.get(), TOKEN);
  assert.ok(!fs.readFileSync(file).toString().includes(TOKEN));
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(dir), ['github.bin']);
  const b = createSecretStore({ safeStorage: falso(), file });
  assert.equal(b.get(), TOKEN);
  assert.equal(b.takeLost(), false);
  b.clear();
  assert.equal(b.get(), null);
  assert.ok(!fs.existsSync(file));
});

test('cofre: arquivo ilegível apaga o arquivo e sinaliza takeLost uma vez', () => {
  const dir = pasta();
  const file = path.join(dir, 'github.bin');
  fs.writeFileSync(file, 'lixo');
  const s = createSecretStore({ safeStorage: falso(), file });
  assert.equal(s.get(), null);
  assert.ok(!fs.existsSync(file));
  assert.equal(s.takeLost(), true);
  assert.equal(s.takeLost(), false);
});

test('cofre: sem safeStorage, só memória e nada no disco', () => {
  const dir = pasta();
  const file = path.join(dir, 'github.bin');
  for (const ss of [null, falso({ isEncryptionAvailable: () => false })]) {
    const s = createSecretStore({ safeStorage: ss, file });
    assert.equal(s.persistent, false);
    s.set(TOKEN);
    assert.equal(s.get(), TOKEN);
    assert.deepEqual(fs.readdirSync(dir), []);
    s.clear();
    assert.equal(s.get(), null);
  }
});

test('cofre: falha ao gravar não deixa temporário nem guarda erro com o token', () => {
  const dir = pasta();
  const file = path.join(dir, 'github.bin');
  const s = createSecretStore({ safeStorage: falso({ encryptString: () => { throw new Error(`boom ${TOKEN}`); } }), file });
  assert.throws(() => s.set(TOKEN), (e) => !e.message.includes(TOKEN));
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(s.get(), null, 'gravação falha: o token não pode continuar valendo só em memória');
});
