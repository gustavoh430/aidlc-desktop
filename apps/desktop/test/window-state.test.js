'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fitBounds } = require('../src/window-state');

const defaults = { width: 1400, height: 900 };
const displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }];

test('sem limites salvos usa o padrão sem x e y', () => {
  assert.deepEqual(fitBounds(undefined, displays, defaults), { width: 1400, height: 900 });
});

test('limites dentro da tela são mantidos', () => {
  const b = { x: 100, y: 50, width: 1200, height: 800 };
  assert.deepEqual(fitBounds(b, displays, defaults), b);
});

test('limites numa tela que não existe mais voltam ao padrão', () => {
  assert.deepEqual(fitBounds({ x: 3000, y: 0, width: 1200, height: 800 }, displays, defaults), { width: 1400, height: 900 });
});

test('tamanho menor que o mínimo sobe para 960x600', () => {
  assert.deepEqual(
    fitBounds({ x: 10, y: 10, width: 400, height: 300 }, displays, defaults),
    { x: 10, y: 10, width: 960, height: 600 }
  );
});
