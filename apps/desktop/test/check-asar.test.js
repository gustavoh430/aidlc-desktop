'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { verificar, verificarUnpacked, fechamentoDeps } = require('../scripts/check-asar');

const L = '/node_modules/monaco-editor/min/vs/loader.js';
const O = '/src/github-oauth.json';

const P = ['index', 'claude', 'copilot', 'cli'].map((n) => `/node_modules/@aidlc/providers/src/${n}.js`);
const TRAY = '/assets/tray/trayTemplate.png';
const OK = [L, O, TRAY, ...P];

test('check-asar: pacote correto não tem problemas', () => {
  assert.deepEqual(verificar([...OK, '/src/main.js', '/node_modules/monaco-editor/LICENSE']), []);
});

test('check-asar: falta o loader', () => {
  assert.equal(verificar([O, TRAY, ...P, '/src/main.js']).length, 1);
});

test('check-asar: qualquer caminho /esm/ ou monaco-editor/dev é erro', () => {
  assert.equal(verificar([...OK, '/node_modules/monaco-editor/esm/vs/editor.js']).length, 1);
  assert.equal(verificar([...OK, '\\node_modules\\monaco-editor\\dev\\vs\\x.js']).length, 1);
});

test('check-asar: falta src/github-oauth.json', () => {
  assert.deepEqual(verificar([L, TRAY, ...P, '/src/main.js']), ['falta src/github-oauth.json']);
});

test('check-asar: sem providers/src/claude.js é erro', () => {
  const sem = OK.filter((f) => !f.endsWith('/claude.js'));
  assert.deepEqual(verificar(sem), ['falta providers/src/claude.js']);
});

test('check-asar: runtime nativo do Copilot ou qualquer .node é erro (sem módulo nativo, spec 6.5)', () => {
  const rt = '/node_modules/@microsoft/copilot-sdk-darwin-arm64/package.json';
  assert.equal(verificar([...OK, rt]).length, 1);
  assert.match(verificar([...OK, rt])[0], /copilot-sdk-darwin-arm64/);
  const node = '/node_modules/@koromix/koffi-darwin-arm64/koffi.node';
  assert.equal(verificar([...OK, node]).length, 1);
  assert.match(verificar([...OK, node.replace(/\//g, '\\')])[0], /sem módulo nativo/);
  // o JavaScript do SDK pode ficar
  assert.deepEqual(verificar([...OK, '/node_modules/@microsoft/copilot-sdk/dist/index.js']), []);
});

test('check-asar: esm/ de outras dependências é permitido', () => {
  assert.deepEqual(verificar([...OK, '/node_modules/@babel/runtime/helpers/esm/x.js']), []);
});

test('check-asar: sem assets/tray/ no pacote é erro', () => {
  assert.deepEqual(verificar(OK.filter((f) => f !== TRAY)), ['falta assets/tray/']);
});

// --- app.asar.unpacked (D5): o Node comum não lê asar ---
const FECH = ['node_modules/@aidlc/cli', 'node_modules/@aidlc/mcp', 'node_modules/zod', 'node_modules/express'];
const U = [
  '/node_modules/@aidlc/cli/src/cli.js',
  '/node_modules/@aidlc/mcp/src/server.js',
  ...FECH.map((p) => `/${p}/package.json`),
];

test('unpacked: pacote correto não tem problemas', () => {
  assert.deepEqual(verificarUnpacked(U, FECH), []);
});

test('unpacked: falta cli.js ou server.js', () => {
  assert.deepEqual(verificarUnpacked(U.filter((f) => !f.endsWith('/cli.js')), FECH), ['falta app.asar.unpacked/node_modules/@aidlc/cli/src/cli.js']);
  assert.deepEqual(verificarUnpacked(U.filter((f) => !f.endsWith('/server.js')), FECH), ['falta app.asar.unpacked/node_modules/@aidlc/mcp/src/server.js']);
});

test('unpacked: dependência do fechamento fora da lista falha com o nome dela', () => {
  const r = verificarUnpacked(U.filter((f) => !f.includes('/express/')), FECH);
  assert.equal(r.length, 1);
  assert.match(r[0], /express/);
  assert.match(r[0], /asarUnpack/);
});

test('unpacked: caminhos do Windows com barra invertida', () => {
  assert.deepEqual(verificarUnpacked(U.map((f) => f.replace(/\//g, '\\')), FECH), []);
});

test('unpacked: .node e runtime nativo do Copilot também são erro', () => {
  assert.match(verificarUnpacked([...U, '/node_modules/x/build/x.node'], FECH)[0], /sem módulo nativo/);
  assert.match(verificarUnpacked([...U, '/node_modules/@microsoft/copilot-sdk-win32-x64/a.js'], FECH)[0], /sem módulo nativo/);
});

// --- fechamento de dependências, calculado pelos package.json instalados ---
function pacote(raiz, nome, pkg) {
  const dir = path.join(raiz, 'node_modules', ...nome.split('/'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: nome, version: '1.0.0', ...pkg }));
}

test('fechamentoDeps: dependencies, optionalDependencies e peer instaladas; ignora o que não está instalado', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-fech-'));
  try {
    pacote(raiz, '@aidlc/cli', { dependencies: { '@aidlc/mcp': '0.0.0' } });
    pacote(raiz, '@aidlc/mcp', { dependencies: { sdk: '1', zod: '4' } });
    pacote(raiz, 'sdk', { optionalDependencies: { opt: '1', ausente: '1' }, peerDependencies: { par: '1', 'par-ausente': '1' } });
    pacote(raiz, 'zod', {});
    pacote(raiz, 'opt', {});
    pacote(raiz, 'par', { dependencies: { zod: '4' } });
    pacote(raiz, 'solto', {});
    assert.deepEqual(fechamentoDeps(raiz, '@aidlc/cli'), [
      'node_modules/@aidlc/cli', 'node_modules/@aidlc/mcp', 'node_modules/opt', 'node_modules/par', 'node_modules/sdk', 'node_modules/zod',
    ]);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('fechamentoDeps: dependência aninhada tem o caminho aninhado', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-fech-'));
  try {
    pacote(raiz, 'a', { dependencies: { b: '2' } });
    pacote(raiz, 'b', {});
    pacote(path.join(raiz, 'node_modules', 'a'), 'b', { version: '1' });
    assert.deepEqual(fechamentoDeps(raiz, 'a'), ['node_modules/a', 'node_modules/a/node_modules/b']);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});
