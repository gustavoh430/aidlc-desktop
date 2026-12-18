'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createLogHub } = require('../src/log-hub');

test('máscara os quatro formatos de segredo no texto guardado e no write', () => {
  const escritas = [];
  const hub = createLogHub({ write: (l) => escritas.push(l) });
  const segredos = ['ghp_' + 'a'.repeat(30), 'github_pat_' + 'B1_'.repeat(10), 'sk-ant-' + 'x-y_z'.repeat(4), 'Bearer abc.def-123'];
  for (const s of segredos) hub.log('app', `token ${s} fim`);
  const todo = JSON.stringify(hub.lines()) + escritas.join('\n');
  for (const s of segredos) assert.ok(!todo.includes(s), s);
  assert.ok(hub.lines()[0].text.includes('«segredo»'));
  assert.equal(escritas.length, 4);
});

test('o anel guarda só max linhas', () => {
  const hub = createLogHub({ max: 3 });
  for (let i = 0; i < 5; i++) hub.log('app', `l${i}`);
  assert.deepEqual(hub.lines().map((l) => l.text), ['l2', 'l3', 'l4']);
});

test('lines(canal) filtra e canal estranho vira app', () => {
  const hub = createLogHub({});
  hub.log('teams', 'a'); hub.log('git', 'b'); hub.log('xyz', 'c');
  assert.deepEqual(hub.lines('teams').map((l) => l.text), ['a']);
  assert.deepEqual(hub.lines('app').map((l) => l.text), ['c']);
  assert.equal(hub.lines('app')[0].channel, 'app');
  assert.ok(hub.lines()[0].at);
});

test('subscribe recebe linhas e o retorno cancela', () => {
  const hub = createLogHub({});
  const vistas = [];
  const off = hub.subscribe((l) => vistas.push(l.text));
  hub.log('app', 'um');
  off();
  hub.log('app', 'dois');
  assert.deepEqual(vistas, ['um']);
});
