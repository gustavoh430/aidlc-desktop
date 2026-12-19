'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { verificar } = require('../scripts/check-asar');

const L = '/node_modules/monaco-editor/min/vs/loader.js';
const O = '/src/github-oauth.json';

const P = ['index', 'claude', 'copilot', 'cli'].map((n) => `/node_modules/@aidlc/providers/src/${n}.js`);
const OK = [L, O, ...P];

test('check-asar: pacote correto não tem problemas', () => {
  assert.deepEqual(verificar([...OK, '/src/main.js', '/node_modules/monaco-editor/LICENSE']), []);
});

test('check-asar: falta o loader', () => {
  assert.equal(verificar([O, ...P, '/src/main.js']).length, 1);
});

test('check-asar: qualquer caminho /esm/ ou monaco-editor/dev é erro', () => {
  assert.equal(verificar([...OK, '/node_modules/monaco-editor/esm/vs/editor.js']).length, 1);
  assert.equal(verificar([...OK, '\\node_modules\\monaco-editor\\dev\\vs\\x.js']).length, 1);
});

test('check-asar: falta src/github-oauth.json', () => {
  assert.deepEqual(verificar([L, ...P, '/src/main.js']), ['falta src/github-oauth.json']);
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
