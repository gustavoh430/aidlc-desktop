'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createJsonStore } = require('../src/store');
const { createConfig, squadKey } = require('../src/config');

function montar(conteudo) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-cfg-'));
  const base = path.join(dir, 'Área de Teste');
  fs.mkdirSync(base);
  const file = path.join(base, 'config.json');
  if (conteudo !== undefined) fs.writeFileSync(file, JSON.stringify(conteudo));
  const store = createJsonStore(file);
  return { base, file, store, config: createConfig(store), limpar: async () => { await store.flush(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('Foco 4: parallelApps 99 volta ao padrão e vira um problema', async () => {
  const t = montar({ settings: { parallelApps: 99, chatDetail: 'completo' } });
  try {
    assert.equal(t.config.settings().parallelApps, 3);
    assert.equal(t.config.settings().chatDetail, 'completo');
    assert.equal(t.config.problems().length, 1);
  } finally { await t.limpar(); }
});

test('arquivo ausente ou sem formato: tudo no padrão, sem problemas', async () => {
  const t = montar();
  try {
    assert.equal(t.config.settings().parallelApps, 3);
    assert.equal(t.config.problems().length, 0);
  } finally { await t.limpar(); }
  const u = montar([1, 2]);
  try { assert.equal(u.config.settings().model, 'auto'); } finally { await u.limpar(); }
});

test('setSetting recusa valor inválido e grava válido', async () => {
  const t = montar();
  try {
    const msg = t.config.setSetting('parallelApps', 99);
    assert.equal(typeof msg, 'string');
    assert.equal(t.config.settings().parallelApps, 3);
    assert.equal(t.config.setSetting('parallelApps', 5), null);
    assert.equal(t.config.settings().parallelApps, 5);
    await t.store.flush();
    assert.equal(JSON.parse(fs.readFileSync(t.file, 'utf8')).settings.parallelApps, 5);
  } finally { await t.limpar(); }
});

test('Foco 5: setFolder recusa relativo e arquivo; folderFor percebe pasta apagada', async () => {
  const t = montar();
  try {
    assert.equal(typeof t.config.setFolder('k', 'relativo/x'), 'string');
    const arq = path.join(t.base, 'arq.txt');
    fs.writeFileSync(arq, 'x');
    assert.equal(typeof t.config.setFolder('k', arq), 'string');
    assert.equal(t.config.folderFor('k'), null);
    const pasta = path.join(t.base, 'pasta x');
    fs.mkdirSync(pasta);
    assert.equal(t.config.setFolder('k', pasta), null);
    assert.deepEqual(t.config.folderFor('k'), { path: pasta, exists: true });
    fs.rmdirSync(pasta);
    assert.deepEqual(t.config.folderFor('k'), { path: pasta, exists: false });
  } finally { await t.limpar(); }
});

test('squadKey: repo em minúsculas sem .git, ou squad:nome', () => {
  assert.equal(squadKey({ repo: 'Org/Repo.GIT', name: 'x' }), 'org/repo');
  assert.equal(squadKey({ name: 'Squad Pix' }), 'squad:Squad Pix');
});

test('config.json malformado vira problema e usa os padrões', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-cfg-'));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, '{ não é json');
  const store = createJsonStore(file);
  try {
    const config = createConfig(store);
    assert.equal(config.settings().parallelApps, 3);
    assert.deepEqual(config.problems(), ['config.json ilegível — usando os padrões (cópia guardada como config.json.corrompido).']);
    assert.ok(fs.existsSync(file + '.corrompido'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('config.json ilegível por erro de leitura também vira problema', () => {
  const store = { read() { throw new Error('EISDIR'); }, write() {} };
  const config = createConfig(store);
  assert.equal(config.problems().length, 1);
  assert.match(config.problems()[0], /ilegível/);
});

test('falha ao gravar vai para onError em vez de rejeição sem dono', async () => {
  const erros = [];
  const store = { read: () => undefined, write: () => Promise.reject(new Error('disco cheio')) };
  const config = createConfig(store, { onError: (e) => erros.push(e.message) });
  assert.equal(config.setSetting('parallelApps', 2), null);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(erros, ['disco cheio']);
});

test('mensagem de config ilegível: com a cláusula só se a cópia foi guardada', () => {
  const com = createConfig({ read: () => undefined, wasCorrupt: () => true, wasQuarantined: () => true });
  assert.deepEqual(com.problems(), ['config.json ilegível — usando os padrões (cópia guardada como config.json.corrompido).']);
  const sem = createConfig({ read: () => undefined, wasCorrupt: () => true, wasQuarantined: () => false });
  assert.deepEqual(sem.problems(), ['config.json ilegível — usando os padrões.']);
  const lanca = createConfig({ read() { throw new Error('EACCES'); }, write() {} });
  assert.deepEqual(lanca.problems(), ['config.json ilegível — usando os padrões.']);
});

test('store: rename para .corrompido falha, mas wasCorrupt continua verdadeiro', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-cfg-'));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, '{ruim');
  fs.mkdirSync(file + '.corrompido');
  fs.writeFileSync(path.join(file + '.corrompido', 'x'), 'x');
  try {
    const store = createJsonStore(file);
    assert.equal(store.read(), undefined);
    assert.equal(store.wasCorrupt(), true);
    assert.equal(store.wasQuarantined(), false);
    assert.deepEqual(createConfig(store).problems(), ['config.json ilegível — usando os padrões.']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
