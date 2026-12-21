'use strict';
// Incremento 12: roteamento das mensagens da bancada (uma página, várias áreas).
const test = require('node:test');
const assert = require('node:assert/strict');
const { PANES, routeWorkbench, COMANDOS_WORKBENCH } = require('../src/workbench-routes');

test('áreas conhecidas', () => {
  assert.deepEqual(PANES, ['sidebar', 'panel', 'status', 'log', 'conversa']);
});

test('mensagem válida passa', () => {
  assert.deepEqual(routeWorkbench({ pane: 'panel', msg: { action: 'ready' } }), { pane: 'panel', msg: { action: 'ready' } });
  assert.deepEqual(routeWorkbench({ pane: 'workbench', msg: { type: 'host', command: 'layoutReady' } }), { pane: 'workbench', msg: { type: 'host', command: 'layoutReady' } });
});

test('recusa área desconhecida, protótipo, mensagem que não é objeto e mensagem grande', () => {
  assert.equal(routeWorkbench({ pane: 'editor', msg: {} }), null);
  assert.equal(routeWorkbench({ pane: '__proto__', msg: {} }), null);
  assert.equal(routeWorkbench({ pane: 'toString', msg: {} }), null);
  assert.equal(routeWorkbench({ pane: 'panel', msg: 'x' }), null);
  assert.equal(routeWorkbench({ pane: 'panel', msg: null }), null);
  assert.equal(routeWorkbench({ pane: 'panel', msg: [1] }), null);
  assert.equal(routeWorkbench(null), null);
  assert.equal(routeWorkbench('panel'), null);
  assert.equal(routeWorkbench({ pane: 'panel', msg: { t: 'x'.repeat(2 * 1024 * 1024) } }), null);
  const ciclo = {}; ciclo.eu = ciclo;
  assert.equal(routeWorkbench({ pane: 'panel', msg: ciclo }), null);
});

test('comandos da bancada', () => {
  assert.deepEqual([...COMANDOS_WORKBENCH].sort(), ['layoutReady', 'layoutSave']);
});
