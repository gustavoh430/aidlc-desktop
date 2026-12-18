'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { verificar } = require('../scripts/check-asar');

const L = '/node_modules/monaco-editor/min/vs/loader.js';
const O = '/src/github-oauth.json';

test('check-asar: pacote correto não tem problemas', () => {
  assert.deepEqual(verificar([L, O, '/src/main.js', '/node_modules/monaco-editor/LICENSE']), []);
});

test('check-asar: falta o loader', () => {
  assert.equal(verificar([O, '/src/main.js']).length, 1);
});

test('check-asar: qualquer caminho /esm/ ou monaco-editor/dev é erro', () => {
  assert.equal(verificar([L, O, '/node_modules/monaco-editor/esm/vs/editor.js']).length, 1);
  assert.equal(verificar([L, O, '\\node_modules\\monaco-editor\\dev\\vs\\x.js']).length, 1);
});

test('check-asar: falta src/github-oauth.json', () => {
  assert.deepEqual(verificar([L, '/src/main.js']), ['falta src/github-oauth.json']);
});
